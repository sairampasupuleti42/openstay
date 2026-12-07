import assert from 'node:assert/strict';
import { ensureTestSession } from './helpers/session-fixture.mjs';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import {
  assertRecentSignIn,
  cancelAccountDeletion,
  deactivateAccount,
  processAccountDeletion,
  processDueAccountDeletions,
  reactivateAccount,
  readLifecycle,
  requestAccountDeletion,
} from '../lib/account/account-lifecycle.js';

if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT !== 'demo-openstay') {
  throw new Error('Account lifecycle tests require the demo-openstay Firestore emulator.');
}

const app = initializeApp({ projectId: 'demo-openstay' });
const db = getFirestore(app);
const runId = randomUUID();
after(async () => deleteApp(app));

const uid = (label) => `${label}-${runId}`;
const nowSeconds = () => Math.floor(Date.now() / 1000);
const call = async (userId, data, authTime = nowSeconds()) => {
  const sid = userId ? await ensureTestSession(db, userId) : undefined;
  return {
    auth: { uid: userId, token: { email_verified: true, auth_time: authTime, ...(sid ? { sid } : {}) } },
    data,
  };
};

async function seedMember(userId, accountStatus = 'active') {
  const now = Timestamp.now();
  await Promise.all([
    db.doc(`users/${userId}`).set({
      uid: userId,
      displayName: 'Private Name',
      username: `u_${userId.slice(0, 8).replace(/[^a-z0-9]/g, 'x')}`,
      bio: 'Private bio',
      city: 'Lisbon',
      languages: ['en'],
      interests: ['hiking'],
      roles: ['traveller', 'host'],
      accountStatus,
      verificationStatus: 'verified',
      createdAt: now,
      updatedAt: now,
    }),
    getAuth(app).createUser({ uid: userId, email: `${userId}@example.com`, emailVerified: true }),
  ]);
}

const rejects = (promise, code) => assert.rejects(promise, (error) => error.code === code);
const auditActions = async (userId) => (await db.collection('auditLogs')
  .where('targetUid', '==', userId).get()).docs.map((item) => item.data().action).sort();

test('deactivation waits for open obligations, is idempotent, and is reversible', async () => {
  const member = uid('deactivate-member');
  const other = uid('deactivate-other');
  await seedMember(member);
  const requestRef = db.doc(`hostingRequests/${uid('request')}`);
  await requestRef.set({ hostUid: other, travellerUid: member, status: 'pending' });

  let lifecycle = await readLifecycle(await call(member, null), db);
  assert.equal(lifecycle.canDeactivate, false);
  assert.deepEqual(lifecycle.blockers, [{ code: 'pending_requests', count: 1 }]);
  await rejects(deactivateAccount(await call(member, {}), db), 'failed-precondition');
  assert.equal((await db.doc(`users/${member}`).get()).data().accountStatus, 'active');

  await requestRef.update({ status: 'accepted', completionStatus: 'not_started' });
  lifecycle = await readLifecycle(await call(member, {}), db);
  assert.deepEqual(lifecycle.blockers, [{ code: 'open_stays', count: 1 }]);

  await requestRef.update({ completionStatus: 'completed' });
  assert.deepEqual(await deactivateAccount(await call(member, {}), db), { status: 'deactivated' });
  assert.deepEqual(await deactivateAccount(await call(member, {}), db), { status: 'deactivated' });
  assert.deepEqual(await auditActions(member), ['account_deactivated']);
  assert.equal((await requestRef.get()).data().status, 'accepted');
  await rejects(requestAccountDeletion(await call(member, { confirmation: 'nope' }), db), 'invalid-argument');

  assert.deepEqual(await reactivateAccount(await call(member, {}), db), { status: 'active' });
  assert.deepEqual(await reactivateAccount(await call(member, {}), db), { status: 'active' });
  assert.deepEqual(await auditActions(member), ['account_deactivated', 'account_reactivated']);
  await rejects(deactivateAccount(await call(member, { extra: true }), db), 'invalid-argument');
});

