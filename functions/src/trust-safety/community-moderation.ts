import { createHash, randomUUID } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { CallableRequest, HttpsError, onCall } from 'firebase-functions/v2/https';
import { enforceAppCheck } from '../app-check.js';
import { getTargetFirestore } from '../firestore-db.js';
import { assertStaffPermission, TRUST_SAFETY_POLICY } from './policy.js';

const callableOptions = { region: 'us-central1', enforceAppCheck };
const idPattern = /^[a-f0-9]{64}$/;
const idempotencyPattern = /^[A-Za-z0-9_-]{16,128}$/;
const retentionMs = 180 * 86_400_000;
const appealWindowMs = 30 * 86_400_000;
type ModerationNotificationType =
  | 'community_content_moderated'
  | 'community_appeal_submitted'
  | 'community_appeal_assigned'
  | 'community_appeal_decided'
  | 'stay_review_hidden'
  | 'stay_review_restored'
  | 'stay_review_appeal_submitted'
  | 'stay_review_appeal_assigned'
  | 'stay_review_appeal_decided';
const moderationNotificationCopy: Record<ModerationNotificationType, {
  title: string;
  message: string;
}> = {
  community_content_moderated: {
    title: 'Community content decision',
    message: 'A moderation decision was made about your community content. Review it in Appeals.',
  },
  community_appeal_submitted: {
    title: 'Appeal received',
    message: 'Your community content appeal was received. Review its status in Appeals.',
  },
  community_appeal_assigned: {
    title: 'Appeal assigned',
    message: 'A community content appeal was assigned to you for review.',
  },
  community_appeal_decided: {
    title: 'Appeal decision',
    message: 'A reviewer decided your community content appeal. Review the outcome in Appeals.',
  },
  stay_review_hidden: {
    title: 'Review moderation decision',
    message: 'A moderation decision was made about one of your stay reviews. Review it in Appeals.',
  },
  stay_review_restored: {
    title: 'Stay review restored',
    message: 'One of your stay reviews was restored to public view.',
  },
  stay_review_appeal_submitted: {
    title: 'Review appeal received',
    message: 'Your stay review appeal was received. Review its status in Appeals.',
  },
  stay_review_appeal_assigned: {
    title: 'Review appeal assigned',
    message: 'A stay review appeal was assigned to you for review.',
  },
  stay_review_appeal_decided: {
    title: 'Review appeal decision',
    message: 'A reviewer decided your stay review appeal. Review the outcome in Appeals.',
  },
};

export const moderateCommunityContent = onCall(callableOptions, (request) =>
  moderateContent(request, getTargetFirestore()));
export const listMyCommunityModerationDecisions = onCall(callableOptions, (request) =>
  listMemberDecisions(request, getTargetFirestore()));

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
    throw new HttpsError('invalid-argument', 'The community moderation request is invalid.');
  }
  return data as Record<string, unknown>;
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function reporterUids(data: FirebaseFirestore.DocumentData): string[] {
  const reporters = data['reporterUids'];
  return Array.isArray(reporters) && reporters.every((uid) => typeof uid === 'string')
    ? reporters
    : [];
}

export async function queueModerationNotification(
  transaction: FirebaseFirestore.Transaction,
  db: FirebaseFirestore.Firestore,
  recipientUid: string,
  sourceId: string,
  type: ModerationNotificationType,
  now: Timestamp,
): Promise<void> {
  const notificationId = digest(`trust-safety-notification\0${sourceId}\0${recipientUid}`);
  const notificationRef = db.doc(`notifications/${notificationId}`);
  const markerRef = db.doc(`notificationEvents/${notificationId}`);
  const countRef = db.doc(`notificationCounts/${recipientUid}`);
  const [notification, marker, count] = await Promise.all([
    transaction.get(notificationRef),
    transaction.get(markerRef),
    transaction.get(countRef),
  ]);
  if (marker.exists) return;
  if (notification.exists) {
    if (notification.data()?.['recipientUid'] !== recipientUid) {
      throw new HttpsError('failed-precondition', 'The notification requires attention.');
    }
    transaction.create(markerRef, { recipientUid });
    return;
  }
  const unreadCount = count.data()?.['unreadCount'] ?? 0;
  if (!Number.isInteger(unreadCount) || unreadCount < 0) {
    throw new HttpsError('failed-precondition', 'The notification count requires attention.');
  }
  transaction.create(notificationRef, {
    notificationId,
    recipientUid,
    type,
    ...moderationNotificationCopy[type],
    createdAt: now,
    read: false,
  });
  transaction.create(markerRef, { recipientUid });
  transaction.set(countRef, { recipientUid, unreadCount: unreadCount + 1, updatedAt: now });
}

