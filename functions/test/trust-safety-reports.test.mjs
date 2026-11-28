import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import {
  addCaseNote,
  getCase,
  listCases,
  listReporterReports,
  submitReport,
  updateCase,
} from '../lib/trust-safety/reports.js';

if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT !== 'demo-openstay') {
  throw new Error('Trust safety report tests require the demo-openstay Firestore emulator.');
}

const app = initializeApp({ projectId: 'demo-openstay' });
const db = getFirestore(app);
const runId = randomUUID();
after(async () => deleteApp(app));

const uid = (label) => `${label}-${runId}`;
const id = (value) => createHash('sha256').update(`${runId}:${value}`).digest('hex');
const call = (userId, data) => ({
  auth: userId ? { uid: userId, token: { email_verified: true } } : undefined,
  data,
});

async function seedMember(userId, role) {
  await db.doc(`users/${userId}`).set({ uid: userId, accountStatus: 'active' });
  if (role) {
    await db.doc(`staffRoles/${userId}`).set({
      uid: userId,
      role,
      status: 'active',
    });
  }
}

async function seedRequest(hostUid, travellerUid, listingId, status = 'accepted') {
  const requestId = id(`request:${hostUid}:${travellerUid}:${listingId}`);
  await db.doc(`hostingRequests/${requestId}`).set({
    requestId,
    hostUid,
    travellerUid,
    listingId,
    status,
  });
  return requestId;
}

test('reports require eligible relationships, validate category, and idempotently link duplicates', async () => {
  const reporterUid = uid('reporter');
  const targetUid = uid('target');
  const outsiderUid = uid('outsider');
  const hostUid = uid('host');
  const listingId = id('listing');
  await Promise.all([
    seedMember(reporterUid),
    seedMember(targetUid),
    seedMember(outsiderUid),
    seedMember(hostUid),
  ]);
  await seedRequest(hostUid, reporterUid, listingId);

  await assert.rejects(submitReport(call(outsiderUid, {
    targetType: 'user',
    targetId: targetUid,
    category: 'SAFETY',
    description: 'This target has no relationship with the reporter.',
    idempotencyKey: 'report-user-no-relationship-01',
  }), db), { code: 'not-found' });
  await assert.rejects(submitReport(call(reporterUid, {
    targetType: 'user',
    targetId: targetUid,
    category: 'UNAPPROVED',
    description: 'Invalid category.',
    idempotencyKey: 'report-user-invalid-category-01',
  }), db), { code: 'invalid-argument' });

  const reportInput = {
    targetType: 'user',
    targetId: hostUid,
    category: 'BEHAVIOUR',
    description: 'A report requiring confidential review.',
    idempotencyKey: 'report-user-valid-submission-01',
  };
  const first = await submitReport(call(reporterUid, reportInput), db);
  const retry = await submitReport(call(reporterUid, reportInput), db);
  assert.deepEqual(retry, first);
  const secondReport = await submitReport(call(reporterUid, {
    ...reportInput,
    idempotencyKey: 'report-user-duplicate-linked-01',
  }), db);
  assert.equal(secondReport.caseId, first.caseId);
  const caseData = (await db.doc(`moderationCases/${first.caseId}`).get()).data();
  assert.equal(caseData.reportCount, 2);
  assert.deepEqual(caseData.reporterUids, [reporterUid]);
  const reports = await db.collection('reports').where('caseId', '==', first.caseId).get();
  assert.equal(reports.size, 2);
  assert.ok(reports.docs.every((report) =>
    report.data().reporterUid === reporterUid
    && report.data().description === reportInput.description));
  const statuses = await listReporterReports(call(reporterUid, { cursor: null }), db);
  assert.equal(statuses.items.length, 2);
  assert.ok(statuses.items.every((report) => report.status === 'submitted'));
  await assert.rejects(listReporterReports(call(outsiderUid, { cursor: statuses.items[0].reportId }), db), {
    code: 'invalid-argument',
  });
});

