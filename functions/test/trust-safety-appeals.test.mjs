import assert from 'node:assert/strict';
import { ensureTestSession } from './helpers/session-fixture.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { applyRestriction, restrictionRef } from '../lib/trust-safety/policy.js';
import { moderateContent } from '../lib/trust-safety/community-moderation.js';
import { moderateReview } from '../lib/trust-safety/review-moderation.js';
import { submitReport } from '../lib/trust-safety/reports.js';
import {
  claimAppeal,
  decideAppeal,
  getMemberAppeal,
  listAppealableDecisions,
  listMemberAppeals,
  listReviewAppeals,
  submitAppeal,
} from '../lib/trust-safety/appeals.js';

if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT !== 'demo-openstay') {
  throw new Error('Trust safety appeal tests require the demo-openstay Firestore emulator.');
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

async function seedUser(userId, role) {
  await db.doc(`users/${userId}`).set({ uid: userId, accountStatus: 'active' });
  if (role) {
    await db.doc(`staffRoles/${userId}`).set({ uid: userId, role, status: 'active' });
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

async function seedDecision(caseId, targetUid, reporterUid, actorUid, key) {
  await db.doc(`moderationCases/${caseId}`).set({
    caseId,
    targetUid,
    reporterUid,
    reporterUids: [reporterUid],
    status: 'investigating',
    updatedAt: Timestamp.now(),
  });
  return applyRestriction(await call(actorUid, {
    targetUid,
    scope: 'HOSTING',
    level: 2,
    reason: 'Reviewed evidence supports a temporary restriction.',
    caseId,
    idempotencyKey: key,
  }), db);
}

test('appeals remain available to suspended members and require independent reviewers', async () => {
  const targetUid = uid('appeal-target');
  const reporterUid = uid('appeal-reporter');
  const moderatorUid = uid('appeal-moderator');
  const reviewerUid = uid('appeal-reviewer');
  const outsiderUid = uid('appeal-outsider');
  await Promise.all([
    seedUser(targetUid),
    seedUser(reporterUid, 'APPEALS_REVIEWER'),
    seedUser(moderatorUid, 'MODERATOR'),
    seedUser(reviewerUid, 'APPEALS_REVIEWER'),
    seedUser(outsiderUid),
  ]);
  const originalCaseId = id('appeal-original-case');
  const secondCaseId = id('appeal-second-case');
  const original = await seedDecision(
    originalCaseId,
    targetUid,
    reporterUid,
    moderatorUid,
    'appeal-original-restriction-01',
  );
  const independentRestriction = await seedDecision(
    secondCaseId,
    targetUid,
    reporterUid,
    moderatorUid,
    'appeal-second-restriction-01',
  );
  const appealOptions = await listAppealableDecisions(await call(targetUid, { cursor: null }), db);
  const originalAppealOption = appealOptions.items.find(
    (item) => item.decisionActionId === original.actionId,
  );
  assert.equal(originalAppealOption.reason, 'Reviewed evidence supports a temporary restriction.');
  assert.ok(new Date(originalAppealOption.restrictionEndsAt).getTime() > Date.now());
  assert.equal((await listAppealableDecisions(await call(outsiderUid, { cursor: null }), db)).items.length, 0);
  await db.doc(`users/${targetUid}`).update({ accountStatus: 'suspended' });

  const appeal = await submitAppeal(await call(targetUid, {
    decisionActionId: original.actionId,
    reason: 'The original case relied on incorrect information.',
    idempotencyKey: 'member-appeal-submission-0001',
  }), db);
  assert.equal(appeal.status, 'submitted');
  assert.deepEqual(await listMemberAppeals(await call(targetUid, { cursor: null }), db), {
    items: [{
      appealId: appeal.appealId,
      status: 'submitted',
      submittedAt: (await db.doc(`appeals/${appeal.appealId}`).get())
        .data().submittedAt.toDate().toISOString(),
    }],
    nextCursor: null,
  });
  assert.equal((await getMemberAppeal(await call(targetUid, { appealId: appeal.appealId }), db)).reason,
    'The original case relied on incorrect information.');
  await assert.rejects(getMemberAppeal(await call(outsiderUid, { appealId: appeal.appealId }), db), {
    code: 'not-found',
  });
  await assert.rejects(submitAppeal(await call(targetUid, {
    decisionActionId: original.actionId,
    reason: 'Duplicate appeal.',
    idempotencyKey: 'member-appeal-submission-0002',
  }), db), { code: 'already-exists' });

  await assert.rejects(claimAppeal(await call(moderatorUid, { appealId: appeal.appealId }), db), {
    code: 'permission-denied',
  });
  await assert.rejects(claimAppeal(await call(targetUid, { appealId: appeal.appealId }), db), {
    code: 'failed-precondition',
  });
  const queue = await listReviewAppeals(await call(reviewerUid, { cursor: null }), db);
  const queuedAppeal = queue.items.find((item) => item.appealId === appeal.appealId);
  assert.equal(queuedAppeal.reason, 'The original case relied on incorrect information.');
  assert.equal(queuedAppeal.decision.action, 'restriction_applied');
  assert.equal(queuedAppeal.decision.scope, 'HOSTING');
  const reporterQueue = await listReviewAppeals(await call(reporterUid, { cursor: null }), db);
  assert.ok(!reporterQueue.items.some((item) => item.appealId === appeal.appealId));
  assert.deepEqual(await claimAppeal(await call(reviewerUid, { appealId: appeal.appealId }), db), {
    appealId: appeal.appealId,
    status: 'under_review',
  });
  const outcome = await decideAppeal(await call(reviewerUid, {
    appealId: appeal.appealId,
    outcome: 'overturned',
    reason: 'Independent review confirmed the original conclusion was unsupported.',
    idempotencyKey: 'reviewer-overturn-appeal-0001',
  }), db);
  assert.equal(outcome.outcome, 'overturned');
  assert.equal((await restrictionRef(db, targetUid, original.restrictionId).get()).data().status, 'revoked');
  assert.equal((await restrictionRef(db, targetUid, independentRestriction.restrictionId).get()).data().status, 'active');
  const summary = (await db.doc(`userRestrictions/${targetUid}`).get()).data();
  assert.equal(summary.activeScopes.HOSTING.expiresAt.toMillis(),
    (await restrictionRef(db, targetUid, independentRestriction.restrictionId).get())
      .data().expiresAt.toMillis());
  const memberResult = await getMemberAppeal(await call(targetUid, { appealId: appeal.appealId }), db);
  assert.equal(memberResult.outcome, 'overturned');
  assert.equal(memberResult.decisionReason,
    'Independent review confirmed the original conclusion was unsupported.');
});

test('modified appeals safely replace the selected restriction and preserve other scopes', async () => {
  const targetUid = uid('modified-target');
  const reporterUid = uid('modified-reporter');
  const adminUid = uid('modified-admin');
  const reviewerUid = uid('modified-reviewer');
  await Promise.all([
    seedUser(targetUid),
    seedUser(reporterUid),
    seedUser(adminUid, 'SUPER_ADMIN'),
    seedUser(reviewerUid, 'APPEALS_REVIEWER'),
  ]);
  const caseId = id('modified-original-case');
  const original = await seedDecision(
    caseId,
    targetUid,
    reporterUid,
    adminUid,
    'modified-original-restriction-0001',
  );
  const appeal = await submitAppeal(await call(targetUid, {
    decisionActionId: original.actionId,
    reason: 'The duration was excessive for this incident.',
    idempotencyKey: 'modified-appeal-submission-0001',
  }), db);
  await claimAppeal(await call(reviewerUid, { appealId: appeal.appealId }), db);
  const decision = await decideAppeal(await call(reviewerUid, {
    appealId: appeal.appealId,
    outcome: 'modified',
    level: 3,
    reason: 'Reduce the restriction to the appropriate level.',
    idempotencyKey: 'modified-appeal-decision-0001',
  }), db);
  assert.ok(decision.replacementRestrictionId);
  assert.equal((await restrictionRef(db, targetUid, original.restrictionId).get()).data().status, 'revoked');
  const replacement = (await restrictionRef(db, targetUid, decision.replacementRestrictionId).get()).data();
  assert.equal(replacement.status, 'active');
  assert.equal(replacement.level, 3);
  assert.ok(replacement.expiresAt.toMillis() > Timestamp.now().toMillis());
});

test('community content appeals preserve evidence, enforce independence, and restore on overturn', async () => {
  const targetUid = uid('content-appeal-author');
  const reporterUid = uid('content-appeal-reporter');
  const moderatorUid = uid('content-appeal-moderator');
  const reviewerUid = uid('content-appeal-reviewer');
  const caseId = id('content-appeal-case');
  const postId = id('content-appeal-post');
  const now = Timestamp.now();
  await Promise.all([
    seedUser(targetUid),
    seedUser(reporterUid),
    seedUser(moderatorUid, 'MODERATOR'),
    seedUser(reviewerUid, 'APPEALS_REVIEWER'),
    db.doc(`communityPosts/${postId}`).set({
      authorUid: targetUid,
      body: 'Original content preserved for an independent review.',
      status: 'published',
      audience: 'community',
      createdAt: now,
      updatedAt: now,
      publishedAt: now,
      firstPublishedAt: now,
      audienceConsentAt: now,
      audienceConsentVersion: 'community-audience-v1',
    }),
    db.doc(`moderationCases/${caseId}`).set({
      caseId,
      targetType: 'communityPost',
      targetId: postId,
      targetUid,
      reporterUids: [reporterUid],
      reportCount: 1,
      assignedTo: null,
      status: 'investigating',
      updatedAt: now,
      legalHold: false,
    }),
  ]);
  const removal = await moderateContent(await call(moderatorUid, {
    caseId,
    action: 'remove',
    reason: 'Reason provided to the author.',
    idempotencyKey: 'content-appeal-remove-action-001',
  }), db);
  const removalNotices = await db.collection('notifications')
    .where('recipientUid', '==', targetUid).get();
  assert.equal(removalNotices.docs.filter((doc) =>
    doc.data().type === 'community_content_moderated').length, 1);
  const originalAction = (await db.doc(`moderationActions/${removal.actionId}`).get()).data();
  const appeal = await submitAppeal(await call(targetUid, {
    decisionActionId: removal.actionId,
    reason: 'The post was taken out of context.',
    additionalEvidence: 'Additional context relevant to the original post.',
    idempotencyKey: 'content-appeal-submission-0001',
  }), db);
  const savedAppeal = (await db.doc(`appeals/${appeal.appealId}`).get()).data();
  assert.equal(savedAppeal.additionalEvidence,
    'Additional context relevant to the original post.');
  assert.equal(savedAppeal.status, 'submitted');
  const submissionNotices = await db.collection('notifications')
    .where('recipientUid', '==', targetUid).get();
  assert.equal(submissionNotices.docs.filter((doc) =>
    doc.data().type === 'community_appeal_submitted').length, 1);
  assert.equal((await db.doc(`moderationActions/${removal.actionId}`).get())
    .data().action, 'community_content_removed');
  await assert.rejects(submitAppeal(await call(targetUid, {
    decisionActionId: removal.actionId,
    reason: 'A second appeal.',
    idempotencyKey: 'content-appeal-submission-0002',
  }), db), { code: 'already-exists' });

  const queue = await listReviewAppeals(await call(reviewerUid, { cursor: null }), db);
  const queued = queue.items.find((item) => item.appealId === appeal.appealId);
  assert.equal(queued.additionalEvidence, 'Additional context relevant to the original post.');
  assert.equal(queued.contentEvidence, 'Original content preserved for an independent review.');
  assert.ok(!JSON.stringify(queued).includes(reporterUid));
  await assert.rejects(claimAppeal(await call(moderatorUid, { appealId: appeal.appealId }), db), {
    code: 'permission-denied',
  });

  test('stay review appeals require an independent reviewer and restore the anonymous projection on overturn', async () => {
    const authorUid = uid('review-appeal-author');
    const subjectUid = uid('review-appeal-subject');
    const moderatorUid = uid('review-appeal-moderator');
    const reviewerUid = uid('review-appeal-reviewer');
    const requestId = id('review-appeal-request');
    const reviewId = id('review-appeal-record');
    const now = Timestamp.now();
    await Promise.all([
      seedUser(authorUid),
      seedUser(subjectUid, 'APPEALS_REVIEWER'),
      seedUser(moderatorUid, 'MODERATOR'),
      seedUser(reviewerUid, 'APPEALS_REVIEWER'),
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
        rating: 3,
        text: 'Private review note for appeal.',
        status: 'published',
      }),
      db.doc(`publishedStayReviews/${reviewId}`).set({
        reviewId,
        subjectUid,
        rating: 3,
        text: null,
        status: 'published',
        publishedAt: now,
      }),
      db.doc(`profileReviewStats/${subjectUid}`).set({
        uid: subjectUid,
        reviewCount: 1,
        ratingTotal: 3,
      }),
    ]);
    const report = await submitReport(await call(subjectUid, {
      targetType: 'stayReview',
      targetId: reviewId,
      category: 'BEHAVIOUR',
      description: 'This review concerns me.',
      idempotencyKey: 'stay-review-appeal-report-01',
    }), db);
    const hidden = await moderateReview(await call(moderatorUid, {
      caseId: report.caseId,
      action: 'hide',
      reason: 'The reported review needs moderation.',
      idempotencyKey: 'stay-review-appeal-hide-01',
    }), db);
    const appeal = await submitAppeal(await call(authorUid, {
      decisionActionId: hidden.actionId,
      reason: 'The review should be restored after independent review.',
      idempotencyKey: 'stay-review-appeal-submit-01',
    }), db);
    await assert.rejects(claimAppeal(await call(subjectUid, { appealId: appeal.appealId }), db), {
      code: 'permission-denied',
    });
    assert.ok(!(await listReviewAppeals(await call(subjectUid, { cursor: null }), db)).items
      .some((item) => item.appealId === appeal.appealId));
    const queue = await listReviewAppeals(await call(reviewerUid, { cursor: null }), db);
    const queued = queue.items.find((item) => item.appealId === appeal.appealId);
    assert.equal(queued.targetType, 'stayReview');
    assert.equal(queued.contentEvidence, 'Private review note for appeal.');
    assert.equal(Object.hasOwn(queued, 'reporterUid'), false);
    await claimAppeal(await call(reviewerUid, { appealId: appeal.appealId }), db);
    const decisionInput = {
      appealId: appeal.appealId,
      outcome: 'overturned',
      reason: 'Independent review supports restoration.',
      idempotencyKey: 'stay-review-appeal-decision-01',
    };
    const decision = await decideAppeal(await call(reviewerUid, decisionInput), db);
    assert.equal(decision.outcome, 'overturned');
    assert.deepEqual(await decideAppeal(await call(reviewerUid, decisionInput), db), decision);
    assert.equal((await db.doc(`stayReviews/${reviewId}`).get()).data().status, 'published');
    assert.equal((await db.doc(`publishedStayReviews/${reviewId}`).get()).data().text, null);
    assert.equal((await db.doc(`profileReviewStats/${subjectUid}`).get()).data().reviewCount, 1);
    const authorAppeal = await getMemberAppeal(await call(authorUid, { appealId: appeal.appealId }), db);
    assert.equal(authorAppeal.outcome, 'overturned');
    assert.equal(authorAppeal.decisionReason, 'Independent review supports restoration.');
  });
  await assert.rejects(claimAppeal(await call(reporterUid, { appealId: appeal.appealId }), db), {
    code: 'permission-denied',
  });
  assert.equal((await db.doc(`appeals/${appeal.appealId}`).get()).data().status, 'submitted');
  await claimAppeal(await call(reviewerUid, { appealId: appeal.appealId }), db);
  const assignmentNotices = await db.collection('notifications')
    .where('recipientUid', '==', reviewerUid).get();
  assert.equal(assignmentNotices.docs.filter((doc) =>
    doc.data().type === 'community_appeal_assigned').length, 1);
  const decision = await decideAppeal(await call(reviewerUid, {
    appealId: appeal.appealId,
    outcome: 'overturned',
    reason: 'Independent review supports restoring the content.',
    idempotencyKey: 'content-appeal-overturn-decision-001',
  }), db);
  assert.equal(decision.outcome, 'overturned');
  const outcomeNotices = await db.collection('notifications')
    .where('recipientUid', '==', targetUid).get();
  assert.equal(outcomeNotices.docs.filter((doc) =>
    doc.data().type === 'community_appeal_decided').length, 1);
  const restored = (await db.doc(`communityPosts/${postId}`).get()).data();
  assert.equal(restored.status, 'published');
  assert.equal(restored.body, 'Original content preserved for an independent review.');
  assert.equal((await db.doc(`communityModerationEvidence/${removal.actionId}`).get()).exists, true);
  assert.equal((await db.doc(`moderationActions/${removal.actionId}`).get()).data().actorUid,
    originalAction.actorUid);

  const expiredCaseId = id('content-appeal-expired-case');
  const expiredPostId = id('content-appeal-expired-post');
  await Promise.all([
    db.doc(`communityPosts/${expiredPostId}`).set({
      authorUid: targetUid,
      body: 'A second removed item.',
      status: 'published',
      audience: 'community',
      createdAt: now,
      updatedAt: now,
      publishedAt: now,
      firstPublishedAt: now,
      audienceConsentAt: now,
      audienceConsentVersion: 'community-audience-v1',
    }),
    db.doc(`moderationCases/${expiredCaseId}`).set({
      caseId: expiredCaseId,
      targetType: 'communityPost',
      targetId: expiredPostId,
      targetUid,
      reporterUids: [reporterUid],
      status: 'investigating',
      updatedAt: now,
    }),
  ]);
  const expiredRemoval = await moderateContent(await call(moderatorUid, {
    caseId: expiredCaseId,
    action: 'remove',
    reason: 'This decision will be outside the appeal window.',
    idempotencyKey: 'content-appeal-expired-removal-001',
  }), db);
  await db.doc(`moderationActions/${expiredRemoval.actionId}`).update({
    notifiedAt: Timestamp.fromMillis(Date.now() - 31 * 24 * 60 * 60 * 1000),
  });
  await assert.rejects(submitAppeal(await call(targetUid, {
    decisionActionId: expiredRemoval.actionId,
    reason: 'This appeal is late.',
    idempotencyKey: 'content-appeal-expired-submit-001',
  }), db), { code: 'failed-precondition' });
});
