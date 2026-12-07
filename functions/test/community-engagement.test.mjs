import assert from 'node:assert/strict';
import { ensureTestSession } from './helpers/session-fixture.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import {
  createComment,
  removeComment,
  editComment,
  readComments as listComments,
  listFeed,
  readNotificationPreferences,
  readPostEngagement,
  updateFollow,
  updateReaction,
  updateNotificationPreferences,
} from '../lib/community/engagement.js';
import { submitReport } from '../lib/trust-safety/reports.js';

if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT !== 'demo-openstay') {
  throw new Error('Community engagement tests require the demo-openstay Firestore emulator.');
}

const app = initializeApp({ projectId: 'demo-openstay' });
const db = getFirestore(app);
const runId = randomUUID();
const discoverableUids = new Set();
after(async () => {
  await Promise.all([...discoverableUids].map((userId) =>
    db.doc(`publicMemberDiscovery/${userId}`).delete()));
  await deleteApp(app);
});

const uid = (label) => `${label}-${runId}`;
const digest = (value) => createHash('sha256').update(value).digest('hex');
const username = (userId) => `member_${digest(userId).slice(0, 12)}`;
const key = (action, index = 1) =>
  `community-${action}-${String(index).padStart(4, '0')}`;
const call = async (userId, data, verified = true) => {
  const sid = userId ? await ensureTestSession(db, userId) : undefined;
  return {
  auth: userId ? { uid: userId, token: { email_verified: verified , ...(sid ? { sid } : {})} } : undefined,
  data,
};
};

async function seedMember(userId, { discoverable = false } = {}) {
  const memberUsername = username(userId);
  const now = Timestamp.now();
  if (discoverable) discoverableUids.add(userId);
  await Promise.all([
    db.doc(`users/${userId}`).set({
      uid: userId,
      accountStatus: 'active',
      displayName: `Traveler ${memberUsername.slice(-4)}`,
      username: memberUsername,
    }),
    getAuth(app).createUser({
      uid: userId,
      email: `${userId}@example.com`,
      emailVerified: true,
    }),
    discoverable
      ? Promise.all([
        db.doc(`memberDiscoverySettings/${userId}`).set({ uid: userId, enabled: true }),
        db.doc(`publicMemberDiscovery/${userId}`).set({
          uid: userId,
          optedIn: true,
          username: memberUsername,
          displayName: `Member ${memberUsername}`,
          updatedAt: now,
        }),
      ])
      : Promise.resolve(),
  ]);
  return memberUsername;
}

async function seedPost(authorUid, label, status = 'published') {
  const postId = digest(`community-engagement-post\0${runId}\0${label}`);
  const now = Timestamp.now();
  await db.doc(`communityPosts/${postId}`).set({
    authorUid,
    body: `A safe travel note about ${label}.`,
    audience: status === 'published' ? 'community' : 'private',
    status,
    createdAt: now,
    updatedAt: now,
    publishedAt: status === 'published' ? now : null,
    firstPublishedAt: status === 'published' ? now : null,
    audienceConsentAt: status === 'published' ? now : null,
    audienceConsentVersion: status === 'published' ? 'community-audience-v1' : null,
    reactionCount: 0,
    commentCount: 0,
  });
  return postId;
}

async function enableNotifications(userId) {
  await db.doc(`communityNotificationPreferences/${userId}`).set({
    uid: userId,
    followers: true,
    likes: true,
    comments: true,
    updatedAt: Timestamp.now(),
  });
}

test('Discover feed excludes drafts, non-discoverable authors and both-direction blocks', async () => {
  const reader = uid('feed-reader');
  const discoverable = uid('feed-discoverable');
  const privateMember = uid('feed-private');
  const blockedMember = uid('feed-blocked');
  const readerBlockedMember = uid('feed-reader-blocked');
  await Promise.all([
    seedMember(reader),
    seedMember(discoverable, { discoverable: true }),
    seedMember(privateMember),
    seedMember(blockedMember, { discoverable: true }),
    seedMember(readerBlockedMember, { discoverable: true }),
  ]);
  const [publicPost, draft, privateAuthorPost, blockedPost, readerBlockedPost] = await Promise.all([
    seedPost(discoverable, 'public'),
    seedPost(discoverable, 'draft', 'draft'),
    seedPost(privateMember, 'private-author'),
    seedPost(blockedMember, 'blocked'),
    seedPost(readerBlockedMember, 'reader-blocked'),
  ]);
  await db.doc(`userBlocks/${blockedMember}/blocked/${reader}`).set({
    ownerUid: blockedMember,
    blockedUid: reader,
  });
  await db.doc(`userBlocks/${reader}/blocked/${readerBlockedMember}`).set({
    ownerUid: reader,
    blockedUid: readerBlockedMember,
  });

  const page = await listFeed(await call(reader, { feed: 'discover', cursor: null }), db);
  assert.deepEqual(page.items.map((item) => item.postId), [publicPost]);
  assert.equal(page.items[0].body.includes(reader), false);
  assert.equal(page.items[0].own, false);
  assert.equal(page.hasMore, false);
  assert.equal((await db.doc(`communityPosts/${draft}`).get()).data().status, 'draft');
  assert.ok(privateAuthorPost);
  assert.ok(blockedPost);
  assert.ok(readerBlockedPost);
  await assert.rejects(listFeed(await call(reader, { feed: 'discover', cursor: null }, false), db), {
    code: 'failed-precondition',
  });
});

