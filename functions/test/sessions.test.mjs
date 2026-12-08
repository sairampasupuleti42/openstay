import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, test } from 'node:test';
import { deleteApp as deleteAdminApp, initializeApp as initializeAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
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
  AUTH_RATE_LIMIT_MAX_ATTEMPTS,
  BROWSER_SESSION_MAX_AGE_MS,
  createChallengeHandler,
  establishGoogleSessionHandler,
  purgeSessionRecords,
  reauthenticatePasswordSessionHandler,
  registerPasswordSessionHandler,
  REMEMBERED_SESSION_MAX_AGE_MS,
  revokeAllUserSessionsHandler,
  revokeCurrentSessionHandler,
  signInPasswordSessionHandler,
} from '../lib/auth/sessions.js';
import { suspendAccount, reactivateAccount } from '../lib/hosting/account-suspension.js';
import { readDataExportPage } from '../lib/account/data-export.js';
import { readLifecycle } from '../lib/account/account-lifecycle.js';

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

test('Google session establishment prevents native-token replay and mode promotion', async () => {
  const created = await adminAuth.createUser({ email: 'google-user@example.invalid', emailVerified: true });
  const uid = created.uid;
  const authTime = Math.floor(Date.now() / 1000);
  const challenge = await createChallengeHandler({ data: {} }, db);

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
        data: { challengeId: challenge.challengeId, rememberDevice: false, attemptId: 'google-attempt-0001' },
      },
      db,
    ),
    /Google sign-in is required/i,
  );

  const googleRequest = {
    auth: {
      uid,
      token: {
        email_verified: true,
        auth_time: authTime,
        firebase: { sign_in_provider: 'google.com' },
      },
    },
    data: { challengeId: challenge.challengeId, rememberDevice: false, attemptId: 'google-attempt-0001' },
  };
  const first = await establishGoogleSessionHandler(googleRequest, db);
  assert.equal(first.mode, 'browser-session');

  const idempotent = await establishGoogleSessionHandler(googleRequest, db);
  assert.equal(idempotent.sessionId, first.sessionId);
  assert.equal(idempotent.expiresAtMs, first.expiresAtMs);

  const challenge2 = await createChallengeHandler({ data: {} }, db);
  await assert.rejects(
    establishGoogleSessionHandler(
      {
        auth: googleRequest.auth,
        data: { challengeId: challenge2.challengeId, rememberDevice: true, attemptId: 'google-attempt-0002' },
      },
      db,
    ),
    /already been used/i,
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

test('adversarial audit: wrong-password attemptId replay, revoked-attempt replay, concurrent devices, suspension, rate limit, and retention cleanup', async () => {
  const email = 'adversarial-session@example.invalid';
  const password = 'synthetic-password-123';
  const attemptId = 'attempt-adv-register-0001';

  const registered = await registerPasswordSessionHandler(
    { data: { email, password, rememberDevice: false, attemptId } },
    db,
  );
  const uid = (await adminAuth.getUserByEmail(email)).uid;
  await adminAuth.updateUser(uid, { emailVerified: true });
  await db.doc(`users/${uid}`).set({ uid, accountStatus: 'active' });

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
  await reactivateAccount(db, uid, suspensionId);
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

  // 6. Rate limiting blocks excessive password authentication attempts.
  const rateEmail = 'rate-limit-session@example.invalid';
  for (let i = 0; i < AUTH_RATE_LIMIT_MAX_ATTEMPTS; i++) {
    await assert.rejects(
      signInPasswordSessionHandler(
        { data: { email: rateEmail, password: 'bad-password', rememberDevice: false, attemptId: `rate-attempt-${String(i).padStart(4, '0')}` } },
        db,
      ),
      (error) => error.code === 'unauthenticated',
    );
  }
  await assert.rejects(
    signInPasswordSessionHandler(
      { data: { email: rateEmail, password: 'bad-password', rememberDevice: false, attemptId: 'rate-attempt-overflow' } },
      db,
    ),
    (error) => error.code === 'resource-exhausted',
  );
});

test('revoke-all cutoff survives partial batches and a fresh authenticated retry revokes over 500 old sessions', async () => {
  const email = 'revocation-batches@example.invalid';
  const password = 'synthetic-password-123';
  const issued = await registerPasswordSessionHandler(
    { data: { email, password, attemptId: 'batch-register-attempt-01' } }, db,
  );
  const uid = (await adminAuth.getUserByEmail(email)).uid;
  await db.doc(`users/${uid}`).set({ uid, accountStatus: 'active' });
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
  const finalActive = await db.collection('userSessions')
    .where('uid', '==', uid).where('revokedAt', '==', null).get();
  assert.equal(finalActive.size, 0);
});

test('concurrent suspension and revoke-all never clear suspension or regress the cutoff', async () => {
  const email = 'revocation-suspension@example.invalid';
  const issued = await registerPasswordSessionHandler(
    { data: { email, password: 'synthetic-password-123', attemptId: 'suspension-race-attempt-01' } }, db,
  );
  const uid = (await adminAuth.getUserByEmail(email)).uid;
  await db.doc(`users/${uid}`).set({ uid, accountStatus: 'active' });
  const request = { auth: { uid, token: { sid: issued.sessionId } }, data: {} };
  const [suspension, revocation] = await Promise.allSettled([
    suspendAccount(db, uid, null),
    revokeAllUserSessionsHandler(request, db),
  ]);
  assert.equal(suspension.status, 'fulfilled');
  if (revocation.status === 'rejected') assert.equal(revocation.reason.code, 'permission-denied');
  const state = (await db.doc(`userSecurityState/${uid}`).get()).data();
  assert.equal(state.disabled, true);
  assert.ok(state.revokedBefore.toMillis() > issued.createdAtMs);
  await assert.rejects(assertValidSession(request, db, { requireEmailVerified: false }));
});

test('known limitation: failed sign-ins for a normalized victim email block valid sign-in and registration', async () => {
  const email = 'targeted-lockout@example.invalid';
  const password = 'synthetic-password-123';
  await registerPasswordSessionHandler(
    { data: { email, password, attemptId: 'targeted-register-attempt-01' } }, db,
  );
  for (let i = 0; i < AUTH_RATE_LIMIT_MAX_ATTEMPTS - 1; i++) {
    await assert.rejects(signInPasswordSessionHandler({
      data: { email: '  TARGETED-LOCKOUT@EXAMPLE.INVALID ', password: 'wrong-password',
        attemptId: `targeted-invalid-${String(i).padStart(4, '0')}` },
    }, db), (error) => error.code === 'unauthenticated');
  }
  await assert.rejects(signInPasswordSessionHandler({
    data: { email, password, attemptId: 'targeted-legitimate-attempt' },
  }, db), (error) => error.code === 'resource-exhausted');
  await assert.rejects(registerPasswordSessionHandler({
    data: { email, password, attemptId: 'targeted-registration-attempt' },
  }, db), (error) => error.code === 'resource-exhausted');
});

test('known limitation: an unused Google auth claim can exchange an unrelated challenge for remembered mode', async () => {
  const user = await adminAuth.createUser({ email: 'google-challenge-gap@example.invalid' });
  const legitimateChallenge = await createChallengeHandler({ data: {} }, db);
  const unrelatedChallenge = await createChallengeHandler({ data: {} }, db);
  const auth = {
    uid: user.uid,
    token: { auth_time: Math.floor(Date.now() / 1000), firebase: { sign_in_provider: 'google.com' } },
  };
  const issued = await establishGoogleSessionHandler({
    auth,
    data: { challengeId: unrelatedChallenge.challengeId, rememberDevice: true, attemptId: 'unrelated-google-attempt-01' },
  }, db);
  assert.equal(issued.mode, 'remembered');
  await assert.rejects(establishGoogleSessionHandler({
    auth,
    data: { challengeId: legitimateChallenge.challengeId, rememberDevice: false, attemptId: 'legitimate-google-attempt-01' },
  }, db), (error) => error.code === 'already-exists');
});

test('independent Google exchanges with the same UID and auth_time collide safely', async () => {
  const user = await adminAuth.createUser({ email: 'google-same-second@example.invalid' });
  const auth = {
    uid: user.uid,
    token: { auth_time: Math.floor(Date.now() / 1000), firebase: { sign_in_provider: 'google.com' } },
  };
  const first = await createChallengeHandler({ data: {} }, db);
  const second = await createChallengeHandler({ data: {} }, db);
  const request = {
    auth, data: { challengeId: first.challengeId, attemptId: 'google-same-second-attempt-01' },
  };
  const issued = await establishGoogleSessionHandler(request, db);
  assert.equal((await establishGoogleSessionHandler(request, db)).sessionId, issued.sessionId);
  await assert.rejects(establishGoogleSessionHandler({
    auth, data: { challengeId: second.challengeId, attemptId: 'google-same-second-attempt-02' },
  }, db), (error) => error.code === 'already-exists'
    && /Try signing in again; contact support if it continues/.test(error.message));
});
