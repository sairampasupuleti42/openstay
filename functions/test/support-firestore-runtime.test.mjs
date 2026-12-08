import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { ensureTestSession, testSessionId } from './helpers/session-fixture.mjs';
import {
  addStaffCaseNote, getStaffCase, listMyRequests, listStaffCaseNotes, listStaffCases,
  readSupportCaseMetrics, setCaseAssignment, transitionCaseStatus,
} from '../lib/support/member-support.js';
import { purgeExpiredSupportConflictDenials } from '../lib/trust-safety/retention.js';

if (process.env.GCLOUD_PROJECT !== 'demo-openstay'
    || !/^(127\.0\.0\.1|localhost):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '')) {
  throw new Error('Support runtime tests require the local demo-openstay Firestore emulator.');
}

const app = initializeApp({ projectId: 'demo-openstay' });
const db = getFirestore(app);
after(async () => deleteApp(app));
const call = (uid, data = {}) => ({
  auth: uid ? { uid, token: { email_verified: true, sid: testSessionId(uid) } } : undefined,
  data,
});
const id = (number) => number.toString(16).padStart(64, '0');
const now = Timestamp.now();
const supportCase = (memberUid, status = 'submitted', assignedTo = null) => ({
  memberUid, status, assignedTo, message: 'private message', createdAt: now, updatedAt: now,
});
async function seedStaff(uid, role = 'SUPPORT') {
  await ensureTestSession(db, uid);
  await Promise.all([
    db.doc(`users/${uid}`).set({
      accountStatus: 'active',
      sessionRevokedBefore: Timestamp.fromMillis(0),
    }),
    db.doc(`staffRoles/${uid}`).set({ role, status: 'active' }),
  ]);
}

test('support metrics exclude self cases and suppress a four-case eligible bucket', async () => {
  await seedStaff('runtime-support');
  await ensureTestSession(db, 'runtime-member');
  const refs = [];
  let number = 1;
  for (const status of ['submitted', 'in_progress', 'resolved', 'closed']) {
    for (let i = 0; i < 5; i++) {
      const ref = db.doc(`memberSupportRequests/${id(number++)}`);
      refs.push(ref);
      await ref.set(supportCase('runtime-member', status, status !== 'closed' && i < 2 ? 'handler' : null));
    }
  }
  const own = db.doc(`memberSupportRequests/${id(number++)}`);
  refs.push(own);
  await own.set(supportCase('runtime-support', 'waiting_for_member', 'handler'));
  assert.deepEqual(await readSupportCaseMetrics(call('runtime-support'), db), {
    available: true, openCases: 15,
    statusDistribution: { submitted: 5, in_progress: 5, resolved: 5, closed: 5 },
    workload: { assigned: 6, unassigned: 9 },
  });
  await refs[0].update({ memberUid: 'runtime-support' });
  assert.deepEqual(await readSupportCaseMetrics(call('runtime-support'), db), { available: false });
  await Promise.all(refs.map((ref) => ref.delete()));
});