export async function moderateContent(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const actorUid = caller(request);
  const input = inputObject(request.data, [
    'caseId', 'action', 'reason', 'idempotencyKey',
  ]);
  const { caseId, action, reason, idempotencyKey } = input;
  if (typeof caseId !== 'string' || !idPattern.test(caseId)
      || !['remove', 'restore'].includes(String(action))
      || typeof reason !== 'string' || !reason.trim() || reason.length > 2000
      || typeof idempotencyKey !== 'string' || !idempotencyPattern.test(idempotencyKey)) {
    throw new HttpsError('invalid-argument', 'The community moderation details are invalid.');
  }
  const operationId = digest(`community-moderation\0${actorUid}\0${idempotencyKey}`);
  const operationRef = db.doc(`communityModerationOperations/${operationId}`);
  const caseRef = db.doc(`moderationCases/${caseId}`);
  const auditRef = db.doc(`auditLogs/${randomUUID()}`);
  const actionRef = db.doc(`moderationActions/${operationId}`);

  return db.runTransaction(async (transaction) => {
    const [existing, caseSnapshot] = await Promise.all([
      transaction.get(operationRef),
      transaction.get(caseRef),
    ]);
    await assertStaffPermission(transaction, db, actorUid, 'moderation.case');
    if (existing.exists) {
      const saved = existing.data();
      if (saved?.['caseId'] !== caseId || saved?.['action'] !== action
          || saved?.['reason'] !== reason.trim()) {
        throw new HttpsError('already-exists', 'This operation key was used for another action.');
      }
      return { actionId: saved['actionId'], action };
    }
    const caseData = caseSnapshot.data();
    if (!caseData || !['communityPost', 'communityComment'].includes(String(caseData['targetType']))
        || typeof caseData['targetId'] !== 'string'
        || typeof caseData['targetUid'] !== 'string'
        || !/^[^/]{1,128}$/.test(caseData['targetUid'])
        || actorUid === caseData['targetUid']
        || reporterUids(caseData).includes(actorUid)
        || (caseData['assignedTo'] && caseData['assignedTo'] !== actorUid)) {
      throw new HttpsError('permission-denied', 'This case cannot be used for community moderation.');
    }
    const contentParts = (caseData['targetId'] as string).split('/');
    const isPost = caseData['targetType'] === 'communityPost';
    const validTarget = isPost
      ? contentParts.length === 1 && idPattern.test(contentParts[0])
      : contentParts.length === 2 && contentParts.every((part) => idPattern.test(part));
    if (!validTarget) {
      throw new HttpsError('failed-precondition', 'The case target requires attention.');
    }
    const contentRef = isPost
      ? db.doc(`communityPosts/${contentParts[0]}`)
      : db.doc(`communityPosts/${contentParts[0]}/comments/${contentParts[1]}`);
    const contentSnapshot = await transaction.get(contentRef);
    const content = contentSnapshot.data();
    if (!content || content['authorUid'] !== caseData['targetUid']
        || typeof content['body'] !== 'string') {
      throw new HttpsError('failed-precondition', 'The reported content is unavailable.');
    }
    const parentPostRef = isPost ? null : db.doc(`communityPosts/${contentParts[0]}`);
    const parentPost = parentPostRef ? await transaction.get(parentPostRef) : null;
    if (parentPostRef && (!parentPost?.exists
        || !Number.isInteger(parentPost.data()?.['commentCount'])
        || (action === 'remove' && Number(parentPost.data()?.['commentCount']) < 1))) {
      throw new HttpsError('failed-precondition', 'The parent post comment count requires attention.');
    }
    const linkedReports = action === 'remove'
      ? await transaction.get(db.collection('reports').where('caseId', '==', caseId).limit(51))
      : null;
    if (linkedReports && linkedReports.size > 50) {
      throw new HttpsError('resource-exhausted', 'This case has too many linked reports to resolve safely.');
    }
    const now = Timestamp.now();
    if (action === 'remove') {
      if (caseData['status'] === 'closed') {
        throw new HttpsError('failed-precondition', 'Closed cases cannot authorize new content removal.');
      }
      const expectedStatus = isPost ? 'published' : 'active';
      if (content['status'] !== expectedStatus) {
        if (content['status'] === 'moderation_removed') {
          throw new HttpsError('failed-precondition', 'The content is already removed.');
        }
        throw new HttpsError('failed-precondition', 'Only active community content can be removed.');
      }
      const evidenceRef = db.doc(`communityModerationEvidence/${operationId}`);
      const retentionAt = Timestamp.fromMillis(now.toMillis() + retentionMs);
      await queueModerationNotification(
        transaction, db, caseData['targetUid'], operationId, 'community_content_moderated', now,
      );
      transaction.create(evidenceRef, {
        evidenceId: operationId,
        caseId,
        targetUid: caseData['targetUid'],
        targetType: caseData['targetType'],
        targetId: caseData['targetId'],
        body: content['body'],
        originalStatus: content['status'],
        originalAudience: isPost ? content['audience'] : null,
        originalPublishedAt: isPost ? content['publishedAt'] ?? null : null,
        originalAudienceConsentAt: isPost ? content['audienceConsentAt'] ?? null : null,
        originalAudienceConsentVersion: isPost
          ? content['audienceConsentVersion'] ?? null
          : null,
        removedAt: now,
        retentionAt,
        legalHold: false,
      });
      transaction.update(contentRef, {
        status: 'moderation_removed',
        ...(isPost ? {
          audience: 'private',
          publishedAt: null,
          audienceConsentAt: null,
          audienceConsentVersion: null,
        } : {}),
        updatedAt: now,
        moderationDecisionId: operationId,
      });
      if (parentPostRef && parentPost) {
        transaction.update(parentPostRef, {
          commentCount: Number(parentPost.data()?.['commentCount']) - 1,
        });
      }
      transaction.create(actionRef, {
        actionId: operationId,
        caseId,
        targetUid: caseData['targetUid'],
        targetType: caseData['targetType'],
        targetId: caseData['targetId'],
        actorUid,
        action: 'community_content_removed',
        reason: reason.trim(),
        evidenceId: operationId,
        createdAt: now,
        notifiedAt: now,
        retentionAt,
      });
      transaction.update(caseRef, {
        status: 'resolved',
        decisionActionId: operationId,
        decisionActorUid: actorUid,
        updatedAt: now,
        retentionAt,
      });
      for (const report of linkedReports?.docs ?? []) {
        transaction.update(report.ref, { status: 'resolved' });
        transaction.set(db.doc(`reportStatuses/${report.id}`), {
          reporterUid: report.data()['reporterUid'],
          status: 'resolved',
          createdAt: report.data()['createdAt'],
        });
      }
    } else {
      const decisionId = content['moderationDecisionId'];
      if (content['status'] !== 'moderation_removed'
          || typeof decisionId !== 'string' || !idPattern.test(decisionId)) {
        throw new HttpsError('failed-precondition', 'This content is not awaiting restoration.');
      }
      const evidenceRef = db.doc(`communityModerationEvidence/${decisionId}`);
      const evidenceSnapshot = await transaction.get(evidenceRef);
      const evidence = evidenceSnapshot.data();
      if (!evidence || evidence['caseId'] !== caseId
          || evidence['targetUid'] !== caseData['targetUid']) {
        throw new HttpsError('failed-precondition', 'The preserved content evidence is unavailable.');
      }
      const activeAppeal = await transaction.get(db.doc(
        `appeals/${digest(`appeal\0${caseData['targetUid']}\0${decisionId}`)}`,
      ));
      if (['submitted', 'under_review'].includes(String(activeAppeal.data()?.['status']))) {
        throw new HttpsError('failed-precondition', 'An independent appeal review is in progress.');
      }
      await queueModerationNotification(
        transaction, db, caseData['targetUid'], operationId, 'community_content_moderated', now,
      );
      transaction.update(contentRef, {
        body: evidence['body'],
        status: evidence['originalStatus'],
        ...(isPost ? {
          audience: evidence['originalAudience'],
          publishedAt: now,
          audienceConsentAt: evidence['originalAudienceConsentAt'],
          audienceConsentVersion: evidence['originalAudienceConsentVersion'],
        } : {}),
        updatedAt: now,
        moderationDecisionId: null,
      });
      if (parentPostRef && parentPost) {
        transaction.update(parentPostRef, {
          commentCount: Number(parentPost.data()?.['commentCount']) + 1,
        });
      }
      transaction.create(actionRef, {
        actionId: operationId,
        caseId,
        targetUid: caseData['targetUid'],
        targetType: caseData['targetType'],
        targetId: caseData['targetId'],
        actorUid,
        action: 'community_content_restored',
        reason: reason.trim(),
        reversesActionId: decisionId,
        createdAt: now,
        retentionAt: evidence['retentionAt'],
      });
    }
    const auditRetentionAt = Timestamp.fromMillis(
      now.toMillis() + TRUST_SAFETY_POLICY.securityAuditRetentionDays * 86_400_000,
    );
    transaction.create(auditRef, {
      auditId: auditRef.id,
      actorUid,
      targetUid: caseData['targetUid'],
      caseId,
      action: action === 'remove' ? 'community_content_removed' : 'community_content_restored',
      reason: reason.trim(),
      outcome: action === 'remove' ? 'removed' : 'restored',
      createdAt: now,
      retentionAt: auditRetentionAt,
    });
    transaction.create(operationRef, {
      operationId,
      actionId: operationId,
      actorUid,
      caseId,
      action,
      reason: reason.trim(),
      createdAt: now,
      retentionAt: Timestamp.fromMillis(now.toMillis() + retentionMs),
    });
    return { actionId: operationId, action };
  });
}

