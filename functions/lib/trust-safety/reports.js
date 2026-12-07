"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getTrustSafetyAccess = exports.addModerationCaseNote = exports.updateModerationCase = exports.getModerationCase = exports.listModerationCases = exports.listMyTrustReports = exports.submitTrustReport = exports.REPORT_TARGET_TYPES = exports.REPORT_CATEGORIES = void 0;
exports.caseAccessDenied = caseAccessDenied;
exports.submitReport = submitReport;
exports.listReporterReports = listReporterReports;
exports.listCases = listCases;
exports.getCase = getCase;
exports.getStaffAccess = getStaffAccess;
exports.updateCase = updateCase;
exports.addCaseNote = addCaseNote;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const app_check_js_1 = require("../app-check.js");
const firestore_db_js_1 = require("../firestore-db.js");
const blocking_js_1 = require("../trust/blocking.js");
const public_listings_js_1 = require("../hosting/public-listings.js");
const eligibility_js_1 = require("../community/eligibility.js");
const review_moderation_js_1 = require("./review-moderation.js");
const policy_js_1 = require("./policy.js");
exports.REPORT_CATEGORIES = [
    'SAFETY',
    'FRAUD',
    'IDENTITY',
    'BEHAVIOUR',
    'LISTING',
    'OTHER',
];
exports.REPORT_TARGET_TYPES = [
    'user',
    'listing',
    'hostingRequest',
    'conversationMessage',
    'stayReview',
    'communityPost',
    'communityComment',
];
const callableOptions = {
    region: 'us-central1',
    enforceAppCheck: app_check_js_1.enforceAppCheck,
};
const uidPattern = /^[^/]{1,128}$/;
const idPattern = /^[a-f0-9]{64}$/;
const idempotencyPattern = /^[A-Za-z0-9_-]{16,128}$/;
const pageSize = 25;
const reportRateWindowMs = 24 * 60 * 60 * 1000;
const maxReportsPerWindow = 5;
exports.submitTrustReport = (0, https_1.onCall)(callableOptions, (request) => submitReport(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.listMyTrustReports = (0, https_1.onCall)(callableOptions, (request) => listReporterReports(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.listModerationCases = (0, https_1.onCall)(callableOptions, (request) => listCases(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.getModerationCase = (0, https_1.onCall)(callableOptions, (request) => getCase(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.updateModerationCase = (0, https_1.onCall)(callableOptions, (request) => updateCase(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.addModerationCaseNote = (0, https_1.onCall)(callableOptions, (request) => addCaseNote(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.getTrustSafetyAccess = (0, https_1.onCall)(callableOptions, (request) => getStaffAccess(request, (0, firestore_db_js_1.getTargetFirestore)()));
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
        throw new https_1.HttpsError('invalid-argument', 'The trust and safety request is invalid.');
    }
    return data;
}
function text(value, maxLength) {
    return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;
}
function selectedCategory(value) {
    return typeof value === 'string'
        && exports.REPORT_CATEGORIES.includes(value);
}
function selectedTargetType(value) {
    return typeof value === 'string'
        && exports.REPORT_TARGET_TYPES.includes(value);
}
function digest(value) {
    return (0, node_crypto_1.createHash)('sha256').update(value).digest('hex');
}
function reporterUidSet(data) {
    const values = data?.['reporterUids'];
    return Array.isArray(values) && values.every((uid) => typeof uid === 'string')
        ? values
        : [];
}
function caseAccessDenied(caseData, uid) {
    if (caseData['retentionState'] === 'review_metadata_only')
        return true;
    const conflicts = caseData['conflictUids'];
    const reporters = caseData['reporterUids'];
    const invalidReviewConflicts = caseData['targetType'] === 'stayReview'
        && (typeof caseData['reviewAuthorUid'] !== 'string'
            || typeof caseData['reviewSubjectUid'] !== 'string'
            || caseData['reviewAuthorUid'] === caseData['reviewSubjectUid']
            || caseData['targetUid'] !== caseData['reviewAuthorUid']
            || !Array.isArray(conflicts)
            || !conflicts.every((value) => typeof value === 'string')
            || !conflicts.includes(caseData['reviewAuthorUid'])
            || !conflicts.includes(caseData['reviewSubjectUid'])
            || !Array.isArray(reporters)
            || !reporters.length
            || !reporters.every((value) => typeof value === 'string')
            || typeof caseData['requestId'] !== 'string'
            || !idPattern.test(caseData['requestId'])
            || !reporters.every((value) => value === caseData['reviewSubjectUid'] && conflicts.includes(value)));
    return invalidReviewConflicts
        || caseData['targetUid'] === uid
        || reporterUidSet(caseData).includes(uid)
        || Array.isArray(conflicts) && conflicts.includes(uid)
        || (conflicts !== undefined
            && (!Array.isArray(conflicts) || !conflicts.every((value) => typeof value === 'string')))
        || (reporters !== undefined
            && (!Array.isArray(reporters) || !reporters.every((value) => typeof value === 'string')));
}
async function submitReport(request, db) {
    const reporterUid = caller(request);
    const input = inputObject(request.data, [
        'targetType', 'targetId', 'category', 'description', 'idempotencyKey',
    ]);
    const { targetType, targetId, category, description, idempotencyKey } = input;
    if (!selectedTargetType(targetType)
        || !text(targetId, 256)
        || !selectedCategory(category)
        || !text(description, 2000)
        || typeof idempotencyKey !== 'string'
        || !idempotencyPattern.test(idempotencyKey)) {
        throw new https_1.HttpsError('invalid-argument', 'The report details are invalid.');
    }
    const normalizedDescription = description.trim();
    const reportId = digest(`report\0${reporterUid}\0${idempotencyKey}`);
    const reportRef = db.doc(`reports/${reportId}`);
    const statusRef = db.doc(`reportStatuses/${reportId}`);
    const caseId = digest(`case\0${targetType}\0${targetId}`);
    const caseRef = db.doc(`moderationCases/${caseId}`);
    const rateRef = db.doc(`reportRateLimits/${digest(reporterUid)}`);
    return db.runTransaction(async (transaction) => {
        const [existingReport, rateSnapshot] = await Promise.all([
            transaction.get(reportRef),
            transaction.get(rateRef),
        ]);
        if (existingReport.exists) {
            const saved = existingReport.data();
            if (saved?.['targetType'] !== targetType || saved?.['targetId'] !== targetId
                || saved?.['category'] !== category || saved?.['description'] !== normalizedDescription) {
                throw new https_1.HttpsError('already-exists', 'This report key was used for different details.');
            }
            if (typeof saved['caseId'] !== 'string' || typeof saved['status'] !== 'string') {
                throw new https_1.HttpsError('failed-precondition', 'This report is missing its case or status.');
            }
            return { reportId, caseId: saved['caseId'], status: saved['status'] };
        }
        const now = firestore_1.Timestamp.now();
        const cutoff = firestore_1.Timestamp.fromMillis(now.toMillis() - reportRateWindowMs);
        const duplicateQuery = db.collection('reports')
            .where('reporterUid', '==', reporterUid)
            .where('targetType', '==', targetType)
            .where('targetId', '==', targetId)
            .where('category', '==', category)
            .where('createdAt', '>', cutoff);
        const duplicateReports = await transaction.get(duplicateQuery);
        const duplicate = duplicateReports.docs.find((doc) => doc.data()['description'] === normalizedDescription);
        if (duplicate) {
            const duplicateCaseId = duplicate.data()['caseId'];
            if (typeof duplicateCaseId !== 'string') {
                throw new https_1.HttpsError('failed-precondition', 'This duplicate report is missing its case link.');
            }
            const duplicateStatus = duplicate.data()['status'];
            if (typeof duplicateStatus !== 'string') {
                throw new https_1.HttpsError('failed-precondition', 'This duplicate report is missing its status.');
            }
            return {
                reportId: duplicate.id,
                caseId: duplicateCaseId,
                status: duplicateStatus,
            };
        }
        let reportTimestamps;
        if (rateSnapshot.exists) {
            const savedTimestamps = rateSnapshot.data()?.['reportTimestamps'];
            if (!Array.isArray(savedTimestamps)
                || !savedTimestamps.every((value) => value instanceof firestore_1.Timestamp)) {
                throw new https_1.HttpsError('failed-precondition', 'The report limit state requires attention.');
            }
            reportTimestamps = savedTimestamps.filter((value) => value.toMillis() > cutoff.toMillis());
        }
        else {
            const recentReports = await transaction.get(db.collection('reports')
                .where('reporterUid', '==', reporterUid)
                .where('createdAt', '>', cutoff)
                .orderBy('createdAt', 'desc')
                .limit(maxReportsPerWindow));
            reportTimestamps = recentReports.docs
                .map((doc) => doc.data()['createdAt'])
                .filter((value) => value instanceof firestore_1.Timestamp);
        }
        if (reportTimestamps.length >= maxReportsPerWindow) {
            throw new https_1.HttpsError('resource-exhausted', 'You have reached the report limit. Please try again later.');
        }
        const target = await resolveReportTarget(transaction, db, reporterUid, targetType, targetId);
        if (!target)
            throw new https_1.HttpsError('not-found', 'This report target is unavailable.');
        const existingCase = await transaction.get(caseRef);
        transaction.create(reportRef, {
            reportId,
            reporterUid,
            targetType,
            targetId,
            targetUid: target.targetUid,
            category,
            description: normalizedDescription,
            caseId,
            status: 'submitted',
            createdAt: now,
            retentionAt: null,
        });
        transaction.create(statusRef, {
            reporterUid,
            status: 'submitted',
            createdAt: now,
        });
        const caseData = existingCase.data();
        if (!existingCase.exists) {
            transaction.create(caseRef, {
                caseId,
                targetType,
                targetId,
                targetUid: target.targetUid,
                reporterUids: [reporterUid],
                ...(target.conflictUids ? { conflictUids: target.conflictUids } : {}),
                ...(target.review ? {
                    requestId: target.review.requestId,
                    reviewAuthorUid: target.review.authorUid,
                    reviewSubjectUid: target.review.subjectUid,
                } : {}),
                reportCount: 1,
                status: 'new',
                assignedTo: null,
                openedAt: now,
                updatedAt: now,
                retentionAt: null,
                legalHold: false,
            });
        }
        else {
            if (!caseData || caseData['targetType'] !== targetType
                || caseData['targetId'] !== targetId || caseData['status'] === 'closed'
                || target.review && (caseData['requestId'] !== target.review.requestId
                    || caseData['reviewAuthorUid'] !== target.review.authorUid
                    || caseData['reviewSubjectUid'] !== target.review.subjectUid)) {
                throw new https_1.HttpsError('failed-precondition', 'This report cannot be linked to the case.');
            }
            const reporters = reporterUidSet(caseData);
            transaction.update(caseRef, {
                reporterUids: reporters.includes(reporterUid) ? reporters : [...reporters, reporterUid],
                ...(target.conflictUids ? {
                    conflictUids: [...new Set([
                            ...(Array.isArray(caseData['conflictUids']) ? caseData['conflictUids'] : []),
                            ...target.conflictUids,
                        ])],
                } : {}),
                reportCount: firestore_1.FieldValue.increment(1),
                ...(caseData['status'] === 'resolved' ? {
                    status: 'new',
                    assignedTo: null,
                    resolution: firestore_1.FieldValue.delete(),
                    retentionAt: null,
                } : {}),
                updatedAt: now,
            });
        }
        transaction.set(rateRef, {
            uidDigest: digest(reporterUid),
            reportTimestamps: [...reportTimestamps, now]
                .sort((left, right) => right.toMillis() - left.toMillis())
                .slice(0, maxReportsPerWindow),
            updatedAt: now,
        });
        return { reportId, caseId, status: 'submitted' };
    });
}
async function resolveReportTarget(transaction, db, reporterUid, targetType, targetId) {
    if (targetType === 'user') {
        if (!uidPattern.test(targetId) || reporterUid === targetId)
            return null;
        const requests = await Promise.all([
            transaction.get(db.collection('hostingRequests').where('hostUid', '==', reporterUid)
                .where('travellerUid', '==', targetId).limit(1)),
            transaction.get(db.collection('hostingRequests').where('travellerUid', '==', reporterUid)
                .where('hostUid', '==', targetId).limit(1)),
        ]);
        return requests.some((result) => !result.empty) ? { targetUid: targetId } : null;
    }
    if (targetType === 'listing') {
        if (!idPattern.test(targetId))
            return null;
        const listing = await transaction.get(db.doc(`listings/${targetId}`));
        if (!listing.exists)
            return null;
        const targetUid = listing.data()?.['hostUid'];
        if (typeof targetUid !== 'string' || targetUid === reporterUid)
            return null;
        if (listing.data()?.['status'] === 'published')
            return { targetUid };
        const requests = await Promise.all([
            transaction.get(db.collection('hostingRequests').where('listingId', '==', targetId)
                .where('hostUid', '==', reporterUid).limit(1)),
            transaction.get(db.collection('hostingRequests').where('listingId', '==', targetId)
                .where('travellerUid', '==', reporterUid).limit(1)),
        ]);
        return requests.some((result) => !result.empty) ? { targetUid } : null;
    }
    if (targetType === 'hostingRequest') {
        if (!idPattern.test(targetId))
            return null;
        const requestDoc = await transaction.get(db.doc(`hostingRequests/${targetId}`));
        const data = requestDoc.data();
        if (!data || (data['hostUid'] !== reporterUid && data['travellerUid'] !== reporterUid)) {
            return null;
        }
        const targetUid = data['hostUid'] === reporterUid ? data['travellerUid'] : data['hostUid'];
        return typeof targetUid === 'string' ? { targetUid } : null;
    }
    if (targetType === 'conversationMessage') {
        const [conversationId, messageId, extra] = targetId.split('/');
        if (extra !== undefined || !conversationId || !messageId
            || !idPattern.test(conversationId) || !idPattern.test(messageId))
            return null;
        const conversation = await transaction.get(db.doc(`conversations/${conversationId}`));
        const data = conversation.data();
        if (!data || !Array.isArray(data['participantUids'])
            || !data['participantUids'].includes(reporterUid))
            return null;
        const message = await transaction.get(db.doc(`conversations/${conversationId}/messages/${messageId}`));
        if (!message.exists)
            return null;
        const targetUid = data['hostUid'] === reporterUid
            ? data['travellerUid']
            : data['hostUid'];
        return typeof targetUid === 'string' ? { targetUid } : null;
    }
    if (targetType === 'communityPost') {
        if (!idPattern.test(targetId))
            return null;
        await (0, policy_js_1.assertEligible)(transaction, db, reporterUid, 'FULL_ACCOUNT');
        const post = await transaction.get(db.doc(`communityPosts/${targetId}`));
        const data = post.data();
        if (!data || data['status'] !== 'published' || data['audience'] !== 'community'
            || typeof data['authorUid'] !== 'string' || !uidPattern.test(data['authorUid'])
            || data['authorUid'] === reporterUid) {
            return null;
        }
        const [author, authorRestrictions, block] = await Promise.all([
            transaction.get(db.doc(`users/${data['authorUid']}`)),
            transaction.get(db.doc(`userRestrictions/${data['authorUid']}`)),
            (0, blocking_js_1.readBlockRelationship)(transaction, db, reporterUid, data['authorUid']),
        ]);
        if (block.blocked || typeof data['body'] !== 'string' || !(0, public_listings_js_1.isSafePublicText)(data['body'])
            || author.data()?.['accountStatus'] !== 'active'
            || (0, policy_js_1.summaryHasActiveRestriction)(authorRestrictions.data(), data['authorUid'], 'FULL_ACCOUNT')
            || !(await (0, eligibility_js_1.hasVerifiedEmail)(data['authorUid']))) {
            return null;
        }
        return { targetUid: data['authorUid'] };
    }
    if (targetType === 'communityComment') {
        const [postId, commentId, extra] = targetId.split('/');
        if (extra !== undefined || !idPattern.test(postId ?? '')
            || !idPattern.test(commentId ?? ''))
            return null;
        await (0, policy_js_1.assertEligible)(transaction, db, reporterUid, 'FULL_ACCOUNT');
        const [post, comment] = await Promise.all([
            transaction.get(db.doc(`communityPosts/${postId}`)),
            transaction.get(db.doc(`communityPosts/${postId}/comments/${commentId}`)),
        ]);
        const postData = post.data();
        const commentData = comment.data();
        if (!postData || postData['status'] !== 'published'
            || postData['audience'] !== 'community'
            || typeof postData['authorUid'] !== 'string'
            || !uidPattern.test(postData['authorUid'])
            || typeof postData['body'] !== 'string' || !(0, public_listings_js_1.isSafePublicText)(postData['body'])
            || !commentData || commentData['status'] !== 'active'
            || commentData['postId'] !== postId
            || typeof commentData['authorUid'] !== 'string'
            || !uidPattern.test(commentData['authorUid'])
            || commentData['authorUid'] === reporterUid
            || typeof commentData['body'] !== 'string'
            || !(0, public_listings_js_1.isSafePublicText)(commentData['body']))
            return null;
        const targetUid = commentData['authorUid'];
        const [author, authorRestrictions, block, postAuthor, postAuthorRestrictions, postBlock] = await Promise.all([
            transaction.get(db.doc(`users/${targetUid}`)),
            transaction.get(db.doc(`userRestrictions/${targetUid}`)),
            (0, blocking_js_1.readBlockRelationship)(transaction, db, reporterUid, targetUid),
            transaction.get(db.doc(`users/${postData['authorUid']}`)),
            transaction.get(db.doc(`userRestrictions/${postData['authorUid']}`)),
            (0, blocking_js_1.readBlockRelationship)(transaction, db, reporterUid, postData['authorUid']),
        ]);
        if (block.blocked || postBlock.blocked
            || postAuthor.data()?.['accountStatus'] !== 'active'
            || (0, policy_js_1.summaryHasActiveRestriction)(postAuthorRestrictions.data(), postData['authorUid'], 'FULL_ACCOUNT')
            || !(await (0, eligibility_js_1.hasVerifiedEmail)(postData['authorUid']))
            || author.data()?.['accountStatus'] !== 'active'
            || (0, policy_js_1.summaryHasActiveRestriction)(authorRestrictions.data(), targetUid, 'FULL_ACCOUNT')
            || !(await (0, eligibility_js_1.hasVerifiedEmail)(targetUid)))
            return null;
        return { targetUid };
    }
    if (!idPattern.test(targetId))
        return null;
    const review = await transaction.get(db.doc(`stayReviews/${targetId}`));
    const projection = await transaction.get(db.doc(`publishedStayReviews/${targetId}`));
    const reviewData = review.data();
    const projectionData = projection.data();
    if (!reviewData || reviewData['status'] !== 'published'
        || !projectionData || projectionData['status'] !== 'published'
        || projectionData['reviewId'] !== targetId
        || projectionData['subjectUid'] !== reviewData['subjectUid']
        || projectionData['rating'] !== reviewData['rating']
        || projectionData['text'] !== null
        || typeof reviewData['authorUid'] !== 'string'
        || typeof reviewData['subjectUid'] !== 'string'
        || reviewData['authorUid'] === reviewData['subjectUid'])
        return null;
    const requestId = reviewData['requestId'];
    if (typeof requestId !== 'string' || !idPattern.test(requestId))
        return null;
    const stay = await transaction.get(db.doc(`hostingRequests/${requestId}`));
    const stayData = stay.data();
    if (!stayData || stayData['requestId'] !== requestId
        || stayData['status'] !== 'accepted'
        || stayData['completionStatus'] !== 'completed'
        || !(stayData['hostConfirmedAt'] instanceof firestore_1.Timestamp)
        || !(stayData['travellerConfirmedAt'] instanceof firestore_1.Timestamp)
        || !(stayData['completedAt'] instanceof firestore_1.Timestamp)
        || (stayData['hostUid'] !== reviewData['authorUid']
            && stayData['travellerUid'] !== reviewData['authorUid'])
        || (stayData['hostUid'] !== reviewData['subjectUid']
            && stayData['travellerUid'] !== reviewData['subjectUid'])
        || reporterUid !== reviewData['subjectUid']) {
        return null;
    }
    const targetUid = reviewData['authorUid'];
    return {
        targetUid,
        conflictUids: [reviewData['authorUid'], reviewData['subjectUid']],
        review: {
            requestId,
            authorUid: reviewData['authorUid'],
            subjectUid: reviewData['subjectUid'],
        },
    };
}
async function listReporterReports(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['cursor']);
    const cursor = input['cursor'];
    if (cursor !== null && (typeof cursor !== 'string' || !idPattern.test(cursor))) {
        throw new https_1.HttpsError('invalid-argument', 'The report cursor is invalid.');
    }
    let query = db.collection('reportStatuses')
        .where('reporterUid', '==', uid)
        .orderBy('createdAt', 'desc')
        .orderBy(firestore_1.FieldPath.documentId(), 'desc')
        .limit(pageSize + 1);
    if (typeof cursor === 'string') {
        const cursorDoc = await db.doc(`reportStatuses/${cursor}`).get();
        if (cursorDoc.data()?.['reporterUid'] !== uid) {
            throw new https_1.HttpsError('invalid-argument', 'The report cursor is invalid.');
        }
        if (!cursorDoc.exists || !(cursorDoc.data()?.['createdAt'] instanceof firestore_1.Timestamp)) {
            throw new https_1.HttpsError('invalid-argument', 'The report cursor is invalid.');
        }
        query = query.startAfter(cursorDoc);
    }
    const page = await query.get();
    const docs = page.docs.slice(0, pageSize);
    return {
        items: docs.map((doc) => ({
            reportId: doc.id,
            status: doc.data()['status'],
            createdAt: doc.data()['createdAt'].toDate().toISOString(),
        })),
        nextCursor: page.size > pageSize ? docs[docs.length - 1]?.id ?? null : null,
    };
}
async function listCases(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['cursor', 'status']);
    const cursor = input['cursor'];
    const status = input['status'];
    if ((cursor !== null && (typeof cursor !== 'string' || !idPattern.test(cursor)))
        || (status !== undefined && !['new', 'investigating', 'resolved', 'closed'].includes(String(status)))) {
        throw new https_1.HttpsError('invalid-argument', 'The case filters are invalid.');
    }
    const role = await db.runTransaction(async (transaction) => (0, policy_js_1.assertStaffPermission)(transaction, db, uid, 'moderation.case.read'));
    let query = db.collection('moderationCases')
        .orderBy('updatedAt', 'desc')
        .limit(pageSize + 1);
    if (typeof status === 'string')
        query = query.where('status', '==', status);
    if (typeof cursor === 'string') {
        const cursorDoc = await db.doc(`moderationCases/${cursor}`).get();
        if (!cursorDoc.exists || !(cursorDoc.data()?.['updatedAt'] instanceof firestore_1.Timestamp)) {
            throw new https_1.HttpsError('invalid-argument', 'The case cursor is invalid.');
        }
        query = query.startAfter(cursorDoc);
    }
    const snapshot = await query.get();
    const docs = snapshot.docs.slice(0, pageSize);
    const items = docs.filter((doc) => {
        const data = doc.data();
        return !caseAccessDenied(data, uid)
            && (role !== 'SUPPORT' || ['new', 'investigating', 'resolved', 'closed'].includes(data['status']));
    }).map((doc) => {
        const data = doc.data();
        return {
            caseId: doc.id,
            targetType: data['targetType'],
            status: data['status'],
            reportCount: data['reportCount'],
            assignedTo: data['assignedTo'],
            updatedAt: data['updatedAt'].toDate().toISOString(),
        };
    });
    return {
        items,
        nextCursor: snapshot.size > pageSize ? docs[docs.length - 1]?.id ?? null : null,
    };
}
async function getCase(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['caseId']);
    const caseId = input['caseId'];
    if (typeof caseId !== 'string' || !idPattern.test(caseId)) {
        throw new https_1.HttpsError('invalid-argument', 'The case ID is invalid.');
    }
    return db.runTransaction(async (transaction) => {
        const caseRef = db.doc(`moderationCases/${caseId}`);
        const [caseSnapshot, role] = await Promise.all([
            transaction.get(caseRef),
            (0, policy_js_1.assertStaffPermission)(transaction, db, uid, 'moderation.case.read'),
        ]);
        const data = caseSnapshot.data();
        if (!data || caseAccessDenied(data, uid)) {
            throw new https_1.HttpsError('not-found', 'This case could not be found.');
        }
        const safeCase = {
            caseId,
            targetType: data['targetType'],
            status: data['status'],
            reportCount: data['reportCount'],
            assignedTo: data['assignedTo'],
            updatedAt: data['updatedAt'].toDate().toISOString(),
        };
        if (role === 'SUPPORT')
            return safeCase;
        const fullCase = {
            ...safeCase,
            targetId: data['targetId'],
            ...(data['targetType'] !== 'stayReview' ? { targetUid: data['targetUid'] } : {}),
            legalHold: data['legalHold'] === true,
        };
        const reportSnapshots = await transaction.get(db.collection('reports')
            .where('caseId', '==', caseId).limit(50));
        const notesSnapshot = await transaction.get(caseRef.collection('notes')
            .orderBy('createdAt', 'asc').limit(50));
        const actionsSnapshot = await transaction.get(db.collection('moderationActions')
            .where('caseId', '==', caseId).limit(51));
        let communityContent = null;
        let stayReview = null;
        if (data['targetType'] === 'stayReview') {
            const reviewId = data['targetId'];
            if (typeof reviewId !== 'string' || !idPattern.test(reviewId)) {
                throw new https_1.HttpsError('failed-precondition', 'The review case target requires attention.');
            }
            const review = (await transaction.get(db.doc(`stayReviews/${reviewId}`))).data();
            if (review) {
                if (review['reviewId'] !== reviewId
                    || review['authorUid'] !== data['reviewAuthorUid']
                    || review['subjectUid'] !== data['reviewSubjectUid']
                    || review['requestId'] !== data['requestId']
                    || typeof review['status'] !== 'string'
                    || !Number.isInteger(review['rating'])
                    || (review['text'] !== null && typeof review['text'] !== 'string')) {
                    throw new https_1.HttpsError('failed-precondition', 'The reported review requires attention.');
                }
                stayReview = {
                    status: review['status'],
                    rating: review['rating'],
                    text: review['text'] || null,
                };
            }
        }
        if (data['targetType'] === 'communityPost' || data['targetType'] === 'communityComment') {
            const targetId = data['targetId'];
            const parts = typeof targetId === 'string' ? targetId.split('/') : [];
            const validTarget = data['targetType'] === 'communityPost'
                ? parts.length === 1 && idPattern.test(parts[0])
                : parts.length === 2 && parts.every((part) => idPattern.test(part));
            if (!validTarget) {
                throw new https_1.HttpsError('failed-precondition', 'The community case target requires attention.');
            }
            const contentRef = data['targetType'] === 'communityPost'
                ? db.doc(`communityPosts/${parts[0]}`)
                : db.doc(`communityPosts/${parts[0]}/comments/${parts[1]}`);
            const content = (await transaction.get(contentRef)).data();
            if (content) {
                if (content['authorUid'] !== data['targetUid']
                    || typeof content['status'] !== 'string'
                    || typeof content['body'] !== 'string') {
                    throw new https_1.HttpsError('failed-precondition', 'The community content requires attention.');
                }
                communityContent = { status: content['status'], body: content['body'] || null };
            }
        }
        const restrictionsSnapshot = fullCase.targetUid
            ? await transaction.get(db.collection(`userRestrictions/${fullCase.targetUid}/items`)
                .where('status', '==', 'active').limit(51))
            : null;
        if (restrictionsSnapshot?.size && restrictionsSnapshot.size > 50) {
            throw new https_1.HttpsError('resource-exhausted', 'This member has too many active restrictions to display safely.');
        }
        const evidenceSnapshots = await Promise.all(actionsSnapshot.docs.slice(0, 50).map((doc) => {
            const evidenceId = doc.data()['evidenceId'];
            return typeof evidenceId === 'string' && idPattern.test(evidenceId)
                ? transaction.get(db.doc(`communityModerationEvidence/${evidenceId}`))
                : Promise.resolve(null);
        }));
        const reports = reportSnapshots.docs.map((doc) => {
            const report = doc.data();
            return {
                reportId: doc.id,
                category: report['category'],
                description: report['description'],
                status: report['status'],
                createdAt: report['createdAt'] instanceof firestore_1.Timestamp
                    ? report['createdAt'].toDate().toISOString()
                    : null,
            };
        });
        const notes = notesSnapshot.docs.map((doc) => ({
            noteId: doc.id,
            actorUid: doc.data()['actorUid'],
            note: doc.data()['note'],
            createdAt: doc.data()['createdAt'] instanceof firestore_1.Timestamp
                ? doc.data()['createdAt'].toDate().toISOString()
                : null,
        }));
        const now = firestore_1.Timestamp.now();
        const restrictions = (restrictionsSnapshot?.docs ?? []).flatMap((doc) => {
            const restriction = doc.data();
            const expiresAt = restriction['expiresAt'];
            if (expiresAt instanceof firestore_1.Timestamp && expiresAt.toMillis() <= now.toMillis())
                return [];
            return [{
                    restrictionId: doc.id,
                    scope: restriction['scope'],
                    level: restriction['level'],
                    reason: restriction['reason'],
                    expiresAt: expiresAt instanceof firestore_1.Timestamp ? expiresAt.toDate().toISOString() : null,
                }];
        });
        const actions = actionsSnapshot.docs.slice(0, 50).map((doc, index) => {
            const action = doc.data();
            const evidence = evidenceSnapshots[index]?.data();
            return {
                actionId: doc.id,
                action: action['action'],
                reason: action['reason'],
                scope: action['scope'] ?? null,
                level: action['level'] ?? null,
                createdAt: action['createdAt'] instanceof firestore_1.Timestamp
                    ? action['createdAt'].toDate().toISOString()
                    : null,
                ...(action['evidenceId'] ? { evidenceBody: evidence?.['body'] ?? null } : {}),
            };
        });
        return {
            ...fullCase, reports, notes, restrictions, actions,
            actionsTruncated: actionsSnapshot.size > 50,
            ...(data['targetType'] === 'stayReview' ? { stayReview } : {}),
            ...(data['targetType'] === 'communityPost' || data['targetType'] === 'communityComment'
                ? { communityContent } : {}),
        };
    });
}
async function getStaffAccess(request, db) {
    const uid = caller(request);
    const [user, roleSnapshot, restrictions, superAdminBinding] = await Promise.all([
        db.doc(`users/${uid}`).get(),
        db.doc(`staffRoles/${uid}`).get(),
        db.doc(`userRestrictions/${uid}`).get(),
        db.doc(policy_js_1.SUPER_ADMIN_BINDING_PATH).get(),
    ]);
    const role = roleSnapshot.data()?.['role'];
    const binding = superAdminBinding.data();
    const authorizedRole = (0, policy_js_1.isStaffRole)(role)
        && (role === 'SUPER_ADMIN'
            ? (0, policy_js_1.isActiveSuperAdminBinding)(binding, uid)
            : !(0, policy_js_1.isSuperAdminUidBound)(binding, uid));
    const active = user.data()?.['accountStatus'] === 'active'
        && roleSnapshot.data()?.['status'] === 'active'
        && !(0, policy_js_1.summaryHasAnyActiveRestriction)(restrictions.data(), uid)
        && authorizedRole;
    return {
        role: active ? role : null,
        canReviewCases: active && ['SUPER_ADMIN', 'MODERATOR', 'SUPPORT'].includes(role),
        canManageCases: active && ['SUPER_ADMIN', 'MODERATOR'].includes(role),
        canReviewAppeals: active && ['SUPER_ADMIN', 'APPEALS_REVIEWER'].includes(role),
        canManageStaff: active && role === 'SUPER_ADMIN',
    };
}
async function updateCase(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['caseId', 'status', 'assignTo', 'resolution']);
    const { caseId, status, assignTo, resolution } = input;
    if (typeof caseId !== 'string' || !idPattern.test(caseId)
        || !['investigating', 'resolved', 'closed'].includes(String(status))
        || (resolution !== undefined
            && !['substantiated', 'unsubstantiated'].includes(String(resolution)))
        || (status === 'closed' && resolution === undefined)
        || (status !== 'closed' && resolution !== undefined)
        || (assignTo !== undefined && assignTo !== uid)) {
        throw new https_1.HttpsError('invalid-argument', 'The case update is invalid.');
    }
    const caseRef = db.doc(`moderationCases/${caseId}`);
    const auditRef = db.doc(`auditLogs/${(0, node_crypto_1.randomUUID)()}`);
    return db.runTransaction(async (transaction) => {
        const [caseSnapshot, role] = await Promise.all([
            transaction.get(caseRef),
            (0, policy_js_1.assertStaffPermission)(transaction, db, uid, 'moderation.case'),
        ]);
        const data = caseSnapshot.data();
        if (!data || caseAccessDenied(data, uid)) {
            throw new https_1.HttpsError('not-found', 'This case could not be found.');
        }
        if (role === 'SUPPORT' || data['status'] === 'closed'
            || (data['assignedTo'] && data['assignedTo'] !== uid)) {
            throw new https_1.HttpsError('permission-denied', 'This case cannot be changed by this staff role.');
        }
        const reportStatuses = await transaction.get(db.collection('reports')
            .where('caseId', '==', caseId).limit(51));
        if (reportStatuses.size > 50) {
            throw new https_1.HttpsError('resource-exhausted', 'This case has too many linked reports to update safely.');
        }
        const isReviewCase = data['targetType'] === 'stayReview';
        if (isReviewCase && (typeof data['targetId'] !== 'string'
            || !idPattern.test(data['targetId'])
            || data['caseId'] !== caseId
            || digest(`case\0stayReview\0${data['targetId']}`) !== caseId
            || data['targetUid'] !== data['reviewAuthorUid']
            || typeof data['reviewSubjectUid'] !== 'string'
            || data['reviewAuthorUid'] === data['reviewSubjectUid'])) {
            throw new https_1.HttpsError('failed-precondition', 'The review case target requires attention.');
        }
        const [reviewActions, reviewOperations, review, reviewProjection, reviewAppeals, reviewAppealOperations, reviewAudits, reviewLegalHoldOperations, reviewLegalHoldEvents] = isReviewCase && status === 'closed'
            ? await Promise.all([
                transaction.get(db.collection('moderationActions')
                    .where('caseId', '==', caseId).limit(51)),
                transaction.get(db.collection('reviewModerationOperations')
                    .where('caseId', '==', caseId).limit(51)),
                transaction.get(db.doc(`stayReviews/${String(data['targetId'])}`)),
                transaction.get(db.doc(`publishedStayReviews/${String(data['targetId'])}`)),
                transaction.get(db.collection('appeals').where('caseId', '==', caseId).limit(51)),
                transaction.get(db.collection('appealOperations').where('caseId', '==', caseId).limit(51)),
                transaction.get(db.collection('auditLogs').where('caseId', '==', caseId).limit(51)),
                transaction.get(db.collection('legalHoldOperations').where('caseId', '==', caseId).limit(51)),
                transaction.get(caseRef.collection('legalHoldEvents').limit(51)),
            ])
            : [null, null, null, null, null, null, null, null, null];
        if (reviewActions && (reviewActions.size > 50 || (reviewOperations?.size ?? 0) > 50
            || (reviewAppeals?.size ?? 0) > 50
            || (reviewAppealOperations?.size ?? 0) > 50
            || (reviewAudits?.size ?? 0) > 50
            || (reviewLegalHoldOperations?.size ?? 0) > 50
            || (reviewLegalHoldEvents?.size ?? 0) > 50)) {
            throw new https_1.HttpsError('resource-exhausted', 'This review case has too much history to close safely.');
        }
        const now = firestore_1.Timestamp.now();
        const retentionAt = isReviewCase && status === 'closed'
            ? (0, review_moderation_js_1.reviewRetentionDeadline)(now)
            : firestore_1.Timestamp.fromMillis(now.toMillis()
                + (resolution === 'substantiated' ? 730 : 365) * 86_400_000);
        const reportStatusValue = status === 'investigating' ? 'under_review' : status;
        transaction.update(caseRef, {
            assignedTo: uid,
            status,
            updatedAt: now,
            ...(status === 'closed' ? {
                closedAt: now,
                resolution,
                retentionAt,
            } : {}),
        });
        for (const report of reportStatuses.docs) {
            transaction.update(report.ref, {
                status: reportStatusValue,
                ...(status === 'closed' ? {
                    closedAt: now,
                    retentionAt,
                } : {}),
            });
            transaction.set(db.doc(`reportStatuses/${report.id}`), {
                reporterUid: report.data()['reporterUid'],
                status: reportStatusValue,
                createdAt: report.data()['createdAt'],
            });
        }
        if (reviewActions && reviewOperations && review && reviewProjection) {
            const reviewData = review.data();
            const publishedProjection = reviewProjection.data();
            const validCaseLink = !!reviewData
                && reviewData['reviewId'] === data['targetId']
                && reviewData['requestId'] === data['requestId']
                && reviewData['authorUid'] === data['reviewAuthorUid']
                && reviewData['subjectUid'] === data['reviewSubjectUid']
                && Number.isInteger(reviewData['rating'])
                && reviewData['rating'] >= 1 && reviewData['rating'] <= 5
                && ['published', 'moderation_hidden'].includes(String(reviewData['status']))
                && (reviewData['moderationCaseId'] == null || reviewData['moderationCaseId'] === caseId);
            const validProjection = reviewData?.['status'] === 'published'
                ? !!publishedProjection
                    && publishedProjection['reviewId'] === data['targetId']
                    && publishedProjection['subjectUid'] === data['reviewSubjectUid']
                    && publishedProjection['rating'] === reviewData['rating']
                    && publishedProjection['status'] === 'published'
                    && publishedProjection['text'] === null
                : !reviewProjection.exists;
            if (!review.exists || !validCaseLink || !validProjection
                || reviewData?.['status'] === 'moderation_hidden'
                    && (resolution !== 'substantiated'
                        || reviewData['moderationCaseId'] !== caseId)) {
                throw new https_1.HttpsError('failed-precondition', 'The review case content requires attention before closure.');
            }
            for (const action of reviewActions.docs) {
                if (['stay_review_hidden', 'stay_review_restored', 'appeal_decided']
                    .includes(String(action.data()['action']))) {
                    transaction.update(action.ref, { retentionAt });
                }
            }
            for (const operation of reviewOperations.docs) {
                transaction.update(operation.ref, { retentionAt });
            }
            transaction.update(review.ref, { moderationCaseId: caseId, retentionAt });
            for (const appeal of reviewAppeals?.docs ?? []) {
                transaction.update(appeal.ref, { retentionAt });
            }
            for (const operation of reviewAppealOperations?.docs ?? []) {
                transaction.update(operation.ref, { retentionAt });
            }
            for (const audit of reviewAudits?.docs ?? [])
                transaction.update(audit.ref, { retentionAt });
            for (const operation of reviewLegalHoldOperations?.docs ?? []) {
                transaction.update(operation.ref, { retentionAt });
            }
            for (const event of reviewLegalHoldEvents?.docs ?? []) {
                transaction.update(event.ref, { retentionAt });
            }
        }
        transaction.create(auditRef, {
            auditId: auditRef.id,
            actorUid: uid,
            caseId,
            targetUid: data['targetUid'] ?? null,
            action: 'case_updated',
            status,
            resolution: resolution ?? null,
            reason: `Case status changed to ${status}${resolution ? ` (${resolution})` : ''}.`,
            createdAt: now,
            retentionAt: isReviewCase && status === 'closed'
                ? retentionAt
                : firestore_1.Timestamp.fromMillis(now.toMillis() + policy_js_1.TRUST_SAFETY_POLICY.securityAuditRetentionDays * 86_400_000),
        });
        return { caseId, status, assignedTo: uid };
    });
}
async function addCaseNote(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['caseId', 'note']);
    const { caseId, note } = input;
    if (typeof caseId !== 'string' || !idPattern.test(caseId) || !text(note, 4000)) {
        throw new https_1.HttpsError('invalid-argument', 'The case note is invalid.');
    }
    const caseRef = db.doc(`moderationCases/${caseId}`);
    const noteRef = caseRef.collection('notes').doc((0, node_crypto_1.randomUUID)());
    return db.runTransaction(async (transaction) => {
        const [caseSnapshot, role] = await Promise.all([
            transaction.get(caseRef),
            (0, policy_js_1.assertStaffPermission)(transaction, db, uid, 'moderation.case'),
        ]);
        const data = caseSnapshot.data();
        if (!data || caseAccessDenied(data, uid)) {
            throw new https_1.HttpsError('not-found', 'This case could not be found.');
        }
        if (role === 'SUPPORT' || data['status'] === 'closed'
            || (data['assignedTo'] && data['assignedTo'] !== uid)) {
            throw new https_1.HttpsError('permission-denied', 'You cannot add notes to this case.');
        }
        transaction.create(noteRef, {
            noteId: noteRef.id,
            actorUid: uid,
            note: note.trim(),
            createdAt: firestore_1.FieldValue.serverTimestamp(),
        });
        transaction.update(caseRef, {
            assignedTo: uid,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        return { noteId: noteRef.id };
    });
}