test('support access enforces stored ownership, staff authorization and assignment in Firestore transactions', async () => {
  await ensureTestSession(db, 'runtime-member');
  await Promise.all([seedStaff('runtime-support'), seedStaff('runtime-handler'), seedStaff('runtime-moderator', 'MODERATOR')]);
  const self = id(101);
  const other = id(102);
  const selfRef = db.doc(`memberSupportRequests/${self}`);
  const otherRef = db.doc(`memberSupportRequests/${other}`);
  await Promise.all([
    selfRef.set(supportCase('runtime-support', 'submitted', 'runtime-support')),
    otherRef.set(supportCase('runtime-member', 'submitted', 'runtime-handler')),
    selfRef.collection('notes').doc('note').set({ actorUid: 'runtime-handler', note: 'private note', createdAt: now }),
  ]);
  const queue = await listStaffCases(call('runtime-support', { cursor: null }), db);
  assert.deepEqual(queue.items.map((item) => item.caseId), [other]);
  assert.equal((await getStaffCase(call('runtime-support', { caseId: other }), db)).caseId, other);
  assert.deepEqual(await listStaffCaseNotes(call('runtime-support', { caseId: other, cursor: null }), db),
    { items: [], nextCursor: null });
  const status = (caseId) => ({ caseId, expectedStatus: 'submitted', status: 'in_progress', reason: 'Begin' });
  const note = (caseId) => ({ caseId, note: 'private note', idempotencyKey: 'runtime-note-key-0001' });
  const assign = (caseId, assigneeUid) => ({ caseId, assigneeUid, reason: 'Triage' });
  for (const operation of [
    () => getStaffCase(call('runtime-support', { caseId: self }), db),
    () => listStaffCaseNotes(call('runtime-support', { caseId: self, cursor: null }), db),
    () => setCaseAssignment(call('runtime-support', assign(self, 'runtime-handler')), db),
    () => transitionCaseStatus(call('runtime-support', status(self)), db),
    () => addStaffCaseNote(call('runtime-support', note(self)), db),
    () => setCaseAssignment(call('runtime-handler', assign(self, 'runtime-support')), db),
    () => transitionCaseStatus(call('runtime-support', status(other)), db),
    () => addStaffCaseNote(call('runtime-support', note(other)), db),
    () => listStaffCases(call('runtime-moderator', { cursor: null }), db),
  ]) await assert.rejects(operation(), { code: 'permission-denied' });
  await assert.rejects(listStaffCases(call(null, { cursor: null }), db), { code: 'unauthenticated' });
  await db.doc('userRestrictions/runtime-support').set({
    uid: 'runtime-support', activeScopes: { HOSTING: { expiresAt: null } },
  });
  await assert.rejects(getStaffCase(call('runtime-support', { caseId: other }), db),
    { code: 'failed-precondition' });
  await db.doc('userRestrictions/runtime-support').delete();
  await db.doc('users/runtime-support').update({ accountStatus: 'suspended' });
  await assert.rejects(readSupportCaseMetrics(call('runtime-support'), db),
    { code: 'failed-precondition' });
  await db.doc('users/runtime-support').update({ accountStatus: 'active' });
  await assert.rejects(listMyRequests(call('runtime-member', { cursor: self }), db), { code: 'invalid-argument' });
  assert.equal((await listMyRequests(call('runtime-member', { cursor: null }), db)).items.length, 1);
  assert.equal((await selfRef.get()).data().assignedTo, 'runtime-support');
  await setCaseAssignment(call('runtime-support', assign(other, 'runtime-support')), db);
  await addStaffCaseNote(call('runtime-support', note(other)), db);
  await transitionCaseStatus(call('runtime-support', status(other)), db);
  assert.equal((await otherRef.get()).data().status, 'in_progress');
  const denials = await db.collection('auditLogs').where('outcome', '==', 'denied').get();
  assert.equal(denials.size, 6);
  for (const entry of denials.docs) {
    assert.deepEqual(Object.keys(entry.data()).sort(), ['action', 'actorUid', 'outcome']);
  }
});

test('denial sweep reads Firestore metadata and checkpoints bounded pages without deleting new or malformed records', async () => {
  const action = 'support_case_view_denied';
  const batch = db.batch();
  for (let i = 0; i < 51; i++) {
    batch.set(db.doc(`auditLogs/runtime-page-${String(i).padStart(2, '0')}`),
      { actorUid: 'runtime-support', action, outcome: 'denied' });
  }
  batch.set(db.doc('auditLogs/runtime-page-malformed'), {
    actorUid: 'runtime-support', action, outcome: 'denied', unexpected: true,
  });
  await batch.commit();
  const sample = await db.doc('auditLogs/runtime-page-00').get();
  assert.ok(sample.createTime instanceof Timestamp);
  assert.ok(sample.readTime instanceof Timestamp);
  const first = await purgeExpiredSupportConflictDenials(db);
  assert.equal(first.deletedCount, 0);
  assert.equal(first.actions.find((entry) => entry.action === action).mayHaveMoreAfterCursor, true);
  const second = await purgeExpiredSupportConflictDenials(db);
  assert.equal(second.deletedCount, 0);
  assert.equal(second.actions.find((entry) => entry.action === action).mayHaveMoreAfterCursor, false);
  assert.equal((await db.doc('retentionWorkerState/supportConflictDenials').get()).data()[action], null);
  assert.equal((await db.doc('auditLogs/runtime-page-malformed').get()).exists, true);
});
