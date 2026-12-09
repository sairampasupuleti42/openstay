import assert from 'node:assert/strict';
import { ensureTestSession } from './helpers/session-fixture.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { initializeApp as initializeClientApp, deleteApp as deleteClientApp } from 'firebase/app';
import {
  connectFirestoreEmulator,
  doc,
  getDocFromServer,
  getFirestore as getClientFirestore,
} from 'firebase/firestore';
import {
  acceptHostParticipation,
  recordParticipationEvent,
  withdrawHostParticipation,
} from '../lib/hosting/host-participation.js';

if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT !== 'demo-openstay') {
  throw new Error('Host participation tests require the demo-openstay Firestore emulator.');
}

const app = initializeApp({ projectId: 'demo-openstay' });
const db = getFirestore(app);
const clientApp = initializeClientApp({ projectId: 'demo-openstay', apiKey: 'demo-openstay' });
const clientDb = getClientFirestore(clientApp);
const [emulatorHost, emulatorPort] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
connectFirestoreEmulator(clientDb, emulatorHost, Number(emulatorPort));
const termsVersion = 'host-participation-v1';
const termsText =
  'Hosting on Openstay is voluntary and free. Openstay does not charge you to participate. You choose whether to host and may stop participating. Only host profile fields marked public can be viewed by others. Do not include private contact details or your exact residential address in public profile text. Openstay does not provide background checks, identity verification, insurance, or safety guarantees.';
const termsDigest = createHash('sha256').update(termsText).digest('hex');

after(async () => {
  await deleteClientApp(clientApp);
  await deleteApp(app);
});

async function request(uid, key, eventType = 'accepted', expectedEventId = null) {
  const sid = uid ? await ensureTestSession(getFirestore(app), uid) : undefined;
  return {
    auth: { uid, token: { email_verified: true , ...(sid ? { sid } : {})} },
    data: {
      idempotencyKey: key,
      expectedEventId,
      ...(eventType === 'accepted' ? { termsVersion, termsText } : {}),
    },
  };
}

async function seedActiveUser(uid) {
  await db.doc(`users/${uid}`).set({ accountStatus: 'active' });
}

test('requires authentication, active account and the exact displayed terms', async () => {
  const uid = 'callable-validation';
  await seedActiveUser(uid);
  const valid = await request(uid, 'validation-request-0001');
  await assert.rejects(recordParticipationEvent({ data: valid.data }, 'accepted'),
    { code: 'unauthenticated' });
  await assert.rejects(recordParticipationEvent({
    ...valid, auth: { uid, token: { email_verified: false } },
  }, 'accepted'), { code: 'failed-precondition' });
  await assert.rejects(recordParticipationEvent({
    ...valid, data: { ...valid.data, termsVersion: 'old-version' },
  }, 'accepted'), { code: 'failed-precondition' });
  await assert.rejects(recordParticipationEvent({
    ...valid, data: { ...valid.data, termsText: 'old text' },
  }, 'accepted'), { code: 'failed-precondition' });
  await assert.rejects(recordParticipationEvent({
    ...valid, data: { ...valid.data, uid: 'another-user' },
  }, 'accepted'), { code: 'invalid-argument' });
  await assert.rejects(recordParticipationEvent({
    ...valid, data: { ...valid.data, expectedEventId: 'invalid' },
  }, 'accepted'), { code: 'invalid-argument' });
  await db.doc(`users/${uid}`).update({ accountStatus: 'suspended' });
  await assert.rejects(recordParticipationEvent(valid, 'accepted'),
    { code: 'failed-precondition' });
});

