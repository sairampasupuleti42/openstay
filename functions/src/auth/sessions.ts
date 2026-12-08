import { createHash, randomBytes } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { Timestamp } from 'firebase-admin/firestore';
import { CallableRequest, HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { enforceAppCheck } from '../app-check.js';
import { getTargetFirestore } from '../firestore-db.js';

export const BROWSER_SESSION_MAX_AGE_MS = 8 * 60 * 60 * 1000;
export const REMEMBERED_SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const RECENT_NATIVE_AUTH_WINDOW_SECONDS = 120;
export const SESSION_RETRY_WINDOW_MS = 120 * 1000;
export const AUTH_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const AUTH_RATE_LIMIT_MAX_ATTEMPTS = 20;

export type SessionMode = 'browser-session' | 'remembered';
export type SessionProvider = 'password' | 'google';

export interface ValidatedSession {
  uid: string;
  sessionId: string;
  mode: SessionMode;
  createdAt: Timestamp;
  expiresAt: Timestamp;
}

export interface SessionIssueResult {
  customToken: string;
  sessionId: string;
  mode: SessionMode;
  createdAtMs: number;
  expiresAtMs: number;
}

const FUNCTIONS_REGION = 'us-central1';
const callableOptions = { region: FUNCTIONS_REGION, enforceAppCheck };
const HEX_64 = /^[a-f0-9]{64}$/;
const ATTEMPT_ID = /^[A-Za-z0-9_-]{16,128}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function sessionMaxAgeMs(mode: SessionMode): number {
  return mode === 'remembered' ? REMEMBERED_SESSION_MAX_AGE_MS : BROWSER_SESSION_MAX_AGE_MS;
}

export function normalizeSessionMode(rememberDevice: unknown): SessionMode {
  if (rememberDevice !== undefined && typeof rememberDevice !== 'boolean') {
    throw new HttpsError('invalid-argument', 'The session persistence option is invalid.');
  }
  return rememberDevice === true ? 'remembered' : 'browser-session';
}

export function assertValidSessionId(sid: unknown): string {
  if (typeof sid !== 'string' || !HEX_64.test(sid)) {
    throw new HttpsError('unauthenticated', 'Your session is missing or invalid. Sign in again.');
  }
  return sid;
}

export async function assertValidSession(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
  options?: {
    requireEmailVerified?: boolean;
    transaction?: FirebaseFirestore.Transaction;
    nowMs?: number;
  },
): Promise<ValidatedSession> {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Sign in to continue.');
  }
  const requireEmailVerified = options?.requireEmailVerified ?? true;
  if (requireEmailVerified && request.auth?.token.email_verified !== true) {
    throw new HttpsError('failed-precondition', 'Verify your email before continuing.');
  }

  const sessionId = assertValidSessionId(request.auth?.token['sid']);
  const sessionRef = db.doc(`userSessions/${sessionId}`);
  const secRef = db.doc(`userSecurityState/${uid}`);

  const [sessionSnap, secSnap] = options?.transaction
    ? await Promise.all([options.transaction.get(sessionRef), options.transaction.get(secRef)])
    : await Promise.all([sessionRef.get(), secRef.get()]);

  if (!sessionSnap.exists) {
    throw new HttpsError('unauthenticated', 'Your session could not be verified. Sign in again.');
  }

  const session = sessionSnap.data();
  if (!session || session['uid'] !== uid) {
    throw new HttpsError('permission-denied', 'Your session does not match your account.');
  }

  const mode = session['mode'];
  if (mode !== 'browser-session' && mode !== 'remembered') {
    throw new HttpsError('unauthenticated', 'Your session state is invalid. Sign in again.');
  }

  const createdAt = session['createdAt'];
  const expiresAt = session['expiresAt'];
  if (!(createdAt instanceof Timestamp) || !(expiresAt instanceof Timestamp)) {
    throw new HttpsError('unauthenticated', 'Your session state is invalid. Sign in again.');
  }

  if (expiresAt.toMillis() !== createdAt.toMillis() + sessionMaxAgeMs(mode)) {
    throw new HttpsError('unauthenticated', 'Your session state is invalid. Sign in again.');
  }

  if (session['revokedAt'] !== null && session['revokedAt'] !== undefined) {
    throw new HttpsError('unauthenticated', 'Your session has been revoked. Sign in again.');
  }

  const nowMs = options?.nowMs ?? Date.now();
  if (nowMs >= expiresAt.toMillis()) {
    throw new HttpsError('unauthenticated', 'Your session has expired. Sign in again.');
  }

  if (secSnap.exists) {
    const sec = secSnap.data();
    if (!sec || sec['uid'] !== uid || sec['disabled'] === true) {
      throw new HttpsError('permission-denied', 'This account is unavailable.');
    }
    const revokedBefore = sec['revokedBefore'];
    if (revokedBefore instanceof Timestamp && createdAt.toMillis() < revokedBefore.toMillis()) {
      throw new HttpsError('unauthenticated', 'Your session has been revoked. Sign in again.');
    }
  }

  return { uid, sessionId, mode, createdAt, expiresAt };
}

