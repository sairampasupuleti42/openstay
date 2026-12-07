import assert from 'node:assert/strict';
import { ensureTestSession } from './helpers/session-fixture.mjs';
import { createHash } from 'node:crypto';
import { after, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import {
  readAllNotifications,
  processMessageNotification,
  processRequestCreatedNotification,
  processRequestTransitionNotification,
  readOneNotification,
  deleteExpiredNotifications,
} from '../lib/hosting/notifications.js';

if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT !== 'demo-openstay') {
  throw new Error('Notification tests require the demo-openstay Firestore emulator.');
}
const app = initializeApp({ projectId: 'demo-openstay' });
const db = getFirestore(app);
after(async () => deleteApp(app));

const call = async (uid, data, emailVerified = true) => {
  const sid = uid ? await ensureTestSession(db, uid) : undefined;
  return {
  auth: uid ? { uid, token: { email_verified: emailVerified , ...(sid ? { sid } : {})} } : undefined,
  data,
};
};
const hash = (value) => createHash('sha256').update(value).digest('hex');
const notificationId = (path) => hash(path);
const requestId = (value) => hash(`notification-request-${value}`);

async function seedUsers(label) {
  const hostUid = `notify-host-${label}`;
  const travellerUid = `notify-traveller-${label}`;
  await Promise.all([
    db.doc(`users/${hostUid}`).set({ accountStatus: 'active' }),
    db.doc(`users/${travellerUid}`).set({ accountStatus: 'active' }),
  ]);
  return { hostUid, travellerUid };
}

test('request creation and all supported request transitions notify only the opposite participant', async () => {
  const { hostUid, travellerUid } = await seedUsers('events');
  const reqId = requestId('events');
  const request = { requestId: reqId, hostUid, travellerUid, status: 'pending' };
  await Promise.all([
    processRequestCreatedNotification({ requestId: reqId, data: request }, db),
    processRequestCreatedNotification({ requestId: reqId, data: request }, db),
  ]);
  let page = await db.collection('notifications').where('requestId', '==', reqId).get();
  assert.equal(page.size, 1);
  assert.equal(page.docs[0].data().recipientUid, hostUid);
  assert.equal(page.docs[0].data().type, 'host_request_received');

  const cases = [
    { eventId: 'accept-event', action: 'accept', fromStatus: 'pending', toStatus: 'accepted', actorUid: hostUid, recipientUid: travellerUid, type: 'traveller_request_accepted' },
    { eventId: 'decline-event', action: 'decline', fromStatus: 'pending', toStatus: 'declined', actorUid: hostUid, recipientUid: travellerUid, type: 'traveller_request_declined' },
    { eventId: 'pending-cancel', action: 'cancel', fromStatus: 'pending', toStatus: 'cancelled', actorUid: travellerUid, recipientUid: hostUid, type: 'host_request_cancelled' },
    { eventId: 'host-cancel', action: 'cancel', fromStatus: 'accepted', toStatus: 'cancelled', actorUid: hostUid, recipientUid: travellerUid, type: 'traveller_stay_cancelled' },
    { eventId: 'traveller-cancel', action: 'cancel', fromStatus: 'accepted', toStatus: 'cancelled', actorUid: travellerUid, recipientUid: hostUid, type: 'host_stay_cancelled' },
  ];
  for (const item of cases) {
    const event = { ...item };
    await processRequestTransitionNotification({
      requestId: reqId, eventId: item.eventId, event, request,
    }, db);
    await processRequestTransitionNotification({
      requestId: reqId, eventId: item.eventId, event, request,
    }, db);
    const saved = (await db.doc(`notifications/${notificationId(
      `hostingRequests/${reqId}/events/${item.eventId}`,
    )}`).get()).data();
    assert.equal(saved.recipientUid, item.recipientUid);
    assert.equal(saved.type, item.type);
    assert.equal(saved.requestId, reqId);
    assert.equal('messageText' in saved, false);
  }
  await processRequestTransitionNotification({
    requestId: reqId,
    eventId: 'forged-event',
    event: { action: 'accept', fromStatus: 'pending', toStatus: 'accepted', actorUid: 'outsider' },
    request,
  }, db);
  assert.equal((await db.collection('notifications').where('requestId', '==', reqId).get()).size, 6);
  assert.equal((await db.doc(`notificationCounts/${hostUid}`).get()).data().unreadCount, 3);
  assert.equal((await db.doc(`notificationCounts/${travellerUid}`).get()).data().unreadCount, 3);
});

