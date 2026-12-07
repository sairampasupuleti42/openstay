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
  await db.doc('platformGovernance/superAdmin').set({
    uid: adminUid,
    email: 'sairampasupuleti.42@gmail.com',
    status: 'active',
    bindingVersion: 1,
  });

  test('review retention purges only closed unheld cases after 180 days and preserves pending appeals', async () => {
    const now = Timestamp.now();
    const expiredAt = Timestamp.fromMillis(now.toMillis() - 1000);
    const closedCaseId = id('review-retention-closed-case');
    const openCaseId = id('review-retention-open-case');
    const appealCaseId = id('review-retention-pending-appeal-case');
    const heldCaseId = id('review-retention-held-case');
    const seedReviewCase = async (caseId, status, legalHold = false) => {
      const authorUid = uid(`author-${caseId}`);
      const subjectUid = uid(`subject-${caseId}`);
      const reviewId = id(`review-${caseId}`);
      const decisionId = id(`decision-${caseId}`);
      await db.doc(`moderationCases/${caseId}`).set({
        caseId,
        targetType: 'stayReview',
        targetId: reviewId,
        targetUid: authorUid,
        requestId: id(`request-${caseId}`),
        reviewAuthorUid: authorUid,
        reviewSubjectUid: subjectUid,
        reporterUids: [subjectUid],
        conflictUids: [authorUid, subjectUid],
        reportCount: 1,
        status,
        assignedTo: uid('review-moderator'),
        legalHold,
        closedAt: status === 'closed' ? expiredAt : null,
        retentionAt: expiredAt,
      });
      await db.doc(`stayReviews/${reviewId}`).set({
        reviewId,
        requestId: id(`request-${caseId}`),
        authorUid,
        subjectUid,
        rating: 2,
        text: 'Private review note.',
        status: 'moderation_hidden',
        moderationCaseId: caseId,
        moderationDecisionId: decisionId,
        retentionAt: expiredAt,
      });
      return { authorUid, subjectUid, reviewId, decisionId };
    };
    const closed = await seedReviewCase(closedCaseId, 'closed');
    const open = await seedReviewCase(openCaseId, 'resolved');
    const pending = await seedReviewCase(appealCaseId, 'closed');
    const held = await seedReviewCase(heldCaseId, 'closed', true);
    await Promise.all([
      db.doc(`moderationActions/${closed.decisionId}`).set({
        actionId: closed.decisionId,
        caseId: closedCaseId,
        targetUid: closed.authorUid,
        targetType: 'stayReview',
        targetId: closed.reviewId,
        action: 'stay_review_hidden',
        retentionAt: expiredAt,
      }),
      db.doc(`moderationActions/${pending.decisionId}`).set({
        actionId: pending.decisionId,
        caseId: appealCaseId,
        targetUid: pending.authorUid,
        targetType: 'stayReview',
        targetId: pending.reviewId,
        action: 'stay_review_hidden',
        retentionAt: expiredAt,
      }),
    ]);
    const pendingAppealId = id('review-retention-pending-appeal');
    await db.doc(`appeals/${pendingAppealId}`).set({
      appealId: pendingAppealId,
      caseId: appealCaseId,
      targetUid: pending.authorUid,
      decisionActionId: pending.decisionId,
      status: 'under_review',
      retentionAt: expiredAt,
      legalHold: false,
    });

    await purgeExpiredRecords(db, now);

    assert.equal((await db.doc(`stayReviews/${closed.reviewId}`).get()).exists, false);
    assert.equal((await db.doc(`moderationCases/${closedCaseId}`).get()).exists, false);
    const expectedAuditId = createHash('sha256')
      .update(`stay-review-retention-purge\0${closed.reviewId}`).digest('hex');
    const deletionAudit = await db.doc(`auditLogs/${expectedAuditId}`).get();
    assert.equal(deletionAudit.data().action, 'stay_review_permanently_deleted');
    assert.equal((await db.doc(`stayReviews/${open.reviewId}`).get()).exists, true);
    assert.equal((await db.doc(`stayReviews/${pending.reviewId}`).get()).exists, true);
    assert.equal((await db.doc(`moderationCases/${appealCaseId}`).get()).exists, true);
    assert.equal((await db.doc(`stayReviews/${held.reviewId}`).get()).exists, true);
  });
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
      outcome: 'upheld',
      decidedAt: now,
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
  await assert.rejects(updateCaseLegalHold(call(reporterUid, {
    caseId,
    held: false,
    reason: 'Attempt to release the hold.',
    idempotencyKey: 'retention-legal-hold-release-denied-01',
  }), db), { code: 'permission-denied' });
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
  const holdEvents = await db.collection(`moderationCases/${caseId}/legalHoldEvents`).get();
  const releaseEvent = holdEvents.docs.find((event) => event.data().held === false);
  assert.ok(releaseEvent);
  assert.equal(releaseEvent.data().actorUid, adminUid);
  assert.equal(releaseEvent.data().reason, 'The legal hold is authorized for release.');
  const holdAudits = await db.collection('auditLogs').where('caseId', '==', caseId).get();
  assert.ok(holdAudits.docs.some((audit) =>
    audit.data().action === 'legal_hold_released'
    && audit.data().actorUid === adminUid
    && audit.data().reason === 'The legal hold is authorized for release.'));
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

