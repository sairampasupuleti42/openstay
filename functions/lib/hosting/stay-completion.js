"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.expireStayCompletionWindows = exports.submitStayReview = exports.disputeStayCompletion = exports.confirmStayCompletion = exports.initiateStayCompletion = void 0;
exports.projectCompletion = projectCompletion;
exports.expireCompletionWindow = expireCompletionWindow;
exports.expireCompletionWindows = expireCompletionWindows;
exports.initiateCompletion = initiateCompletion;
exports.confirmCompletion = confirmCompletion;
exports.disputeCompletion = disputeCompletion;
exports.submitReview = submitReview;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const app_check_js_1 = require("../app-check.js");
const firestore_db_js_1 = require("../firestore-db.js");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const logger_1 = require("firebase-functions/logger");
const host_participation_js_1 = require("./host-participation.js");
const public_listings_js_1 = require("./public-listings.js");
const blocking_js_1 = require("../trust/blocking.js");
const policy_js_1 = require("../trust-safety/policy.js");
const options = {
    region: 'us-central1',
    enforceAppCheck: app_check_js_1.enforceAppCheck,
};
const requestIdPattern = /^[a-f0-9]{64}$/;
const uidPattern = /^[^/]{1,128}$/;
const completionWindowMs = 7 * 24 * 60 * 60 * 1000;
const maxReviewTextLength = 1000;
exports.initiateStayCompletion = (0, https_1.onCall)(options, (request) => initiateCompletion(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.confirmStayCompletion = (0, https_1.onCall)(options, (request) => confirmCompletion(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.disputeStayCompletion = (0, https_1.onCall)(options, (request) => disputeCompletion(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.submitStayReview = (0, https_1.onCall)(options, (request) => submitReview(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.expireStayCompletionWindows = (0, scheduler_1.onSchedule)({ region: 'us-central1', schedule: 'every 5 minutes', timeoutSeconds: 540 }, async () => expireCompletionWindows((0, firestore_db_js_1.getTargetFirestore)()));
function caller(request) {
    const uid = request.auth?.uid;
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to confirm your stay.');
    if (request.auth?.token.email_verified !== true) {
        throw new https_1.HttpsError('failed-precondition', 'Verify your email before confirming your stay.');
    }
    return uid;
}
function inputObject(data, fields) {
    if (!data || typeof data !== 'object' || Array.isArray(data)
        || Object.keys(data).some((key) => !fields.includes(key))) {
        throw new https_1.HttpsError('invalid-argument', 'The stay completion request is invalid.');
    }
    return data;
}
function requestIdFrom(data) {
    const requestId = data['requestId'];
    if (typeof requestId !== 'string' || !requestIdPattern.test(requestId)) {
        throw new https_1.HttpsError('invalid-argument', 'The hosting request ID is invalid.');
    }
    return requestId;
}
function dateIsValid(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
        return false;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function checkoutHasPassed(startDate, endDate, now) {
    if (!dateIsValid(startDate) || !dateIsValid(endDate) || endDate <= startDate) {
        throw new https_1.HttpsError('failed-precondition', 'This stay has invalid checkout dates.');
    }
    return now.toDate().toISOString().slice(0, 10) > endDate;
}
function participants(data, requestId) {
    if (!data || data['requestId'] !== requestId
        || typeof data['hostUid'] !== 'string' || !uidPattern.test(data['hostUid'])
        || typeof data['travellerUid'] !== 'string' || !uidPattern.test(data['travellerUid'])
        || data['hostUid'] === data['travellerUid']) {
        throw new https_1.HttpsError('failed-precondition', 'This stay has invalid participant information.');
    }
    return { hostUid: data['hostUid'], travellerUid: data['travellerUid'] };
}
function recordedConfirmation(data, uid, hostUid, travellerUid) {
    const value = uid === hostUid ? data['hostConfirmedAt'] : data['travellerConfirmedAt'];
    return value instanceof firestore_1.Timestamp ? value : undefined;
}
function projectCompletion(data, uid, hostUid, travellerUid) {
    const status = data['completionStatus'] === 'pending' || data['completionStatus'] === 'completed'
        ? data['completionStatus']
        : 'not_started';
    const rawReason = data['completionReason'];
    const reason = status === 'pending' && typeof rawReason === 'string'
        && ['awaiting_confirmation', 'disputed', 'response_window_expired'].includes(rawReason)
        ? rawReason
        : null;
    const deadline = data['completionResponseDeadline'] instanceof firestore_1.Timestamp
        ? data['completionResponseDeadline']
        : null;
    return {
        status,
        reason,
        viewerConfirmed: recordedConfirmation(data, uid, hostUid, travellerUid) !== undefined,
        otherParticipantConfirmed: recordedConfirmation(data, uid === hostUid ? travellerUid : hostUid, hostUid, travellerUid) !== undefined,
        responseDeadline: deadline?.toDate().toISOString() ?? null,
        completedAt: data['completedAt'] instanceof firestore_1.Timestamp
            ? data['completedAt'].toDate().toISOString()
            : null,
    };
}
async function assertEligibleParticipants(tx, db, hostUid, travellerUid) {
    const [host, traveller, consent, lock] = await Promise.all([
        tx.get(db.doc(`users/${hostUid}`)),
        tx.get(db.doc(`users/${travellerUid}`)),
        tx.get(db.doc(`hostPrivate/${hostUid}`)),
        tx.get(db.doc(`hostPrivate/${hostUid}/listingLifecycleState/current`)),
    ]);
    const consentData = consent.data();
    const lockData = lock.data();
    if (host.data()?.['accountStatus'] !== 'active'
        || traveller.data()?.['accountStatus'] !== 'active'
        || consentData?.['uid'] !== hostUid
        || consentData['consentState'] !== 'accepted'
        || consentData['termsVersion'] !== host_participation_js_1.HOST_PARTICIPATION_TERMS_VERSION
        || consentData['termsDigest'] !== host_participation_js_1.HOST_PARTICIPATION_TERMS_DIGEST
        || typeof consentData['eventId'] !== 'string'
        || !requestIdPattern.test(consentData['eventId'])
        || (lock.exists && (!(lockData?.['leaseExpiresAt'] instanceof firestore_1.Timestamp)
            || lockData['leaseExpiresAt'].toMillis() > Date.now()))) {
        throw new https_1.HttpsError('failed-precondition', 'The stay participants are not currently eligible.');
    }
    await Promise.all([
        (0, policy_js_1.assertEligible)(tx, db, hostUid, 'FULL_ACCOUNT'),
        (0, policy_js_1.assertEligible)(tx, db, travellerUid, 'FULL_ACCOUNT'),
    ]);
}
function assertAcceptedStay(data) {
    if (data['status'] !== 'accepted') {
        throw new https_1.HttpsError('failed-precondition', 'Only an accepted, uncancelled stay can be completed.');
    }
}
function assertUnstartedCompletion(data) {
    if (data['hostConfirmedAt'] !== undefined || data['travellerConfirmedAt'] !== undefined
        || data['completionResponseDeadline'] !== undefined) {
        throw new https_1.HttpsError('failed-precondition', 'The stay completion state requires attention.');
    }
}
function assertSingleConfirmation(data) {
    const hostConfirmed = data['hostConfirmedAt'] instanceof firestore_1.Timestamp;
    const travellerConfirmed = data['travellerConfirmedAt'] instanceof firestore_1.Timestamp;
    if (hostConfirmed === travellerConfirmed) {
        throw new https_1.HttpsError('failed-precondition', 'The stay completion state requires attention.');
    }
}
function eventRef(requestRef) {
    return requestRef.collection('events').doc();
}
async function expireCompletionWindow(db, requestRef) {
    const unchanged = await db.runTransaction(async (tx) => {
        const snapshot = await tx.get(requestRef);
        const data = snapshot.data();
        const deadline = data?.['completionResponseDeadline'];
        if (data?.['status'] !== 'accepted'
            || data['completionStatus'] !== 'pending'
            || data['completionReason'] !== 'awaiting_confirmation'
            || !(deadline instanceof firestore_1.Timestamp)
            || deadline.toMillis() > Date.now()) {
            return snapshot;
        }
        assertSingleConfirmation(data);
        const now = firestore_1.Timestamp.now();
        const firstParticipantUid = data['hostConfirmedAt'] instanceof firestore_1.Timestamp
            ? data['hostUid']
            : data['travellerUid'];
        tx.update(requestRef, {
            completionReason: 'response_window_expired',
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        tx.create(eventRef(requestRef), {
            action: 'completion_window_expired',
            actorUid: firstParticipantUid,
            fromCompletionStatus: 'pending',
            toCompletionStatus: 'pending',
            completionReason: 'response_window_expired',
            at: now,
        });
        return null;
    });
    return unchanged ?? requestRef.get();
}
async function expireCompletionWindows(db) {
    const cutoff = firestore_1.Timestamp.now();
    let cursor;
    let failures = 0;
    for (let page = 0; page < 10; page++) {
        let query = db.collection('hostingRequests')
            .where('status', '==', 'accepted')
            .where('completionStatus', '==', 'pending')
            .where('completionReason', '==', 'awaiting_confirmation')
            .where('completionResponseDeadline', '<=', cutoff)
            .orderBy('completionResponseDeadline')
            .limit(100);
        if (cursor)
            query = query.startAfter(cursor);
        const snapshot = await query.get();
        for (const doc of snapshot.docs) {
            try {
                await expireCompletionWindow(db, doc.ref);
            }
            catch (error) {
                failures++;
                (0, logger_1.error)('Unable to expire a stay completion window.', { requestId: doc.id, error });
            }
        }
        if (snapshot.size < 100)
            break;
        cursor = snapshot.docs[snapshot.docs.length - 1];
    }
    if (failures > 0)
        throw new Error(`Failed to expire ${failures} stay completion window(s).`);
}
async function initiateCompletion(request, db) {
    const uid = caller(request);
    const requestId = requestIdFrom(inputObject(request.data, ['requestId']));
    const requestRef = db.doc(`hostingRequests/${requestId}`);
    return db.runTransaction(async (tx) => {
        const snapshot = await tx.get(requestRef);
        const data = snapshot.data();
        const { hostUid, travellerUid } = participants(data, requestId);
        if (uid !== hostUid && uid !== travellerUid) {
            throw new https_1.HttpsError('not-found', 'This stay could not be found.');
        }
        const actor = await tx.get(db.doc(`users/${uid}`));
        if (actor.data()?.['accountStatus'] !== 'active') {
            throw new https_1.HttpsError('failed-precondition', 'Your account cannot confirm this stay.');
        }
        assertAcceptedStay(data);
        const now = firestore_1.Timestamp.now();
        if (!checkoutHasPassed(data['startDate'], data['endDate'], now)) {
            throw new https_1.HttpsError('failed-precondition', 'Completion confirmation opens after checkout.');
        }
        const status = data['completionStatus'] ?? 'not_started';
        const ownConfirmation = recordedConfirmation(data, uid, hostUid, travellerUid);
        if (status === 'completed' && ownConfirmation) {
            return projectCompletion(data, uid, hostUid, travellerUid);
        }
        if (status === 'pending' && ownConfirmation
            && data['completionReason'] === 'awaiting_confirmation') {
            const deadline = data['completionResponseDeadline'];
            if (!(deadline instanceof firestore_1.Timestamp)) {
                throw new https_1.HttpsError('failed-precondition', 'The confirmation window requires attention.');
            }
            if (deadline.toMillis() <= now.toMillis()) {
                tx.update(requestRef, {
                    completionReason: 'response_window_expired',
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
                tx.create(eventRef(requestRef), {
                    action: 'completion_window_expired',
                    actorUid: uid,
                    fromCompletionStatus: 'pending',
                    toCompletionStatus: 'pending',
                    completionReason: 'response_window_expired',
                    at: now,
                });
                return {
                    ...projectCompletion(data, uid, hostUid, travellerUid),
                    reason: 'response_window_expired',
                };
            }
            return projectCompletion(data, uid, hostUid, travellerUid);
        }
        if (status !== 'not_started') {
            throw new https_1.HttpsError('failed-precondition', 'This stay is already in a completion process.');
        }
        assertUnstartedCompletion(data);
        await assertEligibleParticipants(tx, db, hostUid, travellerUid);
        const deadline = firestore_1.Timestamp.fromMillis(now.toMillis() + completionWindowMs);
        const confirmationField = uid === hostUid ? 'hostConfirmedAt' : 'travellerConfirmedAt';
        tx.update(requestRef, {
            completionStatus: 'pending',
            completionReason: 'awaiting_confirmation',
            completionInitiatedAt: now,
            completionResponseDeadline: deadline,
            [confirmationField]: now,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        tx.create(eventRef(requestRef), {
            action: 'completion_initiated',
            actorUid: uid,
            fromCompletionStatus: 'not_started',
            toCompletionStatus: 'pending',
            at: now,
        });
        return {
            status: 'pending',
            reason: 'awaiting_confirmation',
            viewerConfirmed: true,
            otherParticipantConfirmed: false,
            responseDeadline: deadline.toDate().toISOString(),
            completedAt: null,
        };
    });
}
async function confirmCompletion(request, db) {
    const uid = caller(request);
    const requestId = requestIdFrom(inputObject(request.data, ['requestId']));
    const requestRef = db.doc(`hostingRequests/${requestId}`);
    const result = await db.runTransaction(async (tx) => {
        const snapshot = await tx.get(requestRef);
        const data = snapshot.data();
        const { hostUid, travellerUid } = participants(data, requestId);
        if (uid !== hostUid && uid !== travellerUid) {
            throw new https_1.HttpsError('not-found', 'This stay could not be found.');
        }
        const actor = await tx.get(db.doc(`users/${uid}`));
        if (actor.data()?.['accountStatus'] !== 'active') {
            throw new https_1.HttpsError('failed-precondition', 'Your account cannot confirm this stay.');
        }
        assertAcceptedStay(data);
        const now = firestore_1.Timestamp.now();
        if (!checkoutHasPassed(data['startDate'], data['endDate'], now)) {
            throw new https_1.HttpsError('failed-precondition', 'Completion confirmation opens after checkout.');
        }
        const state = data['completionStatus'] ?? 'not_started';
        const ownConfirmation = recordedConfirmation(data, uid, hostUid, travellerUid);
        if (ownConfirmation && state === 'completed'
            && data['completionReason'] === null
            && data['completedAt'] instanceof firestore_1.Timestamp) {
            return { completion: projectCompletion(data, uid, hostUid, travellerUid), expired: false };
        }
        if (ownConfirmation && state === 'pending'
            && data['completionReason'] === 'awaiting_confirmation') {
            const deadline = data['completionResponseDeadline'];
            if (!(deadline instanceof firestore_1.Timestamp)) {
                throw new https_1.HttpsError('failed-precondition', 'The confirmation window requires attention.');
            }
            if (deadline.toMillis() <= now.toMillis()) {
                tx.update(requestRef, {
                    completionReason: 'response_window_expired',
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
                tx.create(eventRef(requestRef), {
                    action: 'completion_window_expired',
                    actorUid: uid,
                    fromCompletionStatus: 'pending',
                    toCompletionStatus: 'pending',
                    completionReason: 'response_window_expired',
                    at: now,
                });
                return {
                    completion: {
                        ...projectCompletion(data, uid, hostUid, travellerUid),
                        reason: 'response_window_expired',
                    },
                    expired: true,
                };
            }
            return { completion: projectCompletion(data, uid, hostUid, travellerUid), expired: false };
        }
        if (ownConfirmation && state === 'pending'
            && ['disputed', 'response_window_expired'].includes(String(data['completionReason']))) {
            return { completion: projectCompletion(data, uid, hostUid, travellerUid), expired: false };
        }
        if (state !== 'pending' || data['completionReason'] !== 'awaiting_confirmation') {
            throw new https_1.HttpsError('failed-precondition', 'There is no active confirmation to confirm.');
        }
        assertSingleConfirmation(data);
        await assertEligibleParticipants(tx, db, hostUid, travellerUid);
        const deadline = data['completionResponseDeadline'];
        if (!(deadline instanceof firestore_1.Timestamp)) {
            throw new https_1.HttpsError('failed-precondition', 'The confirmation window requires attention.');
        }
        if (deadline.toMillis() <= now.toMillis()) {
            tx.update(requestRef, {
                completionReason: 'response_window_expired',
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
            tx.create(eventRef(requestRef), {
                action: 'completion_window_expired',
                actorUid: uid === hostUid ? travellerUid : hostUid,
                fromCompletionStatus: 'pending',
                toCompletionStatus: 'pending',
                completionReason: 'response_window_expired',
                at: now,
            });
            return {
                completion: {
                    ...projectCompletion(data, uid, hostUid, travellerUid),
                    reason: 'response_window_expired',
                },
                expired: true,
            };
        }
        const firstConfirmedByHost = data['hostConfirmedAt'] instanceof firestore_1.Timestamp;
        if ((firstConfirmedByHost && uid === hostUid)
            || (!firstConfirmedByHost && uid === travellerUid)) {
            throw new https_1.HttpsError('failed-precondition', 'The other participant must confirm this stay.');
        }
        const confirmationField = uid === hostUid ? 'hostConfirmedAt' : 'travellerConfirmedAt';
        tx.update(requestRef, {
            [confirmationField]: now,
            completionStatus: 'completed',
            completionReason: null,
            completedAt: now,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        tx.create(eventRef(requestRef), {
            action: 'completion_confirmed',
            actorUid: uid,
            fromCompletionStatus: 'pending',
            toCompletionStatus: 'completed',
            at: now,
        });
        return {
            completion: {
                status: 'completed',
                reason: null,
                viewerConfirmed: true,
                otherParticipantConfirmed: true,
                responseDeadline: deadline.toDate().toISOString(),
                completedAt: now.toDate().toISOString(),
            },
            expired: false,
        };
    });
    if (result.expired) {
        throw new https_1.HttpsError('failed-precondition', 'The confirmation window expired; the stay remains incomplete.');
    }
    return result.completion;
}
async function disputeCompletion(request, db) {
    const uid = caller(request);
    const requestId = requestIdFrom(inputObject(request.data, ['requestId']));
    const requestRef = db.doc(`hostingRequests/${requestId}`);
    return db.runTransaction(async (tx) => {
        const snapshot = await tx.get(requestRef);
        const data = snapshot.data();
        const { hostUid, travellerUid } = participants(data, requestId);
        if (uid !== hostUid && uid !== travellerUid) {
            throw new https_1.HttpsError('not-found', 'This stay could not be found.');
        }
        const actor = await tx.get(db.doc(`users/${uid}`));
        if (actor.data()?.['accountStatus'] !== 'active') {
            throw new https_1.HttpsError('failed-precondition', 'Your account cannot dispute this stay.');
        }
        assertAcceptedStay(data);
        const now = firestore_1.Timestamp.now();
        if (!checkoutHasPassed(data['startDate'], data['endDate'], now)) {
            throw new https_1.HttpsError('failed-precondition', 'Completion confirmation opens after checkout.');
        }
        if (data['completionStatus'] === 'pending' && data['completionReason'] === 'disputed') {
            return projectCompletion(data, uid, hostUid, travellerUid);
        }
        const reason = data['completionReason'];
        if (data['completionStatus'] !== 'pending'
            || typeof reason !== 'string'
            || !['awaiting_confirmation', 'response_window_expired'].includes(reason)) {
            throw new https_1.HttpsError('failed-precondition', 'This stay cannot be disputed in its current state.');
        }
        assertSingleConfirmation(data);
        await assertEligibleParticipants(tx, db, hostUid, travellerUid);
        tx.update(requestRef, {
            completionReason: 'disputed',
            completionDisputedAt: now,
            completionDisputedByUid: uid,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        tx.create(eventRef(requestRef), {
            action: 'completion_disputed',
            actorUid: uid,
            fromCompletionStatus: 'pending',
            toCompletionStatus: 'pending',
            completionReason: 'disputed',
            at: now,
        });
        return {
            ...projectCompletion(data, uid, hostUid, travellerUid),
            reason: 'disputed',
        };
    });
}
function normalizeReviewText(value) {
    if (value === undefined)
        return undefined;
    if (typeof value !== 'string') {
        throw new https_1.HttpsError('invalid-argument', 'Review text must be a string.');
    }
    const text = value.normalize('NFKC').replace(/\r\n?/g, '\n').trim();
    if (text.length > maxReviewTextLength || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)
        || (text.length > 0 && !(0, public_listings_js_1.isSafePublicText)(text))) {
        throw new https_1.HttpsError('invalid-argument', 'Review text must be up to 1,000 characters and exclude contact details or exact addresses.');
    }
    return text || undefined;
}
function reviewId(requestId, authorUid) {
    return (0, node_crypto_1.createHash)('sha256').update(JSON.stringify([requestId, authorUid])).digest('hex');
}
async function submitReview(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['requestId', 'rating', 'text']);
    const requestId = requestIdFrom(input);
    const rating = input['rating'];
    if (typeof rating !== 'number' || !Number.isInteger(rating) || rating < 1 || rating > 5) {
        throw new https_1.HttpsError('invalid-argument', 'Choose a rating from 1 to 5.');
    }
    const text = normalizeReviewText(input['text']);
    const id = reviewId(requestId, uid);
    const requestRef = db.doc(`hostingRequests/${requestId}`);
    const reviewRef = db.doc(`stayReviews/${id}`);
    const projectionRef = db.doc(`publishedStayReviews/${id}`);
    return db.runTransaction(async (tx) => {
        const [stay, actor, review, projection] = await Promise.all([
            tx.get(requestRef),
            tx.get(db.doc(`users/${uid}`)),
            tx.get(reviewRef),
            tx.get(projectionRef),
        ]);
        const data = stay.data();
        const { hostUid, travellerUid } = participants(data, requestId);
        if (uid !== hostUid && uid !== travellerUid) {
            throw new https_1.HttpsError('not-found', 'This stay could not be found.');
        }
        if (actor.data()?.['accountStatus'] !== 'active') {
            throw new https_1.HttpsError('failed-precondition', 'Your account cannot submit a review.');
        }
        await (0, policy_js_1.assertEligible)(tx, db, uid, 'FULL_ACCOUNT');
        if (data?.['status'] !== 'accepted'
            || data['completionStatus'] !== 'completed'
            || !(data['hostConfirmedAt'] instanceof firestore_1.Timestamp)
            || !(data['travellerConfirmedAt'] instanceof firestore_1.Timestamp)
            || !(data['completedAt'] instanceof firestore_1.Timestamp)) {
            throw new https_1.HttpsError('failed-precondition', 'Reviews are available only after mutual stay completion.');
        }
        const subjectUid = uid === hostUid ? travellerUid : hostUid;
        if (subjectUid === uid) {
            throw new https_1.HttpsError('failed-precondition', 'You cannot review yourself.');
        }
        if ((await (0, blocking_js_1.readBlockRelationship)(tx, db, uid, subjectUid)).blocked) {
            throw new https_1.HttpsError('failed-precondition', 'This interaction is unavailable.');
        }
        const statsRef = db.doc(`profileReviewStats/${subjectUid}`);
        const stats = await tx.get(statsRef);
        if (review.exists || projection.exists) {
            const existing = review.data();
            if (existing?.['authorUid'] === uid && existing['requestId'] === requestId
                && existing['subjectUid'] === subjectUid && existing['rating'] === rating
                && existing['text'] === (text ?? null)) {
                return { reviewId: id, submitted: true };
            }
            throw new https_1.HttpsError('already-exists', 'You have already reviewed this stay.');
        }
        const actorData = actor.data();
        const currentCount = stats.data()?.['reviewCount'] ?? 0;
        const currentTotal = stats.data()?.['ratingTotal'] ?? 0;
        if (!actorData || !Number.isInteger(currentCount) || !Number.isInteger(currentTotal)
            || currentCount < 0 || currentTotal < 0
            || (stats.exists && (stats.data()?.['uid'] !== subjectUid || currentCount < 1
                || currentTotal < currentCount || currentTotal > currentCount * 5))) {
            throw new https_1.HttpsError('failed-precondition', 'The review aggregate requires attention.');
        }
        const now = firestore_1.Timestamp.now();
        const previousCount = currentCount;
        const previousTotal = currentTotal;
        const reviewFields = {
            reviewId: id,
            requestId,
            authorUid: uid,
            subjectUid,
            rating,
            text: text ?? null,
            status: 'published',
            createdAt: now,
            publishedAt: now,
        };
        tx.create(reviewRef, reviewFields);
        tx.create(projectionRef, {
            reviewId: id,
            subjectUid,
            rating,
            text: null,
            status: 'published',
            publishedAt: now,
        });
        tx.set(statsRef, {
            uid: subjectUid,
            reviewCount: previousCount + 1,
            ratingTotal: previousTotal + rating,
            updatedAt: now,
        });
        tx.create(eventRef(requestRef), {
            action: 'review_submitted',
            actorUid: uid,
            subjectUid,
            reviewId: id,
            fromStatus: 'completed',
            toStatus: 'completed',
            at: now,
        });
        return { reviewId: id, submitted: true };
    });
}
