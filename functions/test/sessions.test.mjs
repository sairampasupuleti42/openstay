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
  BROWSER_SESSION_MAX_AGE_MS,
  createChallengeHandler,
  establishGoogleSessionHandler,
  reauthenticatePasswordSessionHandler,
  registerPasswordSessionHandler,
  REMEMBERED_SESSION_MAX_AGE_MS,
  revokeAllUserSessionsHandler,
  revokeCurrentSessionHandler,
  signInPasswordSessionHandler,
} from '../lib/auth/sessions.js';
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