test('message notifications are deterministic and never contain message contents', async () => {
  const { hostUid, travellerUid } = await seedUsers('message');
  const reqId = requestId('message');
  const conversation = db.doc(`conversations/${reqId}`);
  await conversation.set({
    conversationId: reqId,
    requestId: reqId,
    listingId: 'notify-listing-message',
    hostUid,
    travellerUid,
    participantUids: [hostUid, travellerUid],
    unreadByUid: { [hostUid]: 0, [travellerUid]: 1 },
    lastMessageAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  });
  const event = {
    conversationId: reqId,
    messageId: 'message-event-1',
    message: { conversationId: reqId, senderUid: hostUid, text: 'private message text' },
  };
  await Promise.all([
    processMessageNotification(event, db),
    processMessageNotification(event, db),
  ]);
  const saved = (await db.doc(`notifications/${notificationId(
    `conversations/${reqId}/messages/message-event-1`,
  )}`).get()).data();
  assert.equal(saved.recipientUid, travellerUid);
  assert.equal(saved.type, 'new_message');
  assert.equal(saved.conversationId, reqId);
  assert.equal(JSON.stringify(saved).includes('private message text'), false);
  assert.equal((await db.collection('notifications').where('requestId', '==', reqId).get()).size, 1);
  assert.equal((await db.doc(`notificationCounts/${travellerUid}`).get()).data().unreadCount, 1);
});

test('completion and review notifications are generic, recipient-scoped and idempotent', async () => {
  const { hostUid, travellerUid } = await seedUsers('completion');
  const reqId = requestId('completion');
  const request = { requestId: reqId, hostUid, travellerUid, status: 'accepted' };
  const cases = [
    {
      eventId: 'completion-started',
      event: {
        action: 'completion_initiated',
        actorUid: hostUid,
        fromCompletionStatus: 'not_started',
        toCompletionStatus: 'pending',
      },
      recipientUid: travellerUid,
      type: 'stay_completion_requested',
    },
    {
      eventId: 'completion-finished',
      event: {
        action: 'completion_confirmed',
        actorUid: travellerUid,
        toCompletionStatus: 'completed',
      },
      recipientUid: hostUid,
      type: 'stay_completed',
    },
    {
      eventId: 'completion-disputed',
      event: {
        action: 'completion_disputed',
        actorUid: travellerUid,
        toCompletionStatus: 'pending',
      },
      recipientUid: hostUid,
      type: 'stay_completion_disputed',
    },
    {
      eventId: 'completion-expired',
      event: {
        action: 'completion_window_expired',
        actorUid: hostUid,
        completionReason: 'response_window_expired',
      },
      recipientUid: hostUid,
      type: 'stay_completion_window_expired',
    },
    {
      eventId: 'review-submitted',
      event: {
        action: 'review_submitted',
        actorUid: hostUid,
        subjectUid: travellerUid,
        reviewId: 'review-id',
        fromStatus: 'completed',
        toStatus: 'completed',
      },
      recipientUid: travellerUid,
      type: 'stay_review_received',
    },
  ];
  for (const item of cases) {
    await processRequestTransitionNotification({
      requestId: reqId,
      eventId: item.eventId,
      event: item.event,
      request,
    }, db);
    await processRequestTransitionNotification({
      requestId: reqId,
      eventId: item.eventId,
      event: item.event,
      request,
    }, db);
    const saved = (await db.doc(`notifications/${notificationId(
      `hostingRequests/${reqId}/events/${item.eventId}`,
    )}`).get()).data();
    assert.equal(saved.recipientUid, item.recipientUid);
    assert.equal(saved.type, item.type);
    assert.equal(saved.requestId, reqId);
    assert.equal('reviewId' in saved, false);
    assert.equal('review text' in saved, false);
  }
});

test('notification read operations are owner-only, idempotent and count-consistent', async () => {
  const { hostUid, travellerUid } = await seedUsers('read');
  const reqId = requestId('read');
  const paths = ['read-a', 'read-b', 'read-c'].map((source) => `hostingRequests/${reqId}/events/${source}`);
  for (const [index, path] of paths.entries()) {
    const id = notificationId(path);
    await db.doc(`notifications/${id}`).set({
      notificationId: id,
      recipientUid: travellerUid,
      type: 'traveller_request_accepted',
      requestId: reqId,
      title: 'Stay confirmed',
      message: 'The host accepted your hosting request.',
      createdAt: Timestamp.now(),
      read: index === 2,
    });
  }
  await db.doc(`notificationCounts/${travellerUid}`).set({ recipientUid: travellerUid, unreadCount: 2 });
  await assert.rejects(readOneNotification({ data: {
    notificationId: notificationId(paths[0]),
  } }, db), { code: 'unauthenticated' });
  await assert.rejects(readOneNotification(await call(hostUid, {
    notificationId: notificationId(paths[0]),
  }), db), { code: 'not-found' });
  await assert.rejects(readOneNotification(await call(travellerUid, {
    notificationId: notificationId(paths[0]), recipientUid: hostUid,
  }), db), { code: 'invalid-argument' });
  await readOneNotification(await call(travellerUid, { notificationId: notificationId(paths[0]) }), db);
  await readOneNotification(await call(travellerUid, { notificationId: notificationId(paths[0]) }), db);
  assert.equal((await db.doc(`notifications/${notificationId(paths[0])}`).get()).exists, false);
  assert.equal((await db.doc(`notificationCounts/${travellerUid}`).get()).data().unreadCount, 1);

  const results = await Promise.all([
    readAllNotifications(await call(travellerUid, {}), db),
    readAllNotifications(await call(travellerUid, {}), db),
  ]);
  assert.ok(results.every((result) => Number.isInteger(result.markedRead)));
  assert.equal((await db.doc(`notificationCounts/${travellerUid}`).get()).data().unreadCount, 0);
  const unread = await db.collection('notifications')
    .where('recipientUid', '==', travellerUid)
    .where('read', '==', false)
    .get();
  assert.equal(unread.size, 0);
  assert.equal((await db.collection('notifications').where('recipientUid', '==', travellerUid).get()).size, 0);
});

