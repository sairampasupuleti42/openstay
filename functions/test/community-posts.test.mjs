import assert from 'node:assert/strict';
import { ensureTestSession } from './helpers/session-fixture.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import {
  createPostDraft,
  deletePost,
  listMemberPosts,
  publishPost,
  readCommunityPost,
  unpublishPost,
  updatePostDraft,
} from '../lib/community/posts.js';

if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT !== 'demo-openstay') {
  throw new Error('Community post tests require the demo-openstay Firestore emulator.');
}

const app = initializeApp({ projectId: 'demo-openstay' });
const db = getFirestore(app);
const runId = randomUUID();
after(async () => deleteApp(app));

const uid = (label) => `${label}-${runId}`;
const digest = (value) => createHash('sha256').update(value).digest('hex');
const username = (userId) => `member_${digest(userId).slice(0, 12)}`;
const call = async (userId, data, emailVerified = true) => {
  const sid = userId ? await ensureTestSession(db, userId) : undefined;
  return {
  auth: userId ? { uid: userId, token: { email_verified: emailVerified , ...(sid ? { sid } : {})} } : undefined,
  data,
};
};
const key = (action, index = 1) =>
  `community-${action}-${String(index).padStart(4, '0')}`;

async function seedMember(userId, accountStatus = 'active') {
  await Promise.all([
    db.doc(`users/${userId}`).set({
      uid: userId,
      accountStatus,
      displayName: 'Community Member',
      username: username(userId),
      email: `${userId}@example.com`,
      phoneNumber: '+10000000000',
    }),
    getAuth(app).createUser({
      uid: userId,
      email: `${userId}@example.com`,
      emailVerified: true,
    }),
  ]);
}

async function createDraft(userId, action = 'create', index = 1, body = 'A useful travel note.') {
  return createPostDraft(await call(userId, { body, idempotencyKey: key(action, index) }), db);
}

async function seedDraft(userId, index) {
  const postId = digest(`community-post-fixture\0${userId}\0${index}`);
  const now = Timestamp.now();
  await db.doc(`communityPosts/${postId}`).set({
    authorUid: userId,
    body: `Draft ${index}`,
    audience: 'private',
    status: 'draft',
    createdAt: now,
    updatedAt: now,
    publishedAt: null,
    firstPublishedAt: null,
    audienceConsentAt: null,
    audienceConsentVersion: null,
  });
  return postId;
}

async function publish(userId, postId, index = 1, confirmed = true) {
  return publishPost(await call(userId, {
    postId,
    confirmed,
    idempotencyKey: key('publish', index),
  }), db);
}

test('a retried draft creation returns the original post without consuming another mutation', async () => {
  const authorUid = uid('retry-create-author');
  await seedMember(authorUid);
  const original = await createDraft(authorUid, 'retry-create');
  const retry = await createDraft(authorUid, 'retry-create');
  assert.deepEqual(retry, original);
  const posts = await db.collection('communityPosts').where('authorUid', '==', authorUid).get();
  assert.equal(posts.size, 1);
  const rate = (await db.doc(`communityRateLimits/${digest(authorUid)}`).get()).data();
  assert.equal(rate.mutationTimestamps.length, 1);
  await assert.rejects(createDraft(authorUid, 'retry-create', 1, 'Different text'), {
    code: 'already-exists',
  });
});