test('deletion needs recent sign-in and defers to restrictions and appeals', async () => {
  const member = uid('delete-gate');
  await seedMember(member);
  const stale = nowSeconds() - 3600;
  await rejects(
    requestAccountDeletion(await call(member, { confirmation: 'DELETE' }, stale), db),
    'failed-precondition',
  );
  assert.throws(() => assertRecentSignIn(undefined), (error) => error.code === 'failed-precondition');
  assert.doesNotThrow(() => assertRecentSignIn(nowSeconds()));

  await db.doc(`userRestrictions/${member}`).set({
    uid: member,
    activeScopes: { MESSAGING: { expiresAt: null } },
  });
  let lifecycle = await readLifecycle(await call(member, {}), db);
  assert.equal(lifecycle.canRequestDeletion, false);
  assert.equal(lifecycle.canDeactivate, true);
  assert.deepEqual(lifecycle.blockers, [{ code: 'active_restriction', count: null }]);
  await db.doc(`userRestrictions/${member}`).delete();

  const appealRef = db.doc(`appeals/${uid('appeal')}`);
  await appealRef.set({ targetUid: member, status: 'under_review' });
  await rejects(requestAccountDeletion(await call(member, { confirmation: 'DELETE' }), db), 'failed-precondition');
  lifecycle = await readLifecycle(await call(member, {}), db);
  assert.deepEqual(lifecycle.blockers, [{ code: 'open_appeal', count: null }]);
  await appealRef.update({ status: 'decided' });
  assert.equal((await readLifecycle(await call(member, {}), db)).canRequestDeletion, true);
  assert.equal((await db.doc(`users/${member}`).get()).data().accountStatus, 'active');
});