export const createAuthChallenge = onCall(callableOptions, (request) =>
  createChallengeHandler(request, getTargetFirestore()),
);

export const registerWithPasswordSession = onCall(callableOptions, (request) =>
  registerPasswordSessionHandler(request, getTargetFirestore()),
);

export const signInWithPasswordSession = onCall(callableOptions, (request) =>
  signInPasswordSessionHandler(request, getTargetFirestore()),
);

export const establishGoogleSession = onCall(callableOptions, (request) =>
  establishGoogleSessionHandler(request, getTargetFirestore()),
);

export const reauthenticatePasswordSession = onCall(callableOptions, (request) =>
  reauthenticatePasswordSessionHandler(request, getTargetFirestore()),
);

export const reauthenticateGoogleSession = onCall(callableOptions, (request) =>
  reauthenticateGoogleSessionHandler(request, getTargetFirestore()),
);

export const revokeCurrentSession = onCall(callableOptions, (request) =>
  revokeCurrentSessionHandler(request, getTargetFirestore()),
);

export const revokeAllUserSessions = onCall(callableOptions, (request) =>
  revokeAllUserSessionsHandler(request, getTargetFirestore()),
);

export const purgeExpiredSessionRecords = onSchedule(
  { region: FUNCTIONS_REGION, schedule: 'every 24 hours', timeoutSeconds: 540 },
  async () => {
    await purgeSessionRecords(getTargetFirestore());
  },
);

export async function createChallengeHandler(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
): Promise<{ challengeId: string; expiresAtMs: number }> {
  const input = request.data ?? {};
  if (!isRecord(input) || Object.keys(input).length > 0) {
    throw new HttpsError('invalid-argument', 'The authentication challenge request is invalid.');
  }
  const challengeId = randomBytes(32).toString('hex');
  const nowMs = Date.now();
  const createdAt = Timestamp.fromMillis(nowMs);
  const expiresAt = Timestamp.fromMillis(nowMs + CHALLENGE_TTL_MS);
  await db.doc(`authChallenges/${challengeId}`).create({
    challengeId,
    createdAt,
    expiresAt,
    usedAt: null,
    usedByUid: null,
  });
  return { challengeId, expiresAtMs: expiresAt.toMillis() };
}

