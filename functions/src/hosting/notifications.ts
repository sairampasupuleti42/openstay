import { createHash } from 'node:crypto';
import { FieldPath, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { CallableRequest, HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { error as logError } from 'firebase-functions/logger';
import { enforceAppCheck } from '../app-check.js';
import { getTargetFirestore, TARGET_FIRESTORE_DATABASE_ID } from '../firestore-db.js';
import { assertEligibleOutsideTransaction } from '../trust-safety/policy.js';

const region = 'us-central1';
const options = { region, enforceAppCheck };
const idPattern = /^[a-f0-9]{64}$/;
const pageSize = 200;
const notificationLifetimeMs = 24 * 60 * 60 * 1000;

type NotificationType =
  | 'host_request_received'
  | 'host_request_cancelled'
  | 'host_stay_cancelled'
  | 'traveller_request_accepted'
  | 'traveller_request_declined'
  | 'traveller_stay_cancelled'
  | 'new_message'
  | 'stay_completion_requested'
  | 'stay_completion_disputed'
  | 'stay_completion_window_expired'
  | 'stay_completed'
  | 'stay_review_received';

interface NotificationContent {
  type: NotificationType;
  title: string;
  message: string;
}

const content: Record<NotificationType, NotificationContent> = {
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

export const notifyHostingRequestCreated = onDocumentCreated(
  { document: 'hostingRequests/{requestId}', database: TARGET_FIRESTORE_DATABASE_ID, region, retry: true },
  async (event) => {
    const snapshot = event.data;
    if (!snapshot) return;
    await processRequestCreatedNotification({
      requestId: event.params.requestId,
      data: snapshot.data(),
    }, getTargetFirestore());
  },
);

export const notifyHostingRequestTransition = onDocumentCreated(
  { document: 'hostingRequests/{requestId}/events/{eventId}', database: TARGET_FIRESTORE_DATABASE_ID, region, retry: true },
  async (event) => {
    const snapshot = event.data;
    if (!snapshot) return;
    const db = getTargetFirestore();
    const request = await db.doc(`hostingRequests/${event.params.requestId}`).get();
    await processRequestTransitionNotification({
      requestId: event.params.requestId,
      eventId: event.params.eventId,
      event: snapshot.data(),
      request: request.data(),
    }, db);
  },
);

export const notifyNewConversationMessage = onDocumentCreated(
  { document: 'conversations/{conversationId}/messages/{messageId}', database: TARGET_FIRESTORE_DATABASE_ID, region, retry: true },
  async (event) => {
    const snapshot = event.data;
    if (!snapshot) return;
    await processMessageNotification({
      conversationId: event.params.conversationId,
      messageId: event.params.messageId,
      message: snapshot.data(),
    }, getTargetFirestore());
  },
);

export const markNotificationRead = onCall(options, (request) => readOneNotification(request, getTargetFirestore()));
export const markAllNotificationsRead = onCall(options, (request) => readAllNotifications(request, getTargetFirestore()));
export const purgeExpiredNotifications = onSchedule(
  { region, schedule: 'every 5 minutes', timeoutSeconds: 540 },
  async () => { await deleteExpiredNotifications(getTargetFirestore()); },
);

function caller(request: CallableRequest<unknown>): string {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to manage notifications.');
  if (request.auth?.token.email_verified !== true) {
    throw new HttpsError('failed-precondition', 'Verify your email before managing notifications.');
  }
  return uid;
}

function object(data: unknown, fields: string[]): Record<string, unknown> {
  if (!data || typeof data !== 'object' || Array.isArray(data)
      || Object.keys(data).some((key) => !fields.includes(key))) {
    throw new HttpsError('invalid-argument', 'The notification request is invalid.');
  }
  return data as Record<string, unknown>;
}

function validUid(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && !value.includes('/');
}

function notificationId(sourcePath: string): string {
  return createHash('sha256').update(sourcePath).digest('hex');
}

async function createNotification(
  db: FirebaseFirestore.Firestore,
  sourcePath: string,
  recipientUid: string,
  requestId: string,
  notificationContent: NotificationContent,
  conversationId?: string,
): Promise<void> {
  const id = notificationId(sourcePath);
  const notificationRef = db.doc(`notifications/${id}`);
  const markerRef = db.doc(`notificationEvents/${id}`);
  const countRef = db.doc(`notificationCounts/${recipientUid}`);
  await db.runTransaction(async (tx) => {
    const [existing, marker, count] = await Promise.all([
      tx.get(notificationRef), tx.get(markerRef), tx.get(countRef),
    ]);
    if (marker.exists) return;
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
      createdAt: FieldValue.serverTimestamp(),
      read: false,
    });
    tx.create(markerRef, { recipientUid });
    tx.set(countRef, {
      recipientUid,
      unreadCount: currentCount + 1,
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
}

export async function processRequestCreatedNotification(
  event: { requestId: string; data: FirebaseFirestore.DocumentData | undefined },
  db: FirebaseFirestore.Firestore,
): Promise<void> {
  const request = event.data;
  if (!idPattern.test(event.requestId) || !request
      || request['requestId'] !== event.requestId
      || request['status'] !== 'pending'
      || !validUid(request['hostUid'])
      || !validUid(request['travellerUid'])
      || request['hostUid'] === request['travellerUid']) return;
  await createNotification(
    db,
    `hostingRequests/${event.requestId}`,
    request['hostUid'],
    event.requestId,
    content['host_request_received'],
  );
}

export async function processRequestTransitionNotification(
  event: {
    requestId: string;
    eventId: string;
    event: FirebaseFirestore.DocumentData | undefined;
    request: FirebaseFirestore.DocumentData | undefined;
  },
  db: FirebaseFirestore.Firestore,
): Promise<void> {
  const transition = event.event;
  const request = event.request;
  if (!idPattern.test(event.requestId) || !event.eventId || !transition || !request
      || !validUid(request['hostUid']) || !validUid(request['travellerUid'])
      || request['hostUid'] === request['travellerUid']
      || !validUid(transition['actorUid'])) return;

  let recipientUid: string;
  let notificationContent: NotificationContent;
  if (transition['action'] === 'accept' && transition['fromStatus'] === 'pending'
      && transition['toStatus'] === 'accepted' && transition['actorUid'] === request['hostUid']) {
    recipientUid = request['travellerUid'];
    notificationContent = content['traveller_request_accepted'];
  } else if (transition['action'] === 'decline' && transition['fromStatus'] === 'pending'
      && transition['toStatus'] === 'declined' && transition['actorUid'] === request['hostUid']) {
    recipientUid = request['travellerUid'];
    notificationContent = content['traveller_request_declined'];
  } else if (transition['action'] === 'cancel' && transition['toStatus'] === 'cancelled'
      && transition['fromStatus'] === 'pending'
      && transition['actorUid'] === request['travellerUid']) {
    recipientUid = request['hostUid'];
    notificationContent = content['host_request_cancelled'];
  } else if (transition['action'] === 'cancel' && transition['toStatus'] === 'cancelled'
      && transition['fromStatus'] === 'accepted'
      && (transition['actorUid'] === request['hostUid'] || transition['actorUid'] === request['travellerUid'])) {
    const hostCancelled = transition['actorUid'] === request['hostUid'];
    recipientUid = hostCancelled ? request['travellerUid'] : request['hostUid'];
    notificationContent = hostCancelled
      ? content['traveller_stay_cancelled']
      : content['host_stay_cancelled'];
  } else if (transition['action'] === 'completion_initiated'
      && transition['fromCompletionStatus'] === 'not_started'
      && transition['toCompletionStatus'] === 'pending'
      && (transition['actorUid'] === request['hostUid']
        || transition['actorUid'] === request['travellerUid'])) {
    recipientUid = transition['actorUid'] === request['hostUid']
      ? request['travellerUid']
      : request['hostUid'];
    notificationContent = content['stay_completion_requested'];
  } else if (transition['action'] === 'completion_confirmed'
      && transition['toCompletionStatus'] === 'completed'
      && (transition['actorUid'] === request['hostUid']
        || transition['actorUid'] === request['travellerUid'])) {
    recipientUid = transition['actorUid'] === request['hostUid']
      ? request['travellerUid']
      : request['hostUid'];
    notificationContent = content['stay_completed'];
  } else if (transition['action'] === 'completion_disputed'
      && transition['toCompletionStatus'] === 'pending'
      && (transition['actorUid'] === request['hostUid']
        || transition['actorUid'] === request['travellerUid'])) {
    recipientUid = transition['actorUid'] === request['hostUid']
      ? request['travellerUid']
      : request['hostUid'];
    notificationContent = content['stay_completion_disputed'];
  } else if (transition['action'] === 'completion_window_expired'
      && transition['completionReason'] === 'response_window_expired'
      && (transition['actorUid'] === request['hostUid']
        || transition['actorUid'] === request['travellerUid'])) {
    recipientUid = transition['actorUid'];
    notificationContent = content['stay_completion_window_expired'];
  } else if (transition['action'] === 'review_submitted'
      && transition['fromStatus'] === 'completed'
      && transition['toStatus'] === 'completed'
      && (transition['actorUid'] === request['hostUid']
        || transition['actorUid'] === request['travellerUid'])
      && (transition['subjectUid'] === request['hostUid']
        || transition['subjectUid'] === request['travellerUid'])
      && transition['actorUid'] !== transition['subjectUid']) {
    recipientUid = transition['subjectUid'];
    notificationContent = content['stay_review_received'];
  } else {
    return;
  }
  await createNotification(
    db,
    `hostingRequests/${event.requestId}/events/${event.eventId}`,
    recipientUid,
    event.requestId,
    notificationContent,
  );
}

export async function processMessageNotification(
  event: {
    conversationId: string;
    messageId: string;
    message: FirebaseFirestore.DocumentData | undefined;
  },
  db: FirebaseFirestore.Firestore,
): Promise<void> {
  const message = event.message;
  if (!idPattern.test(event.conversationId) || !event.messageId || !message
      || message['conversationId'] !== event.conversationId
      || !validUid(message['senderUid'])) return;
  const conversation = (await db.doc(`conversations/${event.conversationId}`).get()).data();
  if (!conversation || conversation['conversationId'] !== event.conversationId
      || !validUid(conversation['hostUid']) || !validUid(conversation['travellerUid'])
      || conversation['hostUid'] === conversation['travellerUid']
      || (message['senderUid'] !== conversation['hostUid']
        && message['senderUid'] !== conversation['travellerUid'])) return;
  const recipientUid = message['senderUid'] === conversation['hostUid']
    ? conversation['travellerUid'] as string
    : conversation['hostUid'] as string;
  await createNotification(
    db,
    `conversations/${event.conversationId}/messages/${event.messageId}`,
    recipientUid,
    conversation['requestId'] as string,
    content['new_message'],
    event.conversationId,
  );
}

async function activeCaller(request: CallableRequest<unknown>, db: FirebaseFirestore.Firestore): Promise<string> {
  const uid = caller(request);
  await assertEligibleOutsideTransaction(db, uid, 'FULL_ACCOUNT');
  return uid;
}

export async function readOneNotification(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = await activeCaller(request, db);
  const input = object(request.data, ['notificationId']);
  const id = input['notificationId'];
  if (typeof id !== 'string' || !idPattern.test(id)) {
    throw new HttpsError('invalid-argument', 'The notification ID is invalid.');
  }
  const notificationRef = db.doc(`notifications/${id}`);
  const markerRef = db.doc(`notificationEvents/${id}`);
  const countRef = db.doc(`notificationCounts/${uid}`);
  await db.runTransaction(async (tx) => {
    const [notification, marker, count] = await Promise.all([
      tx.get(notificationRef), tx.get(markerRef), tx.get(countRef),
    ]);
    const data = notification.data();
    if (!notification.exists && marker.data()?.['recipientUid'] === uid) return;
    if (!notification.exists || data?.['recipientUid'] !== uid) {
      throw new HttpsError('not-found', 'This notification could not be found.');
    }
    if (data['read'] !== true && data['read'] !== false) {
      throw new HttpsError('internal', 'The notification state requires attention.');
    }
    if (!marker.exists) tx.create(markerRef, { recipientUid: uid });
    tx.delete(notificationRef);
    if (data['read'] === false) {
      const unreadCount = count.data()?.['unreadCount'];
      if (!Number.isInteger(unreadCount) || (unreadCount as number) < 1) {
        throw new HttpsError('internal', 'The notification unread count requires attention.');
      }
      tx.update(countRef, { unreadCount: (unreadCount as number) - 1, updatedAt: FieldValue.serverTimestamp() });
    }
  });
  return { read: true };
}

export async function readAllNotifications(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = await activeCaller(request, db);
  object(request.data, []);
  const countRef = db.doc(`notificationCounts/${uid}`);
  let markedRead = 0;
  while (true) {
    const snapshot = await db.collection('notifications')
      .where('recipientUid', '==', uid)
      .orderBy(FieldPath.documentId())
      .limit(pageSize)
      .get();
    if (snapshot.empty) break;
    markedRead += await db.runTransaction(async (tx) => {
      const [count, ...notifications] = await Promise.all([
        tx.get(countRef),
        ...snapshot.docs.map((doc) => tx.get(doc.ref)),
      ]);
      const owned = notifications.filter((notification) =>
        notification.exists
        && notification.data()?.['recipientUid'] === uid);
      if (owned.length === 0) return 0;
      if (owned.some((notification) => typeof notification.data()?.['read'] !== 'boolean')) {
        throw new HttpsError('internal', 'The notification state requires attention.');
      }
      const unread = owned.filter((notification) => notification.data()?.['read'] === false);
      const currentCount = count.data()?.['unreadCount'];
      if (unread.length > 0
          && (!Number.isInteger(currentCount) || (currentCount as number) < unread.length)) {
        throw new HttpsError('internal', 'The notification unread count requires attention.');
      }
      for (const notification of owned) {
        tx.set(db.doc(`notificationEvents/${notification.id}`), { recipientUid: uid });
        tx.delete(notification.ref);
      }
      if (unread.length > 0) {
        tx.update(countRef, {
          unreadCount: (currentCount as number) - unread.length,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      return unread.length;
    });
  }
  return { markedRead };
}

export async function deleteExpiredNotifications(
  db: FirebaseFirestore.Firestore,
  now: Timestamp = Timestamp.now(),
): Promise<void> {
  const cutoff = Timestamp.fromMillis(now.toMillis() - notificationLifetimeMs);
  let failures = 0;
  for (const query of [
    db.collection('notifications').where('createdAt', '<=', cutoff).orderBy('createdAt'),
    db.collection('notifications').where('read', '==', true).orderBy(FieldPath.documentId()),
  ]) {
    let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
    for (let page = 0; page < 10; page++) {
      const snapshot = await (cursor ? query.startAfter(cursor) : query).limit(100).get();
      for (const doc of snapshot.docs) {
        try {
          await db.runTransaction(async (tx) => {
            const notification = await tx.get(doc.ref);
            const data = notification.data();
            if (!data) return;
            if (data['read'] !== true
                && (!(data['createdAt'] instanceof Timestamp)
                  || data['createdAt'].toMillis() > cutoff.toMillis())) return;
            const uid = data['recipientUid'];
            if (!validUid(uid) || typeof data['read'] !== 'boolean') {
              throw new Error('The notification state requires attention.');
            }
            const countRef = db.doc(`notificationCounts/${uid}`);
            const count = data['read'] === false ? await tx.get(countRef) : null;
            const unreadCount = count?.data()?.['unreadCount'];
            if (data['read'] === false
                && (!Number.isInteger(unreadCount) || (unreadCount as number) < 1)) {
              throw new Error('The notification unread count requires attention.');
            }
            tx.set(db.doc(`notificationEvents/${doc.id}`), { recipientUid: uid });
            tx.delete(doc.ref);
            if (data['read'] === false) {
              tx.update(countRef, {
                unreadCount: (unreadCount as number) - 1,
                updatedAt: FieldValue.serverTimestamp(),
              });
            }
          });
        } catch (error) {
          failures++;
          logError('Unable to delete an expired notification.', { notificationId: doc.id, error });
        }
      }
      if (snapshot.size < 100) break;
      cursor = snapshot.docs[snapshot.docs.length - 1];
    }
  }
  if (failures > 0) throw new Error(`Failed to delete ${failures} notification(s).`);
}
