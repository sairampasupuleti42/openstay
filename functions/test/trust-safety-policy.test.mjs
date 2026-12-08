import assert from 'node:assert/strict';
import { ensureTestSession } from './helpers/session-fixture.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import {
  applyRestriction,
  assertEligible,
  assertStaffPermission,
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
const call = async (uid, data, emailVerified = true) => {
  const sid = uid ? await ensureTestSession(db, uid) : undefined;
  return {
  auth: uid ? { uid, token: { email_verified: emailVerified , ...(sid ? { sid } : {})} } : undefined,
  data,
};
};

async function seedUser(uid, accountStatus = 'active') {
  const cutoff = Timestamp.fromMillis(0);
  await Promise.all([
    db.doc(`users/${uid}`).set({ uid, accountStatus, sessionRevokedBefore: cutoff }),
    db.doc(`userSecurityState/${uid}`).set({ uid, disabled: false, revokedBefore: cutoff }),
  ]);
}

async function seedStaff(uid, role) {
  await seedUser(uid);
  await db.doc(`staffRoles/${uid}`).set({ uid, role, status: 'active' });
}

async function seedSuperAdmin(uid) {
  await seedStaff(uid, 'SUPER_ADMIN');
  await db.doc('platformGovernance/superAdmin').set({
    uid,
    email: 'sairampasupuleti.42@gmail.com',
    status: 'active',
    bindingVersion: 1,
  });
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
    seedSuperAdmin(adminUid),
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

  await assert.rejects(changeStaffRole(await call(null, input('MODERATOR')), db), {
    code: 'unauthenticated',
  });
  await assert.rejects(changeStaffRole(await call(supportUid, input('MODERATOR')), db), {
    code: 'permission-denied',
  });
  await assert.rejects(changeStaffRole(await call(adminUid, {
    ...input('SUPER_ADMIN'),
    targetUid: adminUid,
  }), db), { code: 'failed-precondition' });

  assert.deepEqual(await changeStaffRole(await call(adminUid, input('MODERATOR')), db), {
    changed: true,
    role: 'MODERATOR',
  });
  const staffPage = await readStaffRoles(await call(adminUid, { cursor: null }), db);
  assert.ok(staffPage.items.some((member) => member.uid === targetUid && member.role === 'MODERATOR'));
  await assert.rejects(readStaffRoles(await call(supportUid, { cursor: null }), db), {
    code: 'permission-denied',
  });
  await assert.rejects(changeStaffRole(await call(revokedUid, input('SUPPORT')), db), {
    code: 'permission-denied',
  });
  await assert.doesNotReject(changeStaffRole(await call(adminUid, {
    ...input('SUPPORT', 'role-operation-revoke-0001'),
    role: null,
  }), db));
  assert.equal((await db.doc(`staffRoles/${targetUid}`).get()).exists, false);
});