test('following is private, opt-in eligible, duplicate-safe, and capped at 50', async () => {
  const follower = uid('follower');
  const followed = uid('followed');
  const privateMember = uid('followed-private');
  await Promise.all([
    seedMember(follower),
    seedMember(followed, { discoverable: true }),
    seedMember(privateMember),
    enableNotifications(followed),
  ]);
  const postId = await seedPost(followed, 'followed');
  const targetUsername = username(followed);
  assert.deepEqual(await updateFollow(await call(follower, {
    targetUsername, following: true, idempotencyKey: key('follow'),
  }), db), { following: true });
  await updateFollow(await call(follower, {
    targetUsername, following: true, idempotencyKey: key('follow-repeat'),
  }), db);
  assert.equal((await db.collection(`communityFollows/${follower}/following`).get()).size, 1);
  const feed = await listFeed(await call(follower, { feed: 'following', cursor: null }), db);
  assert.deepEqual(feed.items.map((item) => item.postId), [postId]);
  assert.equal(feed.items[0].isFollowed, true);
  const followerNotifications = await db.collection('notifications')
    .where('recipientUid', '==', followed)
    .where('type', '==', 'community_new_follower').get();
  assert.equal(followerNotifications.size, 1);
  assert.equal(followerNotifications.docs[0].data().message.includes(follower), false);
  await assert.rejects(updateFollow(await call(follower, {
    targetUsername: username(privateMember),
    following: true,
    idempotencyKey: key('follow-private-target'),
  }), db), { code: 'not-found' });
  await assert.rejects(updateFollow(await call(follower, {
    targetUsername: username(follower), following: true, idempotencyKey: key('self-follow'),
  }), db), { code: 'failed-precondition' });

  const limited = uid('follow-limit');
  await seedMember(limited);
  const targetUid = uid('follow-limit-target');
  await seedMember(targetUid, { discoverable: true });
  await Promise.all(Array.from({ length: 50 }, async (_, index) => {
    const followedUid = uid(`existing-follow-${index}`);
    return db.doc(`communityFollows/${limited}/following/${followedUid}`).set({
      followerUid: limited,
      followedUid,
      followedUsername: `existing_${String(index).padStart(3, '0')}`,
      createdAt: Timestamp.now(),
    });
  }));
  await assert.rejects(updateFollow(await call(limited, {
    targetUsername: username(targetUid),
    following: true,
    idempotencyKey: key('over-follow-limit'),
  }), db), { code: 'resource-exhausted' });
  assert.equal((await listFeed(await call(limited, {
    feed: 'following', cursor: null,
  }), db)).items.length, 0);
  assert.equal((await readNotificationPreferences(await call(follower, {}), db)).followers, false);
  assert.equal((await db.doc(`communityFollows/${follower}/following/${followed}`).get()).exists, true);
});

test('concurrent follows cannot exceed the 50-member cap', async () => {
  const follower = uid('follow-race');
  const targetA = uid('follow-race-target-a');
  const targetB = uid('follow-race-target-b');
  await Promise.all([
    seedMember(follower),
    seedMember(targetA, { discoverable: true }),
    seedMember(targetB, { discoverable: true }),
  ]);
  await Promise.all(Array.from({ length: 49 }, async (_, index) => {
    const followedUid = uid(`follow-race-existing-${index}`);
    return db.doc(`communityFollows/${follower}/following/${followedUid}`).set({
      followerUid: follower,
      followedUid,
      followedUsername: `race_existing_${String(index).padStart(3, '0')}`,
      createdAt: Timestamp.now(),
    });
  }));
  const outcomes = await Promise.allSettled([
    updateFollow(await call(follower, {
      targetUsername: username(targetA),
      following: true,
      idempotencyKey: key('follow-race-a'),
    }), db),
    updateFollow(await call(follower, {
      targetUsername: username(targetB),
      following: true,
      idempotencyKey: key('follow-race-b'),
    }), db),
  ]);
  assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(outcomes.filter((result) => result.status === 'rejected'
    && result.reason.code === 'resource-exhausted').length, 1);
  assert.equal((await db.collection(`communityFollows/${follower}/following`).get()).size, 50);
  assert.equal((await db.doc(`communityFollowCounts/${follower}`).get()).data().count, 50);
});

