"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.decideHostingRequest = exports.getHostingRequest = exports.listHostHostingRequests = exports.listTravellerHostingRequests = exports.createHostingRequest = void 0;
exports.createRequest = createRequest;
exports.transitionRequest = transitionRequest;
exports.listRequests = listRequests;
exports.getRequest = getRequest;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const app_check_js_1 = require("../app-check.js");
const firestore_db_js_1 = require("../firestore-db.js");
const host_participation_js_1 = require("./host-participation.js");
const public_listings_js_1 = require("./public-listings.js");
const date_policy_js_1 = require("./date-policy.js");
const stay_completion_js_1 = require("./stay-completion.js");
const blocking_js_1 = require("../trust/blocking.js");
const policy_js_1 = require("../trust-safety/policy.js");
const options = { region: 'us-central1', enforceAppCheck: app_check_js_1.enforceAppCheck };
const idPattern = /^[^/]{1,150}$/;
const requestIdPattern = /^[a-f0-9]{64}$/;
const pageSize = 20;
exports.createHostingRequest = (0, https_1.onCall)(options, (request) => createRequest(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.listTravellerHostingRequests = (0, https_1.onCall)(options, (request) => listRequests(request, 'travellerUid', (0, firestore_db_js_1.getTargetFirestore)()));
exports.listHostHostingRequests = (0, https_1.onCall)(options, (request) => listRequests(request, 'hostUid', (0, firestore_db_js_1.getTargetFirestore)()));
exports.getHostingRequest = (0, https_1.onCall)(options, (request) => getRequest(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.decideHostingRequest = (0, https_1.onCall)(options, (request) => transitionRequest(request, (0, firestore_db_js_1.getTargetFirestore)()));
function caller(request) {
    if (!request.auth?.uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to manage hosting requests.');
    if (request.auth.token.email_verified !== true) {
        throw new https_1.HttpsError('failed-precondition', 'Verify your email before managing hosting requests.');
    }
    return request.auth.uid;
}
function object(data, fields) {
    if (!data || typeof data !== 'object' || Array.isArray(data)
        || Object.keys(data).some((key) => !fields.includes(key))) {
        throw new https_1.HttpsError('invalid-argument', 'The request is invalid.');
    }
    return data;
}
function tupleId(travellerUid, listingId, startDate, endDate) {
    return (0, node_crypto_1.createHash)('sha256')
        .update(JSON.stringify([travellerUid, listingId, startDate, endDate]))
        .digest('hex');
}
function assertActiveReservation(snapshot, travellerUid, listingId, startDate, endDate, requestId, isLegacyRequest) {
    if (isLegacyRequest)
        return;
    const data = snapshot.data();
    if (!snapshot.exists
        || data?.['travellerUid'] !== travellerUid
        || data['listingId'] !== listingId
        || data['startDate'] !== startDate
        || data['endDate'] !== endDate
        || data['activeRequestId'] !== requestId) {
        throw new https_1.HttpsError('failed-precondition', 'The request reservation requires attention.');
    }
}
function assertConfirmedSchedule(confirmed, startDate, endDate, currentRequestId) {
    let currentEntryFound = false;
    for (const entry of confirmed.docs) {
        const existing = entry.data();
        if (!(0, date_policy_js_1.isCalendarDate)(existing['startDate']) || !(0, date_policy_js_1.isCalendarDate)(existing['endDate'])
            || existing['endDate'] <= existing['startDate']) {
            throw new https_1.HttpsError('failed-precondition', 'The listing schedule requires attention.');
        }
        if (entry.id === currentRequestId) {
            if (existing['startDate'] !== startDate || existing['endDate'] !== endDate) {
                throw new https_1.HttpsError('failed-precondition', 'The listing schedule requires attention.');
            }
            currentEntryFound = true;
            continue;
        }
        if (startDate < existing['endDate'] && existing['startDate'] < endDate) {
            throw new https_1.HttpsError('failed-precondition', 'These dates overlap a confirmed stay.');
        }
    }
    if (currentRequestId && !currentEntryFound) {
        throw new https_1.HttpsError('failed-precondition', 'The listing schedule requires attention.');
    }
}
function bumpSchedule(tx, scheduleRef, schedule) {
    if (schedule.exists) {
        tx.update(scheduleRef, { version: firestore_1.FieldValue.increment(1) });
    }
    else {
        tx.create(scheduleRef, { version: 1 });
    }
}
function eligibleHost(hostUid, host, consent, lock) {
    const consentData = consent.data();
    const lockData = lock.data();
    return host.data()?.['accountStatus'] === 'active'
        && consentData?.['uid'] === hostUid && consentData['consentState'] === 'accepted'
        && consentData['termsVersion'] === host_participation_js_1.HOST_PARTICIPATION_TERMS_VERSION
        && consentData['termsDigest'] === host_participation_js_1.HOST_PARTICIPATION_TERMS_DIGEST
        && typeof consentData['eventId'] === 'string' && requestIdPattern.test(consentData['eventId'])
        && (!lockData || (lockData['leaseExpiresAt'] instanceof firestore_1.Timestamp
            && lockData['leaseExpiresAt'].toMillis() <= Date.now()));
}
async function createRequest(request, db) {
    const uid = caller(request);
    const input = object(request.data, ['listingId', 'startDate', 'endDate', 'guestCount', 'introductoryMessage']);
    const { listingId, startDate, endDate, guestCount, introductoryMessage } = input;
    if (typeof listingId !== 'string' || !idPattern.test(listingId)
        || !(0, date_policy_js_1.isCalendarDate)(startDate) || !(0, date_policy_js_1.isCalendarDate)(endDate) || endDate <= startDate
        || typeof guestCount !== 'number' || !Number.isInteger(guestCount) || guestCount < 1 || guestCount > 10
        || typeof introductoryMessage !== 'string' || introductoryMessage.trim().length < 1
        || introductoryMessage.length > 2000) {
        throw new https_1.HttpsError('invalid-argument', 'Enter valid dates, guests and a message of up to 2,000 characters.');
    }
    if (!(0, public_listings_js_1.isSafePublicText)(introductoryMessage)) {
        throw new https_1.HttpsError('invalid-argument', 'Remove contact details, exact addresses and coordinates from your introduction.');
    }
    if (!(0, date_policy_js_1.isArrivalDateEligible)(startDate, Date.now())) {
        throw new https_1.HttpsError('invalid-argument', 'The arrival date has passed. Choose today or a later date.');
    }
    const tuple = tupleId(uid, listingId, startDate, endDate);
    const requestId = (0, node_crypto_1.createHash)('sha256').update(`${tuple}\0${(0, node_crypto_1.randomUUID)()}`).digest('hex');
    const requestRef = db.doc(`hostingRequests/${requestId}`);
    const legacyRequestRef = db.doc(`hostingRequests/${tuple}`);
    const reservationRef = db.doc(`hostingRequestReservations/${tuple}`);
    const listingRef = db.doc(`listings/${listingId}`);
    const travellerRef = db.doc(`users/${uid}`);
    const rateRef = db.doc(`hostingRequestRateLimits/${uid}`);
    await db.runTransaction(async (tx) => {
        const [listingSnap, travellerSnap, reservation, legacyRequest, rate] = await Promise.all([
            tx.get(listingRef), tx.get(travellerRef), tx.get(reservationRef), tx.get(legacyRequestRef), tx.get(rateRef),
        ]);
        if (travellerSnap.data()?.['accountStatus'] !== 'active') {
            throw new https_1.HttpsError('failed-precondition', 'Your account cannot create hosting requests.');
        }
        await (0, policy_js_1.assertEligible)(tx, db, uid, 'HOSTING');
        const listing = listingSnap.data();
        if (!listing || !(0, public_listings_js_1.isValidPublicListing)(listing, listingId)) {
            throw new https_1.HttpsError('failed-precondition', 'This listing is no longer available.');
        }
        const hostUid = listing.hostUid;
        if (hostUid === uid)
            throw new https_1.HttpsError('failed-precondition', 'You cannot request your own listing.');
        if ((await (0, blocking_js_1.readBlockRelationship)(tx, db, uid, hostUid)).blocked) {
            throw new https_1.HttpsError('failed-precondition', 'This interaction is unavailable.');
        }
        if (typeof listing['guestCapacity'] !== 'number' || !Number.isInteger(listing['guestCapacity'])
            || listing['guestCapacity'] < guestCount || listing['guestCapacity'] > 10) {
            throw new https_1.HttpsError('invalid-argument', 'The guest count exceeds the listing capacity.');
        }
        const [host, consent, lock] = await Promise.all([
            tx.get(db.doc(`users/${hostUid}`)),
            tx.get(db.doc(`hostPrivate/${hostUid}`)),
            tx.get(db.doc(`hostPrivate/${hostUid}/listingLifecycleState/current`)),
        ]);
        if (!eligibleHost(hostUid, host, consent, lock)) {
            throw new https_1.HttpsError('failed-precondition', 'This listing is no longer available.');
        }
        await (0, policy_js_1.assertEligible)(tx, db, hostUid, 'HOSTING');
        const reservationData = reservation.data();
        if (reservation.exists
            && (reservationData?.['travellerUid'] !== uid
                || reservationData['listingId'] !== listingId
                || reservationData['startDate'] !== startDate
                || reservationData['endDate'] !== endDate
                || !(reservationData['activeRequestId'] === null
                    || (typeof reservationData['activeRequestId'] === 'string'
                        && requestIdPattern.test(reservationData['activeRequestId']))))) {
            throw new https_1.HttpsError('failed-precondition', 'The request reservation requires attention.');
        }
        if (reservationData?.['activeRequestId']) {
            throw new https_1.HttpsError('already-exists', 'You already requested this listing for these dates.');
        }
        if (legacyRequest.exists) {
            const legacy = legacyRequest.data();
            if (legacy?.['travellerUid'] !== uid
                || legacy['listingId'] !== listingId
                || legacy['startDate'] !== startDate
                || legacy['endDate'] !== endDate) {
                throw new https_1.HttpsError('failed-precondition', 'The existing request requires attention.');
            }
            if (legacy['status'] === 'pending' || legacy['status'] === 'accepted') {
                throw new https_1.HttpsError('already-exists', 'You already requested this listing for these dates.');
            }
            if (legacy['status'] !== 'declined' && legacy['status'] !== 'cancelled') {
                throw new https_1.HttpsError('failed-precondition', 'The existing request requires attention.');
            }
        }
        const now = firestore_1.Timestamp.now();
        const previous = rate.data();
        const windowStart = previous?.['windowStart'];
        const inWindow = windowStart instanceof firestore_1.Timestamp && now.toMillis() - windowStart.toMillis() < 60 * 60 * 1000;
        const count = inWindow && typeof previous?.['count'] === 'number' ? previous['count'] : 0;
        if (count >= 10)
            throw new https_1.HttpsError('resource-exhausted', 'Too many requests. Please try again later.');
        tx.set(rateRef, { windowStart: inWindow ? windowStart : now, count: count + 1 });
        tx.create(requestRef, {
            requestId, listingId, hostUid, travellerUid: uid, startDate, endDate, guestCount,
            introductoryMessage: introductoryMessage.trim(), status: 'pending',
            createdAt: firestore_1.FieldValue.serverTimestamp(), updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        const reservationValues = {
            travellerUid: uid, listingId, startDate, endDate, activeRequestId: requestId,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        };
        if (reservation.exists)
            tx.update(reservationRef, reservationValues);
        else
            tx.create(reservationRef, reservationValues);
    });
    return { requestId };
}
async function transitionRequest(request, db) {
    const uid = caller(request);
    const input = object(request.data, ['requestId', 'action']);
    const { requestId, action } = input;
    if (typeof requestId !== 'string' || !requestIdPattern.test(requestId)
        || (action !== 'accept' && action !== 'decline' && action !== 'cancel')) {
        throw new https_1.HttpsError('invalid-argument', 'The request action is invalid.');
    }
    const ref = db.doc(`hostingRequests/${requestId}`);
    return db.runTransaction(async (tx) => {
        const [snapshot, actor] = await Promise.all([tx.get(ref), tx.get(db.doc(`users/${uid}`))]);
        if (actor.data()?.['accountStatus'] !== 'active') {
            throw new https_1.HttpsError('failed-precondition', 'Your account cannot manage hosting requests.');
        }
        await (0, policy_js_1.assertEligible)(tx, db, uid, 'FULL_ACCOUNT');
        const data = snapshot.data();
        if (!data || (data['hostUid'] !== uid && data['travellerUid'] !== uid)) {
            throw new https_1.HttpsError('not-found', 'This request could not be found.');
        }
        const hostUid = data['hostUid'];
        const travellerUid = data['travellerUid'];
        const listingId = data['listingId'];
        if (typeof hostUid !== 'string' || !idPattern.test(hostUid)
            || typeof travellerUid !== 'string' || !idPattern.test(travellerUid)
            || typeof listingId !== 'string' || !idPattern.test(listingId) || hostUid === travellerUid) {
            throw new https_1.HttpsError('failed-precondition', 'This request has invalid participant information.');
        }
        const startDate = data['startDate'];
        const endDate = data['endDate'];
        if (typeof startDate !== 'string' || typeof endDate !== 'string') {
            throw new https_1.HttpsError('failed-precondition', 'This request has invalid date information.');
        }
        const tuple = tupleId(travellerUid, listingId, startDate, endDate);
        const isLegacyRequest = requestId === tuple;
        const reservationRef = db.doc(`hostingRequestReservations/${tuple}`);
        if ((action === 'accept' || action === 'decline') && uid !== hostUid) {
            throw new https_1.HttpsError('permission-denied', 'Only the host can decide this request.');
        }
        if (action === 'cancel' && data['status'] === 'pending' && uid !== travellerUid) {
            throw new https_1.HttpsError('permission-denied', 'Only the traveller can cancel a pending request.');
        }
        if (action === 'cancel' && data['status'] === 'accepted'
            && data['completionStatus'] === 'completed') {
            throw new https_1.HttpsError('failed-precondition', 'A completed stay cannot be cancelled.');
        }
        const target = action === 'accept' ? 'accepted' : action === 'decline' ? 'declined' : 'cancelled';
        if (data['status'] === target && data['lastAction'] === action && data['lastActorUid'] === uid) {
            if (action === 'accept') {
                const scheduleRef = db.doc(`listingSchedules/${listingId}`);
                const entryRef = scheduleRef.collection('confirmed').doc(requestId);
                const [schedule, entry, confirmed, reservation] = await Promise.all([
                    tx.get(scheduleRef), tx.get(entryRef), tx.get(scheduleRef.collection('confirmed')), tx.get(reservationRef),
                ]);
                if (!schedule.exists || !entry.exists || !(0, date_policy_js_1.isCalendarDate)(startDate) || !(0, date_policy_js_1.isCalendarDate)(endDate)
                    || endDate <= startDate) {
                    throw new https_1.HttpsError('failed-precondition', 'The listing schedule requires attention.');
                }
                assertActiveReservation(reservation, travellerUid, listingId, startDate, endDate, requestId, isLegacyRequest);
                assertConfirmedSchedule(confirmed, startDate, endDate, requestId);
            }
            return { status: target };
        }
        if (data['status'] !== 'pending' && !(action === 'cancel' && data['status'] === 'accepted')) {
            throw new https_1.HttpsError('failed-precondition', 'This request can no longer be changed.');
        }
        if (action === 'accept' && !(0, date_policy_js_1.isCalendarDate)(startDate)) {
            throw new https_1.HttpsError('failed-precondition', 'The request has invalid arrival dates.');
        }
        if (action === 'accept' && !(0, date_policy_js_1.isArrivalDateEligible)(startDate, Date.now())) {
            throw new https_1.HttpsError('failed-precondition', 'The arrival date has passed. This request can no longer be accepted.');
        }
        const scheduleRef = db.doc(`listingSchedules/${listingId}`);
        const entryRef = scheduleRef.collection('confirmed').doc(requestId);
        if (action === 'accept') {
            const conversationRef = db.doc(`conversations/${requestId}`);
            const [listing, traveller, host, consent, lock, schedule, confirmed, reservation, conversation] = await Promise.all([
                tx.get(db.doc(`listings/${listingId}`)), tx.get(db.doc(`users/${travellerUid}`)),
                tx.get(db.doc(`users/${hostUid}`)), tx.get(db.doc(`hostPrivate/${hostUid}`)),
                tx.get(db.doc(`hostPrivate/${hostUid}/listingLifecycleState/current`)),
                tx.get(scheduleRef), tx.get(scheduleRef.collection('confirmed')), tx.get(reservationRef),
                tx.get(conversationRef),
            ]);
            const listingData = listing.data();
            const { guestCount } = data;
            if (!listingData || !(0, public_listings_js_1.isValidPublicListing)(listingData, listingId) || listingData.hostUid !== hostUid
                || traveller.data()?.['accountStatus'] !== 'active' || !eligibleHost(hostUid, host, consent, lock)) {
                throw new https_1.HttpsError('failed-precondition', 'This listing or its participants are no longer eligible.');
            }
            await Promise.all([
                (0, policy_js_1.assertEligible)(tx, db, hostUid, 'HOSTING'),
                (0, policy_js_1.assertEligible)(tx, db, travellerUid, 'HOSTING'),
            ]);
            if ((await (0, blocking_js_1.readBlockRelationship)(tx, db, hostUid, travellerUid)).blocked) {
                throw new https_1.HttpsError('failed-precondition', 'This interaction is unavailable.');
            }
            assertActiveReservation(reservation, travellerUid, listingId, startDate, endDate, requestId, isLegacyRequest);
            if (!(0, date_policy_js_1.isCalendarDate)(startDate) || !(0, date_policy_js_1.isCalendarDate)(endDate) || endDate <= startDate
                || typeof guestCount !== 'number' || !Number.isInteger(guestCount) || guestCount < 1
                || typeof listingData['guestCapacity'] !== 'number' || !Number.isInteger(listingData['guestCapacity'])
                || guestCount > listingData['guestCapacity'] || listingData['guestCapacity'] > 10) {
                throw new https_1.HttpsError('failed-precondition', 'The request dates or guest count are no longer valid.');
            }
            assertConfirmedSchedule(confirmed, startDate, endDate);
            // The shared document makes concurrent decisions retry, including when the query was empty.
            bumpSchedule(tx, scheduleRef, schedule);
            tx.create(entryRef, { startDate, endDate });
            if (conversation.exists) {
                const existing = conversation.data();
                if (existing?.['requestId'] !== requestId
                    || existing['listingId'] !== listingId
                    || existing['hostUid'] !== hostUid
                    || existing['travellerUid'] !== travellerUid
                    || !Array.isArray(existing['participantUids'])
                    || existing['participantUids'][0] !== hostUid
                    || existing['participantUids'][1] !== travellerUid) {
                    throw new https_1.HttpsError('failed-precondition', 'The conversation requires attention.');
                }
            }
            else {
                tx.create(conversationRef, {
                    conversationId: requestId,
                    requestId,
                    listingId,
                    hostUid,
                    travellerUid,
                    participantUids: [hostUid, travellerUid],
                    unreadByUid: { [hostUid]: 0, [travellerUid]: 0 },
                    lastMessageAt: null,
                    lastMessageSenderUid: null,
                    createdAt: firestore_1.FieldValue.serverTimestamp(),
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
            }
        }
        else if (action === 'cancel' && data['status'] === 'accepted') {
            const [schedule, entry, reservation] = await Promise.all([
                tx.get(scheduleRef), tx.get(entryRef), tx.get(reservationRef),
            ]);
            const entryData = entry.data();
            if (!schedule.exists || !entry.exists
                || !(0, date_policy_js_1.isCalendarDate)(entryData?.['startDate']) || !(0, date_policy_js_1.isCalendarDate)(entryData?.['endDate'])
                || entryData['startDate'] !== startDate || entryData['endDate'] !== endDate) {
                throw new https_1.HttpsError('failed-precondition', 'The listing schedule requires attention.');
            }
            assertActiveReservation(reservation, travellerUid, listingId, startDate, endDate, requestId, isLegacyRequest);
            bumpSchedule(tx, scheduleRef, schedule);
            tx.delete(entryRef);
            if (!isLegacyRequest) {
                tx.update(reservationRef, { activeRequestId: null, updatedAt: firestore_1.FieldValue.serverTimestamp() });
            }
        }
        else {
            const reservation = await tx.get(reservationRef);
            assertActiveReservation(reservation, travellerUid, listingId, startDate, endDate, requestId, isLegacyRequest);
            if (!isLegacyRequest) {
                tx.update(reservationRef, { activeRequestId: null, updatedAt: firestore_1.FieldValue.serverTimestamp() });
            }
        }
        tx.update(ref, {
            status: target, lastAction: action, lastActorUid: uid, updatedAt: firestore_1.FieldValue.serverTimestamp(),
            ...(action === 'cancel' && data['status'] === 'accepted' ? {
                completionStatus: 'not_started',
                completionReason: null,
                completionInitiatedAt: firestore_1.FieldValue.delete(),
                completionResponseDeadline: firestore_1.FieldValue.delete(),
                hostConfirmedAt: firestore_1.FieldValue.delete(),
                travellerConfirmedAt: firestore_1.FieldValue.delete(),
                completionDisputedAt: firestore_1.FieldValue.delete(),
                completionDisputedByUid: firestore_1.FieldValue.delete(),
                completedAt: firestore_1.FieldValue.delete(),
            } : {}),
        });
        tx.create(ref.collection('events').doc(), {
            action, actorUid: uid, fromStatus: data['status'], toStatus: target, at: firestore_1.FieldValue.serverTimestamp(),
        });
        return { status: target };
    });
}
async function activeCaller(request, db) {
    const uid = caller(request);
    await (0, policy_js_1.assertEligibleOutsideTransaction)(db, uid, 'FULL_ACCOUNT');
    return uid;
}
function project(doc, viewerUid) {
    const data = doc.data();
    if (!data)
        throw new https_1.HttpsError('not-found', 'This request could not be found.');
    const { hostUid, travellerUid } = participantsForProjection(data);
    return {
        requestId: doc.id, listingId: data['listingId'], startDate: data['startDate'], endDate: data['endDate'],
        guestCount: data['guestCount'], introductoryMessage: data['introductoryMessage'], status: data['status'],
        completion: (0, stay_completion_js_1.projectCompletion)(data, viewerUid, hostUid, travellerUid),
        createdAt: data['createdAt'] instanceof firestore_1.Timestamp ? data['createdAt'].toDate().toISOString() : null,
        updatedAt: data['updatedAt'] instanceof firestore_1.Timestamp ? data['updatedAt'].toDate().toISOString() : null,
    };
}
function participantsForProjection(data) {
    if (typeof data['hostUid'] !== 'string' || typeof data['travellerUid'] !== 'string'
        || data['hostUid'] === data['travellerUid']) {
        throw new https_1.HttpsError('failed-precondition', 'This request has invalid participant information.');
    }
    return { hostUid: data['hostUid'], travellerUid: data['travellerUid'] };
}
function publicReviewStats(data, uid) {
    if (!data)
        return null;
    const reviewCount = data['reviewCount'];
    const ratingTotal = data['ratingTotal'];
    if (data['uid'] !== uid || !Number.isInteger(reviewCount) || reviewCount < 1
        || !Number.isInteger(ratingTotal) || ratingTotal < reviewCount || ratingTotal > reviewCount * 5) {
        throw new https_1.HttpsError('failed-precondition', 'The participant review summary requires attention.');
    }
    return { reviewCount, averageRating: Math.round((ratingTotal / reviewCount) * 10) / 10 };
}
function publicReviewProjection(doc, expectedSubjectUid) {
    const data = doc.data();
    if (data['reviewId'] !== doc.id || data['subjectUid'] !== expectedSubjectUid
        || data['status'] !== 'published' || !Number.isInteger(data['rating'])
        || data['rating'] < 1 || data['rating'] > 5
        || data['text'] !== null
        || !(data['publishedAt'] instanceof firestore_1.Timestamp)) {
        throw new https_1.HttpsError('failed-precondition', 'A participant review projection requires attention.');
    }
    return {
        reviewId: doc.id,
        rating: data['rating'],
        text: null,
        publishedAt: data['publishedAt'].toDate().toISOString(),
    };
}
async function listRequests(request, participant, db) {
    const uid = await activeCaller(request, db);
    const input = object(request.data, ['cursor']);
    const cursor = input['cursor'];
    if (cursor !== null && cursor !== undefined && (typeof cursor !== 'string' || !requestIdPattern.test(cursor))) {
        throw new https_1.HttpsError('invalid-argument', 'The request cursor is invalid.');
    }
    let query = db.collection('hostingRequests')
        .where(participant, '==', uid)
        .orderBy('startDate')
        .orderBy(firestore_1.FieldPath.documentId())
        .limit(pageSize + 1);
    if (typeof cursor === 'string') {
        const cursorDocument = await db.doc(`hostingRequests/${cursor}`).get();
        if (!cursorDocument.exists || cursorDocument.data()?.[participant] !== uid) {
            throw new https_1.HttpsError('invalid-argument', 'The request cursor is invalid.');
        }
        query = query.startAfter(cursorDocument);
    }
    const snapshot = await query.get();
    const docs = snapshot.docs.slice(0, pageSize);
    const refreshed = await Promise.all(docs.map((doc) => (0, stay_completion_js_1.expireCompletionWindow)(db, doc.ref)));
    return {
        items: refreshed.map((doc) => project(doc, uid)),
        nextCursor: snapshot.size > pageSize ? docs[docs.length - 1].id : null,
    };
}
async function getRequest(request, db) {
    const uid = await activeCaller(request, db);
    const input = object(request.data, ['requestId']);
    const requestId = input['requestId'];
    if (typeof requestId !== 'string' || !requestIdPattern.test(requestId)) {
        throw new https_1.HttpsError('invalid-argument', 'The request ID is invalid.');
    }
    const requestRef = db.doc(`hostingRequests/${requestId}`);
    let snapshot = await requestRef.get();
    const data = snapshot.data();
    if (!data || (data['hostUid'] !== uid && data['travellerUid'] !== uid)) {
        throw new https_1.HttpsError('not-found', 'This request could not be found.');
    }
    snapshot = await (0, stay_completion_js_1.expireCompletionWindow)(db, requestRef);
    const currentData = snapshot.data();
    if (!currentData)
        throw new https_1.HttpsError('not-found', 'This request could not be found.');
    const otherParticipantUid = currentData[currentData['hostUid'] === uid ? 'travellerUid' : 'hostUid'];
    const [listing, traveller, otherParticipant, review, reviewStats, publishedReviews, reviewsAboutViewer, ownBlock] = await Promise.all([
        db.doc(`listings/${currentData['listingId']}`).get(),
        db.doc(`users/${currentData['travellerUid']}`).get(),
        db.doc(`users/${otherParticipantUid}`).get(),
        db.doc(`stayReviews/${(0, node_crypto_1.createHash)('sha256').update(JSON.stringify([requestId, uid])).digest('hex')}`).get(),
        db.doc(`profileReviewStats/${otherParticipantUid}`).get(),
        db.collection('publishedStayReviews')
            .where('status', '==', 'published')
            .where('subjectUid', '==', otherParticipantUid)
            .where('text', '==', null)
            .orderBy('publishedAt', 'desc')
            .limit(5)
            .get(),
        db.collection('publishedStayReviews')
            .where('status', '==', 'published')
            .where('subjectUid', '==', uid)
            .where('text', '==', null)
            .orderBy('publishedAt', 'desc')
            .limit(5)
            .get(),
        db.doc(`userBlocks/${uid}/blocked/${otherParticipantUid}`).get(),
    ]);
    const listingData = listing.data();
    const title = listingData?.['title'];
    const name = traveller.data()?.['displayName'];
    const otherName = otherParticipant.data()?.['displayName'];
    const city = listingData?.['city'];
    const country = listingData?.['country'];
    const otherParticipantReviews = await Promise.all(publishedReviews.docs.map(async (doc) => {
        const projection = publicReviewProjection(doc, otherParticipantUid);
        const review = (await db.doc(`stayReviews/${doc.id}`).get()).data();
        return {
            ...projection,
            viewerCanReport: false,
        };
    }));
    const reviewsAboutCurrentUser = await Promise.all(reviewsAboutViewer.docs.map(async (doc) => {
        const projection = publicReviewProjection(doc, uid);
        const review = (await db.doc(`stayReviews/${doc.id}`).get()).data();
        return {
            ...projection,
            viewerCanReport: review?.['reviewId'] === doc.id
                && review['status'] === 'published'
                && review['subjectUid'] === uid
                && review['authorUid'] !== uid,
        };
    }));
    return {
        ...project(snapshot, uid),
        viewerIsHost: currentData['hostUid'] === uid,
        viewerHasBlockedOther: ownBlock.exists,
        viewerReviewSubmitted: review.exists,
        otherParticipantReviewStats: publicReviewStats(reviewStats.data(), otherParticipantUid),
        otherParticipantReviews,
        reviewsAboutViewer: reviewsAboutCurrentUser,
        listingTitle: typeof title === 'string' && (0, public_listings_js_1.isSafePublicText)(title) ? title : null,
        listingLocation: typeof city === 'string' && (0, public_listings_js_1.isSafePublicText)(city)
            && typeof country === 'string' && (0, public_listings_js_1.isSafePublicText)(country) ? `${city}, ${country}` : null,
        otherParticipantName: typeof otherName === 'string' && otherName.trim().length > 0
            && otherName.length <= 100 && (0, public_listings_js_1.isSafePublicText)(otherName) ? otherName : null,
        traveller: typeof name === 'string' && name.trim().length > 0 && name.length <= 100 && (0, public_listings_js_1.isSafePublicText)(name)
            ? { displayName: name } : null,
    };
}