test('deletion erases personal data, keeps shared history, and resumes safely', async () => {
  const member = uid('delete-member');
  const other = uid('delete-other');
  await seedMember(member);
  const now = Timestamp.now();
  const postId = 'a'.repeat(64);
  const otherPostId = 'b'.repeat(64);
  const commentId = 'c'.repeat(64);
  const stayId = 'd'.repeat(64);
  const memberUsername = (await db.doc(`users/${member}`).get()).data().username;
  await Promise.all([
    db.doc(`userPrivate/${member}`).set({ uid: member, privatePreferences: {}, phoneNumber: '+10000000000' }),
    db.doc(`hostProfiles/${member}`).set({ uid: member, displayName: 'Host' }),
    db.doc(`usernames/${memberUsername}`).set({ uid: member }),
    db.doc(`notifications/${uid('note')}`).set({ recipientUid: member }),
    db.doc(`notificationCounts/${member}`).set({ unreadCount: 1 }),
    db.doc(`memberDiscoverySettings/${member}`).set({ uid: member, enabled: true }),
    db.doc(`communityFollows/${member}/following/${other}`).set({ followerUid: member }),
    db.doc(`userBlocks/${member}/blocked/${other}`).set({ ownerUid: member }),
    db.doc(`listings/${uid('listing')}`).set({ hostUid: member, status: 'published', title: 'Room' }),
    db.doc(`communityPosts/${postId}`).set({
      authorUid: member, body: 'My private post', status: 'published', audience: 'community',
      commentCount: 0, reactionCount: 1,
    }),
    db.doc(`communityPosts/${otherPostId}`).set({
      authorUid: other, body: 'Another post', status: 'published', audience: 'community',
      commentCount: 1, reactionCount: 1,
    }),
    db.doc(`communityPosts/${otherPostId}/comments/${commentId}`).set({
      authorUid: member, body: 'My comment', status: 'active',
    }),
    db.doc(`communityPosts/${otherPostId}/reactions/${member}`).set({ memberUid: member, createdAt: now }),
    db.doc(`hostingRequests/${stayId}`).set({
      hostUid: other, travellerUid: member, status: 'accepted', completionStatus: 'completed',
    }),
  ]);

  assert.deepEqual(
    await requestAccountDeletion(await call(member, { confirmation: 'DELETE' }), db),
    { status: 'deletion_pending' },
  );
  assert.deepEqual(
    await requestAccountDeletion(await call(member, { confirmation: 'DELETE' }, nowSeconds() - 9999), db),
    { status: 'deletion_pending' },
  );
  await rejects(deactivateAccount(await call(member, {}), db), 'failed-precondition');
  await rejects(reactivateAccount(await call(member, {}), db), 'failed-precondition');

  const lifecycleBefore = (await db.doc(`accountLifecycle/${member}`).get()).data();
  assert.equal(lifecycleBefore.deletionScheduledAt.toMillis() - lifecycleBefore.deletionRequestedAt.toMillis(), 30 * 24 * 60 * 60 * 1000);
  assert.equal(await processAccountDeletion(db, member), 'skipped');
  assert.equal((await db.doc(`userPrivate/${member}`).get()).exists, true);
  await db.doc(`accountLifecycle/${member}`).update({
    deletionScheduledAt: Timestamp.fromMillis(Date.now() - 1),
  });
  await db.doc(`accountLifecycle/${member}`).update({ leaseExpiresAt: Timestamp.fromMillis(Date.now() + 60_000) });
  assert.equal(await processAccountDeletion(db, member), 'leased');
  await db.doc(`accountLifecycle/${member}`).update({ leaseExpiresAt: null });
  assert.equal(await processAccountDeletion(db, member), 'completed');
  assert.equal(await processAccountDeletion(db, member), 'skipped');

  const user = (await db.doc(`users/${member}`).get()).data();
  assert.equal(user.accountStatus, 'deleted');
  assert.equal(user.displayName, 'Deleted member');
  for (const field of ['username', 'bio', 'city', 'photoURL']) assert.equal(field in user, false);
  assert.deepEqual(user.languages, []);
  for (const path of [
    `userPrivate/${member}`,
    `hostProfiles/${member}`,
    `usernames/${memberUsername}`,
    `notificationCounts/${member}`,
    `memberDiscoverySettings/${member}`,
    `communityFollows/${member}/following/${other}`,
    `userBlocks/${member}/blocked/${other}`,
    `communityPosts/${otherPostId}/comments/${commentId}`,
    `communityPosts/${otherPostId}/reactions/${member}`,
  ]) assert.equal((await db.doc(path).get()).exists, false, path);
  assert.equal((await db.collection('notifications').where('recipientUid', '==', member).get()).size, 0);
  const listings = await db.collection('listings').where('hostUid', '==', member).get();
  assert.deepEqual(listings.docs.map((item) => item.data().status), ['archived']);
  assert.deepEqual(
    (await db.doc(`communityPosts/${postId}`).get()).data(),
    {
      authorUid: member, body: '', status: 'deleted', audience: 'private', commentCount: 0,
      reactionCount: 1, publishedAt: null, updatedAt: (await db.doc(`communityPosts/${postId}`).get()).data().updatedAt,
      audienceConsentAt: null, audienceConsentVersion: null,
    },
  );
  const otherPost = (await db.doc(`communityPosts/${otherPostId}`).get()).data();
  assert.equal(otherPost.body, 'Another post');
  assert.equal(otherPost.commentCount, 0);
  assert.equal(otherPost.reactionCount, 0);
  assert.equal((await db.doc(`hostingRequests/${stayId}`).get()).data().status, 'accepted');
  await assert.rejects(getAuth(app).getUser(member), (error) => error.code === 'auth/user-not-found');
  assert.deepEqual(await auditActions(member), ['account_deletion_completed', 'account_deletion_requested']);
  const lifecycle = (await db.doc(`accountLifecycle/${member}`).get()).data();
  assert.equal(lifecycle.deletionStatus, 'complete');
});