test('both callable wrappers enforce App Check and declare the same region', async () => {
  const script = `
    delete process.env.FUNCTIONS_EMULATOR;
    process.env.ENABLE_APP_CHECK = 'true';
    const [{ default: express }, { initializeApp }, { getAuth }, { getAppCheck },
      { getFirestore, Timestamp }, { acceptHostParticipation, withdrawHostParticipation }] = await Promise.all([
        import('express'), import('firebase-admin/app'), import('firebase-admin/auth'),
        import('firebase-admin/app-check'), import('firebase-admin/firestore'),
        import('./lib/hosting/host-participation.js'),
      ]);
    const firebaseApp = initializeApp({ projectId: 'demo-openstay' });
    const sid = '${'e'.repeat(64)}';
    const now = Timestamp.now();
    await getFirestore(firebaseApp).doc('userSessions/' + sid).set({
      sessionId: sid,
      uid: 'app-check-test-user',
      mode: 'browser-session',
      createdAt: now,
      expiresAt: Timestamp.fromMillis(now.toMillis() + 8 * 60 * 60 * 1000),
      revokedAt: null,
    });
    const cutoff = Timestamp.fromMillis(0);
    await getFirestore(firebaseApp).doc('users/app-check-test-user').set({
      accountStatus: 'active',
      sessionRevokedBefore: cutoff,
    });
    await getFirestore(firebaseApp).doc('userSecurityState/app-check-test-user').set({
      uid: 'app-check-test-user',
      disabled: false,
      revokedBefore: cutoff,
    });
    getAuth(firebaseApp).verifyIdToken = async (token) => {
      if (token !== 'valid-auth') throw new Error('Invalid auth token');
      return { uid: 'app-check-test-user', email_verified: true, sid };
    };
    getAppCheck(firebaseApp).verifyToken = async (token) => {
      if (token !== 'valid-app-check') throw new Error('Invalid App Check token');
      return { appId: 'demo-app' };
    };
    const app = express();
    app.use(express.json());
    app.post('/accept', acceptHostParticipation);
    app.post('/withdraw', withdrawHostParticipation);
    const server = await new Promise((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    const results = [];
    for (const path of ['/accept', '/withdraw']) {
      const outcomes = [];
      for (const appCheckToken of [null, 'invalid-app-check', 'valid-app-check']) {
        const headers = { 'content-type': 'application/json', authorization: 'Bearer valid-auth' };
        if (appCheckToken) headers['X-Firebase-AppCheck'] = appCheckToken;
        const response = await fetch('http://127.0.0.1:' + server.address().port + path, {
          method: 'POST',
          headers,
          body: JSON.stringify({ data: {} }),
        });
        outcomes.push([response.status, (await response.json()).error.status]);
      }
      results.push(outcomes);
    }
    const unauthenticated = await fetch('http://127.0.0.1:' + server.address().port + '/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ data: {} }),
    });
    const unauthenticatedResult = [unauthenticated.status, (await unauthenticated.json()).error.status];
    await new Promise((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve()));
    console.log(JSON.stringify([
      results,
      unauthenticatedResult,
      acceptHostParticipation.__endpoint.region,
      withdrawHostParticipation.__endpoint.region,
      withdrawHostParticipation.__endpoint.timeoutSeconds,
    ]));
  `;
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: new URL('../', import.meta.url),
    encoding: 'utf8',
  }).trim();
  const result = output.split('\n').flatMap((line) => {
    try {
      const parsed = JSON.parse(line);
      return Array.isArray(parsed) ? [parsed] : [];
    } catch {
      return [];
    }
  }).at(-1);
  assert.deepEqual(result, [
    [
      [[401, 'UNAUTHENTICATED'], [401, 'UNAUTHENTICATED'], [400, 'INVALID_ARGUMENT']],
      [[401, 'UNAUTHENTICATED'], [401, 'UNAUTHENTICATED'], [400, 'INVALID_ARGUMENT']],
    ],
    [401, 'UNAUTHENTICATED'],
    ['us-central1'],
    ['us-central1'],
    300,
  ]);
});

