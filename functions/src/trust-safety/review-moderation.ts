import { createHash, randomUUID } from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { CallableRequest, HttpsError, onCall } from 'firebase-functions/v2/https';
import { enforceAppCheck } from '../app-check.js';
import { getTargetFirestore } from '../firestore-db.js';
import { queueModerationNotification } from './community-moderation.js';
import { assertStaffPermission, TRUST_SAFETY_POLICY } from './policy.js';

const callableOptions = { region: 'us-central1', enforceAppCheck };
const idPattern = /^[a-f0-9]{64}$/;
const idempotencyPattern = /^[A-Za-z0-9_-]{16,128}$/;
const reviewRetentionMs = 180 * 86_400_000;
const appealWindowMs = 30 * 86_400_000;

export const moderateStayReview = onCall(callableOptions, (request) =>
  moderateReview(request, getTargetFirestore()));
export const listMyStayReviewModerationDecisions = onCall(callableOptions, (request) =>
  listMemberReviewDecisions(request, getTargetFirestore()));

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
    throw new HttpsError('invalid-argument', 'The review moderation request is invalid.');
  }
  return data as Record<string, unknown>;
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function reporters(data: FirebaseFirestore.DocumentData): string[] {
  const values = data['reporterUids'];
  return Array.isArray(values) && values.every((uid) => typeof uid === 'string')
    ? values
    : [];
}

function conflictsWithCase(data: FirebaseFirestore.DocumentData, uid: string): boolean {
  const values = data['conflictUids'];
  const reporterUids = data['reporterUids'];
  const authorUid = data['reviewAuthorUid'];
  const subjectUid = data['reviewSubjectUid'];
  const invalidReviewCase = typeof authorUid !== 'string'
    || typeof subjectUid !== 'string'
    || authorUid === subjectUid
    || data['targetUid'] !== authorUid
    || typeof data['requestId'] !== 'string'
    || !idPattern.test(data['requestId'])
    || !Array.isArray(values)
    || !values.includes(authorUid)
    || !values.includes(subjectUid)
    || !Array.isArray(reporterUids)
    || reporterUids.length === 0
    || !reporterUids.every((reporterUid) =>
      reporterUid === subjectUid && values.includes(reporterUid));
  return invalidReviewCase
    || data['targetUid'] === uid
    || reporters(data).includes(uid)
    || Array.isArray(values) && values.includes(uid)
    || reporterUids !== undefined && (!Array.isArray(reporterUids)
      || !reporterUids.every((value) => typeof value === 'string'))
    || !Array.isArray(values) || !values.every((value) => typeof value === 'string');
}

function validStats(
  stats: FirebaseFirestore.DocumentData | undefined,
  uid: string,
): stats is FirebaseFirestore.DocumentData {
  const count = stats?.['reviewCount'];
  const total = stats?.['ratingTotal'];
  return !!stats && stats['uid'] === uid
    && Number.isInteger(count) && count >= 0
    && Number.isInteger(total) && total >= 0
    && total >= count && total <= count * 5;
}

