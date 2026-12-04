import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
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
  await Promise.all([
    db.doc(`reports/${first.reportId}`).update({ status: 'under_review' }),
    db.doc(`reportStatuses/${first.reportId}`).update({ status: 'under_review' }),
  ]);
  assert.deepEqual(await submitReport(call(reporterUid, reportInput), db), {
    ...first,
    status: 'under_review',
  });
  const secondReport = await submitReport(call(reporterUid, {
    ...reportInput,
    idempotencyKey: 'report-user-duplicate-linked-01',
  }), db);
  assert.deepEqual(secondReport, { ...first, status: 'under_review' });
  const caseData = (await db.doc(`moderationCases/${first.caseId}`).get()).data();
  assert.equal(caseData.reportCount, 1);
  assert.deepEqual(caseData.reporterUids, [reporterUid]);
  const reports = await db.collection('reports').where('caseId', '==', first.caseId).get();
  assert.equal(reports.size, 1);
  assert.ok(reports.docs.every((report) =>
    report.data().reporterUid === reporterUid
    && report.data().description === reportInput.description));
  await submitReport(call(reporterUid, {
    ...reportInput,
    description: 'A new report with materially different details.',
    idempotencyKey: 'report-user-distinct-followup-01',
  }), db);
  assert.equal((await db.doc(`moderationCases/${first.caseId}`).get()).data().reportCount, 2);
  const statuses = await listReporterReports(call(reporterUid, { cursor: null }), db);
  assert.equal(statuses.items.length, 2);
  assert.ok(statuses.items.some((report) => report.status === 'under_review'));
  assert.ok(statuses.items.some((report) => report.status === 'submitted'));
  await assert.rejects(listReporterReports(call(outsiderUid, { cursor: statuses.items[0].reportId }), db), {
    code: 'invalid-argument',
  });
});

test('report submissions enforce the rolling 24-hour limit and preserve accepted reports', async () => {
  const reporterUid = uid('rate-limited-reporter');
  const targetUid = uid('rate-limited-target');
  const listingId = id('rate-limited-listing');
  await Promise.all([seedMember(reporterUid), seedMember(targetUid)]);
  await seedRequest(targetUid, reporterUid, listingId);

  const submission = (index, overrides = {}) => ({
    targetType: 'user',
    targetId: targetUid,
    category: 'SAFETY',
    description: `Distinct report details ${index}.`,
    idempotencyKey: `report-rate-limit-submission-${String(index).padStart(2, '0')}`,
    ...overrides,
  });
  const accepted = [];
  for (let index = 1; index <= 5; index += 1) {
    accepted.push(await submitReport(call(reporterUid, submission(index)), db));
  }
  const duplicate = await submitReport(call(reporterUid, {
    ...submission(1),
    idempotencyKey: 'report-rate-limit-duplicate-0001',
  }), db);
  assert.deepEqual(duplicate, accepted[0]);
  await assert.rejects(submitReport(call(reporterUid, submission(6, {
    rateLimitOverrideReason: 'Member-supplied override attempt.',
  })), db), { code: 'permission-denied' });
  await assert.rejects(submitReport(call(reporterUid, submission(6)), db), {
    code: 'resource-exhausted',
  });
  assert.equal(await db.collection('reports').where('reporterUid', '==', reporterUid).count().get()
    .then((snapshot) => snapshot.data().count), 5);

  const old = Timestamp.fromMillis(Date.now() - 24 * 60 * 60 * 1000 - 1);
  const rateLimitId = createHash('sha256').update(reporterUid).digest('hex');
  await db.doc(`reportRateLimits/${rateLimitId}`).update({
    reportTimestamps: Array(5).fill(old),
  });
  await Promise.all(accepted.map(({ reportId }) =>
    db.doc(`reports/${reportId}`).update({ createdAt: old })));
  const afterWindow = await submitReport(call(reporterUid, submission(6)), db);
  assert.ok(afterWindow.reportId);
  assert.equal(await db.collection('reports').where('reporterUid', '==', reporterUid).count().get()
    .then((snapshot) => snapshot.data().count), 6);
});

test('community post reports reuse private M5.3 intake and reject unavailable or self targets', async () => {
  const reporterUid = uid('community-post-reporter');
  const authorUid = uid('community-post-author');
  await Promise.all([seedMember(reporterUid), seedMember(authorUid)]);
  await getAuth(app).createUser({
    uid: authorUid,
    email: `${authorUid}@example.com`,
    emailVerified: true,
  });
  const postId = id('community-post-report-target');
  const now = Timestamp.now();
  await db.doc(`communityPosts/${postId}`).set({
    authorUid,
    body: 'A published community post.',
    audience: 'community',
    status: 'published',
    createdAt: now,
    updatedAt: now,
    publishedAt: now,
    firstPublishedAt: now,
    audienceConsentAt: now,
    audienceConsentVersion: 'community-audience-v1',
  });

  const report = await submitReport(call(reporterUid, {
    targetType: 'communityPost',
    targetId: postId,
    category: 'SAFETY',
    description: 'This post needs a private safety review.',
    idempotencyKey: 'community-post-report-key-0001',
  }), db);
  const saved = (await db.doc(`reports/${report.reportId}`).get()).data();
  assert.equal(saved.targetType, 'communityPost');
  assert.equal(saved.targetId, postId);
  assert.equal(saved.targetUid, authorUid);
  assert.equal((await db.doc(`moderationCases/${report.caseId}`).get()).data().targetType,
    'communityPost');
  const reportedPost = (await db.doc(`communityPosts/${postId}`).get()).data();
  assert.equal(reportedPost.status, 'published');
  assert.equal(reportedPost.audience, 'community');
  assert.equal(Object.hasOwn(reportedPost, 'reporterUid'), false);

  await assert.rejects(submitReport(call(authorUid, {
    targetType: 'communityPost',
    targetId: postId,
    category: 'SAFETY',
    description: 'Authors cannot report their own post.',
    idempotencyKey: 'community-post-self-report-0001',
  }), db), { code: 'not-found' });

  await db.doc(`communityPosts/${postId}`).update({ status: 'deleted', audience: 'private' });
  await assert.rejects(submitReport(call(reporterUid, {
    targetType: 'communityPost',
    targetId: postId,
    category: 'SAFETY',
    description: 'Deleted post target is unavailable.',
    idempotencyKey: 'community-post-deleted-report-01',
  }), db), { code: 'not-found' });
});