test('cancellation requires recent verified ownership, restores active state and is retry-safe', async () => {
  const member = uid('cancel-member');
  const other = uid('cancel-other');
  await seedMember(member, 'deactivated');
  await seedMember(other);
  await requestAccountDeletion(await call(member, { confirmation: 'DELETE' }), db);
  const pending = await readLifecycle(await call(member, {}), db);
  assert.equal(pending.deletion.canCancel, true);
  assert.equal(Date.parse(pending.deletion.scheduledAt) - Date.parse(pending.deletion.requestedAt), 30 * 86400_000);
  const requestId = pending.deletion.requestId;
  await rejects(cancelAccountDeletion(await call(member, { requestId }, nowSeconds() - 3600), db), 'failed-precondition');
  await rejects(cancelAccountDeletion({ auth: undefined, data: { requestId } }, db), 'unauthenticated');
  await rejects(cancelAccountDeletion({ auth: { uid: member, token: { email_verified: false } }, data: { requestId } }, db), 'failed-precondition');
  await rejects(cancelAccountDeletion(await call(other, { requestId }), db), 'failed-precondition');
  await db.doc(`accountLifecycle/${member}`).update({ processingStartedAt: Timestamp.now() });
  await rejects(cancelAccountDeletion(await call(member, { requestId }), db), 'failed-precondition');
  await db.doc(`accountLifecycle/${member}`).update({ processingStartedAt: null });
  const [cancelled, worker] = await Promise.all([
    cancelAccountDeletion(await call(member, { requestId }), db),
    processAccountDeletion(db, member),
  ]);
  assert.deepEqual(cancelled, { status: 'active' });
  assert.equal(worker, 'skipped');
  assert.deepEqual(await cancelAccountDeletion(await call(member, { requestId }), db), { status: 'active' });
  const lifecycle = (await db.doc(`accountLifecycle/${member}`).get()).data();
  for (const field of ['deletionRequestedAt', 'deletionScheduledAt', 'deletionRequestId', 'leaseExpiresAt']) {
    assert.equal(field in lifecycle, false);
  }
  assert.equal((await db.doc(`users/${member}`).get()).data().accountStatus, 'active');
  assert.deepEqual(await auditActions(member), ['account_deletion_cancelled', 'account_deletion_requested']);
  await requestAccountDeletion(await call(member, { confirmation: 'DELETE' }), db);
  await rejects(cancelAccountDeletion(await call(member, { requestId }), db), 'failed-precondition');
});

test('expired and unscheduled requests cannot be cancelled; the sweeper processes only due requests', async () => {
  const due = uid('due-member');
  const future = uid('future-member');
  const legacy = uid('unscheduled-member');
  for (const member of [due, future, legacy]) {
    await seedMember(member);
    await requestAccountDeletion(await call(member, { confirmation: 'DELETE' }), db);
  }
  const dueRequest = (await readLifecycle(await call(due, {}), db)).deletion.requestId;
  const legacyRequest = (await readLifecycle(await call(legacy, {}), db)).deletion.requestId;
  await db.doc(`accountLifecycle/${due}`).update({ deletionScheduledAt: Timestamp.fromMillis(Date.now() - 1000) });
  await db.doc(`accountLifecycle/${legacy}`).update({ deletionScheduledAt: null });
  await rejects(cancelAccountDeletion(await call(due, { requestId: dueRequest }), db), 'failed-precondition');
  await rejects(cancelAccountDeletion(await call(legacy, { requestId: legacyRequest }), db), 'failed-precondition');
  assert.equal(await processAccountDeletion(db, legacy), 'skipped');
  await processDueAccountDeletions(db);
  assert.equal((await db.doc(`users/${due}`).get()).data().accountStatus, 'deleted');
  assert.equal((await db.doc(`users/${future}`).get()).data().accountStatus, 'deletion_pending');
  assert.equal((await db.doc(`users/${legacy}`).get()).data().accountStatus, 'deletion_pending');
});