export async function moderateReview(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const actorUid = caller(request);
  const input = inputObject(request.data, ['caseId', 'action', 'reason', 'idempotencyKey']);
  const { caseId, action, reason, idempotencyKey } = input;
  if (typeof caseId !== 'string' || !idPattern.test(caseId)
      || !['hide', 'restore'].includes(String(action))
      || typeof reason !== 'string' || !reason.trim() || reason.length > 2000
      || typeof idempotencyKey !== 'string' || !idempotencyPattern.test(idempotencyKey)) {
    throw new HttpsError('invalid-argument', 'The review moderation details are invalid.');
  }
  const operationId = digest(`stay-review-moderation\0${actorUid}\0${idempotencyKey}`);
  const operationRef = db.doc(`reviewModerationOperations/${operationId}`);
  const caseRef = db.doc(`moderationCases/${caseId}`);
  const actionRef = db.doc(`moderationActions/${operationId}`);
  const auditRef = db.doc(`auditLogs/${randomUUID()}`);

  return db.runTransaction(async (transaction) => {
    const [existing, caseSnapshot, role] = await Promise.all([
      transaction.get(operationRef),
      transaction.get(caseRef),
      assertStaffPermission(transaction, db, actorUid, 'moderation.case'),
    ]);
    if (existing.exists) {
      const saved = existing.data();
      if (saved?.['caseId'] !== caseId || saved?.['action'] !== action
          || saved?.['reason'] !== reason.trim()) {
        throw new HttpsError('already-exists', 'This operation key was used for another action.');
      }
      return { actionId: saved['actionId'], action };
    }
    const caseData = caseSnapshot.data();
    const reviewId = caseData?.['targetId'];
    const authorUid = caseData?.['reviewAuthorUid'];
    const subjectUid = caseData?.['reviewSubjectUid'];
    if (!caseData || caseData['targetType'] !== 'stayReview'
        || typeof reviewId !== 'string' || !idPattern.test(reviewId)
        || typeof authorUid !== 'string' || typeof subjectUid !== 'string'
        || caseData['status'] === 'closed'
        || authorUid === subjectUid
        || conflictsWithCase(caseData, actorUid)
        || (caseData['assignedTo'] && caseData['assignedTo'] !== actorUid)) {
      throw new HttpsError('permission-denied', 'This case cannot be used for review moderation.');
    }
    const reviewRef = db.doc(`stayReviews/${reviewId}`);
    const projectionRef = db.doc(`publishedStayReviews/${reviewId}`);
    const statsRef = db.doc(`profileReviewStats/${subjectUid}`);
    const [reviewSnapshot, projectionSnapshot, statsSnapshot] = await Promise.all([
      transaction.get(reviewRef),
      transaction.get(projectionRef),
      transaction.get(statsRef),
    ]);
    const review = reviewSnapshot.data();
    const projection = projectionSnapshot.data();
    const stats = statsSnapshot.data();
    if (!review || review['reviewId'] !== reviewId
        || review['requestId'] !== caseData['requestId']
        || review['authorUid'] !== authorUid || review['subjectUid'] !== subjectUid
        || !Number.isInteger(review['rating']) || review['rating'] < 1 || review['rating'] > 5
        || !validStats(stats, subjectUid)) {
      throw new HttpsError('failed-precondition', 'The reported review requires attention.');
    }
    const now = Timestamp.now();
    if (action === 'hide') {
      if (caseData['status'] === 'closed' || review['status'] !== 'published'
          || !projection || projection['status'] !== 'published'
          || projection['reviewId'] !== reviewId
          || projection['subjectUid'] !== subjectUid
          || projection['rating'] !== review['rating']
          || projection['text'] !== null
          || stats['reviewCount'] < 1 || stats['ratingTotal'] < review['rating']) {
        throw new HttpsError('failed-precondition', 'Only a published review can be hidden.');
      }
      const linkedReports = await transaction.get(db.collection('reports')
        .where('caseId', '==', caseId).limit(51));
      if (linkedReports.empty || linkedReports.size > 50) {
        throw new HttpsError('failed-precondition', 'The review case has no valid reports or requires attention.');
      }
      await queueModerationNotification(
        transaction, db, authorUid, operationId, 'stay_review_hidden', now,
      );
      transaction.update(reviewRef, {
        status: 'moderation_hidden',
        moderationCaseId: caseId,
        moderationDecisionId: operationId,
        moderationHistoryId: operationId,
        moderationHiddenAt: now,
      });
      transaction.delete(projectionRef);
      transaction.update(statsRef, {
        reviewCount: stats['reviewCount'] - 1,
        ratingTotal: stats['ratingTotal'] - review['rating'],
        updatedAt: now,
      });
      for (const report of linkedReports.docs) {
        transaction.update(report.ref, { status: 'resolved' });
        transaction.set(db.doc(`reportStatuses/${report.id}`), {
          reporterUid: report.data()['reporterUid'],
          status: 'resolved',
          createdAt: report.data()['createdAt'],
        });
      }
    } else {
      const decisionId = review['moderationDecisionId'];
      if (review['status'] !== 'moderation_hidden'
          || review['moderationCaseId'] !== caseId
          || typeof decisionId !== 'string' || !idPattern.test(decisionId)
          || projectionSnapshot.exists
          || stats['ratingTotal'] + review['rating'] > (stats['reviewCount'] + 1) * 5) {
        throw new HttpsError('failed-precondition', 'This review is not awaiting restoration.');
      }
      const pendingAppeals = await transaction.get(db.collection('appeals')
        .where('decisionActionId', '==', decisionId).limit(51));
      if (pendingAppeals.size > 50 || pendingAppeals.docs.some((appeal) => {
        const appealData = appeal.data();
        return appealData['status'] !== 'decided'
          || !['upheld', 'overturned', 'modified'].includes(String(appealData['outcome']))
          || !(appealData['decidedAt'] instanceof Timestamp);
      })) {
        throw new HttpsError('failed-precondition', 'An independent appeal review is in progress.');
      }
      await queueModerationNotification(
        transaction, db, authorUid, operationId, 'stay_review_restored', now,
      );
      transaction.update(reviewRef, {
        status: 'published',
        moderationCaseId: FieldValue.delete(),
        moderationDecisionId: FieldValue.delete(),
        moderationHiddenAt: FieldValue.delete(),
        retentionAt: FieldValue.delete(),
      });
      transaction.create(projectionRef, {
        reviewId,
        subjectUid,
        rating: review['rating'],
        text: null,
        status: 'published',
        publishedAt: now,
      });
      transaction.update(statsRef, {
        reviewCount: stats['reviewCount'] + 1,
        ratingTotal: stats['ratingTotal'] + review['rating'],
        updatedAt: now,
      });
    }

    transaction.create(actionRef, {
      actionId: operationId,
      caseId,
      targetUid: authorUid,
      targetType: 'stayReview',
      targetId: reviewId,
      actorUid,
      action: action === 'hide' ? 'stay_review_hidden' : 'stay_review_restored',
      reason: reason.trim(),
      reversesActionId: action === 'restore' ? review['moderationHistoryId'] ?? null : null,
      createdAt: now,
      ...(action === 'hide' ? { notifiedAt: now } : {}),
      retentionAt: null,
    });
    transaction.update(caseRef, {
      assignedTo: actorUid,
      status: 'resolved',
      decisionActionId: operationId,
      decisionActorUid: actorUid,
      updatedAt: now,
    });
    transaction.create(auditRef, {
      auditId: auditRef.id,
      actorUid,
      targetUid: authorUid,
      caseId,
      action: action === 'hide' ? 'stay_review_hidden' : 'stay_review_restored',
      reason: reason.trim(),
      outcome: action === 'hide' ? 'hidden' : 'restored',
      createdAt: now,
      retentionAt: Timestamp.fromMillis(
        now.toMillis() + TRUST_SAFETY_POLICY.securityAuditRetentionDays * 86_400_000,
      ),
    });
    transaction.create(operationRef, {
      operationId,
      actionId: operationId,
      actorUid,
      caseId,
      action,
      reason: reason.trim(),
      createdAt: now,
      retentionAt: null,
    });
    return { actionId: operationId, action };
  });
}