export async function registerPasswordSessionHandler(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
  verifyWithIdentityToolkit: IdentityToolkitClient = defaultIdentityToolkitClient,
): Promise<SessionIssueResult> {
  const input = parseFields(request.data, ['email', 'password', 'rememberDevice', 'attemptId']);
  const email = normalizeEmail(input['email']);
  const password = normalizePassword(input['password'], 8);
  const mode = normalizeSessionMode(input['rememberDevice']);
  const attemptId = normalizeAttemptId(input['attemptId']);
  const attemptHash = sha256(`register:${email}:${attemptId}`);

  await assertAuthRateLimit(db, sha256(`pw:${email}`));

  let uid: string;
  try {
    ({ uid } = await verifyWithIdentityToolkit('signUp', email, password));
  } catch (error) {
    if (error instanceof HttpsError && error.code === 'already-exists') {
      const attemptSnap = await db.doc(`sessionAttempts/${attemptHash}`).get();
      if (!attemptSnap.exists) {
        throw error;
      }
      // Require credential proof before allowing idempotent registration retry.
      const verified = await verifyWithIdentityToolkit('signInWithPassword', email, password).catch(() => {
        throw error;
      });
      uid = verified.uid;
      await assertUserNotDisabled(uid, db);
      return createOrReplaySessionForAttempt(db, {
        uid,
        mode,
        provider: 'password',
        attemptHash,
      });
    }
    throw error;
  }

  return createOrReplaySessionForAttempt(db, {
    uid,
    mode,
    provider: 'password',
    attemptHash,
  });
}

export async function signInPasswordSessionHandler(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
  verifyWithIdentityToolkit: IdentityToolkitClient = defaultIdentityToolkitClient,
): Promise<SessionIssueResult> {
  const input = parseFields(request.data, ['email', 'password', 'rememberDevice', 'attemptId']);
  const email = normalizeEmail(input['email']);
  const password = normalizePassword(input['password'], 1);
  const mode = normalizeSessionMode(input['rememberDevice']);
  const attemptId = normalizeAttemptId(input['attemptId']);
  const attemptHash = sha256(`signin:${email}:${attemptId}`);

  await assertAuthRateLimit(db, sha256(`pw:${email}`));
  const { uid } = await verifyWithIdentityToolkit('signInWithPassword', email, password);
  await assertUserNotDisabled(uid, db);
  return createOrReplaySessionForAttempt(db, {
    uid,
    mode,
    provider: 'password',
    attemptHash,
  });
}

