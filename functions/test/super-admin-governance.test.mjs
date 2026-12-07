import assert from 'node:assert/strict';
import { ensureTestSession } from './helpers/session-fixture.mjs';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import {
  assertStaffPermission,
  changeStaffRole,
  provisionSuperAdmin,
  SUPER_ADMIN_EMAIL,
} from '../lib/trust-safety/policy.js';
import { getStaffAccess } from '../lib/trust-safety/reports.js';
import {
  deactivateAccount,
  cancelAccountDeletion,
  eraseMemberData,
  processAccountDeletion,
  readLifecycle,
  requestAccountDeletion,
} from '../lib/account/account-lifecycle.js';

if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT !== 'demo-openstay'
    || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  throw new Error('Super Admin governance tests require the demo-openstay Auth and Firestore emulators.');
}

const app = initializeApp({ projectId: 'demo-openstay' });
const db = getFirestore(app);
const runId = randomUUID();
after(async () => deleteApp(app));

const uid = (label) => `${label}-${runId}`;
const nowSeconds = () => Math.floor(Date.now() / 1000);
const call = async (userId, data = {}, token = {}) => {
  const sid = userId ? await ensureTestSession(db, userId) : undefined;
  return {
  auth: {
    uid: userId,
    token: { email_verified: true, ...(sid ? { sid } : {}), auth_time: nowSeconds(), ...token },
  },
  data,
};
};
const approval = {
  operatorPrincipal: 'bootstrap-operator@example.org',
  approverPrincipal: 'security-approver@example.org',
  changeId: `change-${runId}`,
  approvalReference: `two-person-approval-${runId}`,
  reason: 'Provision the approved designated Super Admin identity.',
};

test('provisions the verified identity once, binds its UID, and grants global staff authority', async () => {
  const identity = await getAuth(app).createUser({
    email: SUPER_ADMIN_EMAIL,
    emailVerified: true,
    disabled: false,
  });
  await db.doc(`users/${identity.uid}`).set({
    uid: identity.uid,
    accountStatus: 'active',
  });
  const verifiedAuthUser = await getAuth(app).getUser(identity.uid);

  await assert.rejects(provisionSuperAdmin(db, {
    uid: verifiedAuthUser.uid,
    email: verifiedAuthUser.email,
    emailVerified: false,
    disabled: false,
  }, approval), { code: 'failed-precondition' });
  await assert.rejects(provisionSuperAdmin(db, {
    uid: verifiedAuthUser.uid,
    email: 'forged@example.org',
    emailVerified: true,
    disabled: false,
  }, approval), { code: 'failed-precondition' });

  assert.deepEqual(await provisionSuperAdmin(db, {
    uid: verifiedAuthUser.uid,
    email: verifiedAuthUser.email,
    emailVerified: verifiedAuthUser.emailVerified,
    disabled: verifiedAuthUser.disabled,
  }, approval), { uid: identity.uid, created: true });
  assert.deepEqual(await provisionSuperAdmin(db, {
    uid: verifiedAuthUser.uid,
    email: verifiedAuthUser.email,
    emailVerified: verifiedAuthUser.emailVerified,
    disabled: verifiedAuthUser.disabled,
  }, approval), { uid: identity.uid, created: false });

  const binding = (await db.doc('platformGovernance/superAdmin').get()).data();
  assert.equal(binding.uid, identity.uid);
  assert.equal(binding.email, SUPER_ADMIN_EMAIL);
  assert.equal(binding.bindingVersion, 1);
  const operation = (await db.doc(`superAdminProvisioningOperations/${identity.uid}`).get()).data();
  assert.equal(operation.targetUid, identity.uid);
  assert.equal(operation.changeId, approval.changeId);
  const audits = await db.collection('auditLogs')
    .where('targetUid', '==', identity.uid)
    .where('action', '==', 'super_admin_provisioned')
    .get();
  assert.equal(audits.size, 1);
  assert.equal(audits.docs[0].data().operatorPrincipal, approval.operatorPrincipal);

  for (const permission of [
    'member.manage',
    'hosting.manage',
    'listings.manage',
    'requests.manage',
    'bookings.manage',
    'messaging.manage',
    'community.manage',
    'trustSafety.manage',
    'moderation.manage',
    'appeals.manage',
    'platform.manage',
  ]) {
    assert.equal(await db.runTransaction((transaction) =>
      assertStaffPermission(transaction, db, identity.uid, permission)), 'SUPER_ADMIN');
  }

  await assert.rejects(provisionSuperAdmin(db, {
    uid: uid('replacement-uid'),
    email: SUPER_ADMIN_EMAIL,
    emailVerified: true,
    disabled: false,
  }, approval), { code: 'failed-precondition' });
  assert.equal((await db.doc('platformGovernance/superAdmin').get()).data().uid, identity.uid);
});