export async function listMemberDecisions(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = caller(request);
  inputObject(request.data, []);
  const decisions = await db.collection('moderationActions')
    .where('targetUid', '==', uid)
    .where('action', '==', 'community_content_removed')
    .orderBy('createdAt', 'desc')
    .limit(50)
    .get();
  const items = await Promise.all(decisions.docs.map(async (decisionSnapshot) => {
    const decision = decisionSnapshot.data();
    const evidence = typeof decision['evidenceId'] === 'string'
      ? (await db.doc(`communityModerationEvidence/${decision['evidenceId']}`).get()).data()
      : undefined;
    const submittedAppeal = await db.doc(
      `appeals/${digest(`appeal\0${uid}\0${decisionSnapshot.id}`)}`,
    ).get();
    const targetId = decision['targetId'];
    const parts = typeof targetId === 'string' ? targetId.split('/') : [];
    const contentRef = decision['targetType'] === 'communityPost'
      && parts.length === 1 && idPattern.test(parts[0])
      ? db.doc(`communityPosts/${parts[0]}`)
      : decision['targetType'] === 'communityComment'
        && parts.length === 2 && parts.every((part) => idPattern.test(part))
        ? db.doc(`communityPosts/${parts[0]}/comments/${parts[1]}`)
        : null;
    const currentContent = contentRef ? (await contentRef.get()).data() : undefined;
    const notifiedAt = decision['notifiedAt'] instanceof Timestamp
      ? decision['notifiedAt'] as Timestamp
      : decision['createdAt'] as Timestamp;
    return {
      decisionActionId: decisionSnapshot.id,
      targetType: decision['targetType'],
      targetId: decision['targetId'],
      reason: decision['reason'],
      body: evidence?.['body'] ?? null,
      status: submittedAppeal.data()?.['status'] ?? 'not_appealed',
      appealDeadline: new Date(notifiedAt.toMillis() + appealWindowMs).toISOString(),
      canAppeal: !submittedAppeal.exists
        && currentContent?.['status'] === 'moderation_removed'
        && currentContent['moderationDecisionId'] === decisionSnapshot.id
        && Date.now() <= notifiedAt.toMillis() + appealWindowMs,
      createdAt: notifiedAt.toDate().toISOString(),
    };
  }));
  return { items };
}

export function moderationAppealDeadline(notifiedAt: Timestamp): Timestamp {
  return Timestamp.fromMillis(notifiedAt.toMillis() + appealWindowMs);
}
