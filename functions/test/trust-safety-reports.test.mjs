import assert from 'node:assert/strict';
import { ensureTestSession } from './helpers/session-fixture.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import {
  addCaseNote,
  getCase,
  getStaffAccess,
  listCases,
  listReporterReports,
  submitReport,
  updateCase,
} from '../lib/trust-safety/reports.js';
import { moderateContent } from '../lib/trust-safety/community-moderation.js';
import { moderateReview } from '../lib/trust-safety/review-moderation.js';
import { listMemberPosts, readCommunityPost } from '../lib/community/posts.js';
import { listFeed, readComments } from '../lib/community/engagement.js';

if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT !== 'demo-openstay') {
  throw new Error('Trust safety report tests require the demo-openstay Firestore emulator.');
}

const app = initializeApp({ projectId: 'demo-openstay' });
const db = getFirestore(app);
const runId = randomUUID();
after(async () => deleteApp(app));

const uid = (label) => `${label}-${runId}`;
const id = (value) => createHash('sha256').update(`${runId}:${value}`).digest('hex');
const call = async (userId, data) => {
  const sid = userId ? await ensureTestSession(db, userId) : undefined;
  return {
  auth: userId ? { uid: userId, token: { email_verified: true , ...(sid ? { sid } : {})} } : undefined,
  data,
};
};

