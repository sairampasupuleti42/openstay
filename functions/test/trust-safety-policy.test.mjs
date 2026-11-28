import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import {
  applyRestriction,
  assertEligible,
  changeStaffRole,
  hasActiveRestriction,
  readStaffRoles,
  restrictionRef,
  revokeRestriction,
} from '../lib/trust-safety/policy.js';

if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT !== 'demo-openstay') {
  throw new Error('Trust safety policy tests require the demo-openstay Firestore emulator.');
}

const app = initializeApp({ projectId: 'demo-openstay' });
const db = getFirestore(app);
const testRunId = randomUUID();
after(async () => deleteApp(app));

const userId = (value) => `${value}-${testRunId}`;
const caseId = (value) => createHash('sha256').update(`${testRunId}:${value}`).digest('hex');
const call = (uid, data, emailVerified = true) => ({
  auth: uid ? { uid, token: { email_verified: emailVerified } } : undefined,
  data,
});

async function seedUser(uid, accountStatus = 'active') {
  await db.doc(`users/${uid}`).set({ uid, accountStatus });
}

async function seedStaff(uid, role) {
  await seedUser(uid);
  await db.doc(`staffRoles/${uid}`).set({ uid, role, status: 'active' });
}

async function seedCase(caseId, targetUid, reporterUid = 'policy-reporter') {
  await db.doc(`moderationCases/${caseId}`).set({
    caseId,
    targetUid,
    reporterUid,
    status: 'investigating',
    updatedAt: Timestamp.now(),
  });
}

test('staff role changes require current super-admin authority and cannot self-assign', async () => {
  const adminUid = userId('policy-role-admin');
  const supportUid = userId('policy-role-support');
  const revokedUid = userId('policy-revoked-staff');
  const targetUid = userId('policy-role-target');
  await Promise.all([
    seedStaff(adminUid, 'SUPER_ADMIN'),
    seedStaff(supportUid, 'SUPPORT'),
    seedUser(targetUid),
    seedUser(revokedUid),
  ]);
  const input = (role, key = `role-operation-${role}-0001`) => ({
    targetUid,
    role,
    reason: 'Approved staff assignment or role revocation.',
    idempotencyKey: key,
  });

  await assert.rejects(changeStaffRole(call(null, input('MODERATOR')), db), {
    code: 'unauthenticated',
  });
  await assert.rejects(changeStaffRole(call(supportUid, input('MODERATOR')), db), {
    code: 'permission-denied',
  });
  await assert.rejects(changeStaffRole(call(adminUid, {
    ...input('SUPER_ADMIN'),
    targetUid: adminUid,
  }), db), { code: 'failed-precondition' });

  assert.deepEqual(await changeStaffRole(call(adminUid, input('MODERATOR')), db), {
    changed: true,
    role: 'MODERATOR',
  });
  const staffPage = await readStaffRoles(call(adminUid, { cursor: null }), db);
  assert.ok(staffPage.items.some((member) => member.uid === targetUid && member.role === 'MODERATOR'));
  await assert.rejects(readStaffRoles(call(supportUid, { cursor: null }), db), {
    code: 'permission-denied',
  });
  await assert.rejects(changeStaffRole(call(revokedUid, input('SUPPORT')), db), {
    code: 'permission-denied',
  });
  await assert.doesNotReject(changeStaffRole(call(adminUid, {
    ...input('SUPPORT', 'role-operation-revoke-0001'),
    role: null,
  }), db));
  assert.equal((await db.doc(`staffRoles/${targetUid}`).get()).exists, false);
});

test('role revocation is immediate and the final super-admin cannot be removed', async () => {
  const firstAdminUid = userId('policy-last-admin-1');
  const secondAdminUid = userId('policy-last-admin-2');
  const moderatorUid = userId('policy-revoked-moderator');
  await Promise.all([
    seedStaff(firstAdminUid, 'SUPER_ADMIN'),
    seedStaff(secondAdminUid, 'SUPER_ADMIN'),
    seedStaff(moderatorUid, 'MODERATOR'),
  ]);

  const outcomes = await Promise.allSettled([
    changeStaffRole(call(firstAdminUid, {
      targetUid: secondAdminUid,
      role: null,
      reason: 'Concurrent role revocation.',
      idempotencyKey: 'concurrent-revoke-admin-b-001',
    }), db),
    changeStaffRole(call(secondAdminUid, {
      targetUid: firstAdminUid,
      role: null,
      reason: 'Concurrent role revocation.',
      idempotencyKey: 'concurrent-revoke-admin-a-001',
    }), db),
  ]);
  assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(outcomes.filter((result) => result.status === 'rejected').length, 1);
  const remainingAdmins = await db.collection('staffRoles')
    .where('status', '==', 'active')
    .where('role', '==', 'SUPER_ADMIN')
    .get();
  const fixtureAdmins = remainingAdmins.docs.filter((doc) =>
    [firstAdminUid, secondAdminUid].includes(doc.id));
  assert.equal(fixtureAdmins.length, 1);
  await changeStaffRole(call(fixtureAdmins[0].id, {
    targetUid: moderatorUid,
    role: null,
    reason: 'Revoke the moderator permission.',
    idempotencyKey: 'revoke-current-moderator-001',
  }), db);
  await assert.rejects(changeStaffRole(call(moderatorUid, {
    targetUid: userId('policy-revocation-target'),
    role: 'SUPPORT',
    reason: 'Attempt to assign an unauthorized role.',
    idempotencyKey: 'revoked-role-attempt-0001',
  }), db), { code: 'permission-denied' });
});