test('draft and publish operations enforce caller, verification, ownership, and allowlisted response data', async () => {
  const authorUid = uid('author');
  const otherUid = uid('other');
  await Promise.all([seedMember(authorUid), seedMember(otherUid)]);

  await assert.rejects(createPostDraft(await call(null, {
    body: 'A draft',
    idempotencyKey: key('anonymous'),
  }), db), { code: 'unauthenticated' });
  await assert.rejects(createPostDraft(await call(authorUid, {
    body: 'A draft',
    idempotencyKey: key('unverified'),
  }, false), db), { code: 'failed-precondition' });
  await assert.rejects(createPostDraft(await call(authorUid, {
    body: 'A draft',
    authorUid: otherUid,
    idempotencyKey: key('forged-author'),
  }), db), { code: 'invalid-argument' });
  await assert.rejects(createPostDraft(await call(authorUid, {
    body: 'x'.repeat(2049),
    idempotencyKey: key('oversized'),
  }), db), { code: 'invalid-argument' });
  const maximumUtf8Body = '🙂'.repeat(512);
  const exactLimit = await createPostDraft(await call(authorUid, {
    body: maximumUtf8Body,
    idempotencyKey: key('utf8-limit'),
  }), db);
  assert.equal(Buffer.byteLength(exactLimit.body, 'utf8'), 2048);
  await assert.rejects(createPostDraft(await call(authorUid, {
    body: '🙂'.repeat(513),
    idempotencyKey: key('utf8-oversized'),
  }), db), { code: 'invalid-argument' });

  const draft = await createDraft(authorUid);
  assert.equal(draft.status, 'draft');
  assert.equal(draft.audience, 'private');
  assert.deepEqual(Object.keys(draft).sort(), [
    'audience', 'body', 'createdAt', 'postId', 'publishedAt', 'status', 'updatedAt',
  ]);
  assert.equal(draft.postId, digest(`community-post\0${authorUid}\0${key('create')}`));

  await assert.rejects(updatePostDraft(await call(otherUid, {
    postId: draft.postId,
    body: 'Spoofed update',
    idempotencyKey: key('edit'),
  }), db), { code: 'not-found' });
  await assert.rejects(publish(authorUid, draft.postId, 1, false), { code: 'invalid-argument' });

  const published = await publish(authorUid, draft.postId);
  assert.equal(published.status, 'published');
  assert.equal(published.audience, 'community');
  assert.equal((await db.doc(`communityPosts/${draft.postId}`).get()).data().authorUid, authorUid);

  await assert.rejects(readCommunityPost(await call(null, { postId: draft.postId }), db), {
    code: 'unauthenticated',
  });
  const readerResponse = await readCommunityPost(await call(otherUid, { postId: draft.postId }), db);
  assert.deepEqual(readerResponse.author, {
    displayName: 'Community Member',
    username: username(authorUid),
  });
  assert.equal(JSON.stringify(readerResponse).includes('+10000000000'), false);
  assert.equal(JSON.stringify(readerResponse).includes(authorUid), false);

  const retry = await publish(authorUid, draft.postId);
  assert.equal(retry.status, 'published');
  assert.equal((await db.doc(`communityRateLimits/${digest(authorUid)}`).get())
    .data().firstPublishTimestamps.length, 1);
});

test('author edits are safe, unpublishing revokes reads, and republishing needs fresh confirmation', async () => {
  const authorUid = uid('lifecycle-author');
  const readerUid = uid('lifecycle-reader');
  await Promise.all([seedMember(authorUid), seedMember(readerUid)]);
  const draft = await createDraft(authorUid, 'create-lifecycle');
  await publish(authorUid, draft.postId, 11);

  const edited = await updatePostDraft(await call(authorUid, {
    postId: draft.postId,
    body: 'Updated travel note.',
    idempotencyKey: key('edit-lifecycle'),
  }), db);
  assert.equal(edited.body, 'Updated travel note.');
  assert.equal(edited.status, 'published');
  assert.equal((await readCommunityPost(await call(readerUid, { postId: draft.postId }), db)).body,
    'Updated travel note.');
  await db.doc(`users/${authorUid}`).update({ displayName: 'writer@example.com' });
  await assert.rejects(readCommunityPost(await call(readerUid, { postId: draft.postId }), db), {
    code: 'not-found',
  });
  await db.doc(`users/${authorUid}`).update({ displayName: 'Community Member' });

  const unpublished = await unpublishPost(await call(authorUid, {
    postId: draft.postId,
    idempotencyKey: key('unpublish-lifecycle'),
  }), db);
  assert.equal(unpublished.status, 'draft');
  await assert.rejects(readCommunityPost(await call(readerUid, { postId: draft.postId }), db), {
    code: 'not-found',
  });

  await assert.rejects(publishPost(await call(authorUid, {
    postId: draft.postId,
    confirmed: false,
    idempotencyKey: key('republish-lifecycle'),
  }), db), { code: 'invalid-argument' });
  const republished = await publish(authorUid, draft.postId, 12);
  assert.equal(republished.status, 'published');
  assert.ok(republished.updatedAt);
  assert.equal((await db.doc(`communityRateLimits/${digest(authorUid)}`).get())
    .data().firstPublishTimestamps.length, 1);
});

