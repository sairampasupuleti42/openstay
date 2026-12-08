import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { after, test } from 'node:test';
import { deleteApp as deleteAdminApp, initializeApp as initializeAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { deleteApp, initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  signInWithCustomToken,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import {
  connectFirestoreEmulator,
  doc,
  getDocFromServer,
  getFirestore as getClientFirestore,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import {
  assertValidSession,
  BROWSER_SESSION_MAX_AGE_MS,
  CHALLENGE_ADMISSION_WINDOW_MS,
  createChallengeHandler,
  establishGoogleSessionHandler,
  MAX_CHALLENGES_PER_ADMISSION_WINDOW,
  purgeSessionRecords,
  reauthenticateGoogleSessionHandler,
  reauthenticatePasswordSessionHandler,
  registerPasswordSessionHandler,
  REMEMBERED_SESSION_MAX_AGE_MS,
  MAX_PASSWORD_FAILURES_PER_SOURCE,
  revokeAllUserSessionsHandler,
  revokeCurrentSessionHandler,
  sessionCorrelationId,
  signInPasswordSessionHandler,
} from '../lib/auth/sessions.js';
import { suspendAccount, reactivateAccount } from '../lib/hosting/account-suspension.js';
import { readDataExportPage } from '../lib/account/data-export.js';
import { readLifecycle } from '../lib/account/account-lifecycle.js';

const TEST_GOOGLE_AUDIENCE = 'synthetic-google-client-id-for-claim-tests';

if (!process.env.FIRESTORE_EMULATOR_HOST
    || !process.env.FIREBASE_AUTH_EMULATOR_HOST
    || process.env.GCLOUD_PROJECT !== 'demo-openstay') {
  throw new Error('Session security tests require the demo-openstay Auth and Firestore emulators.');
}

const adminApp = initializeAdminApp({ projectId: 'demo-openstay' });
const db = getFirestore(adminApp);
const adminAuth = getAdminAuth(adminApp);

after(async () => {
  await deleteAdminApp(adminApp);
});

function createClient(name) {
  const app = initializeApp({ projectId: 'demo-openstay', apiKey: 'demo-openstay-key' }, name);
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  const firestore = getClientFirestore(app);
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  connectFirestoreEmulator(firestore, host, Number(port));
  return { app, auth, firestore };
}

function createGoogleAttempt(uid, challengeId, attemptId, {
  authTime = Math.floor(Date.now() / 1000),
  tokenId,
  nonce = challengeId,
  sub = `google-subject-${uid}`,
  identitySub = sub,
  issuer = 'https://accounts.google.com',
  audience = TEST_GOOGLE_AUDIENCE,
  authorizedParty,
  expiresAtSeconds = Math.floor(Date.now() / 1000) + 3600,
  issuedAtSeconds = Math.floor(Date.now() / 1000) - 1,
  bindingSecret = googleBindingSecret(attemptId),
}) {
  const request = {
    auth: {
      uid,
      token: {
        email_verified: true,
        auth_time: authTime,
        firebase: {
          sign_in_provider: 'google.com',
          identities: { 'google.com': [identitySub] },
        },
      },
    },
    data: { challengeId, googleIdToken: tokenId, attemptId, bindingSecret },
  };
  const verify = async (idToken) => {
    if (idToken !== tokenId) throw new Error('Unexpected Google test token.');
    return {
      sub, nonce, issuer, audience, authorizedParty, expiresAtSeconds, issuedAtSeconds,
    };
  };
  verify.expectedAudience = TEST_GOOGLE_AUDIENCE;
  return { request, verify };
}

function googleBindingSecret(attemptId) {
  return createHash('sha256').update(`binding-secret:${attemptId}`).digest('hex');
}

function hashForTest(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function createGoogleChallenge(rememberDevice, attemptId, sessionRequest) {
  const bindingSecret = googleBindingSecret(attemptId);
  const data = { attemptId, bindingSecretHash: hashForTest(bindingSecret) };
  if (sessionRequest) {
    data.sessionId = sessionRequest.auth.token.sid;
  } else {
    data.rememberDevice = rememberDevice;
  }
  const challenge = await createChallengeHandler({
    ...(sessionRequest ?? {}),
    data,
  }, db);
  return { ...challenge, attemptId, bindingSecret };
}

test('password registration and sign-in enforce default 8h, opt-in 30d, idempotent retry, and refresh stability', async () => {
  const email = 'session-lifecycle@example.invalid';
  const password = 'synthetic-password-123';
  const attemptId = 'attempt-register-0001';

  const registered = await registerPasswordSessionHandler(
    { data: { email, password, attemptId } },
    db,
  );
  assert.equal(registered.mode, 'browser-session');
  assert.match(registered.sessionId, /^[a-f0-9]{64}$/);
  assert.equal(registered.expiresAtMs - registered.createdAtMs, BROWSER_SESSION_MAX_AGE_MS);

  const retried = await registerPasswordSessionHandler(
    { data: { email, password, attemptId } },
    db,
  );
  assert.equal(retried.sessionId, registered.sessionId);
  assert.equal(retried.expiresAtMs, registered.expiresAtMs);

  const client = createClient('session-client-refresh');
  try {
    const cred = await signInWithCustomToken(client.auth, registered.customToken);
    const initialToken = await cred.user.getIdTokenResult();
    assert.equal(initialToken.claims['sid'], registered.sessionId);

    const refreshedToken = await cred.user.getIdTokenResult(true);
    assert.equal(refreshedToken.claims['sid'], registered.sessionId);
    const stored = (await db.doc(`userSessions/${registered.sessionId}`).get()).data();
    assert.equal(stored['expiresAt'].toMillis(), registered.expiresAtMs);

    const remembered = await signInPasswordSessionHandler(
      {
        data: {
          email,
          password,
          rememberDevice: true,
          attemptId: 'attempt-remembered-0001',
        },
      },
      db,
    );
    assert.equal(remembered.mode, 'remembered');
    assert.notEqual(remembered.sessionId, registered.sessionId);
    assert.equal(remembered.expiresAtMs - remembered.createdAtMs, REMEMBERED_SESSION_MAX_AGE_MS);

    await assert.rejects(
      signInPasswordSessionHandler(
        {
          data: {
            email,
            password,
            rememberDevice: false,
            attemptId: 'attempt-remembered-0001',
          },
        },
        db,
      ),
      /already been used/i,
    );
  } finally {
    await deleteApp(client.app);
  }
});

test('reauthentication preserves sid and fixed expiresAt without extending deadline', async () => {
  const email = 'session-reauth@example.invalid';
  const password = 'synthetic-password-123';
  const issued = await registerPasswordSessionHandler(
    { data: { email, password, rememberDevice: false, attemptId: 'attempt-reauth-0001' } },
    db,
  );
  const client = createClient('session-reauth-client');
  try {
    const cred = await signInWithCustomToken(client.auth, issued.customToken);
    const reauthed = await reauthenticatePasswordSessionHandler(
      {
        auth: { uid: cred.user.uid, token: { email_verified: true, sid: issued.sessionId } },
        data: { password },
      },
      db,
    );
    assert.equal(reauthed.sessionId, issued.sessionId);
    assert.equal(reauthed.expiresAtMs, issued.expiresAtMs);
    const reauthCred = await signInWithCustomToken(client.auth, reauthed.customToken);
    const token = await reauthCred.user.getIdTokenResult(true);
    assert.equal(token.claims['sid'], issued.sessionId);
  } finally {
    await deleteApp(client.app);
  }
});

test('independent Google reauth events in the same second remain distinct and fixed-expiry', async () => {
  const email = 'google-reauth-same-second@example.invalid';
  const password = 'synthetic-password-123';
  const issued = await registerPasswordSessionHandler(
    { data: { email, password, attemptId: 'google-reauth-session-0001' } }, db,
  );
  const uid = (await adminAuth.getUserByEmail(email)).uid;
  const sessionRequest = {
    auth: { uid, token: { email_verified: true, sid: issued.sessionId } },
    data: {},
  };
  const authTime = Math.floor(Date.now() / 1000);
  const firstChallenge = await createGoogleChallenge(false, 'google-reauth-event-0001', sessionRequest);
  const first = createGoogleAttempt(uid, firstChallenge.challengeId, firstChallenge.attemptId, {
    authTime,
    tokenId: 'google-reauth-first-token',
    bindingSecret: firstChallenge.bindingSecret,
  });
  const firstRequest = {
    ...first.request,
    data: { ...first.request.data, sessionId: issued.sessionId },
  };
  const firstResult = await reauthenticateGoogleSessionHandler(firstRequest, db, first.verify);
  assert.equal(firstResult.sessionId, issued.sessionId);
  assert.equal(firstResult.expiresAtMs, issued.expiresAtMs);
  await assert.rejects(
    reauthenticateGoogleSessionHandler(firstRequest, db, first.verify),
    (error) => error.code === 'already-exists',
  );

  const secondChallenge = await createGoogleChallenge(false, 'google-reauth-event-0002', sessionRequest);
  const second = createGoogleAttempt(uid, secondChallenge.challengeId, secondChallenge.attemptId, {
    authTime,
    tokenId: 'google-reauth-second-token',
    bindingSecret: secondChallenge.bindingSecret,
  });
  const secondRequest = {
    ...second.request,
    data: { ...second.request.data, sessionId: issued.sessionId },
  };
  await db.doc(`users/${uid}`).set({
    uid, accountStatus: 'active', sessionRevokedBefore: Timestamp.fromMillis(1),
  });
  await assert.rejects(
    reauthenticateGoogleSessionHandler(secondRequest, db, second.verify),
    (error) => error.code === 'failed-precondition',
  );
  await db.doc(`users/${uid}`).update({ sessionRevokedBefore: Timestamp.fromMillis(0) });
  const secondResult = await reauthenticateGoogleSessionHandler(secondRequest, db, second.verify);
  assert.equal(secondResult.sessionId, issued.sessionId);
  assert.equal(secondResult.expiresAtMs, issued.expiresAtMs);
  assert.equal((await db.collection('consumedNativeAuth')
    .where('sessionId', '==', issued.sessionId).get()).size, 2);
});

test('Google session establishment binds provider nonce and session mode to the one-time challenge', async () => {
  const created = await adminAuth.createUser({ email: 'google-user@example.invalid', emailVerified: true });
  const uid = created.uid;
  const authTime = Math.floor(Date.now() / 1000);
  const challenge = await createGoogleChallenge(false, 'google-attempt-0001');

  await assert.rejects(
    establishGoogleSessionHandler(
      {
        auth: {
          uid,
          token: {
            email_verified: true,
            auth_time: authTime,
            firebase: { sign_in_provider: 'password' },
          },
        },
        data: { challengeId: challenge.challengeId, attemptId: challenge.attemptId },
      },
      db,
    ),
    /Google sign-in is required/i,
  );

  const stolenProof = createGoogleAttempt(uid, challenge.challengeId, 'attacker-google-attempt-01', {
    authTime,
    tokenId: 'google-shared-proof',
  });
  await assert.rejects(establishGoogleSessionHandler(
    stolenProof.request, db, stolenProof.verify,
  ), (error) => error.code === 'permission-denied');

  const googleAttempt = createGoogleAttempt(uid, challenge.challengeId, challenge.attemptId, {
    authTime, tokenId: 'google-shared-proof',
    bindingSecret: challenge.bindingSecret,
  });
  const first = await establishGoogleSessionHandler(googleAttempt.request, db, googleAttempt.verify);
  assert.equal(first.mode, 'browser-session');

  await purgeSessionRecords(db);
  const idempotent = await establishGoogleSessionHandler(googleAttempt.request, db, googleAttempt.verify);
  assert.equal(idempotent.sessionId, first.sessionId);
  assert.equal(idempotent.expiresAtMs, first.expiresAtMs);

  await assert.rejects(establishGoogleSessionHandler({
    ...googleAttempt.request,
    data: { ...googleAttempt.request.data, rememberDevice: true },
  }, db, googleAttempt.verify), (error) => error.code === 'invalid-argument');

  const challenge2 = await createGoogleChallenge(true, 'google-attempt-0002');
  const unrelatedAttempt = createGoogleAttempt(uid, challenge2.challengeId, 'google-attempt-0002', {
    authTime, tokenId: 'google-unrelated-proof', nonce: challenge.challengeId,
    bindingSecret: challenge2.bindingSecret,
  });
  await assert.rejects(
    establishGoogleSessionHandler(unrelatedAttempt.request, db, unrelatedAttempt.verify),
    (error) => error.code === 'permission-denied',
  );
  await assert.rejects(
    establishGoogleSessionHandler({
      ...googleAttempt.request,
      data: { ...googleAttempt.request.data, attemptId: 'google-replayed-attempt-02' },
    }, db, googleAttempt.verify),
    (error) => error.code === 'already-exists',
  );
});

test('Firestore Rules and Cloud Functions enforce per-device expiry, revocation, and account-wide revocation', async () => {
  const email = 'session-enforcement@example.invalid';
  const password = 'synthetic-password-123';
  const deviceA = await registerPasswordSessionHandler(
    { data: { email, password, rememberDevice: false, attemptId: 'attempt-enforce-a-0001' } },
    db,
  );
  const deviceB = await signInPasswordSessionHandler(
    { data: { email, password, rememberDevice: true, attemptId: 'attempt-enforce-b-0001' } },
    db,
  );
  const uid = (await adminAuth.getUserByEmail(email)).uid;
  await adminAuth.updateUser(uid, { emailVerified: true });
  await db.doc(`users/${uid}`).set({
    uid,
    displayName: 'Session Member',
    username: 'session_member',
    languages: [],
    interests: [],
    roles: ['traveller'],
    accountStatus: 'active',
    verificationStatus: 'unverified',
    sessionRevokedBefore: Timestamp.fromMillis(0),
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  });
  await db.doc(`userPrivate/${uid}`).set({
    uid,
    privatePreferences: {},
    updatedAt: Timestamp.now(),
  });
  await db.doc('publishedStayReviews/public-review-1').set({
    reviewId: 'public-review-1',
    subjectUid: uid,
    rating: 5,
    text: null,
    status: 'published',
    publishedAt: Timestamp.now(),
  });

  const clientNative = createClient('enforcement-native');
  const clientA = createClient('enforcement-a');
  const clientB = createClient('enforcement-b');
  try {
    // 1. Legacy/native token without sid is rejected by both Firestore Rules and Functions.
    await signInWithEmailAndPassword(clientNative.auth, email, password);
    await assert.rejects(getDocFromServer(doc(clientNative.firestore, `userPrivate/${uid}`)), /permission/i);
    await assert.rejects(
      setDoc(doc(clientNative.firestore, `userPrivate/${uid}`), {
        uid,
        privatePreferences: { forged: true },
        updatedAt: serverTimestamp(),
      }),
      /permission/i,
    );
    await assert.rejects(
      readLifecycle({ auth: { uid, token: { email_verified: true } }, data: {} }, db),
      /session is missing or invalid/i,
    );

    // Public review projection remains readable without a session.
    const publicSnap = await getDocFromServer(doc(clientNative.firestore, 'publishedStayReviews/public-review-1'));
    assert.equal(publicSnap.exists(), true);

    // 2. Both devices work initially.
    await signInWithCustomToken(clientA.auth, deviceA.customToken);
    await signInWithCustomToken(clientB.auth, deviceB.customToken);
    assert.equal((await getDocFromServer(doc(clientA.firestore, `userPrivate/${uid}`))).exists(), true);
    assert.equal((await getDocFromServer(doc(clientB.firestore, `userPrivate/${uid}`))).exists(), true);
    const lifecycleA = await readLifecycle(
      { auth: { uid, token: { email_verified: true, sid: deviceA.sessionId } }, data: {} },
      db,
    );
    assert.equal(lifecycleA.status, 'active');

    // 3. Revoking Device A denies Device A in Rules and Functions while Device B remains valid.
    await revokeCurrentSessionHandler(
      { auth: { uid, token: { email_verified: true, sid: deviceA.sessionId } }, data: {} },
      db,
    );
    await assert.rejects(getDocFromServer(doc(clientA.firestore, `userPrivate/${uid}`)), /permission/i);
    await assert.rejects(
      readDataExportPage(
        { auth: { uid, token: { email_verified: true, sid: deviceA.sessionId } }, data: { category: 'account' } },
        db,
      ),
      /revoked/i,
    );
    assert.equal((await getDocFromServer(doc(clientB.firestore, `userPrivate/${uid}`))).exists(), true);
    await assertValidSession(
      { auth: { uid, token: { email_verified: true, sid: deviceB.sessionId } }, data: {} },
      db,
    );

    // 4. Tampered expiresAt (beyond mode limit) is rejected by both Rules and Functions.
    const tamperedId = createHash('sha256').update('tampered-session').digest('hex');
    const now = Timestamp.now();
    await db.doc(`userSessions/${tamperedId}`).set({
      sessionId: tamperedId,
      uid,
      mode: 'browser-session',
      createdAt: now,
      expiresAt: Timestamp.fromMillis(now.toMillis() + REMEMBERED_SESSION_MAX_AGE_MS),
      revokedAt: null,
    });
    await assert.rejects(
      assertValidSession(
        { auth: { uid, token: { email_verified: true, sid: tamperedId } }, data: {} },
        db,
      ),
      /invalid/i,
    );

    // 5. Account-wide revocation rejects Device B in both Rules and Functions.
    await revokeAllUserSessionsHandler(
      { auth: { uid, token: { email_verified: true, sid: deviceB.sessionId } }, data: {} },
      db,
    );
    await assert.rejects(getDocFromServer(doc(clientB.firestore, `userPrivate/${uid}`)), /permission/i);
    await assert.rejects(
      readLifecycle(
        { auth: { uid, token: { email_verified: true, sid: deviceB.sessionId } }, data: {} },
        db,
      ),
      /revoked/i,
    );
  } finally {
    await Promise.all([clientNative, clientA, clientB].map(({ app }) => deleteApp(app)));
  }
});

test('expired sessions are rejected at exact boundary by Firestore Rules and Cloud Functions', async () => {
  const email = 'session-expiry@example.invalid';
  const password = 'synthetic-password-123';
  const issued = await registerPasswordSessionHandler(
    { data: { email, password, rememberDevice: false, attemptId: 'attempt-expiry-0001' } },
    db,
  );
  const uid = (await adminAuth.getUserByEmail(email)).uid;
  await adminAuth.updateUser(uid, { emailVerified: true });
  await db.doc(`userPrivate/${uid}`).set({ uid, privatePreferences: {}, updatedAt: Timestamp.now() });

  const pastCreatedAt = Timestamp.fromMillis(Date.now() - BROWSER_SESSION_MAX_AGE_MS - 1000);
  const pastExpiresAt = Timestamp.fromMillis(pastCreatedAt.toMillis() + BROWSER_SESSION_MAX_AGE_MS);
  await db.doc(`userSessions/${issued.sessionId}`).update({
    createdAt: pastCreatedAt,
    expiresAt: pastExpiresAt,
  });

  const client = createClient('expiry-client');
  try {
    await signInWithCustomToken(client.auth, issued.customToken);
    await assert.rejects(getDocFromServer(doc(client.firestore, `userPrivate/${uid}`)), /permission/i);
    await assert.rejects(
      readLifecycle(
        { auth: { uid, token: { email_verified: true, sid: issued.sessionId } }, data: {} },
        db,
      ),
      /expired/i,
    );
  } finally {
    await deleteApp(client.app);
  }
});

test('missing or malformed security state fails closed and preserves the mirrored revocation cutoff', async () => {
  const email = 'security-state-cutoff@example.invalid';
  const password = 'synthetic-password-123';
  const issued = await registerPasswordSessionHandler(
    { data: { email, password, attemptId: 'security-state-initial-0001' } }, db,
  );
  const uid = (await adminAuth.getUserByEmail(email)).uid;
  const cutoff = Timestamp.fromMillis(issued.createdAtMs + 1);
  await db.doc(`users/${uid}`).set({
    uid,
    accountStatus: 'active',
    sessionRevokedBefore: cutoff,
  });
  await db.doc(`userSecurityState/${uid}`).delete();
  const sessionRequest = (sessionId) => ({
    auth: { uid, token: { email_verified: true, sid: sessionId } },
    data: {},
  });

  await assert.rejects(
    assertValidSession(sessionRequest(issued.sessionId), db),
    (error) => error.code === 'failed-precondition',
  );

  await assert.rejects(signInPasswordSessionHandler(
    { data: { email, password, attemptId: 'security-state-recreate-0001' } }, db,
  ), (error) => error.code === 'failed-precondition');
  assert.equal((await db.doc(`userSecurityState/${uid}`).get()).exists, false);
  await db.doc(`userSecurityState/${uid}`).set({
    uid, disabled: false, revokedBefore: cutoff,
  });
  const reauthenticated = await signInPasswordSessionHandler(
    { data: { email, password, attemptId: 'security-state-restored-0001' } }, db,
  );
  const security = (await db.doc(`userSecurityState/${uid}`).get()).data();
  assert.equal(security.revokedBefore.toMillis(), cutoff.toMillis());
  await assert.rejects(
    assertValidSession(sessionRequest(issued.sessionId), db),
    (error) => error.code === 'unauthenticated',
  );
  await assertValidSession(
    sessionRequest(reauthenticated.sessionId), db,
  );

  await db.doc(`userSecurityState/${uid}`).update({ revokedBefore: 'invalid' });
  await assert.rejects(
    assertValidSession(sessionRequest(reauthenticated.sessionId), db),
    (error) => error.code === 'failed-precondition',
  );
  await assert.rejects(signInPasswordSessionHandler(
    { data: { email, password, attemptId: 'security-state-malformed-0001' } }, db,
  ), (error) => error.code === 'failed-precondition');
});

test('session checks and issuance reject inconsistent profile cutoffs while allowing bootstrap', async () => {
  const email = 'security-mirror@example.invalid';
  const password = 'synthetic-password-123';
  const issued = await registerPasswordSessionHandler(
    { data: { email, password, attemptId: 'security-mirror-initial-0001' } }, db,
  );
  const uid = (await adminAuth.getUserByEmail(email)).uid;
  const request = { auth: { uid, token: { email_verified: true, sid: issued.sessionId } }, data: {} };
  await assertValidSession(request, db);
  const profile = db.doc(`users/${uid}`);
  for (const cutoff of [Timestamp.fromMillis(1), new Timestamp(0, 1000), 'invalid', null]) {
    await profile.set({ uid, accountStatus: 'active', sessionRevokedBefore: cutoff });
    await assert.rejects(assertValidSession(request, db), (error) => error.code === 'failed-precondition');
    await assert.rejects(
      db.runTransaction((transaction) => assertValidSession(request, db, { transaction })),
      (error) => error.code === 'failed-precondition',
    );
    await assert.rejects(signInPasswordSessionHandler(
      { data: { email, password, attemptId: 'security-mirror-signin-0001' } }, db,
    ), (error) => error.code === 'failed-precondition');
  }
  await profile.set({ uid, accountStatus: 'active' });
  await assert.rejects(assertValidSession(request, db), (error) => error.code === 'failed-precondition');
  await profile.update({ sessionRevokedBefore: Timestamp.fromMillis(0) });
  await assertValidSession(request, db);
  await db.runTransaction((transaction) => assertValidSession(request, db, { transaction }));
  await profile.delete();
  await assertValidSession(request, db);
});

test('session cleanup is bounded and preserves live challenges, replay records, and sessions', async () => {
  const nowMs = Date.now();
  const old = Timestamp.fromMillis(nowMs - 48 * 60 * 60 * 1000);
  const current = Timestamp.fromMillis(nowMs);
  const batch = db.batch();
  for (let i = 0; i < 201; i++) {
    batch.create(db.doc(`authChallenges/cleanup-bounded-${i}`), { expiresAt: old });
  }
  batch.create(db.doc('authChallenges/cleanup-malformed-null'), { expiresAt: null });
  batch.create(db.doc('authChallenges/cleanup-malformed-string'), { expiresAt: 'expired' });
  batch.create(db.doc('authChallenges/cleanup-live'), { expiresAt: Timestamp.fromMillis(nowMs + 60_000) });
  batch.create(db.doc('consumedNativeAuth/cleanup-live'), { createdAt: current });
  batch.create(db.doc('consumedNativeAuth/cleanup-old'), { createdAt: old });
  batch.create(db.doc('consumedNativeAuth/cleanup-boundary-live'), {
    createdAt: Timestamp.fromMillis(nowMs - 24 * 60 * 60 * 1000 + 1),
  });
  batch.create(db.doc('consumedNativeAuth/cleanup-boundary-expired'), {
    createdAt: Timestamp.fromMillis(nowMs - 24 * 60 * 60 * 1000),
  });
  batch.create(db.doc('sessionAttempts/cleanup-live'), { createdAt: current });
  batch.create(db.doc('sessionAttempts/cleanup-old'), { createdAt: old });
  batch.create(db.doc('userSessions/cleanup-live'), { expiresAt: Timestamp.fromMillis(nowMs + 60_000) });
  await batch.commit();

  const result = await purgeSessionRecords(db, nowMs);
  assert.equal(result.deleted, 203);
  const challengeMetrics = result.collections.find(({ collection }) => collection === 'authChallenges');
  assert.equal(challengeMetrics.eligibleRecordsObserved, 201);
  assert.equal(challengeMetrics.deletedRecords, 200);
  assert.equal(challengeMetrics.failedDeletions, 0);
  assert.equal(challengeMetrics.oldestEligibleAgeMs, nowMs - old.toMillis());
  assert.equal(challengeMetrics.backlogTruncated, true);
  assert.equal((await db.collection('authChallenges').where('expiresAt', '<=', old).get()).size, 1);
  for (const path of [
    'authChallenges/cleanup-live', 'consumedNativeAuth/cleanup-live', 'consumedNativeAuth/cleanup-boundary-live',
    'sessionAttempts/cleanup-live', 'userSessions/cleanup-live',
  ]) {
    assert.equal((await db.doc(path).get()).exists, true, path);
  }
  assert.equal((await db.doc('consumedNativeAuth/cleanup-old').get()).exists, false);
  assert.equal((await db.doc('consumedNativeAuth/cleanup-boundary-expired').get()).exists, false);
  assert.equal((await db.doc('sessionAttempts/cleanup-old').get()).exists, false);
  const secondRun = await purgeSessionRecords(db, nowMs);
  assert.equal(secondRun.collections.find(({ collection }) => collection === 'authChallenges').backlogTruncated, false);
  assert.equal((await db.collection('authChallenges').where('expiresAt', '<=', old).get()).size, 0);
  assert.equal((await db.doc('authChallenges/cleanup-malformed-null').get()).exists, true);
  assert.equal((await db.doc('authChallenges/cleanup-malformed-string').get()).exists, true);
});

test('challenge admission is bounded, transactionally enforced, and reclaimed by cleanup', async () => {
  const cleanupNowMs = Date.now();
  const nextWindowStartMs = Math.floor(cleanupNowMs / CHALLENGE_ADMISSION_WINDOW_MS)
    * CHALLENGE_ADMISSION_WINDOW_MS;
  const windowStartMs = nextWindowStartMs - CHALLENGE_ADMISSION_WINDOW_MS;
  const requestNowMs = windowStartMs + 1_000;
  const request = (index) => ({
    data: {
      attemptId: `admission-attempt-${String(index).padStart(4, '0')}`,
      bindingSecretHash: 'a'.repeat(64),
    },
  });

  let firstChallenge;
  for (let index = 0; index < MAX_CHALLENGES_PER_ADMISSION_WINDOW; index++) {
    const challenge = await createChallengeHandler(
      request(index),
      db,
      { nowMs: requestNowMs },
    );
    firstChallenge ??= challenge;
  }
  await assert.rejects(
    createChallengeHandler(request(MAX_CHALLENGES_PER_ADMISSION_WINDOW), db, {
      nowMs: requestNowMs,
    }),
    (error) => error.code === 'resource-exhausted',
  );
  const admissionRef = db.doc(`authChallengeAdmission/${windowStartMs}`);
  const admission = (await admissionRef.get()).data();
  assert.equal(admission.count, MAX_CHALLENGES_PER_ADMISSION_WINDOW);

  const cleanup = await purgeSessionRecords(db, cleanupNowMs);
  assert.equal(
    cleanup.collections.find(({ collection }) => collection === 'authChallengeAdmission').deletedRecords,
    1,
  );
  assert.equal((await db.doc(`authChallenges/${firstChallenge.challengeId}`).get()).exists, true);

  await createChallengeHandler(
    request(MAX_CHALLENGES_PER_ADMISSION_WINDOW + 1),
    db,
    { nowMs: nextWindowStartMs + 1_000 },
  );
});

test('concurrent cleanup cannot delete a record changed after selection and exposes partial failure', async () => {
  const nowMs = Date.now();
  for (const [path, field, oldMs, renewedMs] of [
    ['authChallenges/cleanup-race', 'expiresAt', nowMs - 2 * 60 * 60 * 1000, nowMs + 60_000],
    ['consumedNativeAuth/cleanup-race', 'createdAt', nowMs - 48 * 60 * 60 * 1000, nowMs],
    ['sessionAttempts/cleanup-race', 'createdAt', nowMs - 48 * 60 * 60 * 1000, nowMs],
  ]) {
    const ref = db.doc(path);
    await ref.set({ [field]: Timestamp.fromMillis(oldMs) });
    const earlier = db.doc('authChallenges/cleanup-partial');
    if (path !== 'authChallenges/cleanup-race') {
      await earlier.set({ expiresAt: Timestamp.fromMillis(nowMs - 2 * 60 * 60 * 1000) });
    }
    const racingDb = {
      collection: db.collection.bind(db),
      batch() {
        const batch = db.batch();
        let selected = false;
        return {
          delete(target, precondition) {
            selected ||= target.path === ref.path;
            batch.delete(target, precondition);
            return this;
          },
          async commit() {
            if (selected) await ref.update({ [field]: Timestamp.fromMillis(renewedMs) });
            return batch.commit();
          },
        };
      },
    };
    await assert.rejects(purgeSessionRecords(racingDb, nowMs));
    assert.equal((await ref.get()).data()[field].toMillis(), renewedMs);
    if (path !== 'authChallenges/cleanup-race') assert.equal((await earlier.get()).exists, false);
    await purgeSessionRecords(db, nowMs);
    assert.equal((await ref.get()).exists, true);
  }
});

test('adversarial audit: wrong-password attemptId replay, revoked-attempt replay, concurrent devices, suspension, and retention cleanup', async () => {
  const email = 'adversarial-session@example.invalid';
  const password = 'synthetic-password-123';
  const attemptId = 'attempt-adv-register-0001';

  const registered = await registerPasswordSessionHandler(
    { data: { email, password, rememberDevice: false, attemptId } },
    db,
  );
  const uid = (await adminAuth.getUserByEmail(email)).uid;
  await adminAuth.updateUser(uid, { emailVerified: true });
  await db.doc(`users/${uid}`).set({
    uid, accountStatus: 'active', sessionRevokedBefore: Timestamp.fromMillis(0),
  });

  // 1. Wrong password cannot replay attemptId to hijack registration.
  await assert.rejects(
    registerPasswordSessionHandler(
      { data: { email, password: 'wrong-password-999', rememberDevice: false, attemptId } },
      db,
    ),
    (error) => error.code === 'already-exists',
  );

  // 2. Concurrent session establishment produces distinct valid sessions.
  const [dev1, dev2] = await Promise.all([
    signInPasswordSessionHandler(
      { data: { email, password, rememberDevice: false, attemptId: 'attempt-adv-concurrent-1' } },
      db,
    ),
    signInPasswordSessionHandler(
      { data: { email, password, rememberDevice: true, attemptId: 'attempt-adv-concurrent-2' } },
      db,
    ),
  ]);
  assert.notEqual(dev1.sessionId, dev2.sessionId);

  // 3. Revoked session attemptId cannot be replayed to mint a new token.
  await revokeCurrentSessionHandler(
    { auth: { uid, token: { email_verified: true, sid: dev1.sessionId } }, data: {} },
    db,
  );
  await assert.rejects(
    signInPasswordSessionHandler(
      { data: { email, password, rememberDevice: false, attemptId: 'attempt-adv-concurrent-1' } },
      db,
    ),
    (error) => error.code === 'already-exists',
  );

  // 4. Account suspension blocks new sign-ins and existing sessions; reactivation preserves revokedBefore.
  await suspendAccount(db, uid, null);
  const suspensionSecurity = (await db.doc(`userSecurityState/${uid}`).get()).data();
  const suspendedProfile = (await db.doc(`users/${uid}`).get()).data();
  assert.equal(suspendedProfile.sessionRevokedBefore.toMillis(), suspensionSecurity.revokedBefore.toMillis());
  await suspendAccount(db, uid, null);
  await assert.rejects(
    signInPasswordSessionHandler(
      { data: { email, password, rememberDevice: false, attemptId: 'attempt-adv-while-suspended' } },
      db,
    ),
    (error) => error.code === 'permission-denied',
  );
  await assert.rejects(
    assertValidSession(
      { auth: { uid, token: { email_verified: true, sid: dev2.sessionId } }, data: {} },
      db,
    ),
    (error) => error.code === 'permission-denied',
  );

  const suspensionId = (await db.doc(`hostPrivate/${uid}/listingLifecycleState/suspension`).get()).data().suspensionId;
  await db.doc(`hostPrivate/${uid}/listingLifecycleState/suspension`).update({ status: 'complete' });
  await db.doc(`userSecurityState/${uid}`).delete();
  await assert.rejects(suspendAccount(db, uid, null),
    (error) => error.code === 'failed-precondition');
  await assert.rejects(reactivateAccount(db, uid, suspensionId),
    (error) => error.code === 'failed-precondition');
  await db.doc(`userSecurityState/${uid}`).set(suspensionSecurity);
  await reactivateAccount(db, uid, suspensionId);
  const reactivatedProfile = (await db.doc(`users/${uid}`).get()).data();
  const reactivatedSecurity = (await db.doc(`userSecurityState/${uid}`).get()).data();
  assert.equal(reactivatedProfile.sessionRevokedBefore.toMillis(), suspensionSecurity.revokedBefore.toMillis());
  assert.equal(reactivatedSecurity.revokedBefore.toMillis(), suspensionSecurity.revokedBefore.toMillis());
  assert.equal(reactivatedSecurity.disabled, false);
  await reactivateAccount(db, uid, suspensionId);
  await db.doc(`userSecurityState/${uid}`).delete();
  await assert.rejects(reactivateAccount(db, uid, suspensionId),
    (error) => error.code === 'failed-precondition');
  await db.doc(`userSecurityState/${uid}`).set(reactivatedSecurity);
  // dev2 was created before suspension's revokedBefore, so it remains revoked even after reactivation!
  await assert.rejects(
    assertValidSession(
      { auth: { uid, token: { email_verified: true, sid: dev2.sessionId } }, data: {} },
      db,
    ),
    (error) => error.code === 'unauthenticated',
  );

  // 5. Bounded retention cleanup purges expired records while preserving active sessions and security state.
  const freshAfterReactivation = await signInPasswordSessionHandler(
    { data: { email, password, rememberDevice: false, attemptId: 'attempt-adv-after-reactivate' } },
    db,
  );
  const oldMs = Date.now() - 40 * 24 * 60 * 60 * 1000;
  await db.doc('authChallenges/old-challenge').set({
    challengeId: 'old-challenge',
    expiresAt: Timestamp.fromMillis(oldMs),
  });

  await db.doc(`userSessions/${registered.sessionId}`).update({
    expiresAt: Timestamp.fromMillis(oldMs),
  });
  await purgeSessionRecords(db);
  assert.equal((await db.doc('authChallenges/old-challenge').get()).exists, false);
  assert.equal((await db.doc(`userSessions/${registered.sessionId}`).get()).exists, false);
  assert.equal((await db.doc(`userSessions/${freshAfterReactivation.sessionId}`).get()).exists, true);
  assert.equal((await db.doc(`userSecurityState/${uid}`).get()).exists, true);

});

test('revoke-all cutoff survives partial batches and a fresh authenticated retry revokes over 500 old sessions', async () => {
  const email = 'revocation-batches@example.invalid';
  const password = 'synthetic-password-123';
  const issued = await registerPasswordSessionHandler(
    { data: { email, password, attemptId: 'batch-register-attempt-01' } }, db,
  );
  const uid = (await adminAuth.getUserByEmail(email)).uid;
  await db.doc(`users/${uid}`).set({
    uid, accountStatus: 'active', sessionRevokedBefore: Timestamp.fromMillis(0),
  });
  const createdAt = Timestamp.fromMillis(Date.now() - 10_000);
  for (let start = 0; start < 501; start += 250) {
    const batch = db.batch();
    for (let i = start; i < Math.min(start + 250, 501); i++) {
      const sid = createHash('sha256').update(`batch-test-${i}`).digest('hex');
      batch.create(db.doc(`userSessions/${sid}`), {
        uid, mode: 'browser-session', createdAt,
        expiresAt: Timestamp.fromMillis(createdAt.toMillis() + BROWSER_SESSION_MAX_AGE_MS),
        revokedAt: null,
      });
    }
    await batch.commit();
  }
  const request = { auth: { uid, token: { sid: issued.sessionId } }, data: {} };
  const originalBatch = db.batch.bind(db);
  let batchCount = 0;
  db.batch = () => {
    const batch = originalBatch();
    if (++batchCount === 2) batch.commit = async () => { throw new Error('injected batch failure'); };
    return batch;
  };
  try {
    await assert.rejects(revokeAllUserSessionsHandler(request, db), /injected batch failure/);
  } finally {
    db.batch = originalBatch;
  }
  const partialSecurity = (await db.doc(`userSecurityState/${uid}`).get()).data();
  const partialProfile = (await db.doc(`users/${uid}`).get()).data();
  assert.equal(partialProfile.sessionRevokedBefore.toMillis(), partialSecurity.revokedBefore.toMillis());
  const remaining = await db.collection('userSessions')
    .where('uid', '==', uid).where('revokedAt', '==', null).get();
  assert.ok(remaining.size > 0);
  for (const snapshot of remaining.docs) {
    await assert.rejects(
      assertValidSession({ auth: { uid, token: { sid: snapshot.id } }, data: {} }, db,
        { requireEmailVerified: false }),
      /revoked/i,
    );
  }
  await new Promise((resolve) => setTimeout(resolve, 10));
  const fresh = await signInPasswordSessionHandler(
    { data: { email, password, attemptId: 'batch-retry-attempt-0001' } }, db,
  );
  await revokeAllUserSessionsHandler({ auth: { uid, token: { sid: fresh.sessionId } }, data: {} }, db);
  const revokedProfile = (await db.doc(`users/${uid}`).get()).data();
  const revokedSecurity = (await db.doc(`userSecurityState/${uid}`).get()).data();
  assert.equal(revokedProfile.sessionRevokedBefore.toMillis(), revokedSecurity.revokedBefore.toMillis());
  const finalActive = await db.collection('userSessions')
    .where('uid', '==', uid).where('revokedAt', '==', null).get();
  assert.equal(finalActive.size, 0);
});

test('concurrent suspension and revoke-all never clear suspension or regress the cutoff', async () => {
  for (const startWith of ['suspension', 'revoke-all']) {
    const email = `revocation-suspension-${startWith}@example.invalid`;
    const issued = await registerPasswordSessionHandler(
      { data: { email, password: 'synthetic-password-123', attemptId: `suspension-race-${startWith}-01` } }, db,
    );
    const uid = (await adminAuth.getUserByEmail(email)).uid;
    await db.doc(`users/${uid}`).set({
      uid, accountStatus: 'active', sessionRevokedBefore: Timestamp.fromMillis(0),
    });
    const request = { auth: { uid, token: { sid: issued.sessionId } }, data: {} };
    const operations = startWith === 'suspension'
      ? [suspendAccount(db, uid, null), revokeAllUserSessionsHandler(request, db)]
      : [revokeAllUserSessionsHandler(request, db), suspendAccount(db, uid, null)];
    const results = await Promise.allSettled(operations);
    const suspension = results[startWith === 'suspension' ? 0 : 1];
    const revocation = results[startWith === 'suspension' ? 1 : 0];
    assert.equal(suspension.status, 'fulfilled');
    if (revocation.status === 'rejected') assert.equal(revocation.reason.code, 'permission-denied');
    const state = (await db.doc(`userSecurityState/${uid}`).get()).data();
    const profile = (await db.doc(`users/${uid}`).get()).data();
    assert.equal(state.disabled, true);
    assert.ok(state.revokedBefore.toMillis() > issued.createdAtMs);
    assert.equal(profile.sessionRevokedBefore.toMillis(), state.revokedBefore.toMillis());
    await assert.rejects(assertValidSession(request, db, { requireEmailVerified: false }));
  }
});

test('reactivation rejects an inconsistent profile and canonical security cutoff', async () => {
  const uid = 'reactivation-cutoff-mirror';
  const earlier = Timestamp.fromMillis(Date.now() - 10_000);
  const later = Timestamp.fromMillis(earlier.toMillis() + 1_000);
  await Promise.all([
    db.doc(`users/${uid}`).set({
      uid, accountStatus: 'suspended', sessionRevokedBefore: earlier,
    }),
    db.doc(`userSecurityState/${uid}`).set({
      uid, disabled: true, revokedBefore: later,
    }),
    db.doc(`hostPrivate/${uid}/listingLifecycleState/suspension`).set({
      status: 'complete', suspensionId: 'reactivation-cutoff-test',
    }),
  ]);
  await assert.rejects(reactivateAccount(db, uid, 'reactivation-cutoff-test'),
    (error) => error.code === 'failed-precondition');
  await db.doc(`users/${uid}`).update({ sessionRevokedBefore: later });
  await reactivateAccount(db, uid, 'reactivation-cutoff-test');
  const profile = (await db.doc(`users/${uid}`).get()).data();
  const security = (await db.doc(`userSecurityState/${uid}`).get()).data();
  assert.equal(profile.sessionRevokedBefore.toMillis(), later.toMillis());
  assert.equal(security.revokedBefore.toMillis(), later.toMillis());
  assert.equal(security.disabled, false);
});

test('source password cooldown is HMAC-only and does not block valid authentication', async () => {
  const email = 'targeted-lockout@example.invalid';
  const password = 'synthetic-password-123';
  const sharedNetwork = { sourceIp: '192.0.2.77', hmacSecret: 'test-source-hmac-secret-'.padEnd(64, 'x') };
  await registerPasswordSessionHandler(
    { data: { email, password, attemptId: 'targeted-register-attempt-01' } }, db,
  );
  const verifyWrongPassword = async () => {
    throw new HttpsError('unauthenticated', 'Invalid email or password.');
  };
  const failAttempt = (i, sourceIp = sharedNetwork.sourceIp) => signInPasswordSessionHandler({
      data: {
        email: `  ${email.toUpperCase()} `,
        password: 'wrong-password',
        attemptId: `targeted-invalid-${String(i).padStart(4, '0')}`,
      },
    }, db, verifyWrongPassword, { ...sharedNetwork, sourceIp });
  const failedAttempts = await Promise.allSettled(
    Array.from({ length: 8 }, (_, i) => failAttempt(i)),
  );
  for (let i = 8; i < 25; i++) {
    failedAttempts.push(await failAttempt(i).then(
      (value) => ({ status: 'fulfilled', value }),
      (reason) => ({ status: 'rejected', reason }),
    ));
  }
  assert.equal(failedAttempts.filter((result) => result.status === 'rejected').length, 25);
  const invalidPasswordError = failedAttempts.find((result) => result.status === 'rejected').reason;
  assert.equal(invalidPasswordError.code, 'unauthenticated');
  assert.equal(failedAttempts.filter((result) => result.reason?.code === 'unauthenticated').length,
    MAX_PASSWORD_FAILURES_PER_SOURCE - 1);
  assert.equal(failedAttempts.filter((result) => result.reason?.code === 'resource-exhausted').length,
    25 - MAX_PASSWORD_FAILURES_PER_SOURCE + 1);

  const unknownAccount = await signInPasswordSessionHandler({
    data: {
      email: 'not-registered@example.invalid',
      password: 'wrong-password',
      attemptId: 'nonexistent-account-attempt',
    },
  }, db, verifyWrongPassword, {
    sourceIp: '203.0.113.8',
    hmacSecret: sharedNetwork.hmacSecret,
  }).then(
    () => null,
    (error) => error,
  );
  assert.equal(unknownAccount.code, invalidPasswordError.code);
  assert.equal(unknownAccount.message, invalidPasswordError.message);

  const legitimate = await signInPasswordSessionHandler({
    data: { email, password, attemptId: 'targeted-legitimate-attempt' },
  }, db, undefined, sharedNetwork);
  assert.equal(legitimate.mode, 'browser-session');

  await assert.rejects(registerPasswordSessionHandler({
    data: { email, password, attemptId: 'targeted-registration-attempt' },
  }, db), (error) => error.code === 'already-exists');

  const distinctFailures = await Promise.allSettled(Array.from({ length: 25 }, (_, i) =>
    signInPasswordSessionHandler({
      data: {
        email: `distinct-${i}@example.invalid`,
        password: 'wrong-password',
        attemptId: `distinct-invalid-${String(i).padStart(4, '0')}`,
      },
    }, db, verifyWrongPassword, {
      sourceIp: `198.51.100.${i + 1}`,
      hmacSecret: sharedNetwork.hmacSecret,
    })));
  assert.equal(distinctFailures.filter((result) => result.status === 'rejected').length, 25);
  const rateLimits = await db.collection('authRateLimits').get();
  assert.equal(rateLimits.size, 27);
  assert.equal(rateLimits.docs.some(({ id }) => id.includes('192.0.2.77')), false);
  assert.equal(rateLimits.docs.some(({ id }) => id.includes('not-registered')), false);
  for (const document of rateLimits.docs) {
    assert.deepEqual(Object.keys(document.data()).sort(),
      ['cooldownUntil', 'failureTimes', 'updatedAt', 'windowStart']);
  }
});

test('password throttling ignores spoofable forwarding headers and fails closed without controls', async () => {
  const verifyWrongPassword = async () => {
    throw new HttpsError('unauthenticated', 'Invalid email or password.');
  };
  const data = {
    email: 'throttle-fail-closed@example.invalid',
    password: 'wrong-password',
    attemptId: 'throttle-fail-closed-attempt',
  };
  const rateLimitCountBefore = (await db.collection('authRateLimits').get()).size;

  await assert.rejects(signInPasswordSessionHandler({
    data,
    rawRequest: { headers: { 'x-forwarded-for': '203.0.113.44' } },
  }, db, verifyWrongPassword, {
    hmacSecret: 'test-source-hmac-secret-'.padEnd(64, 'x'),
  }), (error) => error.code === 'failed-precondition');

  await assert.rejects(signInPasswordSessionHandler({
    data,
    rawRequest: { headers: { 'x-openstay-verified-client-ip': '192.0.2.44' } },
  }, db, verifyWrongPassword, {
    hmacSecret: 'invalid',
  }), (error) => error.code === 'failed-precondition');
  assert.equal((await db.collection('authRateLimits').get()).size, rateLimitCountBefore);
});

test('trusted ingress source attestation is fresh and cryptographically verified', async () => {
  const verifyWrongPassword = async () => {
    throw new HttpsError('unauthenticated', 'Invalid email or password.');
  };
  const hmacSecret = 'test-source-hmac-secret-'.padEnd(64, 'x');
  const nowMs = Date.now();
  const sourceIp = '192.0.2.55';
  const timestamp = String(nowMs);
  const signature = createHmac('sha256', hmacSecret)
    .update(`openstay-trusted-ingress-v1:${timestamp}:${sourceIp}`)
    .digest('hex');
  const request = (attemptId, ingressSignature = signature, ingressTimestamp = timestamp) => ({
    data: {
      email: 'trusted-ingress@example.invalid',
      password: 'wrong-password',
      attemptId,
    },
    rawRequest: {
      headers: {
        'x-openstay-verified-client-ip': sourceIp,
        'x-openstay-ingress-timestamp-ms': ingressTimestamp,
        'x-openstay-ingress-signature': ingressSignature,
        'x-forwarded-for': '198.51.100.10',
      },
    },
  });
  const countBefore = (await db.collection('authRateLimits').get()).size;
  await assert.rejects(
    signInPasswordSessionHandler(
      request('trusted-ingress-attempt-01'),
      db,
      verifyWrongPassword,
      { hmacSecret, nowMs },
    ),
    { code: 'unauthenticated' },
  );
  await assert.rejects(
    signInPasswordSessionHandler(
      request('trusted-ingress-attempt-02', 'f'.repeat(64)),
      db,
      verifyWrongPassword,
      { hmacSecret, nowMs },
    ),
    (error) => error.code === 'failed-precondition',
  );
  await assert.rejects(
    signInPasswordSessionHandler(
      request('trusted-ingress-attempt-03', signature, String(nowMs - 61_000)),
      db,
      verifyWrongPassword,
      { hmacSecret, nowMs },
    ),
    (error) => error.code === 'failed-precondition',
  );
  assert.equal((await db.collection('authRateLimits').get()).size, countBefore + 1);
});

test('password source HMAC normalizes IPv4-mapped IPv6 without storing source addresses', async () => {
  const verifyWrongPassword = async () => {
    throw new HttpsError('unauthenticated', 'Invalid email or password.');
  };
  const hmacSecret = 'test-source-hmac-secret-'.padEnd(64, 'x');
  const before = await db.collection('authRateLimits').get();
  const previousIds = new Set(before.docs.map(({ id }) => id));
  for (const [sourceIp, attemptId] of [
    ['::ffff:c000:201', 'mapped-ipv4-attempt-01'],
    ['192.0.2.1', 'mapped-ipv4-attempt-02'],
  ]) {
    await assert.rejects(signInPasswordSessionHandler({
      data: {
        email: 'mapped-ipv4@example.invalid',
        password: 'wrong-password',
        attemptId,
      },
    }, db, verifyWrongPassword, { sourceIp, hmacSecret }), { code: 'unauthenticated' });
  }
  const rateLimits = await db.collection('authRateLimits').get();
  const newRecords = rateLimits.docs.filter(({ id }) => !previousIds.has(id));
  assert.equal(newRecords.length, 1);
  assert.equal(newRecords[0].id.includes('192.0.2.1'), false);
  assert.equal(newRecords[0].id.includes('c000:201'), false);
  assert.equal(newRecords[0].data().failureTimes.length, 2);
});

test('Google provider proof cannot claim another attempt or accept a different Firebase UID', async () => {
  const user = await adminAuth.createUser({ email: 'google-challenge-gap@example.invalid' });
  const legitimateChallenge = await createGoogleChallenge(true, 'legitimate-google-attempt-01');
  const unrelatedChallenge = await createGoogleChallenge(false, 'unrelated-google-attempt-02');
  const unrelatedAttempt = createGoogleAttempt(user.uid, legitimateChallenge.challengeId, 'unrelated-google-attempt-03', {
    tokenId: 'google-unrelated-token',
    nonce: unrelatedChallenge.challengeId,
    bindingSecret: googleBindingSecret('unrelated-google-attempt-03'),
  });
  await assert.rejects(establishGoogleSessionHandler({
    ...unrelatedAttempt.request,
  }, db, unrelatedAttempt.verify), (error) => error.code === 'permission-denied');

  const differentUid = createGoogleAttempt('different-google-user', legitimateChallenge.challengeId, legitimateChallenge.attemptId, {
    tokenId: 'google-cross-user-token',
    sub: `google-subject-${user.uid}`,
    identitySub: 'google-subject-different-google-user',
    bindingSecret: legitimateChallenge.bindingSecret,
  });
  await assert.rejects(establishGoogleSessionHandler(
    differentUid.request, db, differentUid.verify,
  ), (error) => error.code === 'permission-denied');

  const legitimateAttempt = createGoogleAttempt(user.uid, legitimateChallenge.challengeId, legitimateChallenge.attemptId, {
    tokenId: 'google-legitimate-token',
    bindingSecret: legitimateChallenge.bindingSecret,
  });
  const issued = await establishGoogleSessionHandler(
    legitimateAttempt.request, db, legitimateAttempt.verify,
  );
  assert.equal(issued.mode, 'remembered');
});

test('Google provider proof rejects wrong issuer, audience, expiry, and missing nonce claims', async () => {
  const user = await adminAuth.createUser({ email: 'google-invalid-claims@example.invalid' });
  const cases = [
    { issuer: 'https://attacker.invalid' },
    { audience: 'another-google-client-id' },
    { audience: [TEST_GOOGLE_AUDIENCE, 'another-google-client-id'] },
    { audience: [TEST_GOOGLE_AUDIENCE, 'another-google-client-id'], authorizedParty: 'another-google-client-id' },
    { audience: [TEST_GOOGLE_AUDIENCE, 'another-google-client-id'], authorizedParty: undefined },
    { audience: [TEST_GOOGLE_AUDIENCE, 5] },
    { expiresAtSeconds: Math.floor(Date.now() / 1000) - 1 },
    { nonce: '' },
  ];
  for (const [index, claims] of cases.entries()) {
    const challenge = await createGoogleChallenge(false, `google-invalid-claims-${index}-01`);
    const attempt = createGoogleAttempt(user.uid, challenge.challengeId, challenge.attemptId, {
      tokenId: `google-invalid-claims-token-${index}`,
      bindingSecret: challenge.bindingSecret,
      ...claims,
    });
    await assert.rejects(establishGoogleSessionHandler(
      attempt.request, db, attempt.verify,
    ));
    assert.equal((await db.doc(`authChallenges/${challenge.challengeId}`).get()).data().usedAt, null);
  }
});

test('expired Google challenges fail closed and valid nonce-bound attempts remain one-time', async () => {
  const user = await adminAuth.createUser({ email: 'google-expired-challenge@example.invalid' });
  const challenge = await createGoogleChallenge(false, 'google-expired-attempt-01');
  await db.doc(`authChallenges/${challenge.challengeId}`).update({
    expiresAt: Timestamp.fromMillis(Date.now() - 1),
  });
  const attempt = createGoogleAttempt(user.uid, challenge.challengeId, challenge.attemptId, {
    tokenId: 'google-expired-token',
    bindingSecret: challenge.bindingSecret,
  });
  await assert.rejects(establishGoogleSessionHandler(
    attempt.request, db, attempt.verify,
  ), (error) => error.code === 'failed-precondition');
});

test('concurrent Google challenge consumption creates at most one session', async () => {
  const user = await adminAuth.createUser({ email: 'google-concurrent-challenge@example.invalid' });
  const challenge = await createGoogleChallenge(false, 'google-concurrent-attempt-01');
  const attempt = createGoogleAttempt(user.uid, challenge.challengeId, challenge.attemptId, {
    tokenId: 'google-concurrent-token',
    bindingSecret: challenge.bindingSecret,
  });
  const secondRequest = {
    ...attempt.request,
    data: { ...attempt.request.data, attemptId: 'google-concurrent-attempt-02' },
  };
  const results = await Promise.allSettled([
    establishGoogleSessionHandler(attempt.request, db, attempt.verify),
    establishGoogleSessionHandler(secondRequest, db, attempt.verify),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  const failure = results.find((result) => result.status === 'rejected');
  assert.ok(['already-exists', 'permission-denied'].includes(failure.reason.code));
  const sessions = await db.collection('userSessions').where('uid', '==', user.uid).get();
  assert.equal(sessions.size, 1);
});

test('independent Google proof tokens with the same UID and auth_time do not collide', async () => {
  const user = await adminAuth.createUser({ email: 'google-same-second@example.invalid' });
  const authTime = Math.floor(Date.now() / 1000);
  const firstChallenge = await createGoogleChallenge(false, 'google-same-second-attempt-01');
  const secondChallenge = await createGoogleChallenge(true, 'google-same-second-attempt-02');
  const first = createGoogleAttempt(user.uid, firstChallenge.challengeId, firstChallenge.attemptId, {
    authTime, tokenId: 'google-same-second-first-token',
    bindingSecret: firstChallenge.bindingSecret,
  });
  const second = createGoogleAttempt(user.uid, secondChallenge.challengeId, secondChallenge.attemptId, {
    authTime, tokenId: 'google-same-second-second-token',
    bindingSecret: secondChallenge.bindingSecret,
  });
  const firstSession = await establishGoogleSessionHandler(first.request, db, first.verify);
  const secondSession = await establishGoogleSessionHandler(second.request, db, second.verify);
  assert.notEqual(firstSession.sessionId, secondSession.sessionId);
  assert.equal(secondSession.mode, 'remembered');
});

test('session correlation id is stable, short and does not expose the attempt id', () => {
  const attemptId = 'attempt-fixed-vector-1';
  const correlationId = sessionCorrelationId(attemptId);
  // The Angular client derives the same value; this vector is mirrored in auth.service.spec.ts.
  assert.equal(correlationId, '6951589ac35d5106');
  assert.match(correlationId, /^[a-f0-9]{16}$/);
  assert.ok(!correlationId.includes(attemptId));
  assert.notEqual(correlationId, sessionCorrelationId('attempt-fixed-vector-2'));
});

test('revokeCurrentSession revokes only the session named by the verified token sid', async () => {
  const password = 'synthetic-password-123';
  const accounts = [];
  for (const name of ['exact-revoke-a', 'exact-revoke-b']) {
    const email = `${name}@example.invalid`;
    const first = await registerPasswordSessionHandler(
      { data: { email, password, rememberDevice: false, attemptId: `attempt-${name}-register` } },
      db,
    );
    const uid = (await adminAuth.getUserByEmail(email)).uid;
    await adminAuth.updateUser(uid, { emailVerified: true });
    await db.doc(`users/${uid}`).set({
      uid, accountStatus: 'active', sessionRevokedBefore: Timestamp.fromMillis(0),
    });
    const second = await signInPasswordSessionHandler(
      { data: { email, password, rememberDevice: false, attemptId: `attempt-${name}-signin` } },
      db,
    );
    accounts.push({ uid, first, second });
  }
  const [a, b] = accounts;
  const revokedAt = async (sessionId) => (await db.doc(`userSessions/${sessionId}`).get()).data().revokedAt;

  // A caller cannot revoke another member's session even by presenting its identifier.
  await assert.rejects(
    revokeCurrentSessionHandler(
      { auth: { uid: a.uid, token: { email_verified: true, sid: b.second.sessionId } }, data: {} },
      db,
    ),
    (error) => error.code === 'permission-denied',
  );
  assert.equal(await revokedAt(b.second.sessionId), null);

  // The caller's data cannot redirect revocation to a different session.
  await revokeCurrentSessionHandler(
    {
      auth: { uid: a.uid, token: { email_verified: true, sid: a.second.sessionId } },
      data: { sessionId: a.first.sessionId },
    },
    db,
  );
  assert.notEqual(await revokedAt(a.second.sessionId), null);
  assert.equal(await revokedAt(a.first.sessionId), null);
  assert.equal(await revokedAt(b.first.sessionId), null);
  assert.equal(await revokedAt(b.second.sessionId), null);
});
