import { createHash } from 'node:crypto';
import { FieldPath, Timestamp } from 'firebase-admin/firestore';
import { CallableRequest, HttpsError, onCall } from 'firebase-functions/v2/https';
import { enforceAppCheck } from '../app-check.js';
import { getTargetFirestore } from '../firestore-db.js';
import { assertEligible } from '../trust-safety/policy.js';
import { readDiscoveryConsent } from '../trust-safety/discovery.js';
import { readEligibleMember, readNotificationPreferences, validatePublishedParent } from '../community/engagement.js';
import { readBlockRelationship } from '../trust/blocking.js';
import { canExportConversation } from '../hosting/conversations.js';
import { projectCompletion } from '../hosting/stay-completion.js';
import { reviewRetentionHistoryAuditId } from '../trust-safety/review-moderation.js';

const pageSize = 10;
const pageByteLimit = 512 * 1024;
const categories = {
  posts: { collection: 'communityPosts', owner: 'authorUid', fields: ['body', 'status', 'audience', 'createdAt', 'updatedAt', 'publishedAt'] },
  comments: { collection: 'comments', owner: 'authorUid', group: true, fields: ['body', 'status', 'createdAt', 'updatedAt'] },
  reactions: { collection: 'reactions', owner: 'memberUid', group: true, fields: ['createdAt'] },
  follows: { collection: 'following', fields: ['createdAt'] },
  notifications: { collection: 'notifications', owner: 'recipientUid', fields: ['type', 'read', 'createdAt'] },
  listings: { collection: 'listings', owner: 'hostUid', fields: ['title', 'description', 'accommodationType', 'country', 'city', 'region', 'areaDescription', 'guestCapacity', 'bedrooms', 'beds', 'bathrooms', 'amenities', 'houseRules', 'status', 'createdAt', 'updatedAt', 'publishedAt', 'pausedAt', 'archivedAt'] },
  travel: { collection: 'hostingRequests', owner: 'travellerUid', fields: ['listingId', 'startDate', 'endDate', 'guestCount', 'introductoryMessage', 'status', 'createdAt', 'updatedAt'] },
  hosting: { collection: 'hostingRequests', owner: 'hostUid', fields: ['listingId', 'startDate', 'endDate', 'guestCount', 'status', 'createdAt', 'updatedAt'] },
  reviews: { collection: 'stayReviews', owner: 'authorUid', fields: ['requestId', 'rating', 'text', 'status', 'createdAt', 'publishedAt'] },
  conversations: { collection: 'conversations', owner: 'participantUids', array: true, fields: ['listingId', 'createdAt', 'updatedAt'] },
  messages: { collection: 'messages', owner: 'senderUid', group: true, fields: ['text', 'createdAt', 'deletedAt'] },
} as const;
type Category = keyof typeof categories;

function createAppealId(uid: string, decisionActionId: string): string {
  return createHash('sha256').update(`appeal\0${uid}\0${decisionActionId}`).digest('hex');
}

function reviewCaseId(reviewId: string): string {
  return createHash('sha256').update(`case\0stayReview\0${reviewId}`).digest('hex');
}

export const getMyDataExportPage = onCall(
  { region: 'us-central1', enforceAppCheck },
  (request) => readDataExportPage(request, getTargetFirestore()),
);

function select(data: FirebaseFirestore.DocumentData | undefined, fields: readonly string[]) {
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    const value = data?.[field];
    if (value !== undefined) result[field] = value instanceof Timestamp ? value.toDate().toISOString() : value;
  }
  return result;
}