export async function establishGoogleSessionHandler(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
): Promise<SessionIssueResult> {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Sign in with Google to continue.');
  }
  const firebaseMeta = request.auth?.token['firebase'] as Record<string, unknown> | undefined;
  if (firebaseMeta?.['sign_in_provider'] !== 'google.com') {
    throw new HttpsError('permission-denied', 'Google sign-in is required for this session flow.');
  }
  if ('sid' in (request.auth?.token ?? {})) {
    throw new HttpsError('permission-denied', 'An existing session token cannot create a new session.');
  }

  const input = parseFields(request.data, ['challengeId', 'rememberDevice', 'attemptId']);
  const challengeId = input['challengeId'];
  if (typeof challengeId !== 'string' || !HEX_64.test(challengeId)) {
    throw new HttpsError('invalid-argument', 'The authentication challenge is invalid.');
  }
  const mode = normalizeSessionMode(input['rememberDevice']);
  const attemptId = normalizeAttemptId(input['attemptId']);

  const authTime = request.auth?.token['auth_time'];
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (typeof authTime !== 'number' || !Number.isFinite(authTime)
      || nowSeconds - authTime > RECENT_NATIVE_AUTH_WINDOW_SECONDS
      || authTime > nowSeconds + 60) {
    throw new HttpsError('unauthenticated', 'Google sign-in has expired. Sign in again.');
  }

  await assertUserNotDisabled(uid, db);

  const attemptHash = sha256(`google:${uid}:${authTime}:${challengeId}:${mode}:${attemptId}`);
  const nativeKey = sha256(`google-native:${uid}:${authTime}`);
  const nativeRef = db.doc(`consumedNativeAuth/${nativeKey}`);
  const challengeRef = db.doc(`authChallenges/${challengeId}`);

  const sessionRecord = await db.runTransaction(async (transaction) => {
    const [nativeSnap, challengeSnap, secSnap, userSnap] = await Promise.all([
      transaction.get(nativeRef),
      transaction.get(challengeRef),
      transaction.get(db.doc(`userSecurityState/${uid}`)),
      transaction.get(db.doc(`users/${uid}`)),
    ]);

    const nowMs = Date.now();
    assertAccountEligibleInTransaction(uid, secSnap, userSnap);

    if (nativeSnap.exists) {
      const existing = nativeSnap.data();
      if (
        existing?.['uid'] === uid
        && existing?.['attemptHash'] === attemptHash
        && existing?.['mode'] === mode
        && typeof existing?.['sessionId'] === 'string'
      ) {
        const existingSessionSnap = await transaction.get(db.doc(`userSessions/${existing['sessionId']}`));
        const existingSession = existingSessionSnap.data();
        if (isReplayableSession(existingSession, uid, mode, secSnap, nowMs)) {
          return {
            sessionId: existing['sessionId'] as string,
            mode: existingSession!['mode'] as SessionMode,
            createdAt: existingSession!['createdAt'] as Timestamp,
            expiresAt: existingSession!['expiresAt'] as Timestamp,
          };
        }
      }
      throw new HttpsError(
        'already-exists',
        'This Google sign-in has already been used. Try signing in again; contact support if it continues.',
      );
    }

    const challenge = challengeSnap.data();
    if (
      !challengeSnap.exists
      || !challenge
      || challenge['usedAt'] !== null
      || !(challenge['expiresAt'] instanceof Timestamp)
      || challenge['expiresAt'].toMillis() <= nowMs
    ) {
      throw new HttpsError('failed-precondition', 'The authentication challenge is expired or invalid.');
    }

    const sessionId = randomBytes(32).toString('hex');
    const createdAt = Timestamp.fromMillis(nowMs);
    const expiresAt = Timestamp.fromMillis(nowMs + sessionMaxAgeMs(mode));

    transaction.update(challengeRef, {
      usedAt: createdAt,
      usedByUid: uid,
    });
    transaction.create(nativeRef, {
      uid,
      authTime,
      sessionId,
      mode,
      attemptHash,
      createdAt,
    });
    transaction.create(db.doc(`userSessions/${sessionId}`), {
      sessionId,
      uid,
      mode,
      provider: 'google',
      createdAt,
      expiresAt,
      revokedAt: null,
      lastReauthenticatedAt: null,
      attemptHash,
    });

    return { sessionId, mode, createdAt, expiresAt };
  });

  const customToken = await getAuth().createCustomToken(uid, { sid: sessionRecord.sessionId });
  return {
    customToken,
    sessionId: sessionRecord.sessionId,
    mode: sessionRecord.mode,
    createdAtMs: sessionRecord.createdAt.toMillis(),
    expiresAtMs: sessionRecord.expiresAt.toMillis(),
  };
}

export async function reauthenticatePasswordSessionHandler(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
  verifyWithIdentityToolkit: IdentityToolkitClient = defaultIdentityToolkitClient,
): Promise<SessionIssueResult> {
  const session = await assertValidSession(request, db, { requireEmailVerified: false });
  const input = parseFields(request.data, ['password']);
  const password = normalizePassword(input['password'], 1);

  const userRecord = await getAuth().getUser(session.uid);
  if (userRecord.disabled || !userRecord.email) {
    throw new HttpsError('permission-denied', 'This account cannot reauthenticate with password.');
  }

  const verified = await verifyWithIdentityToolkit('signInWithPassword', userRecord.email, password);
  if (verified.uid !== session.uid) {
    throw new HttpsError('permission-denied', 'Credentials do not match the signed-in account.');
  }

  const now = Timestamp.now();
  await db.runTransaction(async (transaction) => {
    const current = await assertValidSession(request, db, {
      requireEmailVerified: false,
      transaction,
      nowMs: now.toMillis(),
    });
    transaction.update(db.doc(`userSessions/${current.sessionId}`), {
      lastReauthenticatedAt: now,
    });
  });

  const customToken = await getAuth().createCustomToken(session.uid, { sid: session.sessionId });
  return {
    customToken,
    sessionId: session.sessionId,
    mode: session.mode,
    createdAtMs: session.createdAt.toMillis(),
    expiresAtMs: session.expiresAt.toMillis(),
  };
}