test('inactive or fully restricted members cannot exercise or receive staff privileges', async () => {
  const adminUid = userId('policy-ineligible-admin');
  const suspendedStaffUid = userId('policy-suspended-staff');
  const restrictedTargetUid = userId('policy-restricted-staff-target');
  const reportedTargetUid = userId('policy-ineligible-case-target');
  const caseIdForAction = caseId('ineligible-staff-case');
  await Promise.all([
    seedStaff(adminUid, 'SUPER_ADMIN'),
    seedStaff(suspendedStaffUid, 'MODERATOR'),
    seedUser(restrictedTargetUid),
    seedUser(reportedTargetUid),
    seedCase(caseIdForAction, reportedTargetUid),
  ]);
  await db.doc(`users/${suspendedStaffUid}`).update({ accountStatus: 'suspended' });
  await db.doc(`userRestrictions/${restrictedTargetUid}`).set({
    uid: restrictedTargetUid,
    activeScopes: {
      FULL_ACCOUNT: { restrictionId: caseId('target-full-account'), expiresAt: null },
    },
  });

  await assert.rejects(changeStaffRole(call(suspendedStaffUid, {
    targetUid: userId('policy-role-recipient'),
    role: 'SUPPORT',
    reason: 'Attempt to use privileges after suspension.',
    idempotencyKey: 'suspended-staff-role-operation-01',
  }), db), { code: 'failed-precondition' });
  await assert.rejects(changeStaffRole(call(adminUid, {
    targetUid: restrictedTargetUid,
    role: 'MODERATOR',
    reason: 'Attempt to assign a fully restricted account.',
    idempotencyKey: 'restricted-target-role-operation-01',
  }), db), { code: 'failed-precondition' });
  await assert.rejects(applyRestriction(call(suspendedStaffUid, {
    targetUid: reportedTargetUid,
    scope: 'HOSTING',
    level: 2,
    reason: 'Attempt to moderate after suspension.',
    caseId: caseIdForAction,
    idempotencyKey: 'suspended-staff-moderation-01',
  }), db), { code: 'failed-precondition' });
});

