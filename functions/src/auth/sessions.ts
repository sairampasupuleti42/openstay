import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { getAuth } from 'firebase-admin/auth';
import { Timestamp } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/logger';
import { defineSecret } from 'firebase-functions/params';
import { OAuth2Client } from 'google-auth-library';
import { CallableRequest, HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { enforceAppCheck } from '../app-check.js';
import { getTargetFirestore } from '../firestore-db.js';

export const BROWSER_SESSION_MAX_AGE_MS = 8 * 60 * 60 * 1000;
export const REMEMBERED_SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const CHALLENGE_ADMISSION_WINDOW_MS = 5 * 60 * 1000;
export const MAX_CHALLENGES_PER_ADMISSION_WINDOW = 100;
export const PASSWORD_FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const PASSWORD_FAILURE_COOLDOWN_MS = 15 * 60 * 1000;
export const MAX_PASSWORD_FAILURES_PER_SOURCE = 20;
export const TRUSTED_INGRESS_ATTESTATION_MAX_AGE_MS = 60 * 1000;
export const RECENT_NATIVE_AUTH_WINDOW_SECONDS = 120;
export const SESSION_RETRY_WINDOW_MS = 120 * 1000;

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

export interface VerifiedGoogleCredential {
  sub: string;
  nonce: string;
  issuer: string;
  audience: string | string[];
  authorizedParty?: string;
  expiresAtSeconds: number;
  issuedAtSeconds: number;
}

export interface GoogleCredentialVerifier {
  (idToken: string): Promise<VerifiedGoogleCredential>;
  expectedAudience?: string;
}

const FUNCTIONS_REGION = 'us-central1';
const callableOptions = { region: FUNCTIONS_REGION, enforceAppCheck };
const HEX_64 = /^[a-f0-9]{64}$/;
const ATTEMPT_ID = /^[A-Za-z0-9_-]{16,128}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SOURCE_HMAC_SECRET = defineSecret('OPENSTAY_SOURCE_HMAC_SECRET');
const PASSWORD_AUTH_CALLABLE_OPTIONS = {
  ...callableOptions,
  secrets: [SOURCE_HMAC_SECRET],
};

/**
 * Non-reversible per-attempt identifier for correlating a client failure with the
 * backend operation log. The client derives the same value; it never reveals the
 * attempt ID, session ID, email or any credential.
 */
export function sessionCorrelationId(attemptId: string): string {
  return createHash('sha256').update(`correlation:${attemptId}`).digest('hex').slice(0, 16);
}

async function withSessionOperationLog(
  operation: string,
  request: CallableRequest<unknown>,
  run: () => Promise<SessionIssueResult>,
): Promise<SessionIssueResult> {
  const data: unknown = request.data;
  const attemptId = isRecord(data) ? data['attemptId'] : undefined;
  const correlationId = typeof attemptId === 'string' && ATTEMPT_ID.test(attemptId)
    ? sessionCorrelationId(attemptId)
    : 'none';
  try {
    const result = await run();
    logger.info('Session issued.', { operation, mode: result.mode, correlationId });
    return result;
  } catch (error) {
    const code = isRecord(error) && typeof error['code'] === 'string' ? error['code'] : 'unknown';
    logger.warn('Session issuance rejected.', { operation, code, correlationId });
    throw error;
  }
}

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
  const userRef = db.doc(`users/${uid}`);

  const [sessionSnap, secSnap, userSnap] = options?.transaction
    ? await Promise.all([
      options.transaction.get(sessionRef), options.transaction.get(secRef), options.transaction.get(userRef),
    ])
    : await Promise.all([sessionRef.get(), secRef.get(), userRef.get()]);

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

  const sec = secSnap.data();
  if (!secSnap.exists || !sec || sec['uid'] !== uid
      || typeof sec['disabled'] !== 'boolean'
      || !(sec['revokedBefore'] instanceof Timestamp)) {
    throw new HttpsError('failed-precondition', 'Account security state requires administrative reconciliation.');
  }
  if (sec['disabled'] === true) {
    throw new HttpsError('permission-denied', 'This account has been disabled.');
  }
  assertProfileCutoffMatchesSecurity(userSnap, sec['revokedBefore']);
  if (createdAt.toMillis() < sec['revokedBefore'].toMillis()) {
    throw new HttpsError('unauthenticated', 'Your session has been revoked. Sign in again.');
  }

  return { uid, sessionId, mode, createdAt, expiresAt };
}

export const createAuthChallenge = onCall(callableOptions, (request) =>
  createChallengeHandler(request, getTargetFirestore()),
);

export const registerWithPasswordSession = onCall(callableOptions, (request) =>
  withSessionOperationLog('registerWithPasswordSession', request, () =>
    registerPasswordSessionHandler(request, getTargetFirestore())),
);

export const signInWithPasswordSession = onCall(PASSWORD_AUTH_CALLABLE_OPTIONS, (request) =>
  withSessionOperationLog('signInWithPasswordSession', request, () =>
    signInPasswordSessionHandler(request, getTargetFirestore())),
);