test('publishing rejects contact details, common addresses, and exact coordinates', async () => {
  const unsafeBodies = [
    'Email host@example.com to arrange a visit.',
    'Visit 221B Baker Street when you arrive.',
    'Visit 221\u200bB Baker Street when you arrive.',
    'Visit 221\u200cB Baker Street when you arrive.',
    'Visit 221\u200dB Baker Street when you arrive.',
    'Visit 221\ufeffB Baker Street when you arrive.',
    'Find the house at 37.774900, -122.419400.',
  ];

  for (const [index, body] of unsafeBodies.entries()) {
    const authorUid = uid(`unsafe-community-text-author-${index}`);
    await seedMember(authorUid);
    const draft = await createDraft(authorUid, 'unsafe-text', index + 1, body);
    await assert.rejects(publish(authorUid, draft.postId, 30 + index), {
      code: 'invalid-argument',
      message: /remove contact details, exact addresses, or coordinates/i,
    });
    const stored = (await db.doc(`communityPosts/${draft.postId}`).get()).data();
    assert.equal(stored?.['status'], 'draft');
    assert.equal(stored?.['audience'], 'private');
  }
});

test('published edits reject unsafe text and detail reads fail closed for legacy unsafe posts', async () => {
  const authorUid = uid('unsafe-edit-author');
  const readerUid = uid('unsafe-edit-reader');
  await Promise.all([seedMember(authorUid), seedMember(readerUid)]);

  const draft = await createDraft(authorUid, 'safe-before-edit');
  await publish(authorUid, draft.postId, 31);
  await assert.rejects(updatePostDraft(await call(authorUid, {
    postId: draft.postId,
    body: 'Visit 221\u200bB Baker Street when you arrive.',
    idempotencyKey: key('unsafe-edit'),
  }), db), {
    code: 'invalid-argument',
    message: /remove contact details, exact addresses, or coordinates/i,
  });
  assert.equal((await readCommunityPost(await call(readerUid, { postId: draft.postId }), db)).body,
    'A useful travel note.');

  const legacyDraft = await createDraft(authorUid, 'legacy-published');
  await publish(authorUid, legacyDraft.postId, 32);
  await db.doc(`communityPosts/${legacyDraft.postId}`).update({
    body: 'Find the home at 221\u200bB Baker Street.',
  });
  await assert.rejects(readCommunityPost(await call(readerUid, { postId: legacyDraft.postId }), db), {
    code: 'not-found',
  });
});

test('safe published text retains its original Unicode formatting', async () => {
  const authorUid = uid('unicode-safe-author');
  const readerUid = uid('unicode-safe-reader');
  const safeBody = 'The family 👩‍👩‍👧‍👦 enjoyed the city walk.';
  await Promise.all([seedMember(authorUid), seedMember(readerUid)]);

  const draft = await createDraft(authorUid, 'safe-unicode-body', 1, safeBody);
  const published = await publish(authorUid, draft.postId, 33);
  const read = await readCommunityPost(await call(readerUid, { postId: draft.postId }), db);

  assert.equal(published.body, safeBody);
  assert.equal(read.body, safeBody);
  assert.equal((await db.doc(`communityPosts/${draft.postId}`).get()).data()?.['body'], safeBody);
});