test('moderation decisions enforce role boundaries, configured duration, and coexist by scope', async () => {
  const adminUid = userId('policy-action-admin');
  const moderatorUid = userId('policy-action-moderator');
  const supportUid = userId('policy-action-support');
  const targetUid = userId('policy-action-target');
  const caseHosting = caseId('hosting-case');
  const caseHostingRepeat = caseId('hosting-repeat-case');
  const caseMessaging = caseId('messaging-case');
  const casePermanent = caseId('permanent-case');
  const caseReportedByModerator = caseId('moderator-reported-case');
  const caseAssignedToOther = caseId('assigned-to-other-case');
  const otherModeratorUid = userId('policy-other-moderator');
  await Promise.all([
    seedStaff(adminUid, 'SUPER_ADMIN'),
    seedStaff(moderatorUid, 'MODERATOR'),
    seedStaff(supportUid, 'SUPPORT'),
    seedStaff(otherModeratorUid, 'MODERATOR'),
    seedUser(targetUid),
    seedCase(caseHosting, targetUid),
    seedCase(caseHostingRepeat, targetUid),
    seedCase(caseMessaging, targetUid),
    seedCase(casePermanent, targetUid),
    seedCase(caseReportedByModerator, targetUid),
    seedCase(caseAssignedToOther, targetUid),
  ]);
  await db.doc(`moderationCases/${caseReportedByModerator}`).update({
    reporterUids: [moderatorUid],
  });
  await db.doc(`moderationCases/${caseAssignedToOther}`).update({
    assignedTo: otherModeratorUid,
  });

  const decision = (scope, caseId, level, key) => ({
    targetUid,
    scope,
    caseId,
    level,
    reason: 'Reviewed case evidence and documented decision.',
    idempotencyKey: key,
  });
  await assert.rejects(applyRestriction(call(supportUid, decision(
    'HOSTING', caseHosting, 2, 'support-restriction-attempt-01',
  )), db), { code: 'permission-denied' });
  await assert.rejects(applyRestriction(call(moderatorUid, decision(
    'HOSTING', caseHosting, 5, 'moderator-permanent-attempt-01',
  )), db), { code: 'permission-denied' });
  await assert.rejects(applyRestriction(call(moderatorUid, decision(
    'HOSTING', caseReportedByModerator, 2, 'reporter-restriction-attempt-01',
  )), db), { code: 'failed-precondition' });
  await assert.rejects(applyRestriction(call(moderatorUid, decision(
    'HOSTING', caseAssignedToOther, 2, 'unassigned-moderator-action-01',
  )), db), { code: 'failed-precondition' });

  const hostingResult = await applyRestriction(call(moderatorUid, decision(
    'HOSTING', caseHosting, 2, 'hosting-restriction-action-01',
  )), db);
  assert.ok(hostingResult.restrictionId);
  const hosting = (await restrictionRef(db, targetUid, hostingResult.restrictionId).get()).data();
  assert.equal(hosting.status, 'active');
  assert.equal(hosting.level, 2);
  assert.ok(hosting.expiresAt.toMillis() > Timestamp.now().toMillis());

  const repeatedHostingResult = await applyRestriction(call(moderatorUid, decision(
    'HOSTING', caseHostingRepeat, 4, 'hosting-repeat-action-01',
  )), db);
  const repeatedHosting = (
    await restrictionRef(db, targetUid, repeatedHostingResult.restrictionId).get()
  ).data();
  assert.equal(repeatedHosting.status, 'active');
  const summaryAfterRepeatedHosting = (await db.doc(`userRestrictions/${targetUid}`).get()).data();
  assert.ok(summaryAfterRepeatedHosting.activeScopes.HOSTING);
  assert.equal(summaryAfterRepeatedHosting.activeScopes.HOSTING.expiresAt.toMillis(),
    repeatedHosting.expiresAt.toMillis());

  const messagingResult = await applyRestriction(call(adminUid, decision(
    'MESSAGING', caseMessaging, 3, 'messaging-restriction-action-01',
  )), db);
  assert.ok(messagingResult.restrictionId);
  assert.equal((await restrictionRef(db, targetUid, messagingResult.restrictionId).get()).data().status, 'active');
  assert.equal((await restrictionRef(db, targetUid, hostingResult.restrictionId).get()).data().status, 'active');

  const warningCase = caseId('warning-case');
  await seedCase(warningCase, targetUid);
  const warning = await applyRestriction(call(moderatorUid, decision(
    'DISCOVERY', warningCase, 1, 'warning-decision-action-01',
  )), db);
  assert.equal(warning.restrictionId, null);
  assert.equal((await restrictionRef(db, targetUid, warning.actionId).get()).exists, false);

  const permanent = await applyRestriction(call(adminUid, decision(
    'FULL_ACCOUNT', casePermanent, 5, 'permanent-restriction-action-01',
  )), db);
  assert.ok(permanent.restrictionId);
  assert.equal((await restrictionRef(db, targetUid, permanent.restrictionId).get()).data().expiresAt, null);

  const action = await db.doc(`moderationActions/${permanent.actionId}`).get();
  const audit = await db.collection('auditLogs')
    .where('action', '==', 'restriction_applied')
    .where('restrictionId', '==', permanent.restrictionId)
    .limit(1)
    .get();
  assert.equal(action.data().actorUid, adminUid);
  assert.equal(action.data().targetUid, targetUid);
  assert.equal(audit.size, 1);
});

