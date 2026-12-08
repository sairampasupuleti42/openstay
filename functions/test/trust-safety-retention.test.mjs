import assert from 'node:assert/strict';
import { ensureTestSession } from './helpers/session-fixture.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import {
  purgeExpiredRecords,
  updateCaseLegalHold,
} from '../lib/trust-safety/retention.js';
import { updateCase } from '../lib/trust-safety/reports.js';
import { decideAppeal } from '../lib/trust-safety/appeals.js';

if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT !== 'demo-openstay') {
  throw new Error('Trust safety retention tests require the demo-openstay Firestore emulator.');
}

const app = initializeApp({ projectId: 'demo-openstay' });
const db = getFirestore(app);
const runId = randomUUID();
after(async () => deleteApp(app));

const uid = (label) => `${label}-${runId}`;
const id = (label) => createHash('sha256').update(`${runId}:${label}`).digest('hex');
const digest = (value) => createHash('sha256').update(value).digest('hex');
const call = async (userId, data) => {
  const sid = userId ? await ensureTestSession(db, userId) : undefined;
  return {
  auth: userId ? { uid: userId, token: { email_verified: true , ...(sid ? { sid } : {})} } : undefined,
  data,
};
};

test('case legal holds are independent, audited, and pause linked retention cleanup', async (t) => {
  const adminUid = uid('retention-admin');
  const reporterUid = uid('retention-reporter');
  const targetUid = uid('retention-target');
  const caseId = id(`${runId}:retention-case`);
  const reportId = id(`${runId}:retention-report`);
  const actionId = id(`${runId}:retention-action`);
  const appealId = digest(`appeal\0${targetUid}\0${actionId}`);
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

  await t.test('review retention purges content after 180 days and preserves only pending/held metadata', async () => {
    const now = Timestamp.now();
    const closedAt = Timestamp.fromMillis(now.toMillis() - 181 * 86_400_000);
    const expiredAt = Timestamp.fromMillis(closedAt.toMillis() + 180 * 86_400_000);
    const seedReviewCase = async (label, status, legalHold = false) => {
      const authorUid = uid(`author-${label}`);
      const subjectUid = uid(`subject-${label}`);
      const reviewId = id(`review-${label}`);
      const caseId = digest(`case\0stayReview\0${reviewId}`);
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
        closedAt: status === 'closed' ? closedAt : null,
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
    const closed = await seedReviewCase('closed', 'closed');
    const open = await seedReviewCase('open', 'resolved');
    const pending = await seedReviewCase('pending', 'closed');
    const held = await seedReviewCase('held', 'closed', true);
    await Promise.all([
      db.doc(`moderationActions/${closed.decisionId}`).set({
        actionId: closed.decisionId,
        caseId: digest(`case\0stayReview\0${closed.reviewId}`),
        targetUid: closed.authorUid,
        targetType: 'stayReview',
        targetId: closed.reviewId,
        action: 'stay_review_hidden',
        retentionAt: expiredAt,
      }),
      db.doc(`moderationActions/${pending.decisionId}`).set({
        actionId: pending.decisionId,
        caseId: digest(`case\0stayReview\0${pending.reviewId}`),
        targetUid: pending.authorUid,
        targetType: 'stayReview',
        targetId: pending.reviewId,
        action: 'stay_review_hidden',
        retentionAt: expiredAt,
      }),
    ]);
    const pendingAppealId = digest(`appeal\0${pending.authorUid}\0${pending.decisionId}`);
    await db.doc(`appeals/${pendingAppealId}`).set({
      appealId: pendingAppealId,
      caseId: digest(`case\0stayReview\0${pending.reviewId}`),
      targetUid: pending.authorUid,
      decisionActionId: pending.decisionId,
      contentTargetType: 'stayReview',
      contentTargetId: pending.reviewId,
      status: 'under_review',
      retentionAt: expiredAt,
      legalHold: false,
    });

    await purgeExpiredRecords(db, now);

    assert.equal((await db.doc(`stayReviews/${closed.reviewId}`).get()).exists, false);
    assert.equal((await db.doc(`moderationCases/${digest(`case\0stayReview\0${closed.reviewId}`)}`).get()).exists, false);
    const expectedAuditId = createHash('sha256')
      .update(`stay-review-retention-purge\0${closed.reviewId}`).digest('hex');
    const deletionAudit = await db.doc(`auditLogs/${expectedAuditId}`).get();
    assert.equal(deletionAudit.data().action, 'stay_review_permanently_deleted');
    assert.equal((await db.doc(`stayReviews/${open.reviewId}`).get()).exists, true);
    assert.equal((await db.doc(`stayReviews/${pending.reviewId}`).get()).exists, false);
    assert.equal((await db.doc(`appeals/${pendingAppealId}`).get()).data().reason, null);
    assert.equal((await db.doc(`moderationCases/${digest(`case\0stayReview\0${pending.reviewId}`)}`).get()).exists, true);
    assert.equal((await db.doc(`stayReviews/${held.reviewId}`).get()).exists, false);
    assert.equal((await db.doc(`moderationCases/${digest(`case\0stayReview\0${held.reviewId}`)}`).get()).data().legalHold, true);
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
  await assert.rejects(updateCaseLegalHold(await call(reporterUid, holdInput), db), {
    code: 'permission-denied',
  });
  assert.deepEqual(await updateCaseLegalHold(await call(adminUid, holdInput), db), {
    caseId,
    held: true,
  });
  await assert.rejects(updateCaseLegalHold(await call(reporterUid, {
    caseId,
    held: false,
    reason: 'Attempt to release the hold.',
    idempotencyKey: 'retention-legal-hold-release-denied-01',
  }), db), { code: 'permission-denied' });
  await purgeExpiredRecords(db, Timestamp.fromMillis(now.toMillis() + 10 * 365 * 86_400_000));
  assert.equal((await db.doc(`reports/${reportId}`).get()).exists, true);
  assert.equal((await db.doc(`appeals/${appealId}`).get()).exists, true);
  assert.equal((await db.doc(`moderationCases/${caseId}`).get()).data().legalHold, true);

  await updateCaseLegalHold(await call(adminUid, {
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

test('review-case holds require an independent unrestricted super administrator and are retry-safe', async () => {
  const adminUid = uid('review-hold-admin');
  const moderatorUid = uid('review-hold-moderator');
  const authorUid = uid('review-hold-author');
  const subjectUid = uid('review-hold-subject');
  const reviewId = id('review-hold-review');
  const caseId = digest(`case\0stayReview\0${reviewId}`);
  const requestId = id('review-hold-request');
  const closedAt = Timestamp.now();
  await Promise.all([
    db.doc(`users/${adminUid}`).set({ uid: adminUid, accountStatus: 'active' }),
    db.doc(`users/${moderatorUid}`).set({ uid: moderatorUid, accountStatus: 'active' }),
    db.doc(`staffRoles/${adminUid}`).set({ uid: adminUid, role: 'SUPER_ADMIN', status: 'active' }),
    db.doc(`staffRoles/${moderatorUid}`).set({ uid: moderatorUid, role: 'MODERATOR', status: 'active' }),
    db.doc('platformGovernance/superAdmin').set({
      uid: adminUid, email: 'sairampasupuleti.42@gmail.com', status: 'active', bindingVersion: 1,
    }),
    db.doc(`moderationCases/${caseId}`).set({
      caseId, targetType: 'stayReview', targetId: reviewId,
      targetUid: authorUid, requestId,
      reviewAuthorUid: authorUid, reviewSubjectUid: subjectUid,
      reporterUids: [subjectUid], conflictUids: [authorUid, subjectUid],
      status: 'closed', closedAt, legalHold: false,
      retentionAt: Timestamp.fromMillis(closedAt.toMillis() + 180 * 86_400_000),
    }),
    db.doc(`stayReviews/${reviewId}`).set({
      reviewId, requestId, authorUid, subjectUid, status: 'moderation_hidden',
      moderationCaseId: caseId,
    }),
  ]);
  const input = {
    caseId, held: true, reason: 'Preserve the review case.',
    idempotencyKey: 'review-legal-hold-applied-001',
  };
  await assert.rejects(updateCaseLegalHold(await call(moderatorUid, input), db), {
    code: 'permission-denied',
  });
  await db.doc(`moderationCases/${caseId}`).update({
    conflictUids: [authorUid, subjectUid, adminUid],
  });
  await assert.rejects(updateCaseLegalHold(await call(adminUid, input), db), {
    code: 'permission-denied',
  });
  await db.doc(`moderationCases/${caseId}`).update({ conflictUids: [authorUid, subjectUid] });
  await db.doc(`userRestrictions/${adminUid}`).set({
    uid: adminUid, activeScopes: { MESSAGING: { expiresAt: null } },
  });
  await assert.rejects(updateCaseLegalHold(await call(adminUid, input), db), {
    code: 'failed-precondition',
  });
  await db.doc(`userRestrictions/${adminUid}`).delete();
  assert.deepEqual(await updateCaseLegalHold(await call(adminUid, input), db), { caseId, held: true });
  assert.deepEqual(await updateCaseLegalHold(await call(adminUid, input), db), { caseId, held: true });
  await assert.rejects(updateCaseLegalHold(await call(adminUid, {
    ...input, reason: 'Changed details.',
  }), db), { code: 'already-exists' });
  const events = await db.collection(`moderationCases/${caseId}/legalHoldEvents`).get();
  assert.equal(events.size, 1);
  assert.equal(events.docs[0].data().retentionAt.toMillis(), closedAt.toMillis() + 180 * 86_400_000);
  const audits = await db.collection('auditLogs').where('caseId', '==', caseId).get();
  assert.equal(audits.docs.filter((event) => event.data().action === 'legal_hold_applied').length, 1);
  await updateCaseLegalHold(await call(adminUid, {
    ...input, held: false, idempotencyKey: 'review-legal-hold-release-001',
  }), db);
  assert.equal((await db.doc(`moderationCases/${caseId}`).get()).data().legalHold, false);
  assert.equal((await db.collection(`moderationCases/${caseId}/legalHoldEvents`).get()).size, 2);
});

test('review-case retention purges content while preserving held compact appeal history', async () => {
  const adminUid = uid('review-lifecycle-admin');
  const moderatorUid = uid('review-lifecycle-moderator');
  const reviewerUid = uid('review-lifecycle-reviewer');
  const authorUid = uid('review-lifecycle-author');
  const subjectUid = uid('review-lifecycle-subject');
  const reviewId = id('review-lifecycle-review');
  const caseId = digest(`case\0stayReview\0${reviewId}`);
  const actionId = id('review-lifecycle-action');
  const appealId = digest(`appeal\0${authorUid}\0${actionId}`);
  const now = Timestamp.now();
  await Promise.all([
    ...[adminUid, moderatorUid, reviewerUid, authorUid].map((uidValue) =>
      db.doc(`users/${uidValue}`).set({ uid: uidValue, accountStatus: 'active' })),
    db.doc(`staffRoles/${adminUid}`).set({ uid: adminUid, role: 'SUPER_ADMIN', status: 'active' }),
    db.doc(`staffRoles/${moderatorUid}`).set({ uid: moderatorUid, role: 'MODERATOR', status: 'active' }),
    db.doc(`staffRoles/${reviewerUid}`).set({ uid: reviewerUid, role: 'APPEALS_REVIEWER', status: 'active' }),
    db.doc('platformGovernance/superAdmin').set({
      uid: adminUid, email: 'sairampasupuleti.42@gmail.com', status: 'active', bindingVersion: 1,
    }),
    db.doc(`moderationCases/${caseId}`).set({
      caseId, targetType: 'stayReview', targetId: reviewId, targetUid: authorUid,
      requestId: id('review-lifecycle-request'), reviewAuthorUid: authorUid,
      reviewSubjectUid: subjectUid, reporterUids: [subjectUid], conflictUids: [authorUid, subjectUid],
      status: 'resolved', assignedTo: moderatorUid, legalHold: false,
    }),
    db.doc(`stayReviews/${reviewId}`).set({
      reviewId, requestId: id('review-lifecycle-request'),
      authorUid, subjectUid, status: 'moderation_hidden',
      moderationCaseId: caseId, moderationDecisionId: actionId, rating: 3,
    }),
    db.doc(`moderationActions/${actionId}`).set({
      caseId, actionId, targetUid: authorUid, targetType: 'stayReview',
      targetId: reviewId, actorUid: moderatorUid,
      action: 'stay_review_hidden', createdAt: now, retentionAt: null,
    }),
    db.doc(`appeals/${appealId}`).set({
      appealId, caseId, targetUid: authorUid, decisionActionId: actionId,
      contentTargetType: 'stayReview', contentTargetId: reviewId,
      status: 'under_review', assignedTo: reviewerUid, retentionAt: null,
    }),
  ]);
  await updateCase(await call(moderatorUid, {
    caseId, status: 'closed', resolution: 'substantiated',
  }), db);
  const closed = (await db.doc(`moderationCases/${caseId}`).get()).data();
  const deadline = closed.closedAt.toMillis() + 180 * 86_400_000;
  assert.equal(closed.retentionAt.toMillis(), deadline);
  await purgeExpiredRecords(db, Timestamp.fromMillis(deadline - 1));
  assert.equal((await db.doc(`stayReviews/${reviewId}`).get()).exists, true);
  await purgeExpiredRecords(db, Timestamp.fromMillis(deadline));
  assert.equal((await db.doc(`stayReviews/${reviewId}`).get()).exists, false);
  assert.equal((await db.doc(`appeals/${appealId}`).get()).data().reason, null);
  await decideAppeal(await call(reviewerUid, {
    appealId, outcome: 'upheld', reason: 'The original decision is supported.',
    idempotencyKey: 'review-lifecycle-decision-001',
  }), db);
  assert.equal((await db.doc(`appeals/${appealId}`).get()).data().retentionAt.toMillis(), deadline);
  assert.equal((await db.doc(`moderationCases/${caseId}`).get()).data().retentionAt.toMillis(), deadline);
  const hold = {
    caseId, held: true, reason: 'Preserve the review case.',
    idempotencyKey: 'review-lifecycle-hold-001',
  };
  await updateCaseLegalHold(await call(adminUid, hold), db);
  await purgeExpiredRecords(db, Timestamp.fromMillis(deadline));
  assert.equal((await db.doc(`appeals/${appealId}`).get()).exists, false);
  await updateCaseLegalHold(await call(adminUid, {
    ...hold, held: false, idempotencyKey: 'review-lifecycle-release-001',
  }), db);
  await purgeExpiredRecords(db, Timestamp.fromMillis(deadline));
  await purgeExpiredRecords(db, Timestamp.fromMillis(deadline));
  assert.equal((await db.doc(`stayReviews/${reviewId}`).get()).exists, false);
  assert.equal((await db.doc(`moderationCases/${caseId}`).get()).exists, false);
  const audits = await db.collection('auditLogs').where('reviewCaseId', '==', caseId).get();
  assert.ok(audits.docs.some((doc) =>
    doc.data().action === 'stay_review_decision_retained' && doc.data().decisionActionId === actionId));
  assert.ok(audits.docs.some((doc) =>
    doc.data().action === 'stay_review_appeal_retained' && doc.data().outcome === 'upheld'));
  assert.ok(audits.docs.some((doc) =>
    doc.data().action === 'stay_review_case_audit_retained'
    && doc.data().event === 'legal_hold_applied'));
  const deletionAudits = await db.collection('auditLogs').where('caseId', '==', caseId).get();
  assert.ok(deletionAudits.docs.some((doc) => doc.data().action === 'stay_review_permanently_deleted'));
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