test('idempotency keys cannot be reused across event types for the same account', async () => {
  const uid = 'callable-cross-type-key';
  const otherUid = 'callable-cross-type-other';
  const key = 'cross-type-request-0001';
  await seedActiveUser(uid);
  await seedActiveUser(otherUid);
  const accept = await request(uid, key);
  const accepted = await recordParticipationEvent(accept, 'accepted');
  await assert.rejects(recordParticipationEvent(
    await request(uid, key, 'withdrawn', accepted.eventId), 'withdrawn',
  ), { code: 'already-exists' });
  assert.deepEqual(await recordParticipationEvent(accept, 'accepted'), accepted);
  assert.equal((await db.doc(`hostPrivate/${uid}`).get()).data().eventId, accepted.eventId);
  assert.equal((await db.collection(`hostPrivate/${uid}/consentEvents`).get()).size, 1);
  const withdrawKey = 'cross-type-withdraw-001';
  const withdrawal = await recordParticipationEvent(
    await request(uid, withdrawKey, 'withdrawn', accepted.eventId), 'withdrawn',
  );
  await assert.rejects(recordParticipationEvent(
    await request(uid, withdrawKey, 'accepted', withdrawal.eventId), 'accepted',
  ), { code: 'already-exists' });
  assert.equal((await db.doc(`hostPrivate/${uid}`).get()).data().consentState, 'withdrawn');
  await recordParticipationEvent(await request(otherUid, key), 'accepted');
});

test('legacy type-scoped keys remain single-use and current retries remain idempotent', async () => {
  for (const eventType of ['accepted', 'withdrawn']) {
    const uid = `callable-legacy-${eventType}`;
    const key = 'legacy-consent-key-0001';
    const expectedEventId = eventType === 'accepted' ? null : 'a'.repeat(64);
    const legacyId = createHash('sha256').update(`${uid}\0${eventType}\0${key}`).digest('hex');
    await seedActiveUser(uid);
    await db.doc(`hostPrivate/${uid}`).set({
      uid, eventId: legacyId, consentState: eventType,
      termsVersion, termsDigest, updatedAt: Timestamp.now(),
    });
    await db.doc(`hostPrivate/${uid}/consentEvents/${legacyId}`).set({
      uid, eventId: legacyId, eventType,
      idempotencyKey: key, expectedEventId,
      termsVersion, termsDigest, recordedAt: Timestamp.now(),
    });
    assert.deepEqual(await recordParticipationEvent(
      await request(uid, key, eventType, expectedEventId), eventType,
    ), { eventId: legacyId });
    const otherType = eventType === 'accepted' ? 'withdrawn' : 'accepted';
    await assert.rejects(recordParticipationEvent(
      await request(uid, key, otherType, legacyId), otherType,
    ), { code: 'already-exists' });
    assert.equal((await db.collection(`hostPrivate/${uid}/consentEvents`).get()).size, 1);
  }
});

test('client, server and rules agree on the exact terms digest', async () => {
  const client = await readFile(new URL('../../src/app/core/models/host-profile.model.ts', import.meta.url), 'utf8');
  const rules = await readFile(new URL('../../firebase/firestore.rules', import.meta.url), 'utf8');
  assert.ok(client.includes(`'${termsText}'`));
  assert.ok(client.includes(`'${termsVersion}'`));
  assert.ok(client.includes(`'${termsDigest}'`));
  assert.ok(rules.includes(`termsVersion == '${termsVersion}'`));
  assert.ok(rules.includes(`termsDigest == '${termsDigest}'`));
});