test('block state hides community post detail without disclosing the relationship', async () => {
  const authorUid = uid('visibility-author');
  const readerUid = uid('visibility-reader');
  await Promise.all([seedMember(authorUid), seedMember(readerUid)]);
  const draft = await createDraft(authorUid, 'create-block-policy');
  await publish(authorUid, draft.postId, 15);
  await db.doc(`userBlocks/${readerUid}/blocked/${authorUid}`).set({
    ownerUid: readerUid,
    targetUid: authorUid,
  });

  await assert.rejects(readCommunityPost(await call(readerUid, { postId: draft.postId }), db), {
    code: 'not-found',
    message: 'This community post is unavailable.',
  });
});

test('restricted or unavailable accounts cannot publish or read, and unavailable authors are hidden', async () => {
  const authorUid = uid('restricted-author');
  const readerUid = uid('restricted-reader');
  const deletedUid = uid('deleted-author');
  await Promise.all([seedMember(authorUid), seedMember(readerUid), seedMember(deletedUid, 'deleted')]);

  await assert.rejects(createDraft(deletedUid, 'deleted'), { code: 'failed-precondition' });
  const draft = await createDraft(authorUid, 'create-restricted');
  await publish(authorUid, draft.postId, 21);

  await db.doc(`userRestrictions/${readerUid}`).set({
    uid: readerUid,
    activeScopes: {
      FULL_ACCOUNT: { expiresAt: null },
    },
  });
  await assert.rejects(readCommunityPost(await call(readerUid, { postId: draft.postId }), db), {
    code: 'failed-precondition',
  });
  await assert.rejects(createDraft(readerUid, 'restricted'), { code: 'failed-precondition' });
  await db.doc(`userRestrictions/${readerUid}`).delete();

  await db.doc(`users/${authorUid}`).update({ accountStatus: 'suspended' });
  await assert.rejects(readCommunityPost(await call(readerUid, { postId: draft.postId }), db), {
    code: 'not-found',
  });
  await db.doc(`users/${authorUid}`).update({ accountStatus: 'active' });
  await db.doc(`userRestrictions/${authorUid}`).set({
    uid: authorUid,
    activeScopes: {
      FULL_ACCOUNT: { expiresAt: Timestamp.fromMillis(Date.now() + 60_000) },
    },
  });
  await assert.rejects(readCommunityPost(await call(readerUid, { postId: draft.postId }), db), {
    code: 'not-found',
  });
  await db.doc(`userRestrictions/${authorUid}`).delete();
  await getAuth(app).updateUser(authorUid, { emailVerified: false });
  await assert.rejects(readCommunityPost(await call(readerUid, { postId: draft.postId }), db), {
    code: 'not-found',
  });
  await getAuth(app).updateUser(authorUid, { emailVerified: true });
  await db.doc(`users/${authorUid}`).update({ accountStatus: 'active' });
  await assert.doesNotReject(readCommunityPost(await call(readerUid, { postId: draft.postId }), db));
  await db.doc(`users/${authorUid}`).update({ accountStatus: 'deleted' });
  await assert.rejects(readCommunityPost(await call(readerUid, { postId: draft.postId }), db), {
    code: 'not-found',
  });
});

test('all post mutations are capped at six per rolling day', async () => {
  const authorUid = uid('rate-limited-author');
  await seedMember(authorUid);
  for (let index = 1; index <= 6; index += 1) {
    await createDraft(authorUid, 'create-rate', index);
  }
  await assert.rejects(createDraft(authorUid, 'create-rate', 7), {
    code: 'resource-exhausted',
  });
  const state = (await db.doc(`communityRateLimits/${digest(authorUid)}`).get()).data();
  assert.equal(state.mutationTimestamps.length, 6);
  assert.equal(state.firstPublishTimestamps.length, 0);
});

