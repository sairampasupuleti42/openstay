import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { ensureTestSession, testSessionId } from './helpers/session-fixture.mjs';
import { readSupportCaseMetrics } from '../lib/support/member-support.js';
import { purgeExpiredSupportConflictDenials } from '../lib/trust-safety/retention.js';

if (process.env.GCLOUD_PROJECT !== 'demo-openstay'
    || !/^(127\.0\.0\.1|localhost):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '')) {
  throw new Error('Support contention tests require the local demo-openstay Firestore emulator.');
}

const app = initializeApp({ projectId: 'demo-openstay' });
const db = getFirestore(app);
after(async () => deleteApp(app));
const call = (uid) => ({
  auth: { uid, token: { email_verified: true, sid: testSessionId(uid) } },
  data: {},
});

test('concurrent case ownership changes cannot produce mixed support metric buckets', async () => {
  const uid = 'contention-support';
  const now = Timestamp.now();
  await ensureTestSession(db, uid);
  const batch = db.batch();
  batch.set(db.doc(`users/${uid}`), {
    accountStatus: 'active',
    sessionRevokedBefore: Timestamp.fromMillis(0),
  });
  batch.set(db.doc(`staffRoles/${uid}`), { role: 'SUPPORT', status: 'active' });
  const refs = [];
  for (const [statusIndex, status] of ['submitted', 'in_progress', 'resolved', 'closed'].entries()) {
    for (let i = 0; i < 5; i++) {
      const ref = db.doc(`memberSupportRequests/${(statusIndex * 5 + i).toString(16).padStart(64, '0')}`);
      refs.push(ref);
      batch.set(ref, {
        memberUid: 'contention-member', status,
        assignedTo: status !== 'closed' && i < 2 ? 'handler' : null,
        createdAt: now, updatedAt: now, message: 'case',
      });
    }
  }
  await batch.commit();
  const expected = {
    available: true, openCases: 15,
    statusDistribution: { submitted: 5, in_progress: 5, resolved: 5, closed: 5 },
    workload: { assigned: 6, unassigned: 9 },
  };
  for (let i = 0; i < 3; i++) {
    await refs[0].update({ memberUid: 'contention-member' });
    const [metrics] = await Promise.all([
      readSupportCaseMetrics(call(uid), db),
      refs[0].update({ memberUid: uid }),
    ]);
    if (metrics.available) assert.deepEqual(metrics, expected);
    else assert.deepEqual(metrics, { available: false });
    assert.deepEqual(await readSupportCaseMetrics(call(uid), db), { available: false });
  }
  await Promise.all(refs.map((ref) => ref.delete()));
});

test('overlapping denial sweeps advance consecutive full pages through one checkpoint', async () => {
  const action = 'support_case_view_denied';
  const batch = db.batch();
  for (let i = 0; i < 101; i++) {
    batch.set(db.doc(`auditLogs/contention-${String(i).padStart(3, '0')}`), {
      actorUid: 'contention-support', action, outcome: 'denied',
    });
  }
  await batch.commit();
  let attempts = 0;
  const observedDb = {
    doc: db.doc.bind(db),
    collection: db.collection.bind(db),
    runTransaction: (work) => db.runTransaction((transaction) => {
      attempts++;
      return work(transaction);
    }),
  };
  const workers = await Promise.all([
    purgeExpiredSupportConflictDenials(observedDb),
    purgeExpiredSupportConflictDenials(observedDb),
  ]);
  console.log(`Concurrent sweep transaction attempts: ${attempts}`);
  for (const result of workers) {
    assert.equal(result.deletedCount, 0);
    assert.equal(result.actions.find((entry) => entry.action === action).mayHaveMoreAfterCursor, true);
  }
  assert.equal((await db.doc('retentionWorkerState/supportConflictDenials').get()).data()[action],
    'contention-099');
  const finalPage = await purgeExpiredSupportConflictDenials(db);
  assert.equal(finalPage.deletedCount, 0);
  assert.equal(finalPage.actions.find((entry) => entry.action === action).mayHaveMoreAfterCursor, false);
  assert.equal((await db.doc('retentionWorkerState/supportConflictDenials').get()).data()[action], null);
  assert.equal((await db.collection('auditLogs').where('action', '==', action).get()).size, 101);
});