test('current retries succeed; recorded and unrecorded stale actions cannot change state', async () => {
  const uid = 'callable-replay';
  await seedActiveUser(uid);
  const accept = await request(uid, 'accept-request-00001');
  const first = await recordParticipationEvent(accept, 'accepted');
  assert.deepEqual(await recordParticipationEvent(accept, 'accepted'), first);
  const withdraw = await request(uid, 'withdraw-request-001', 'withdrawn', first.eventId);
  const second = await recordParticipationEvent(withdraw, 'withdrawn');
  const third = await recordParticipationEvent(
    await request(uid, 'accept-request-00002', 'accepted', second.eventId), 'accepted',
  );
  const listingRef = db.doc(`listings/${uid}-stale-withdrawal`);
  await listingRef.set({
    listingId: `${uid}-stale-withdrawal`,
    hostUid: uid,
    status: 'published',
  });
  const stale = { code: 'failed-precondition', details: { reason: 'stale-consent-request' } };
  await assert.rejects(recordParticipationEvent(withdraw, 'withdrawn'), stale);
  await assert.rejects(recordParticipationEvent(
    await request(uid, 'delayed-withdraw-001', 'withdrawn', first.eventId), 'withdrawn',
  ), stale);
  await assert.rejects(recordParticipationEvent(
    await request(uid, 'delayed-accept-00001', 'accepted', second.eventId), 'accepted',
  ), stale);
  assert.equal((await listingRef.get()).data().status, 'published');
  const final = await recordParticipationEvent(
    await request(uid, 'withdraw-request-002', 'withdrawn', third.eventId), 'withdrawn',
  );
  const state = (await db.doc(`hostPrivate/${uid}`).get()).data();
  assert.equal(state.consentState, 'withdrawn');
  assert.equal(state.eventId, final.eventId);
  assert.equal((await db.collection(`hostPrivate/${uid}/consentEvents`).get()).size, 4);
});

test('withdrawal pauses all owned published listings in bounded batches before completion', async () => {
  const uid = 'callable-pause-listings';
  const otherUid = 'callable-pause-other';
  await seedActiveUser(uid);
  await seedActiveUser(otherUid);
  const accepted = await recordParticipationEvent(
    await request(uid, 'pause-listings-accept-001'), 'accepted',
  );

  const batch = db.batch();
  const publishedIds = Array.from({ length: 205 }, (_, index) =>
    `pause-listing-${String(index).padStart(3, '0')}`,
  );
  for (const id of publishedIds) {
    batch.set(db.doc(`listings/${id}`), {
      listingId: id,
      hostUid: uid,
      status: 'published',
      updatedAt: Timestamp.now(),
    });
  }
  batch.set(db.doc('listings/pause-listing-draft'), {
    listingId: 'pause-listing-draft',
    hostUid: uid,
    status: 'draft',
  });
  batch.set(db.doc('listings/pause-listing-other-owner'), {
    listingId: 'pause-listing-other-owner',
    hostUid: otherUid,
    status: 'published',
  });
  await batch.commit();

  const withdrawal = await recordParticipationEvent(
    await request(uid, 'pause-listings-withdraw-01', 'withdrawn', accepted.eventId),
    'withdrawn',
  );
  const ownedListings = await db.collection('listings').where('hostUid', '==', uid).get();
  const paused = ownedListings.docs.filter((listing) => listing.data().status === 'paused');
  assert.equal(paused.length, publishedIds.length);
  assert.ok(paused.every((listing) =>
    listing.data().pausedAt instanceof Timestamp
    && listing.data().updatedAt instanceof Timestamp,
  ));
  assert.equal((await db.doc('listings/pause-listing-draft').get()).data().status, 'draft');
  assert.equal((await db.doc('listings/pause-listing-other-owner').get()).data().status, 'published');
  assert.equal((await db.doc(`hostPrivate/${uid}`).get()).data().consentState, 'withdrawn');
  assert.equal(
    (await db.doc(`hostPrivate/${uid}/consentEvents/${withdrawal.eventId}`).get()).exists,
    true,
  );
});