export const establishGoogleSession = onCall(callableOptions, (request) =>
  withSessionOperationLog('establishGoogleSession', request, () =>
    establishGoogleSessionHandler(request, getTargetFirestore())),
);

export const reauthenticatePasswordSession = onCall(PASSWORD_AUTH_CALLABLE_OPTIONS, (request) =>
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
  { region: FUNCTIONS_REGION, schedule: 'every 5 minutes', timeoutSeconds: 540 },
  async () => {
    await purgeSessionRecords(getTargetFirestore());
  },
);

export async function createChallengeHandler(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
  options?: { nowMs?: number },
): Promise<{ challengeId: string; expiresAtMs: number }> {
  const input = parseFields(request.data ?? {}, ['rememberDevice', 'attemptId', 'bindingSecretHash', 'sessionId']);
  const attemptId = normalizeAttemptId(input['attemptId']);
  const bindingSecretHash = input['bindingSecretHash'];
  if (typeof bindingSecretHash !== 'string' || !HEX_64.test(bindingSecretHash)) {
    throw new HttpsError('invalid-argument', 'The authentication challenge binding is invalid.');
  }
  const sessionId = input['sessionId'] === undefined
    ? undefined
    : assertValidSessionId(input['sessionId']);
  let mode: SessionMode;
  let uid: string | undefined;
  if (sessionId) {
    const session = await assertValidSession(request, db, { requireEmailVerified: false });
    if (session.sessionId !== sessionId) {
      throw new HttpsError('permission-denied', 'The reauthentication session does not match the caller.');
    }
    mode = session.mode;
    uid = session.uid;
  } else {
    mode = normalizeSessionMode(input['rememberDevice']);
  }
  const challengeId = randomBytes(32).toString('hex');
  const nowMs = options?.nowMs ?? Date.now();
  const createdAt = Timestamp.fromMillis(nowMs);
  const expiresAt = Timestamp.fromMillis(nowMs + CHALLENGE_TTL_MS);
  const admissionWindowStartMs = Math.floor(nowMs / CHALLENGE_ADMISSION_WINDOW_MS)
    * CHALLENGE_ADMISSION_WINDOW_MS;
  const admissionRef = db.doc(`authChallengeAdmission/${admissionWindowStartMs}`);
  const challengeRef = db.doc(`authChallenges/${challengeId}`);
  await db.runTransaction(async (transaction) => {
    const admissionSnapshot = await transaction.get(admissionRef);
    const admission = admissionSnapshot.data();
    const count = admission?.['count'];
    const windowStart = admission?.['windowStart'];
    const admissionExpiresAt = admission?.['expiresAt'];
    if (admissionSnapshot.exists
        && (typeof count !== 'number'
          || !Number.isSafeInteger(count)
          || count < 0
          || !(windowStart instanceof Timestamp)
          || windowStart.toMillis() !== admissionWindowStartMs
          || !(admissionExpiresAt instanceof Timestamp)
          || admissionExpiresAt.toMillis() !== admissionWindowStartMs + CHALLENGE_ADMISSION_WINDOW_MS)) {
      throw new HttpsError(
        'failed-precondition',
        'Authentication challenge admission state requires administrative reconciliation.',
      );
    }
    if (count >= MAX_CHALLENGES_PER_ADMISSION_WINDOW) {
      throw new HttpsError('resource-exhausted', 'Too many authentication attempts. Try again shortly.');
    }

    if (admissionSnapshot.exists) {
      transaction.update(admissionRef, {
        count: count + 1,
        updatedAt: createdAt,
      });
    } else {
      transaction.create(admissionRef, {
        count: 1,
        windowStart: Timestamp.fromMillis(admissionWindowStartMs),
        expiresAt: Timestamp.fromMillis(admissionWindowStartMs + CHALLENGE_ADMISSION_WINDOW_MS),
        updatedAt: createdAt,
      });
    }
    transaction.create(challengeRef, {
      challengeId,
      purpose: sessionId ? 'reauthentication' : 'sign-in',
      mode,
      attemptIdHash: sha256(attemptId),
      bindingSecretHash,
      ...(sessionId ? { uid, sessionIdHash: sha256(sessionId) } : {}),
      createdAt,
      expiresAt,
      usedAt: null,
      usedByUid: null,
    });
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

  const appCheckToken = extractAppCheckHeader(request);
  const toolkitOptions: [options?: { appCheckToken?: string }] = appCheckToken
    ? [{ appCheckToken }]
    : [];

  let uid: string;
  try {
    ({ uid } = await verifyWithIdentityToolkit('signUp', email, password, ...toolkitOptions));
  } catch (error) {
    if (error instanceof HttpsError && error.code === 'already-exists') {
      const attemptSnap = await db.doc(`sessionAttempts/${attemptHash}`).get();
      if (!attemptSnap.exists) {
        throw error;
      }
      // Require credential proof before allowing idempotent registration retry.
      const verified = await verifyWithIdentityToolkit(
        'signInWithPassword',
        email,
        password,
        ...toolkitOptions,
      ).catch(() => {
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
  failureControl?: { sourceIp?: string; hmacSecret?: string; nowMs?: number },
): Promise<SessionIssueResult> {
  const input = parseFields(request.data, ['email', 'password', 'rememberDevice', 'attemptId']);
  const email = normalizeEmail(input['email']);
  const password = normalizePassword(input['password'], 1);
  const mode = normalizeSessionMode(input['rememberDevice']);
  const attemptId = normalizeAttemptId(input['attemptId']);
  const attemptHash = sha256(`signin:${email}:${attemptId}`);

  const { uid } = await verifyPasswordAttempt(
    request, db, verifyWithIdentityToolkit, email, password, failureControl,
  );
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
  verifyCredential: GoogleCredentialVerifier = verifyGoogleCredential,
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

  const input = parseFields(request.data, ['challengeId', 'googleIdToken', 'attemptId', 'bindingSecret']);
  const challengeId = input['challengeId'];
  if (typeof challengeId !== 'string' || !HEX_64.test(challengeId)) {
    throw new HttpsError('invalid-argument', 'The authentication challenge is invalid.');
  }
  const googleIdToken = input['googleIdToken'];
  if (typeof googleIdToken !== 'string' || googleIdToken.length > 8192) {
    throw new HttpsError('invalid-argument', 'The Google sign-in proof is invalid.');
  }
  const attemptId = normalizeAttemptId(input['attemptId']);
  const bindingSecret = input['bindingSecret'];
  if (typeof bindingSecret !== 'string' || !HEX_64.test(bindingSecret)) {
    throw new HttpsError('invalid-argument', 'The Google sign-in attempt proof is invalid.');
  }
  const bindingSecretHash = sha256(bindingSecret);
  const googleCredential = await verifyGoogleCredentialBinding(
    request, googleIdToken, challengeId, verifyCredential,
    verifyCredential.expectedAudience ?? process.env['GOOGLE_OAUTH_CLIENT_ID']?.trim(),
  );

  const authTime = request.auth?.token['auth_time'];
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (typeof authTime !== 'number' || !Number.isFinite(authTime)
      || nowSeconds - authTime > RECENT_NATIVE_AUTH_WINDOW_SECONDS
      || authTime > nowSeconds + 60) {
    throw new HttpsError('unauthenticated', 'Google sign-in has expired. Sign in again.');
  }

  await assertUserNotDisabled(uid, db);

  const nativeKey = sha256(`google-native-token:${googleIdToken}`);
  const nativeRef = db.doc(`consumedNativeAuth/${nativeKey}`);
  const challengeRef = db.doc(`authChallenges/${challengeId}`);
  const secRef = db.doc(`userSecurityState/${uid}`);
  const userRef = db.doc(`users/${uid}`);

  const sessionRecord = await db.runTransaction(async (transaction) => {
    const [nativeSnap, challengeSnap, secSnap, userSnap] = await Promise.all([
      transaction.get(nativeRef),
      transaction.get(challengeRef),
      transaction.get(secRef),
      transaction.get(userRef),
    ]);

    const nowMs = Date.now();
    assertAccountEligibleInTransaction(uid, secSnap, userSnap, transaction, secRef, nowMs);

    if (nativeSnap.exists) {
      const existing = nativeSnap.data();
      const existingMode = existing?.['mode'];
      if (existingMode === 'browser-session' || existingMode === 'remembered') {
        const expectedAttemptHash = sha256(
          `google:${uid}:${authTime}:${challengeId}:${existingMode}:${attemptId}:${bindingSecretHash}`,
        );
        if (
          existing?.['uid'] === uid
          && existing?.['attemptHash'] === expectedAttemptHash
          && typeof existing?.['sessionId'] === 'string'
        ) {
          const existingSessionSnap = await transaction.get(db.doc(`userSessions/${existing['sessionId']}`));
          const existingSession = existingSessionSnap.data();
          if (isReplayableSession(existingSession, uid, existingMode, secSnap, nowMs)) {
            return {
              sessionId: existing['sessionId'] as string,
              mode: existingSession!['mode'] as SessionMode,
              createdAt: existingSession!['createdAt'] as Timestamp,
              expiresAt: existingSession!['expiresAt'] as Timestamp,
            };
          }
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
      || challenge['purpose'] !== 'sign-in'
      || challenge['sessionIdHash'] != null
      || (challenge['mode'] !== 'browser-session' && challenge['mode'] !== 'remembered')
    ) {
      throw new HttpsError('failed-precondition', 'The authentication challenge is expired or invalid.');
    }
    if (challenge['attemptIdHash'] !== sha256(attemptId)
        || challenge['bindingSecretHash'] !== bindingSecretHash) {
      throw new HttpsError('permission-denied', 'The Google sign-in attempt does not match this challenge.');
    }
    const mode = challenge['mode'] as SessionMode;
    const attemptHash = sha256(
      `google:${uid}:${authTime}:${challengeId}:${mode}:${attemptId}:${bindingSecretHash}`,
    );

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
      providerSubject: googleCredential.sub,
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
  failureControl?: { sourceIp?: string; hmacSecret?: string; nowMs?: number },
): Promise<SessionIssueResult> {
  const session = await assertValidSession(request, db, { requireEmailVerified: false });
  const input = parseFields(request.data, ['password']);
  const password = normalizePassword(input['password'], 1);

  const userRecord = await getAuth().getUser(session.uid);
  if (userRecord.disabled || !userRecord.email) {
    throw new HttpsError('permission-denied', 'This account cannot reauthenticate with password.');
  }

  const verified = await verifyPasswordAttempt(
    request, db, verifyWithIdentityToolkit, userRecord.email, password, failureControl,
  );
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
  verifyCredential: GoogleCredentialVerifier = verifyGoogleCredential,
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

  const input = parseFields(request.data, [
    'sessionId', 'challengeId', 'googleIdToken', 'attemptId', 'bindingSecret',
  ]);
  const sessionId = assertValidSessionId(input['sessionId']);
  const challengeId = input['challengeId'];
  if (typeof challengeId !== 'string' || !HEX_64.test(challengeId)) {
    throw new HttpsError('invalid-argument', 'The authentication challenge is invalid.');
  }
  const googleIdToken = input['googleIdToken'];
  if (typeof googleIdToken !== 'string' || googleIdToken.length > 8192) {
    throw new HttpsError('invalid-argument', 'The Google sign-in proof is invalid.');
  }
  const attemptId = normalizeAttemptId(input['attemptId']);
  const bindingSecret = input['bindingSecret'];
  if (typeof bindingSecret !== 'string' || !HEX_64.test(bindingSecret)) {
    throw new HttpsError('invalid-argument', 'The Google sign-in attempt proof is invalid.');
  }
  const bindingSecretHash = sha256(bindingSecret);
  const googleCredential = await verifyGoogleCredentialBinding(
    request, googleIdToken, challengeId, verifyCredential,
    verifyCredential.expectedAudience ?? process.env['GOOGLE_OAUTH_CLIENT_ID']?.trim(),
  );
  const authTime = request.auth?.token['auth_time'];
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (typeof authTime !== 'number' || !Number.isFinite(authTime)
      || nowSeconds - authTime > RECENT_NATIVE_AUTH_WINDOW_SECONDS
      || authTime > nowSeconds + 60) {
    throw new HttpsError('unauthenticated', 'Google reauthentication has expired. Try again.');
  }

  await assertUserNotDisabled(uid, db);

  const nativeKey = sha256(`google-reauth-token:${googleIdToken}`);
  const nativeRef = db.doc(`consumedNativeAuth/${nativeKey}`);
  const challengeRef = db.doc(`authChallenges/${challengeId}`);
  const sessionRef = db.doc(`userSessions/${sessionId}`);
  const secRef = db.doc(`userSecurityState/${uid}`);
  const userRef = db.doc(`users/${uid}`);

  const sessionRecord = await db.runTransaction(async (transaction) => {
    const [nativeSnap, challengeSnap, sessionSnap, secSnap, userSnap] = await Promise.all([
      transaction.get(nativeRef),
      transaction.get(challengeRef),
      transaction.get(sessionRef),
      transaction.get(secRef),
      transaction.get(userRef),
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
    const sec = secSnap.data();
    if (!secSnap.exists || !sec || sec['uid'] !== uid
        || typeof sec['disabled'] !== 'boolean'
        || !(sec['revokedBefore'] instanceof Timestamp)) {
      throw new HttpsError('failed-precondition', 'Account security state requires administrative reconciliation.');
    }
    if (sec['disabled'] === true) {
      throw new HttpsError('permission-denied', 'This account has been disabled.');
    }
    assertProfileCutoffMatchesSecurity(userSnap, sec['revokedBefore']);
    if (session['createdAt'].toMillis() < sec['revokedBefore'].toMillis()) {
      throw new HttpsError('unauthenticated', 'Your session has been revoked.');
    }

    const now = Timestamp.fromMillis(nowMs);
    const challenge = challengeSnap.data();
    if (
      !challengeSnap.exists
      || !challenge
      || challenge['usedAt'] !== null
      || !(challenge['expiresAt'] instanceof Timestamp)
      || challenge['expiresAt'].toMillis() <= nowMs
      || challenge['purpose'] !== 'reauthentication'
      || challenge['uid'] !== uid
      || challenge['sessionIdHash'] !== sha256(sessionId)
      || challenge['mode'] !== session['mode']
    ) {
      throw new HttpsError('failed-precondition', 'The reauthentication challenge is expired or invalid.');
    }
    if (challenge['attemptIdHash'] !== sha256(attemptId)
        || challenge['bindingSecretHash'] !== bindingSecretHash) {
      throw new HttpsError('permission-denied', 'The Google sign-in attempt does not match this challenge.');
    }
    const attemptHash = sha256(
      `google-reauth:${uid}:${authTime}:${sessionId}:${challengeId}:${attemptId}:${bindingSecretHash}`,
    );
    transaction.update(challengeRef, {
      usedAt: now,
      usedByUid: uid,
    });
    transaction.create(nativeRef, {
      uid,
      authTime,
      sessionId,
      attemptHash,
      providerSubject: googleCredential.sub,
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
    const userRef = db.doc(`users/${session.uid}`);
    const securityRef = db.doc(`userSecurityState/${session.uid}`);
    const [userSnap, securitySnap] = await Promise.all([
      transaction.get(userRef),
      transaction.get(securityRef),
    ]);
    const previousSecurityCutoff = securitySnap.data()?.['revokedBefore'];
    const previousProfileCutoff = userSnap.data()?.['sessionRevokedBefore'];
    if ((previousSecurityCutoff != null && !(previousSecurityCutoff instanceof Timestamp))
        || (previousProfileCutoff != null && !(previousProfileCutoff instanceof Timestamp))) {
      throw new HttpsError('failed-precondition', 'Account security state requires administrative reconciliation.');
    }
    const cutoff = Timestamp.fromMillis(Math.max(
      now.toMillis(),
      session.createdAt.toMillis(),
      previousSecurityCutoff instanceof Timestamp ? previousSecurityCutoff.toMillis() : 0,
      previousProfileCutoff instanceof Timestamp ? previousProfileCutoff.toMillis() : 0,
    ) + 1);
    transaction.set(securityRef, {
      uid: session.uid,
      revokedBefore: cutoff,
      updatedAt: now,
    }, { merge: true });
    if (userSnap.exists) transaction.update(userRef, { sessionRevokedBefore: cutoff });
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
): Promise<{
  deleted: number;
  collections: Array<{
    collection: string;
    eligibleRecordsObserved: number;
    deletedRecords: number;
    failedDeletions: number;
    oldestEligibleAgeMs: number | null;
    backlogTruncated: boolean;
  }>;
}> {
  const batchLimit = 200;
  const observationLimit = batchLimit + 1;
  const minimumTimestamp = Timestamp.fromMillis(-62135596800000);
  const targets: Array<{ collection: string; field: string; cutoff: Timestamp }> = [
    { collection: 'authChallenges', field: 'expiresAt', cutoff: Timestamp.fromMillis(nowMs - 60 * 60 * 1000) },
    { collection: 'authChallengeAdmission', field: 'expiresAt', cutoff: Timestamp.fromMillis(nowMs) },
    { collection: 'sessionAttempts', field: 'createdAt', cutoff: Timestamp.fromMillis(nowMs - 24 * 60 * 60 * 1000) },
    { collection: 'consumedNativeAuth', field: 'createdAt', cutoff: Timestamp.fromMillis(nowMs - 24 * 60 * 60 * 1000) },
    { collection: 'authRateLimits', field: 'windowStart', cutoff: Timestamp.fromMillis(nowMs - 24 * 60 * 60 * 1000) },
    { collection: 'userSessions', field: 'expiresAt', cutoff: Timestamp.fromMillis(nowMs - 7 * 24 * 60 * 60 * 1000) },
  ];
  let deleted = 0;
  const collections = [];
  for (const target of targets) {
    let snapshot: FirebaseFirestore.QuerySnapshot;
    try {
      snapshot = await db
        .collection(target.collection)
        .where(target.field, '>=', minimumTimestamp)
        .where(target.field, '<=', target.cutoff)
        .orderBy(target.field, 'asc')
        .limit(observationLimit)
        .get();
    } catch (error) {
      logger.error('Session security record cleanup query failed.', {
        collection: target.collection,
        errorCode: getCleanupErrorCode(error),
      });
      throw new Error('Session security record cleanup could not query eligible records.');
    }

    const candidates = snapshot.docs.slice(0, batchLimit);
    const oldestValue = snapshot.docs[0]?.get(target.field);
    const oldestEligibleAgeMs = oldestValue instanceof Timestamp
      ? Math.max(0, nowMs - oldestValue.toMillis())
      : null;
    let deletedRecords = 0;
    let failedDeletions = 0;
    if (candidates.length > 0) {
      const batch = db.batch();
      for (const docSnap of candidates) {
        if (!docSnap.updateTime) {
          logger.error('Session security record cleanup selection lacked an update time.', {
            collection: target.collection,
            errorCode: 'missing-update-time',
          });
          throw new Error('Session security record cleanup requires update-time preconditions.');
        }
        batch.delete(docSnap.ref, { lastUpdateTime: docSnap.updateTime });
      }
      try {
        await batch.commit();
        deletedRecords = candidates.length;
        deleted += deletedRecords;
      } catch (error) {
        failedDeletions = candidates.length;
        logger.error('Session security record cleanup batch failed.', {
          collection: target.collection,
          failedDeletions,
          errorCode: getCleanupErrorCode(error),
        });
        throw new Error('Session security record cleanup batch failed.');
      }
    }
    const collectionResult = {
      collection: target.collection,
      eligibleRecordsObserved: snapshot.size,
      deletedRecords,
      failedDeletions,
      oldestEligibleAgeMs,
      backlogTruncated: snapshot.size > batchLimit,
    };
    collections.push(collectionResult);
    logger.info('Session security record cleanup collection completed.', collectionResult);
  }
  return { deleted, collections };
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
  const secRef = db.doc(`userSecurityState/${params.uid}`);
  const userRef = db.doc(`users/${params.uid}`);

  const record = await db.runTransaction(async (transaction) => {
    const [attemptSnap, secSnap, userSnap] = await Promise.all([
      transaction.get(attemptRef),
      transaction.get(secRef),
      transaction.get(userRef),
    ]);

    const nowMs = Date.now();
    assertAccountEligibleInTransaction(params.uid, secSnap, userSnap, transaction, secRef, nowMs);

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
  transaction: FirebaseFirestore.Transaction,
  secRef: FirebaseFirestore.DocumentReference,
  nowMs: number,
): void {
  if (!secSnap.exists) {
    if (userSnap.exists) {
      throw new HttpsError('failed-precondition', 'Account security state requires administrative reconciliation.');
    }
    transaction.create(secRef, {
      uid,
      disabled: false,
      revokedBefore: Timestamp.fromMillis(0),
      updatedAt: Timestamp.fromMillis(nowMs),
    });
  } else {
    const sec = secSnap.data();
    if (!sec || sec['uid'] !== uid || typeof sec['disabled'] !== 'boolean'
        || !(sec['revokedBefore'] instanceof Timestamp)) {
      throw new HttpsError('failed-precondition', 'Account security state requires administrative reconciliation.');
    }
    if (sec['disabled'] === true) {
      throw new HttpsError('permission-denied', 'This account has been disabled.');
    }
    assertProfileCutoffMatchesSecurity(userSnap, sec['revokedBefore']);
  }
  if (userSnap.exists) {
    const status = userSnap.data()?.['accountStatus'];
    if (status === 'suspended' || status === 'deleted') {
      throw new HttpsError('permission-denied', 'This account is unavailable.');
    }
  }
}

function assertProfileCutoffMatchesSecurity(
  userSnap: FirebaseFirestore.DocumentSnapshot,
  cutoff: Timestamp,
): void {
  if (!userSnap.exists) return;
  const profileCutoff = userSnap.data()?.['sessionRevokedBefore'];
  if (!(profileCutoff instanceof Timestamp) || !profileCutoff.isEqual(cutoff)) {
    throw new HttpsError('failed-precondition', 'Account security state requires administrative reconciliation.');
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
  const sec = secSnap.data();
  if (!secSnap.exists || !sec || sec['uid'] !== uid
      || sec['disabled'] !== false || !(sec['revokedBefore'] instanceof Timestamp)
      || session['createdAt'].toMillis() < sec['revokedBefore'].toMillis()) {
    return false;
  }
  return true;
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
  options?: { appCheckToken?: string },
) => Promise<{ uid: string }>;

async function verifyPasswordAttempt(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
  verifyWithIdentityToolkit: IdentityToolkitClient,
  email: string,
  password: string,
  failureControl?: { sourceIp?: string; hmacSecret?: string; nowMs?: number },
): Promise<{ uid: string }> {
  const appCheckToken = extractAppCheckHeader(request);
  const toolkitOptions: [options?: { appCheckToken?: string }] = appCheckToken
    ? [{ appCheckToken }]
    : [];
  try {
    return await verifyWithIdentityToolkit('signInWithPassword', email, password, ...toolkitOptions);
  } catch (error) {
    if (!isRecord(error) || error['code'] !== 'unauthenticated') throw error;
    const hmacSecret = failureControl?.hmacSecret ?? SOURCE_HMAC_SECRET.value();
    assertSourceHmacSecret(hmacSecret);
    const nowMs = failureControl?.nowMs ?? Date.now();
    const sourceIp = failureControl?.sourceIp
      ?? readTrustedSourceIp(request, hmacSecret, nowMs);
    const cooldownActive = await recordPasswordFailure(
      db,
      sourceIp,
      hmacSecret,
      nowMs,
    );
    if (cooldownActive) {
      throw new HttpsError(
        'resource-exhausted',
        'Too many failed sign-in attempts from this network. Try again in 15 minutes.',
      );
    }
    throw error;
  }
}

function readTrustedSourceIp(
  request: CallableRequest<unknown>,
  hmacSecret: string,
  nowMs: number,
): string {
  const headers = request.rawRequest?.headers;
  const sourceValue = headers?.['x-openstay-verified-client-ip'];
  const timestampValue = headers?.['x-openstay-ingress-timestamp-ms'];
  const signatureValue = headers?.['x-openstay-ingress-signature'];
  if (typeof sourceValue !== 'string'
      || typeof timestampValue !== 'string'
      || !/^\d{1,16}$/.test(timestampValue)
      || typeof signatureValue !== 'string'
      || !/^[a-f0-9]{64}$/.test(signatureValue)) {
    throw new HttpsError('failed-precondition', 'Password abuse-control source is unavailable.');
  }
  const signedAtMs = Number(timestampValue);
  if (!Number.isSafeInteger(signedAtMs)
      || Math.abs(nowMs - signedAtMs) > TRUSTED_INGRESS_ATTESTATION_MAX_AGE_MS) {
    throw new HttpsError('failed-precondition', 'Password abuse-control source is stale.');
  }
  const sourceIp = normalizeTrustedSourceIp(sourceValue);
  const expectedSignature = createHmac('sha256', hmacSecret)
    .update(`openstay-trusted-ingress-v1:${signedAtMs}:${sourceIp}`)
    .digest();
  if (!timingSafeEqual(Buffer.from(signatureValue, 'hex'), expectedSignature)) {
    throw new HttpsError('failed-precondition', 'Password abuse-control source is untrusted.');
  }
  return sourceIp;
}

function normalizeTrustedSourceIp(value: string): string {
  if (value !== value.trim() || value.includes(',') || isIP(value) === 0) {
    throw new HttpsError('failed-precondition', 'Password abuse-control source is invalid.');
  }
  if (isIP(value) === 4) return value;
  if (value.includes('%')) {
    throw new HttpsError('failed-precondition', 'Password abuse-control source is invalid.');
  }
  const normalized = new URL(`http://[${value}]/`).hostname.slice(1, -1).toLowerCase();
  const mappedIpv4 = /^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/.exec(normalized);
  if (!mappedIpv4) return normalized;
  const high = Number.parseInt(mappedIpv4[1], 16);
  const low = Number.parseInt(mappedIpv4[2], 16);
  return [
    high >>> 8,
    high & 0xff,
    low >>> 8,
    low & 0xff,
  ].join('.');
}

async function recordPasswordFailure(
  db: FirebaseFirestore.Firestore,
  sourceIp: string,
  hmacSecret: string,
  nowMs: number,
): Promise<boolean> {
  assertSourceHmacSecret(hmacSecret);
  const canonicalSourceIp = normalizeTrustedSourceIp(sourceIp);
  const sourceKey = createHmac('sha256', hmacSecret)
    .update('openstay-password-source-v1:')
    .update(canonicalSourceIp)
    .digest('hex');
  const ref = db.doc(`authRateLimits/${sourceKey}`);
  const now = Timestamp.fromMillis(nowMs);
  const cutoffMs = nowMs - PASSWORD_FAILURE_WINDOW_MS;

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) {
      transaction.create(ref, {
        windowStart: now,
        failureTimes: [now],
        cooldownUntil: null,
        updatedAt: now,
      });
      return false;
    }

    const record = snapshot.data();
    const failureTimes = record?.['failureTimes'];
    const cooldownUntil = record?.['cooldownUntil'];
    const windowStart = record?.['windowStart'];
    if (!Array.isArray(failureTimes)
        || failureTimes.length > MAX_PASSWORD_FAILURES_PER_SOURCE
        || !failureTimes.every((time) => time instanceof Timestamp)
        || (cooldownUntil !== null && !(cooldownUntil instanceof Timestamp))
        || !(windowStart instanceof Timestamp)
        || (failureTimes.length > 0
          && windowStart.toMillis() !== failureTimes[failureTimes.length - 1].toMillis())) {
      throw new HttpsError(
        'failed-precondition',
        'Password abuse-control state requires administrative reconciliation.',
      );
    }

    if (cooldownUntil instanceof Timestamp && cooldownUntil.toMillis() > nowMs) return true;

    const recentFailures = failureTimes.filter((time) => time.toMillis() > cutoffMs);
    recentFailures.push(now);
    const reachedLimit = recentFailures.length >= MAX_PASSWORD_FAILURES_PER_SOURCE;
    transaction.set(ref, {
      windowStart: now,
      failureTimes: recentFailures,
      cooldownUntil: reachedLimit
        ? Timestamp.fromMillis(nowMs + PASSWORD_FAILURE_COOLDOWN_MS)
        : null,
      updatedAt: now,
    });
    return reachedLimit;
  });
}

function assertSourceHmacSecret(value: string): void {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') < 32) {
    throw new HttpsError('failed-precondition', 'Password abuse-control is not configured.');
  }
}

async function verifyGoogleCredential(idToken: string): Promise<VerifiedGoogleCredential> {
  const audience = process.env['GOOGLE_OAUTH_CLIENT_ID']?.trim();
  if (!audience) {
    throw new HttpsError('failed-precondition', 'Google sign-in verification is not configured.');
  }
  try {
    const ticket = await new OAuth2Client(audience).verifyIdToken({ idToken, audience });
    const payload = ticket.getPayload();
    if (typeof payload?.sub !== 'string'
        || typeof payload.nonce !== 'string'
        || typeof payload.iss !== 'string'
        || (typeof payload.aud !== 'string' && !Array.isArray(payload.aud))
        || (Array.isArray(payload.aud) && payload.aud.some((audience) => typeof audience !== 'string'))
        || (payload.azp !== undefined && typeof payload.azp !== 'string')
        || typeof payload.exp !== 'number'
        || typeof payload.iat !== 'number') {
      throw new Error('Google ID token is missing required claims.');
    }
    return {
      sub: payload.sub,
      nonce: payload.nonce,
      issuer: payload.iss,
      audience: payload.aud,
      ...(typeof payload.azp === 'string' ? { authorizedParty: payload.azp } : {}),
      expiresAtSeconds: payload.exp,
      issuedAtSeconds: payload.iat,
    };
  } catch {
    throw new HttpsError('unauthenticated', 'Google sign-in proof is invalid. Sign in again.');
  }
}

async function verifyGoogleCredentialBinding(
  request: CallableRequest<unknown>,
  idToken: string,
  challengeId: string,
  verifyCredential: GoogleCredentialVerifier,
  expectedAudience: string | undefined,
): Promise<VerifiedGoogleCredential> {
  const firebaseMeta = request.auth?.token['firebase'] as Record<string, unknown> | undefined;
  const credential = await verifyCredential(idToken);
  const nowSeconds = Math.floor(Date.now() / 1000);
  const audiences = Array.isArray(credential.audience) ? credential.audience : [credential.audience];
  const audienceIsValid = audiences.length > 0
    && audiences.every((audience) => typeof audience === 'string' && audience.length > 0)
    && audiences.includes(expectedAudience ?? '');
  if (!expectedAudience
      || (credential.issuer !== 'https://accounts.google.com' && credential.issuer !== 'accounts.google.com')
      || !audienceIsValid
      || (credential.authorizedParty !== undefined && credential.authorizedParty !== expectedAudience)
      || (audiences.length > 1 && credential.authorizedParty !== expectedAudience)
      || !Number.isSafeInteger(credential.expiresAtSeconds)
      || credential.expiresAtSeconds <= nowSeconds
      || !Number.isSafeInteger(credential.issuedAtSeconds)
      || credential.issuedAtSeconds > nowSeconds + 60) {
    throw new HttpsError('unauthenticated', 'Google sign-in proof is invalid. Sign in again.');
  }
  if (typeof credential.nonce !== 'string' || credential.nonce !== challengeId) {
    throw new HttpsError('permission-denied', 'The Google sign-in proof does not match this attempt.');
  }
  const firebaseIdentities = firebaseMeta?.['identities'];
  const googleIdentities = isRecord(firebaseIdentities) ? firebaseIdentities['google.com'] : null;
  if (!Array.isArray(googleIdentities) || !googleIdentities.includes(credential.sub)) {
    throw new HttpsError('permission-denied', 'The Google sign-in identity does not match this account.');
  }
  return credential;
}

function extractAppCheckHeader(request: CallableRequest<unknown>): string | undefined {
  const raw = request.rawRequest?.headers?.['x-firebase-appcheck'];
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 && /^[A-Za-z0-9._-]+$/.test(trimmed) ? trimmed : undefined;
}

async function defaultIdentityToolkitClient(
  operation: 'signUp' | 'signInWithPassword',
  email: string,
  password: string,
  options?: { appCheckToken?: string },
): Promise<{ uid: string }> {
  const emulatorHost = process.env['FIREBASE_AUTH_EMULATOR_HOST']?.trim();
  const configuredApiKey = process.env['OPENSTAY_FIREBASE_WEB_API_KEY']?.trim();
  const apiKey = emulatorHost ? (configuredApiKey || 'demo-openstay-emulator-key') : configuredApiKey;
  if (!apiKey) {
    throw new HttpsError('failed-precondition', 'Authentication service configuration is incomplete.');
  }

  const baseUrl = emulatorHost
    ? `http://${emulatorHost}/identitytoolkit.googleapis.com/v1`
    : 'https://identitytoolkit.googleapis.com/v1';
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (!emulatorHost && options?.appCheckToken) {
    headers['x-firebase-appcheck'] = options.appCheckToken;
  }

  let response: Response;
  try {
    response = await fetch(
      `${baseUrl}/accounts:${operation}?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ email, password, returnSecureToken: true }),
      },
    );
  } catch {
    throw new HttpsError('unavailable', 'Authentication service is temporarily unavailable.');
  }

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
    if (code.includes('INVALID_EMAIL')) {
      throw new HttpsError('invalid-argument', 'Enter a valid email address.');
    }
    if (/app check/i.test(code)) {
      throw new HttpsError('failed-precondition', 'App verification failed. Refresh the page and try again.');
    }
    if (
      code.includes('OPERATION_NOT_ALLOWED')
      || code.includes('API_KEY_INVALID')
      || code.includes('CONFIGURATION_NOT_FOUND')
    ) {
      throw new HttpsError('failed-precondition', 'Authentication service configuration is incomplete.');
    }
    if (response.status >= 500) {
      throw new HttpsError('unavailable', 'Authentication service is temporarily unavailable.');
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

function getCleanupErrorCode(error: unknown): string {
  return isRecord(error) && (typeof error['code'] === 'string' || typeof error['code'] === 'number')
    ? String(error['code'])
    : 'unknown';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