test('likes toggle atomically, concurrent retries do not duplicate counts or notifications', async () => {
  const author = uid('reaction-author');
  const member = uid('reaction-member');
  await Promise.all([seedMember(author), seedMember(member), enableNotifications(author)]);
  const postId = await seedPost(author, 'reaction');
  const likes = await Promise.all([
    updateReaction(await call(member, { postId, liked: true, idempotencyKey: key('like-a') }), db),
    updateReaction(await call(member, { postId, liked: true, idempotencyKey: key('like-b') }), db),
  ]);
  assert.ok(likes.every((result) => result.liked));
  assert.equal((await db.doc(`communityPosts/${postId}`).get()).data().reactionCount, 1);
  await updateReaction(await call(member, { postId, liked: true, idempotencyKey: key('like-a') }), db);
  assert.equal((await db.doc(`communityPosts/${postId}`).get()).data().reactionCount, 1);
  const notifications = await db.collection('notifications')
    .where('recipientUid', '==', author)
    .where('type', '==', 'community_post_liked').get();
  assert.equal(notifications.size, 1);
  assert.equal('body' in notifications.docs[0].data(), false);
  await updateReaction(await call(member, { postId, liked: false, idempotencyKey: key('unlike') }), db);
  assert.equal((await db.doc(`communityPosts/${postId}`).get()).data().reactionCount, 0);
  await assert.rejects(updateReaction(await call(member, {
    postId, liked: true, idempotencyKey: key('unsafe-reaction', 1), forgedUid: author,
  }), db), { code: 'invalid-argument' });
  await db.doc(`userBlocks/${member}/blocked/${author}`).set({ ownerUid: member, blockedUid: author });
  await assert.rejects(updateReaction(await call(member, {
    postId, liked: true, idempotencyKey: key('blocked-reaction'),
  }), db), { code: 'permission-denied' });
});

test('members receive no engagement notifications for their own reactions or comments', async () => {
  const member = uid('self-engagement');
  await Promise.all([seedMember(member), enableNotifications(member)]);
  const postId = await seedPost(member, 'self-engagement');
  await updateReaction(await call(member, {
    postId, liked: true, idempotencyKey: key('self-like'),
  }), db);
  await createComment(await call(member, {
    postId,
    body: 'A note on my own post.',
    idempotencyKey: key('self-comment'),
  }), db);

  assert.equal((await db.collection('notifications')
    .where('recipientUid', '==', member).get()).size, 0);
});

