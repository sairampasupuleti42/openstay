import { createHash } from 'node:crypto';
import {
  Timestamp,
} from 'firebase-admin/firestore';
import {
  CallableRequest,
  HttpsError,
  onCall,
} from 'firebase-functions/v2/https';
import { enforceAppCheck } from '../app-check.js';
import { getTargetFirestore } from '../firestore-db.js';
import { readBlockRelationship } from '../trust/blocking.js';
import { isSafePublicText } from '../hosting/public-listings.js';
import {
  assertEligible,
  summaryHasActiveRestriction,
} from '../trust-safety/policy.js';
import { hasVerifiedEmail } from './eligibility.js';

const callableOptions = {
  region: 'us-central1',
  enforceAppCheck,
};
const idPattern = /^[a-f0-9]{64}$/;
const idempotencyPattern = /^[A-Za-z0-9_-]{16,128}$/;
const pageSize = 10;
const maxBodyBytes = 2048;
const mutationWindowMs = 24 * 60 * 60 * 1000;
const maxMutationsPerWindow = 6;
const maxPublishesPerWindow = 3;
const audienceConsentVersion = 'community-audience-v1';
const unsafePublicTextMessage =
  'Remove contact details, exact addresses, and coordinates before publishing.';
const postFields = new Set([
  'authorUid',
  'body',
  'audience',
  'status',
  'createdAt',
  'updatedAt',
  'publishedAt',
  'firstPublishedAt',
  'audienceConsentAt',
  'audienceConsentVersion',
  'reactionCount',
  'commentCount',
  'moderationDecisionId',
]);
const requiredPostFields = new Set([...postFields].filter((field) =>
  field !== 'reactionCount'
  && field !== 'commentCount'
  && field !== 'moderationDecisionId'));

export const createCommunityPostDraft = onCall(callableOptions, (request) =>
  createPostDraft(request, getTargetFirestore()));
export const updateCommunityPostDraft = onCall(callableOptions, (request) =>
  updatePostDraft(request, getTargetFirestore()));
export const publishCommunityPost = onCall(callableOptions, (request) =>
  publishPost(request, getTargetFirestore()));
export const unpublishCommunityPost = onCall(callableOptions, (request) =>
  unpublishPost(request, getTargetFirestore()));
export const deleteCommunityPost = onCall(callableOptions, (request) =>
  deletePost(request, getTargetFirestore()));
export const getCommunityPost = onCall(callableOptions, (request) =>
  readCommunityPost(request, getTargetFirestore()));
export const listMyCommunityPosts = onCall(callableOptions, (request) =>
  listMemberPosts(request, getTargetFirestore()));

type PostStatus = 'draft' | 'published' | 'deleted' | 'moderation_removed';
type PostAudience = 'private' | 'community';

interface CommunityPostData extends FirebaseFirestore.DocumentData {
  authorUid: string;
  body: string;
  audience: PostAudience;
  status: PostStatus;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  publishedAt: Timestamp | null;
  firstPublishedAt: Timestamp | null;
  audienceConsentAt: Timestamp | null;
  audienceConsentVersion: string | null;
  reactionCount: number;
  commentCount: number;
}

interface MutationPlan {
  data: CommunityPostData;
  commit?: (transaction: FirebaseFirestore.Transaction) => void;
  isFirstPublish?: boolean;
}

function caller(request: CallableRequest<unknown>): string {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to continue.');
  if (request.auth?.token.email_verified !== true) {
    throw new HttpsError('failed-precondition', 'Verify your email before continuing.');
  }
  return uid;
}

