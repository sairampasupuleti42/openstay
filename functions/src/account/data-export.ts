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

function isReviewAppealOutcome(value: unknown): value is 'upheld' | 'overturned' {
  return value === 'upheld' || value === 'overturned';
}

function validReviewCaseLink(
  caseId: string,
  reviewId: string,
  uid: string,
  data: FirebaseFirestore.DocumentData | undefined,
): boolean {
  return !!data
    && data['caseId'] === caseId
    && data['targetType'] === 'stayReview'
    && data['targetId'] === reviewId
    && data['targetUid'] === uid
    && data['reviewAuthorUid'] === uid
    && typeof data['reviewSubjectUid'] === 'string'
    && data['reviewSubjectUid'] !== uid
    && data['status'] === 'closed'
    && data['closedAt'] instanceof Timestamp
    && data['retentionAt'] instanceof Timestamp
    && typeof data['legalHold'] === 'boolean';
}

async function latestCompactReviewAppeal(
  transaction: FirebaseFirestore.Transaction,
  db: FirebaseFirestore.Firestore,
  uid: string,
  reviewId: string,
): Promise<{ id: string; data: FirebaseFirestore.DocumentData } | null> {
  const records = await transaction.get(db.collection('auditLogs')
    .where('targetUid', '==', uid)
    .where('action', '==', 'stay_review_appeal_retained')
    .where('reviewId', '==', reviewId)
    .limit(51));
  if (records.size > 50) {
    throw new HttpsError('resource-exhausted', 'This review has too much retained appeal history to export safely.');
  }
  const matching = records.docs.map((record) => {
    const data = record.data();
    const decisionId = data['decisionActionId'];
    const appealId: string | null =
      typeof decisionId === 'string' && /^[a-f0-9]{64}$/.test(decisionId)
      ? createAppealId(uid, decisionId)
      : null;
    const historyId = appealId
      ? reviewRetentionHistoryAuditId(`appeals/${appealId}`)
      : null;
    if (!appealId || !historyId || record.id !== historyId
        || data['auditId'] !== historyId || data['targetUid'] !== uid
        || data['reviewId'] !== reviewId
        || data['reviewCaseId'] !== reviewCaseId(reviewId)
        || data['appealId'] !== appealId
        || !isReviewAppealOutcome(data['outcome'])
        || !(data['decidedAt'] instanceof Timestamp)
        || !(data['retentionAt'] instanceof Timestamp)) {
      throw new HttpsError('failed-precondition', 'A review appeal requires attention.');
    }
    return { id: record.id, data };
  });
  matching.sort((left, right) =>
    right.data['decidedAt'].toMillis() - left.data['decidedAt'].toMillis());
  if (matching.length > 1
      && matching[0].data['decidedAt'].toMillis()
        === matching[1].data['decidedAt'].toMillis()) {
    throw new HttpsError('failed-precondition', 'A review appeal requires attention.');
  }
  return matching[0] ?? null;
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
    const reviewHistoryStage = category === 'reviews'
      && (cursor === 'reviewAppealHistory'
        || typeof cursor === 'string' && cursor.startsWith('auditLogs/'));
    let query: FirebaseFirestore.Query;
    if (reviewHistoryStage) {
      query = db.collection('auditLogs')
        .where('targetUid', '==', uid)
        .where('action', '==', 'stay_review_appeal_retained');
    } else if (category === 'follows') {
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
      const valid = category === 'reviews' && cursor === 'reviewAppealHistory'
        ? true
        : reviewHistoryStage
          ? parts.length === 2 && parts[0] === 'auditLogs'
          : expected
        ? parts.length === 4 && expected.every((part, index) => parts[index] === part)
        : 'group' in config
          ? parts.length === 4 && parts[0] === (category === 'messages' ? 'conversations' : 'communityPosts') && parts[2] === config.collection
          : parts.length === 2 && parts[0] === config.collection;
      if (!valid || cursor !== 'reviewAppealHistory' && parts.some((part) => !part)) {
        throw new HttpsError('invalid-argument', 'The export cursor is invalid.');
      }
      if (cursor !== 'reviewAppealHistory') query = query.startAfter(db.doc(cursor));
    }
    const snapshot = await tx.get(query);
    const docs = snapshot.docs.slice(0, pageSize);
    const items: Record<string, unknown>[] = [];
    let consumed = 0;
    let bytes = 2;
    for (const doc of docs) {
      const data = doc.data();
      if (reviewHistoryStage) {
        if (data['action'] !== 'stay_review_appeal_retained') {
          consumed++; continue;
        }
        const reviewId = data['reviewId'];
        if (typeof reviewId !== 'string' || !/^[a-f0-9]{64}$/.test(reviewId)) {
          consumed++; continue;
        }
        const caseId = reviewCaseId(reviewId);
        const latestHistory = await latestCompactReviewAppeal(tx, db, uid, reviewId);
        if (!latestHistory || latestHistory.id !== doc.id) {
          consumed++; continue;
        }
        const decisionId = data['decisionActionId'];
        const appealId: string | null =
          typeof decisionId === 'string' && /^[a-f0-9]{64}$/.test(decisionId)
          ? createAppealId(uid, decisionId)
          : null;
        const expectedHistoryId = appealId
          ? reviewRetentionHistoryAuditId(`appeals/${appealId}`)
          : null;
        if (!appealId || !expectedHistoryId
            || doc.id !== expectedHistoryId
            || data['auditId'] !== expectedHistoryId
            || data['targetUid'] !== uid
            || data['reviewCaseId'] !== caseId
            || data['appealId'] !== appealId
            || !isReviewAppealOutcome(data['outcome'])
            || !(data['decidedAt'] instanceof Timestamp)
            || !(data['retentionAt'] instanceof Timestamp)) {
          throw new HttpsError('failed-precondition', 'A review appeal requires attention.');
        }
        if ((await tx.get(db.doc(`stayReviews/${reviewId}`))).exists) {
          consumed++; continue;
        }
        const caseSnapshot = await tx.get(db.doc(`moderationCases/${caseId}`));
        const caseData = caseSnapshot.data();
        if (caseData && !validReviewCaseLink(caseId, reviewId, uid, caseData)) {
          throw new HttpsError('failed-precondition', 'A review appeal requires attention.');
        }
        if (caseData) {
          if (typeof caseData['decisionActionId'] !== 'string'
              || !/^[a-f0-9]{64}$/.test(caseData['decisionActionId'])) {
            throw new HttpsError('failed-precondition', 'A review appeal requires attention.');
          }
          if (caseData['decisionActionId'] !== decisionId) {
            consumed++; continue;
          }
          const currentAppeal: FirebaseFirestore.DocumentData | undefined =
            (await tx.get(db.doc(`appeals/${appealId}`))).data();
          if (currentAppeal && (currentAppeal['appealId'] !== appealId
              || currentAppeal['targetUid'] !== uid
              || currentAppeal['caseId'] !== caseId
              || currentAppeal['decisionActionId'] !== decisionId
              || currentAppeal['contentTargetType'] !== 'stayReview'
              || currentAppeal['contentTargetId'] !== reviewId
              || currentAppeal['status'] !== 'decided'
              || currentAppeal['outcome'] !== data['outcome']
              || !(currentAppeal['decidedAt'] instanceof Timestamp)
              || currentAppeal['decidedAt'].toMillis() !== data['decidedAt'].toMillis())) {
            throw new HttpsError('failed-precondition', 'A review appeal requires attention.');
          }
        }
        const withinRetention = data['retentionAt'].toMillis() > Date.now();
        if (!withinRetention
            && (!validReviewCaseLink(caseId, reviewId, uid, caseData)
              || caseData?.['legalHold'] !== true)) {
          consumed++; continue;
        }
        const item = {
          id: reviewId,
          moderationAppeal: {
            status: 'decided',
            outcome: data['outcome'],
            decisionReason: null,
            decidedAt: data['decidedAt'].toDate().toISOString(),
          },
        };
        const itemBytes = Buffer.byteLength(JSON.stringify(item), 'utf8') + 1;
        if (itemBytes + 2 > pageByteLimit) {
          throw new HttpsError('resource-exhausted', 'An export record exceeds the supported page size.');
        }
        if (bytes + itemBytes > pageByteLimit) break;
        bytes += itemBytes;
        items.push(item);
        consumed++;
        continue;
      }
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
            || (data['status'] !== 'published' && data['status'] !== 'moderation_hidden')) {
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
        const historyId = data['moderationHistoryId'];
        const currentDecisionId = data['moderationDecisionId'];
        if ((historyId != null && (typeof historyId !== 'string' || !/^[a-f0-9]{64}$/.test(historyId)))
            || (currentDecisionId != null
              && (typeof currentDecisionId !== 'string' || !/^[a-f0-9]{64}$/.test(currentDecisionId)))
            || (data['status'] === 'moderation_hidden' && currentDecisionId == null)
            || (historyId != null && currentDecisionId != null && historyId !== currentDecisionId)) {
          throw new HttpsError('failed-precondition', 'A review appeal requires attention.');
        }
        const decisionId = historyId ?? currentDecisionId;
        if (typeof decisionId === 'string' && /^[a-f0-9]{64}$/.test(decisionId)) {
          const appealId = createAppealId(uid, decisionId);
          const caseId = reviewCaseId(doc.id);
          if ((data['status'] === 'moderation_hidden' && data['moderationCaseId'] !== caseId)
              || (data['moderationCaseId'] != null && data['moderationCaseId'] !== caseId)) {
            throw new HttpsError('failed-precondition', 'A review appeal requires attention.');
          }
          const decision = (await tx.get(db.doc(`moderationActions/${decisionId}`))).data();
          if (decision && (decision['actionId'] !== decisionId
              || decision['caseId'] !== caseId || decision['targetType'] !== 'stayReview'
              || decision['targetId'] !== doc.id || decision['targetUid'] !== uid
              || decision['action'] !== 'stay_review_hidden')) {
            throw new HttpsError('failed-precondition', 'A review appeal requires attention.');
          }
          if (!decision) {
            const retainedDecisionId = reviewRetentionHistoryAuditId(`moderationActions/${decisionId}`);
            const retainedDecision = (await tx.get(db.doc(`auditLogs/${retainedDecisionId}`))).data();
            if (retainedDecision && (retainedDecision['auditId'] !== retainedDecisionId
                || retainedDecision['reviewCaseId'] !== caseId || retainedDecision['targetUid'] !== uid
                || retainedDecision['decisionActionId'] !== decisionId
                || retainedDecision['action'] !== 'stay_review_decision_retained'
                || retainedDecision['decision'] !== 'stay_review_hidden')) {
              throw new HttpsError('failed-precondition', 'A review appeal requires attention.');
            }
          }
          const appeal = (await tx.get(db.doc(`appeals/${appealId}`))).data();
          if (appeal) {
            if (appeal['appealId'] !== appealId || appeal['targetUid'] !== uid
                || appeal['caseId'] !== caseId || appeal['contentTargetType'] !== 'stayReview'
                || appeal['contentTargetId'] !== doc.id || appeal['decisionActionId'] !== decisionId
                || (appeal['status'] !== 'submitted' && appeal['status'] !== 'under_review'
                  && appeal['status'] !== 'decided')
                || (appeal['status'] === 'decided'
                  ? !isReviewAppealOutcome(appeal['outcome'])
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
                  || history['reviewCaseId'] !== caseId
                  || !isReviewAppealOutcome(history['outcome'])
                  || !(history['decidedAt'] instanceof Timestamp)
                  || !(history['retentionAt'] instanceof Timestamp)) {
                throw new HttpsError('failed-precondition', 'A review appeal requires attention.');
              }
              const withinRetention = history['retentionAt'].toMillis() > Date.now();
              let heldAfterExpiry = false;
              if (!withinRetention) {
                const caseData = (await tx.get(db.doc(`moderationCases/${caseId}`))).data();
                if (caseData && (!validReviewCaseLink(caseId, doc.id, uid, caseData)
                    || caseData['reviewSubjectUid'] !== data['subjectUid'])) {
                  throw new HttpsError('failed-precondition', 'A review appeal requires attention.');
                }
                heldAfterExpiry = caseData?.['legalHold'] === true;
              }
              if (withinRetention || heldAfterExpiry) {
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
    let nextCursor = consumed < snapshot.size ? docs[consumed - 1].ref.path : null;
    if (category === 'reviews' && !reviewHistoryStage && nextCursor === null) {
      const compactOutcomes = await tx.get(db.collection('auditLogs')
        .where('targetUid', '==', uid)
        .where('action', '==', 'stay_review_appeal_retained')
        .orderBy(FieldPath.documentId())
        .limit(pageSize + 1));
      let mayHaveDeletedReview = compactOutcomes.size > pageSize;
      for (const compact of compactOutcomes.docs) {
        const reviewId = compact.data()['reviewId'];
        if (typeof reviewId === 'string' && /^[a-f0-9]{64}$/.test(reviewId)
            && !(await tx.get(db.doc(`stayReviews/${reviewId}`))).exists) {
          mayHaveDeletedReview = true;
          break;
        }
      }
      if (mayHaveDeletedReview) nextCursor = 'reviewAppealHistory';
    }
    return { items, nextCursor };
  });
}