test('comments are safe, flat, owner-controlled, paginated and reportable privately', async () => {
  const author = uid('comment-post-author');
  const commenter = uid('comment-author');
  const other = uid('comment-other');
  await Promise.all([
    seedMember(author),
    seedMember(commenter),
    seedMember(other),
    enableNotifications(author),
  ]);
  const postIds = await Promise.all(Array.from({ length: 21 }, async (_, index) =>
    seedPost(author, `comments-${index}`)));
  const commentCalls = await Promise.all(postIds.map(async (postId, index) =>
    createComment(await call(commenter, {
      postId,
      body: `A safe comment ${index}.`,
      idempotencyKey: key('comment', index + 1),
    }), db)));
  const duplicate = await createComment(await call(commenter, {
    postId: postIds[0],
    body: 'A safe comment 0.',
    idempotencyKey: key('comment', 1),
  }), db);
  assert.equal(duplicate.commentId, commentCalls[0].commentId);
  assert.equal((await db.doc(`communityPosts/${postIds[0]}`).get()).data().commentCount, 1);
  const firstPage = await listComments(await call(other, { postId: postIds[0], cursor: null }), db);
  assert.equal(firstPage.items.length, 1);
  assert.equal(firstPage.items[0].body, 'A safe comment 0.');
  assert.equal(firstPage.items[0].own, false);
  await assert.rejects(createComment(await call(other, {
    postId: postIds[0],
    body: 'Meet at 221B Baker Street.',
    idempotencyKey: key('unsafe-comment'),
  }), db), { code: 'invalid-argument' });
  await assert.rejects(editComment(await call(other, {
    postId: postIds[0],
    commentId: commentCalls[0].commentId,
    body: 'A changed comment.',
    idempotencyKey: key('forged-comment-edit'),
  }), db), { code: 'not-found' });
  const edited = await editComment(await call(commenter, {
    postId: postIds[0],
    commentId: commentCalls[0].commentId,
    body: 'An edited safe comment.',
    idempotencyKey: key('comment-edit'),
  }), db);
  assert.equal(edited.body, 'An edited safe comment.');
  const report = await submitReport(await call(other, {
    targetType: 'communityComment',
    targetId: `${postIds[0]}/${commentCalls[0].commentId}`,
    category: 'SAFETY',
    description: 'This comment needs a private review.',
    idempotencyKey: key('comment-report'),
  }), db);
  assert.equal((await db.doc(`moderationCases/${report.caseId}`).get()).data().targetUid, commenter);
  assert.equal((await db.doc(`communityPosts/${postIds[0]}/comments/${commentCalls[0].commentId}`)
    .get()).data().status, 'active');
  const notifications = await db.collection('notifications')
    .where('recipientUid', '==', author)
    .where('type', '==', 'community_post_commented').get();
  assert.equal(notifications.size, 21);
  assert.equal(notifications.docs.every((item) => !('body' in item.data())), true);

  const manyComments = await listComments(await call(other, { postId: postIds[1], cursor: null }), db);
  assert.equal(manyComments.items.length, 1);
  await db.doc(`moderationCases/${report.caseId}`).update({ legalHold: true });
  await assert.rejects(editComment(await call(commenter, {
    postId: postIds[0],
    commentId: commentCalls[0].commentId,
    body: 'This edit must not replace held content.',
    idempotencyKey: key('comment-edit-held'),
  }), db), { code: 'failed-precondition' });
  assert.equal((await db.doc(
    `communityPosts/${postIds[0]}/comments/${commentCalls[0].commentId}`,
  ).get()).data().body, 'An edited safe comment.');
  const deleteResult = await removeComment(await call(commenter, {
    postId: postIds[0],
    commentId: commentCalls[0].commentId,
    idempotencyKey: key('comment-delete'),
  }), db);
  assert.equal(deleteResult.deleted, true);
  assert.equal((await db.doc(`communityPosts/${postIds[0]}`).get()).data().commentCount, 0);
  const retained = await db.doc(
    `communityPosts/${postIds[0]}/comments/${commentCalls[0].commentId}`,
  ).get();
  assert.equal(retained.data().status, 'deleted');
  assert.equal(retained.data().body, 'An edited safe comment.');
  await removeComment(await call(commenter, {
    postId: postIds[1],
    commentId: commentCalls[1].commentId,
    idempotencyKey: key('comment-delete-unheld'),
  }), db);
  assert.equal((await db.doc(
    `communityPosts/${postIds[1]}/comments/${commentCalls[1].commentId}`,
  ).get()).exists, false);
  assert.equal((await db.doc(`communityPosts/${postIds[1]}`).get()).data().commentCount, 0);
  await db.doc(`communityPosts/${postIds[1]}`).update({
    status: 'draft',
    audience: 'private',
    publishedAt: null,
    audienceConsentAt: null,
    audienceConsentVersion: null,
  });
  await assert.rejects(createComment(await call(other, {
    postId: postIds[1],
    body: 'A new comment.',
    idempotencyKey: key('unpublished-comment'),
  }), db), { code: 'not-found' });
});

test('reports cannot target posts or comments hidden by a block on the parent author', async () => {
  const reporter = uid('blocked-report-reader');
  const author = uid('blocked-report-post-author');
  const commenter = uid('blocked-report-commenter');
  await Promise.all([seedMember(reporter), seedMember(author), seedMember(commenter)]);
  const postId = await seedPost(author, 'blocked-report-parent');
  const { commentId } = await createComment(await call(commenter, {
    postId, body: 'A reportable comment.', idempotencyKey: key('blocked-report-comment'),
  }), db);
  await db.doc(`userBlocks/${author}/blocked/${reporter}`).set({
    ownerUid: author, blockedUid: reporter,
  });
  for (const [targetType, targetId] of [
    ['communityPost', postId],
    ['communityComment', `${postId}/${commentId}`],
  ]) {
    await assert.rejects(submitReport(await call(reporter, {
      targetType, targetId, category: 'SAFETY',
      description: 'This content is not visible to the reporter.',
      idempotencyKey: key(`blocked-report-${targetType}`),
    }), db), { code: 'not-found' });
  }
});