test('signed client email and role claims cannot create Super Admin authority', async () => {
  const forgedUid = uid('forged-super-admin');
  await db.doc(`users/${forgedUid}`).set({ uid: forgedUid, accountStatus: 'active' });
  await db.doc(`staffRoles/${forgedUid}`).set({
    uid: forgedUid,
    role: 'SUPER_ADMIN',
    status: 'active',
  });

  assert.deepEqual(await getStaffAccess(await call(forgedUid, {}, {
    email: SUPER_ADMIN_EMAIL,
    role: 'SUPER_ADMIN',
  }), db), {
    role: null,
    canReviewCases: false,
    canManageCases: false,
    canReviewAppeals: false,
    canManageStaff: false,
  });
  await assert.rejects(db.runTransaction((transaction) =>
    assertStaffPermission(transaction, db, forgedUid, 'platform.manage')), {
    code: 'permission-denied',
  });
  await assert.rejects(getStaffAccess(await call(forgedUid, {}, {
    email: SUPER_ADMIN_EMAIL,
    role: 'SUPER_ADMIN',
    email_verified: false,
  }), db), { code: 'failed-precondition' });
});

test('ordinary staff cannot grant, revoke, or replace the Super Admin designation', async () => {
  const binding = (await db.doc('platformGovernance/superAdmin').get()).data();
  const superAdminUid = binding.uid;
  const supportUid = uid('governance-support');
  const targetUid = uid('governance-target');
  await Promise.all([
    db.doc(`users/${supportUid}`).set({ uid: supportUid, accountStatus: 'active' }),
    db.doc(`staffRoles/${supportUid}`).set({
      uid: supportUid,
      role: 'SUPPORT',
      status: 'active',
    }),
    db.doc(`users/${targetUid}`).set({ uid: targetUid, accountStatus: 'active' }),
  ]);

  await assert.rejects(changeStaffRole(await call(supportUid, {
    targetUid: superAdminUid,
    role: null,
    reason: 'Attempt to revoke the designated Super Admin.',
    idempotencyKey: `revoke-designated-${runId}`,
  }), db), { code: 'permission-denied' });
  await assert.rejects(changeStaffRole(await call(superAdminUid, {
    targetUid,
    role: 'SUPER_ADMIN',
    reason: 'Attempt to appoint a replacement administrator.',
    idempotencyKey: `replace-designated-${runId}`,
  }), db), { code: 'failed-precondition' });
  await assert.rejects(changeStaffRole(await call(superAdminUid, {
    targetUid: superAdminUid,
    role: null,
    reason: 'Attempt to revoke the bound account role.',
    idempotencyKey: `remove-bound-role-${runId}`,
  }), db), { code: 'failed-precondition' });

  assert.equal((await db.doc('platformGovernance/superAdmin').get()).data().uid, superAdminUid);
  assert.equal((await db.doc(`staffRoles/${superAdminUid}`).get()).data().role, 'SUPER_ADMIN');
  assert.equal((await db.doc(`staffRoles/${targetUid}`).get()).exists, false);
});

test('ordinary restrictions still block global authority and lifecycle deletion paths', async () => {
  const superAdminUid = (await db.doc('platformGovernance/superAdmin').get()).data().uid;
  const restrictedAt = Timestamp.now();
  await db.doc(`userRestrictions/${superAdminUid}`).set({
    uid: superAdminUid,
    activeScopes: {
      MESSAGING: { restrictionId: 'governance-test', expiresAt: null, createdAt: restrictedAt },
    },
  });

  await assert.rejects(db.runTransaction((transaction) =>
    assertStaffPermission(transaction, db, superAdminUid, 'platform.manage')), {
    code: 'failed-precondition',
  });
  assert.equal((await getStaffAccess(await call(superAdminUid), db)).role, null);
  await assert.rejects(deactivateAccount(await call(superAdminUid), db), {
    code: 'failed-precondition',
  });
  await assert.rejects(requestAccountDeletion(await call(superAdminUid, {
    confirmation: 'DELETE',
  }), db), { code: 'failed-precondition' });
  const lifecycle = await readLifecycle(await call(superAdminUid), db);
  assert.equal(lifecycle.canDeactivate, false);
  assert.equal(lifecycle.canRequestDeletion, false);

  await db.doc(`userRestrictions/${superAdminUid}`).delete();
  const lifecycleRef = db.doc(`accountLifecycle/${superAdminUid}`);
  await db.doc(`users/${superAdminUid}`).update({ accountStatus: 'deletion_pending' });
  const deletionRequestId = randomUUID();
  await lifecycleRef.set({
    uid: superAdminUid,
    deletionStatus: 'pending',
    deletionRequestedAt: Timestamp.now(),
    deletionScheduledAt: Timestamp.fromMillis(Date.now() - 1000),
    deletionRequestId,
  });
  await assert.rejects(cancelAccountDeletion(await call(superAdminUid, {
    requestId: deletionRequestId,
  }), db), { code: 'failed-precondition' });
  assert.equal(await processAccountDeletion(db, superAdminUid), 'skipped');
  assert.equal(await eraseMemberData(db, superAdminUid).then(
    () => 'unexpected-success',
    (error) => error.code,
  ), 'failed-precondition');
  assert.equal((await db.doc(`users/${superAdminUid}`).get()).data().accountStatus, 'deletion_pending');
  assert.equal((await getAuth(app).getUser(superAdminUid)).uid, superAdminUid);
});