async function seedMember(userId, role) {
  await db.doc(`users/${userId}`).set({ uid: userId, accountStatus: 'active' });
  if (role) {
    await db.doc(`staffRoles/${userId}`).set({
      uid: userId,
      role,
      status: 'active',
    });
    if (role === 'SUPER_ADMIN') {
      await db.doc('platformGovernance/superAdmin').set({
        uid: userId,
        email: 'sairampasupuleti.42@gmail.com',
        status: 'active',
        bindingVersion: 1,
      });
    }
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

  await assert.rejects(submitReport(await call(outsiderUid, {
    targetType: 'user',
    targetId: targetUid,
    category: 'SAFETY',
    description: 'This target has no relationship with the reporter.',
    idempotencyKey: 'report-user-no-relationship-01',
  }), db), { code: 'not-found' });
  await assert.rejects(submitReport(await call(reporterUid, {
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
  const first = await submitReport(await call(reporterUid, reportInput), db);
  const retry = await submitReport(await call(reporterUid, reportInput), db);
  assert.deepEqual(retry, first);
  await Promise.all([
    db.doc(`reports/${first.reportId}`).update({ status: 'under_review' }),
    db.doc(`reportStatuses/${first.reportId}`).update({ status: 'under_review' }),
  ]);
  assert.deepEqual(await submitReport(await call(reporterUid, reportInput), db), {
    ...first,
    status: 'under_review',
  });
  const secondReport = await submitReport(await call(reporterUid, {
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
  await submitReport(await call(reporterUid, {
    ...reportInput,
    description: 'A new report with materially different details.',
    idempotencyKey: 'report-user-distinct-followup-01',
  }), db);
  assert.equal((await db.doc(`moderationCases/${first.caseId}`).get()).data().reportCount, 2);
  const statuses = await listReporterReports(await call(reporterUid, { cursor: null }), db);
  assert.equal(statuses.items.length, 2);
  assert.ok(statuses.items.some((report) => report.status === 'under_review'));
  assert.ok(statuses.items.some((report) => report.status === 'submitted'));
  await assert.rejects(listReporterReports(await call(outsiderUid, { cursor: statuses.items[0].reportId }), db), {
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
    accepted.push(await submitReport(await call(reporterUid, submission(index)), db));
  }
  const duplicate = await submitReport(await call(reporterUid, {
    ...submission(1),
    idempotencyKey: 'report-rate-limit-duplicate-0001',
  }), db);
  assert.deepEqual(duplicate, accepted[0]);
  await assert.rejects(submitReport(await call(reporterUid, submission(6, {
    rateLimitOverrideReason: 'Member-supplied override attempt.',
  })), db), { code: 'invalid-argument' });
  await assert.rejects(submitReport(await call(reporterUid, submission(6)), db), {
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
  const afterWindow = await submitReport(await call(reporterUid, submission(6)), db);
  assert.ok(afterWindow.reportId);
  assert.equal(await db.collection('reports').where('reporterUid', '==', reporterUid).count().get()
    .then((snapshot) => snapshot.data().count), 6);
});

test('stay review reports are subject-only, private, idempotent and do not hide until staff action', async () => {
  const authorUid = uid('review-author');
  const subjectUid = uid('review-subject');
  const moderatorUid = uid('review-moderator');
  const requestId = id('review-request');
  const reviewId = id('review-record');
  const now = Timestamp.now();
  await Promise.all([
    seedMember(authorUid),
    seedMember(subjectUid, 'MODERATOR'),
    seedMember(moderatorUid, 'MODERATOR'),
    db.doc(`hostingRequests/${requestId}`).set({
      requestId,
      hostUid: subjectUid,
      travellerUid: authorUid,
      status: 'accepted',
      completionStatus: 'completed',
      hostConfirmedAt: now,
      travellerConfirmedAt: now,
      completedAt: now,
    }),
    db.doc(`stayReviews/${reviewId}`).set({
      reviewId,
      requestId,
      authorUid,
      subjectUid,
      rating: 4,
      text: 'Private review note.',
      status: 'published',
    }),
    db.doc(`publishedStayReviews/${reviewId}`).set({
      reviewId,
      subjectUid,
      rating: 4,
      text: null,
      status: 'published',
      publishedAt: now,
    }),
    db.doc(`profileReviewStats/${subjectUid}`).set({
      uid: subjectUid,
      reviewCount: 1,
      ratingTotal: 4,
    }),
  ]);
  const reportInput = {
    targetType: 'stayReview',
    targetId: reviewId,
    category: 'BEHAVIOUR',
    description: 'This review concerns me.',
    idempotencyKey: 'stay-review-report-key-0001',
  };
  await assert.rejects(submitReport(await call(authorUid, reportInput), db), { code: 'not-found' });
  const report = await submitReport(await call(subjectUid, reportInput), db);
  assert.deepEqual(await submitReport(await call(subjectUid, reportInput), db), report);
  const beforeModeration = (await db.doc(`publishedStayReviews/${reviewId}`).get()).data();
  assert.equal(beforeModeration.status, 'published');
  assert.equal(beforeModeration.rating, 4);
  assert.equal(beforeModeration.text, null);
  assert.equal((await db.doc(`profileReviewStats/${subjectUid}`).get()).data().reviewCount, 1);
  await assert.rejects(getCase(await call(subjectUid, { caseId: report.caseId }), db), {
    code: 'not-found',
  });
  assert.ok(!(await listCases(await call(subjectUid, { cursor: null }), db)).items
    .some((item) => item.caseId === report.caseId));
  await assert.rejects(updateCase(await call(subjectUid, {
    caseId: report.caseId,
    status: 'investigating',
  }), db), { code: 'not-found' });
  await assert.rejects(addCaseNote(await call(subjectUid, {
    caseId: report.caseId,
    note: 'Conflicted staff note attempt.',
  }), db), { code: 'not-found' });
  await assert.rejects(getCase(await call(authorUid, { caseId: report.caseId }), db), {
    code: 'permission-denied',
  });
  await assert.rejects(moderateReview(await call(subjectUid, {
    caseId: report.caseId,
    action: 'hide',
    reason: 'Self-conflicted moderator.',
    idempotencyKey: 'review-hide-self-key-0001',
  }), db), { code: 'permission-denied' });
  const reportlessCaseId = id('review-case-without-report');
  await db.doc(`moderationCases/${reportlessCaseId}`).set({
    caseId: reportlessCaseId,
    targetType: 'stayReview',
    targetId: reviewId,
    targetUid: authorUid,
    requestId,
    reviewAuthorUid: authorUid,
    reviewSubjectUid: subjectUid,
    reporterUids: [subjectUid],
    conflictUids: [authorUid, subjectUid],
    status: 'investigating',
    assignedTo: null,
  });
  await assert.rejects(moderateReview(await call(moderatorUid, {
    caseId: reportlessCaseId,
    action: 'hide',
    reason: 'A reportless case must not moderate content.',
    idempotencyKey: 'review-hide-no-report-0001',
  }), db), { code: 'failed-precondition' });
  assert.equal((await db.doc(`publishedStayReviews/${reviewId}`).get()).exists, true);

  const staffCase = await getCase(await call(moderatorUid, { caseId: report.caseId }), db);
  assert.equal(staffCase.stayReview.text, 'Private review note.');
  assert.equal(Object.hasOwn(staffCase, 'reporterUids'), false);
  const hideInput = {
    caseId: report.caseId,
    action: 'hide',
    reason: 'The reported review violates policy.',
    idempotencyKey: 'review-hide-idempotency-0001',
  };
  const hidden = await moderateReview(await call(moderatorUid, hideInput), db);
  assert.deepEqual(await moderateReview(await call(moderatorUid, hideInput), db), hidden);
  assert.equal((await db.doc(`stayReviews/${reviewId}`).get()).data().status, 'moderation_hidden');
  assert.equal((await db.doc(`publishedStayReviews/${reviewId}`).get()).exists, false);
  assert.equal((await db.doc(`profileReviewStats/${subjectUid}`).get()).data().reviewCount, 0);
  assert.equal((await db.doc(`userRestrictions/${authorUid}`).get()).exists, false);
  const authorNotices = await db.collection('notifications')
    .where('recipientUid', '==', authorUid).get();
  assert.ok(authorNotices.docs.some((notice) => notice.data().type === 'stay_review_hidden'));

  await moderateReview(await call(moderatorUid, {
    caseId: report.caseId,
    action: 'restore',
    reason: 'The review may be republished.',
    idempotencyKey: 'review-restore-idempotency-01',
  }), db);
  assert.equal((await db.doc(`stayReviews/${reviewId}`).get()).data().status, 'published');
  assert.equal((await db.doc(`publishedStayReviews/${reviewId}`).get()).data().text, null);
  assert.equal((await db.doc(`profileReviewStats/${subjectUid}`).get()).data().reviewCount, 1);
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
  await db.doc(`users/${authorUid}`).update({
    displayName: 'Community Author',
    username: 'community_author',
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

  const report = await submitReport(await call(reporterUid, {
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

  const moderatorUid = uid('community-content-moderator');
  const inactiveModeratorUid = uid('inactive-community-moderator');
  const restrictedModeratorUid = uid('restricted-community-moderator');
  await Promise.all([
    seedMember(moderatorUid, 'MODERATOR'),
    seedMember(inactiveModeratorUid, 'MODERATOR'),
    seedMember(restrictedModeratorUid, 'MODERATOR'),
  ]);
  await db.doc(`users/${inactiveModeratorUid}`).update({ accountStatus: 'suspended' });
  await db.doc(`userRestrictions/${restrictedModeratorUid}`).set({
    uid: restrictedModeratorUid,
    activeScopes: { MESSAGING: { expiresAt: null } },
  });
  const remove = {
    caseId: report.caseId,
    action: 'remove',
    reason: 'The content violates the community safety rules.',
    idempotencyKey: 'community-content-removal-action-0001',
  };
  await assert.rejects(moderateContent(await call(reporterUid, remove), db), {
    code: 'permission-denied',
  });
  await assert.rejects(moderateContent(await call(inactiveModeratorUid, remove), db), {
    code: 'failed-precondition',
  });
  await assert.rejects(moderateContent(await call(restrictedModeratorUid, remove), db), {
    code: 'failed-precondition',
  });
  const removed = await moderateContent(await call(moderatorUid, remove), db);
  assert.equal(removed.action, 'remove');
  const removedPost = (await db.doc(`communityPosts/${postId}`).get()).data();
  assert.equal(removedPost.status, 'moderation_removed');
  assert.equal(removedPost.body, 'A published community post.');
  assert.equal(removedPost.audience, 'private');
  const evidence = (await db.doc(`communityModerationEvidence/${removed.actionId}`).get()).data();
  assert.equal(evidence.body, 'A published community post.');
  assert.equal(evidence.removedAt.toMillis(), (await db.doc(
    `moderationActions/${removed.actionId}`,
  ).get()).data().notifiedAt.toMillis());
  assert.equal(evidence.retentionAt.toMillis() - evidence.removedAt.toMillis(),
    180 * 24 * 60 * 60 * 1000);
  const removalNotices = await db.collection('notifications')
    .where('recipientUid', '==', authorUid).get();
  const removalNotice = removalNotices.docs.find((doc) =>
    doc.data().type === 'community_content_moderated');
  assert.ok(removalNotice);
  assert.equal(removalNotice.data().communityPostId, undefined);
  assert.equal(removalNotice.data().reporterUid, undefined);
  const actionRecord = (await db.doc(`moderationActions/${removed.actionId}`).get()).data();
  assert.equal(actionRecord.actorUid, moderatorUid);
  assert.equal(actionRecord.targetUid, authorUid);
  assert.equal(actionRecord.reason, remove.reason);
  assert.ok(actionRecord.createdAt instanceof Timestamp);
  const moderationAudits = await db.collection('auditLogs')
    .where('caseId', '==', report.caseId)
    .where('action', '==', 'community_content_removed')
    .get();
  assert.equal(moderationAudits.size, 1);
  assert.equal(moderationAudits.docs[0].data().actorUid, moderatorUid);
  assert.equal(moderationAudits.docs[0].data().reason, remove.reason);

  await assert.rejects(readCommunityPost(await call(reporterUid, { postId }), db), {
    code: 'not-found',
  });
  const publicFeed = await listFeed(await call(reporterUid, { feed: 'discover', cursor: null }), db);
  assert.ok(!publicFeed.items.some((item) => item.postId === postId));
  await assert.rejects(readComments(await call(reporterUid, { postId, cursor: null }), db), {
    code: 'not-found',
  });
  const authorPosts = await listMemberPosts(await call(authorUid, { cursor: null }), db);
  assert.equal(authorPosts.items.find((item) => item.postId === postId).body,
    'A published community post.');

  const restored = await moderateContent(await call(moderatorUid, {
    ...remove,
    action: 'restore',
    reason: 'Independent case review found restoration appropriate.',
    idempotencyKey: 'community-content-restoration-action-001',
  }), db);
  assert.equal(restored.action, 'restore');
  const restoredPost = (await db.doc(`communityPosts/${postId}`).get()).data();
  assert.equal(restoredPost.status, 'published');
  assert.equal(restoredPost.body, 'A published community post.');
  const restorationNotices = await db.collection('notifications')
    .where('recipientUid', '==', authorUid).get();
  assert.equal(restorationNotices.docs.filter((doc) =>
    doc.data().type === 'community_content_moderated').length, 2);

  await assert.rejects(submitReport(await call(authorUid, {
    targetType: 'communityPost',
    targetId: postId,
    category: 'SAFETY',
    description: 'Authors cannot report their own post.',
    idempotencyKey: 'community-post-self-report-0001',
  }), db), { code: 'not-found' });

  await db.doc(`communityPosts/${postId}`).update({ status: 'deleted', audience: 'private' });
  await assert.rejects(submitReport(await call(reporterUid, {
    targetType: 'communityPost',
    targetId: postId,
    category: 'SAFETY',
    description: 'Deleted post target is unavailable.',
    idempotencyKey: 'community-post-deleted-report-01',
  }), db), { code: 'not-found' });
});

test('community case details show current content and history only to eligible independent staff', async () => {
  const reporterUid = uid('community-case-reporter');
  const authorUid = uid('community-case-author');
  const moderatorUid = uid('community-case-moderator');
  const supportUid = uid('community-case-support');
  const postId = id('community-case-post');
  const commentId = id('community-case-comment');
  const now = Timestamp.now();
  await Promise.all([
    seedMember(reporterUid, 'MODERATOR'),
    seedMember(authorUid),
    seedMember(moderatorUid, 'MODERATOR'),
    seedMember(supportUid, 'SUPPORT'),
    db.doc(`communityPosts/${postId}`).set({
      authorUid, body: 'Current post text', status: 'published',
    }),
    db.doc(`communityPosts/${postId}/comments/${commentId}`).set({
      authorUid, body: 'Current comment text', status: 'active',
    }),
  ]);
  for (const [type, targetId, expected] of [
    ['communityPost', postId, 'Current post text'],
    ['communityComment', `${postId}/${commentId}`, 'Current comment text'],
  ]) {
    const caseId = id(`details:${type}`);
    await db.doc(`moderationCases/${caseId}`).set({
      targetType: type, targetId, targetUid: authorUid, reporterUids: [reporterUid],
      reportCount: 1, status: 'new', assignedTo: null, updatedAt: now,
    });
    await db.doc(`reports/${id(`details-report:${type}`)}`).set({
      caseId, reporterUid, category: 'SAFETY', description: 'Report details',
      status: 'submitted', createdAt: now,
    });
    await db.doc(`moderationActions/${id(`details-action:${type}`)}`).set({
      caseId, actorUid: moderatorUid, action: 'warning_issued', reason: 'Prior action',
      scope: 'HOSTING', level: 1, createdAt: now,
    });
    const details = await getCase(await call(moderatorUid, { caseId }), db);
    assert.equal(details.communityContent.body, expected);
    assert.equal(details.actions[0].reason, 'Prior action');
    assert.equal(JSON.stringify(details).includes(reporterUid), false);
    await assert.rejects(getCase(await call(reporterUid, { caseId }), db), { code: 'not-found' });
    await assert.rejects(getCase(await call(authorUid, { caseId }), db), { code: 'permission-denied' });
    const summary = await getCase(await call(supportUid, { caseId }), db);
    assert.equal(summary.communityContent, undefined);
    assert.equal(summary.actions, undefined);
    if (type === 'communityComment') {
      await db.doc(`communityPosts/${postId}/comments/${commentId}`).delete();
      assert.equal((await getCase(await call(moderatorUid, { caseId }), db)).communityContent, null);
    }
  }
});

test('comment moderation removes public visibility and keeps parent comment counts consistent', async () => {
  const authorUid = uid('moderated-comment-author');
  const reporterUid = uid('moderated-comment-reporter');
  const moderatorUid = uid('moderated-comment-moderator');
  const postId = id('moderated-comment-post');
  const commentId = id('moderated-comment');
  const caseId = id('moderated-comment-case');
  const now = Timestamp.now();
  await Promise.all([
    seedMember(authorUid),
    seedMember(reporterUid),
    seedMember(moderatorUid, 'MODERATOR'),
  ]);
  await getAuth(app).createUser({
    uid: authorUid,
    email: `${authorUid}@example.com`,
    emailVerified: true,
  });
  await db.doc(`users/${authorUid}`).update({
    displayName: 'Comment Author',
    username: 'comment_author',
  });
  await Promise.all([
    db.doc(`communityPosts/${postId}`).set({
      authorUid,
      body: 'A community post with one comment.',
      audience: 'community',
      status: 'published',
      createdAt: now,
      updatedAt: now,
      publishedAt: now,
      firstPublishedAt: now,
      audienceConsentAt: now,
      audienceConsentVersion: 'community-audience-v1',
      commentCount: 1,
      reactionCount: 0,
    }),
    db.doc(`communityPosts/${postId}/comments/${commentId}`).set({
      postId,
      authorUid,
      body: 'A comment subject to moderation.',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    }),
    db.doc(`moderationCases/${caseId}`).set({
      caseId,
      targetType: 'communityComment',
      targetId: `${postId}/${commentId}`,
      targetUid: authorUid,
      reporterUids: [reporterUid],
      reportCount: 1,
      status: 'investigating',
      assignedTo: null,
      updatedAt: now,
    }),
  ]);

  assert.equal((await readComments(await call(reporterUid, { postId, cursor: null }), db)).items.length, 1);
  const removed = await moderateContent(await call(moderatorUid, {
    caseId,
    action: 'remove',
    reason: 'The comment breaches the community rules.',
    idempotencyKey: 'comment-moderation-remove-action-001',
  }), db);
  assert.equal((await db.doc(`communityPosts/${postId}`).get()).data().commentCount, 0);
  assert.deepEqual((await readComments(await call(reporterUid, { postId, cursor: null }), db)).items, []);

  await moderateContent(await call(moderatorUid, {
    caseId,
    action: 'restore',
    reason: 'The comment is appropriate after review.',
    idempotencyKey: 'comment-moderation-restore-action-001',
  }), db);
  assert.equal((await db.doc(`communityPosts/${postId}`).get()).data().commentCount, 1);
  const restored = await readComments(await call(reporterUid, { postId, cursor: null }), db);
  assert.equal(restored.items[0].commentId, commentId);
  assert.equal(restored.items[0].body, 'A comment subject to moderation.');
  assert.ok((await db.doc(`communityModerationEvidence/${removed.actionId}`).get()).exists);
});

test('staff access presentation excludes members with an active scoped restriction', async () => {
  const moderatorUid = uid('restricted-staff-access');
  await seedMember(moderatorUid, 'MODERATOR');
  await db.doc(`userRestrictions/${moderatorUid}`).set({
    uid: moderatorUid, activeScopes: { MESSAGING: { expiresAt: null } },
  });
  const access = await getStaffAccess(await call(moderatorUid, {}), db);
  assert.equal(access.role, null);
  assert.equal(access.canManageCases, false);
  assert.equal(access.canReviewCases, false);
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

  await assert.rejects(submitReport(await call(reporterUid, {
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

test('the five-report rolling limit also applies to the bound SUPER_ADMIN', async () => {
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
    await submitReport(await call(reporterUid, submission(index)), db);
  }
  await assert.rejects(submitReport(await call(reporterUid, submission(6, {
    rateLimitOverrideReason: 'Super Admin exception attempt.',
  })), db), { code: 'invalid-argument' });
  await assert.rejects(submitReport(await call(reporterUid, submission(6)), db), {
    code: 'resource-exhausted',
  });
  const audits = await db.collection('auditLogs')
    .where('actorUid', '==', reporterUid)
    .where('action', '==', 'report_rate_limit_overridden')
    .get();
  assert.equal(audits.size, 0);
  assert.equal(await db.collection('reports').where('reporterUid', '==', reporterUid).count().get()
    .then((snapshot) => snapshot.data().count), 5);
});

test('concurrent report submissions cannot exceed the member limit', async () => {
  const reporterUid = uid('concurrent-rate-reporter');
  const targetUid = uid('concurrent-rate-target');
  const listingId = id('concurrent-rate-listing');
  await Promise.all([seedMember(reporterUid), seedMember(targetUid)]);
  await seedRequest(targetUid, reporterUid, listingId);

  const attempts = Array.from({ length: 6 }, async (_, index) => submitReport(await call(reporterUid, {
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
  const report = await submitReport(await call(reporterUid, {
    targetType: 'user',
    targetId: targetUid,
    category: 'SAFETY',
    description: 'Case access privacy test.',
    idempotencyKey: 'case-access-report-submission-01',
  }), db);

  await assert.rejects(listCases(await call(reporterUid, { cursor: null }), db), {
    code: 'permission-denied',
  });
  assert.equal((await getCase(await call(moderatorUid, { caseId: report.caseId }), db))
    .reports[0].reporterUid, undefined);
  await updateCase(await call(moderatorUid, {
    caseId: report.caseId,
    status: 'investigating',
    assignTo: moderatorUid,
  }), db);
  await updateCase(await call(moderatorUid, {
    caseId: report.caseId,
    status: 'closed',
    resolution: 'substantiated',
    assignTo: moderatorUid,
  }), db);
  const caseReports = await db.collection('reports')
    .where('caseId', '==', report.caseId).limit(1).get();
  assert.ok(caseReports.docs[0].data().retentionAt.toMillis() > Timestamp.now().toMillis());
  assert.equal((await listReporterReports(await call(reporterUid, { cursor: null }), db))
    .items[0].status, 'closed');
  await assert.rejects(updateCase(await call(supportUid, {
    caseId: report.caseId,
    status: 'investigating',
    assignTo: supportUid,
  }), db), { code: 'permission-denied' });
  const staffReportedTargetUid = uid('staff-reported-target');
  await seedMember(staffReportedTargetUid);
  await seedRequest(staffReportedTargetUid, moderatorUid, id('staff-report-listing'));
  const staffReportedCase = await submitReport(await call(moderatorUid, {
    targetType: 'user',
    targetId: staffReportedTargetUid,
    category: 'OTHER',
    description: 'Staff reporter must not investigate this case.',
    idempotencyKey: 'staff-reporter-case-submission-01',
  }), db);
  await assert.rejects(getCase(await call(moderatorUid, { caseId: staffReportedCase.caseId }), db), {
    code: 'not-found',
  });

  const supportQueue = await listCases(await call(supportUid, { cursor: null }), db);
  assert.ok(supportQueue.items.some((item) => item.caseId === report.caseId));
  const supportCase = await getCase(await call(supportUid, { caseId: report.caseId }), db);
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
  const assigned = await updateCase(await call(moderatorUid, {
    caseId: targetlessCaseId,
    status: 'investigating',
    assignTo: moderatorUid,
  }), db);
  assert.equal(assigned.assignedTo, moderatorUid);
  await assert.rejects(updateCase(await call(unrelatedModeratorUid, {
    caseId: targetlessCaseId,
    status: 'closed',
    resolution: 'unsubstantiated',
    assignTo: unrelatedModeratorUid,
  }), db), { code: 'permission-denied' });
  await addCaseNote(await call(moderatorUid, {
    caseId: targetlessCaseId,
    note: 'Confidential investigation note.',
  }), db);
  const closed = await updateCase(await call(moderatorUid, {
    caseId: targetlessCaseId,
    status: 'closed',
    resolution: 'unsubstantiated',
    assignTo: moderatorUid,
  }), db);
  assert.equal(closed.status, 'closed');
  await assert.rejects(addCaseNote(await call(unrelatedModeratorUid, {
    caseId: targetlessCaseId,
    note: 'Cannot access another moderator’s assignment.',
  }), db), { code: 'permission-denied' });
});