export async function reauthenticateGoogleSessionHandler(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
): Promise<SessionIssueResult> {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Sign in with Google to continue.');
  }
  const firebaseMeta = request.auth?.token['firebase'] as Record<string, unknown> | undefined;
  if (firebaseMeta?.['sign_in_provider'] !== 'google.com') {
    throw new HttpsError('permission-denied', 'Google sign-in is required for reauthentication.');
  }
  if ('sid' in (request.auth?.token ?? {})) {
    throw new HttpsError('permission-denied', 'Fresh Google reauthentication is required.');
  }

  const input = parseFields(request.data, ['sessionId']);
  const sessionId = assertValidSessionId(input['sessionId']);
  const authTime = request.auth?.token['auth_time'];
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (typeof authTime !== 'number' || !Number.isFinite(authTime)
      || nowSeconds - authTime > RECENT_NATIVE_AUTH_WINDOW_SECONDS
      || authTime > nowSeconds + 60) {
    throw new HttpsError('unauthenticated', 'Google reauthentication has expired. Try again.');
  }

  await assertUserNotDisabled(uid, db);

  const nativeKey = sha256(`google-reauth:${uid}:${authTime}:${sessionId}`);
  const nativeRef = db.doc(`consumedNativeAuth/${nativeKey}`);
  const sessionRef = db.doc(`userSessions/${sessionId}`);
  const secRef = db.doc(`userSecurityState/${uid}`);

  const sessionRecord = await db.runTransaction(async (transaction) => {
    const [nativeSnap, sessionSnap, secSnap] = await Promise.all([
      transaction.get(nativeRef),
      transaction.get(sessionRef),
      transaction.get(secRef),
    ]);
    if (nativeSnap.exists) {
      throw new HttpsError('already-exists', 'This reauthentication token has already been used.');
    }
    const session = sessionSnap.data();
    const nowMs = Date.now();
    if (
      !sessionSnap.exists
      || !session
      || session['uid'] !== uid
      || (session['mode'] !== 'browser-session' && session['mode'] !== 'remembered')
      || !(session['createdAt'] instanceof Timestamp)
      || !(session['expiresAt'] instanceof Timestamp)
      || session['expiresAt'].toMillis() !== session['createdAt'].toMillis() + sessionMaxAgeMs(session['mode'])
      || (session['revokedAt'] !== null && session['revokedAt'] !== undefined)
      || nowMs >= session['expiresAt'].toMillis()
    ) {
      throw new HttpsError('unauthenticated', 'Your session has expired or been revoked.');
    }
    if (secSnap.exists) {
      const sec = secSnap.data();
      if (!sec || sec['uid'] !== uid || sec['disabled'] === true) {
        throw new HttpsError('permission-denied', 'This account is unavailable.');
      }
      const revokedBefore = sec['revokedBefore'];
      if (revokedBefore instanceof Timestamp && session['createdAt'].toMillis() < revokedBefore.toMillis()) {
        throw new HttpsError('unauthenticated', 'Your session has been revoked.');
      }
    }

    const now = Timestamp.fromMillis(nowMs);
    transaction.create(nativeRef, {
      uid,
      authTime,
      sessionId,
      createdAt: now,
    });
    transaction.update(sessionRef, {
      lastReauthenticatedAt: now,
    });

    return {
      sessionId,
      mode: session['mode'] as SessionMode,
      createdAt: session['createdAt'] as Timestamp,
      expiresAt: session['expiresAt'] as Timestamp,
    };
  });

  const customToken = await getAuth().createCustomToken(uid, { sid: sessionRecord.sessionId });
  return {
    customToken,
    sessionId: sessionRecord.sessionId,
    mode: sessionRecord.mode,
    createdAtMs: sessionRecord.createdAt.toMillis(),
    expiresAtMs: sessionRecord.expiresAt.toMillis(),
  };
}

export async function revokeCurrentSessionHandler(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
): Promise<{ revoked: true }> {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Sign in to continue.');
  }
  const sessionId = assertValidSessionId(request.auth?.token['sid']);
  const sessionRef = db.doc(`userSessions/${sessionId}`);
  const now = Timestamp.now();

  await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(sessionRef);
    const data = snap.data();
    if (!snap.exists || !data) return;
    if (data['uid'] !== uid) {
      throw new HttpsError('permission-denied', 'Cannot revoke a session belonging to another member.');
    }
    if (data['revokedAt'] === null || data['revokedAt'] === undefined) {
      transaction.update(sessionRef, { revokedAt: now });
    }
  });

  return { revoked: true };
}