function inputObject(data: unknown, fields: string[]): Record<string, unknown> {
  if (!data || typeof data !== 'object' || Array.isArray(data)
      || Object.keys(data).some((key) => !fields.includes(key))) {
    throw new HttpsError('invalid-argument', 'The community post request is invalid.');
  }
  return data as Record<string, unknown>;
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function text(value: unknown): value is string {
  return typeof value === 'string'
    && value.trim().length > 0
    && Buffer.byteLength(value.trim(), 'utf8') <= maxBodyBytes;
}

function postIdValue(value: unknown): value is string {
  return typeof value === 'string' && idPattern.test(value);
}

function idempotencyKey(value: unknown): value is string {
  return typeof value === 'string' && idempotencyPattern.test(value);
}

function timestampValue(value: unknown): value is Timestamp {
  return value instanceof Timestamp;
}

function validatePost(
  postId: string,
  data: FirebaseFirestore.DocumentData | undefined,
): CommunityPostData {
  if (!data
      || [...requiredPostFields].some((field) => !(field in data))
      || Object.keys(data).some((field) => !postFields.has(field))
      || typeof data['authorUid'] !== 'string'
      || !/^[^/]{1,128}$/.test(data['authorUid'])
      || typeof data['body'] !== 'string'
      || Buffer.byteLength(data['body'], 'utf8') > maxBodyBytes
      || !['private', 'community'].includes(String(data['audience']))
      || !['draft', 'published', 'deleted', 'moderation_removed'].includes(String(data['status']))
      || !timestampValue(data['createdAt'])
      || !timestampValue(data['updatedAt'])
      || data['createdAt'].toMillis() > data['updatedAt'].toMillis()
      || (data['publishedAt'] !== null && !timestampValue(data['publishedAt']))
      || (data['firstPublishedAt'] !== null && !timestampValue(data['firstPublishedAt']))
      || (data['audienceConsentAt'] !== null && !timestampValue(data['audienceConsentAt']))
      || (data['audienceConsentVersion'] !== null
        && typeof data['audienceConsentVersion'] !== 'string')
      || (data['reactionCount'] !== undefined
        && (!Number.isInteger(data['reactionCount']) || data['reactionCount'] < 0))
      || (data['commentCount'] !== undefined
        && (!Number.isInteger(data['commentCount']) || data['commentCount'] < 0))
      || (data['moderationDecisionId'] !== undefined
        && data['moderationDecisionId'] !== null
        && (typeof data['moderationDecisionId'] !== 'string'
          || !idPattern.test(data['moderationDecisionId'])))) {
    throw new HttpsError('failed-precondition', 'This community post requires attention.');
  }
  const status = data['status'] as PostStatus;
  const audience = data['audience'] as PostAudience;
  const lifecycleFieldsAreValid = status === 'published'
    ? audience === 'community'
      && timestampValue(data['publishedAt'])
      && timestampValue(data['firstPublishedAt'])
      && timestampValue(data['audienceConsentAt'])
      && data['audienceConsentVersion'] === audienceConsentVersion
      && data['body'].trim().length > 0
    : audience === 'private'
      && data['publishedAt'] === null
      && data['audienceConsentAt'] === null
      && data['audienceConsentVersion'] === null
      && (status === 'deleted' || data['body'].trim().length > 0);
  if (!lifecycleFieldsAreValid) {
    throw new HttpsError('failed-precondition', 'This community post requires attention.');
  }
  return {
    postId,
    authorUid: data['authorUid'],
    body: data['body'],
    audience,
    status,
    createdAt: data['createdAt'],
    updatedAt: data['updatedAt'],
    publishedAt: data['publishedAt'],
    firstPublishedAt: data['firstPublishedAt'],
    audienceConsentAt: data['audienceConsentAt'],
    audienceConsentVersion: data['audienceConsentVersion'],
    reactionCount: (data['reactionCount'] as number | undefined) ?? 0,
    commentCount: (data['commentCount'] as number | undefined) ?? 0,
  };
}

function ownerPostResponse(post: CommunityPostData) {
  return {
    postId: post.postId,
    body: post.status === 'deleted' ? '' : post.body,
    status: post.status,
    audience: post.audience,
    createdAt: post.createdAt.toDate().toISOString(),
    updatedAt: post.updatedAt.toDate().toISOString(),
    publishedAt: post.publishedAt?.toDate().toISOString() ?? null,
  };
}

function operationReference(
  db: FirebaseFirestore.Firestore,
  uid: string,
  action: string,
  key: string,
) {
  return db.doc(`communityPostOperations/${digest(`${uid}\0${action}\0${key}`)}`);
}

function rateReference(db: FirebaseFirestore.Firestore, uid: string) {
  return db.doc(`communityRateLimits/${digest(uid)}`);
}

function readRateTimestamps(
  value: unknown,
  maximum: number,
  now: Timestamp,
): Timestamp[] {
  if (!Array.isArray(value) || value.length > maximum
      || !value.every((item) => item instanceof Timestamp
        && item.toMillis() <= now.toMillis())) {
    throw new HttpsError('failed-precondition', 'The community rate limit state requires attention.');
  }
  const cutoff = now.toMillis() - mutationWindowMs;
  return value.filter((item: Timestamp) => item.toMillis() > cutoff);
}

function nextRateState(
  snapshot: FirebaseFirestore.DocumentSnapshot,
  uid: string,
  now: Timestamp,
  isFirstPublish: boolean,
) {
  const data = snapshot.data();
  if (snapshot.exists
      && (!Array.isArray(data?.['mutationTimestamps'])
        || !Array.isArray(data?.['firstPublishTimestamps']))) {
    throw new HttpsError('failed-precondition', 'The community rate limit state requires attention.');
  }
  const mutations = readRateTimestamps(data?.['mutationTimestamps'] ?? [], maxMutationsPerWindow, now);
  const publishes = readRateTimestamps(
    data?.['firstPublishTimestamps'] ?? [],
    maxPublishesPerWindow,
    now,
  );
  if (mutations.length >= maxMutationsPerWindow) {
    throw new HttpsError('resource-exhausted', 'You have reached the community posting limit. Try again later.');
  }
  if (isFirstPublish && publishes.length >= maxPublishesPerWindow) {
    throw new HttpsError('resource-exhausted', 'You have reached the community publishing limit. Try again later.');
  }
  return {
    uidDigest: digest(uid),
    mutationTimestamps: [...mutations, now],
    firstPublishTimestamps: isFirstPublish ? [...publishes, now] : publishes,
    updatedAt: now,
    retentionAt: Timestamp.fromMillis(now.toMillis() + mutationWindowMs),
  };
}

async function runMutation(
  uid: string,
  db: FirebaseFirestore.Firestore,
  action: string,
  postId: string,
  key: string,
  inputFingerprint: string,
  plan: (
    transaction: FirebaseFirestore.Transaction,
    postRef: FirebaseFirestore.DocumentReference,
    current: CommunityPostData | null,
    now: Timestamp,
  ) => Promise<MutationPlan>,
) {
  const postRef = db.doc(`communityPosts/${postId}`);
  const operationRef = operationReference(db, uid, action, key);
  const rateRef = rateReference(db, uid);
  const uidDigest = digest(uid);
  return db.runTransaction(async (transaction) => {
    await assertEligible(transaction, db, uid, 'FULL_ACCOUNT');
    const [operationSnapshot, postSnapshot, rateSnapshot] = await Promise.all([
      transaction.get(operationRef),
      transaction.get(postRef),
      transaction.get(rateRef),
    ]);
    const now = Timestamp.now();
    const operation = operationSnapshot.data();
    if (operationSnapshot.exists
        && timestampValue(operation?.['retentionAt'])
        && operation['retentionAt'].toMillis() > now.toMillis()) {
      if (operation?.['uidDigest'] !== uidDigest
          || operation?.['action'] !== action
          || operation?.['postId'] !== postId
          || operation?.['inputFingerprint'] !== inputFingerprint) {
        throw new HttpsError('already-exists', 'This operation key was used for different details.');
      }
      if (!postSnapshot.exists) {
        throw new HttpsError('not-found', 'This community post is unavailable.');
      }
      const saved = validatePost(postId, postSnapshot.data());
      if (saved.authorUid !== uid) {
        throw new HttpsError('not-found', 'This community post is unavailable.');
      }
      return ownerPostResponse(saved);
    }

    const current = postSnapshot.exists
      ? validatePost(postId, postSnapshot.data())
      : null;
    if (current && current.authorUid !== uid) {
      throw new HttpsError('not-found', 'This community post is unavailable.');
    }
    const result = await plan(transaction, postRef, current, now);
    if (!result.commit) return ownerPostResponse(result.data);

    const rateState = nextRateState(rateSnapshot, uid, now, result.isFirstPublish === true);
    result.commit(transaction);
    transaction.set(operationRef, {
      uidDigest,
      action,
      postId,
      inputFingerprint,
      createdAt: now,
      retentionAt: Timestamp.fromMillis(now.toMillis() + mutationWindowMs),
    });
    transaction.set(rateRef, rateState);
    return ownerPostResponse(result.data);
  });
}

export async function createPostDraft(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = caller(request);
  const input = inputObject(request.data, ['body', 'idempotencyKey']);
  const body = typeof input['body'] === 'string' ? input['body'].trim() : '';
  const key = input['idempotencyKey'];
  if (!text(body) || !idempotencyKey(key)) {
    throw new HttpsError('invalid-argument', 'The draft details are invalid.');
  }
  const postId = digest(`community-post\0${uid}\0${key}`);
  const inputFingerprint = digest(JSON.stringify({ body }));
  return runMutation(uid, db, 'create', postId, key, inputFingerprint,
    async (_transaction, _postRef, current, now) => {
      if (current) {
        if (current.authorUid !== uid || current.body !== body
            || ['deleted', 'moderation_removed'].includes(current.status)) {
          throw new HttpsError('already-exists', 'This operation key was used for different details.');
        }
        return { data: current };
      }
      const data: CommunityPostData = {
        authorUid: uid,
        body,
        audience: 'private',
        status: 'draft',
        createdAt: now,
        updatedAt: now,
        publishedAt: null,
        firstPublishedAt: null,
        audienceConsentAt: null,
        audienceConsentVersion: null,
        reactionCount: 0,
        commentCount: 0,
        postId,
      };
      return {
        data,
        commit: (transaction) => transaction.create(_postRef, {
          authorUid: uid,
          body,
          audience: 'private',
          status: 'draft',
          createdAt: now,
          updatedAt: now,
          publishedAt: null,
          firstPublishedAt: null,
          audienceConsentAt: null,
          audienceConsentVersion: null,
          reactionCount: 0,
          commentCount: 0,
        }),
      };
    });
}

export async function updatePostDraft(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = caller(request);
  const input = inputObject(request.data, ['postId', 'body', 'idempotencyKey']);
  const { postId, idempotencyKey: key } = input;
  const body = typeof input['body'] === 'string' ? input['body'].trim() : '';
  if (!postIdValue(postId) || !text(body) || !idempotencyKey(key)) {
    throw new HttpsError('invalid-argument', 'The draft details are invalid.');
  }
  const inputFingerprint = digest(JSON.stringify({ body }));
  return runMutation(uid, db, 'edit', postId, key, inputFingerprint,
    async (_transaction, postRef, current, now) => {
      if (!current || ['deleted', 'moderation_removed'].includes(current.status)) {
        throw new HttpsError('not-found', 'This community post is unavailable.');
      }
      if (current.status === 'published' && !isSafePublicText(body)) {
        throw new HttpsError('invalid-argument', unsafePublicTextMessage);
      }
      if (current.body === body) return { data: current };
      const data = { ...current, body, updatedAt: now };
      return {
        data,
        commit: (transaction) => transaction.update(postRef, { body, updatedAt: now }),
      };
    });
}

export async function publishPost(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = caller(request);
  const input = inputObject(request.data, ['postId', 'confirmed', 'idempotencyKey']);
  const { postId, confirmed, idempotencyKey: key } = input;
  if (!postIdValue(postId) || confirmed !== true || !idempotencyKey(key)) {
    throw new HttpsError('invalid-argument', 'Confirm community publishing to continue.');
  }
  const inputFingerprint = digest(JSON.stringify({ confirmed: true }));
  return runMutation(uid, db, 'publish', postId, key, inputFingerprint,
    async (_transaction, postRef, current, now) => {
      if (!current || ['deleted', 'moderation_removed'].includes(current.status)) {
        throw new HttpsError('not-found', 'This community draft is unavailable.');
      }
      if (!isSafePublicText(current.body)) {
        throw new HttpsError('invalid-argument', unsafePublicTextMessage);
      }
      if (current.status === 'published' && current.audience === 'community') {
        return { data: current };
      }
      if (current.status !== 'draft' || current.audience !== 'private') {
        throw new HttpsError('failed-precondition', 'This community post cannot be published.');
      }
      const data: CommunityPostData = {
        ...current,
        audience: 'community',
        status: 'published',
        publishedAt: now,
        firstPublishedAt: current.firstPublishedAt ?? now,
        updatedAt: now,
        audienceConsentAt: now,
        audienceConsentVersion,
      };
      return {
        data,
        isFirstPublish: current.firstPublishedAt === null,
        commit: (transaction) => transaction.update(postRef, {
          audience: 'community',
          status: 'published',
          publishedAt: now,
          firstPublishedAt: current.firstPublishedAt ?? now,
          updatedAt: now,
          audienceConsentAt: now,
          audienceConsentVersion,
        }),
      };
    });
}

export async function unpublishPost(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = caller(request);
  const input = inputObject(request.data, ['postId', 'idempotencyKey']);
  const { postId, idempotencyKey: key } = input;
  if (!postIdValue(postId) || !idempotencyKey(key)) {
    throw new HttpsError('invalid-argument', 'The community post request is invalid.');
  }
  return runMutation(uid, db, 'unpublish', postId, key, digest('unpublish'),
    async (_transaction, postRef, current, now) => {
      if (!current || ['deleted', 'moderation_removed'].includes(current.status)) {
        throw new HttpsError('not-found', 'This community post is unavailable.');
      }
      if (current.status === 'draft' && current.audience === 'private') {
        return { data: current };
      }
      const data: CommunityPostData = {
        ...current,
        audience: 'private',
        status: 'draft',
        publishedAt: null,
        firstPublishedAt: current.firstPublishedAt,
        updatedAt: now,
        audienceConsentAt: null,
        audienceConsentVersion: null,
      };
      return {
        data,
        commit: (transaction) => transaction.update(postRef, {
          audience: 'private',
          status: 'draft',
          publishedAt: null,
          firstPublishedAt: current.firstPublishedAt,
          updatedAt: now,
          audienceConsentAt: null,
          audienceConsentVersion: null,
        }),
      };
    });
}

export async function deletePost(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = caller(request);
  const input = inputObject(request.data, ['postId', 'idempotencyKey']);
  const { postId, idempotencyKey: key } = input;
  if (!postIdValue(postId) || !idempotencyKey(key)) {
    throw new HttpsError('invalid-argument', 'The community post request is invalid.');
  }
  return runMutation(uid, db, 'delete', postId, key, digest('delete'),
    async (transaction, postRef, current, now) => {
      if (!current) throw new HttpsError('not-found', 'This community post is unavailable.');
      if (current.status === 'deleted') return { data: current };
      const caseId = digest(`case\0communityPost\0${postId}`);
      const moderationCase = await transaction.get(db.doc(`moderationCases/${caseId}`));
      const decisionId = current.moderationDecisionId;
      const pendingAppeal = current.status === 'moderation_removed'
        && typeof decisionId === 'string'
        ? await transaction.get(db.doc(
          `appeals/${digest(`appeal\0${uid}\0${decisionId}`)}`,
        ))
        : null;
      if (['submitted', 'under_review'].includes(
        String(pendingAppeal?.data()?.['status']),
      )) {
        throw new HttpsError('failed-precondition', 'This post cannot be deleted while its appeal is under review.');
      }
      const retainForLegalHold = moderationCase.data()?.['legalHold'] === true;
      const data: CommunityPostData = {
        ...current,
        body: retainForLegalHold ? current.body : '',
        audience: 'private',
        status: 'deleted',
        publishedAt: null,
        firstPublishedAt: current.firstPublishedAt,
        updatedAt: now,
        audienceConsentAt: null,
        audienceConsentVersion: null,
      };
      return {
        data,
        commit: (transaction) => transaction.update(postRef, {
          ...(retainForLegalHold ? {} : { body: '' }),
          audience: 'private',
          status: 'deleted',
          publishedAt: null,
          firstPublishedAt: current.firstPublishedAt,
          updatedAt: now,
          audienceConsentAt: null,
          audienceConsentVersion: null,
        }),
      };
    });
}

export async function readCommunityPost(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = caller(request);
  const input = inputObject(request.data, ['postId']);
  const postId = input['postId'];
  if (!postIdValue(postId)) {
    throw new HttpsError('invalid-argument', 'The community post ID is invalid.');
  }
  return db.runTransaction(async (transaction) => {
    await assertEligible(transaction, db, uid, 'FULL_ACCOUNT');
    const postSnapshot = await transaction.get(db.doc(`communityPosts/${postId}`));
    const data = postSnapshot.data();
    if (!data || data['status'] !== 'published' || data['audience'] !== 'community'
        || typeof data['authorUid'] !== 'string') {
      throw new HttpsError('not-found', 'This community post is unavailable.');
    }
    const [author, authorRestrictions] = await Promise.all([
      transaction.get(db.doc(`users/${data['authorUid']}`)),
      transaction.get(db.doc(`userRestrictions/${data['authorUid']}`)),
    ]);
    if (author.data()?.['accountStatus'] !== 'active'
        || summaryHasActiveRestriction(authorRestrictions.data(), data['authorUid'], 'FULL_ACCOUNT')
        || !(await hasVerifiedEmail(data['authorUid']))) {
      throw new HttpsError('not-found', 'This community post is unavailable.');
    }
    if ((await readBlockRelationship(transaction, db, uid, data['authorUid'])).blocked) {
      throw new HttpsError('not-found', 'This community post is unavailable.');
    }
    const post = validatePost(postId, data);
    if (!isSafePublicText(post.body)) {
      throw new HttpsError('not-found', 'This community post is unavailable.');
    }
    const displayName = author.data()?.['displayName'];
    const username = author.data()?.['username'];
    if (typeof displayName !== 'string' || displayName.trim().length === 0
        || displayName.length > 100 || !isSafePublicText(displayName.trim())
        || typeof username !== 'string' || !/^[a-z0-9_]{3,20}$/.test(username)) {
      throw new HttpsError('not-found', 'This community post is unavailable.');
    }
    return {
      postId,
      body: post.body,
      status: 'published' as const,
      audience: 'community' as const,
      author: { displayName: displayName.trim(), username },
      createdAt: post.createdAt.toDate().toISOString(),
      updatedAt: post.updatedAt.toDate().toISOString(),
      publishedAt: post.publishedAt?.toDate().toISOString() ?? null,
    };
  });
}

export async function listMemberPosts(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = caller(request);
  const input = inputObject(request.data, ['cursor']);
  const cursor = input['cursor'];
  if (cursor !== null && !postIdValue(cursor)) {
    throw new HttpsError('invalid-argument', 'The community post cursor is invalid.');
  }
  return db.runTransaction(async (transaction) => {
    await assertEligible(transaction, db, uid, 'FULL_ACCOUNT');
    const posts = db.collection('communityPosts')
      .where('authorUid', '==', uid)
      .orderBy('createdAt', 'desc')
      .limit(pageSize + 1);
    let query = posts;
    if (typeof cursor === 'string') {
      const cursorRef = db.doc(`communityPosts/${cursor}`);
      const cursorSnapshot = await transaction.get(cursorRef);
      if (!cursorSnapshot.exists || cursorSnapshot.data()?.['authorUid'] !== uid
          || !timestampValue(cursorSnapshot.data()?.['createdAt'])) {
        throw new HttpsError('invalid-argument', 'The community post cursor is invalid.');
      }
      query = posts.startAfter(cursorSnapshot);
    }
    const snapshot = await transaction.get(query);
    const hasMore = snapshot.docs.length > pageSize;
    const docs = snapshot.docs.slice(0, pageSize);
    const items = docs.map((doc) => ownerPostResponse(validatePost(doc.id, doc.data())));
    return {
      items,
      hasMore,
      nextCursor: hasMore ? docs[docs.length - 1]?.id ?? null : null,
    };
  });
}