export async function readDataExportPage(request: CallableRequest<unknown>, db: FirebaseFirestore.Firestore) {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to export your data.');
  if (request.auth?.token.email_verified !== true) {
    throw new HttpsError('failed-precondition', 'Verify your email before exporting your data.');
  }
  const input = request.data;
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).some((key) => !['category', 'cursor'].includes(key))) {
    throw new HttpsError('invalid-argument', 'The export request is invalid.');
  }
  const { category, cursor } = input as Record<string, unknown>;
  if (typeof category !== 'string' || (category !== 'account' && !Object.hasOwn(categories, category))
      || (cursor !== null && cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 1500))) {
    throw new HttpsError('invalid-argument', 'The export page is invalid.');
  }
  if (category === 'account') {
    if (cursor != null) throw new HttpsError('invalid-argument', 'The export page is invalid.');
    const account = await db.runTransaction(async (tx) => {
      await assertEligible(tx, db, uid, 'FULL_ACCOUNT');
      const docs = await Promise.all([
        tx.get(db.doc(`users/${uid}`)), tx.get(db.doc(`userPrivate/${uid}`)),
        tx.get(db.doc(`hostProfiles/${uid}`)), tx.get(db.doc(`hostPrivate/${uid}`)),
        tx.get(db.doc(`accountLifecycle/${uid}`)),
      ]);
      return {
        profile: select(docs[0].data(), ['uid', 'displayName', 'username', 'photoURL', 'bio', 'country', 'city', 'languages', 'interests', 'roles', 'accountStatus', 'verificationStatus', 'createdAt', 'updatedAt']),
        privateProfile: select(docs[1].data(), ['phoneNumber', 'updatedAt']),
        hostProfile: select(docs[2].data(), ['displayName', 'introduction', 'languages', 'visibility', 'createdAt', 'updatedAt']),
        hostConsent: select(docs[3].data(), ['termsVersion', 'consentState', 'updatedAt']),
        lifecycle: select(docs[4].data(), ['deletionStatus', 'previousStatus', 'deletionRequestedAt', 'deletionScheduledAt', 'deactivatedAt', 'updatedAt']),
      };
    });
    const [discovery, notifications] = await Promise.all([
      readDiscoveryConsent({ ...request, data: {} }, db),
      readNotificationPreferences({ ...request, data: {} }, db),
    ]);
    return { items: [{ ...account, preferences: { discovery, notifications } }], nextCursor: null };
  }
  const config = categories[category as Category];
  return db.runTransaction(async (tx) => {
    await assertEligible(tx, db, uid, 'FULL_ACCOUNT');
    let query: FirebaseFirestore.Query;
    if (category === 'follows') {
      query = db.collection(`communityFollows/${uid}/following`);
    } else {
      query = 'group' in config
        ? db.collectionGroup(config.collection)
        : db.collection(config.collection);
      if (!('owner' in config)) throw new HttpsError('internal', 'The export category is invalid.');
      query = query.where(config.owner, 'array' in config ? 'array-contains' : '==', uid);
    }
    query = query.orderBy(FieldPath.documentId()).limit(pageSize + 1);
    if (typeof cursor === 'string') {
      const parts = cursor.split('/');
      const expected = category === 'follows' ? ['communityFollows', uid, 'following'] : null;
      const valid = expected
        ? parts.length === 4 && expected.every((part, index) => parts[index] === part)
        : 'group' in config
          ? parts.length === 4 && parts[0] === (category === 'messages' ? 'conversations' : 'communityPosts') && parts[2] === config.collection
          : parts.length === 2 && parts[0] === config.collection;
      if (!valid || parts.some((part) => !part)) {
        throw new HttpsError('invalid-argument', 'The export cursor is invalid.');
      }
      query = query.startAfter(db.doc(cursor));
    }
    const snapshot = await tx.get(query);
    const docs = snapshot.docs.slice(0, pageSize);
    const items: Record<string, unknown>[] = [];
    let consumed = 0;
    let bytes = 2;
    for (const doc of docs) {
      const data = doc.data();
      if (category === 'comments' && data['status'] !== 'active') { consumed++; continue; }
      if (category === 'comments' || category === 'reactions') {
        const postId = doc.ref.parent.parent?.id;
        if (!postId || !/^[a-f0-9]{64}$/.test(postId)) { consumed++; continue; }
        try {
          await validatePublishedParent(tx, db, postId, uid);
        } catch (error) {
          if (error instanceof HttpsError && (error.code === 'not-found' || error.code === 'permission-denied')) { consumed++; continue; }
          throw error;
        }
      }
      if (category === 'reviews') {
        const requestId = data['requestId'];
        if (!/^[a-f0-9]{64}$/.test(doc.id) || data['reviewId'] !== doc.id
            || typeof requestId !== 'string' || !/^[a-f0-9]{64}$/.test(requestId)
            || !['published', 'moderation_hidden'].includes(String(data['status']))) {
          consumed++; continue;
        }
        const stay = (await tx.get(db.doc(`hostingRequests/${requestId}`))).data();
        if (stay?.['requestId'] !== requestId
            || data['authorUid'] !== uid
            || (stay['hostUid'] !== uid && stay['travellerUid'] !== uid)) { consumed++; continue; }
      }
      if (category === 'conversations' || category === 'messages') {
        const conversationId = category === 'conversations' ? doc.id : doc.ref.parent.parent?.id;
        if (!conversationId || (category === 'messages' && data['conversationId'] !== conversationId)
            || !(await canExportConversation(tx, db, uid, conversationId))) {
          consumed++; continue;
        }
      }
      const item = select(data, config.fields);
      if (category === 'reviews') {
        const decisionId = data['moderationHistoryId'] ?? data['moderationDecisionId'];
        if (typeof decisionId === 'string' && /^[a-f0-9]{64}$/.test(decisionId)) {
          const appealId = createAppealId(uid, decisionId);
          const appeal = (await tx.get(db.doc(`appeals/${appealId}`))).data();
          if (appeal) {
            if (appeal['targetUid'] !== uid || appeal['decisionActionId'] !== decisionId
                || !['submitted', 'under_review', 'decided'].includes(String(appeal['status']))
                || (appeal['status'] === 'decided'
                  ? !['upheld', 'overturned'].includes(String(appeal['outcome']))
                    || !(appeal['decidedAt'] instanceof Timestamp)
                  : appeal['outcome'] != null)) {
              throw new HttpsError('failed-precondition', 'A review appeal requires attention.');
            }
            item['moderationAppeal'] = {
              status: appeal['status'],
              outcome: appeal['outcome'] ?? null,
              decisionReason: null,
              decidedAt: appeal['decidedAt'] instanceof Timestamp
                ? appeal['decidedAt'].toDate().toISOString()
                : null,
            };
          } else {
            const historyId = reviewRetentionHistoryAuditId(`appeals/${appealId}`);
            const history = (await tx.get(db.doc(`auditLogs/${historyId}`))).data();
            if (history) {
              if (history['auditId'] !== historyId
                  || history['action'] !== 'stay_review_appeal_retained'
                  || history['targetUid'] !== uid
                  || history['decisionActionId'] !== decisionId
                  || history['appealId'] !== appealId
                  || history['reviewCaseId'] !== reviewCaseId(doc.id)
                  || !['upheld', 'overturned'].includes(String(history['outcome']))
                  || !(history['decidedAt'] instanceof Timestamp)
                  || !(history['retentionAt'] instanceof Timestamp)) {
                throw new HttpsError('failed-precondition', 'A review appeal requires attention.');
              }
              if (history['retentionAt'].toMillis() > Date.now()) {
                item['moderationAppeal'] = {
                  status: 'decided',
                  outcome: history['outcome'],
                  decisionReason: null,
                  decidedAt: history['decidedAt'].toDate().toISOString(),
                };
              }
            }
          }
        }
      }
      if (category === 'travel' || category === 'hosting') {
        const hostUid = data['hostUid'];
        const travellerUid = data['travellerUid'];
        if (typeof hostUid !== 'string' || typeof travellerUid !== 'string' || hostUid === travellerUid
            || data['requestId'] !== doc.id) {
          throw new HttpsError('failed-precondition', 'A hosting request requires attention.');
        }

        item['completion'] = projectCompletion(data, uid, hostUid, travellerUid);
      }
      if (category === 'posts' && data['status'] === 'deleted') item['body'] = '';
      if (category === 'messages' && data['deletedAt'] != null) item['text'] = '';
      if (category === 'follows' && data['followerUid'] === uid && data['followedUid'] === doc.id) {
        const target = await readEligibleMember(tx, db, doc.id, true);
        const blocked = await readBlockRelationship(tx, db, uid, doc.id);
        if (target && !blocked.blocked) item['member'] = target;
      }
      if (['posts', 'listings', 'travel', 'hosting', 'reviews', 'conversations', 'messages'].includes(category)) item['id'] = doc.id;
      if (category === 'comments' || category === 'reactions') item['postId'] = doc.ref.parent.parent?.id;
      if (category === 'messages') item['conversationId'] = doc.ref.parent.parent?.id;
      const itemBytes = Buffer.byteLength(JSON.stringify(item), 'utf8') + 1;
      if (itemBytes + 2 > pageByteLimit) {
        throw new HttpsError('resource-exhausted', 'An export record exceeds the supported page size.');
      }
      if (bytes + itemBytes > pageByteLimit) break;
      bytes += itemBytes;
      items.push(item);
      consumed++;
    }
    return { items, nextCursor: consumed < snapshot.size ? docs[consumed - 1].ref.path : null };
  });
}