export async function listMemberReviewDecisions(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = caller(request);
  inputObject(request.data, []);
  const decisions = await db.collection('moderationActions')
    .where('targetUid', '==', uid)
    .where('action', '==', 'stay_review_hidden')
    .orderBy('createdAt', 'desc')
    .limit(50)
    .get();
  const items = await Promise.all(decisions.docs.map(async (decisionSnapshot) => {
    const decision = decisionSnapshot.data();
    const reviewId = decision['targetId'];
    if (typeof reviewId !== 'string' || !idPattern.test(reviewId)) {
      throw new HttpsError('failed-precondition', 'A review decision requires attention.');
    }
    const [reviewSnapshot, appealSnapshot] = await Promise.all([
      db.doc(`stayReviews/${reviewId}`).get(),
      db.doc(`appeals/${digest(`appeal\0${uid}\0${decisionSnapshot.id}`)}`).get(),
    ]);
    const review = reviewSnapshot.data();
    if (!review || review['authorUid'] !== uid || review['reviewId'] !== reviewId) {
      throw new HttpsError('failed-precondition', 'A review decision requires attention.');
    }
    const decidedAt = decision['notifiedAt'] instanceof Timestamp
      ? decision['notifiedAt'] as Timestamp
      : decision['createdAt'] as Timestamp;
    const deadline = decidedAt.toMillis() + appealWindowMs;
    const appeal = appealSnapshot.data();
    return {
      decisionActionId: decisionSnapshot.id,
      rating: review['rating'],
      text: review['text'] ?? null,
      status: appeal?.['status'] ?? 'not_appealed',
      outcome: appeal?.['outcome'] ?? null,
      appealDeadline: new Date(deadline).toISOString(),
      canAppeal: !appealSnapshot.exists
        && review['status'] === 'moderation_hidden'
        && review['moderationDecisionId'] === decisionSnapshot.id
        && Date.now() <= deadline,
      createdAt: decidedAt.toDate().toISOString(),
    };
  }));
  return { items };
}

export function reviewRetentionDeadline(closedAt: Timestamp): Timestamp {
  return Timestamp.fromMillis(closedAt.toMillis() + reviewRetentionMs);
}

export function reviewRetentionHistoryAuditId(documentPath: string): string {
  return digest(`stay-review-retention-history\0${documentPath}`);
}