test('staff queues, case assignment and notes enforce current role and case independence', async () => {
  const reporterUid = uid('case-reporter');
  const targetUid = uid('case-target');
  const moderatorUid = uid('case-moderator');
  const supportUid = uid('case-support');
  const unrelatedModeratorUid = uid('case-unrelated-moderator');
  const listingId = id('case-listing');
  await Promise.all([
    seedMember(reporterUid),
    seedMember(targetUid),
    seedMember(moderatorUid, 'MODERATOR'),
    seedMember(supportUid, 'SUPPORT'),
    seedMember(unrelatedModeratorUid, 'MODERATOR'),
  ]);
  await seedRequest(targetUid, reporterUid, listingId);
  const report = await submitReport(call(reporterUid, {
    targetType: 'user',
    targetId: targetUid,
    category: 'SAFETY',
    description: 'Case access privacy test.',
    idempotencyKey: 'case-access-report-submission-01',
  }), db);

  await assert.rejects(listCases(call(reporterUid, { cursor: null }), db), {
    code: 'permission-denied',
  });
  assert.equal((await getCase(call(moderatorUid, { caseId: report.caseId }), db))
    .reports[0].reporterUid, undefined);
  await updateCase(call(moderatorUid, {
    caseId: report.caseId,
    status: 'investigating',
    assignTo: moderatorUid,
  }), db);
  await updateCase(call(moderatorUid, {
    caseId: report.caseId,
    status: 'closed',
    resolution: 'substantiated',
    assignTo: moderatorUid,
  }), db);
  const caseReports = await db.collection('reports')
    .where('caseId', '==', report.caseId).limit(1).get();
  assert.ok(caseReports.docs[0].data().retentionAt.toMillis() > Timestamp.now().toMillis());
  assert.equal((await listReporterReports(call(reporterUid, { cursor: null }), db))
    .items[0].status, 'closed');
  await assert.rejects(updateCase(call(supportUid, {
    caseId: report.caseId,
    status: 'investigating',
    assignTo: supportUid,
  }), db), { code: 'permission-denied' });
  const staffReportedTargetUid = uid('staff-reported-target');
  await seedMember(staffReportedTargetUid);
  await seedRequest(staffReportedTargetUid, moderatorUid, id('staff-report-listing'));
  const staffReportedCase = await submitReport(call(moderatorUid, {
    targetType: 'user',
    targetId: staffReportedTargetUid,
    category: 'OTHER',
    description: 'Staff reporter must not investigate this case.',
    idempotencyKey: 'staff-reporter-case-submission-01',
  }), db);
  await assert.rejects(getCase(call(moderatorUid, { caseId: staffReportedCase.caseId }), db), {
    code: 'not-found',
  });

  const supportQueue = await listCases(call(supportUid, { cursor: null }), db);
  assert.ok(supportQueue.items.some((item) => item.caseId === report.caseId));
  const supportCase = await getCase(call(supportUid, { caseId: report.caseId }), db);
  assert.equal(supportCase.targetUid, undefined);
  assert.equal(supportCase.targetId, undefined);
  assert.equal(supportCase.reports, undefined);

  const targetlessCaseId = id('non-reporting-target-case');
  await db.doc(`moderationCases/${targetlessCaseId}`).set({
    caseId: targetlessCaseId,
    targetType: 'user',
    targetId: uid('some-other-member'),
    targetUid: uid('some-other-member'),
    reporterUids: [uid('some-other-reporter')],
    reportCount: 1,
    status: 'new',
    assignedTo: null,
    openedAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  });
  const assigned = await updateCase(call(moderatorUid, {
    caseId: targetlessCaseId,
    status: 'investigating',
    assignTo: moderatorUid,
  }), db);
  assert.equal(assigned.assignedTo, moderatorUid);
  await assert.rejects(updateCase(call(unrelatedModeratorUid, {
    caseId: targetlessCaseId,
    status: 'closed',
    resolution: 'unsubstantiated',
    assignTo: unrelatedModeratorUid,
  }), db), { code: 'permission-denied' });
  await addCaseNote(call(moderatorUid, {
    caseId: targetlessCaseId,
    note: 'Confidential investigation note.',
  }), db);
  const closed = await updateCase(call(moderatorUid, {
    caseId: targetlessCaseId,
    status: 'closed',
    resolution: 'unsubstantiated',
    assignTo: moderatorUid,
  }), db);
  assert.equal(closed.status, 'closed');
  await assert.rejects(addCaseNote(call(unrelatedModeratorUid, {
    caseId: targetlessCaseId,
    note: 'Cannot access another moderator’s assignment.',
  }), db), { code: 'permission-denied' });
});
