"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.purgeExpiredTrustSafetyRecords = exports.setModerationCaseLegalHold = void 0;
exports.updateCaseLegalHold = updateCaseLegalHold;
exports.purgeExpiredRecords = purgeExpiredRecords;
exports.purgeExpiredSupportConflictDenials = purgeExpiredSupportConflictDenials;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const logger_1 = require("firebase-functions/logger");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const https_1 = require("firebase-functions/v2/https");
const app_check_js_1 = require("../app-check.js");
const firestore_db_js_1 = require("../firestore-db.js");
const policy_js_1 = require("./policy.js");
const review_moderation_js_1 = require("./review-moderation.js");
const retentionCallableOptions = {
    region: 'us-central1',
    enforceAppCheck: app_check_js_1.enforceAppCheck,
};
const idPattern = /^[a-f0-9]{64}$/;
const idempotencyPattern = /^[A-Za-z0-9_-]{16,128}$/;
const purgeLimit = 50;
const conflictDenialActions = [
    'support_case_view_denied',
    'support_case_notes_view_denied',
    'support_case_assignment_denied',
    'support_case_status_denied',
    'support_case_note_denied',
];
const auditRetentionSeconds = policy_js_1.TRUST_SAFETY_POLICY.securityAuditRetentionDays * 86_400;
function isConflictDenialCursors(data) {
    return !!data && Object.keys(data).length === conflictDenialActions.length
        && conflictDenialActions.every((key) => {
            const value = data[key];
            return value === null || (typeof value === 'string' && value.length > 0
                && !value.includes('/') && Buffer.byteLength(value, 'utf8') <= 1500);
        });
}
const retainedCollections = [
    'reports',
    'appeals',
    'moderationActions',
    'moderationOperations',
    'appealOperations',
    'auditLogs',
    'staffRoleOperations',
    'legalHoldOperations',
    'communityPostOperations',
    'communityEngagementOperations',
    'communityModerationOperations',
    'reviewModerationOperations',
    'communityModerationEvidence',
    'communityRateLimits',
    'stayReviews',
];
exports.setModerationCaseLegalHold = (0, https_1.onCall)(retentionCallableOptions, (request) => updateCaseLegalHold(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.purgeExpiredTrustSafetyRecords = (0, scheduler_1.onSchedule)({ schedule: 'every 24 hours', timeZone: 'UTC', region: 'us-central1' }, async () => {
    await purgeExpiredRecords((0, firestore_db_js_1.getTargetFirestore)());
});
function caller(request) {
    const uid = request.auth?.uid;
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to continue.');
    if (request.auth?.token.email_verified !== true) {
        throw new https_1.HttpsError('failed-precondition', 'Verify your email before continuing.');
    }
    return uid;
}
function inputObject(data, fields) {
    if (!data || typeof data !== 'object' || Array.isArray(data)
        || Object.keys(data).some((key) => !fields.includes(key))) {
        throw new https_1.HttpsError('invalid-argument', 'The legal hold request is invalid.');
    }
    return data;
}
function digest(value) {
    return (0, node_crypto_1.createHash)('sha256').update(value).digest('hex');
}
function validText(value, maximum) {
    return typeof value === 'string' && value.trim().length > 0 && value.length <= maximum;
}
function validReviewStats(stats, uid) {
    const count = stats?.['reviewCount'];
    const total = stats?.['ratingTotal'];
    return !!stats && stats['uid'] === uid
        && Number.isInteger(count) && count >= 0
        && Number.isInteger(total) && total >= 0
        && total >= count && total <= count * 5;
}
function reporterUids(data) {
    const reporters = data['reporterUids'];
    return Array.isArray(reporters) && reporters.every((uid) => typeof uid === 'string')
        ? reporters
        : typeof data['reporterUid'] === 'string'
            ? [data['reporterUid']]
            : [];
}
function appealIsResolved(data) {
    return data['status'] === 'decided'
        && ['upheld', 'overturned', 'modified'].includes(data['outcome'])
        && data['decidedAt'] instanceof firestore_1.Timestamp;
}
function reviewAppealIsResolved(data) {
    return data['status'] === 'decided'
        && ['upheld', 'overturned'].includes(data['outcome'])
        && data['decidedAt'] instanceof firestore_1.Timestamp;
}
function validHeldReviewHistory(documentRef, data, caseId, caseData) {
    const reviewId = caseData['targetId'];
    const authorUid = caseData['reviewAuthorUid'];
    const decisionActionId = data['decisionActionId'];
    if (data['reviewCaseId'] !== caseId || data['reviewId'] !== reviewId
        || data['targetUid'] !== authorUid || typeof authorUid !== 'string'
        || typeof decisionActionId !== 'string' || !idPattern.test(decisionActionId)
        || !(data['decidedAt'] instanceof firestore_1.Timestamp))
        return false;
    if (data['action'] === 'stay_review_appeal_retained') {
        const appealId = digest(`appeal\0${authorUid}\0${decisionActionId}`);
        return data['appealId'] === appealId
            && documentRef.id === (0, review_moderation_js_1.reviewRetentionHistoryAuditId)(`appeals/${appealId}`)
            && ['upheld', 'overturned'].includes(data['outcome']);
    }
    if (data['action'] === 'stay_review_decision_retained') {
        return documentRef.id === (0, review_moderation_js_1.reviewRetentionHistoryAuditId)(`moderationActions/${decisionActionId}`) && ['stay_review_hidden', 'stay_review_restored'].includes(data['decision']);
    }
    return false;
}
function validReviewCaseForHold(caseId, data) {
    const authorUid = data['reviewAuthorUid'];
    const subjectUid = data['reviewSubjectUid'];
    if (data['caseId'] !== caseId || data['targetType'] !== 'stayReview'
        || typeof data['targetId'] !== 'string' || !idPattern.test(data['targetId'])
        || data['targetUid'] !== authorUid || typeof authorUid !== 'string'
        || typeof subjectUid !== 'string' || authorUid === subjectUid
        || data['legalHold'] !== undefined && typeof data['legalHold'] !== 'boolean'
        || digest(`case\0stayReview\0${data['targetId']}`) !== caseId)
        return false;
    if (data['retentionState'] === 'review_metadata_only') {
        return data['status'] === 'closed'
            && data['closedAt'] instanceof firestore_1.Timestamp
            && data['retentionAt'] instanceof firestore_1.Timestamp
            && typeof data['legalHold'] === 'boolean'
            && data['reporterUids'] === null
            && data['conflictUids'] === null
            && data['requestId'] === null;
    }
    const reporters = data['reporterUids'];
    const conflicts = data['conflictUids'];
    return typeof data['requestId'] === 'string' && idPattern.test(data['requestId'])
        && Array.isArray(reporters) && reporters.length > 0
        && reporters.every((uid) => uid === subjectUid)
        && Array.isArray(conflicts)
        && conflicts.length === 2
        && conflicts.every((uid) => typeof uid === 'string')
        && new Set(conflicts).size === 2
        && conflicts.includes(authorUid) && conflicts.includes(subjectUid);
}
async function updateCaseLegalHold(request, db) {
    const actorUid = caller(request);
    const input = inputObject(request.data, ['caseId', 'held', 'reason', 'idempotencyKey']);
    const { caseId, held, reason, idempotencyKey } = input;
    if (typeof caseId !== 'string' || !idPattern.test(caseId)
        || typeof held !== 'boolean'
        || !validText(reason, 1000)
        || typeof idempotencyKey !== 'string' || !idempotencyPattern.test(idempotencyKey)) {
        throw new https_1.HttpsError('invalid-argument', 'The legal hold request is invalid.');
    }
    const operationId = digest(`legal-hold\0${actorUid}\0${idempotencyKey}`);
    const caseRef = db.doc(`moderationCases/${caseId}`);
    const operationRef = db.doc(`legalHoldOperations/${operationId}`);
    const eventRef = caseRef.collection('legalHoldEvents').doc(operationId);
    const auditRef = db.doc(`auditLogs/${(0, node_crypto_1.randomUUID)()}`);
    return db.runTransaction(async (transaction) => {
        const [caseSnapshot, existingOperation, role] = await Promise.all([
            transaction.get(caseRef),
            transaction.get(operationRef),
            (0, policy_js_1.assertStaffPermission)(transaction, db, actorUid, 'moderation.legalHold'),
        ]);
        const caseData = caseSnapshot.data();
        if (!caseData)
            throw new https_1.HttpsError('not-found', 'This case could not be found.');
        if (typeof caseData['legalHold'] !== 'boolean') {
            throw new https_1.HttpsError('failed-precondition', 'The legal hold state requires attention.');
        }
        if (caseData['targetType'] === 'stayReview') {
            const conflicts = caseData['conflictUids'];
            if (caseData['reviewAuthorUid'] === actorUid
                || caseData['reviewSubjectUid'] === actorUid
                || reporterUids(caseData).includes(actorUid)
                || Array.isArray(conflicts) && conflicts.includes(actorUid)) {
                throw new https_1.HttpsError('permission-denied', 'An independent administrator is required.');
            }
            if (!validReviewCaseForHold(caseId, caseData)) {
                throw new https_1.HttpsError('failed-precondition', 'The review case requires attention.');
            }
            if (caseData['retentionState'] !== 'review_metadata_only') {
                const review = (await transaction.get(db.doc(`stayReviews/${caseData['targetId']}`))).data();
                if (!review || review['reviewId'] !== caseData['targetId']
                    || review['authorUid'] !== caseData['reviewAuthorUid']
                    || review['subjectUid'] !== caseData['reviewSubjectUid']
                    || review['requestId'] !== caseData['requestId']
                    || review['status'] === 'moderation_hidden'
                        && review['moderationCaseId'] !== caseId) {
                    throw new https_1.HttpsError('failed-precondition', 'The review case requires attention.');
                }
            }
        }
        else {
            const conflicts = caseData['conflictUids'];
            if (caseData['targetUid'] === actorUid || reporterUids(caseData).includes(actorUid)
                || Array.isArray(conflicts) && conflicts.includes(actorUid)
                || conflicts !== undefined && (!Array.isArray(conflicts)
                    || !conflicts.every((value) => typeof value === 'string'))) {
                throw new https_1.HttpsError('permission-denied', 'An independent administrator is required.');
            }
        }
        if (role !== 'SUPER_ADMIN') {
            throw new https_1.HttpsError('permission-denied', 'A super administrator is required.');
        }
        if (existingOperation.exists) {
            const saved = existingOperation.data();
            if (saved?.['caseId'] !== caseId || saved?.['held'] !== held
                || saved?.['reason'] !== reason.trim()) {
                throw new https_1.HttpsError('already-exists', 'This key was used for another legal hold change.');
            }
            return { caseId, held };
        }
        if (caseData['legalHold'] === held) {
            throw new https_1.HttpsError('failed-precondition', 'The legal hold is already in this state.');
        }
        const now = firestore_1.Timestamp.now();
        const closedAt = caseData['closedAt'];
        if (caseData['targetType'] === 'stayReview' && caseData['status'] === 'closed'
            && !(closedAt instanceof firestore_1.Timestamp)) {
            throw new https_1.HttpsError('failed-precondition', 'The review case requires attention.');
        }
        const retentionAt = caseData['targetType'] === 'stayReview'
            ? caseData['status'] === 'closed' && closedAt instanceof firestore_1.Timestamp
                ? (0, review_moderation_js_1.reviewRetentionDeadline)(closedAt)
                : null
            : firestore_1.Timestamp.fromMillis(now.toMillis() + policy_js_1.TRUST_SAFETY_POLICY.securityAuditRetentionDays * 86_400_000);
        transaction.update(caseRef, {
            legalHold: held,
            legalHoldUpdatedAt: now,
            legalHoldUpdatedBy: actorUid,
            updatedAt: now,
        });
        transaction.create(eventRef, {
            eventId: operationId,
            caseId,
            actorUid,
            held,
            reason: reason.trim(),
            createdAt: now,
            retentionAt,
        });
        transaction.create(operationRef, {
            operationId,
            caseId,
            actorUid,
            held,
            reason: reason.trim(),
            createdAt: now,
            retentionAt,
        });
        transaction.create(auditRef, {
            auditId: auditRef.id,
            actorUid,
            caseId,
            targetUid: caseData['targetUid'] ?? null,
            action: held ? 'legal_hold_applied' : 'legal_hold_released',
            reason: reason.trim(),
            createdAt: now,
            retentionAt,
        });
        return { caseId, held };
    });
}
async function purgeExpiredRecords(db, now = firestore_1.Timestamp.now()) {
    let deletedCount = 0;
    for (const collectionName of retainedCollections) {
        let cursor;
        while (true) {
            let query = db.collection(collectionName)
                .where('retentionAt', '<=', now)
                .orderBy('retentionAt', 'asc')
                .limit(purgeLimit);
            if (cursor)
                query = query.startAfter(cursor);
            const expired = await query.get();
            if (expired.empty)
                break;
            for (const document of expired.docs) {
                if (await purgeRetainedDocument(db, document.ref, now))
                    deletedCount++;
            }
            cursor = expired.docs[expired.docs.length - 1];
        }
    }
    let restrictionCursor;
    while (true) {
        let query = db.collectionGroup('items')
            .where('retentionAt', '<=', now)
            .orderBy('retentionAt', 'asc')
            .limit(purgeLimit);
        if (restrictionCursor)
            query = query.startAfter(restrictionCursor);
        const expiredRestrictions = await query.get();
        if (expiredRestrictions.empty)
            break;
        for (const document of expiredRestrictions.docs) {
            if (await purgeRetainedDocument(db, document.ref, now))
                deletedCount++;
        }
        restrictionCursor = expiredRestrictions.docs[expiredRestrictions.docs.length - 1];
    }
    let caseCursor;
    while (true) {
        let query = db.collection('moderationCases')
            .where('retentionAt', '<=', now)
            .orderBy('retentionAt', 'asc')
            .limit(purgeLimit);
        if (caseCursor)
            query = query.startAfter(caseCursor);
        const expiredCases = await query.get();
        if (expiredCases.empty)
            break;
        for (const document of expiredCases.docs) {
            if (await purgeCaseShell(db, document.ref, now))
                deletedCount++;
        }
        caseCursor = expiredCases.docs[expiredCases.docs.length - 1];
    }
    deletedCount += (await purgeExpiredSupportConflictDenials(db)).deletedCount;
    return { deletedCount };
}
async function purgeExpiredSupportConflictDenials(db) {
    const stateRef = db.doc('retentionWorkerState/supportConflictDenials');
    let deletedCount = 0;
    const actions = [];
    for (const action of conflictDenialActions) {
        const result = await db.runTransaction(async (transaction) => {
            const stateSnapshot = await transaction.get(stateRef);
            const initialCursors = {
                support_case_view_denied: null,
                support_case_notes_view_denied: null,
                support_case_assignment_denied: null,
                support_case_status_denied: null,
                support_case_note_denied: null,
            };
            const data = stateSnapshot.data();
            if (stateSnapshot.exists && !isConflictDenialCursors(data)) {
                throw new Error('Support conflict-denial retention state requires attention.');
            }
            const cursors = isConflictDenialCursors(data) ? { ...data } : initialCursors;
            let query = db.collection('auditLogs')
                .where('action', '==', action)
                .orderBy(firestore_1.FieldPath.documentId())
                .limit(purgeLimit);
            if (cursors[action] !== null)
                query = query.startAfter(cursors[action]);
            const page = await transaction.get(query);
            let deleted = 0;
            let malformed = 0;
            for (const document of page.docs) {
                const record = document.data();
                if (Object.keys(record).length !== 3 || record['action'] !== action
                    || record['outcome'] !== 'denied' || typeof record['actorUid'] !== 'string'
                    || !/^[^/]{1,128}$/.test(record['actorUid'])
                    || !(document.createTime instanceof firestore_1.Timestamp)
                    || !(document.readTime instanceof firestore_1.Timestamp)) {
                    malformed++;
                    continue;
                }
                const expirySeconds = document.createTime.seconds + auditRetentionSeconds;
                if (expirySeconds < document.readTime.seconds
                    || (expirySeconds === document.readTime.seconds
                        && document.createTime.nanoseconds <= document.readTime.nanoseconds)) {
                    transaction.delete(document.ref);
                    deleted++;
                }
            }
            const mayHaveMoreAfterCursor = page.size === purgeLimit;
            cursors[action] = mayHaveMoreAfterCursor ? page.docs[page.size - 1].id : null;
            transaction.set(stateRef, cursors);
            return { deleted, malformed, mayHaveMoreAfterCursor };
        });
        deletedCount += result.deleted;
        actions.push({ action, mayHaveMoreAfterCursor: result.mayHaveMoreAfterCursor });
        if (result.malformed) {
            (0, logger_1.warn)('Support conflict-denial retention skipped malformed records.', {
                action, count: result.malformed,
            });
        }
        if (result.mayHaveMoreAfterCursor) {
            (0, logger_1.warn)('Support conflict-denial retention page is full; additional records may follow.', {
                action,
            });
        }
    }
    return { deletedCount, actions };
}
async function purgeRetainedDocument(db, documentRef, now) {
    return db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(documentRef);
        const data = snapshot.data();
        const collectionName = documentRef.parent.id;
        if (collectionName === 'auditLogs'
            && conflictDenialActions.some((action) => action === data?.['action']))
            return false;
        if (!data || !(data['retentionAt'] instanceof firestore_1.Timestamp)
            || data['retentionAt'].toMillis() > now.toMillis())
            return false;
        const isReviewHistoryAudit = collectionName === 'auditLogs'
            && typeof data['reviewCaseId'] === 'string';
        const caseId = collectionName === 'stayReviews'
            ? data['moderationCaseId']
            : isReviewHistoryAudit ? data['reviewCaseId'] : data['caseId'];
        let caseData;
        let isReviewCase = false;
        let activeReviewHold = false;
        if (typeof caseId === 'string') {
            if (!idPattern.test(caseId))
                return false;
            const caseSnapshot = await transaction.get(db.doc(`moderationCases/${caseId}`));
            caseData = caseSnapshot.data();
            if (!caseData && !isReviewHistoryAudit)
                return false;
            isReviewCase = caseData?.['targetType'] === 'stayReview';
            if (caseData && !isReviewCase
                && caseData['legalHold'] !== undefined && caseData['legalHold'] !== false)
                return false;
            if (isReviewCase && caseData) {
                if (caseData['status'] !== 'closed'
                    || !(caseData['retentionAt'] instanceof firestore_1.Timestamp)
                    || caseData['retentionAt'].toMillis() > now.toMillis())
                    return false;
                if (caseData['caseId'] !== caseId
                    || typeof caseData['targetId'] !== 'string'
                    || !idPattern.test(caseData['targetId'])
                    || digest(`case\0stayReview\0${caseData['targetId']}`) !== caseId
                    || caseData['targetUid'] !== caseData['reviewAuthorUid']
                    || typeof caseData['reviewAuthorUid'] !== 'string'
                    || typeof caseData['reviewSubjectUid'] !== 'string'
                    || caseData['reviewAuthorUid'] === caseData['reviewSubjectUid']
                    || !(caseData['closedAt'] instanceof firestore_1.Timestamp))
                    return false;
                activeReviewHold = caseData['legalHold'] === true;
                if (caseData['legalHold'] !== undefined
                    && typeof caseData['legalHold'] !== 'boolean') {
                    (0, logger_1.warn)('Ignoring a malformed review legal hold during retention.', { caseId });
                }
            }
            if (isReviewHistoryAudit) {
                const validCompactAction = [
                    'stay_review_appeal_retained',
                    'stay_review_decision_retained',
                    'stay_review_case_audit_retained',
                ].includes(String(data['action']));
                if (!validCompactAction
                    || data['auditId'] !== documentRef.id
                    || data['reviewCaseId'] !== caseId)
                    return false;
                if (caseData) {
                    const validLinkedCase = isReviewCase
                        && caseData['caseId'] === caseId
                        && typeof caseData['targetId'] === 'string'
                        && digest(`case\0stayReview\0${caseData['targetId']}`) === caseId
                        && caseData['targetUid'] === caseData['reviewAuthorUid']
                        && typeof caseData['reviewAuthorUid'] === 'string'
                        && typeof caseData['reviewSubjectUid'] === 'string'
                        && caseData['reviewAuthorUid'] !== caseData['reviewSubjectUid']
                        && caseData['status'] === 'closed'
                        && caseData['closedAt'] instanceof firestore_1.Timestamp
                        && caseData['retentionAt'] instanceof firestore_1.Timestamp
                        && validHeldReviewHistory(documentRef, data, caseId, caseData);
                    if (activeReviewHold && validLinkedCase)
                        return false;
                    if (activeReviewHold && !validLinkedCase) {
                        (0, logger_1.warn)('Ignoring an invalidly linked review legal hold during retention.', { caseId });
                    }
                }
            }
            else if (isReviewCase && caseData) {
                if (data['legalHold'] !== undefined && data['legalHold'] !== false
                    && collectionName !== 'appeals' && collectionName !== 'moderationActions') {
                    (0, logger_1.warn)('Ignoring a document-level hold on review content during review retention.', {
                        collection: collectionName,
                        documentId: documentRef.id,
                    });
                }
                if (collectionName === 'appeals'
                    && (data['caseId'] !== caseId || data['targetUid'] !== caseData['reviewAuthorUid']
                        || data['contentTargetType'] !== 'stayReview'
                        || data['contentTargetId'] !== caseData['targetId']
                        || typeof data['decisionActionId'] !== 'string'
                        || !idPattern.test(data['decisionActionId'])))
                    return false;
                if (collectionName === 'moderationActions') {
                    const reviewAction = data['targetType'] === 'stayReview'
                        && data['targetId'] === caseData['targetId'];
                    const appealDecision = data['action'] === 'appeal_decided'
                        && ['upheld', 'overturned'].includes(data['outcome'])
                        && data['createdAt'] instanceof firestore_1.Timestamp;
                    if (data['caseId'] !== caseId
                        || data['targetUid'] !== caseData['reviewAuthorUid']
                        || !reviewAction && !appealDecision)
                        return false;
                }
                if (collectionName === 'reports' && data['caseId'] !== caseId)
                    return false;
            }
        }
        else if (collectionName === 'appeals'
            || collectionName === 'communityModerationEvidence') {
            return false;
        }
        if (!isReviewCase && !isReviewHistoryAudit
            && data['legalHold'] !== undefined && data['legalHold'] !== false)
            return false;
        let reporterStatus = null;
        let appealEvents = null;
        let activeContentAppeal = null;
        let removedContentRef = null;
        let removedContent = null;
        let retentionAuditRef = null;
        let retentionAudit = null;
        let historyAuditRef = null;
        let historyAudit = null;
        let publishedReviewProjectionRef = null;
        let publishedReviewStatsRef = null;
        let publishedReviewStats;
        let eraseRemovedContent = false;
        let preservePendingReviewAction = false;
        let scrubPendingReviewAppeal = false;
        if (collectionName === 'reports') {
            reporterStatus = await transaction.get(db.doc(`reportStatuses/${documentRef.id}`));
        }
        if (collectionName === 'appeals') {
            appealEvents = await transaction.get(documentRef.collection('events').limit(451));
            if (!(isReviewCase ? reviewAppealIsResolved(data) : appealIsResolved(data))) {
                if (!isReviewCase)
                    return false;
                scrubPendingReviewAppeal = true;
            }
            else if (appealEvents.size > 450) {
                return false;
            }
        }
        if (collectionName === 'communityModerationEvidence') {
            if (typeof data['evidenceId'] !== 'string'
                || !idPattern.test(data['evidenceId'])
                || data['evidenceId'] !== documentRef.id
                || data['targetUid'] !== caseData?.['targetUid']
                || data['targetType'] !== caseData?.['targetType']
                || data['targetId'] !== caseData?.['targetId'])
                return false;
            activeContentAppeal = await transaction.get(db.collection('appeals')
                .where('decisionActionId', '==', data['evidenceId'])
                .limit(51));
            if (activeContentAppeal.size > 50
                || activeContentAppeal.docs.some((appeal) => {
                    const appealData = appeal.data();
                    return !appealIsResolved(appealData)
                        || appealData['caseId'] !== data['caseId']
                        || appealData['targetUid'] !== data['targetUid'];
                }))
                return false;
            const targetType = data['targetType'];
            const targetId = data['targetId'];
            if (targetType === 'communityPost' && typeof targetId === 'string'
                && idPattern.test(targetId)) {
                removedContentRef = db.doc(`communityPosts/${targetId}`);
            }
            else if (targetType === 'communityComment' && typeof targetId === 'string') {
                const [postId, commentId, extra] = targetId.split('/');
                if (extra === undefined && idPattern.test(postId ?? '')
                    && idPattern.test(commentId ?? '')) {
                    removedContentRef = db.doc(`communityPosts/${postId}/comments/${commentId}`);
                }
            }
            if (!removedContentRef)
                return false;
            removedContent = await transaction.get(removedContentRef);
            if (removedContent.exists
                && removedContent.data()?.['authorUid'] !== data['targetUid'])
                return false;
            retentionAuditRef = db.doc(`auditLogs/${digest(`community-retention-purge\0${data['evidenceId']}`)}`);
            retentionAudit = await transaction.get(retentionAuditRef);
        }
        if (collectionName === 'stayReviews') {
            const reviewId = documentRef.id;
            const decisionId = data['moderationDecisionId'];
            const reviewAuthorUid = caseData?.['reviewAuthorUid'];
            const reviewSubjectUid = caseData?.['reviewSubjectUid'];
            const published = data['status'] === 'published';
            if ((!published && data['status'] !== 'moderation_hidden')
                || data['reviewId'] !== reviewId
                || data['moderationCaseId'] !== caseId
                || caseData?.['targetType'] !== 'stayReview'
                || caseData['targetId'] !== reviewId
                || caseData['caseId'] !== caseId
                || caseData['targetUid'] !== data['authorUid']
                || caseData['reviewAuthorUid'] !== data['authorUid']
                || caseData['reviewSubjectUid'] !== data['subjectUid']
                || typeof reviewAuthorUid !== 'string'
                || typeof reviewSubjectUid !== 'string'
                || reviewAuthorUid === reviewSubjectUid
                || data['requestId'] !== caseData['requestId']
                || caseData['status'] !== 'closed'
                || !(caseData['retentionAt'] instanceof firestore_1.Timestamp)
                || caseData['retentionAt'].toMillis() !== data['retentionAt'].toMillis()
                || caseData['retentionAt'].toMillis() > now.toMillis()
                || !Number.isInteger(data['rating'])
                || data['rating'] < 1 || data['rating'] > 5
                || !published && (typeof decisionId !== 'string' || !idPattern.test(decisionId)))
                return false;
            const projectionRef = db.doc(`publishedStayReviews/${reviewId}`);
            const statsRef = db.doc(`profileReviewStats/${reviewSubjectUid}`);
            const [projection, stats] = await Promise.all([
                transaction.get(projectionRef),
                transaction.get(statsRef),
            ]);
            if (published) {
                const projectionData = projection.data();
                const statsData = stats.data();
                if (!projectionData || projectionData['reviewId'] !== reviewId
                    || projectionData['subjectUid'] !== reviewSubjectUid
                    || projectionData['rating'] !== data['rating']
                    || projectionData['status'] !== 'published'
                    || projectionData['text'] !== null
                    || !validReviewStats(statsData, reviewSubjectUid)
                    || statsData['reviewCount'] < 1
                    || statsData['ratingTotal'] < data['rating'])
                    return false;
                publishedReviewProjectionRef = projectionRef;
                publishedReviewStatsRef = statsRef;
                publishedReviewStats = statsData;
            }
            else if (projection.exists) {
                return false;
            }
            retentionAuditRef = db.doc(`auditLogs/${digest(`stay-review-retention-purge\0${reviewId}`)}`);
            retentionAudit = await transaction.get(retentionAuditRef);
            if (retentionAudit.exists) {
                const auditData = retentionAudit.data();
                if (auditData?.['auditId'] !== retentionAuditRef.id
                    || auditData['targetUid'] !== data['authorUid']
                    || auditData['caseId'] !== caseId
                    || auditData['action'] !== 'stay_review_permanently_deleted'
                    || auditData['outcome'] !== 'review_erased')
                    return false;
            }
        }
        if (collectionName === 'moderationActions') {
            const linkedAppeal = await transaction.get(db.collection('appeals')
                .where('decisionActionId', '==', documentRef.id)
                .limit(51));
            if (linkedAppeal.size > 50)
                return false;
            const pendingAppeals = linkedAppeal.docs.filter((appeal) => !(isReviewCase
                ? reviewAppealIsResolved(appeal.data())
                : appealIsResolved(appeal.data())));
            if (pendingAppeals.length) {
                if (!isReviewCase || pendingAppeals.some((appeal) => appeal.data()['caseId'] !== caseId
                    || appeal.data()['targetUid'] !== caseData?.['reviewAuthorUid']))
                    return false;
                preservePendingReviewAction = true;
            }
        }
        if (isReviewCase
            && (collectionName === 'appeals' && reviewAppealIsResolved(data)
                || collectionName === 'moderationActions'
                    && ['stay_review_hidden', 'stay_review_restored'].includes(String(data['action']))
                || collectionName === 'auditLogs'
                    && ['legal_hold_applied', 'legal_hold_released', 'case_updated'].includes(String(data['action'])))) {
            historyAuditRef = db.doc(`auditLogs/${(0, review_moderation_js_1.reviewRetentionHistoryAuditId)(documentRef.path)}`);
            historyAudit = await transaction.get(historyAuditRef);
        }
        if (collectionName === 'communityModerationEvidence') {
            const content = removedContent?.data();
            eraseRemovedContent = content?.['status'] === 'moderation_removed'
                && content['moderationDecisionId'] === data['evidenceId'];
            if (eraseRemovedContent) {
                if (!removedContentRef)
                    return false;
                transaction.update(removedContentRef, {
                    body: '',
                    status: 'deleted',
                    ...(data['targetType'] === 'communityPost' ? {
                        audience: 'private',
                        publishedAt: null,
                        audienceConsentAt: null,
                        audienceConsentVersion: null,
                    } : {}),
                    moderationDecisionId: null,
                    updatedAt: now,
                });
            }
            if (!retentionAuditRef || !retentionAudit)
                return false;
            if (!retentionAudit.exists) {
                transaction.create(retentionAuditRef, {
                    auditId: retentionAuditRef.id,
                    actorUid: 'system:trust-safety-retention',
                    targetUid: data['targetUid'],
                    caseId: data['caseId'],
                    action: eraseRemovedContent
                        ? 'community_content_permanently_deleted'
                        : 'community_moderation_evidence_purged',
                    reason: 'The 180-day retention period elapsed with no legal hold or unresolved appeal.',
                    outcome: eraseRemovedContent ? 'content_erased' : 'evidence_purged',
                    createdAt: now,
                    retentionAt: null,
                });
            }
        }
        if (collectionName === 'stayReviews') {
            if (!retentionAuditRef || !retentionAudit)
                return false;
            if (!retentionAudit.exists) {
                transaction.create(retentionAuditRef, {
                    auditId: retentionAuditRef.id,
                    actorUid: 'system:trust-safety-retention',
                    targetUid: data['authorUid'],
                    caseId: data['moderationCaseId'],
                    action: 'stay_review_permanently_deleted',
                    reason: 'The 180-day review moderation retention period elapsed.',
                    outcome: 'review_erased',
                    createdAt: now,
                    retentionAt: null,
                });
            }
        }
        if (historyAuditRef && historyAudit && !historyAudit.exists) {
            const isAppeal = collectionName === 'appeals';
            const isCaseAudit = collectionName === 'auditLogs';
            transaction.create(historyAuditRef, {
                auditId: historyAuditRef.id,
                reviewCaseId: caseId,
                reviewId: isReviewCase ? caseData?.['targetId'] : null,
                targetUid: typeof data['targetUid'] === 'string' ? data['targetUid'] : null,
                actorUid: typeof (isAppeal ? data['decidedBy'] : data['actorUid']) === 'string'
                    ? isAppeal ? data['decidedBy'] : data['actorUid']
                    : null,
                action: isAppeal ? 'stay_review_appeal_retained'
                    : isCaseAudit ? 'stay_review_case_audit_retained' : 'stay_review_decision_retained',
                decisionActionId: isAppeal ? data['decisionActionId'] ?? null
                    : isCaseAudit ? null : documentRef.id,
                appealId: isAppeal ? documentRef.id : null,
                decision: !isAppeal && !isCaseAudit
                    && ['stay_review_hidden', 'stay_review_restored'].includes(data['action'])
                    ? data['action'] : null,
                event: isCaseAudit && ['legal_hold_applied', 'legal_hold_released', 'case_updated']
                    .includes(data['action']) ? data['action'] : null,
                status: isCaseAudit && ['new', 'investigating', 'resolved', 'closed']
                    .includes(data['status']) ? data['status'] : null,
                resolution: isCaseAudit && ['substantiated', 'unsubstantiated']
                    .includes(data['resolution']) ? data['resolution'] : null,
                outcome: isAppeal || ['upheld', 'overturned', 'modified'].includes(data['outcome'])
                    ? data['outcome'] : null,
                decidedAt: isAppeal ? data['decidedAt']
                    : data['createdAt'] instanceof firestore_1.Timestamp ? data['createdAt'] : null,
                createdAt: now,
                retentionAt: firestore_1.Timestamp.fromMillis(now.toMillis() + policy_js_1.TRUST_SAFETY_POLICY.securityAuditRetentionDays * 86_400_000),
            });
        }
        if (reporterStatus?.exists)
            transaction.delete(reporterStatus.ref);
        if (publishedReviewProjectionRef && publishedReviewStatsRef && publishedReviewStats) {
            transaction.delete(publishedReviewProjectionRef);
            transaction.update(publishedReviewStatsRef, {
                reviewCount: publishedReviewStats['reviewCount'] - 1,
                ratingTotal: publishedReviewStats['ratingTotal'] - data['rating'],
                updatedAt: now,
            });
        }
        if (scrubPendingReviewAppeal) {
            for (const event of (appealEvents?.docs ?? []).slice(0, 450))
                transaction.delete(event.ref);
            transaction.update(documentRef, {
                reason: null,
                additionalEvidence: null,
                decisionReason: null,
                contentPurgedAt: now,
                retentionAt: (appealEvents?.size ?? 0) > 450 ? data['retentionAt'] : null,
            });
            return true;
        }
        if (preservePendingReviewAction) {
            transaction.update(documentRef, {
                reason: null,
                evidence: null,
                contentPurgedAt: now,
                retentionAt: null,
            });
            return true;
        }
        for (const event of appealEvents?.docs ?? [])
            transaction.delete(event.ref);
        transaction.delete(documentRef);
        return true;
    });
}
async function purgeCaseShell(db, caseRef, now) {
    return db.runTransaction(async (transaction) => {
        const caseSnapshot = await transaction.get(caseRef);
        const caseData = caseSnapshot.data();
        if (!caseData || !(caseData['retentionAt'] instanceof firestore_1.Timestamp)
            || caseData['retentionAt'].toMillis() > now.toMillis()
            || caseData['targetType'] !== 'stayReview'
                && caseData['legalHold'] !== undefined && caseData['legalHold'] !== false)
            return false;
        const caseId = caseRef.id;
        if (caseData['targetType'] === 'stayReview') {
            if (caseData['status'] !== 'closed'
                || !(caseData['closedAt'] instanceof firestore_1.Timestamp)
                || caseData['caseId'] !== caseId
                || typeof caseData['targetId'] !== 'string'
                || !idPattern.test(caseData['targetId'])
                || digest(`case\0stayReview\0${caseData['targetId']}`) !== caseId
                || caseData['targetUid'] !== caseData['reviewAuthorUid']
                || typeof caseData['reviewAuthorUid'] !== 'string'
                || typeof caseData['reviewSubjectUid'] !== 'string'
                || caseData['reviewAuthorUid'] === caseData['reviewSubjectUid'])
                return false;
            const [notes, holdEvents] = await Promise.all([
                transaction.get(caseRef.collection('notes').limit(451)),
                transaction.get(caseRef.collection('legalHoldEvents').limit(451)),
            ]);
            const noteDocs = notes.docs.slice(0, 450);
            const holdEventDocs = holdEvents.docs.slice(0, Math.max(0, 450 - noteDocs.length));
            const hasMoreChildren = notes.size > noteDocs.length || holdEvents.size > holdEventDocs.length;
            const wasCompacted = caseData['retentionState'] === 'review_metadata_only';
            const nextHold = typeof caseData['legalHold'] === 'boolean'
                ? caseData['legalHold'] : false;
            const compactedFields = {
                retentionState: 'review_metadata_only',
                requestId: null,
                reporterUids: null,
                conflictUids: null,
                reportCount: null,
                assignedTo: null,
                resolution: null,
                openedAt: null,
                legalHold: nextHold,
                legalHoldUpdatedAt: null,
                legalHoldUpdatedBy: null,
                updatedAt: now,
            };
            const related = await Promise.all([
                ...retainedCollections.filter((collectionName) => collectionName !== 'auditLogs').map((collectionName) => transaction.get(db.collection(collectionName).where('caseId', '==', caseId).limit(1))),
                transaction.get(db.collectionGroup('items').where('caseId', '==', caseId).limit(1)),
                transaction.get(db.collection('stayReviews')
                    .where('moderationCaseId', '==', caseId).limit(1)),
            ]);
            const linkedAuditLogs = await transaction.get(db.collection('auditLogs')
                .where('caseId', '==', caseId).limit(51));
            const hasRetainedAudit = linkedAuditLogs.size > 50 || linkedAuditLogs.docs.some((audit) => audit.data()['action'] !== 'stay_review_permanently_deleted'
                && (!(audit.data()['retentionAt'] instanceof firestore_1.Timestamp)
                    || audit.data()['retentionAt'].toMillis() > now.toMillis()));
            for (const note of noteDocs)
                transaction.delete(note.ref);
            for (const event of holdEventDocs)
                transaction.delete(event.ref);
            const keepCase = caseData['legalHold'] === true
                || related.some((query) => !query.empty)
                || hasRetainedAudit;
            if (hasMoreChildren || keepCase) {
                if (!wasCompacted || hasMoreChildren || caseData['legalHold'] !== nextHold) {
                    transaction.update(caseRef, compactedFields);
                }
                return hasMoreChildren || !wasCompacted;
            }
            transaction.delete(caseRef);
            return true;
        }
        const related = await Promise.all([
            ...retainedCollections.filter((collectionName) => collectionName !== 'auditLogs').map((collectionName) => transaction.get(db.collection(collectionName).where('caseId', '==', caseId).limit(1))),
            transaction.get(db.collectionGroup('items').where('caseId', '==', caseId).limit(1)),
            transaction.get(db.collection('stayReviews')
                .where('moderationCaseId', '==', caseId).limit(1)),
        ]);
        if (related.some((query) => !query.empty))
            return false;
        const linkedAuditLogs = await transaction.get(db.collection('auditLogs')
            .where('caseId', '==', caseId).limit(51));
        if (linkedAuditLogs.size > 50 || linkedAuditLogs.docs.some((audit) => audit.data()['action'] !== 'stay_review_permanently_deleted'
            && (!(audit.data()['retentionAt'] instanceof firestore_1.Timestamp)
                || audit.data()['retentionAt'].toMillis() > now.toMillis())))
            return false;
        const [notes, holdEvents] = await Promise.all([
            transaction.get(caseRef.collection('notes').limit(451)),
            transaction.get(caseRef.collection('legalHoldEvents').limit(451)),
        ]);
        if (notes.size > 450 || holdEvents.size > 450
            || notes.size + holdEvents.size > 450)
            return false;
        if (holdEvents.docs.some((event) => !(event.data()['retentionAt'] instanceof firestore_1.Timestamp)
            || event.data()['retentionAt'].toMillis() > now.toMillis()))
            return false;
        for (const note of notes.docs)
            transaction.delete(note.ref);
        for (const event of holdEvents.docs)
            transaction.delete(event.ref);
        transaction.delete(caseRef);
        return true;
    });
}
