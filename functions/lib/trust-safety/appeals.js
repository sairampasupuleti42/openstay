"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.decideModerationAppeal = exports.claimAppealForReview = exports.listAppealsForReview = exports.getMyModerationAppeal = exports.listMyAppealableDecisions = exports.listMyModerationAppeals = exports.submitModerationAppeal = void 0;
exports.submitAppeal = submitAppeal;
exports.listMemberAppeals = listMemberAppeals;
exports.listAppealableDecisions = listAppealableDecisions;
exports.getMemberAppeal = getMemberAppeal;
exports.listReviewAppeals = listReviewAppeals;
exports.claimAppeal = claimAppeal;
exports.decideAppeal = decideAppeal;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const app_check_js_1 = require("../app-check.js");
const firestore_db_js_1 = require("../firestore-db.js");
const community_moderation_js_1 = require("./community-moderation.js");
const review_moderation_js_1 = require("./review-moderation.js");
const policy_js_1 = require("./policy.js");
const callableOptions = {
    region: 'us-central1',
    enforceAppCheck: app_check_js_1.enforceAppCheck,
};
const idPattern = /^[a-f0-9]{64}$/;
const idempotencyPattern = /^[A-Za-z0-9_-]{16,128}$/;
const pageSize = 25;
exports.submitModerationAppeal = (0, https_1.onCall)(callableOptions, (request) => submitAppeal(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.listMyModerationAppeals = (0, https_1.onCall)(callableOptions, (request) => listMemberAppeals(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.listMyAppealableDecisions = (0, https_1.onCall)(callableOptions, (request) => listAppealableDecisions(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.getMyModerationAppeal = (0, https_1.onCall)(callableOptions, (request) => getMemberAppeal(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.listAppealsForReview = (0, https_1.onCall)(callableOptions, (request) => listReviewAppeals(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.claimAppealForReview = (0, https_1.onCall)(callableOptions, (request) => claimAppeal(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.decideModerationAppeal = (0, https_1.onCall)(callableOptions, (request) => decideAppeal(request, (0, firestore_db_js_1.getTargetFirestore)()));
function caller(request) {
    const uid = request.auth?.uid;
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to continue.');
    if (request.auth?.token.email_verified !== true) {
        throw new https_1.HttpsError('failed-precondition', 'Verify your email before continuing.');
    }
    return uid;
}
function latestTimestamp(first, second) {
    return first && first.toMillis() > second.toMillis() ? first : second;
}
function inputObject(data, fields) {
    if (!data || typeof data !== 'object' || Array.isArray(data)
        || Object.keys(data).some((key) => !fields.includes(key))) {
        throw new https_1.HttpsError('invalid-argument', 'The appeal request is invalid.');
    }
    return data;
}
function text(value, maxLength) {
    return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;
}
function digest(value) {
    return (0, node_crypto_1.createHash)('sha256').update(value).digest('hex');
}
function selectedScope(value) {
    return typeof value === 'string'
        && policy_js_1.RESTRICTION_SCOPES.includes(value);
}
function activeReporters(data) {
    const reporters = data?.['reporterUids'];
    return Array.isArray(reporters) && reporters.every((uid) => typeof uid === 'string')
        ? reporters
        : [];
}
function assertIndependentReviewer(appeal, action, caseData, reviewerUid) {
    const conflicts = caseData?.['conflictUids'];
    const reporters = caseData?.['reporterUids'];
    const retainedReviewCase = caseData?.['retentionState'] === 'review_metadata_only'
        && caseData['targetType'] === 'stayReview'
        && caseData['status'] === 'closed'
        && caseData['targetUid'] === caseData['reviewAuthorUid']
        && typeof caseData['reviewAuthorUid'] === 'string'
        && typeof caseData['reviewSubjectUid'] === 'string'
        && caseData['reviewAuthorUid'] !== caseData['reviewSubjectUid'];
    if (appeal['targetUid'] === reviewerUid
        || action['actorUid'] === reviewerUid
        || activeReporters(caseData).includes(reviewerUid)
        || Array.isArray(conflicts) && conflicts.includes(reviewerUid)
        || caseData?.['reviewAuthorUid'] === reviewerUid
        || caseData?.['reviewSubjectUid'] === reviewerUid
        || conflicts !== undefined && !(retainedReviewCase && conflicts === null)
            && (!Array.isArray(conflicts)
                || !conflicts.every((value) => typeof value === 'string'))
        || reporters !== undefined && !(retainedReviewCase && reporters === null)
            && (!Array.isArray(reporters)
                || !reporters.every((value) => typeof value === 'string'))) {
        throw new https_1.HttpsError('permission-denied', 'An independent reviewer is required.');
    }
}
async function submitAppeal(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, [
        'decisionActionId', 'reason', 'additionalEvidence', 'idempotencyKey',
    ]);
    const { decisionActionId, reason, additionalEvidence, idempotencyKey } = input;
    if (typeof decisionActionId !== 'string' || !idPattern.test(decisionActionId)
        || !text(reason, 4000)
        || (additionalEvidence !== undefined && !text(additionalEvidence, 8000))
        || typeof idempotencyKey !== 'string' || !idempotencyPattern.test(idempotencyKey)) {
        throw new https_1.HttpsError('invalid-argument', 'The appeal details are invalid.');
    }
    const appealId = digest(`appeal\0${uid}\0${decisionActionId}`);
    const appealRef = db.doc(`appeals/${appealId}`);
    const actionRef = db.doc(`moderationActions/${decisionActionId}`);
    const userRef = db.doc(`users/${uid}`);
    const operationId = digest(`appeal-submit\0${uid}\0${idempotencyKey}`);
    const operationRef = db.doc(`appealOperations/${operationId}`);
    return db.runTransaction(async (transaction) => {
        const [existingAppeal, existingOperation, action, user] = await Promise.all([
            transaction.get(appealRef),
            transaction.get(operationRef),
            transaction.get(actionRef),
            transaction.get(userRef),
        ]);
        if (existingOperation.exists) {
            const saved = existingOperation.data();
            if (saved?.['appealId'] !== appealId || saved?.['reason'] !== reason.trim()
                || saved?.['additionalEvidence'] !== (typeof additionalEvidence === 'string'
                    ? additionalEvidence.trim() : null)) {
                throw new https_1.HttpsError('already-exists', 'This appeal key was used for different details.');
            }
            return { appealId, status: 'submitted' };
        }
        if (['deleted', 'deletion_pending'].includes(user.data()?.['accountStatus'])) {
            throw new https_1.HttpsError('permission-denied', 'This account cannot submit an appeal.');
        }
        const decision = action.data();
        if (!decision || decision['targetUid'] !== uid
            || !['warning_issued', 'restriction_applied', 'community_content_removed', 'stay_review_hidden']
                .includes(String(decision['action']))) {
            throw new https_1.HttpsError('not-found', 'This decision is not eligible for appeal.');
        }
        if (decision['action'] === 'community_content_removed'
            || decision['action'] === 'stay_review_hidden') {
            const notifiedAt = decision['notifiedAt'] instanceof firestore_1.Timestamp
                ? decision['notifiedAt']
                : decision['createdAt'] instanceof firestore_1.Timestamp ? decision['createdAt'] : null;
            if (!notifiedAt || firestore_1.Timestamp.now().toMillis() > notifiedAt.toMillis() + 30 * 86_400_000) {
                throw new https_1.HttpsError('failed-precondition', 'The appeal deadline has passed.');
            }
        }
        if (existingAppeal.exists) {
            throw new https_1.HttpsError('already-exists', 'An appeal has already been submitted for this decision.');
        }
        const appealCaseId = decision['caseId'];
        if (typeof appealCaseId !== 'string' || !idPattern.test(appealCaseId)) {
            throw new https_1.HttpsError('failed-precondition', 'The decision requires attention.');
        }
        const caseSnapshot = await transaction.get(db.doc(`moderationCases/${appealCaseId}`));
        const appealCase = caseSnapshot.data();
        if (!appealCase) {
            throw new https_1.HttpsError('failed-precondition', 'The decision case is unavailable.');
        }
        if (decision['action'] === 'community_content_removed') {
            const targetType = decision['targetType'];
            const targetId = decision['targetId'];
            const contentRef = targetType === 'communityPost' && typeof targetId === 'string'
                && idPattern.test(targetId)
                ? db.doc(`communityPosts/${targetId}`)
                : targetType === 'communityComment' && typeof targetId === 'string'
                    && idPattern.test(targetId.split('/')[0] ?? '')
                    && idPattern.test(targetId.split('/')[1] ?? '')
                    && targetId.split('/').length === 2
                    ? db.doc(`communityPosts/${targetId.split('/')[0]}/comments/${targetId.split('/')[1]}`)
                    : null;
            if (!contentRef) {
                throw new https_1.HttpsError('failed-precondition', 'The original content is unavailable.');
            }
            const content = (await transaction.get(contentRef)).data();
            if (content?.['status'] !== 'moderation_removed'
                || content['moderationDecisionId'] !== decisionActionId) {
                throw new https_1.HttpsError('failed-precondition', 'This removal is no longer appealable.');
            }
        }
        else if (decision['action'] === 'stay_review_hidden') {
            const reviewId = decision['targetId'];
            const review = typeof reviewId === 'string' && idPattern.test(reviewId)
                ? (await transaction.get(db.doc(`stayReviews/${reviewId}`))).data()
                : undefined;
            if (appealCase['targetType'] !== 'stayReview'
                || appealCase['targetId'] !== reviewId
                || appealCase['reviewAuthorUid'] !== uid
                || !review || review['authorUid'] !== uid
                || review['status'] !== 'moderation_hidden'
                || review['moderationCaseId'] !== appealCaseId
                || review['moderationDecisionId'] !== decisionActionId) {
                throw new https_1.HttpsError('failed-precondition', 'This review is no longer appealable.');
            }
        }
        const now = firestore_1.Timestamp.now();
        if (decision['action'] === 'community_content_removed') {
            await (0, community_moderation_js_1.queueModerationNotification)(transaction, db, uid, appealId, 'community_appeal_submitted', now);
        }
        else if (decision['action'] === 'stay_review_hidden') {
            await (0, community_moderation_js_1.queueModerationNotification)(transaction, db, uid, appealId, 'stay_review_appeal_submitted', now);
        }
        transaction.create(appealRef, {
            appealId,
            decisionActionId,
            caseId: appealCaseId,
            targetUid: uid,
            originalDecisionActorUid: decision['actorUid'],
            status: 'submitted',
            reason: reason.trim(),
            submittedAt: now,
            updatedAt: now,
            assignedTo: null,
            legalHold: false,
            retentionAt: null,
            originalRestrictionId: decision['restrictionId'] ?? null,
            originalScope: decision['scope'] ?? null,
            originalLevel: decision['level'] ?? 1,
            ...(decision['action'] === 'community_content_removed' ? {
                contentTargetType: decision['targetType'],
                contentTargetId: decision['targetId'],
                evidenceId: decision['evidenceId'],
            } : {}),
            ...(decision['action'] === 'stay_review_hidden' ? {
                contentTargetType: 'stayReview',
                contentTargetId: decision['targetId'],
                evidenceId: decision['targetId'],
            } : {}),
            additionalEvidence: typeof additionalEvidence === 'string'
                ? additionalEvidence.trim() : null,
            submissionOperationId: operationId,
        });
        transaction.create(operationRef, {
            operationId,
            appealId,
            caseId: appealCaseId,
            reason: reason.trim(),
            additionalEvidence: typeof additionalEvidence === 'string'
                ? additionalEvidence.trim() : null,
            createdAt: now,
            retentionAt: null,
        });
        transaction.create(appealRef.collection('events').doc((0, node_crypto_1.randomUUID)()), {
            actorUid: uid,
            event: 'appeal_submitted',
            createdAt: now,
        });
        return { appealId, status: 'submitted' };
    });
}
async function listMemberAppeals(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['cursor']);
    const cursor = input['cursor'];
    if (cursor !== null && (typeof cursor !== 'string' || !idPattern.test(cursor))) {
        throw new https_1.HttpsError('invalid-argument', 'The appeal cursor is invalid.');
    }
    let query = db.collection('appeals')
        .where('targetUid', '==', uid)
        .orderBy('submittedAt', 'desc')
        .limit(pageSize + 1);
    if (typeof cursor === 'string') {
        const cursorDoc = await db.doc(`appeals/${cursor}`).get();
        if (cursorDoc.data()?.['targetUid'] !== uid
            || !(cursorDoc.data()?.['submittedAt'] instanceof firestore_1.Timestamp)) {
            throw new https_1.HttpsError('invalid-argument', 'The appeal cursor is invalid.');
        }
        query = query.startAfter(cursorDoc);
    }
    const snapshot = await query.get();
    const docs = snapshot.docs.slice(0, pageSize);
    return {
        items: docs.map((doc) => ({
            appealId: doc.id,
            status: doc.data()['status'],
            submittedAt: doc.data()['submittedAt'].toDate().toISOString(),
        })),
        nextCursor: snapshot.size > pageSize ? docs[docs.length - 1]?.id ?? null : null,
    };
}
async function listAppealableDecisions(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['cursor']);
    const cursor = input['cursor'];
    if (cursor !== null && (typeof cursor !== 'string' || !idPattern.test(cursor))) {
        throw new https_1.HttpsError('invalid-argument', 'The decision cursor is invalid.');
    }
    let query = db.collection('moderationActions')
        .where('targetUid', '==', uid)
        .where('action', 'in', ['warning_issued', 'restriction_applied'])
        .orderBy('createdAt', 'desc')
        .limit(pageSize + 1);
    if (typeof cursor === 'string') {
        const cursorDoc = await db.doc(`moderationActions/${cursor}`).get();
        if (cursorDoc.data()?.['targetUid'] !== uid
            || !(cursorDoc.data()?.['createdAt'] instanceof firestore_1.Timestamp)) {
            throw new https_1.HttpsError('invalid-argument', 'The decision cursor is invalid.');
        }
        query = query.startAfter(cursorDoc);
    }
    const snapshot = await query.get();
    const docs = snapshot.docs.slice(0, pageSize);
    const eligible = docs.filter((doc) => doc.data()['targetUid'] === uid);
    const appealRefs = eligible.map((doc) => db.doc(`appeals/${digest(`appeal\0${uid}\0${doc.id}`)}`));
    const existingAppeals = appealRefs.length ? await db.getAll(...appealRefs) : [];
    const appealed = new Set(existingAppeals.filter((appeal) => appeal.exists)
        .map((appeal) => appeal.data()?.['decisionActionId']));
    const appealable = eligible.filter((doc) => !appealed.has(doc.id));
    return {
        items: appealable.map((doc) => ({
            decisionActionId: doc.id,
            action: doc.data()['action'],
            scope: doc.data()['scope'] ?? null,
            level: doc.data()['level'] ?? 1,
            reason: doc.data()['reason'],
            restrictionEndsAt: doc.data()['restrictionEndsAt'] instanceof firestore_1.Timestamp
                ? doc.data()['restrictionEndsAt'].toDate().toISOString()
                : null,
            createdAt: doc.data()['createdAt'].toDate().toISOString(),
        })),
        nextCursor: snapshot.size > pageSize ? docs[docs.length - 1]?.id ?? null : null,
    };
}
async function getMemberAppeal(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['appealId']);
    const appealId = input['appealId'];
    if (typeof appealId !== 'string' || !idPattern.test(appealId)) {
        throw new https_1.HttpsError('invalid-argument', 'The appeal ID is invalid.');
    }
    const snapshot = await db.doc(`appeals/${appealId}`).get();
    const data = snapshot.data();
    if (!data || data['targetUid'] !== uid) {
        throw new https_1.HttpsError('not-found', 'This appeal could not be found.');
    }
    return {
        appealId,
        status: data['status'],
        reason: data['reason'],
        additionalEvidence: data['additionalEvidence'] ?? null,
        outcome: data['outcome'] ?? null,
        decisionReason: data['decisionReason'] ?? null,
        submittedAt: data['submittedAt'] instanceof firestore_1.Timestamp
            ? data['submittedAt'].toDate().toISOString()
            : null,
    };
}
async function listReviewAppeals(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['cursor']);
    const cursor = input['cursor'];
    if (cursor !== null && (typeof cursor !== 'string' || !idPattern.test(cursor))) {
        throw new https_1.HttpsError('invalid-argument', 'The appeal cursor is invalid.');
    }
    await db.runTransaction(async (transaction) => (0, policy_js_1.assertStaffPermission)(transaction, db, uid, 'appeals.review'));
    let query = db.collection('appeals')
        .where('status', 'in', ['submitted', 'under_review'])
        .orderBy('submittedAt', 'asc')
        .limit(pageSize + 1);
    if (typeof cursor === 'string') {
        const cursorDoc = await db.doc(`appeals/${cursor}`).get();
        if (!(cursorDoc.data()?.['submittedAt'] instanceof firestore_1.Timestamp)) {
            throw new https_1.HttpsError('invalid-argument', 'The appeal cursor is invalid.');
        }
        query = query.startAfter(cursorDoc);
    }
    const snapshot = await query.get();
    const docs = snapshot.docs.slice(0, pageSize);
    const relatedRefs = docs.flatMap((doc) => [
        db.doc(`moderationActions/${doc.data()['decisionActionId']}`),
        db.doc(`moderationCases/${doc.data()['caseId']}`),
    ]);
    const relatedSnapshots = relatedRefs.length ? await db.getAll(...relatedRefs) : [];
    const evidenceRefs = docs.map((doc, index) => {
        const action = relatedSnapshots[index * 2]?.data();
        return typeof action?.['evidenceId'] === 'string'
            ? db.doc(`communityModerationEvidence/${action['evidenceId']}`)
            : null;
    });
    const evidenceSnapshots = evidenceRefs.some(Boolean)
        ? await db.getAll(...evidenceRefs.filter((ref) => ref !== null))
        : [];
    const evidenceById = new Map(evidenceSnapshots.map((evidence) => [evidence.id, evidence.data()]));
    const reviewRefs = docs.map((doc, index) => {
        const action = relatedSnapshots[index * 2]?.data();
        const targetId = action?.['targetId'];
        return action?.['action'] === 'stay_review_hidden'
            && typeof targetId === 'string' && idPattern.test(targetId)
            ? db.doc(`stayReviews/${targetId}`)
            : null;
    });
    const reviewSnapshots = reviewRefs.some(Boolean)
        ? await db.getAll(...reviewRefs.filter((ref) => ref !== null))
        : [];
    const reviewById = new Map(reviewSnapshots.map((review) => [review.id, review.data()]));
    const items = docs.flatMap((doc, index) => {
        const appeal = doc.data();
        const action = relatedSnapshots[index * 2]?.data();
        const caseData = relatedSnapshots[index * 2 + 1]?.data();
        if (!action || !caseData) {
            throw new https_1.HttpsError('failed-precondition', 'An appeal requires attention.');
        }
        const conflicts = caseData['conflictUids'];
        if (appeal['targetUid'] === uid
            || action['actorUid'] === uid
            || activeReporters(caseData).includes(uid)
            || caseData['reviewAuthorUid'] === uid
            || caseData['reviewSubjectUid'] === uid
            || Array.isArray(conflicts) && conflicts.includes(uid)
            || conflicts !== undefined && (!Array.isArray(conflicts)
                || !conflicts.every((value) => typeof value === 'string'))) {
            return [];
        }
        return [{
                appealId: doc.id,
                caseId: appeal['caseId'],
                status: appeal['status'],
                reason: appeal['reason'],
                decision: {
                    action: action['action'],
                    reason: action['reason'],
                    scope: action['scope'] ?? null,
                    level: action['level'] ?? null,
                },
                ...(action['action'] === 'community_content_removed' ? {
                    additionalEvidence: appeal['additionalEvidence'] ?? null,
                    contentEvidence: typeof action['evidenceId'] === 'string'
                        ? evidenceById.get(action['evidenceId'])?.['body'] ?? null
                        : null,
                    targetType: action['targetType'],
                    targetId: action['targetId'],
                } : {}),
                ...(action['action'] === 'stay_review_hidden' ? {
                    contentEvidence: reviewById.get(String(action['targetId']))?.['text'] ?? null,
                    reviewRating: reviewById.get(String(action['targetId']))?.['rating'] ?? null,
                    targetType: 'stayReview',
                } : {}),
                submittedAt: appeal['submittedAt'].toDate().toISOString(),
            }];
    });
    return {
        items,
        nextCursor: snapshot.size > pageSize ? docs[docs.length - 1]?.id ?? null : null,
    };
}
async function claimAppeal(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['appealId']);
    const appealId = input['appealId'];
    if (typeof appealId !== 'string' || !idPattern.test(appealId)) {
        throw new https_1.HttpsError('invalid-argument', 'The appeal ID is invalid.');
    }
    const appealRef = db.doc(`appeals/${appealId}`);
    return db.runTransaction(async (transaction) => {
        const [appealSnapshot, role] = await Promise.all([
            transaction.get(appealRef),
            (0, policy_js_1.assertStaffPermission)(transaction, db, uid, 'appeals.review'),
        ]);
        const appeal = appealSnapshot.data();
        if (!appeal)
            throw new https_1.HttpsError('not-found', 'This appeal could not be found.');
        const actionId = appeal['decisionActionId'];
        const caseId = appeal['caseId'];
        if (typeof actionId !== 'string' || typeof caseId !== 'string') {
            throw new https_1.HttpsError('failed-precondition', 'The appeal requires attention.');
        }
        const [actionSnapshot, caseSnapshot] = await Promise.all([
            transaction.get(db.doc(`moderationActions/${actionId}`)),
            transaction.get(db.doc(`moderationCases/${caseId}`)),
        ]);
        const action = actionSnapshot.data();
        if (!action)
            throw new https_1.HttpsError('failed-precondition', 'The original decision is unavailable.');
        assertIndependentReviewer(appeal, action, caseSnapshot.data(), uid);
        if (!['submitted', 'under_review'].includes(String(appeal['status']))
            || (appeal['assignedTo'] && appeal['assignedTo'] !== uid)) {
            throw new https_1.HttpsError('failed-precondition', 'This appeal is already assigned or decided.');
        }
        const now = firestore_1.Timestamp.now();
        if (appeal['contentTargetType'] === 'communityPost'
            || appeal['contentTargetType'] === 'communityComment') {
            await (0, community_moderation_js_1.queueModerationNotification)(transaction, db, uid, `${appealId}\0${uid}`, 'community_appeal_assigned', now);
        }
        transaction.update(appealRef, {
            assignedTo: uid,
            status: 'under_review',
            updatedAt: now,
        });
        transaction.create(appealRef.collection('events').doc((0, node_crypto_1.randomUUID)()), {
            actorUid: uid,
            event: 'appeal_claimed',
            ...(role === 'SUPER_ADMIN' ? { administratorReview: true } : {}),
            createdAt: now,
        });
        return { appealId, status: 'under_review' };
    });
}
async function decideAppeal(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, [
        'appealId', 'outcome', 'level', 'reason', 'idempotencyKey',
    ]);
    const { appealId, outcome, level, reason, idempotencyKey } = input;
    if (typeof appealId !== 'string' || !idPattern.test(appealId)
        || (outcome !== 'upheld' && outcome !== 'overturned' && outcome !== 'modified')
        || (outcome === 'modified' && ![1, 2, 3, 4, 5].includes(level))
        || (outcome !== 'modified' && level !== undefined)
        || !text(reason, 2000)
        || typeof idempotencyKey !== 'string' || !idempotencyPattern.test(idempotencyKey)) {
        throw new https_1.HttpsError('invalid-argument', 'The appeal decision is invalid.');
    }
    const appealRef = db.doc(`appeals/${appealId}`);
    const eventRef = appealRef.collection('events').doc((0, node_crypto_1.randomUUID)());
    const auditRef = db.doc(`auditLogs/${(0, node_crypto_1.randomUUID)()}`);
    const operationId = digest(`appeal-decision\0${uid}\0${idempotencyKey}`);
    const operationRef = db.doc(`appealOperations/${operationId}`);
    return db.runTransaction(async (transaction) => {
        const [appealSnapshot, existingOperation, role] = await Promise.all([
            transaction.get(appealRef),
            transaction.get(operationRef),
            (0, policy_js_1.assertStaffPermission)(transaction, db, uid, 'appeals.review'),
        ]);
        const appeal = appealSnapshot.data();
        if (!appeal)
            throw new https_1.HttpsError('not-found', 'This appeal could not be found.');
        if (existingOperation.exists) {
            const saved = existingOperation.data();
            if (saved?.['appealId'] !== appealId || saved?.['outcome'] !== outcome
                || saved?.['reason'] !== reason.trim() || saved?.['level'] !== (level ?? null)) {
                throw new https_1.HttpsError('already-exists', 'This appeal key was used for another decision.');
            }
            return {
                appealId,
                outcome: saved['outcome'],
                replacementRestrictionId: saved['replacementRestrictionId'] ?? null,
            };
        }
        const actionId = appeal['decisionActionId'];
        const caseId = appeal['caseId'];
        if (typeof actionId !== 'string' || typeof caseId !== 'string') {
            throw new https_1.HttpsError('failed-precondition', 'The appeal requires attention.');
        }
        const actionRef = db.doc(`moderationActions/${actionId}`);
        const caseRef = db.doc(`moderationCases/${caseId}`);
        const submissionOperationId = appeal['submissionOperationId'];
        const submissionOperationRef = typeof submissionOperationId === 'string'
            ? db.doc(`appealOperations/${submissionOperationId}`)
            : null;
        const originalRestrictionId = appeal['originalRestrictionId'];
        const originalOperationRef = typeof originalRestrictionId === 'string'
            ? db.doc(`moderationOperations/${originalRestrictionId}`)
            : null;
        const [actionSnapshot, caseSnapshot, target, summary] = await Promise.all([
            transaction.get(actionRef),
            transaction.get(caseRef),
            transaction.get(db.doc(`users/${appeal['targetUid']}`)),
            transaction.get(db.doc(`userRestrictions/${appeal['targetUid']}`)),
        ]);
        const [submissionOperation, originalOperation] = await Promise.all([
            submissionOperationRef ? transaction.get(submissionOperationRef) : Promise.resolve(null),
            originalOperationRef ? transaction.get(originalOperationRef) : Promise.resolve(null),
        ]);
        const action = actionSnapshot.data();
        const caseData = caseSnapshot.data();
        if (!action || !caseData || target.data()?.['accountStatus'] === 'deleted') {
            throw new https_1.HttpsError('failed-precondition', 'The appeal requires attention.');
        }
        assertIndependentReviewer(appeal, action, caseData, uid);
        if (appeal['status'] !== 'under_review' || appeal['assignedTo'] !== uid) {
            throw new https_1.HttpsError('failed-precondition', 'Claim the appeal before deciding it.');
        }
        const now = firestore_1.Timestamp.now();
        const isContentDecision = action['action'] === 'community_content_removed';
        const isReviewDecision = action['action'] === 'stay_review_hidden';
        let restoredContentRef = null;
        let restoredParentPostRef = null;
        let restoredContent;
        let contentEvidence;
        let restoredParentPost;
        let restoredReviewRef = null;
        let restoredReview;
        let reviewProjectionRef = null;
        let reviewStatsRef = null;
        let reviewStats;
        if (isContentDecision || isReviewDecision) {
            if (outcome === 'modified') {
                throw new https_1.HttpsError('invalid-argument', 'Content decisions can only be upheld or overturned.');
            }
        }
        if (outcome === 'overturned' && isReviewDecision) {
            const reviewId = action['targetId'];
            const subjectUid = caseData['reviewSubjectUid'];
            if (typeof reviewId !== 'string' || !idPattern.test(reviewId)
                || typeof subjectUid !== 'string'
                || caseData['targetType'] !== 'stayReview'
                || caseData['targetId'] !== reviewId
                || caseData['reviewAuthorUid'] !== appeal['targetUid']) {
                throw new https_1.HttpsError('failed-precondition', 'The original review evidence is unavailable.');
            }
            restoredReviewRef = db.doc(`stayReviews/${reviewId}`);
            reviewProjectionRef = db.doc(`publishedStayReviews/${reviewId}`);
            reviewStatsRef = db.doc(`profileReviewStats/${subjectUid}`);
            const [reviewSnapshot, projectionSnapshot, statsSnapshot] = await Promise.all([
                transaction.get(restoredReviewRef),
                transaction.get(reviewProjectionRef),
                transaction.get(reviewStatsRef),
            ]);
            restoredReview = reviewSnapshot.data();
            reviewStats = statsSnapshot.data();
            const rating = restoredReview?.['rating'];
            const reviewCount = reviewStats?.['reviewCount'];
            const ratingTotal = reviewStats?.['ratingTotal'];
            if (!restoredReview || restoredReview['authorUid'] !== appeal['targetUid']
                || restoredReview['subjectUid'] !== subjectUid
                || restoredReview['status'] !== 'moderation_hidden'
                || restoredReview['moderationCaseId'] !== caseId
                || restoredReview['moderationDecisionId'] !== actionId
                || projectionSnapshot.exists
                || !Number.isInteger(rating) || rating < 1 || rating > 5
                || reviewStats?.['uid'] !== subjectUid
                || !Number.isInteger(reviewCount) || reviewCount < 0
                || !Number.isInteger(ratingTotal) || ratingTotal < 0
                || ratingTotal < reviewCount || ratingTotal + rating > (reviewCount + 1) * 5) {
                throw new https_1.HttpsError('failed-precondition', 'The original review state has changed.');
            }
        }
        if (isContentDecision && outcome === 'overturned') {
            const targetType = action['targetType'];
            const targetId = action['targetId'];
            if (targetType === 'communityPost' && typeof targetId === 'string'
                && idPattern.test(targetId)) {
                restoredContentRef = db.doc(`communityPosts/${targetId}`);
            }
            else if (targetType === 'communityComment' && typeof targetId === 'string') {
                const [postId, commentId, extra] = targetId.split('/');
                if (extra === undefined && idPattern.test(postId ?? '')
                    && idPattern.test(commentId ?? '')) {
                    restoredContentRef = db.doc(`communityPosts/${postId}/comments/${commentId}`);
                    restoredParentPostRef = db.doc(`communityPosts/${postId}`);
                }
            }
            if (!restoredContentRef || typeof action['evidenceId'] !== 'string'
                || !idPattern.test(action['evidenceId'])) {
                throw new https_1.HttpsError('failed-precondition', 'The original content evidence is unavailable.');
            }
            const [contentSnapshot, evidenceSnapshot, parentSnapshot] = await Promise.all([
                transaction.get(restoredContentRef),
                transaction.get(db.doc(`communityModerationEvidence/${action['evidenceId']}`)),
                restoredParentPostRef
                    ? transaction.get(restoredParentPostRef)
                    : Promise.resolve(null),
            ]);
            restoredContent = contentSnapshot.data();
            contentEvidence = evidenceSnapshot.data();
            restoredParentPost = parentSnapshot?.data();
            if (!restoredContent || restoredContent['status'] !== 'moderation_removed'
                || restoredContent['moderationDecisionId'] !== actionId
                || !contentEvidence || contentEvidence['caseId'] !== caseId
                || (restoredParentPostRef && (!restoredParentPost
                    || !Number.isInteger(restoredParentPost['commentCount'])
                    || Number(restoredParentPost['commentCount']) < 0))) {
                throw new https_1.HttpsError('failed-precondition', 'The original content state has changed.');
            }
        }
        if (outcome === 'modified' && level === 5 && role !== 'SUPER_ADMIN') {
            throw new https_1.HttpsError('permission-denied', 'Permanent restrictions require senior authorization.');
        }
        const targetUid = appeal['targetUid'];
        const scope = appeal['originalScope'];
        const levelValue = outcome === 'modified' ? level : null;
        const activeScopes = activeRestrictionSummary(summary, targetUid, now);
        let activeRestrictions = [];
        let originalRestriction;
        if ((outcome === 'overturned' || outcome === 'modified') && selectedScope(scope)) {
            const itemsQuery = db.collection(`userRestrictions/${targetUid}/items`)
                .where('scope', '==', scope)
                .where('status', '==', 'active')
                .limit(51);
            const restrictionSnapshots = await transaction.get(itemsQuery);
            if (restrictionSnapshots.size > 50) {
                throw new https_1.HttpsError('resource-exhausted', 'Too many active restrictions to safely decide this appeal.');
            }
            activeRestrictions = restrictionSnapshots.docs;
            if (typeof originalRestrictionId === 'string') {
                originalRestriction = await transaction.get(db.doc(`userRestrictions/${targetUid}/items/${originalRestrictionId}`));
                if (originalRestriction.data()?.['status'] !== 'active'
                    || originalRestriction.data()?.['restrictionId'] !== originalRestrictionId) {
                    throw new https_1.HttpsError('failed-precondition', 'The original restriction is no longer active.');
                }
            }
        }
        if (isContentDecision) {
            await (0, community_moderation_js_1.queueModerationNotification)(transaction, db, appeal['targetUid'], operationId, 'community_appeal_decided', now);
        }
        if (isReviewDecision) {
            await (0, community_moderation_js_1.queueModerationNotification)(transaction, db, appeal['targetUid'], operationId, 'stay_review_appeal_decided', now);
        }
        const actionRecordId = operationId;
        const closedAt = caseData['closedAt'];
        if (isReviewDecision && (caseData['targetType'] !== 'stayReview'
            || caseData['status'] === 'closed' && !(closedAt instanceof firestore_1.Timestamp))) {
            throw new https_1.HttpsError('failed-precondition', 'The review case requires attention.');
        }
        const genericRetentionAt = firestore_1.Timestamp.fromMillis(now.toMillis() + policy_js_1.TRUST_SAFETY_POLICY.appealRetentionDaysAfterDecision * 86_400_000);
        const retentionAt = isReviewDecision
            ? caseData['status'] === 'closed' && closedAt instanceof firestore_1.Timestamp
                ? (0, review_moderation_js_1.reviewRetentionDeadline)(closedAt)
                : null
            : genericRetentionAt;
        let replacementRestrictionId = null;
        if (originalRestriction) {
            transaction.update(originalRestriction.ref, {
                status: 'revoked',
                revokedBy: uid,
                revokedAt: now,
                reversalReason: reason.trim(),
                retentionAt,
                updatedAt: now,
            });
        }
        if (outcome === 'modified' && levelValue !== null
            && levelValue !== 1 && selectedScope(scope)) {
            replacementRestrictionId = digest(`appeal-restriction\0${appealId}\0${operationId}`);
            const expiresAt = restrictionExpiry(levelValue, now);
            transaction.create(db.doc(`userRestrictions/${targetUid}/items/${replacementRestrictionId}`), {
                uid: targetUid,
                scope,
                restrictionId: replacementRestrictionId,
                level: levelValue,
                status: 'active',
                expiresAt,
                caseId,
                issuedBy: uid,
                reason: reason.trim(),
                appealId,
                createdAt: now,
                retentionAt: expiresAt
                    ? firestore_1.Timestamp.fromMillis(expiresAt.toMillis()
                        + policy_js_1.TRUST_SAFETY_POLICY.decisionRetentionDaysAfterRestrictionEnds * 86_400_000)
                    : null,
                updatedAt: now,
            });
            activeScopes[scope] = summarizeScopeRestrictions(activeRestrictions.filter((item) => item.id !== originalRestrictionId), scope, now, expiresAt);
        }
        else if (originalRestriction && selectedScope(scope)) {
            const remaining = activeRestrictions.filter((item) => item.id !== originalRestrictionId);
            if (remaining.some((item) => item.data()['expiresAt'] === null
                || item.data()['expiresAt'] instanceof firestore_1.Timestamp
                    && item.data()['expiresAt'].toMillis() > now.toMillis())) {
                activeScopes[scope] = summarizeScopeRestrictions(remaining, scope, now);
            }
            else {
                delete activeScopes[scope];
            }
        }
        if (originalRestriction || replacementRestrictionId) {
            transaction.set(db.doc(`userRestrictions/${targetUid}`), {
                uid: targetUid,
                activeScopes,
                updatedAt: now,
            });
        }
        if (isContentDecision && outcome === 'overturned' && restoredContentRef
            && contentEvidence) {
            const isPost = action['targetType'] === 'communityPost';
            transaction.update(restoredContentRef, {
                body: contentEvidence['body'],
                status: contentEvidence['originalStatus'],
                ...(isPost ? {
                    audience: contentEvidence['originalAudience'],
                    publishedAt: now,
                    audienceConsentAt: contentEvidence['originalAudienceConsentAt'],
                    audienceConsentVersion: contentEvidence['originalAudienceConsentVersion'],
                } : {}),
                updatedAt: now,
                moderationDecisionId: null,
            });
            if (restoredParentPostRef && restoredParentPost) {
                transaction.update(restoredParentPostRef, {
                    commentCount: Number(restoredParentPost['commentCount']) + 1,
                });
            }
        }
        if (isReviewDecision && outcome === 'overturned' && restoredReviewRef
            && reviewProjectionRef && reviewStatsRef && restoredReview && reviewStats) {
            const reviewId = action['targetId'];
            const subjectUid = restoredReview['subjectUid'];
            const rating = restoredReview['rating'];
            transaction.update(restoredReviewRef, {
                status: 'published',
                moderationCaseId: firestore_1.FieldValue.delete(),
                moderationDecisionId: firestore_1.FieldValue.delete(),
                moderationHiddenAt: firestore_1.FieldValue.delete(),
                retentionAt: firestore_1.FieldValue.delete(),
            });
            transaction.create(reviewProjectionRef, {
                reviewId,
                subjectUid,
                rating,
                text: null,
                status: 'published',
                publishedAt: now,
            });
            transaction.update(reviewStatsRef, {
                reviewCount: Number(reviewStats['reviewCount']) + 1,
                ratingTotal: Number(reviewStats['ratingTotal']) + rating,
                updatedAt: now,
            });
        }
        const auditRetentionAt = isReviewDecision
            ? retentionAt
            : firestore_1.Timestamp.fromMillis(now.toMillis() + policy_js_1.TRUST_SAFETY_POLICY.securityAuditRetentionDays * 86_400_000);
        const permanentRestrictionUpheld = outcome === 'upheld'
            && action['level'] === 5 && action['restrictionEndsAt'] === null;
        const originalRetentionAt = isReviewDecision
            ? retentionAt
            : permanentRestrictionUpheld
                ? null
                : latestTimestamp(action['retentionAt'] instanceof firestore_1.Timestamp ? action['retentionAt'] : null, genericRetentionAt);
        const caseRetentionAt = isReviewDecision ? retentionAt : latestTimestamp(caseData['retentionAt'] instanceof firestore_1.Timestamp ? caseData['retentionAt'] : null, genericRetentionAt);
        transaction.update(appealRef, {
            status: 'decided',
            outcome,
            decidedBy: uid,
            decisionReason: reason.trim(),
            additionalEvidence: appeal['additionalEvidence'] ?? null,
            replacementRestrictionId,
            decidedAt: now,
            updatedAt: now,
            retentionAt,
        });
        transaction.update(caseRef, { retentionAt: caseRetentionAt, updatedAt: now });
        transaction.update(actionRef, { retentionAt: originalRetentionAt });
        if (submissionOperationRef && submissionOperation?.exists) {
            transaction.update(submissionOperationRef, { retentionAt });
        }
        if (originalOperationRef && originalOperation?.exists && originalRestriction) {
            transaction.update(originalOperationRef, { retentionAt });
        }
        transaction.create(eventRef, {
            actorUid: uid,
            event: 'appeal_decided',
            outcome,
            level: levelValue,
            reason: reason.trim(),
            createdAt: now,
        });
        transaction.create(auditRef, {
            auditId: auditRef.id,
            actorUid: uid,
            targetUid,
            caseId,
            action: isContentDecision && outcome === 'overturned'
                ? 'community_content_restored_after_appeal'
                : isReviewDecision && outcome === 'overturned'
                    ? 'stay_review_restored_after_appeal'
                    : 'appeal_decided',
            outcome,
            reason: reason.trim(),
            restrictionId: originalRestrictionId ?? null,
            replacementRestrictionId,
            createdAt: now,
            retentionAt: auditRetentionAt,
            legalHold: false,
        });
        transaction.create(db.doc(`moderationActions/${actionRecordId}`), {
            actionId: actionRecordId,
            caseId,
            actorUid: uid,
            targetUid,
            action: 'appeal_decided',
            outcome,
            restrictionId: originalRestrictionId ?? null,
            replacementRestrictionId,
            reason: reason.trim(),
            createdAt: now,
            retentionAt,
            legalHold: false,
        });
        transaction.create(operationRef, {
            operationId,
            appealId,
            caseId,
            outcome,
            reason: reason.trim(),
            level: levelValue,
            replacementRestrictionId,
            createdAt: now,
            retentionAt,
        });
        return { appealId, outcome, replacementRestrictionId };
    });
}
function activeRestrictionSummary(snapshot, uid, now) {
    const data = snapshot.data();
    const scopes = data?.['activeScopes'];
    if (!data)
        return {};
    if (data['uid'] !== uid || !scopes || typeof scopes !== 'object' || Array.isArray(scopes)) {
        throw new https_1.HttpsError('failed-precondition', 'The restriction summary requires attention.');
    }
    const active = {};
    for (const [scope, value] of Object.entries(scopes)) {
        if (!policy_js_1.RESTRICTION_SCOPES.includes(scope)
            || !isRecord(value)) {
            throw new https_1.HttpsError('failed-precondition', 'The restriction summary requires attention.');
        }
        const expiresAt = value['expiresAt'];
        if (!(expiresAt === null || expiresAt instanceof firestore_1.Timestamp)) {
            throw new https_1.HttpsError('failed-precondition', 'The restriction summary requires attention.');
        }
        if (expiresAt === null || expiresAt.toMillis() > now.toMillis()) {
            active[scope] = { expiresAt };
        }
    }
    return active;
}
function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function summarizeScopeRestrictions(restrictions, scope, now, replacementExpiry) {
    const expiries = restrictions
        .filter((restriction) => restriction.data()['scope'] === scope)
        .map((restriction) => restriction.data()['expiresAt'])
        .filter((expiry) => expiry === null || expiry instanceof firestore_1.Timestamp && expiry.toMillis() > now.toMillis());
    if (replacementExpiry === null || expiries.includes(null))
        return { expiresAt: null };
    const latest = expiries
        .filter((expiry) => expiry instanceof firestore_1.Timestamp)
        .sort((left, right) => right.toMillis() - left.toMillis())[0];
    return {
        expiresAt: replacementExpiry && (!latest || replacementExpiry.toMillis() > latest.toMillis())
            ? replacementExpiry
            : latest ?? null,
    };
}
function restrictionExpiry(level, now) {
    if (level === 5 || level === 1)
        return null;
    const days = policy_js_1.TRUST_SAFETY_POLICY.restrictionDays[level];
    return firestore_1.Timestamp.fromMillis(now.toMillis() + days * 86_400_000);
}