test('deleted notifications do not reappear when an event is retried', async () => {
  const { hostUid, travellerUid } = await seedUsers('replay');
  const reqId = requestId('replay');
  const event = { requestId: reqId, data: { requestId: reqId, hostUid, travellerUid, status: 'pending' } };
  await processRequestCreatedNotification(event, db);
  const id = notificationId(`hostingRequests/${reqId}`);
  await readOneNotification(await call(hostUid, { notificationId: id }), db);
  await processRequestCreatedNotification(event, db);
  assert.equal((await db.doc(`notifications/${id}`).get()).exists, false);
  assert.equal((await db.doc(`notificationCounts/${hostUid}`).get()).data().unreadCount, 0);
  await assert.rejects(readOneNotification(await call(travellerUid, { notificationId: id }), db), {
    code: 'not-found',
  });
  const legacyRequest = requestId('legacy-replay');
  const legacyId = notificationId(`hostingRequests/${legacyRequest}`);
  const legacyEvent = {
    requestId: legacyRequest,
    data: { requestId: legacyRequest, hostUid, travellerUid, status: 'pending' },
  };
  await db.doc(`notifications/${legacyId}`).set({
    recipientUid: hostUid, createdAt: Timestamp.now(), read: false,
  });
  await db.doc(`notificationCounts/${hostUid}`).update({ unreadCount: 1 });
  await readOneNotification(await call(hostUid, { notificationId: legacyId }), db);
  await processRequestCreatedNotification(legacyEvent, db);
  assert.equal((await db.doc(`notifications/${legacyId}`).get()).exists, false);
  assert.equal((await db.doc(`notificationCounts/${hostUid}`).get()).data().unreadCount, 0);
});

test('cleanup deletes notifications at 24 hours and legacy read records without corrupting counts', async () => {
  const { hostUid } = await seedUsers('expiry');
  const now = Timestamp.fromMillis(Date.now());
  const make = async (label, age, read) => {
    const id = notificationId(`expiry-${label}`);
    await db.doc(`notifications/${id}`).set({
      notificationId: id,
      recipientUid: hostUid,
      createdAt: Timestamp.fromMillis(now.toMillis() - age),
      read,
    });
    return id;
  };
  const expired = await make('expired', 24 * 60 * 60 * 1000, false);
  const fresh = await make('fresh', 24 * 60 * 60 * 1000 - 1, false);
  const legacyRead = await make('read', 1, true);
  await db.doc(`notificationCounts/${hostUid}`).set({ recipientUid: hostUid, unreadCount: 2 });
  await deleteExpiredNotifications(db, now);
  assert.equal((await db.doc(`notifications/${expired}`).get()).exists, false);
  assert.equal((await db.doc(`notifications/${legacyRead}`).get()).exists, false);
  assert.equal((await db.doc(`notifications/${fresh}`).get()).exists, true);
  assert.equal((await db.doc(`notificationCounts/${hostUid}`).get()).data().unreadCount, 1);
  await readOneNotification(await call(hostUid, { notificationId: expired }), db);
  await deleteExpiredNotifications(db, now);
  assert.equal((await db.doc(`notificationCounts/${hostUid}`).get()).data().unreadCount, 1);
});

test('concurrent read and expiry decrement the unread count only once', async () => {
  const { hostUid } = await seedUsers('expiry-race');
  const id = notificationId('expiry-race');
  const now = Timestamp.now();
  await db.doc(`notifications/${id}`).set({
    recipientUid: hostUid,
    createdAt: Timestamp.fromMillis(now.toMillis() - 24 * 60 * 60 * 1000),
    read: false,
  });
  await db.doc(`notificationCounts/${hostUid}`).set({ recipientUid: hostUid, unreadCount: 1 });
  await Promise.all([
    readOneNotification(await call(hostUid, { notificationId: id }), db),
    deleteExpiredNotifications(db, now),
  ]);
  assert.equal((await db.doc(`notifications/${id}`).get()).exists, false);
  assert.equal((await db.doc(`notificationCounts/${hostUid}`).get()).data().unreadCount, 0);
});