test('first publishes are capped at three and concurrent attempts cannot exceed the limit', async () => {
  const otherUid = uid('concurrent-rate-author');
  await seedMember(otherUid);
  const postIds = await Promise.all(Array.from({ length: 7 }, (_, index) =>
    seedDraft(otherUid, index + 1)));
  const attempts = await Promise.allSettled(postIds.map(async (postId, index) =>
    publish(otherUid, postId, 50 + index)));
  assert.equal(attempts.filter((attempt) => attempt.status === 'fulfilled').length, 3);
  assert.equal(attempts.filter((attempt) => attempt.status === 'rejected'
    && attempt.reason.code === 'resource-exhausted').length, 4);
  const state = (await db.doc(`communityRateLimits/${digest(otherUid)}`).get()).data();
  assert.equal(state.mutationTimestamps.length, 3);
  assert.equal(state.firstPublishTimestamps.length, 3);
});

test('owner pagination is bounded and cursor is private to the author; deletion revokes normal reads', async () => {
  const authorUid = uid('pagination-author');
  const outsiderUid = uid('pagination-outsider');
  await Promise.all([seedMember(authorUid), seedMember(outsiderUid)]);
  const first = await createDraft(authorUid, 'create-page', 1);
  const second = await createDraft(authorUid, 'create-page', 2);

  const page = await listMemberPosts(await call(authorUid, { cursor: null }), db);
  assert.equal(page.items.length, 2);
  assert.equal(page.hasMore, false);
  await assert.rejects(listMemberPosts(await call(outsiderUid, { cursor: first.postId }), db), {
    code: 'invalid-argument',
  });

  await publish(authorUid, second.postId, 61);
  const deleted = await deletePost(await call(authorUid, {
    postId: second.postId,
    idempotencyKey: key('delete'),
  }), db);
  assert.equal(deleted.status, 'deleted');
  assert.equal(deleted.body, '');
  await assert.rejects(readCommunityPost(await call(outsiderUid, { postId: second.postId }), db), {
    code: 'not-found',
  });
});

test('owner pages return at most ten posts and continue without duplicates', async () => {
  const authorUid = uid('bounded-pagination-author');
  await seedMember(authorUid);
  await Promise.all(Array.from({ length: 11 }, (_, index) =>
    seedDraft(authorUid, index + 1)));

  const firstPage = await listMemberPosts(await call(authorUid, { cursor: null }), db);
  assert.equal(firstPage.items.length, 10);
  assert.equal(firstPage.hasMore, true);
  assert.ok(firstPage.nextCursor);
  const secondPage = await listMemberPosts(await call(authorUid, { cursor: firstPage.nextCursor }), db);
  assert.equal(secondPage.items.length, 1);
  assert.equal(secondPage.hasMore, false);
  assert.equal(secondPage.nextCursor, null);
  assert.equal(new Set([...firstPage.items, ...secondPage.items].map((post) => post.postId)).size, 11);
});

test('malformed post document shapes fail closed during owner reads', async () => {
  const authorUid = uid('malformed-post-author');
  await seedMember(authorUid);
  const postId = await seedDraft(authorUid, 1);
  await db.doc(`communityPosts/${postId}`).update({ moderationStatus: 'approved' });

  await assert.rejects(listMemberPosts(await call(authorUid, { cursor: null }), db), {
    code: 'failed-precondition',
  });
});

test('deletion preserves body only while the existing moderation case has a legal hold', async () => {
  const authorUid = uid('legal-hold-author');
  const readerUid = uid('legal-hold-reader');
  await Promise.all([seedMember(authorUid), seedMember(readerUid)]);
  const draft = await createDraft(authorUid, 'create-legal-hold');
  await publish(authorUid, draft.postId, 71);
  const caseId = digest(`case\0communityPost\0${draft.postId}`);
  await db.doc(`moderationCases/${caseId}`).set({ legalHold: true });

  const deleted = await deletePost(await call(authorUid, {
    postId: draft.postId,
    idempotencyKey: key('delete-legal-hold'),
  }), db);
  assert.equal(deleted.status, 'deleted');
  assert.equal(deleted.body, '');
  const stored = (await db.doc(`communityPosts/${draft.postId}`).get()).data();
  assert.equal(stored?.['body'], 'A useful travel note.');
  assert.equal(stored?.['audience'], 'private');
  await assert.rejects(readCommunityPost(await call(readerUid, { postId: draft.postId }), db), {
    code: 'not-found',
  });
});
