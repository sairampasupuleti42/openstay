"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getMyDashboardSummary = void 0;
exports.loadMyDashboardSummary = loadMyDashboardSummary;
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const app_check_js_1 = require("../app-check.js");
const sessions_js_1 = require("../auth/sessions.js");
const firestore_db_js_1 = require("../firestore-db.js");
const policy_js_1 = require("../trust-safety/policy.js");
const options = { region: 'us-central1', enforceAppCheck: app_check_js_1.enforceAppCheck };
const listingStatuses = ['draft', 'published', 'paused', 'archived'];
const emptyRequestSummary = {
    total: 0,
    pendingCount: 0,
    activeNowCount: 0,
    upcomingCount: 0,
    pastCount: 0,
    cancelledCount: 0,
    declinedCount: 0,
    actionNeededCompletionCount: 0,
    completedCount: 0,
};
const emptyListingSummary = { total: 0, draft: 0, published: 0, paused: 0, archived: 0 };
exports.getMyDashboardSummary = (0, https_1.onCall)(options, (request) => loadMyDashboardSummary(request, (0, firestore_db_js_1.getTargetFirestore)()));
async function loadMyDashboardSummary(request, db) {
    const uid = await caller(request, db);
    if (!request.data || typeof request.data !== 'object' || Array.isArray(request.data)
        || Object.keys(request.data).length > 0) {
        throw new https_1.HttpsError('invalid-argument', 'The dashboard summary request is invalid.');
    }
    const [travellerResult, hostResult, unreadResult] = await Promise.allSettled([
        summarizeRequestsFor(uid, 'travellerUid', db),
        summarizeHostData(uid, db),
        summarizeUnreadMessages(uid, db),
    ]);
    const warnings = [];
    let travellerRequests = null;
    if (travellerResult.status === 'fulfilled') {
        travellerRequests = travellerResult.value;
    }
    else {
        warnings.push('Could not load your travel requests.');
    }
    let listings = null;
    let incomingRequests = null;
    if (hostResult.status === 'fulfilled') {
        listings = hostResult.value.listings;
        incomingRequests = hostResult.value.incomingRequests;
        warnings.push(...hostResult.value.warnings);
    }
    else {
        warnings.push('Could not load your host listings summary.');
        warnings.push('Could not load incoming hosting requests.');
    }
    let unreadMessages = null;
    if (unreadResult.status === 'fulfilled') {
        unreadMessages = unreadResult.value;
    }
    else {
        warnings.push('Could not load unread messages count.');
    }
    return { travellerRequests, incomingRequests, listings, unreadMessages, warnings };
}
async function caller(request, db) {
    return (await (0, sessions_js_1.assertValidSession)(request, db)).uid;
}
async function summarizeHostData(uid, db) {
    const hostProfile = await db.doc(`hostProfiles/${uid}`).get();
    if (!hostProfile.exists) {
        return {
            listings: emptyListingSummary,
            incomingRequests: emptyRequestSummary,
            warnings: [],
        };
    }
    const [listingsResult, incomingResult] = await Promise.allSettled([
        summarizeListings(uid, db),
        summarizeRequestsFor(uid, 'hostUid', db),
    ]);
    const warnings = [];
    if (listingsResult.status === 'rejected') {
        warnings.push('Could not load your host listings summary.');
    }
    if (incomingResult.status === 'rejected') {
        warnings.push('Could not load incoming hosting requests.');
    }
    return {
        listings: listingsResult.status === 'fulfilled' ? listingsResult.value : null,
        incomingRequests: incomingResult.status === 'fulfilled' ? incomingResult.value : null,
        warnings,
    };
}
async function summarizeRequestsFor(uid, participantField, db) {
    await (0, policy_js_1.assertEligibleOutsideTransaction)(db, uid, 'FULL_ACCOUNT');
    const today = todayDate();
    const participantRequests = db.collection('hostingRequests')
        .where(participantField, '==', uid);
    const accepted = participantRequests.where('status', '==', 'accepted');
    const ended = accepted.where('endDate', '<', today);
    const awaitingConfirmation = accepted
        .where('completionStatus', '==', 'pending')
        .where('completionReason', '==', 'awaiting_confirmation');
    const viewerConfirmationField = participantField === 'hostUid' ? 'hostConfirmedAt' : 'travellerConfirmedAt';
    const minimumTimestamp = new firestore_1.Timestamp(-62_135_596_800, 0);
    const maximumTimestamp = new firestore_1.Timestamp(253_402_300_799, 999_999_999);
    const [pendingCount, acceptedCount, cancelledCount, declinedCount, activeNowCount, upcomingCount, pastCount, completedCount, endedCount, endedPendingCompletionCount, endedCompletedCount, awaitingConfirmationCount, awaitingConfirmationByViewerCount,] = await Promise.all([
        count(participantRequests.where('status', '==', 'pending')),
        count(accepted),
        count(participantRequests.where('status', '==', 'cancelled')),
        count(participantRequests.where('status', '==', 'declined')),
        count(accepted.where('startDate', '<=', today).where('endDate', '>', today)),
        count(accepted.where('startDate', '>', today)),
        count(accepted.where('endDate', '<=', today)),
        count(accepted.where('completionStatus', '==', 'completed')),
        count(ended),
        count(ended.where('completionStatus', '==', 'pending')),
        count(ended.where('completionStatus', '==', 'completed')),
        count(awaitingConfirmation),
        count(awaitingConfirmation
            .where(viewerConfirmationField, '>=', minimumTimestamp)
            .where(viewerConfirmationField, '<=', maximumTimestamp)),
    ]);
    const actionNeededCompletionCount = endedCount
        - endedPendingCompletionCount
        - endedCompletedCount
        + awaitingConfirmationCount
        - awaitingConfirmationByViewerCount;
    const values = [
        pendingCount, acceptedCount, cancelledCount, declinedCount, activeNowCount,
        upcomingCount, pastCount, completedCount, endedCount, endedPendingCompletionCount,
        endedCompletedCount, awaitingConfirmationCount, awaitingConfirmationByViewerCount,
        actionNeededCompletionCount,
    ];
    if (values.some((value) => !Number.isSafeInteger(value) || value < 0)) {
        throw new https_1.HttpsError('internal', 'The dashboard request summary is inconsistent.');
    }
    return {
        total: pendingCount + acceptedCount + cancelledCount + declinedCount,
        pendingCount,
        activeNowCount,
        upcomingCount,
        pastCount,
        cancelledCount,
        declinedCount,
        actionNeededCompletionCount,
        completedCount,
    };
}
async function summarizeListings(uid, db) {
    const ownedListings = db.collection('listings').where('hostUid', '==', uid);
    const [draft, published, paused, archived] = await Promise.all(listingStatuses.map((status) => count(ownedListings.where('status', '==', status))));
    return { total: draft + published + paused + archived, draft, published, paused, archived };
}
async function summarizeUnreadMessages(uid, db) {
    await (0, policy_js_1.assertEligibleOutsideTransaction)(db, uid, 'MESSAGING');
    const actor = await db.doc(`users/${uid}`).get();
    if (actor.data()?.['accountStatus'] !== 'active') {
        throw new https_1.HttpsError('failed-precondition', 'Your account cannot access conversations.');
    }
    const unreadField = new firestore_1.FieldPath('unreadByUid', uid);
    const conversations = db.collection('conversations')
        .where('participantUids', 'array-contains', uid);
    const [result, countResult] = await Promise.all([
        conversations.aggregate({ unreadCount: firestore_1.AggregateField.sum(unreadField) }).get(),
        conversations.count().get(),
    ]);
    const conversationCount = countResult.data().count;
    if (typeof conversationCount !== 'number'
        || !Number.isSafeInteger(conversationCount) || conversationCount < 0) {
        throw new https_1.HttpsError('failed-precondition', 'The conversation summary requires attention.');
    }
    if (conversationCount === 0)
        return 0;
    const unreadCount = result.data()['unreadCount'];
    if (typeof unreadCount !== 'number' || !Number.isSafeInteger(unreadCount) || unreadCount < 0) {
        throw new https_1.HttpsError('failed-precondition', 'The unread message summary requires attention.');
    }
    return unreadCount;
}
async function count(query) {
    const result = await query.count().get();
    const value = result.data().count;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new https_1.HttpsError('internal', 'A dashboard summary count is invalid.');
    }
    return value;
}
function todayDate() {
    return new Date().toISOString().slice(0, 10);
}
