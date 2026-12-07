import assert from 'node:assert/strict';
import { ensureTestSession } from './helpers/session-fixture.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { HOST_PARTICIPATION_TERMS_DIGEST, HOST_PARTICIPATION_TERMS_VERSION } from '../lib/hosting/host-participation.js';
import { readDataExportPage } from '../lib/account/data-export.js';
import { updateDiscoveryConsent, updateDiscoveryVisibility } from '../lib/trust-safety/discovery.js';
import { purgeExpiredRecords } from '../lib/trust-safety/retention.js';

if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT !== 'demo-openstay') {
  throw new Error('Data export tests require the demo-openstay Firestore emulator.');
}
const app = initializeApp({ projectId: 'demo-openstay' });
const db = getFirestore(app);
after(async () => deleteApp(app));
const call = async (uid, data) => {
  const sid = uid ? await ensureTestSession(db, uid) : undefined;
  return { auth: uid ? { uid, token: { email_verified: true , ...(sid ? { sid } : {})} } : undefined, data };
};

test('review export preserves a safe appeal outcome after retention cleanup', async () => {
  const author = `review-export-${randomUUID()}`;
  const subject = `review-subject-${randomUUID()}`;
  const hash = (value) => createHash('sha256').update(value).digest('hex');
  const reviewId = hash(randomUUID());
  const requestId = hash(randomUUID());
  const decisionId = hash(randomUUID());
  const caseId = hash(`case\0stayReview\0${reviewId}`);
  const appealId = hash(`appeal\0${author}\0${decisionId}`);
  const now = Timestamp.now();
  const closedAt = Timestamp.fromMillis(now.toMillis() - 180 * 86_400_000 - 1);
  const expiredAt = Timestamp.fromMillis(closedAt.toMillis() + 180 * 86_400_000);
  await Promise.all([
    db.doc(`users/${author}`).set({ uid: author, accountStatus: 'active' }),
    db.doc(`users/${subject}`).set({ uid: subject, accountStatus: 'active' }),
    db.doc(`hostingRequests/${requestId}`).set({
      requestId, hostUid: subject, travellerUid: author,
    }),
    db.doc(`stayReviews/${reviewId}`).set({
      reviewId, requestId, authorUid: author, subjectUid: subject,
      status: 'published', rating: 3, text: 'My review', moderationHistoryId: decisionId,
      moderationCaseId: caseId, retentionAt: expiredAt,
    }),
    db.doc(`publishedStayReviews/${reviewId}`).set({
      reviewId, subjectUid: subject, rating: 3, text: null, status: 'published',
    }),
    db.doc(`moderationCases/${caseId}`).set({
      caseId, targetType: 'stayReview', targetId: reviewId,
      targetUid: author, reviewAuthorUid: author, reviewSubjectUid: subject,
      requestId, reporterUids: [subject], conflictUids: [author, subject],
      status: 'closed', resolution: 'unsubstantiated', closedAt,
      legalHold: false, retentionAt: expiredAt,
    }),
    db.doc(`moderationActions/${decisionId}`).set({
      actionId: decisionId, caseId, targetType: 'stayReview', targetId: reviewId,
      targetUid: author, action: 'stay_review_hidden', createdAt: closedAt,
      retentionAt: expiredAt,
    }),
    db.doc(`appeals/${appealId}`).set({
      appealId, caseId, decisionActionId: decisionId, targetUid: author,
      contentTargetType: 'stayReview', contentTargetId: reviewId,
      status: 'decided', outcome: 'overturned', decidedAt: now, retentionAt: expiredAt,
      reason: 'private-reason', decisionReason: 'private-decision-reason',
      additionalEvidence: 'private-evidence', reporterUid: 'private-reporter',
    }),
    db.doc(`profileReviewStats/${subject}`).set({
      uid: subject, reviewCount: 1, ratingTotal: 3,
    }),
  ]);
  const exportReviews = async (uid) => {
    const items = [];
    let cursor = null;
    do {
      const page = await readDataExportPage(
        await call(uid, { category: 'reviews', cursor }), db,
      );
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return { items, nextCursor: null };
  };
  const before = await exportReviews(author);
  assert.equal(before.items[0].moderationAppeal.outcome, 'overturned');
  assert.equal(before.items[0].moderationAppeal.decisionReason, null);
  assert.deepEqual((await exportReviews(subject)).items, []);
  await purgeExpiredRecords(db, now);
  assert.equal((await db.doc(`appeals/${appealId}`).get()).exists, false);
  assert.equal((await db.doc(`stayReviews/${reviewId}`).get()).exists, false);
  const compactAppeals = await db.collection('auditLogs')
    .where('targetUid', '==', author)
    .where('action', '==', 'stay_review_appeal_retained')
    .get();
  assert.equal(compactAppeals.size, 1);
  const after = await exportReviews(author);
  assert.equal(after.items.length, 1);
  assert.deepEqual(after.items[0].moderationAppeal, before.items[0].moderationAppeal);
  assert.doesNotMatch(JSON.stringify(after), /private-reason|private-decision-reason|private-evidence|private-reporter/);
});

test('export isolates owners, pages records and excludes retained deleted text', async () => {
  const uid = `export-${randomUUID()}`;
  const other = `export-${randomUUID()}`;
  const now = Timestamp.now();
  await Promise.all([
    db.doc(`users/${uid}`).set({ uid, accountStatus: 'active', displayName: 'Owner', secret: 'never-export' }),
    db.doc(`users/${other}`).set({ uid: other, accountStatus: 'active' }),
    ...Array.from({ length: 12 }, (_, i) => db.doc(`communityPosts/${uid}-${i}`).set({
      authorUid: uid, body: i === 0 ? 'retained legal hold text' : `post ${i}`,
      status: i === 0 ? 'deleted' : 'draft', audience: 'private', createdAt: now,
      internalSecurityData: 'never-export',
    })),
    db.doc(`communityPosts/${other}-post`).set({ authorUid: other, body: 'other member private post', status: 'draft' }),
  ]);
  const account = await readDataExportPage(await call(uid, { category: 'account', cursor: null }), db);
  assert.equal(account.items[0].profile.displayName, 'Owner');
  assert.equal(JSON.stringify(account).includes('never-export'), false);
  const first = await readDataExportPage(await call(uid, { category: 'posts', cursor: null }), db);
  const second = await readDataExportPage(await call(uid, { category: 'posts', cursor: first.nextCursor }), db);
  assert.equal(first.items.length, 10);
  assert.equal(second.items.length, 2);
  assert.equal(second.nextCursor, null);
  const result = JSON.stringify([...first.items, ...second.items]);
  assert.equal(result.includes('other member private post'), false);
  assert.equal(result.includes('retained legal hold text'), false);
  assert.equal(result.includes('never-export'), false);
  await assert.rejects(readDataExportPage(await call(uid, { category: 'posts', cursor: 'users/other' }), db),
    (error) => error.code === 'invalid-argument');
  await assert.rejects(readDataExportPage(await call(uid, { category: 'posts', uid: other }), db),
    (error) => error.code === 'invalid-argument');
});

test('export and discovery writes reject non-active accounts and malformed requests', async () => {
  const uid = `inactive-${randomUUID()}`;
  await db.doc(`users/${uid}`).set({ uid, accountStatus: 'deactivated' });
  await assert.rejects(readDataExportPage(await call(null, { category: 'posts' }), db),
    (error) => error.code === 'unauthenticated');
  await assert.rejects(readDataExportPage(await call(uid, { category: 'posts' }), db),
    (error) => error.code === 'failed-precondition');
  await assert.rejects(updateDiscoveryConsent(await call(uid, { enabled: false, idempotencyKey: 'privacy-test-key-123456' }), db),
    (error) => error.code === 'failed-precondition');
  await assert.rejects(updateDiscoveryVisibility(await call(uid, { field: 'city', visible: false }), db),
    (error) => error.code === 'failed-precondition');
  await db.doc(`users/${uid}`).update({ accountStatus: 'deletion_pending' });
  await assert.rejects(readDataExportPage(await call(uid, { category: 'account' }), db),
    (error) => error.code === 'failed-precondition');
});

test('export omits comments and reactions on unavailable parent posts', async () => {
  const uid = `parent-${randomUUID()}`;
  const postId = 'a'.repeat(64);
  await Promise.all([
    db.doc(`users/${uid}`).set({ uid, accountStatus: 'active' }),
    db.doc(`communityPosts/${postId}`).set({ status: 'deleted', audience: 'private' }),
    db.doc(`communityPosts/${postId}/comments/comment`).set({ authorUid: uid, status: 'active', body: 'hidden parent' }),
    db.doc(`communityPosts/${postId}/reactions/${uid}`).set({ memberUid: uid }),
  ]);
  assert.deepEqual((await readDataExportPage(await call(uid, { category: 'comments' }), db)).items, []);
  assert.deepEqual((await readDataExportPage(await call(uid, { category: 'reactions' }), db)).items, []);
});

test('discovery changes update the projection and cannot be replayed after deactivation', async () => {
  const uid = `settings-${randomUUID()}`;
  const key = 'discovery-privacy-test-12345';
  await db.doc(`users/${uid}`).set({
    uid, accountStatus: 'active', displayName: 'Member', username: 'privacymember',
    city: 'Pune', country: 'India', roles: ['traveller'], languages: [], interests: [],
  });
  await updateDiscoveryConsent(await call(uid, { enabled: true, idempotencyKey: key }), db);
  assert.equal((await db.doc(`publicMemberDiscovery/${uid}`).get()).data().city, 'Pune');
  await updateDiscoveryVisibility(await call(uid, { field: 'city', visible: false }), db);
  assert.equal((await db.doc(`publicMemberDiscovery/${uid}`).get()).data().city, undefined);
  await db.doc(`users/${uid}`).update({ accountStatus: 'deactivated' });
  await assert.rejects(updateDiscoveryConsent(await call(uid, { enabled: true, idempotencyKey: key }), db),
    (error) => error.code === 'failed-precondition');
});

  test('exports authored reviews and messages only when the member can access the conversation', async () => {
    const host = `host-${randomUUID()}`;
    const traveller = `traveller-${randomUUID()}`;
    const outsider = `outsider-${randomUUID()}`;
    const requestId = 'c'.repeat(64);
    const hiddenReviewId = '2'.repeat(64);
    const decisionId = 'e'.repeat(64);
    const caseId = createHash('sha256').update(`case\0stayReview\0${hiddenReviewId}`).digest('hex');
    const appealId = createHash('sha256').update(`appeal\0${traveller}\0${decisionId}`).digest('hex');
    const now = Timestamp.now();
    await Promise.all([
      ...[host, traveller, outsider].map((uid) => db.doc(`users/${uid}`).set({ uid, accountStatus: 'active' })),
      db.doc(`hostPrivate/${host}`).set({
        uid: host, consentState: 'accepted', termsVersion: HOST_PARTICIPATION_TERMS_VERSION,
        termsDigest: HOST_PARTICIPATION_TERMS_DIGEST, eventId: 'd'.repeat(64),
      }),
      db.doc(`hostingRequests/${requestId}`).set({
        requestId, listingId: 'listing', hostUid: host, travellerUid: traveller,
        status: 'accepted', completionStatus: 'completed', completedAt: now,
      }),
      db.doc(`conversations/${requestId}`).set({
        conversationId: requestId, requestId, listingId: 'listing', hostUid: host,
        travellerUid: traveller, participantUids: [host, traveller], createdAt: now, updatedAt: now,
      }),
      db.doc(`conversations/${requestId}/messages/mine`).set({
        conversationId: requestId, senderUid: traveller, text: 'my message', createdAt: now,
        replyTo: { text: 'private other message' },
      }),
      db.doc(`conversations/${requestId}/messages/theirs`).set({
        conversationId: requestId, senderUid: host, text: 'private other message', createdAt: now,
      }),
      db.doc(`conversations/${requestId}/messages/deleted`).set({
        conversationId: requestId, senderUid: traveller, text: 'retained deleted text', deletedAt: now,
      }),
        db.doc(`stayReviews/${'1'.repeat(64)}`).set({
          reviewId: '1'.repeat(64),
          requestId, authorUid: traveller, subjectUid: host, status: 'published', rating: 5, text: 'my review',
      }),
        db.doc(`stayReviews/${'3'.repeat(64)}`).set({
          reviewId: '3'.repeat(64),
          requestId, authorUid: host, subjectUid: traveller, status: 'published', rating: 4, text: 'private review',
      }),
      db.doc(`stayReviews/${hiddenReviewId}`).set({
        reviewId: hiddenReviewId,
        requestId,
        authorUid: traveller,
        subjectUid: host,
        status: 'moderation_hidden',
        rating: 2,
        text: 'my hidden review',
        moderationHistoryId: decisionId,
        moderationDecisionId: decisionId,
        moderationCaseId: caseId,
      }),
      db.doc(`appeals/${appealId}`).set({
        appealId, caseId, contentTargetType: 'stayReview', contentTargetId: hiddenReviewId,
        targetUid: traveller,
        decisionActionId: decisionId,
        status: 'decided',
        outcome: 'overturned',
        decisionReason: 'The review should be restored.',
        decidedAt: now,
        reporterUid: 'private-reporter',
        internalStaffNotes: 'never export',
        investigationMaterial: 'never export',
      }),
      db.doc(`moderationActions/${decisionId}`).set({
        actionId: decisionId, caseId, targetType: 'stayReview', targetId: hiddenReviewId,
        targetUid: traveller, action: 'stay_review_hidden',
      }),
    ]);
    const ownMessages = await readDataExportPage(await call(traveller, { category: 'messages' }), db);
    const output = JSON.stringify(ownMessages);
    assert.match(output, /my message/);
    assert.doesNotMatch(output, /private other message|retained deleted text/);
    assert.equal((await readDataExportPage(await call(outsider, { category: 'conversations' }), db)).items.length, 0);
    const reviews = (await readDataExportPage(await call(traveller, { category: 'reviews' }), db)).items;
    assert.deepEqual(reviews.map((item) => item.text), ['my review', 'my hidden review']);
    const hiddenReview = reviews.find((item) => item.id === '2'.repeat(64));
    assert.equal(hiddenReview.moderationAppeal.outcome, 'overturned');
    assert.equal(hiddenReview.moderationAppeal.decisionReason, null);
    assert.doesNotMatch(JSON.stringify(hiddenReview), /private-reporter|never export/);
    const travel = await readDataExportPage(await call(traveller, { category: 'travel' }), db);
    assert.equal(travel.items[0].completion.status, 'completed');
    await db.doc(`users/${host}`).update({ accountStatus: 'deactivated' });
    assert.deepEqual((await readDataExportPage(await call(traveller, { category: 'messages' }), db)).items, []);
    assert.deepEqual((await readDataExportPage(await call(traveller, { category: 'conversations' }), db)).items, []);
  });

  test('follow identity is included only for eligible discoverable unblocked members', async () => {
    const uid = `follower-${randomUUID()}`;
    const target = `target-${randomUUID()}`;
    await getAuth(app).createUser({ uid: target, email: `${randomUUID()}@example.test`, emailVerified: true });
    await Promise.all([
      db.doc(`users/${uid}`).set({ uid, accountStatus: 'active' }),
      db.doc(`users/${target}`).set({ uid: target, accountStatus: 'active', displayName: 'Target', username: 'target_member' }),
      db.doc(`memberDiscoverySettings/${target}`).set({ uid: target, enabled: true }),
      db.doc(`communityFollows/${uid}/following/${target}`).set({ followerUid: uid, followedUid: target, createdAt: Timestamp.now() }),
    ]);
    const visible = await readDataExportPage(await call(uid, { category: 'follows' }), db);
    assert.deepEqual(visible.items[0].member, { displayName: 'Target', username: 'target_member' });
    await db.doc(`userBlocks/${target}/blocked/${uid}`).set({ ownerUid: target, blockedUid: uid });
    const blocked = await readDataExportPage(await call(uid, { category: 'follows' }), db);
    assert.equal(blocked.items[0].member, undefined);
    await db.doc(`memberDiscoverySettings/${target}`).update({ enabled: false });
    const hidden = await readDataExportPage(await call(uid, { category: 'follows' }), db);
    assert.equal(hidden.items[0].member, undefined);
  });

  test('byte-bounded pages can be repeated without advancing or losing records', async () => {
    const uid = `large-${randomUUID()}`;
    await db.doc(`users/${uid}`).set({ uid, accountStatus: 'active' });
    await Promise.all(Array.from({ length: 4 }, (_, i) =>
      db.doc(`communityPosts/${uid}-${i}`).set({ authorUid: uid, status: 'draft', body: 'x'.repeat(200_000) })));
    const first = await readDataExportPage(await call(uid, { category: 'posts', cursor: null }), db);
    assert.equal(first.items.length, 2);
    assert.deepEqual(await readDataExportPage(await call(uid, { category: 'posts', cursor: null }), db), first);
    const second = await readDataExportPage(await call(uid, { category: 'posts', cursor: first.nextCursor }), db);
    assert.equal(second.items.length, 2);
    assert.equal(second.nextCursor, null);
    assert.equal(new Set([...first.items, ...second.items].map((item) => item.id)).size, 4);
  });