test('ordinary role management cannot grant or alter the Super Admin designation', async () => {
  const firstAdminUid = userId('policy-last-admin-1');
  const secondAdminUid = userId('policy-legacy-admin-2');
  const moderatorUid = userId('policy-revoked-moderator');
  await Promise.all([
    seedSuperAdmin(firstAdminUid),
    seedStaff(secondAdminUid, 'SUPER_ADMIN'),
    seedStaff(moderatorUid, 'MODERATOR'),
  ]);

  await assert.rejects(changeStaffRole(await call(firstAdminUid, {
    targetUid: secondAdminUid,
    role: null,
    reason: 'Attempt to alter the protected administrator designation.',
    idempotencyKey: 'protected-admin-role-change-0001',
  }), db), { code: 'failed-precondition' });
  await assert.rejects(changeStaffRole(await call(firstAdminUid, {
    targetUid: moderatorUid,
    role: 'SUPER_ADMIN',
    reason: 'Attempt to appoint another Super Admin.',
    idempotencyKey: 'second-admin-role-change-0001',
  }), db), { code: 'failed-precondition' });
  assert.equal((await db.doc(`staffRoles/${firstAdminUid}`).get()).data().role, 'SUPER_ADMIN');
  assert.equal((await db.doc(`staffRoles/${secondAdminUid}`).get()).data().role, 'SUPER_ADMIN');
  assert.equal((await db.doc('platformGovernance/superAdmin').get()).data().uid, firstAdminUid);

  await changeStaffRole(await call(firstAdminUid, {
    targetUid: moderatorUid,
    role: null,
    reason: 'Revoke the moderator permission.',
    idempotencyKey: 'revoke-current-moderator-001',
  }), db);
  await assert.rejects(changeStaffRole(await call(moderatorUid, {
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
    seedSuperAdmin(adminUid),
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

  await assert.rejects(changeStaffRole(await call(suspendedStaffUid, {
    targetUid: userId('policy-role-recipient'),
    role: 'SUPPORT',
    reason: 'Attempt to use privileges after suspension.',
    idempotencyKey: 'suspended-staff-role-operation-01',
  }), db), { code: 'failed-precondition' });
  await assert.rejects(changeStaffRole(await call(adminUid, {
    targetUid: restrictedTargetUid,
    role: 'MODERATOR',
    reason: 'Attempt to assign a fully restricted account.',
    idempotencyKey: 'restricted-target-role-operation-01',
  }), db), { code: 'failed-precondition' });
  await assert.rejects(applyRestriction(await call(suspendedStaffUid, {
    targetUid: reportedTargetUid,
    scope: 'HOSTING',
    level: 2,
    reason: 'Attempt to moderate after suspension.',
    caseId: caseIdForAction,
    idempotencyKey: 'suspended-staff-moderation-01',
  }), db), { code: 'failed-precondition' });
});

test('all active restriction scopes prevent staff assignment and staff authorization', async () => {
  const adminUid = userId('scoped-restrictions-admin');
  const targetUid = userId('scoped-restrictions-target');
  await Promise.all([seedSuperAdmin(adminUid), seedStaff(targetUid, 'MODERATOR')]);
  for (const scope of ['HOSTING', 'MESSAGING', 'DISCOVERY', 'FULL_ACCOUNT']) {
    await db.doc(`userRestrictions/${targetUid}`).set({
      uid: targetUid, activeScopes: { [scope]: { expiresAt: null } },
    });
    await assert.rejects(db.runTransaction((transaction) =>
      assertStaffPermission(transaction, db, targetUid, 'moderation.case.read')),
    { code: 'failed-precondition' });
    await assert.rejects(changeStaffRole(await call(adminUid, {
      targetUid, role: 'SUPPORT', reason: 'Role assignment test.',
      idempotencyKey: `role-restricted-${scope}-00001`,
    }), db), { code: 'failed-precondition' });
  }
  await db.doc(`userRestrictions/${targetUid}`).set({
    uid: targetUid,
    activeScopes: { HOSTING: { expiresAt: Timestamp.fromMillis(Date.now() - 1000) } },
  });
  assert.equal(await db.runTransaction((transaction) =>
    assertStaffPermission(transaction, db, targetUid, 'moderation.case.read')), 'MODERATOR');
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
    seedSuperAdmin(adminUid),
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
  await assert.rejects(applyRestriction(await call(supportUid, decision(
    'HOSTING', caseHosting, 2, 'support-restriction-attempt-01',
  )), db), { code: 'permission-denied' });
  await assert.rejects(applyRestriction(await call(moderatorUid, decision(
    'HOSTING', caseHosting, 5, 'moderator-permanent-attempt-01',
  )), db), { code: 'permission-denied' });
  await assert.rejects(applyRestriction(await call(moderatorUid, decision(
    'HOSTING', caseReportedByModerator, 2, 'reporter-restriction-attempt-01',
  )), db), { code: 'failed-precondition' });
  await assert.rejects(applyRestriction(await call(moderatorUid, decision(
    'HOSTING', caseAssignedToOther, 2, 'unassigned-moderator-action-01',
  )), db), { code: 'failed-precondition' });

  const hostingResult = await applyRestriction(await call(moderatorUid, decision(
    'HOSTING', caseHosting, 2, 'hosting-restriction-action-01',
  )), db);
  assert.ok(hostingResult.restrictionId);
  const hosting = (await restrictionRef(db, targetUid, hostingResult.restrictionId).get()).data();
  assert.equal(hosting.status, 'active');
  assert.equal(hosting.level, 2);
  assert.ok(hosting.expiresAt.toMillis() > Timestamp.now().toMillis());

  const repeatedHostingResult = await applyRestriction(await call(moderatorUid, decision(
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

  const messagingResult = await applyRestriction(await call(adminUid, decision(
    'MESSAGING', caseMessaging, 3, 'messaging-restriction-action-01',
  )), db);
  assert.ok(messagingResult.restrictionId);
  assert.equal((await restrictionRef(db, targetUid, messagingResult.restrictionId).get()).data().status, 'active');
  assert.equal((await restrictionRef(db, targetUid, hostingResult.restrictionId).get()).data().status, 'active');

  const warningCase = caseId('warning-case');
  await seedCase(warningCase, targetUid);
  const warning = await applyRestriction(await call(moderatorUid, decision(
    'DISCOVERY', warningCase, 1, 'warning-decision-action-01',
  )), db);
  assert.equal(warning.restrictionId, null);
  assert.equal((await restrictionRef(db, targetUid, warning.actionId).get()).exists, false);

  const permanent = await applyRestriction(await call(adminUid, decision(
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
    seedSuperAdmin(adminUid),
    seedUser(targetUid),
    seedCase(hostingCase, targetUid),
    seedCase(secondHostingCase, targetUid),
    seedCase(messagingCase, targetUid),
    seedCase(reversalCase, targetUid),
  ]);

  const apply = async (scope, caseId, key) => applyRestriction(await call(adminUid, {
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

  await assert.rejects(revokeRestriction(await call(adminUid, {
    targetUid,
    scope: 'HOSTING',
    restrictionId: '2'.repeat(64),
    caseId: reversalCase,
    reason: 'Attempt to revoke a different restriction.',
    idempotencyKey: 'wrong-restriction-reversal-01',
  }), db), { code: 'failed-precondition' });
  assert.deepEqual(await revokeRestriction(await call(adminUid, {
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