export async function revokeAllUserSessionsHandler(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
): Promise<{ revoked: true }> {
  const { uid, cutoff } = await db.runTransaction(async (transaction) => {
    const session = await assertValidSession(request, db, {
      requireEmailVerified: false,
      transaction,
    });
    const now = Timestamp.now();
    const cutoff = Timestamp.fromMillis(Math.max(now.toMillis(), session.createdAt.toMillis()) + 1);
    transaction.set(db.doc(`userSecurityState/${session.uid}`), {
      uid: session.uid,
      revokedBefore: cutoff,
      updatedAt: now,
    }, { merge: true });
    return { uid: session.uid, cutoff };
  });
  while (true) {
    const activeSessions = await db
      .collection('userSessions')
      .where('uid', '==', uid)
      .where('revokedAt', '==', null)
      .where('createdAt', '<', cutoff)
      .limit(500)
      .get();
    if (activeSessions.empty) break;
    const batch = db.batch();
    for (const docSnap of activeSessions.docs) {
      batch.update(docSnap.ref, { revokedAt: cutoff });
    }
    await batch.commit();
  }
  await getAuth().revokeRefreshTokens(uid);
  return { revoked: true };
}

export async function purgeSessionRecords(
  db: FirebaseFirestore.Firestore,
  nowMs: number = Date.now(),
): Promise<{ deleted: number }> {
  const batchLimit = 200;
  const targets: Array<{ collection: string; field: string; cutoff: Timestamp }> = [
    { collection: 'authChallenges', field: 'expiresAt', cutoff: Timestamp.fromMillis(nowMs - 60 * 60 * 1000) },
    { collection: 'sessionAttempts', field: 'createdAt', cutoff: Timestamp.fromMillis(nowMs - 24 * 60 * 60 * 1000) },
    { collection: 'consumedNativeAuth', field: 'createdAt', cutoff: Timestamp.fromMillis(nowMs - 24 * 60 * 60 * 1000) },
    { collection: 'authRateLimits', field: 'windowStart', cutoff: Timestamp.fromMillis(nowMs - 24 * 60 * 60 * 1000) },
    { collection: 'userSessions', field: 'expiresAt', cutoff: Timestamp.fromMillis(nowMs - 7 * 24 * 60 * 60 * 1000) },
  ];
  let deleted = 0;
  for (const target of targets) {
    const snapshot = await db
      .collection(target.collection)
      .where(target.field, '<=', target.cutoff)
      .limit(batchLimit)
      .get();
    if (!snapshot.empty) {
      const batch = db.batch();
      for (const docSnap of snapshot.docs) {
        batch.delete(docSnap.ref);
      }
      await batch.commit();
      deleted += snapshot.size;
    }
  }
  return { deleted };
}

