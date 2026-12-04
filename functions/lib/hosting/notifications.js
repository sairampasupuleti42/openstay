"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.purgeExpiredNotifications = exports.markAllNotificationsRead = exports.markNotificationRead = exports.notifyNewConversationMessage = exports.notifyHostingRequestTransition = exports.notifyHostingRequestCreated = void 0;
exports.processRequestCreatedNotification = processRequestCreatedNotification;
exports.processRequestTransitionNotification = processRequestTransitionNotification;
exports.processMessageNotification = processMessageNotification;
exports.readOneNotification = readOneNotification;
exports.readAllNotifications = readAllNotifications;
exports.deleteExpiredNotifications = deleteExpiredNotifications;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const firestore_2 = require("firebase-functions/v2/firestore");
const https_1 = require("firebase-functions/v2/https");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const logger_1 = require("firebase-functions/logger");
const app_check_js_1 = require("../app-check.js");
const firestore_db_js_1 = require("../firestore-db.js");
const policy_js_1 = require("../trust-safety/policy.js");
const region = 'us-central1';
const options = { region, enforceAppCheck: app_check_js_1.enforceAppCheck };
const idPattern = /^[a-f0-9]{64}$/;
const pageSize = 200;
const notificationLifetimeMs = 24 * 60 * 60 * 1000;
const content = {
    host_request_received: {
        type: 'host_request_received',
        title: 'New hosting request',
        message: 'A traveller sent you a hosting request.',
    },
    host_request_cancelled: {
        type: 'host_request_cancelled',
        title: 'Request cancelled',
        message: 'A traveller cancelled a hosting request.',
    },
    host_stay_cancelled: {
        type: 'host_stay_cancelled',
        title: 'Stay cancelled',
        message: 'The other participant cancelled this stay.',
    },
    traveller_request_accepted: {
        type: 'traveller_request_accepted',
        title: 'Stay confirmed',
        message: 'The host accepted your hosting request.',
    },
    traveller_request_declined: {
        type: 'traveller_request_declined',
        title: 'Request declined',
        message: 'The host declined your hosting request.',
    },
    traveller_stay_cancelled: {
        type: 'traveller_stay_cancelled',
        title: 'Stay cancelled',
        message: 'The other participant cancelled this stay.',
    },
    new_message: {
        type: 'new_message',
        title: 'New message',
        message: 'You received a new message about your stay.',
    },
    stay_completion_requested: {
        type: 'stay_completion_requested',
        title: 'Confirm your stay',
        message: 'The other participant confirmed the stay. Please confirm or dispute it.',
    },
    stay_completion_disputed: {
        type: 'stay_completion_disputed',
        title: 'Stay completion disputed',
        message: 'The stay remains incomplete because a participant disputed completion.',
    },
    stay_completion_window_expired: {
        type: 'stay_completion_window_expired',
        title: 'Confirmation window expired',
        message: 'The stay remains incomplete because the confirmation window expired.',
    },
    stay_completed: {
        type: 'stay_completed',
        title: 'Stay completed',
        message: 'Both participants confirmed that the stay happened and concluded.',
    },
    stay_review_received: {
        type: 'stay_review_received',
        title: 'New stay review',
        message: 'A participant submitted a review about a completed stay.',
    },
};
exports.notifyHostingRequestCreated = (0, firestore_2.onDocumentCreated)({ document: 'hostingRequests/{requestId}', database: firestore_db_js_1.TARGET_FIRESTORE_DATABASE_ID, region, retry: true }, async (event) => {
    const snapshot = event.data;
    if (!snapshot)
        return;
    await processRequestCreatedNotification({
        requestId: event.params.requestId,
        data: snapshot.data(),
    }, (0, firestore_db_js_1.getTargetFirestore)());
});
exports.notifyHostingRequestTransition = (0, firestore_2.onDocumentCreated)({ document: 'hostingRequests/{requestId}/events/{eventId}', database: firestore_db_js_1.TARGET_FIRESTORE_DATABASE_ID, region, retry: true }, async (event) => {
    const snapshot = event.data;
    if (!snapshot)
        return;
    const db = (0, firestore_db_js_1.getTargetFirestore)();
    const request = await db.doc(`hostingRequests/${event.params.requestId}`).get();
    await processRequestTransitionNotification({
        requestId: event.params.requestId,
        eventId: event.params.eventId,
        event: snapshot.data(),
        request: request.data(),
    }, db);
});
exports.notifyNewConversationMessage = (0, firestore_2.onDocumentCreated)({ document: 'conversations/{conversationId}/messages/{messageId}', database: firestore_db_js_1.TARGET_FIRESTORE_DATABASE_ID, region, retry: true }, async (event) => {
    const snapshot = event.data;
    if (!snapshot)
        return;
    await processMessageNotification({
        conversationId: event.params.conversationId,
        messageId: event.params.messageId,
        message: snapshot.data(),
    }, (0, firestore_db_js_1.getTargetFirestore)());
});
exports.markNotificationRead = (0, https_1.onCall)(options, (request) => readOneNotification(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.markAllNotificationsRead = (0, https_1.onCall)(options, (request) => readAllNotifications(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.purgeExpiredNotifications = (0, scheduler_1.onSchedule)({ region, schedule: 'every 5 minutes', timeoutSeconds: 540 }, async () => { await deleteExpiredNotifications((0, firestore_db_js_1.getTargetFirestore)()); });
function caller(request) {
    const uid = request.auth?.uid;
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to manage notifications.');
    if (request.auth?.token.email_verified !== true) {
        throw new https_1.HttpsError('failed-precondition', 'Verify your email before managing notifications.');
    }
    return uid;
}
function object(data, fields) {
    if (!data || typeof data !== 'object' || Array.isArray(data)
        || Object.keys(data).some((key) => !fields.includes(key))) {
        throw new https_1.HttpsError('invalid-argument', 'The notification request is invalid.');
    }
    return data;
}
function validUid(value) {
    return typeof value === 'string' && value.length > 0 && value.length <= 128 && !value.includes('/');
}
function notificationId(sourcePath) {
    return (0, node_crypto_1.createHash)('sha256').update(sourcePath).digest('hex');
}
async function createNotification(db, sourcePath, recipientUid, requestId, notificationContent, conversationId) {
    const id = notificationId(sourcePath);
    const notificationRef = db.doc(`notifications/${id}`);
    const markerRef = db.doc(`notificationEvents/${id}`);
    const countRef = db.doc(`notificationCounts/${recipientUid}`);
    await db.runTransaction(async (tx) => {
        const [existing, marker, count] = await Promise.all([
            tx.get(notificationRef), tx.get(markerRef), tx.get(countRef),
        ]);
        if (marker.exists)
            return;
        if (existing.exists) {
            if (existing.data()?.['recipientUid'] !== recipientUid) {
                throw new Error('The notification recipient requires attention.');
            }
            tx.create(markerRef, { recipientUid });
            return;
        }
        const currentCount = count.data()?.['unreadCount'] ?? 0;
        if (!Number.isInteger(currentCount) || currentCount < 0) {
            throw new Error('The notification unread count requires attention.');
        }
        tx.create(notificationRef, {
            notificationId: id,
            recipientUid,
            type: notificationContent.type,
            requestId,
            ...(conversationId ? { conversationId } : {}),
            title: notificationContent.title,
            message: notificationContent.message,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            read: false,
        });
        tx.create(markerRef, { recipientUid });
        tx.set(countRef, {
            recipientUid,
            unreadCount: currentCount + 1,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
    });
}
async function processRequestCreatedNotification(event, db) {
    const request = event.data;
    if (!idPattern.test(event.requestId) || !request
        || request['requestId'] !== event.requestId
        || request['status'] !== 'pending'
        || !validUid(request['hostUid'])
        || !validUid(request['travellerUid'])
        || request['hostUid'] === request['travellerUid'])
        return;
    await createNotification(db, `hostingRequests/${event.requestId}`, request['hostUid'], event.requestId, content['host_request_received']);
}
async function processRequestTransitionNotification(event, db) {
    const transition = event.event;
    const request = event.request;
    if (!idPattern.test(event.requestId) || !event.eventId || !transition || !request
        || !validUid(request['hostUid']) || !validUid(request['travellerUid'])
        || request['hostUid'] === request['travellerUid']
        || !validUid(transition['actorUid']))
        return;
    let recipientUid;
    let notificationContent;
    if (transition['action'] === 'accept' && transition['fromStatus'] === 'pending'
        && transition['toStatus'] === 'accepted' && transition['actorUid'] === request['hostUid']) {
        recipientUid = request['travellerUid'];
        notificationContent = content['traveller_request_accepted'];
    }
    else if (transition['action'] === 'decline' && transition['fromStatus'] === 'pending'
        && transition['toStatus'] === 'declined' && transition['actorUid'] === request['hostUid']) {
        recipientUid = request['travellerUid'];
        notificationContent = content['traveller_request_declined'];
    }
    else if (transition['action'] === 'cancel' && transition['toStatus'] === 'cancelled'
        && transition['fromStatus'] === 'pending'
        && transition['actorUid'] === request['travellerUid']) {
        recipientUid = request['hostUid'];
        notificationContent = content['host_request_cancelled'];
    }
    else if (transition['action'] === 'cancel' && transition['toStatus'] === 'cancelled'
        && transition['fromStatus'] === 'accepted'
        && (transition['actorUid'] === request['hostUid'] || transition['actorUid'] === request['travellerUid'])) {
        const hostCancelled = transition['actorUid'] === request['hostUid'];
        recipientUid = hostCancelled ? request['travellerUid'] : request['hostUid'];
        notificationContent = hostCancelled
            ? content['traveller_stay_cancelled']
            : content['host_stay_cancelled'];
    }
    else if (transition['action'] === 'completion_initiated'
        && transition['fromCompletionStatus'] === 'not_started'
        && transition['toCompletionStatus'] === 'pending'
        && (transition['actorUid'] === request['hostUid']
            || transition['actorUid'] === request['travellerUid'])) {
        recipientUid = transition['actorUid'] === request['hostUid']
            ? request['travellerUid']
            : request['hostUid'];
        notificationContent = content['stay_completion_requested'];
    }
    else if (transition['action'] === 'completion_confirmed'
        && transition['toCompletionStatus'] === 'completed'
        && (transition['actorUid'] === request['hostUid']
            || transition['actorUid'] === request['travellerUid'])) {
        recipientUid = transition['actorUid'] === request['hostUid']
            ? request['travellerUid']
            : request['hostUid'];
        notificationContent = content['stay_completed'];
    }
    else if (transition['action'] === 'completion_disputed'
        && transition['toCompletionStatus'] === 'pending'
        && (transition['actorUid'] === request['hostUid']
            || transition['actorUid'] === request['travellerUid'])) {
        recipientUid = transition['actorUid'] === request['hostUid']
            ? request['travellerUid']
            : request['hostUid'];
        notificationContent = content['stay_completion_disputed'];
    }
    else if (transition['action'] === 'completion_window_expired'
        && transition['completionReason'] === 'response_window_expired'
        && (transition['actorUid'] === request['hostUid']
            || transition['actorUid'] === request['travellerUid'])) {
        recipientUid = transition['actorUid'];
        notificationContent = content['stay_completion_window_expired'];
    }
    else if (transition['action'] === 'review_submitted'
        && transition['fromStatus'] === 'completed'
        && transition['toStatus'] === 'completed'
        && (transition['actorUid'] === request['hostUid']
            || transition['actorUid'] === request['travellerUid'])
        && (transition['subjectUid'] === request['hostUid']
            || transition['subjectUid'] === request['travellerUid'])
        && transition['actorUid'] !== transition['subjectUid']) {
        recipientUid = transition['subjectUid'];
        notificationContent = content['stay_review_received'];
    }
    else {
        return;
    }
    await createNotification(db, `hostingRequests/${event.requestId}/events/${event.eventId}`, recipientUid, event.requestId, notificationContent);
}
async function processMessageNotification(event, db) {
    const message = event.message;
    if (!idPattern.test(event.conversationId) || !event.messageId || !message
        || message['conversationId'] !== event.conversationId
        || !validUid(message['senderUid']))
        return;
    const conversation = (await db.doc(`conversations/${event.conversationId}`).get()).data();
    if (!conversation || conversation['conversationId'] !== event.conversationId
        || !validUid(conversation['hostUid']) || !validUid(conversation['travellerUid'])
        || conversation['hostUid'] === conversation['travellerUid']
        || (message['senderUid'] !== conversation['hostUid']
            && message['senderUid'] !== conversation['travellerUid']))
        return;
    const recipientUid = message['senderUid'] === conversation['hostUid']
        ? conversation['travellerUid']
        : conversation['hostUid'];
    await createNotification(db, `conversations/${event.conversationId}/messages/${event.messageId}`, recipientUid, conversation['requestId'], content['new_message'], event.conversationId);
}
async function activeCaller(request, db) {
    const uid = caller(request);
    await (0, policy_js_1.assertEligibleOutsideTransaction)(db, uid, 'FULL_ACCOUNT');
    return uid;
}
async function readOneNotification(request, db) {
    const uid = await activeCaller(request, db);
    const input = object(request.data, ['notificationId']);
    const id = input['notificationId'];
    if (typeof id !== 'string' || !idPattern.test(id)) {
        throw new https_1.HttpsError('invalid-argument', 'The notification ID is invalid.');
    }
    const notificationRef = db.doc(`notifications/${id}`);
    const markerRef = db.doc(`notificationEvents/${id}`);
    const countRef = db.doc(`notificationCounts/${uid}`);
    await db.runTransaction(async (tx) => {
        const [notification, marker, count] = await Promise.all([
            tx.get(notificationRef), tx.get(markerRef), tx.get(countRef),
        ]);
        const data = notification.data();
        if (!notification.exists && marker.data()?.['recipientUid'] === uid)
            return;
        if (!notification.exists || data?.['recipientUid'] !== uid) {
            throw new https_1.HttpsError('not-found', 'This notification could not be found.');
        }
        if (data['read'] !== true && data['read'] !== false) {
            throw new https_1.HttpsError('internal', 'The notification state requires attention.');
        }
        if (!marker.exists)
            tx.create(markerRef, { recipientUid: uid });
        tx.delete(notificationRef);
        if (data['read'] === false) {
            const unreadCount = count.data()?.['unreadCount'];
            if (!Number.isInteger(unreadCount) || unreadCount < 1) {
                throw new https_1.HttpsError('internal', 'The notification unread count requires attention.');
            }
            tx.update(countRef, { unreadCount: unreadCount - 1, updatedAt: firestore_1.FieldValue.serverTimestamp() });
        }
    });
    return { read: true };
}
async function readAllNotifications(request, db) {
    const uid = await activeCaller(request, db);
    object(request.data, []);
    const countRef = db.doc(`notificationCounts/${uid}`);
    let markedRead = 0;
    while (true) {
        const snapshot = await db.collection('notifications')
            .where('recipientUid', '==', uid)
            .orderBy(firestore_1.FieldPath.documentId())
            .limit(pageSize)
            .get();
        if (snapshot.empty)
            break;
        markedRead += await db.runTransaction(async (tx) => {
            const [count, ...notifications] = await Promise.all([
                tx.get(countRef),
                ...snapshot.docs.map((doc) => tx.get(doc.ref)),
            ]);
            const owned = notifications.filter((notification) => notification.exists
                && notification.data()?.['recipientUid'] === uid);
            if (owned.length === 0)
                return 0;
            if (owned.some((notification) => typeof notification.data()?.['read'] !== 'boolean')) {
                throw new https_1.HttpsError('internal', 'The notification state requires attention.');
            }
            const unread = owned.filter((notification) => notification.data()?.['read'] === false);
            const currentCount = count.data()?.['unreadCount'];
            if (unread.length > 0
                && (!Number.isInteger(currentCount) || currentCount < unread.length)) {
                throw new https_1.HttpsError('internal', 'The notification unread count requires attention.');
            }
            for (const notification of owned) {
                tx.set(db.doc(`notificationEvents/${notification.id}`), { recipientUid: uid });
                tx.delete(notification.ref);
            }
            if (unread.length > 0) {
                tx.update(countRef, {
                    unreadCount: currentCount - unread.length,
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
            }
            return unread.length;
        });
    }
    return { markedRead };
}
async function deleteExpiredNotifications(db, now = firestore_1.Timestamp.now()) {
    const cutoff = firestore_1.Timestamp.fromMillis(now.toMillis() - notificationLifetimeMs);
    let failures = 0;
    for (const query of [
        db.collection('notifications').where('createdAt', '<=', cutoff).orderBy('createdAt'),
        db.collection('notifications').where('read', '==', true).orderBy(firestore_1.FieldPath.documentId()),
    ]) {
        let cursor;
        for (let page = 0; page < 10; page++) {
            const snapshot = await (cursor ? query.startAfter(cursor) : query).limit(100).get();
            for (const doc of snapshot.docs) {
                try {
                    await db.runTransaction(async (tx) => {
                        const notification = await tx.get(doc.ref);
                        const data = notification.data();
                        if (!data)
                            return;
                        if (data['read'] !== true
                            && (!(data['createdAt'] instanceof firestore_1.Timestamp)
                                || data['createdAt'].toMillis() > cutoff.toMillis()))
                            return;
                        const uid = data['recipientUid'];
                        if (!validUid(uid) || typeof data['read'] !== 'boolean') {
                            throw new Error('The notification state requires attention.');
                        }
                        const countRef = db.doc(`notificationCounts/${uid}`);
                        const count = data['read'] === false ? await tx.get(countRef) : null;
                        const unreadCount = count?.data()?.['unreadCount'];
                        if (data['read'] === false
                            && (!Number.isInteger(unreadCount) || unreadCount < 1)) {
                            throw new Error('The notification unread count requires attention.');
                        }
                        tx.set(db.doc(`notificationEvents/${doc.id}`), { recipientUid: uid });
                        tx.delete(doc.ref);
                        if (data['read'] === false) {
                            tx.update(countRef, {
                                unreadCount: unreadCount - 1,
                                updatedAt: firestore_1.FieldValue.serverTimestamp(),
                            });
                        }
                    });
                }
                catch (error) {
                    failures++;
                    (0, logger_1.error)('Unable to delete an expired notification.', { notificationId: doc.id, error });
                }
            }
            if (snapshot.size < 100)
                break;
            cursor = snapshot.docs[snapshot.docs.length - 1];
        }
    }
    if (failures > 0)
        throw new Error(`Failed to delete ${failures} notification(s).`);
}
