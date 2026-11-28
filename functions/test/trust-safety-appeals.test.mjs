import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { applyRestriction, restrictionRef } from '../lib/trust-safety/policy.js';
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
const call = (userId, data) => ({
  auth: userId ? { uid: userId, token: { email_verified: true } } : undefined,
  data,
});

async function seedUser(userId, role) {
  await db.doc(`users/${userId}`).set({ uid: userId, accountStatus: 'active' });
  if (role) {
    await db.doc(`staffRoles/${userId}`).set({ uid: userId, role, status: 'active' });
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
  return applyRestriction(call(actorUid, {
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
  const appealOptions = await listAppealableDecisions(call(targetUid, { cursor: null }), db);
  const originalAppealOption = appealOptions.items.find(
    (item) => item.decisionActionId === original.actionId,
  );
  assert.equal(originalAppealOption.reason, 'Reviewed evidence supports a temporary restriction.');
  assert.ok(new Date(originalAppealOption.restrictionEndsAt).getTime() > Date.now());
  assert.equal((await listAppealableDecisions(call(outsiderUid, { cursor: null }), db)).items.length, 0);
  await db.doc(`users/${targetUid}`).update({ accountStatus: 'suspended' });

  const appeal = await submitAppeal(call(targetUid, {
    decisionActionId: original.actionId,
    reason: 'The original case relied on incorrect information.',
    idempotencyKey: 'member-appeal-submission-0001',
  }), db);
  assert.equal(appeal.status, 'submitted');
  assert.deepEqual(await listMemberAppeals(call(targetUid, { cursor: null }), db), {
    items: [{
      appealId: appeal.appealId,
      status: 'submitted',
      submittedAt: (await db.doc(`appeals/${appeal.appealId}`).get())
        .data().submittedAt.toDate().toISOString(),
    }],
    nextCursor: null,
  });
  assert.equal((await getMemberAppeal(call(targetUid, { appealId: appeal.appealId }), db)).reason,
    'The original case relied on incorrect information.');
  await assert.rejects(getMemberAppeal(call(outsiderUid, { appealId: appeal.appealId }), db), {
    code: 'not-found',
  });
  await assert.rejects(submitAppeal(call(targetUid, {
    decisionActionId: original.actionId,
    reason: 'Duplicate appeal.',
    idempotencyKey: 'member-appeal-submission-0002',
  }), db), { code: 'already-exists' });

  await assert.rejects(claimAppeal(call(moderatorUid, { appealId: appeal.appealId }), db), {
    code: 'permission-denied',
  });
  await assert.rejects(claimAppeal(call(targetUid, { appealId: appeal.appealId }), db), {
    code: 'failed-precondition',
  });
  const queue = await listReviewAppeals(call(reviewerUid, { cursor: null }), db);
  const queuedAppeal = queue.items.find((item) => item.appealId === appeal.appealId);
  assert.equal(queuedAppeal.reason, 'The original case relied on incorrect information.');
  assert.equal(queuedAppeal.decision.action, 'restriction_applied');
  assert.equal(queuedAppeal.decision.scope, 'HOSTING');
  const reporterQueue = await listReviewAppeals(call(reporterUid, { cursor: null }), db);
  assert.ok(!reporterQueue.items.some((item) => item.appealId === appeal.appealId));
  assert.deepEqual(await claimAppeal(call(reviewerUid, { appealId: appeal.appealId }), db), {
    appealId: appeal.appealId,
    status: 'under_review',
  });
  const outcome = await decideAppeal(call(reviewerUid, {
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
  const memberResult = await getMemberAppeal(call(targetUid, { appealId: appeal.appealId }), db);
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
  const appeal = await submitAppeal(call(targetUid, {
    decisionActionId: original.actionId,
    reason: 'The duration was excessive for this incident.',
    idempotencyKey: 'modified-appeal-submission-0001',
  }), db);
  await claimAppeal(call(reviewerUid, { appealId: appeal.appealId }), db);
  const decision = await decideAppeal(call(reviewerUid, {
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