test('a failed withdrawal batch releases the lock and can be retried', async () => {
  const uid = 'callable-pause-failure';
  await seedActiveUser(uid);
  const accepted = await recordParticipationEvent(await request(uid, 'pause-failure-accept-01'), 'accepted');
  const batch = db.batch();
  for (let index = 0; index < 201; index++) {
    const id = `failure-listing-${String(index).padStart(3, '0')}`;
    batch.set(db.doc(`listings/${id}`), { listingId: id, hostUid: uid, status: 'published' });
  }
  await batch.commit();
  const withdrawal = await request(uid, 'pause-failure-withdraw-1', 'withdrawn', accepted.eventId);
  const original = db.runTransaction;
  let calls = 0;
  db.runTransaction = function (...args) {
    calls++;
    if (calls === 3) return Promise.reject(new Error('Injected page failure'));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(recordParticipationEvent(withdrawal, 'withdrawn'), /Injected page failure/);
  } finally {
    db.runTransaction = original;
  }
  assert.equal((await db.doc(`hostPrivate/${uid}/listingLifecycleState/current`).get()).exists, false);
  assert.equal((await db.doc(`hostPrivate/${uid}`).get()).data().consentState, 'accepted');
  assert.equal((await db.doc('listings/failure-listing-000').get()).data().status, 'paused');
  assert.equal((await db.doc('listings/failure-listing-200').get()).data().status, 'published');
  await recordParticipationEvent(withdrawal, 'withdrawn');
  assert.equal((await db.doc('listings/failure-listing-200').get()).data().status, 'paused');
  assert.equal((await db.doc(`hostPrivate/${uid}`).get()).data().consentState, 'withdrawn');
});

test('a stale withdrawal worker cannot release a replacement lock for the same request', async () => {
  const uid = 'callable-replaced-withdrawal';
  await seedActiveUser(uid);
  const accepted = await recordParticipationEvent(await request(uid, 'replaced-accept-key-001'), 'accepted');
  const withdrawal = await request(uid, 'replaced-withdraw-key-1', 'withdrawn', accepted.eventId);
  const lockRef = db.doc(`hostPrivate/${uid}/listingLifecycleState/current`);
  const original = db.runTransaction;
  let calls = 0;
  db.runTransaction = function (...args) {
    calls++;
    if (calls === 2) {
      return lockRef.update({
        workerId: 'replacement-worker',
        leaseExpiresAt: Timestamp.fromMillis(Date.now() + 60_000),
      }).then(() => { throw new Error('Old worker failed'); });
    }
    return original.apply(this, args);
  };
  try {
    await assert.rejects(recordParticipationEvent(withdrawal, 'withdrawn'), /Old worker failed/);
  } finally {
    db.runTransaction = original;
  }
  assert.equal((await lockRef.get()).data().workerId, 'replacement-worker');
  await assert.rejects(recordParticipationEvent(withdrawal, 'withdrawn'), {
    code: 'failed-precondition', details: { reason: 'withdrawal-in-progress' },
  });
});

test('an expired worker cannot release a real replacement worker lease', async () => {
  const uid = 'callable-real-lease-takeover';
  await seedActiveUser(uid);
  const accepted = await recordParticipationEvent(await request(uid, 'real-takeover-accept-01'), 'accepted');
  const withdrawal = await request(uid, 'real-takeover-withdraw-1', 'withdrawn', accepted.eventId);
  const lockRef = db.doc(`hostPrivate/${uid}/listingLifecycleState/current`);
  const listingRef = db.doc('listings/real-takeover-listing');
  await listingRef.set({ listingId: listingRef.id, hostUid: uid, status: 'published' });
  let releaseA;
  let releaseB;
  let signalA;
  let signalB;
  const blockedA = new Promise((resolve) => { signalA = resolve; });
  const blockedB = new Promise((resolve) => { signalB = resolve; });
  const gateA = new Promise((resolve) => { releaseA = resolve; });
  const gateB = new Promise((resolve) => { releaseB = resolve; });
  const original = db.runTransaction;
  let calls = 0;
  db.runTransaction = function (...args) {
    calls++;
    if (calls === 2) {
      signalA();
      return gateA.then(() => original.apply(this, args));
    }
    if (calls === 4) {
      signalB();
      return gateB.then(() => original.apply(this, args));
    }
    return original.apply(this, args);
  };
  const workerA = recordParticipationEvent(withdrawal, 'withdrawn');
  let workerB;
  try {
    await blockedA;
    const oldWorkerId = (await lockRef.get()).data().workerId;
    await lockRef.update({ leaseExpiresAt: Timestamp.fromMillis(Date.now() - 1_000) });
    workerB = recordParticipationEvent(withdrawal, 'withdrawn');
    await blockedB;
    const replacement = (await lockRef.get()).data();
    assert.notEqual(replacement.workerId, oldWorkerId);
    releaseA();
    await assert.rejects(workerA, {
      code: 'failed-precondition', details: { reason: 'stale-withdrawal-lock' },
    });
    assert.deepEqual((await lockRef.get()).data(), replacement);
    assert.equal((await listingRef.get()).data().status, 'published');
    assert.equal((await db.doc(`hostPrivate/${uid}`).get()).data().consentState, 'accepted');
    releaseB();
    const completed = await workerB;
    assert.equal((await lockRef.get()).exists, false);
    assert.equal((await listingRef.get()).data().status, 'paused');
    assert.equal((await db.doc(`hostPrivate/${uid}`).get()).data().eventId, completed.eventId);
  } finally {
    releaseA();
    releaseB();
    db.runTransaction = original;
    await workerA.catch(() => {});
    if (workerB) await workerB.catch(() => {});
  }
});

