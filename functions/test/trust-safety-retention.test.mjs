import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import {
  purgeExpiredRecords,
  updateCaseLegalHold,
} from '../lib/trust-safety/retention.js';

if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT !== 'demo-openstay') {
  throw new Error('Trust safety retention tests require the demo-openstay Firestore emulator.');
}

const app = initializeApp({ projectId: 'demo-openstay' });
const db = getFirestore(app);
const runId = randomUUID();
after(async () => deleteApp(app));

const uid = (label) => `${label}-${runId}`;
const id = (label) => createHash('sha256').update(`${runId}:${label}`).digest('hex');
const call = (userId, data) => ({
  auth: userId ? { uid: userId, token: { email_verified: true } } : undefined,
  data,
});

test('case legal holds are independent, audited, and pause linked retention cleanup', async () => {
  const adminUid = uid('retention-admin');
  const reporterUid = uid('retention-reporter');
  const targetUid = uid('retention-target');
  const caseId = id(`${runId}:retention-case`);
  const reportId = id(`${runId}:retention-report`);
  const appealId = id(`${runId}:retention-appeal`);
  const actionId = id(`${runId}:retention-action`);
  const now = Timestamp.now();
  const expiredAt = Timestamp.fromMillis(now.toMillis() - 1000);
  await Promise.all([
    db.doc(`users/${adminUid}`).set({ uid: adminUid, accountStatus: 'active' }),
    db.doc(`users/${reporterUid}`).set({ uid: reporterUid, accountStatus: 'active' }),
    db.doc(`users/${targetUid}`).set({ uid: targetUid, accountStatus: 'active' }),
  ]);
  await Promise.all([
    db.doc(`staffRoles/${adminUid}`).set({
      uid: adminUid,
      role: 'SUPER_ADMIN',
      status: 'active',
    }),
    db.doc(`staffRoles/${reporterUid}`).set({
      uid: reporterUid,
      role: 'SUPER_ADMIN',
      status: 'active',
    }),
  ]);
  await db.doc(`moderationCases/${caseId}`).set({
    caseId,
    targetUid,
    reporterUids: [reporterUid],
    reportCount: 1,
    status: 'closed',
    legalHold: false,
    retentionAt: expiredAt,
  });
  await Promise.all([
    db.doc(`reports/${reportId}`).set({ reportId, caseId, retentionAt: expiredAt }),
    db.doc(`reportStatuses/${reportId}`).set({
      reportId,
      reporterUid,
      status: 'closed',
      createdAt: now,
    }),
    db.doc(`appeals/${appealId}`).set({
      appealId,
      caseId,
      targetUid,
      status: 'decided',
      retentionAt: expiredAt,
    }),
    db.doc(`moderationActions/${actionId}`).set({
      actionId,
      caseId,
      retentionAt: expiredAt,
    }),
    db.doc(`moderationOperations/${actionId}`).set({
      operationId: actionId,
      caseId,
      retentionAt: expiredAt,
    }),
    db.doc(`appealOperations/${appealId}`).set({
      operationId: appealId,
      caseId,
      retentionAt: expiredAt,
    }),
    db.doc(`auditLogs/${actionId}`).set({
      auditId: actionId,
      caseId,
      retentionAt: expiredAt,
    }),
    db.doc(`moderationCases/${caseId}/notes/note-1`).set({ note: 'Private note.' }),
    db.doc(`appeals/${appealId}/events/event-1`).set({ event: 'appeal_decided' }),
  ]);

  const holdInput = {
    caseId,
    held: true,
    reason: 'Preserve records for a pending legal matter.',
    idempotencyKey: 'retention-legal-hold-applied-001',
  };
  await assert.rejects(updateCaseLegalHold(call(reporterUid, holdInput), db), {
    code: 'permission-denied',
  });
  assert.deepEqual(await updateCaseLegalHold(call(adminUid, holdInput), db), {
    caseId,
    held: true,
  });
  await purgeExpiredRecords(db, Timestamp.fromMillis(now.toMillis() + 10 * 365 * 86_400_000));
  assert.equal((await db.doc(`reports/${reportId}`).get()).exists, true);
  assert.equal((await db.doc(`appeals/${appealId}`).get()).exists, true);
  assert.equal((await db.doc(`moderationCases/${caseId}`).get()).data().legalHold, true);

  await updateCaseLegalHold(call(adminUid, {
    caseId,
    held: false,
    reason: 'The legal hold is authorized for release.',
    idempotencyKey: 'retention-legal-hold-released-01',
  }), db);
  await purgeExpiredRecords(db, Timestamp.fromMillis(now.toMillis() + 10 * 365 * 86_400_000));
  assert.equal((await db.doc(`reports/${reportId}`).get()).exists, false);
  assert.equal((await db.doc(`reportStatuses/${reportId}`).get()).exists, false);
  assert.equal((await db.doc(`appeals/${appealId}`).get()).exists, false);
  assert.equal((await db.doc(`moderationCases/${caseId}`).get()).exists, false);
});

test('community post and engagement operation state is cleaned after its retention window', async () => {
  const rateId = id('community-rate-limit');
  const operationId = id('community-post-operation');
  const engagementOperationId = id('community-engagement-operation');
  const expiredAt = Timestamp.fromMillis(Date.now() - 1);
  await Promise.all([
    db.doc(`communityRateLimits/${rateId}`).set({
      uidDigest: rateId,
      mutationTimestamps: [],
      firstPublishTimestamps: [],
      updatedAt: expiredAt,
      retentionAt: expiredAt,
    }),
    db.doc(`communityPostOperations/${operationId}`).set({
      uidDigest: rateId,
      action: 'publish',
      postId: id('community-post'),
      inputFingerprint: id('community-input'),
      createdAt: expiredAt,
      retentionAt: expiredAt,
    }),
    db.doc(`communityEngagementOperations/${engagementOperationId}`).set({
      actorUid: uid('engagement-actor'),
      postId: id('engagement-post'),
      action: 'create',
      createdAt: expiredAt,
      retentionAt: expiredAt,
    }),
  ]);

  const result = await purgeExpiredRecords(db, Timestamp.now());
  assert.equal(result.deletedCount, 3);
  assert.equal((await db.doc(`communityRateLimits/${rateId}`).get()).exists, false);
  assert.equal((await db.doc(`communityPostOperations/${operationId}`).get()).exists, false);
  assert.equal((await db.doc(
    `communityEngagementOperations/${engagementOperationId}`,
  ).get()).exists, false);
});