test('comment reports share the existing five-report rolling limit', async () => {
  const reporter = uid('comment-limit-reporter');
  const author = uid('comment-limit-post-author');
  const commenter = uid('comment-limit-author');
  await Promise.all([seedMember(reporter), seedMember(author), seedMember(commenter)]);
  const postIds = await Promise.all(Array.from({ length: 6 }, async (_, index) =>
    seedPost(author, `reported-comment-${index}`)));
  const commentIds = [];
  for (let index = 0; index < postIds.length; index += 1) {
    commentIds.push(await createComment(await call(commenter, {
      postId: postIds[index],
      body: `Reportable comment ${index}.`,
      idempotencyKey: key('reportable-comment', index + 1),
    }), db));
  }
  for (let index = 0; index < 5; index += 1) {
    await submitReport(await call(reporter, {
      targetType: 'communityComment',
      targetId: `${postIds[index]}/${commentIds[index].commentId}`,
      category: ['SAFETY', 'FRAUD', 'IDENTITY', 'BEHAVIOUR', 'LISTING'][index],
      description: `Private report ${index + 1}.`,
      idempotencyKey: key('report-rate', index + 1),
    }), db);
  }
  await assert.rejects(submitReport(await call(reporter, {
    targetType: 'communityComment',
    targetId: `${postIds[5]}/${commentIds[5].commentId}`,
    category: 'OTHER',
    description: 'The sixth report must be limited.',
    idempotencyKey: key('report-rate', 6),
  }), db), { code: 'resource-exhausted' });
});

test('interaction pagination continues after the first bounded comment page', async () => {
  const author = uid('comment-page-author');
  const commenter = uid('comment-page-writer');
  await Promise.all([seedMember(author), seedMember(commenter)]);
  const postId = await seedPost(author, 'comment-page');
  for (let index = 0; index < 21; index += 1) {
    await createComment(await call(commenter, {
      postId,
      body: `Comment page entry ${index}.`,
      idempotencyKey: key('comment-page', index + 1),
    }), db);
  }
  const first = await listComments(await call(commenter, { postId, cursor: null }), db);
  assert.equal(first.items.length, 20);
  assert.equal(first.hasMore, true);
  assert.ok(first.nextCursor);
  const second = await listComments(await call(commenter, {
    postId, cursor: first.nextCursor,
  }), db);
  assert.equal(second.items.length, 1);
  assert.equal(second.hasMore, false);
  assert.equal(new Set([...first.items, ...second.items].map((item) => item.commentId)).size, 21);
});

test('comments accept exactly 2 KiB of safe UTF-8 text and reject larger bodies', async () => {
  const author = uid('comment-size-author');
  const commenter = uid('comment-size-writer');
  await Promise.all([seedMember(author), seedMember(commenter)]);
  const postId = await seedPost(author, 'comment-size');
  const maximum = 'a'.repeat(2048);
  const accepted = await createComment(await call(commenter, {
    postId,
    body: maximum,
    idempotencyKey: key('comment-size-limit'),
  }), db);
  assert.equal(accepted.body, maximum);
  await assert.rejects(createComment(await call(commenter, {
    postId,
    body: `${maximum}a`,
    idempotencyKey: key('comment-size-over'),
  }), db), { code: 'invalid-argument' });
});