test('accepting consent fences an expired withdrawal worker', async () => {
  const uid = 'callable-expired-withdrawal';
  await seedActiveUser(uid);
  const lockRef = db.doc(`hostPrivate/${uid}/listingLifecycleState/current`);
  await lockRef.set({
    requestId: 'old-request',
    workerId: 'old-worker',
    leaseExpiresAt: Timestamp.fromMillis(Date.now() - 1_000),
  });
  await recordParticipationEvent(await request(uid, 'expired-accept-key-001'), 'accepted');
  assert.equal((await lockRef.get()).exists, false);
});

test('old terms can be withdrawn and reaccepted; suspended accounts can only withdraw', async () => {
  const uid = 'callable-old-terms';
  await seedActiveUser(uid);
  const oldEventId = 'a'.repeat(64);
  await db.doc(`hostPrivate/${uid}`).set({
    uid, eventId: oldEventId, consentState: 'accepted',
    termsVersion: 'old-version', termsDigest: 'old-digest', updatedAt: Timestamp.now(),
  });
  await db.doc(`users/${uid}`).update({ accountStatus: 'suspended' });
  await assert.rejects(recordParticipationEvent(
    await request(uid, 'suspended-accept-001', 'accepted', oldEventId), 'accepted',
  ), { code: 'failed-precondition' });
  const result = await recordParticipationEvent(
    await request(uid, 'suspended-withdraw-01', 'withdrawn', oldEventId), 'withdrawn',
  );
  const event = (await db.doc(`hostPrivate/${uid}/consentEvents/${result.eventId}`).get()).data();
  assert.equal(event.termsVersion, 'old-version');
  assert.equal(event.termsDigest, 'old-digest');
  await db.doc(`users/${uid}`).update({ accountStatus: 'active' });
  await recordParticipationEvent(
    await request(uid, 'renewed-accept-00001', 'accepted', result.eventId), 'accepted',
  );
  assert.equal((await db.doc(`hostPrivate/${uid}`).get()).data().termsDigest, termsDigest);
});

test('host profile document reads remain private before and after consent withdrawal', async () => {
  const uid = 'callable-public-visibility';
  await seedActiveUser(uid);
  const now = new Date();
  await db.doc(`hostProfiles/${uid}`).set({
    uid, displayName: 'Host', languages: ['en'], visibility: 'public',
    createdAt: now, updatedAt: now,
  });
  const profileRef = doc(clientDb, `hostProfiles/${uid}`);
  const accepted = await recordParticipationEvent(await request(uid, 'visibility-accept-01'), 'accepted');
  await assert.rejects(getDocFromServer(profileRef), { code: 'permission-denied' });
  await recordParticipationEvent(
    await request(uid, 'visibility-withdraw-01', 'withdrawn', accepted.eventId), 'withdrawn',
  );
  await assert.rejects(getDocFromServer(profileRef), { code: 'permission-denied' });
});