async function createOrReplaySessionForAttempt(
  db: FirebaseFirestore.Firestore,
  params: {
    uid: string;
    mode: SessionMode;
    provider: SessionProvider;
    attemptHash: string;
  },
): Promise<SessionIssueResult> {
  const attemptRef = db.doc(`sessionAttempts/${params.attemptHash}`);

  const record = await db.runTransaction(async (transaction) => {
    const [attemptSnap, secSnap, userSnap] = await Promise.all([
      transaction.get(attemptRef),
      transaction.get(db.doc(`userSecurityState/${params.uid}`)),
      transaction.get(db.doc(`users/${params.uid}`)),
    ]);

    const nowMs = Date.now();
    assertAccountEligibleInTransaction(params.uid, secSnap, userSnap);

    if (attemptSnap.exists) {
      const attempt = attemptSnap.data();
      if (
        attempt?.['uid'] === params.uid
        && attempt?.['mode'] === params.mode
        && typeof attempt?.['sessionId'] === 'string'
      ) {
        const existingSessionSnap = await transaction.get(db.doc(`userSessions/${attempt['sessionId']}`));
        const existingSession = existingSessionSnap.data();
        if (isReplayableSession(existingSession, params.uid, params.mode, secSnap, nowMs)) {
          return {
            sessionId: attempt['sessionId'] as string,
            mode: existingSession!['mode'] as SessionMode,
            createdAt: existingSession!['createdAt'] as Timestamp,
            expiresAt: existingSession!['expiresAt'] as Timestamp,
          };
        }
      }
      throw new HttpsError('already-exists', 'This sign-in attempt has already been used.');
    }

    const sessionId = randomBytes(32).toString('hex');
    const createdAt = Timestamp.fromMillis(nowMs);
    const expiresAt = Timestamp.fromMillis(nowMs + sessionMaxAgeMs(params.mode));

    transaction.create(attemptRef, {
      uid: params.uid,
      mode: params.mode,
      sessionId,
      createdAt,
    });
    transaction.create(db.doc(`userSessions/${sessionId}`), {
      sessionId,
      uid: params.uid,
      mode: params.mode,
      provider: params.provider,
      createdAt,
      expiresAt,
      revokedAt: null,
      lastReauthenticatedAt: null,
      attemptHash: params.attemptHash,
    });

    return { sessionId, mode: params.mode, createdAt, expiresAt };
  });

  const customToken = await getAuth().createCustomToken(params.uid, { sid: record.sessionId });
  return {
    customToken,
    sessionId: record.sessionId,
    mode: record.mode,
    createdAtMs: record.createdAt.toMillis(),
    expiresAtMs: record.expiresAt.toMillis(),
  };
}

function assertAccountEligibleInTransaction(
  uid: string,
  secSnap: FirebaseFirestore.DocumentSnapshot,
  userSnap: FirebaseFirestore.DocumentSnapshot,
): void {
  if (secSnap.exists) {
    const sec = secSnap.data();
    if (!sec || sec['uid'] !== uid || sec['disabled'] === true) {
      throw new HttpsError('permission-denied', 'This account has been disabled.');
    }
  }
  if (userSnap.exists) {
    const status = userSnap.data()?.['accountStatus'];
    if (status === 'suspended' || status === 'deleted') {
      throw new HttpsError('permission-denied', 'This account is unavailable.');
    }
  }
}

function isReplayableSession(
  session: FirebaseFirestore.DocumentData | undefined,
  uid: string,
  mode: SessionMode,
  secSnap: FirebaseFirestore.DocumentSnapshot,
  nowMs: number,
): boolean {
  if (
    !session
    || session['uid'] !== uid
    || session['mode'] !== mode
    || session['revokedAt'] !== null
    || !(session['createdAt'] instanceof Timestamp)
    || !(session['expiresAt'] instanceof Timestamp)
    || session['expiresAt'].toMillis() !== session['createdAt'].toMillis() + sessionMaxAgeMs(mode)
    || nowMs >= session['expiresAt'].toMillis()
    || nowMs - session['createdAt'].toMillis() > SESSION_RETRY_WINDOW_MS
  ) {
    return false;
  }
  if (secSnap.exists) {
    const revokedBefore = secSnap.data()?.['revokedBefore'];
    if (revokedBefore instanceof Timestamp
        && session['createdAt'].toMillis() < revokedBefore.toMillis()) {
      return false;
    }
  }
  return true;
}

async function assertAuthRateLimit(
  db: FirebaseFirestore.Firestore,
  key: string,
): Promise<void> {
  const ref = db.doc(`authRateLimits/${key}`);
  await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(ref);
    const nowMs = Date.now();
    const now = Timestamp.fromMillis(nowMs);
    const data = snap.data();
    const windowStart = data?.['windowStart'];
    const count = typeof data?.['count'] === 'number' ? data['count'] : 0;
    if (!snap.exists
        || !(windowStart instanceof Timestamp)
        || nowMs - windowStart.toMillis() >= AUTH_RATE_LIMIT_WINDOW_MS) {
      transaction.set(ref, { windowStart: now, count: 1, updatedAt: now });
      return;
    }
    if (count >= AUTH_RATE_LIMIT_MAX_ATTEMPTS) {
      throw new HttpsError('resource-exhausted', 'Too many authentication attempts. Try again later.');
    }
    transaction.update(ref, { count: count + 1, updatedAt: now });
  });
}