test('first use counts recent pre-existing reports without changing them', async () => {
  const reporterUid = uid('existing-report-reporter');
  const targetUid = uid('existing-report-target');
  const listingId = id('existing-report-listing');
  const caseId = id('existing-report-case');
  await Promise.all([seedMember(reporterUid), seedMember(targetUid)]);
  await seedRequest(targetUid, reporterUid, listingId);
  const existingReports = Array.from({ length: 5 }, (_, index) => {
    const reportId = id(`pre-existing-report-${index}`);
    return {
      reportId,
      reporterUid,
      targetType: 'user',
      targetId: targetUid,
      category: 'SAFETY',
      description: `Existing distinct report ${index}.`,
      caseId,
      status: 'submitted',
      createdAt: Timestamp.fromMillis(Date.now() - index * 1000),
      retentionAt: null,
    };
  });
  await Promise.all(existingReports.map((report) =>
    db.doc(`reports/${report.reportId}`).set(report)));
  const before = await db.collection('reports').where('reporterUid', '==', reporterUid).get();
  const reportValues = (snapshot) => snapshot.docs.map((doc) => ({
    reportId: doc.id,
    ...doc.data(),
    createdAt: doc.data().createdAt.toMillis(),
  }));
  const existingReportValues = reportValues(before);

  await assert.rejects(submitReport(call(reporterUid, {
    targetType: 'user',
    targetId: targetUid,
    category: 'SAFETY',
    description: 'A new report beyond the approved limit.',
    idempotencyKey: 'report-existing-limit-rejection-01',
  }), db), { code: 'resource-exhausted' });
  const remaining = await db.collection('reports').where('reporterUid', '==', reporterUid).get();
  assert.equal(remaining.size, 5);
  assert.deepEqual(reportValues(remaining), existingReportValues);
  assert.ok(remaining.docs.every((doc) =>
    doc.data().status === 'submitted' && doc.data().retentionAt === null));
  assert.equal((await db.doc(`reportRateLimits/${createHash('sha256')
    .update(reporterUid).digest('hex')}`).get()).exists, false);
});

test('SUPER_ADMIN report-limit overrides require a reason and create an audit record', async () => {
  const reporterUid = uid('override-super-admin');
  const targetUid = uid('override-target');
  const listingId = id('override-listing');
  await Promise.all([
    seedMember(reporterUid, 'SUPER_ADMIN'),
    seedMember(targetUid),
  ]);
  await seedRequest(targetUid, reporterUid, listingId);

  const submission = (index, overrides = {}) => ({
    targetType: 'user',
    targetId: targetUid,
    category: 'SAFETY',
    description: `Override test report ${index}.`,
    idempotencyKey: `report-override-submission-${String(index).padStart(2, '0')}`,
    ...overrides,
  });
  for (let index = 1; index <= 5; index += 1) {
    await submitReport(call(reporterUid, submission(index)), db);
  }
  await assert.rejects(submitReport(call(reporterUid, submission(6)), db), {
    code: 'resource-exhausted',
  });
  await assert.rejects(submitReport(call(reporterUid, submission(6, {
    rateLimitOverrideReason: '   ',
  })), db), { code: 'invalid-argument' });
  const overridden = await submitReport(call(reporterUid, submission(6, {
    rateLimitOverrideReason: 'Documented emergency review exception.',
  })), db);
  assert.deepEqual(await submitReport(call(reporterUid, submission(6, {
    rateLimitOverrideReason: 'Documented emergency review exception.',
  })), db), overridden);
  const audits = await db.collection('auditLogs')
    .where('actorUid', '==', reporterUid)
    .where('action', '==', 'report_rate_limit_overridden')
    .get();
  assert.equal(audits.size, 1);
  assert.equal(audits.docs[0].data().reportId, overridden.reportId);
  assert.equal(audits.docs[0].data().reason, 'Documented emergency review exception.');
  assert.equal(await db.collection('reports').where('reporterUid', '==', reporterUid).count().get()
    .then((snapshot) => snapshot.data().count), 6);
});

test('concurrent report submissions cannot exceed the member limit', async () => {
  const reporterUid = uid('concurrent-rate-reporter');
  const targetUid = uid('concurrent-rate-target');
  const listingId = id('concurrent-rate-listing');
  await Promise.all([seedMember(reporterUid), seedMember(targetUid)]);
  await seedRequest(targetUid, reporterUid, listingId);

  const attempts = Array.from({ length: 6 }, (_, index) => submitReport(call(reporterUid, {
    targetType: 'user',
    targetId: targetUid,
    category: 'SAFETY',
    description: `Concurrent report ${index + 1}.`,
    idempotencyKey: `report-concurrent-limit-${String(index + 1).padStart(2, '0')}`,
  }), db));
  const outcomes = await Promise.allSettled(attempts);
  assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 5);
  const rejected = outcomes.filter((result) => result.status === 'rejected');
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.code, 'resource-exhausted');
  assert.equal(await db.collection('reports').where('reporterUid', '==', reporterUid).count().get()
    .then((snapshot) => snapshot.data().count), 5);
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