test('concurrent retries create one event and conflicting actions do not overwrite each other', async () => {
  const uid = 'callable-concurrency';
  await seedActiveUser(uid);
  const accept = await request(uid, 'concurrent-accept-01');
  const results = await Promise.all([
    recordParticipationEvent(accept, 'accepted'),
    recordParticipationEvent(accept, 'accepted'),
  ]);
  assert.deepEqual(results[0], results[1]);
  const changes = await Promise.allSettled([
    recordParticipationEvent(await request(uid, 'concurrent-accept-02', 'accepted', results[0].eventId), 'accepted'),
    recordParticipationEvent(await request(uid, 'concurrent-withdraw-1', 'withdrawn', results[0].eventId), 'withdrawn'),
  ]);
  assert.equal(changes.filter((change) => change.status === 'fulfilled').length, 1);
  assert.equal(changes.find((change) => change.status === 'rejected').reason.code, 'failed-precondition');
  assert.equal((await db.collection(`hostPrivate/${uid}/consentEvents`).get()).size, 2);
});

test('concurrent consent actions cannot cross the ten-event limit', async () => {
  const uid = 'callable-rate-concurrency';
  await seedActiveUser(uid);
  let eventId = null;
  for (let i = 0; i < 9; i++) {
    eventId = (await recordParticipationEvent(
      await request(uid, `concurrent-rate-${String(i).padStart(2, '0')}`, 'accepted', eventId),
      'accepted',
    )).eventId;
  }
  const results = await Promise.allSettled([
    recordParticipationEvent(await request(uid, 'concurrent-rate-accept-01', 'accepted', eventId), 'accepted'),
    recordParticipationEvent(await request(uid, 'concurrent-rate-accept-02', 'accepted', eventId), 'accepted'),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.find((result) => result.status === 'rejected').reason.code, 'failed-precondition');
  assert.equal((await db.collection(`hostPrivate/${uid}/consentEvents`).get()).size, 10);
  const currentEventId = (await db.doc(`hostPrivate/${uid}`).get()).data().eventId;
  await assert.rejects(recordParticipationEvent(
    await request(uid, 'concurrent-rate-overflow', 'accepted', currentEventId), 'accepted',
  ), { code: 'resource-exhausted' });
});

test('enforces ten events in a rolling hour including withdrawal, without charging retries', async () => {
  const uid = 'callable-rate-limit';
  await seedActiveUser(uid);
  let eventId = null;
  let last;
  for (let i = 0; i < 9; i++) {
    last = await request(uid, `rate-accept-request-${String(i).padStart(2, '0')}`, 'accepted', eventId);
    eventId = (await recordParticipationEvent(last, 'accepted')).eventId;
  }
  for (let i = 0; i < 3; i++) {
    await recordParticipationEvent(last, 'accepted');
  }
  eventId = (await recordParticipationEvent(
    await request(uid, 'rate-accept-request-09', 'accepted', eventId), 'accepted',
  )).eventId;
  await assert.rejects(recordParticipationEvent(
    await request(uid, 'rate-accept-request-10', 'accepted', eventId), 'accepted',
  ), { code: 'resource-exhausted' });
  await assert.rejects(recordParticipationEvent(
    await request(uid, 'rate-withdraw-request-01', 'withdrawn', eventId), 'withdrawn',
  ), { code: 'resource-exhausted' });
  const events = await db.collection(`hostPrivate/${uid}/consentEvents`).orderBy('recordedAt').get();
  await events.docs[0].ref.update({ recordedAt: Timestamp.fromMillis(Date.now() - 3_600_001) });
  const withdrawal = await recordParticipationEvent(
    await request(uid, 'rate-withdraw-request-01', 'withdrawn', eventId), 'withdrawn',
  );
  await assert.rejects(recordParticipationEvent(
    await request(uid, 'rate-accept-request-11', 'accepted', withdrawal.eventId), 'accepted',
  ), { code: 'resource-exhausted' });
  assert.equal((await db.doc(`hostPrivate/${uid}`).get()).data().consentState, 'withdrawn');
});