async function assertUserNotDisabled(uid: string, db: FirebaseFirestore.Firestore): Promise<void> {
  const [userRecord, secSnap] = await Promise.all([
    getAuth().getUser(uid),
    db.doc(`userSecurityState/${uid}`).get(),
  ]);
  if (userRecord.disabled || (secSnap.exists && secSnap.data()?.['disabled'] === true)) {
    throw new HttpsError('permission-denied', 'This account has been disabled.');
  }
}

export type IdentityToolkitClient = (
  operation: 'signUp' | 'signInWithPassword',
  email: string,
  password: string,
) => Promise<{ uid: string }>;

async function defaultIdentityToolkitClient(
  operation: 'signUp' | 'signInWithPassword',
  email: string,
  password: string,
): Promise<{ uid: string }> {
  const emulatorHost = process.env['FIREBASE_AUTH_EMULATOR_HOST']?.trim();
  const configuredApiKey = process.env['FIREBASE_WEB_API_KEY']?.trim();
  const apiKey = emulatorHost ? (configuredApiKey || 'demo-openstay-emulator-key') : configuredApiKey;
  if (!apiKey) {
    throw new HttpsError('failed-precondition', 'Authentication service configuration is incomplete.');
  }

  const baseUrl = emulatorHost
    ? `http://${emulatorHost}/identitytoolkit.googleapis.com/v1`
    : 'https://identitytoolkit.googleapis.com/v1';
  const response = await fetch(
    `${baseUrl}/accounts:${operation}?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );

  const payload = await response.json().catch(() => ({})) as {
    localId?: string;
    error?: { message?: string };
  };

  if (!response.ok || typeof payload.localId !== 'string' || !payload.localId) {
    const code = payload.error?.message ?? 'AUTHENTICATION_FAILED';
    if (code.includes('EMAIL_EXISTS')) {
      throw new HttpsError('already-exists', 'An account with this email already exists.');
    }
    if (code.includes('USER_DISABLED')) {
      throw new HttpsError('permission-denied', 'This account has been disabled.');
    }
    if (code.includes('TOO_MANY_ATTEMPTS')) {
      throw new HttpsError('resource-exhausted', 'Too many sign-in attempts. Try again later.');
    }
    if (code.includes('WEAK_PASSWORD')) {
      throw new HttpsError('invalid-argument', 'Password must be at least 8 characters.');
    }
    throw new HttpsError('unauthenticated', 'Invalid email or password.');
  }

  return { uid: payload.localId };
}

function parseFields(data: unknown, allowedFields: string[]): Record<string, unknown> {
  if (!isRecord(data) || Object.keys(data).some((key) => !allowedFields.includes(key))) {
    throw new HttpsError('invalid-argument', 'The authentication request is invalid.');
  }
  return data;
}

function normalizeEmail(value: unknown): string {
  if (typeof value !== 'string') {
    throw new HttpsError('invalid-argument', 'Enter a valid email address.');
  }
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed.length > 254 || !EMAIL_PATTERN.test(trimmed)) {
    throw new HttpsError('invalid-argument', 'Enter a valid email address.');
  }
  return trimmed;
}

function normalizePassword(value: unknown, minLength: number): string {
  if (typeof value !== 'string' || value.length < minLength || value.length > 1024) {
    throw new HttpsError(
      'invalid-argument',
      minLength >= 8 ? 'Password must be at least 8 characters.' : 'Enter your password.',
    );
  }
  return value;
}

function normalizeAttemptId(value: unknown): string {
  if (typeof value !== 'string' || !ATTEMPT_ID.test(value)) {
    throw new HttpsError('invalid-argument', 'The sign-in attempt identifier is invalid.');
  }
  return value;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