test('removed content retention waits for active appeals and holds, then erases only content evidence', async () => {
  const caseId = id('retained-content-case');
  const actionId = id('retained-content-action');
  const targetUid = uid('retained-content-author');
  const postId = id('retained-content-post');
  const now = Timestamp.now();
  const expiredAt = Timestamp.fromMillis(now.toMillis() - 1);
  const removedAt = Timestamp.fromMillis(now.toMillis() - 180 * 86_400_000);
  await Promise.all([
    db.doc(`moderationCases/${caseId}`).set({
      caseId,
      targetType: 'communityPost',
      targetId: postId,
      targetUid,
      status: 'resolved',
      legalHold: true,
      retentionAt: Timestamp.fromMillis(now.toMillis() + 365 * 86_400_000),
    }),
    db.doc(`communityPosts/${postId}`).set({
      authorUid: targetUid,
      body: 'Removed content body.',
      status: 'moderation_removed',
      audience: 'private',
      publishedAt: null,
      audienceConsentAt: null,
      audienceConsentVersion: null,
      moderationDecisionId: actionId,
      createdAt: removedAt,
      updatedAt: removedAt,
    }),
    db.doc(`communityModerationEvidence/${actionId}`).set({
      evidenceId: actionId,
      caseId,
      targetUid,
      targetType: 'communityPost',
      targetId: postId,
      body: 'Removed content body.',
      originalStatus: 'published',
      originalAudience: 'community',
      removedAt,
      retentionAt: expiredAt,
      legalHold: false,
    }),
    db.doc(`moderationActions/${actionId}`).set({
      actionId,
      caseId,
      targetUid,
      action: 'community_content_removed',
      retentionAt: expiredAt,
    }),
    db.doc(`appeals/${id('retained-content-appeal')}`).set({
      appealId: id('retained-content-appeal'),
      decisionActionId: actionId,
      caseId,
      targetUid,
      status: 'under_review',
      retentionAt: expiredAt,
    }),
    db.doc(`auditLogs/${id('retained-content-audit')}`).set({
      caseId,
      action: 'community_content_removed',
      retentionAt: Timestamp.fromMillis(now.toMillis() + 365 * 86_400_000),
    }),
  ]);
  await purgeExpiredRecords(db, now);
  assert.equal((await db.doc(`communityModerationEvidence/${actionId}`).get()).exists, true);
  assert.equal((await db.doc(`moderationActions/${actionId}`).get()).exists, true);
  assert.equal((await db.doc(`communityPosts/${postId}`).get()).data().body,
    'Removed content body.');

  await db.doc(`moderationCases/${caseId}`).update({ legalHold: false });
  await purgeExpiredRecords(db, now);
  assert.equal((await db.doc(`communityModerationEvidence/${actionId}`).get()).exists, true);
  assert.equal((await db.doc(`moderationActions/${actionId}`).get()).exists, true);

  const appeal = await db.collection('appeals')
    .where('decisionActionId', '==', actionId).limit(1).get();
  await appeal.docs[0].ref.update({
    status: 'decided',
    outcome: 'upheld',
    decidedAt: now,
  });
  await purgeExpiredRecords(db, now);
  assert.equal((await db.doc(`communityModerationEvidence/${actionId}`).get()).exists, false);
  assert.equal((await db.doc(`moderationActions/${actionId}`).get()).exists, false);
  const erasedPost = (await db.doc(`communityPosts/${postId}`).get()).data();
  assert.equal(erasedPost.body, '');
  assert.equal(erasedPost.status, 'deleted');
  const retainedAudit = await db.collection('auditLogs')
    .where('caseId', '==', caseId).get();
  assert.equal(retainedAudit.size, 2);
  assert.ok(retainedAudit.docs.some((doc) =>
    doc.data().action === 'community_content_permanently_deleted'
    && doc.data().retentionAt === null));
});