test('following feed merges 50 authors and paginates chronologically without duplicates', async () => {
  const author = uid('feed-page-a-author');
  const newerAuthor = uid('feed-page-z-author');
  const follower = uid('feed-page-reader');
  await Promise.all([seedMember(author), seedMember(newerAuthor), seedMember(follower)]);
  const postIds = await Promise.all(Array.from({ length: 11 }, async (_, index) =>
    seedPost(author, `feed-page-${index}`)));
  const sharedPublishedAt = Timestamp.fromMillis(Date.now() - 10_000);
  await Promise.all(postIds.map((postId) =>
    db.doc(`communityPosts/${postId}`).update({ publishedAt: sharedPublishedAt })));
  const newerPostId = await seedPost(newerAuthor, 'feed-page-newer');
  await db.doc(`communityPosts/${newerPostId}`).update({
    publishedAt: Timestamp.fromMillis(sharedPublishedAt.toMillis() + 1_000),
  });
  const followedUids = [
    author,
    ...Array.from({ length: 48 }, (_, index) => uid(`feed-page-m-${index}`)),
    newerAuthor,
  ];
  await Promise.all(followedUids.map((followedUid) =>
    db.doc(`communityFollows/${follower}/following/${followedUid}`).set({
      followerUid: follower,
      followedUid,
      followedUsername: followedUid === author || followedUid === newerAuthor
        ? username(followedUid)
        : `feed_${digest(followedUid).slice(0, 10)}`,
      createdAt: Timestamp.now(),
    }),
  ));

  const first = await listFeed(await call(follower, { feed: 'following', cursor: null }), db);
  assert.equal(first.items.length, 10);
  assert.equal(first.items[0].postId, newerPostId);
  assert.equal(first.hasMore, true);
  assert.ok(first.nextCursor);
  const second = await listFeed(await call(follower, {
    feed: 'following', cursor: first.nextCursor,
  }), db);
  assert.equal(second.items.length, 2);
  assert.equal(second.hasMore, false);
  assert.equal(new Set([...first.items, ...second.items].map((item) => item.postId)).size, 12);
  await assert.rejects(listFeed(await call(follower, { feed: 'following', cursor: 'invalid' }), db), {
    code: 'invalid-argument',
  });
});

test('blocked or ineligible comment authors are absent from all previews', async () => {
  const author = uid('comment-block-post-author');
  const commenter = uid('comment-block-writer');
  const suspendedCommenter = uid('comment-suspended-writer');
  const reader = uid('comment-block-reader');
  await Promise.all([
    seedMember(author),
    seedMember(commenter),
    seedMember(suspendedCommenter),
    seedMember(reader),
  ]);
  const postId = await seedPost(author, 'comment-block');
  const comment = await createComment(await call(commenter, {
    postId,
    body: 'A previously visible comment.',
    idempotencyKey: key('comment-block'),
  }), db);
  await createComment(await call(suspendedCommenter, {
    postId,
    body: 'A comment from a suspended member.',
    idempotencyKey: key('comment-suspended'),
  }), db);
  await db.doc(`users/${suspendedCommenter}`).update({ accountStatus: 'suspended' });
  await db.doc(`communityFollows/${reader}/following/${author}`).set({
    followerUid: reader,
    followedUid: author,
    followedUsername: username(author),
    createdAt: Timestamp.now(),
  });
  await db.doc(`userBlocks/${commenter}/blocked/${reader}`).set({
    ownerUid: commenter,
    blockedUid: reader,
  });

  const comments = await listComments(await call(reader, { postId, cursor: null }), db);
  const feed = await listFeed(await call(reader, { feed: 'following', cursor: null }), db);
  const engagement = await readPostEngagement(await call(reader, { postId }), db);
  assert.deepEqual(comments.items, []);
  assert.deepEqual(feed.items[0].comments, []);
  assert.deepEqual(engagement.commentPreview, []);
  assert.ok(comment.commentId);
});

test('notification preferences are private and off by default', async () => {
  const member = uid('notification-preferences');
  const actor = uid('notification-preferences-actor');
  await Promise.all([seedMember(member), seedMember(actor)]);
  assert.deepEqual(await readNotificationPreferences(await call(member, {}), db), {
    followers: false,
    likes: false,
    comments: false,
  });
  const postId = await seedPost(member, 'notification-preferences');
  await updateReaction(await call(actor, {
    postId, liked: true, idempotencyKey: key('preference-default-like'),
  }), db);
  await createComment(await call(actor, {
    postId,
    body: 'This notification is disabled by default.',
    idempotencyKey: key('preference-default-comment'),
  }), db);
  assert.equal((await db.collection('notifications')
    .where('recipientUid', '==', member).get()).size, 0);
  const saved = await updateNotificationPreferences(await call(member, {
    followers: true,
    likes: false,
    comments: true,
  }), db);
  assert.deepEqual(saved, { followers: true, likes: false, comments: true });
  await createComment(await call(actor, {
    postId,
    body: 'This preference enables comment notifications.',
    idempotencyKey: key('preference-enabled-comment'),
  }), db);
  assert.equal((await db.collection('notifications')
    .where('recipientUid', '==', member).get()).size, 1);
  await assert.rejects(updateNotificationPreferences(await call(member, {
    followers: true,
    likes: false,
    comments: true,
    uid: 'forged',
  }), db), { code: 'invalid-argument' });
});