test('restriction retries are idempotent and a reversal only changes the selected scope', async () => {
  const adminUid = userId('policy-revoke-admin');
  const targetUid = userId('policy-revoke-target');
  const hostingCase = caseId('reversal-hosting-case');
  const secondHostingCase = caseId('reversal-second-hosting-case');
  const messagingCase = caseId('reversal-messaging-case');
  const reversalCase = caseId('reversal-case');
  await Promise.all([
    seedStaff(adminUid, 'SUPER_ADMIN'),
    seedUser(targetUid),
    seedCase(hostingCase, targetUid),
    seedCase(secondHostingCase, targetUid),
    seedCase(messagingCase, targetUid),
    seedCase(reversalCase, targetUid),
  ]);

  const apply = (scope, caseId, key) => applyRestriction(call(adminUid, {
    targetUid,
    scope,
    caseId,
    level: 2,
    reason: 'Apply the approved temporary restriction.',
    idempotencyKey: key,
  }), db);
  const hosting = await apply('HOSTING', hostingCase, 'retry-hosting-restriction-01');
  const retried = await apply('HOSTING', hostingCase, 'retry-hosting-restriction-01');
  assert.equal(retried.restrictionId, hosting.restrictionId);
  const secondHosting = await apply(
    'HOSTING',
    secondHostingCase,
    'another-hosting-restriction-01',
  );
  const messaging = await apply('MESSAGING', messagingCase, 'retry-messaging-restriction-01');

  await assert.rejects(revokeRestriction(call(adminUid, {
    targetUid,
    scope: 'HOSTING',
    restrictionId: '2'.repeat(64),
    caseId: reversalCase,
    reason: 'Attempt to revoke a different restriction.',
    idempotencyKey: 'wrong-restriction-reversal-01',
  }), db), { code: 'failed-precondition' });
  assert.deepEqual(await revokeRestriction(call(adminUid, {
    targetUid,
    scope: 'HOSTING',
    restrictionId: hosting.restrictionId,
    caseId: reversalCase,
    reason: 'The reviewed restriction should be reversed.',
    idempotencyKey: 'valid-hosting-reversal-0001',
  }), db), { revoked: true });

  assert.equal((await restrictionRef(db, targetUid, hosting.restrictionId).get()).data().status, 'revoked');
  assert.equal((await restrictionRef(db, targetUid, secondHosting.restrictionId).get()).data().status, 'active');
  assert.equal((await restrictionRef(db, targetUid, retried.restrictionId).get()).data().status, 'revoked');
  const summary = (await db.doc(`userRestrictions/${targetUid}`).get()).data();
  assert.equal(summary.activeScopes.HOSTING.expiresAt.toMillis(),
    (await restrictionRef(db, targetUid, secondHosting.restrictionId).get()).data().expiresAt.toMillis());
  assert.equal((await restrictionRef(db, targetUid, messaging.restrictionId).get()).data().status, 'active');
});

test('eligibility checks enforce active, expired, malformed and independent restrictions', async () => {
  const uid = userId('policy-eligibility-user');
  await seedUser(uid);
  const now = Timestamp.now();
  assert.equal(hasActiveRestriction({
    uid, scope: 'HOSTING', status: 'active', expiresAt: Timestamp.fromMillis(now.toMillis() - 1),
  }, uid, 'HOSTING', now), false);
  assert.equal(hasActiveRestriction({
    uid, scope: 'HOSTING', status: 'active', expiresAt: null,
  }, uid, 'HOSTING', now), true);
  assert.equal(hasActiveRestriction({
    uid, scope: 'HOSTING', status: 'active',
  }, uid, 'HOSTING', now), true);

  const hostingRestrictionId = caseId('eligibility-hosting');
  await restrictionRef(db, uid, hostingRestrictionId).set({
    uid,
    scope: 'HOSTING',
    status: 'active',
    restrictionId: hostingRestrictionId,
    expiresAt: Timestamp.fromMillis(now.toMillis() + 60_000),
  });
  await db.doc(`userRestrictions/${uid}`).set({
    uid,
    activeScopes: {
      HOSTING: {
        restrictionId: caseId('eligibility-hosting'),
        expiresAt: Timestamp.fromMillis(now.toMillis() + 60_000),
      },
    },
  });
  await assert.rejects(db.runTransaction((transaction) =>
    assertEligible(transaction, db, uid, 'HOSTING')), {
    code: 'failed-precondition',
  });
  await restrictionRef(db, uid, hostingRestrictionId).update({
    expiresAt: Timestamp.fromMillis(now.toMillis() - 1),
  });
  await db.doc(`userRestrictions/${uid}`).update({
    'activeScopes.HOSTING.expiresAt': Timestamp.fromMillis(now.toMillis() - 1),
  });
  await assert.doesNotReject(db.runTransaction((transaction) =>
    assertEligible(transaction, db, uid, 'HOSTING')));
  const messagingRestrictionId = caseId('eligibility-messaging');
  await restrictionRef(db, uid, messagingRestrictionId).set({
    uid,
    scope: 'MESSAGING',
    status: 'active',
    restrictionId: messagingRestrictionId,
    expiresAt: null,
  });
  await db.doc(`userRestrictions/${uid}`).update({
    'activeScopes.MESSAGING': {
      restrictionId: caseId('eligibility-messaging'),
      expiresAt: null,
    },
  });
  await assert.doesNotReject(db.runTransaction((transaction) =>
    assertEligible(transaction, db, uid, 'HOSTING')));
  await assert.rejects(db.runTransaction((transaction) =>
    assertEligible(transaction, db, uid, 'MESSAGING')), {
    code: 'failed-precondition',
  });
});
