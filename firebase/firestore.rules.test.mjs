import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  query,
  where,
} from 'firebase/firestore';

const projectId = 'demo-openstay';
let testEnv;

test('hosting requests are participant-readable but never client-writable', async () => {
  const id = 'request-rule-1';
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await Promise.all([
      setDoc(doc(db, 'users/rule-host'), { uid: 'rule-host', accountStatus: 'active' }),
      setDoc(doc(db, 'users/rule-traveller'), { uid: 'rule-traveller', accountStatus: 'active' }),
      setDoc(doc(db, `hostingRequests/${id}`), {
        requestId: id, listingId: 'rule-listing', hostUid: 'rule-host', travellerUid: 'rule-traveller', status: 'accepted',
      }),
    ]);
  });
  const host = await authenticatedDb('rule-host');
  const traveller = await authenticatedDb('rule-traveller');
  const other = await authenticatedDb('rule-other');
  const anon = testEnv.unauthenticatedContext().firestore();
  for (const db of [host, traveller]) await assertSucceeds(getDoc(doc(db, `hostingRequests/${id}`)));
  for (const db of [other, anon]) await assertFails(getDoc(doc(db, `hostingRequests/${id}`)));
  await assertSucceeds(getDocs(query(collection(host, 'hostingRequests'), where('hostUid', '==', 'rule-host'))));
  await assertSucceeds(getDocs(query(collection(traveller, 'hostingRequests'), where('travellerUid', '==', 'rule-traveller'))));
  const acceptedQuery = (db) => query(collection(db, 'hostingRequests'),
    where('travellerUid', '==', 'rule-traveller'), where('listingId', '==', 'rule-listing'),
    where('status', '==', 'accepted'), limit(1));
  assert.equal((await assertSucceeds(getDocs(acceptedQuery(traveller)))).size, 1);
  await assertFails(getDocs(acceptedQuery(other)));
  await assertFails(getDocs(collection(host, 'hostingRequests')));
  await assertFails(getDocs(query(collection(other, 'hostingRequests'), where('hostUid', '==', 'rule-host'))));
  await assertFails(setDoc(doc(traveller, 'hostingRequests/forged'), { hostUid: 'rule-host', travellerUid: 'rule-traveller', status: 'pending' }));
  await assertFails(updateDoc(doc(host, `hostingRequests/${id}`), { status: 'accepted' }));
  await assertFails(deleteDoc(doc(traveller, `hostingRequests/${id}`)));
  for (const db of [host, traveller, other, anon]) {
    await assertFails(getDoc(doc(db, 'listingSchedules/listing-1')));
    await assertFails(setDoc(doc(db, 'listingSchedules/listing-1/confirmed/forged'), { startDate: '2030-01-01' }));
    await assertFails(getDoc(doc(db, 'hostingRequestReservations/tuple-1')));
    await assertFails(setDoc(doc(db, 'hostingRequestReservations/tuple-1'), { activeRequestId: 'forged' }));
    await assertFails(getDoc(doc(db, `hostingRequests/${id}/events/event-1`)));
    await assertFails(setDoc(doc(db, `hostingRequests/${id}/events/forged`), { action: 'accept' }));
  }
  await assertFails(updateDoc(doc(traveller, `hostingRequests/${id}`), {
    completionStatus: 'completed',
    hostConfirmedAt: serverTimestamp(),
    travellerConfirmedAt: serverTimestamp(),
    completedAt: serverTimestamp(),
  }));
});

test('stay review records are author-private and only published projections are public', async () => {
  const authorUid = 'review-author';
  const subjectUid = 'review-subject';
  const reviewId = 'e'.repeat(64);
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await Promise.all([
      setDoc(doc(db, `users/${authorUid}`), { uid: authorUid, accountStatus: 'active' }),
      setDoc(doc(db, `stayReviews/${reviewId}`), {
        reviewId,
        requestId: 'f'.repeat(64),
        authorUid,
        subjectUid,
        rating: 5,
        text: 'Private review record',
        status: 'published',
        createdAt: serverTimestamp(),
        publishedAt: serverTimestamp(),
      }),
      setDoc(doc(db, 'stayReviews/unpublished-review'), {
        reviewId: 'unpublished-review',
        authorUid,
        subjectUid,
        rating: 1,
        text: null,
        status: 'pending',
        createdAt: serverTimestamp(),
        publishedAt: null,
      }),
      setDoc(doc(db, `publishedStayReviews/${reviewId}`), {
        reviewId,
        subjectUid,
        rating: 5,
        text: null,
        status: 'published',
        publishedAt: serverTimestamp(),
      }),
      setDoc(doc(db, 'publishedStayReviews/unpublished-review'), {
        reviewId: 'unpublished-review',
        subjectUid,
        rating: 1,
        text: 'Not public',
        status: 'pending',
        publishedAt: serverTimestamp(),
      }),
      setDoc(doc(db, 'publishedStayReviews/legacy-text-review'), {
        subjectUid,
        rating: 5,
        text: 'Private stay details',
        status: 'published',
        publishedAt: serverTimestamp(),
      }),
      setDoc(doc(db, `profileReviewStats/${subjectUid}`), {
        uid: subjectUid,
        reviewCount: 1,
        ratingTotal: 5,
        updatedAt: serverTimestamp(),
      }),
    ]);
  });

  const author = await authenticatedDb(authorUid);
  const other = await authenticatedDb('review-other');
  const anon = testEnv.unauthenticatedContext().firestore();
  await assertSucceeds(getDoc(doc(author, `stayReviews/${reviewId}`)));
  await assertSucceeds(getDoc(doc(author, 'stayReviews/unpublished-review')));
  await assertFails(getDoc(doc(other, `stayReviews/${reviewId}`)));
  await assertFails(getDoc(doc(anon, `stayReviews/${reviewId}`)));
  await assertFails(getDoc(doc(anon, 'stayReviews/unpublished-review')));
  await assertFails(getDoc(doc(anon, `publishedStayReviews/unpublished-review`)));
  await assertFails(getDoc(doc(anon, 'publishedStayReviews/legacy-text-review')));
  await assertSucceeds(getDoc(doc(anon, `publishedStayReviews/${reviewId}`)));
  await assertSucceeds(getDocs(query(
    collection(anon, 'publishedStayReviews'),
    where('status', '==', 'published'),
    where('subjectUid', '==', subjectUid),
    where('text', '==', null),
    orderBy('publishedAt', 'desc'),
  )));
  await assertFails(getDocs(query(
    collection(anon, 'publishedStayReviews'),
    where('status', '==', 'published'),
    where('subjectUid', '==', subjectUid),
  )));
  await assertFails(getDocs(collection(anon, 'publishedStayReviews')));
  await assertFails(getDoc(doc(anon, `profileReviewStats/${subjectUid}`)));
  await assertFails(getDoc(doc(author, `profileReviewStats/${subjectUid}`)));
  await assertFails(getDocs(collection(author, 'profileReviewStats')));
  await assertFails(updateDoc(doc(author, `profileReviewStats/${subjectUid}`), {
    reviewCount: 100,
    ratingTotal: 500,
  }));
  await assertFails(setDoc(doc(author, 'profileReviewStats/forged'), {
    uid: 'forged',
    reviewCount: 100,
    ratingTotal: 500,
    updatedAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(author, 'publishedStayReviews/forged'), {
    reviewId: 'forged',
    subjectUid,
    rating: 5,
    status: 'published',
  }));
});

test('conversation and notification data is participant- or recipient-only and never client-writable', async () => {
  const requestId = 'c'.repeat(64);
  const notificationId = 'd'.repeat(64);
  const hostUid = 'private-chat-host';
  const travellerUid = 'private-chat-traveller';
  const outsiderUid = 'private-chat-outsider';
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await Promise.all([
      setDoc(doc(db, `users/${hostUid}`), { accountStatus: 'active' }),
      setDoc(doc(db, `users/${travellerUid}`), { accountStatus: 'active' }),
      setDoc(doc(db, `users/${outsiderUid}`), { accountStatus: 'active' }),
      setDoc(doc(db, `hostPrivate/${hostUid}`), hostPrivateProfile(hostUid)),
      setDoc(doc(db, `hostingRequests/${requestId}`), {
        requestId, listingId: 'private-chat-listing', hostUid, travellerUid, status: 'accepted',
      }),
      setDoc(doc(db, `conversations/${requestId}`), {
        conversationId: requestId,
        requestId,
        listingId: 'private-chat-listing',
        hostUid,
        travellerUid,
        participantUids: [hostUid, travellerUid],
        unreadByUid: { [hostUid]: 0, [travellerUid]: 1 },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
      setDoc(doc(db, `conversations/${requestId}/messages/message-1`), {
        conversationId: requestId,
        senderUid: hostUid,
        text: 'A private stay message',
        createdAt: serverTimestamp(),
      }),
      setDoc(doc(db, `notifications/${notificationId}`), {
        notificationId,
        recipientUid: travellerUid,
        type: 'new_message',
        requestId,
        conversationId: requestId,
        title: 'New message',
        message: 'You received a new message about your stay.',
        createdAt: serverTimestamp(),
        read: false,
      }),
      setDoc(doc(db, `notificationCounts/${travellerUid}`), {
        recipientUid: travellerUid,
        unreadCount: 1,
        updatedAt: serverTimestamp(),
      }),
    ]);
  });

  const host = await authenticatedDb(hostUid, true);
  const traveller = await authenticatedDb(travellerUid, true);
  const outsider = await authenticatedDb(outsiderUid);
  const unverifiedTraveller = await authenticatedDb(travellerUid, false);
  const anon = testEnv.unauthenticatedContext().firestore();
  for (const db of [host, traveller]) {
    await assertSucceeds(getDoc(doc(db, `conversations/${requestId}`)));
    await assertFails(getDocs(query(
      collection(db, 'conversations'),
      where('participantUids', 'array-contains', db === host ? hostUid : travellerUid),
    )));
    await assertSucceeds(getDocs(collection(db, `conversations/${requestId}/messages`)));
  }
  for (const db of [outsider, anon]) {
    await assertFails(getDoc(doc(db, `conversations/${requestId}`)));
    await assertFails(getDocs(collection(db, `conversations/${requestId}/messages`)));
  }
  await assertFails(getDoc(doc(unverifiedTraveller, `conversations/${requestId}`)));
  await assertFails(getDocs(collection(unverifiedTraveller, `conversations/${requestId}/messages`)));

  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), `userRestrictions/${travellerUid}`), {
      uid: travellerUid,
      activeScopes: {
        MESSAGING: {
          restrictionId: 'd'.repeat(64),
          expiresAt: Timestamp.fromMillis(Date.now() + 60_000),
        },
      },
    });
  });
  for (const db of [host, traveller]) {
    await assertFails(getDoc(doc(db, `conversations/${requestId}`)));
    await assertFails(getDocs(collection(db, `conversations/${requestId}/messages`)));
  }
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await deleteDoc(doc(context.firestore(), `userRestrictions/${travellerUid}`));
  });
  for (const db of [host, traveller]) {
    await assertSucceeds(getDoc(doc(db, `conversations/${requestId}`)));
    await assertSucceeds(getDocs(collection(db, `conversations/${requestId}/messages`)));
  }

  const lockPath = `hostPrivate/${hostUid}/listingLifecycleState/current`;
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), lockPath), {
      leaseExpiresAt: Timestamp.fromMillis(Date.now() - 60_000),
    });
  });
  await assertSucceeds(getDocs(collection(traveller, `conversations/${requestId}/messages`)));
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), lockPath), {
      leaseExpiresAt: Timestamp.fromMillis(Date.now() + 60_000),
    });
  });
  await assertFails(getDoc(doc(host, `conversations/${requestId}`)));
  await assertFails(getDocs(collection(traveller, `conversations/${requestId}/messages`)));
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await deleteDoc(doc(context.firestore(), lockPath));
  });

  await assertSucceeds(getDoc(doc(traveller, `notifications/${notificationId}`)));
  await assertSucceeds(getDocs(query(
    collection(traveller, 'notifications'),
    where('recipientUid', '==', travellerUid),
  )));
  await assertFails(getDoc(doc(host, `notifications/${notificationId}`)));
  await assertFails(getDoc(doc(outsider, `notifications/${notificationId}`)));
  await assertFails(getDoc(doc(traveller, `notificationCounts/${hostUid}`)));
  await assertSucceeds(getDoc(doc(traveller, `notificationCounts/${travellerUid}`)));

  await testEnv.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), `users/${travellerUid}`), { accountStatus: 'suspended' });
  });
  await assertFails(getDoc(doc(host, `conversations/${requestId}`)));
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), `users/${travellerUid}`), { accountStatus: 'active' });
    await updateDoc(doc(context.firestore(), `hostPrivate/${hostUid}`), { consentState: 'withdrawn' });
  });
  await assertFails(getDocs(collection(traveller, `conversations/${requestId}/messages`)));
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), `hostPrivate/${hostUid}`), { consentState: 'accepted' });
  });

  await assertFails(updateDoc(doc(host, `conversations/${requestId}`), {
    participantUids: [hostUid, outsiderUid],
  }));
  await assertFails(setDoc(doc(traveller, `conversations/${requestId}/messages/forged`), {
    conversationId: requestId, senderUid: travellerUid, text: 'Forged client message',
  }));
  await assertFails(updateDoc(doc(traveller, `conversations/${requestId}/messages/message-1`), {
    senderUid: travellerUid,
  }));
  await assertFails(setDoc(doc(traveller, 'notifications/forged'), {
    notificationId: 'forged', recipientUid: travellerUid, type: 'new_message',
  }));
  await assertFails(setDoc(doc(traveller, `notificationEvents/${notificationId}`), {
    recipientUid: travellerUid,
  }));
  await assertFails(getDoc(doc(traveller, `notificationEvents/${notificationId}`)));
  await assertFails(updateDoc(doc(traveller, `notifications/${notificationId}`), { read: true }));
  await assertFails(setDoc(doc(traveller, `notificationCounts/${travellerUid}`), {
    recipientUid: travellerUid, unreadCount: 0,
  }));
  await assertFails(getDoc(doc(traveller, 'conversationListCursors/private')));
  await assertFails(setDoc(doc(traveller, 'conversationListCursors/private'), {
    uid: travellerUid, conversationId: requestId,
  }));
});

test('conversation reads can fall back to eligible hosting-request participants when no conversation exists', async () => {
  const requestId = 'a'.repeat(64);
  const hostUid = 'request-only-chat-host';
  const travellerUid = 'request-only-chat-traveller';
  const outsiderUid = 'request-only-chat-outsider';
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await Promise.all([
      setDoc(doc(db, `users/${hostUid}`), { uid: hostUid, accountStatus: 'active' }),
      setDoc(doc(db, `users/${travellerUid}`), { uid: travellerUid, accountStatus: 'active' }),
      setDoc(doc(db, `users/${outsiderUid}`), { uid: outsiderUid, accountStatus: 'active' }),
      setDoc(doc(db, `hostPrivate/${hostUid}`), hostPrivateProfile(hostUid)),
      setDoc(doc(db, `hostingRequests/${requestId}`), {
        requestId,
        listingId: 'request-only-chat-listing',
        hostUid,
        travellerUid,
        status: 'accepted',
      }),
      setDoc(doc(db, `conversations/${requestId}/messages/message-1`), {
        conversationId: requestId,
        senderUid: hostUid,
        text: 'A private stay message',
      }),
    ]);
  });

  const host = await authenticatedDb(hostUid, true);
  const traveller = await authenticatedDb(travellerUid, true);
  const outsider = await authenticatedDb(outsiderUid, true);
  const unverifiedTraveller = await authenticatedDb(travellerUid);
  const messages = (db) => getDocs(collection(db, `conversations/${requestId}/messages`));
  await assertSucceeds(messages(host));
  await assertSucceeds(messages(traveller));
  await assertFails(messages(outsider));
  await assertFails(messages(unverifiedTraveller));

  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), `userRestrictions/${travellerUid}`), {
      uid: travellerUid,
      activeScopes: {
        MESSAGING: {
          restrictionId: 'b'.repeat(64),
          expiresAt: Timestamp.fromMillis(Date.now() + 60_000),
        },
      },
    });
  });
  await assertFails(messages(host));
});

test('account-wide cutoff denies old conversation and listing sessions before session batches finish', async () => {
  const hostUid = 'cutoff-gap-host';
  const travellerUid = 'cutoff-gap-traveller';
  const conversationId = 'cutoff-gap-conversation';
  await seedListingHost(hostUid);
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const admin = context.firestore();
    await Promise.all([
      setDoc(doc(admin, `users/${travellerUid}`), { accountStatus: 'active' }),
      setDoc(doc(admin, `conversations/${conversationId}`), {
        conversationId, requestId: conversationId, hostUid, travellerUid,
        participantUids: [hostUid, travellerUid],
      }),
    ]);
  });
  const host = await authenticatedDb(hostUid, true);
  await assertSucceeds(createListing(host, hostUid, 'cutoff-conversation-listing'));
  await assertSucceeds(getDoc(doc(host, `conversations/${conversationId}`)));
  const cutoff = Timestamp.fromMillis(Date.now() - 500);
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const admin = context.firestore();
    await setDoc(doc(admin, `userSecurityState/${hostUid}`), {
      uid: hostUid, disabled: false, revokedBefore: cutoff,
    });
    await updateDoc(doc(admin, `users/${hostUid}`), { sessionRevokedBefore: deleteField() });
  });
  await assertFails(getDoc(doc(host, `conversations/${conversationId}`)));
  await assertFails(createListing(host, hostUid, 'cutoff-denied-listing'));
  await assertFails(updateDoc(doc(host, 'listings/cutoff-conversation-listing'), {
    title: 'Updated comfortable room', updatedAt: serverTimestamp(),
  }));
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const oldSessionId = createHash('sha256').update(`rule-test-session:${hostUid}`).digest('hex');
    const oldSession = await getDoc(doc(context.firestore(), `userSessions/${oldSessionId}`));
    assert.equal(oldSession.data().revokedAt, null);
  });
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), `users/${hostUid}`), { sessionRevokedBefore: cutoff });
  });
  await assertFails(getDoc(doc(host, `conversations/${conversationId}`)));

  const newSid = createHash('sha256').update(`rule-test-new-session:${hostUid}`).digest('hex');
  const newCreatedAt = Timestamp.fromMillis(cutoff.toMillis() + 1);
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), `userSessions/${newSid}`), {
      uid: hostUid, mode: 'browser-session',
      createdAt: newCreatedAt,
      expiresAt: Timestamp.fromMillis(newCreatedAt.toMillis() + 8 * 60 * 60 * 1000),
      revokedAt: null,
    });
  });
  const newHost = testEnv.authenticatedContext(hostUid, {
    email: `${hostUid}@example.com`, email_verified: true, sid: newSid,
  }).firestore();
  await assertSucceeds(getDoc(doc(newHost, `conversations/${conversationId}`)));
  await assertSucceeds(updateDoc(doc(newHost, 'listings/cutoff-conversation-listing'), {
    title: 'Updated comfortable room', updatedAt: serverTimestamp(),
  }));

  for (const securityState of [
    null,
    { uid: hostUid, disabled: true, revokedBefore: cutoff },
    { uid: 'another-member', disabled: false, revokedBefore: cutoff },
    { uid: hostUid, disabled: false, revokedBefore: 'invalid' },
    { uid: hostUid, disabled: false, revokedBefore: Timestamp.fromMillis(cutoff.toMillis() - 1) },
    { uid: hostUid, disabled: false, revokedBefore: Timestamp.fromMillis(newCreatedAt.toMillis() + 1) },
  ]) {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const ref = doc(context.firestore(), `userSecurityState/${hostUid}`);
      if (securityState === null) await deleteDoc(ref);
      else await setDoc(ref, securityState);
    });
    await assertFails(getDoc(doc(newHost, `conversations/${conversationId}`)));
    await assertFails(updateDoc(doc(newHost, 'listings/cutoff-conversation-listing'), {
      title: 'Updated comfortable room', updatedAt: serverTimestamp(),
    }));
  }
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), `userSecurityState/${hostUid}`), {
      uid: hostUid, disabled: false, revokedBefore: cutoff,
    });
  });

  await testEnv.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), `users/${hostUid}`), {
      sessionRevokedBefore: 'invalid',
    });
  });
  await assertFails(getDoc(doc(newHost, `conversations/${conversationId}`)));
  await assertFails(createListing(newHost, hostUid, 'cutoff-malformed-listing'));
});

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId,
    firestore: {
      rules: await readFile(new URL('./firestore.rules', import.meta.url), 'utf8'),
    },
  });
});

after(async () => {
  await testEnv.cleanup();
});

function profile(uid, username, overrides = {}) {
  return {
    uid,
    displayName: 'Traveller',
    username,
    languages: [],
    interests: [],
    roles: ['traveller'],
    accountStatus: 'active',
    verificationStatus: 'unverified',
    sessionRevokedBefore: Timestamp.fromMillis(0),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function privateProfile(uid, overrides = {}) {
  return {
    uid,
    privatePreferences: {},
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function hostProfile(uid, overrides = {}) {
  return {
    uid,
    displayName: 'Host',
    languages: ['en'],
    visibility: 'private',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function hostPrivateProfile(uid, overrides = {}) {
  return {
    uid,
    termsVersion: 'host-participation-v1',
    termsDigest: '0cbe5ba16e71fe24803c9080c62e7f3eb413c8d3ae079289d51538d2a325a96b',
    consentState: 'accepted',
    eventId: 'consent-event-1',
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

async function seedHostConsent(uid, consentState = 'accepted') {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const userRef = doc(context.firestore(), `users/${uid}`);
    if (!(await getDoc(userRef)).exists()) {
      await setDoc(userRef, {
        uid, accountStatus: 'active', sessionRevokedBefore: Timestamp.fromMillis(0),
      });
    }
    await setDoc(
      doc(context.firestore(), `hostPrivate/${uid}`),
      hostPrivateProfile(uid, { consentState }),
    );
  });
}

function hostConsentEvent(uid, overrides = {}) {
  return {
    eventId: 'consent-event-1',
    uid,
    eventType: 'accepted',
    termsVersion: 'host-participation-v1',
    termsDigest: 'a'.repeat(64),
    recordedAt: serverTimestamp(),
    idempotencyKey: 'stable-request-key-1234',
    ...overrides,
  };
}

function usernameReservation(uid) {
  return {
    uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

async function authenticatedDb(uid, emailVerified = false, overrides = {}) {
  const sid = createHash('sha256').update(`rule-test-session:${uid}`).digest('hex');
  const createdAtMs = Date.now() - 1000;
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const admin = context.firestore();
    const userRef = doc(admin, `users/${uid}`);
    const userSnapshot = await getDoc(userRef);
    if (userSnapshot.exists() && !(userSnapshot.data().sessionRevokedBefore instanceof Timestamp)) {
      await updateDoc(userRef, { sessionRevokedBefore: Timestamp.fromMillis(0) });
    }
    const securityRef = doc(admin, `userSecurityState/${uid}`);
    const securitySnapshot = await getDoc(securityRef);
    if (!securitySnapshot.exists()) {
      await setDoc(securityRef, {
        uid,
        disabled: false,
        revokedBefore: Timestamp.fromMillis(0),
      });
    }
    await setDoc(doc(admin, `userSessions/${sid}`), {
      sessionId: sid,
      uid,
      mode: 'browser-session',
      createdAt: Timestamp.fromMillis(createdAtMs),
      expiresAt: Timestamp.fromMillis(createdAtMs + 8 * 60 * 60 * 1000),
      revokedAt: null,
    });
  });
  return testEnv.authenticatedContext(uid, {
    email: `${uid}@example.com`,
    email_verified: emailVerified,
    sid,
    ...overrides,
  }).firestore();
}

async function createAccount(db, uid, username, {
  publicOverrides = {},
  privateOverrides = {},
} = {}) {
  await runTransaction(db, async (transaction) => {
    transaction.set(
      doc(db, `users/${uid}`),
      profile(uid, username, publicOverrides),
    );
    transaction.set(
      doc(db, `userPrivate/${uid}`),
      privateProfile(uid, privateOverrides),
    );
    transaction.set(
      doc(db, `usernames/${username}`),
      usernameReservation(uid),
    );
  });
}

async function seedAccount(uid, username, options) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await createAccount(context.firestore(), uid, username, options);
  });
}

test('direct client profile creation is denied; server creation owns the atomic write', async () => {
  const uid = 'initial-profile-owner';
  const db = await authenticatedDb(uid);

  await assertFails(createAccount(db, uid, 'traveller_1'));
  assert.equal((await assertSucceeds(getDoc(doc(db, `users/${uid}`)))).exists(), false);
  assert.equal((await assertSucceeds(getDoc(doc(db, `userPrivate/${uid}`)))).exists(), false);
  assert.equal((await assertSucceeds(getDoc(doc(db, 'usernames/traveller_1')))).exists(), false);
});

test('account profiles, including legacy verification state, are owner-readable only', async (t) => {
  const uid = 'public-profile-owner';
  await seedAccount(uid, 'public_user');

  await t.test('owners retain access while anonymous and unrelated users cannot read', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, `users/${uid}`)));
    await assertSucceeds(getDoc(doc(await authenticatedDb(uid), `users/${uid}`)));
    await assertFails(getDoc(doc(await authenticatedDb('unrelated-profile-reader'), `users/${uid}`)));
  });

  await t.test('legacy status and unexpected fields are never exposed to other users', async () => {
    const legacyUid = 'legacy-public-profile';
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), `users/${legacyUid}`),
        profile(legacyUid, 'legacy_user', { verificationStatus: 'verified', accountStatus: 'suspended' }),
      );
    });

    const anonymousDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(anonymousDb, `users/${legacyUid}`)));
    await assertFails(getDoc(doc(await authenticatedDb('unrelated-legacy-reader'), `users/${legacyUid}`)));
    const ownerSnapshot = await getDoc(doc(await authenticatedDb(legacyUid), `users/${legacyUid}`));
    assert.equal(ownerSnapshot.data().verificationStatus, 'verified');
  });
});

test('trust and safety records are client-immutable and expose only a reporter status projection', async () => {
  const reporterUid = 'trust-report-reporter';
  const reportedUid = 'trust-report-subject';
  const reportId = 'a'.repeat(64);
  const blockPath = `userBlocks/${reporterUid}/blocked/${reportedUid}`;
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await Promise.all([
      setDoc(doc(db, `reports/${reportId}`), {
        reporterUid,
        targetType: 'user',
        targetId: reportedUid,
        category: 'private-category',
        description: 'Private report description',
        status: 'submitted',
        createdAt: serverTimestamp(),
      }),
      setDoc(doc(db, `reportStatuses/${reportId}`), {
        reporterUid,
        status: 'submitted',
        createdAt: serverTimestamp(),
      }),
      setDoc(doc(db, `verificationCases/${reportId}`), {
        subjectUid: reporterUid,
        status: 'pending',
        providerReference: 'private-provider-reference',
      }),
      setDoc(doc(db, `verificationEvents/${reportId}`), {
        caseId: reportId,
        eventType: 'request_created',
        actorUid: reporterUid,
      }),
      setDoc(doc(db, blockPath), {
        ownerUid: reporterUid,
        blockedUid: reportedUid,
        createdAt: serverTimestamp(),
      }),
    ]);
  });

  const reporter = await authenticatedDb(reporterUid, true);
  const other = await authenticatedDb('trust-report-other', true);
  const reported = await authenticatedDb(reportedUid, true);
  const anon = testEnv.unauthenticatedContext().firestore();
  await assertSucceeds(getDoc(doc(reporter, `reportStatuses/${reportId}`)));
  await assertFails(getDoc(doc(other, `reportStatuses/${reportId}`)));
  await assertFails(getDoc(doc(reported, `reportStatuses/${reportId}`)));
  await assertFails(getDoc(doc(anon, `reportStatuses/${reportId}`)));
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), `reportStatuses/${reportId}`), {
      status: 'resolved',
    });
  });
  await assertSucceeds(getDoc(doc(reporter, `reportStatuses/${reportId}`)));
  await assertFails(getDoc(doc(other, `reportStatuses/${reportId}`)));
  for (const db of [reporter, other, reported, anon]) {
    await assertFails(getDoc(doc(db, `reports/${reportId}`)));
    await assertFails(getDoc(doc(db, `verificationCases/${reportId}`)));
    await assertFails(getDoc(doc(db, `verificationEvents/${reportId}`)));
  }
  await assertSucceeds(getDoc(doc(reporter, blockPath)));
  await assertFails(getDoc(doc(other, blockPath)));
  await assertFails(getDoc(doc(reported, blockPath)));
  await assertFails(getDoc(doc(anon, blockPath)));

  const forged = {
    reporterUid,
    status: 'submitted',
    createdAt: serverTimestamp(),
  };
  for (const db of [reporter, other, anon]) {
    await assertFails(setDoc(doc(db, `reports/${'b'.repeat(64)}`), {
      ...forged, targetType: 'user', targetId: reportedUid, description: 'Forged',
    }));
    await assertFails(updateDoc(doc(db, `reports/${reportId}`), { description: 'Changed' }));
    await assertFails(deleteDoc(doc(db, `reports/${reportId}`)));
    await assertFails(setDoc(doc(db, `reportStatuses/${'e'.repeat(64)}`), forged));
    await assertFails(updateDoc(doc(db, `reportStatuses/${reportId}`), { status: 'resolved' }));
    await assertFails(deleteDoc(doc(db, `reportStatuses/${reportId}`)));
    await assertFails(setDoc(doc(db, `verificationCases/${'c'.repeat(64)}`), { status: 'verified' }));
    await assertFails(updateDoc(doc(db, `verificationCases/${reportId}`), { status: 'verified' }));
    await assertFails(deleteDoc(doc(db, `verificationCases/${reportId}`)));
    await assertFails(setDoc(doc(db, `verificationEvents/${'d'.repeat(64)}`), { status: 'verified' }));
    await assertFails(updateDoc(doc(db, `verificationEvents/${reportId}`), { status: 'verified' }));
    await assertFails(deleteDoc(doc(db, `verificationEvents/${reportId}`)));
    await assertFails(setDoc(doc(db, `userBlocks/${reporterUid}/blocked/forged-${db === reporter ? 'owner' : 'other'}`), {
      ownerUid: reporterUid, blockedUid: 'forged', createdAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(db, blockPath), { blockedUid: 'forged' }));
    await assertFails(deleteDoc(doc(db, blockPath)));
  }
});

test('support, audit, legal-hold and retention checkpoint records deny direct client access', async () => {
  const caseId = 'a'.repeat(64);
  const paths = [
    `memberSupportRequests/${caseId}`,
    `memberSupportRequests/${caseId}/notes/note`,
    'retentionWorkerState/supportConflictDenials',
    'auditLogs/support-denial',
    `moderationCases/${caseId}`,
    `moderationCases/${caseId}/legalHoldEvents/event`,
  ];
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await Promise.all(paths.map((path) => setDoc(doc(db, path), { marker: 'private' })));
    await setDoc(doc(db, 'staffRoles/rules-support'), { role: 'SUPPORT', status: 'active' });
  });
  const clients = [
    testEnv.unauthenticatedContext().firestore(),
    await authenticatedDb('rules-member', true),
    await authenticatedDb('rules-support', true),
  ];
  for (const db of clients) {
    for (const path of paths) {
      await assertFails(getDoc(doc(db, path)));
      await assertFails(setDoc(doc(db, path), { marker: 'forged' }));
      await assertFails(updateDoc(doc(db, path), { marker: 'forged' }));
      await assertFails(deleteDoc(doc(db, path)));
    }
    for (const path of [
      'memberSupportRequests',
      `memberSupportRequests/${caseId}/notes`,
      'retentionWorkerState',
      'auditLogs',
      `moderationCases/${caseId}/legalHoldEvents`,
    ]) await assertFails(getDocs(collection(db, path)));
  }
});

test('private profiles are readable and writable only by their owner', async (t) => {
  const uid = 'private-profile-owner';
  const ownerDb = await authenticatedDb(uid);
  const privateRef = doc(ownerDb, `userPrivate/${uid}`);
  await assertSucceeds(setDoc(privateRef, privateProfile(uid)));
  await assertSucceeds(getDoc(privateRef));

  await t.test('unauthenticated users cannot read or write', async () => {
    const anonymousDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(anonymousDb, `userPrivate/${uid}`)));
    await assertFails(setDoc(
      doc(anonymousDb, 'userPrivate/anonymous'),
      privateProfile('anonymous'),
    ));
  });

  await t.test('another authenticated user cannot read or write', async () => {
    const otherDb = await authenticatedDb('another-private-user');
    await assertFails(getDoc(doc(otherDb, `userPrivate/${uid}`)));
    await assertFails(setDoc(
      doc(otherDb, 'userPrivate/someone-else'),
      privateProfile('some person'),
    ));
  });
});

test('rejects public and private profile writes containing email fields', async (t) => {
  const uid = 'email-field-test';
  const db = await authenticatedDb(uid);

  await t.test('public profile creation with email', async () => {
    await assertFails(createAccount(db, uid, 'email_user', {
      publicOverrides: { email: 'email@example.com' },
    }));
  });

  await t.test('public profile creation with emailVerified', async () => {
    await assertFails(createAccount(db, uid, 'email_user', {
      publicOverrides: { emailVerified: false },
    }));
  });

  await t.test('public profile update with email or emailVerified', async () => {
    const ownerUid = 'email-update-owner';
    const ownerDb = await authenticatedDb(ownerUid, true);
    await seedAccount(ownerUid, 'email_update');
    const publicRef = doc(ownerDb, `users/${ownerUid}`);
    await assertFails(updateDoc(publicRef, {
      email: 'email@example.com',
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(publicRef, {
      emailVerified: false,
      updatedAt: serverTimestamp(),
    }));
  });

  await t.test('private profile creation with email or emailVerified', async () => {
    await assertFails(setDoc(
      doc(db, `userPrivate/${uid}`),
      privateProfile(uid, { email: 'email@example.com' }),
    ));
    await assertFails(setDoc(
      doc(db, `userPrivate/${uid}`),
      privateProfile(uid, { emailVerified: false }),
    ));
  });

  await t.test('private profile update with email or emailVerified', async () => {
    const ownerUid = 'private-email-update';
    const ownerDb = await authenticatedDb(ownerUid, true);
    const privateRef = doc(ownerDb, `userPrivate/${ownerUid}`);
    await assertSucceeds(setDoc(privateRef, privateProfile(ownerUid)));
    await assertFails(updateDoc(privateRef, {
      email: 'email@example.com',
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(privateRef, {
      emailVerified: false,
      updatedAt: serverTimestamp(),
    }));
  });
});

test('direct clients cannot create public member profiles with any profile state', async (t) => {
  const uid = 'role-create-owner';
  const db = await authenticatedDb(uid);

  await t.test('even an otherwise valid profile must use the screening callable', async () => {
    await assertFails(createAccount(db, uid, 'role_user'));
  });

  await t.test('privileged verification status remains rejected', async () => {
    await assertFails(createAccount(db, uid, 'role_user', {
      publicOverrides: { verificationStatus: 'verified' },
    }));
  });

  await t.test('host role is rejected', async () => {
    await assertFails(createAccount(db, uid, 'role_user', {
      publicOverrides: { roles: ['traveller', 'host'] },
    }));
  });

  await t.test('unsupported privileged role is rejected', async () => {
    await assertFails(createAccount(db, uid, 'role_user', {
      publicOverrides: { roles: ['admin'] },
    }));
  });
});

test('profile updates cannot alter protected fields, write public text directly, or add unexpected fields', async (t) => {
  const uid = 'protected-profile-owner';
  const db = await authenticatedDb(uid, true);
  await seedAccount(uid, 'protected_user');
  const profileRef = doc(db, `users/${uid}`);

  await t.test('account status', async () => {
    await assertFails(updateDoc(profileRef, {
      accountStatus: 'suspended',
      updatedAt: serverTimestamp(),
    }));
  });

  await t.test('verification status', async () => {
    await assertFails(updateDoc(profileRef, {
      verificationStatus: 'verified',
      updatedAt: serverTimestamp(),
    }));
  });

  await t.test('roles', async () => {
    await assertFails(updateDoc(profileRef, {
      roles: ['traveller', 'host'],
      updatedAt: serverTimestamp(),
    }));
  });

  await t.test('UID', async () => {
    await assertFails(updateDoc(profileRef, {
      uid: 'another-user',
      updatedAt: serverTimestamp(),
    }));
  });

  await t.test('unexpected field', async () => {
    await assertFails(updateDoc(profileRef, {
      surprise: 'not part of the schema',
      updatedAt: serverTimestamp(),
    }));
  });

  await t.test('all public profile text is callable-only', async () => {
    for (const update of [
      { displayName: 'Updated Traveller' },
      { bio: 'A short public bio' },
      { country: 'New Zealand' },
      { city: 'Wellington' },
      { languages: ['en'] },
      { interests: ['walking'] },
      { username: 'new_username' },
    ]) {
      await assertFails(updateDoc(profileRef, { ...update, updatedAt: serverTimestamp() }));
    }
  });

  await t.test('photo URL updates remain owner-only and schema-validated', async () => {
    await assertSucceeds(updateDoc(profileRef, {
      photoURL: 'https://storage.example.test/member-photo',
      updatedAt: serverTimestamp(),
    }));
  });

  await t.test('malformed and oversized photo URLs are rejected', async () => {
    for (const photoURL of [null, 42, 'x'.repeat(2049)]) {
      await assertFails(updateDoc(profileRef, {
        photoURL,
        updatedAt: serverTimestamp(),
      }));
    }
  });

  await t.test('updatedAt-only owner updates remain allowed', async () => {
    await assertSucceeds(updateDoc(profileRef, {
      updatedAt: serverTimestamp(),
    }));
  });

  await t.test('allowed photo URL cannot accompany public-text changes', async () => {
    await assertFails(updateDoc(profileRef, {
      photoURL: 'https://storage.example.test/member-photo',
      displayName: 'Updated Traveller',
      bio: 'A short public bio',
      city: 'Wellington',
      updatedAt: serverTimestamp(),
    }));
  });
});

test('preserves the email-verification and suspended-account update guards', async () => {
  const uid = 'unverified-update-owner';
  const unverifiedDb = await authenticatedDb(uid);
  await seedAccount(uid, 'unverified_user');
  await assertFails(updateDoc(doc(unverifiedDb, `users/${uid}`), {
    photoURL: 'https://storage.example.test/unverified',
    updatedAt: serverTimestamp(),
  }));

  const suspendedUid = 'suspended-update-owner';
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await createAccount(adminDb, suspendedUid, 'suspended_user', {
      publicOverrides: { accountStatus: 'suspended' },
    });
  });
  const suspendedDb = await authenticatedDb(suspendedUid, true);
  await assertFails(updateDoc(doc(suspendedDb, `users/${suspendedUid}`), {
    photoURL: 'https://storage.example.test/suspended',
    updatedAt: serverTimestamp(),
  }));
});

test('private profile updates allow only permitted fields and preserve UID', async () => {
  const uid = 'private-update-owner';
  const db = await authenticatedDb(uid);
  const privateRef = doc(db, `userPrivate/${uid}`);
  await assertSucceeds(setDoc(privateRef, privateProfile(uid)));

  await assertSucceeds(updateDoc(privateRef, {
    phoneNumber: '+64210000000',
    privatePreferences: { notifications: true },
    updatedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(privateRef, {
    uid: 'another-user',
    updatedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(privateRef, {
    unexpected: true,
    updatedAt: serverTimestamp(),
  }));
});

test('username reservations stay owner-bound and consistent with public profiles', async (t) => {
  const ownerUid = 'username-owner';
  const username = 'username_owner';
  const ownerDb = await authenticatedDb(ownerUid, true);
  const profileRef = doc(ownerDb, `users/${ownerUid}`);

  await t.test('a user can reserve their own available profile username', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), `users/${ownerUid}`),
        profile(ownerUid, username),
      );
    });

    await assertSucceeds(runTransaction(ownerDb, async (transaction) => {
      await transaction.get(profileRef);
      const reservationRef = doc(ownerDb, `usernames/${username}`);
      await transaction.get(reservationRef);
      transaction.set(reservationRef, usernameReservation(ownerUid));
    }));
  });

  await t.test('another user cannot reserve the owner profile username', async () => {
    const otherUid = 'username-impostor';
    const otherDb = await authenticatedDb(otherUid);
    await assertFails(createAccount(otherDb, otherUid, username));
    await assertFails(setDoc(
      doc(otherDb, `usernames/${username}`),
      usernameReservation(otherUid),
    ));
  });

  await t.test('another user cannot overwrite or delete the reservation', async () => {
    const otherDb = await authenticatedDb('username-attacker');
    const reservationRef = doc(otherDb, `usernames/${username}`);
    await assertFails(updateDoc(reservationRef, {
      updatedAt: serverTimestamp(),
    }));
    await assertFails(deleteDoc(reservationRef));
  });

  await t.test('the owner cannot delete their active username reservation', async () => {
    await assertFails(deleteDoc(doc(ownerDb, `usernames/${username}`)));
  });

  await t.test('invalid username formats are rejected', async () => {
    await assertFails(setDoc(
      doc(ownerDb, 'usernames/invalid-name'),
      usernameReservation(ownerUid),
    ));
  });

  await t.test('a username change must release the old reservation atomically', async () => {
    const attemptedUsername = 'stale_reservation';
    await assertFails(runTransaction(ownerDb, async (transaction) => {
      await transaction.get(profileRef);
      const newReservationRef = doc(ownerDb, `usernames/${attemptedUsername}`);
      await transaction.get(newReservationRef);

      transaction.set(newReservationRef, usernameReservation(ownerUid));
      transaction.update(profileRef, {
        username: attemptedUsername,
        updatedAt: serverTimestamp(),
      });
    }));
  });

  await t.test('a username change cannot be written directly by a client', async () => {
    const nextUsername = 'next_username';
    await assertFails(runTransaction(ownerDb, async (transaction) => {
      await transaction.get(profileRef);
      const oldReservationRef = doc(ownerDb, `usernames/${username}`);
      const newReservationRef = doc(ownerDb, `usernames/${nextUsername}`);
      const [oldReservation, newReservation] = await Promise.all([
        transaction.get(oldReservationRef),
        transaction.get(newReservationRef),
      ]);
      if (!oldReservation.exists() || newReservation.exists()) {
        throw new Error('Unexpected username test state.');
      }

      transaction.set(newReservationRef, usernameReservation(ownerUid));
      transaction.update(profileRef, {
        username: nextUsername,
        updatedAt: serverTimestamp(),
      });
      transaction.delete(oldReservationRef);
    }));
  });
});

test('rejects usernames with invalid length and reservation/profile mismatches', async (t) => {
  const uid = 'invalid-username-owner';
  const db = await authenticatedDb(uid);

  await t.test('too-short and too-long document IDs', async () => {
    await assertFails(setDoc(
      doc(db, 'usernames/ab'),
      usernameReservation(uid),
    ));
    await assertFails(setDoc(
      doc(db, `usernames/${'a'.repeat(21)}`),
      usernameReservation(uid),
    ));
  });

  await t.test('reservation without a matching public profile', async () => {
    await assertFails(setDoc(
      doc(db, 'usernames/no_profile'),
      usernameReservation(uid),
    ));
  });
});

test('username changes cannot delete another UID reservation referenced as the old name', async () => {
  const uid = 'old-reservation-owner';
  const oldUsername = 'contested_old';
  const newUsername = 'replacement_name';
  const db = await authenticatedDb(uid, true);

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await setDoc(doc(adminDb, `users/${uid}`), profile(uid, oldUsername));
    await setDoc(
      doc(adminDb, `usernames/${oldUsername}`),
      usernameReservation('actual-reservation-owner'),
    );
  });

  await assertFails(runTransaction(db, async (transaction) => {
    const profileRef = doc(db, `users/${uid}`);
    const oldReservationRef = doc(db, `usernames/${oldUsername}`);
    const newReservationRef = doc(db, `usernames/${newUsername}`);
    await transaction.get(profileRef);
    await transaction.get(oldReservationRef);
    await transaction.get(newReservationRef);

    transaction.set(newReservationRef, usernameReservation(uid));
    transaction.update(profileRef, {
      username: newUsername,
      updatedAt: serverTimestamp(),
    });
    transaction.delete(oldReservationRef);
  }));
});

test('prevents creating profiles for another UID and denies unspecified collections', async (t) => {
  const db = await authenticatedDb('profile-attacker');

  await t.test('public profile creation for another user', async () => {
    await assertFails(createAccount(db, 'victim-user', 'victim_user'));
  });

  await t.test('public profile update for another user', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await createAccount(context.firestore(), 'existing-victim', 'existing_victim');
    });

    await assertFails(updateDoc(doc(db, 'users/existing-victim'), {
      bio: 'Not the owner',
      updatedAt: serverTimestamp(),
    }));
  });

  await t.test('unspecified collection reads and writes', async () => {
    await assertFails(getDoc(doc(db, 'privateMessages/message-1')));
    await assertFails(setDoc(doc(db, 'privateMessages/message-1'), {
      content: 'not allowed',
    }));
  });
});

test('host profile writes must use the server screening callable', async () => {
  const uid = 'host-profile-owner';
  const db = await authenticatedDb(uid, true);
  const hostRef = doc(db, `hostProfiles/${uid}`);

  await seedHostConsent(uid);
  await assertFails(setDoc(hostRef, hostProfile(uid)));
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), `hostProfiles/${uid}`), hostProfile(uid));
  });
  await assertFails(updateDoc(hostRef, {
    displayName: 'Updated Host',
    introduction: 'A short public introduction.',
    languages: ['en', 'mi'],
    updatedAt: serverTimestamp(),
  }));
  await assertFails(deleteDoc(hostRef));
});

test('host profile document reads are denied to public clients', async () => {
  const uid = 'suspended-public-host';
  const owner = await authenticatedDb(uid, true);
  const anonymous = testEnv.unauthenticatedContext().firestore();
  await seedHostConsent(uid);
  await seedHostProfile(uid, { visibility: 'public' });
  await assertFails(getDoc(doc(anonymous, `hostProfiles/${uid}`)));
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), `users/${uid}`), { accountStatus: 'suspended' });
  });
  await assertFails(getDoc(doc(anonymous, `hostProfiles/${uid}`)));
  await assertFails(getDoc(doc(await authenticatedDb('other-host', true), `hostProfiles/${uid}`)));
  await assertSucceeds(getDoc(doc(owner, `hostProfiles/${uid}`)));
});

test('host profile documents are client-private even when profile visibility is public', async () => {
  const uid = 'host-visibility-owner';
  const ownerDb = await authenticatedDb(uid, true);
  await seedHostConsent(uid);
  await seedHostProfile(uid, { visibility: 'public' });

  const anonymousDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(anonymousDb, `hostProfiles/${uid}`)));
  await assertFails(updateDoc(doc(ownerDb, `hostProfiles/${uid}`), {
    visibility: 'public', updatedAt: serverTimestamp(),
  }));
  await assertSucceeds(getDoc(doc(ownerDb, `hostProfiles/${uid}`)));
  await assertFails(getDoc(doc(anonymousDb, `hostProfiles/${uid}`)));
  await assertFails(getDoc(doc(await authenticatedDb('host-profile-outsider'), `hostProfiles/${uid}`)));
  await assertFails(getDocs(collection(anonymousDb, 'hostProfiles')));

  await testEnv.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), `hostPrivate/${uid}`), { termsDigest: 'old-digest' });
  });
  await assertFails(getDoc(doc(anonymousDb, `hostProfiles/${uid}`)));

  await seedHostConsent(uid, 'withdrawn');
  await assertFails(getDoc(doc(anonymousDb, `hostProfiles/${uid}`)));
  await assertFails(updateDoc(doc(ownerDb, `hostProfiles/${uid}`), {
    visibility: 'public',
    updatedAt: serverTimestamp(),
  }));
});

test('host private state and consent history are owner-readable and client-immutable', async (t) => {
  const uid = 'host-private-owner';
  const eventId = 'consent-event-1';
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await setDoc(doc(adminDb, `hostPrivate/${uid}`), hostPrivateProfile(uid));
    await setDoc(
      doc(adminDb, `hostPrivate/${uid}/consentEvents/${eventId}`),
      hostConsentEvent(uid),
    );
  });

  const ownerDb = await authenticatedDb(uid);
  const otherDb = await authenticatedDb('host-private-outsider');
  const privateRef = doc(ownerDb, `hostPrivate/${uid}`);
  const eventRef = doc(ownerDb, `hostPrivate/${uid}/consentEvents/${eventId}`);
  await assertSucceeds(getDoc(privateRef));
  await assertSucceeds(getDoc(eventRef));

  await t.test('another user cannot read private state or consent events', async () => {
    await assertFails(getDoc(doc(otherDb, `hostPrivate/${uid}`)));
    await assertFails(getDoc(doc(otherDb, `hostPrivate/${uid}/consentEvents/${eventId}`)));
  });

  await t.test('client-created or rewritten consent is rejected', async () => {
    await assertFails(setDoc(
      doc(ownerDb, `hostPrivate/${uid}/consentEvents/fake-event`),
      hostConsentEvent(uid, { eventId: 'fake-event' }),
    ));
    await assertFails(updateDoc(eventRef, {
      recordedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(privateRef, {
      consentState: 'withdrawn',
      updatedAt: serverTimestamp(),
    }));
  });

  await t.test('another user cannot write private host state or events', async () => {
    await assertFails(setDoc(
      doc(otherDb, `hostPrivate/${uid}`),
      hostPrivateProfile(uid),
    ));
    await assertFails(setDoc(
      doc(otherDb, `hostPrivate/${uid}/consentEvents/outsider-event`),
      hostConsentEvent('host-private-outsider', { eventId: 'outsider-event' }),
    ));
  });

  await t.test('clients cannot read or modify lifecycle and suspension state', async () => {
    for (const id of ['current', 'suspension']) {
      const path = `hostPrivate/${uid}/listingLifecycleState/${id}`;
      await assertFails(getDoc(doc(ownerDb, path)));
      await assertFails(setDoc(doc(ownerDb, path), { status: 'complete' }));
      await assertFails(setDoc(doc(otherDb, path), { status: 'complete' }));
    }
    await assertFails(setDoc(
      doc(ownerDb, `hostPrivate/${uid}/listingLifecycleRequests/request`),
      { status: 'published' },
    ));
  });

  await t.test('all clients are denied lifecycle request, version, and state access', async () => {
    const requestPath = `hostPrivate/${uid}/listingLifecycleRequests/request`;
    const versionPath = `hostPrivate/${uid}/listingLifecycleVersions/listing`;
    const statePath = `hostPrivate/${uid}/listingLifecycleState/suspension`;
    await testEnv.withSecurityRulesDisabled(async (context) => {
      for (const path of [requestPath, versionPath, statePath]) {
        await setDoc(doc(context.firestore(), path), { status: 'pending' });
      }
    });
    const anonymousDb = testEnv.unauthenticatedContext().firestore();
    for (const db of [ownerDb, otherDb, anonymousDb]) {
      for (const name of ['listingLifecycleRequests', 'listingLifecycleVersions', 'listingLifecycleState']) {
        await assertFails(getDocs(collection(db, `hostPrivate/${uid}/${name}`)));
      }
      for (const path of [requestPath, versionPath, statePath]) {
        await assertFails(getDoc(doc(db, path)));
        await assertFails(updateDoc(doc(db, path), { status: 'complete' }));
        await assertFails(setDoc(doc(db, `${path}-new`), { status: 'complete' }));
        await assertFails(deleteDoc(doc(db, path)));
      }
    }
  });
});

test('no client can change trusted account status', async () => {
  const uid = 'trusted-status-owner';
  const owner = await authenticatedDb(uid, true);
  const other = await authenticatedDb('trusted-status-other', true);
  const anonymous = testEnv.unauthenticatedContext().firestore();
  await seedAccount(uid, 'trusted_status');
  for (const db of [owner, other, anonymous]) {
    await assertFails(updateDoc(doc(db, `users/${uid}`), {
      accountStatus: 'suspended', updatedAt: serverTimestamp(),
    }));
    for (const field of ['suspensionId', 'suspendedAt', 'suspensionReason']) {
      await assertFails(updateDoc(doc(db, `users/${uid}`), {
        [field]: 'forged', updatedAt: serverTimestamp(),
      }));
    }
  }
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), `users/${uid}`), {
      accountStatus: 'suspended', updatedAt: serverTimestamp(),
    });
  });
  for (const db of [owner, other, anonymous]) {
    await assertFails(updateDoc(doc(db, `users/${uid}`), {
      accountStatus: 'active', updatedAt: serverTimestamp(),
    }));
  }
});

test('deactivated and deletion-pending owners cannot self-manage lifecycle state', async () => {
  const uid = 'lifecycle-rule-owner';
  const owner = await authenticatedDb(uid, true);
  await seedAccount(uid, 'lifecycle_owner');
  for (const accountStatus of ['deactivated', 'deletion_pending']) {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), `users/${uid}`), { accountStatus });
    });
    await assertSucceeds(getDoc(doc(owner, `users/${uid}`)));
    await assertFails(updateDoc(doc(owner, `users/${uid}`), {
      accountStatus: 'active', updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(owner, `users/${uid}`), {
      bio: 'Still editing', updatedAt: serverTimestamp(),
    }));
  }
  await assertFails(getDoc(doc(owner, `accountLifecycle/${uid}`)));
  await assertFails(setDoc(doc(owner, `accountLifecycle/${uid}`), { deletionStatus: 'complete' }));
  await assertFails(deleteDoc(doc(owner, `users/${uid}`)));
});

// Listing tests
function listing(hostUid, overrides = {}) {
  return {
    listingId: 'listing-1',
    hostUid,
    title: 'Cozy room in Paris',
    description: 'A lovely space with natural light and access to shared kitchen facilities.',
    accommodationType: 'private_room',
    country: 'France',
    city: 'Paris',
    guestCapacity: 1,
    bedrooms: 1,
    beds: 1,
    bathrooms: 1,
    amenities: ['wifi', 'kitchen'],
    houseRules: ['No smoking', 'Quiet hours after 10 PM'],
    status: 'draft',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    publishedAt: null,
    pausedAt: null,
    archivedAt: null,
    ...overrides,
  };
}

async function createListing(db, hostUid, listingId, overrides = {}) {
  const data = listing(hostUid, { listingId, ...overrides });
  return setDoc(doc(db, `listings/${listingId}`), data);
}

async function seedListingHost(uid) {
  await seedHostConsent(uid);
  await seedHostProfile(uid);
}

async function seedHostProfile(uid, overrides = {}) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), `hostProfiles/${uid}`),
      hostProfile(uid, overrides),
    );
  });
}

test('listing writes enforce owner, eligibility, and lifecycle access', async (t) => {
  const hostUid = 'listing-host-1';
  const otherHostUid = 'listing-host-2';
  await seedListingHost(hostUid);
  await seedListingHost(otherHostUid);

  const hostDb = await authenticatedDb(hostUid);
  const otherHostDb = await authenticatedDb(otherHostUid);
  const anonymousDb = testEnv.unauthenticatedContext().firestore();

  await t.test('an active host with current consent and a private host profile can create a draft', async () => {
    await assertSucceeds(createListing(hostDb, hostUid, 'listing-1'));
  });

  await t.test('an eligible user cannot create a draft until their host profile exists', async () => {
    const uid = 'listing-no-profile';
    const db = await authenticatedDb(uid, true);
    await seedHostConsent(uid);
    await assertFails(createListing(db, uid, 'listing-no-profile'));
    await assertFails(setDoc(doc(db, `hostProfiles/${uid}`), hostProfile(uid)));
    await seedHostProfile(uid);
    await assertSucceeds(createListing(db, uid, 'listing-no-profile'));
  });

  await t.test('another user’s host profile cannot satisfy the prerequisite', async () => {
    const uid = 'listing-wrong-profile';
    const db = await authenticatedDb(uid, true);
    await seedHostConsent(uid);
    const otherProfile = await assertSucceeds(getDoc(doc(otherHostDb, `hostProfiles/${otherHostUid}`)));
    assert.equal(otherProfile.data().uid, otherHostUid);
    await assertFails(createListing(db, uid, 'listing-wrong-profile'));
    await seedHostProfile(uid);
    await assertSucceeds(createListing(db, uid, 'listing-wrong-profile'));
  });

  await t.test('an unverified auth token does not add a separate listing gate', async () => {
    const uid = 'listing-unverified-token';
    await seedListingHost(uid);
    await assertSucceeds(createListing(await authenticatedDb(uid, false), uid, 'listing-unverified'));
  });

  await t.test('unauthenticated users and hosts without consent cannot create', async () => {
    await assertFails(createListing(anonymousDb, hostUid, 'listing-anonymous'));

    const noConsentUid = 'listing-host-no-consent';
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), `users/${noConsentUid}`), {
        accountStatus: 'active',
      });
      await setDoc(doc(context.firestore(), `hostProfiles/${noConsentUid}`), hostProfile(noConsentUid));
    });
    await assertFails(createListing(
      await authenticatedDb(noConsentUid),
      noConsentUid,
      'listing-no-consent',
    ));
    await seedHostConsent(noConsentUid);
    await assertSucceeds(createListing(
      await authenticatedDb(noConsentUid),
      noConsentUid,
      'listing-no-consent',
    ));
  });

  for (const [label, overrides, omitted] of [
    ['wrong consent UID', { uid: 'another-owner' }],
    ['outdated consent version', { termsVersion: 'old-version' }],
    ['wrong consent digest', { termsDigest: 'wrong-digest' }],
    ['withdrawn consent', { consentState: 'withdrawn' }],
    ['non-string consent event ID', { eventId: 5 }],
    ['missing consent event ID', {}, 'eventId'],
  ]) {
    await t.test(`draft creation requires current consent: ${label}`, async () => {
      const uid = `listing-consent-${label.replaceAll(' ', '-')}`;
      await seedListingHost(uid);
      await testEnv.withSecurityRulesDisabled(async (context) => {
        const consent = hostPrivateProfile(uid, overrides);
        if (omitted) delete consent[omitted];
        await setDoc(doc(context.firestore(), `hostPrivate/${uid}`), consent);
      });
      const db = await authenticatedDb(uid);
      await assertFails(createListing(db, uid, uid));
      await seedHostConsent(uid);
      await assertSucceeds(createListing(db, uid, uid));
    });
  }

  await t.test('suspended hosts and forged owner IDs cannot create', async () => {
    const suspendedUid = 'listing-suspended-host';
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const adminDb = context.firestore();
      await setDoc(doc(adminDb, `users/${suspendedUid}`), { accountStatus: 'suspended' });
      await setDoc(
        doc(adminDb, `hostPrivate/${suspendedUid}`),
        hostPrivateProfile(suspendedUid),
      );
      await setDoc(doc(adminDb, `hostProfiles/${suspendedUid}`), hostProfile(suspendedUid));
    });
    await assertFails(createListing(
      await authenticatedDb(suspendedUid),
      suspendedUid,
      'listing-suspended',
    ));
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), `users/${suspendedUid}`), { accountStatus: 'active' });
    });
    await assertSucceeds(createListing(
      await authenticatedDb(suspendedUid),
      suspendedUid,
      'listing-suspended',
    ));
    await assertFails(createListing(hostDb, hostUid, 'listing-forged-owner', {
      hostUid: otherHostUid,
    }));
    await assertSucceeds(createListing(hostDb, hostUid, 'listing-forged-owner'));
    await assertFails(createListing(hostDb, hostUid, 'listing-publish-on-create', {
      status: 'published',
    }));
    await assertSucceeds(createListing(hostDb, hostUid, 'listing-publish-on-create'));
  });

  await t.test('owners can read their own drafts; other users cannot', async () => {
    await assertSucceeds(getDoc(doc(hostDb, 'listings/listing-1')));
    await assertFails(getDoc(doc(anonymousDb, 'listings/listing-1')));
    await assertFails(getDoc(doc(otherHostDb, 'listings/listing-1')));
    await assertFails(updateDoc(doc(otherHostDb, 'listings/listing-1'), {
      title: 'Modified listing title',
      updatedAt: serverTimestamp(),
    }));
  });

  await t.test('owners can query their listings, including drafts', async () => {
    const ownerQuery = query(
      collection(hostDb, 'listings'),
      where('hostUid', '==', hostUid),
      orderBy('updatedAt', 'desc'),
      limit(21),
    );
    const result = await assertSucceeds(getDocs(ownerQuery));
    assert.ok(result.docs.some((snapshot) => snapshot.id === 'listing-1'));
    assert.ok(result.docs.every((snapshot) => snapshot.data().hostUid === hostUid));
  });

  await t.  test('published listing documents and queries are client-private', async () => {
    const publishedId = 'listing-published-1';
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), `listings/${publishedId}`),
        listing(hostUid, {
          listingId: publishedId,
          status: 'published',
          publishedAt: Timestamp.fromDate(new Date('2026-01-01T00:00:00Z')),
        }),
      );
    });

    await assertFails(getDoc(doc(anonymousDb, `listings/${publishedId}`)));
    await assertFails(getDoc(doc(await authenticatedDb('published-listing-outsider'), `listings/${publishedId}`)));
    await assertSucceeds(getDoc(doc(hostDb, `listings/${publishedId}`)));

    const publishedQuery = query(
      collection(anonymousDb, 'listings'),
      where('status', '==', 'published'),
      orderBy('publishedAt', 'desc'),
      limit(21),
    );
    await assertFails(getDocs(publishedQuery));
    await assertFails(getDocs(collection(anonymousDb, 'listings')));
    await assertFails(getDocs(query(
      collection(await authenticatedDb('published-listing-outsider'), 'listings'),
      where('status', '==', 'published'),
    )));
  });

  await t.test('anonymous users cannot directly read paused or archived listings', async () => {
    for (const [status, timestampField] of [
      ['paused', 'pausedAt'],
      ['archived', 'archivedAt'],
    ]) {
      const listingId = `listing-${status}`;
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(
          doc(context.firestore(), `listings/${listingId}`),
          listing(hostUid, {
            listingId,
            status,
            [timestampField]: Timestamp.fromDate(new Date('2026-01-01T00:00:00Z')),
          }),
        );
      });
      await assertFails(getDoc(doc(anonymousDb, `listings/${listingId}`)));
    }
  });
});

test('listing query cursors preserve documents with matching timestamps', async () => {
  const uid = 'listing-pagination-host';
  const firstTime = Timestamp.fromDate(new Date('2100-01-02T00:00:00Z'));
  const olderTime = Timestamp.fromDate(new Date('2100-01-01T00:00:00Z'));
  const ids = ['pagination-c', 'pagination-b', 'pagination-a', 'pagination-old'];

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    for (const [index, id] of ids.entries()) {
      const time = index === 3 ? olderTime : firstTime;
      await setDoc(doc(db, `listings/${id}`), listing(uid, {
        listingId: id,
        status: 'published',
        updatedAt: time,
        publishedAt: time,
      }));
    }
  });

  const db = await authenticatedDb(uid);
  const constraints = [
    where('hostUid', '==', uid),
    orderBy('updatedAt', 'desc'),
    orderBy(documentId(), 'desc'),
  ];
  const listings = collection(db, 'listings');
  const first = await assertSucceeds(getDocs(query(listings, ...constraints, limit(2))));
  assert.deepEqual(first.docs.map((snapshot) => snapshot.id), ids.slice(0, 2));
  const last = first.docs[first.docs.length - 1];
  const second = await assertSucceeds(getDocs(query(
    listings, ...constraints, startAfter(last.data()['updatedAt'], last.id), limit(2),
  )));
  assert.deepEqual(second.docs.map((snapshot) => snapshot.id), ids.slice(2));
});

test('listing documents remain owner-only regardless of publication or host eligibility', async (t) => {
  const anonymousDb = testEnv.unauthenticatedContext().firestore();
  const cases = [
    ['suspended host', 'accountStatus', 'suspended'],
    ['withdrawn consent', 'consentState', 'withdrawn'],
  ];

  for (const [label, field, value] of cases) {
    await t.test(label, async () => {
      const uid = `listing-public-${label.replaceAll(' ', '-')}`;
      const listingId = `${uid}-published`;
      await seedListingHost(uid);
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(
          doc(context.firestore(), `listings/${listingId}`),
          listing(uid, {
            listingId,
            status: 'published',
            publishedAt: Timestamp.fromDate(new Date('2026-01-01T00:00:00Z')),
          }),
        );
      });

      const listingRef = doc(anonymousDb, `listings/${listingId}`);
      await assertFails(getDoc(listingRef));
      await assertFails(getDoc(doc(await authenticatedDb('listing-public-outsider'), `listings/${listingId}`)));
      await assertSucceeds(getDoc(doc(await authenticatedDb(uid), `listings/${listingId}`)));

      await testEnv.withSecurityRulesDisabled(async (context) => {
        const collectionName = field === 'accountStatus' ? 'users' : 'hostPrivate';
        await updateDoc(doc(context.firestore(), `${collectionName}/${uid}`), {
          [field]: value,
        });
      });

      await assertFails(getDoc(listingRef));
      await assertSucceeds(getDoc(doc(await authenticatedDb(uid), `listings/${listingId}`)));
      await assertFails(getDocs(query(
        collection(anonymousDb, 'listings'),
        where('status', '==', 'published'),
      )));
    });
  }
});

test('listing creation validates the complete schema and every field boundary', async (t) => {
  const hostUid = 'listing-validation-host';
  await seedListingHost(hostUid);
  const hostDb = await authenticatedDb(hostUid);
  const wrongTimestamp = Timestamp.fromDate(new Date('2000-01-01T00:00:00Z'));
  const invalidCases = [
    ['missing listingId', {}, ['listingId']],
    ['missing hostUid', {}, ['hostUid']],
    ['missing title', {}, ['title']],
    ['missing description', {}, ['description']],
    ['missing accommodationType', {}, ['accommodationType']],
    ['missing country', {}, ['country']],
    ['missing city', {}, ['city']],
    ['missing guestCapacity', {}, ['guestCapacity']],
    ['missing bedrooms', {}, ['bedrooms']],
    ['missing beds', {}, ['beds']],
    ['missing bathrooms', {}, ['bathrooms']],
    ['missing amenities', {}, ['amenities']],
    ['missing houseRules', {}, ['houseRules']],
    ['missing status', {}, ['status']],
    ['missing createdAt', {}, ['createdAt']],
    ['missing updatedAt', {}, ['updatedAt']],
    ['unexpected field', { internalNotes: 'private' }],
    ['listing ID differs from document ID', { listingId: 'different-id' }],
    ['host UID has wrong type', { hostUid: 5 }],
    ['title below minimum', { title: 'x'.repeat(9) }],
    ['title above maximum', { title: 'x'.repeat(101) }],
    ['description below minimum', { description: 'x'.repeat(49) }],
    ['description above maximum', { description: 'x'.repeat(2001) }],
    ['invalid accommodation enum', { accommodationType: 'invalid_type' }],
    ['country has wrong type', { country: 5 }],
    ['country below minimum', { country: 'x' }],
    ['country above maximum', { country: 'x'.repeat(101) }],
    ['city has wrong type', { city: 5 }],
    ['city below minimum', { city: 'x' }],
    ['city above maximum', { city: 'x'.repeat(101) }],
    ['region has wrong type', { region: 5 }],
    ['region is empty', { region: '' }],
    ['region above maximum', { region: 'x'.repeat(101) }],
    ['area description has wrong type', { areaDescription: 5 }],
    ['area description is empty', { areaDescription: '' }],
    ['area description above maximum', { areaDescription: 'x'.repeat(201) }],
    ['guest capacity below minimum', { guestCapacity: 0 }],
    ['guest capacity above maximum', { guestCapacity: 11 }],
    ['guest capacity is not an integer', { guestCapacity: 1.5 }],
    ['guest capacity has wrong type', { guestCapacity: '1' }],
    ['bedrooms below minimum', { bedrooms: -1 }],
    ['bedrooms above maximum', { bedrooms: 11 }],
    ['bedrooms is not an integer', { bedrooms: 1.5 }],
    ['bedrooms has wrong type', { bedrooms: '1' }],
    ['beds below minimum', { beds: 0 }],
    ['beds above maximum', { beds: 16 }],
    ['beds is not an integer', { beds: 1.5 }],
    ['beds has wrong type', { beds: '1' }],
    ['bathrooms below minimum', { bathrooms: 0 }],
    ['bathrooms above maximum', { bathrooms: 11 }],
    ['bathrooms has wrong type', { bathrooms: '1' }],
    ['amenities has wrong type', { amenities: 'wifi' }],
    ['amenities above maximum', { amenities: Array(31).fill('wifi') }],
    ['amenity has wrong type', { amenities: [5] }],
    ['amenity is not approved', { amenities: ['not-approved'] }],
    ['house rules has wrong type', { houseRules: 'quiet' }],
    ['house rules above maximum', { houseRules: Array(16).fill('Valid house rule') }],
    ['house rule has wrong type', { houseRules: [5] }],
    ['house rule below minimum', { houseRules: ['x'.repeat(4)] }],
    ['house rule above maximum', { houseRules: ['x'.repeat(201)] }],
    ['last house rule has wrong type', { houseRules: [...Array(14).fill('Valid house rule'), 5] }],
    ['last house rule is too short', { houseRules: [...Array(14).fill('Valid house rule'), 'bad'] }],
    ['invalid status enum', { status: 'live' }],
    ['createdAt is not request time', { createdAt: wrongTimestamp }],
    ['updatedAt is not request time', { updatedAt: wrongTimestamp }],
    ['publication timestamp cannot be client-set', {
      publishedAt: wrongTimestamp,
      status: 'draft',
    }],
    ['publication timestamp has wrong type', { publishedAt: 'not-a-timestamp' }],
    ['pause timestamp cannot be client-set', { pausedAt: wrongTimestamp }],
    ['pause timestamp has wrong type', { pausedAt: 'not-a-timestamp' }],
    ['archive timestamp cannot be client-set', { archivedAt: wrongTimestamp }],
    ['archive timestamp has wrong type', { archivedAt: 'not-a-timestamp' }],
  ];

  for (const [index, [label, overrides, omittedFields = []]] of invalidCases.entries()) {
    await t.test(label, async () => {
      const listingId = `listing-invalid-${index}`;
      const data = listing(hostUid, { listingId, ...overrides });
      for (const field of omittedFields) delete data[field];
      await assertFails(setDoc(doc(hostDb, `listings/${listingId}`), data));
    });
  }

  await t.test('allows the maximum amenities array size', async () => {
    await assertSucceeds(createListing(hostDb, hostUid, 'listing-at-limits', {
      amenities: Array(30).fill('wifi'),
    }));
  });

  await t.test('allows the maximum house-rules array size', async () => {
    await assertSucceeds(createListing(hostDb, hostUid, 'listing-max-house-rules', {
      amenities: [],
      houseRules: Array(15).fill('x'.repeat(200)),
    }));
  });

  await t.test('validates every house-rule position', async () => {
    for (let index = 0; index < 15; index += 1) {
      const houseRules = Array(15).fill('Valid house rule');
      houseRules[index] = 'bad';
      await assertFails(createListing(hostDb, hostUid, `listing-invalid-rule-${index}`, { houseRules }));
      houseRules[index] = 'Valid house rule';
      await assertSucceeds(createListing(hostDb, hostUid, `listing-invalid-rule-${index}`, { houseRules }));
    }
  });

  await t.test('allows inclusive scalar field limits', async () => {
    await assertSucceeds(createListing(hostDb, hostUid, 'listing-max-scalar-limits', {
      title: 'x'.repeat(100),
      description: 'x'.repeat(2000),
      country: 'x'.repeat(100),
      city: 'x'.repeat(100),
      region: 'x'.repeat(100),
      areaDescription: 'x'.repeat(200),
      guestCapacity: 10,
      bedrooms: 10,
      beds: 15,
      bathrooms: 10,
      amenities: [],
      houseRules: [],
    }));
    await assertSucceeds(createListing(hostDb, hostUid, 'listing-minimum-limits', {
      title: 'x'.repeat(10),
      description: 'x'.repeat(50),
      country: 'xx',
      city: 'xx',
      region: 'x',
      areaDescription: 'x',
      guestCapacity: 1,
      bedrooms: 0,
      beds: 1,
      bathrooms: 1,
      amenities: [],
      houseRules: ['x'.repeat(5)],
    }));
  });
});

test('listing updates validate content and preserve owner, status, and timestamps', async (t) => {
  const hostUid = 'listing-update-host';
  await seedListingHost(hostUid);
  const hostDb = await authenticatedDb(hostUid);
  const listingRef = doc(hostDb, 'listings/listing-update');
  await assertSucceeds(createListing(hostDb, hostUid, 'listing-update'));

  await t.test('valid content changes update updatedAt at request time', async () => {
    await assertSucceeds(updateDoc(listingRef, {
      title: 'Updated listing title',
      description: 'Updated description that remains long enough to satisfy all minimum requirements.',
      amenities: ['wifi', 'kitchen', 'ac'],
      updatedAt: serverTimestamp(),
    }));
  });

  await t.test('a draft update accepts all maximum-sized valid fields together', async () => {
    await assertSucceeds(updateDoc(listingRef, {
      title: 'x'.repeat(100),
      description: 'x'.repeat(2000),
      country: 'x'.repeat(100),
      city: 'x'.repeat(100),
      region: 'x'.repeat(100),
      areaDescription: 'x'.repeat(200),
      guestCapacity: 10,
      bedrooms: 10,
      beds: 15,
      bathrooms: 10,
      amenities: Array(30).fill('wifi'),
      houseRules: Array(15).fill('x'.repeat(200)),
      updatedAt: serverTimestamp(),
    }));
  });

  await t.test('lifecycle timestamps cannot be added when initially absent', async () => {
    const id = 'listing-without-lifecycle-timestamps';
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const data = listing(hostUid, { listingId: id });
      delete data.publishedAt;
      delete data.pausedAt;
      delete data.archivedAt;
      await setDoc(doc(context.firestore(), `listings/${id}`), data);
    });
    const ref = doc(hostDb, `listings/${id}`);
    for (const field of ['publishedAt', 'pausedAt', 'archivedAt']) {
      await assertFails(updateDoc(ref, { [field]: null, updatedAt: serverTimestamp() }));
    }
    await assertSucceeds(updateDoc(ref, {
      title: 'Updated listing title',
      updatedAt: serverTimestamp(),
    }));
  });

  for (const [label, updates] of [
    ['listing ID', { listingId: 'different-id' }],
    ['owner UID', { hostUid: 'different-owner' }],
    ['status', { status: 'published' }],
    ['createdAt', { createdAt: serverTimestamp() }],
    ['publishedAt', { publishedAt: serverTimestamp() }],
    ['publishedAt removal', { publishedAt: deleteField() }],
    ['pausedAt', { pausedAt: serverTimestamp() }],
    ['pausedAt removal', { pausedAt: deleteField() }],
    ['archivedAt', { archivedAt: serverTimestamp() }],
    ['archivedAt removal', { archivedAt: deleteField() }],
    ['unexpected field', { privateNotes: 'private' }],
    ['invalid title', { title: 'Short' }],
    ['invalid optional region type', { region: 5 }],
    ['invalid area description length', { areaDescription: 'x'.repeat(201) }],
    ['invalid house rule type', { houseRules: [5] }],
    ['invalid house rule length', { houseRules: ['x'.repeat(4)] }],
    ['updatedAt not request time', { updatedAt: Timestamp.fromDate(new Date('2000-01-01')) }],
    ['updatedAt omitted', {}],
  ]) {
    await t.test(`cannot change ${label}`, async () => {
      const update = { ...updates };
      if (label !== 'updatedAt omitted' && !Object.hasOwn(update, 'updatedAt')) {
        update.updatedAt = serverTimestamp();
      }
      await assertFails(updateDoc(listingRef, {
        ...update,
      }));
    });
  }
});

test('moderation state is private and hosting restrictions protect direct client writes', async () => {
  const hostUid = 'moderation-rules-host';
  const hostingRestrictionId = 'a'.repeat(64);
  await seedListingHost(hostUid);
  const hostDb = await authenticatedDb(hostUid, true);
  await assertSucceeds(createListing(hostDb, hostUid, 'moderation-rules-draft'));

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await Promise.all([
      setDoc(doc(adminDb, `staffRoles/${hostUid}`), {
        uid: hostUid, role: 'SUPER_ADMIN', status: 'active',
      }),
      setDoc(doc(adminDb, 'platformGovernance/superAdmin'), {
        uid: hostUid,
        email: 'sairampasupuleti.42@gmail.com',
        status: 'active',
        bindingVersion: 1,
      }),
      setDoc(doc(adminDb, `superAdminProvisioningOperations/${hostUid}`), {
        action: 'super_admin_provisioned',
        targetUid: hostUid,
      }),
      setDoc(doc(adminDb, `userRestrictions/${hostUid}/items/${hostingRestrictionId}`), {
        uid: hostUid,
        scope: 'HOSTING',
        status: 'active',
        restrictionId: hostingRestrictionId,
        expiresAt: Timestamp.fromMillis(Date.now() + 60_000),
      }),
      setDoc(doc(adminDb, `userRestrictions/${hostUid}`), {
        uid: hostUid,
        activeScopes: {
          HOSTING: {
            restrictionId: hostingRestrictionId,
            expiresAt: Timestamp.fromMillis(Date.now() + 60_000),
          },
        },
      }),
      setDoc(doc(adminDb, `reports/${'b'.repeat(64)}`), {
        reporterUid: hostUid,
        category: 'SAFETY',
        description: 'Private report content',
      }),
      setDoc(doc(adminDb, `communityRateLimits/${'h'.repeat(64)}`), {
        uidDigest: 'h'.repeat(64),
        mutationTimestamps: [],
        firstPublishTimestamps: [],
      }),
      setDoc(doc(adminDb, `communityPostOperations/${'i'.repeat(64)}`), {
        uidDigest: 'h'.repeat(64),
        action: 'publish',
        postId: 'j'.repeat(64),
      }),
      setDoc(doc(adminDb, `reportRateLimits/${'g'.repeat(64)}`), {
        uidDigest: 'g'.repeat(64),
        reportTimestamps: [],
      }),
      setDoc(doc(adminDb, `moderationCases/${'c'.repeat(64)}`), {
        reporterUid: hostUid,
        internalNotes: 'Private investigation notes',
      }),
      setDoc(doc(adminDb, `moderationActions/${'d'.repeat(64)}`), {
        actorUid: hostUid,
        reason: 'Private moderation reason',
      }),
      setDoc(doc(adminDb, `auditLogs/${'e'.repeat(64)}`), {
        actorUid: hostUid,
        reason: 'Private audit reason',
      }),
      setDoc(doc(adminDb, `memberDiscoverySettings/${hostUid}`), {
        uid: hostUid,
        enabled: true,
      }),
      setDoc(doc(adminDb, `publicMemberDiscovery/${hostUid}`), {
        uid: hostUid,
        optedIn: true,
        displayName: 'Private until accessed through trusted search',
        username: 'moderation_rules_host',
      }),
    ]);
  });

  await assertFails(updateDoc(doc(hostDb, 'listings/moderation-rules-draft'), {
    title: 'Updated listing title',
    updatedAt: serverTimestamp(),
  }));
  for (const path of [
    `staffRoles/${hostUid}`,
    'platformGovernance/superAdmin',
    `superAdminProvisioningOperations/${hostUid}`,
    `userRestrictions/${hostUid}/items/${hostingRestrictionId}`,
    `reports/${'b'.repeat(64)}`,
    `communityRateLimits/${'h'.repeat(64)}`,
    `communityPostOperations/${'i'.repeat(64)}`,
    `reportRateLimits/${'g'.repeat(64)}`,
    `moderationCases/${'c'.repeat(64)}`,
    `moderationActions/${'d'.repeat(64)}`,
    `appeals/${'j'.repeat(64)}`,
    `communityModerationEvidence/${'k'.repeat(64)}`,
    `communityModerationOperations/${'l'.repeat(64)}`,
    `appealOperations/${'m'.repeat(64)}`,
    `legalHoldOperations/${'n'.repeat(64)}`,
    `auditLogs/${'e'.repeat(64)}`,
    `memberDiscoverySettings/${hostUid}`,
    `publicMemberDiscovery/${hostUid}`,
  ]) {
    await assertFails(getDoc(doc(hostDb, path)));
    await assertFails(updateDoc(doc(hostDb, path), { role: 'SUPER_ADMIN', status: 'active' }));
    await assertFails(deleteDoc(doc(hostDb, path)));
  }
  await assertFails(setDoc(doc(hostDb, `memberDiscoverySettings/${hostUid}-client`), {
    uid: `${hostUid}-client`,
    enabled: true,
    visibility: { bio: true },
  }));
  await assertFails(setDoc(doc(hostDb, `publicMemberDiscovery/${hostUid}-client`), {
    uid: `${hostUid}-client`,
    optedIn: true,
    displayName: 'Client-created projection',
    username: 'forged_member',
  }));

  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), `userRestrictions/${hostUid}/items/${'f'.repeat(64)}`), {
      uid: hostUid,
      scope: 'HOSTING',
      status: 'active',
      restrictionId: 'f'.repeat(64),
      expiresAt: Timestamp.fromMillis(Date.now() - 60_000),
    });
    await setDoc(doc(context.firestore(), `userRestrictions/${hostUid}`), {
      uid: hostUid,
      activeScopes: {
        HOSTING: {
          restrictionId: 'f'.repeat(64),
          expiresAt: Timestamp.fromMillis(Date.now() - 60_000),
        },
      },
    });
  });
  await assertSucceeds(updateDoc(doc(hostDb, 'listings/moderation-rules-draft'), {
    title: 'Updated listing title',
    updatedAt: serverTimestamp(),
  }));
});

test('community posts remain inaccessible through direct Firestore reads, queries, and writes', async () => {
  const postId = 'c'.repeat(64);
  const authorUid = 'community-rules-author';
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), `users/${authorUid}`), {
      uid: authorUid,
      accountStatus: 'active',
    });
    await setDoc(doc(context.firestore(), `communityPosts/${postId}`), {
      authorUid,
      body: 'A member-only community post.',
      audience: 'community',
      status: 'published',
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
      publishedAt: Timestamp.now(),
      firstPublishedAt: Timestamp.now(),
      audienceConsentAt: Timestamp.now(),
      audienceConsentVersion: 'community-audience-v1',
    });
    await Promise.all([
      setDoc(doc(context.firestore(), `communityPosts/${postId}/comments/${'d'.repeat(64)}`), {
        authorUid,
        body: 'A private interaction record.',
        status: 'active',
      }),
      setDoc(doc(context.firestore(), `communityPosts/${postId}/reactions/${authorUid}`), {
        memberUid: authorUid,
      }),
      setDoc(doc(context.firestore(), `communityFollows/${authorUid}/following/community-target`), {
        followerUid: authorUid,
        followedUid: 'community-target',
      }),
      setDoc(doc(context.firestore(), `communityEngagementOperations/${'e'.repeat(64)}`), {
        actorUid: authorUid,
      }),
      setDoc(doc(context.firestore(), `communityFollowCounts/${authorUid}`), {
        uid: authorUid,
        count: 1,
      }),
      setDoc(doc(context.firestore(), `communityNotificationPreferences/${authorUid}`), {
        uid: authorUid,
        followers: true,
        likes: true,
        comments: true,
      }),
    ]);
  });

  const author = await authenticatedDb(authorUid, true);
  const other = await authenticatedDb('community-rules-reader', true);
  const unverified = await authenticatedDb('community-rules-unverified');
  const anonymous = testEnv.unauthenticatedContext().firestore();
  for (const db of [author, other, unverified, anonymous]) {
    await assertFails(getDoc(doc(db, `communityPosts/${postId}`)));
    await assertFails(getDocs(query(
      collection(db, 'communityPosts'),
      where('status', '==', 'published'),
      limit(10),
    )));
    await assertFails(setDoc(doc(db, `communityPosts/${postId}`), {
      authorUid: db === author ? authorUid : 'forged-author',
      body: 'Forged client write.',
      audience: 'community',
      status: 'published',
    }));
    await assertFails(updateDoc(doc(db, `communityPosts/${postId}`), {
      authorUid: 'forged-owner',
      status: 'deleted',
      moderationStatus: 'approved',
    }));
    await assertFails(deleteDoc(doc(db, `communityPosts/${postId}`)));
    await assertFails(getDoc(doc(db, `communityPosts/${postId}/comments/${'d'.repeat(64)}`)));
    await assertFails(setDoc(doc(db, `communityPosts/${postId}/comments/forged`), {
      authorUid: 'forged',
      body: 'A forged comment.',
      status: 'active',
    }));
    await assertFails(getDoc(doc(db, `communityPosts/${postId}/reactions/${authorUid}`)));
    await assertFails(setDoc(doc(db, `communityPosts/${postId}/reactions/forged`), {
      memberUid: 'forged',
    }));
    await assertFails(getDoc(doc(db, `communityFollows/${authorUid}/following/community-target`)));
    await assertFails(setDoc(doc(db, `communityFollows/${authorUid}/following/forged`), {
      followerUid: 'forged',
      followedUid: 'forged',
    }));
    await assertFails(getDoc(doc(db, `communityEngagementOperations/${'e'.repeat(64)}`)));
    await assertFails(getDoc(doc(db, `communityFollowCounts/${authorUid}`)));
    await assertFails(setDoc(doc(db, `communityFollowCounts/${authorUid}`), {
      uid: authorUid,
      count: 0,
    }));
    await assertFails(getDoc(doc(db, `communityNotificationPreferences/${authorUid}`)));
  }
});

test('Firestore Rules reject missing, forged, expired, revoked, cross-user, and disabled sessions', async () => {
  const uid = 'session-rules-member';
  const otherUid = 'session-rules-other';
  const validSid = createHash('sha256').update('valid-session-rule-test').digest('hex');
  const expiredSid = createHash('sha256').update('expired-session-rule-test').digest('hex');
  const revokedSid = createHash('sha256').update('revoked-session-rule-test').digest('hex');
  const tamperedSid = createHash('sha256').update('tampered-session-rule-test').digest('hex');
  const nowMs = Date.now();

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await Promise.all([
      setDoc(doc(db, `users/${uid}`), {
        uid,
        displayName: 'Session Member',
        username: 'session_rules_member',
        languages: [],
        interests: [],
        roles: ['traveller'],
        accountStatus: 'active',
        verificationStatus: 'unverified',
        sessionRevokedBefore: Timestamp.fromMillis(0),
        createdAt: Timestamp.fromMillis(nowMs - 5000),
        updatedAt: Timestamp.fromMillis(nowMs - 5000),
      }),
      setDoc(doc(db, `userSecurityState/${uid}`), {
        uid,
        disabled: false,
        revokedBefore: Timestamp.fromMillis(0),
      }),
      setDoc(doc(db, `userPrivate/${uid}`), {
        uid,
        privatePreferences: {},
        updatedAt: Timestamp.fromMillis(nowMs - 5000),
      }),
      setDoc(doc(db, `userSessions/${validSid}`), {
        sessionId: validSid,
        uid,
        mode: 'browser-session',
        createdAt: Timestamp.fromMillis(nowMs - 5000),
        expiresAt: Timestamp.fromMillis(nowMs - 5000 + 8 * 60 * 60 * 1000),
        revokedAt: null,
      }),
      setDoc(doc(db, `userSessions/${expiredSid}`), {
        sessionId: expiredSid,
        uid,
        mode: 'browser-session',
        createdAt: Timestamp.fromMillis(nowMs - 8 * 60 * 60 * 1000 - 5000),
        expiresAt: Timestamp.fromMillis(nowMs - 5000),
        revokedAt: null,
      }),
      setDoc(doc(db, `userSessions/${revokedSid}`), {
        sessionId: revokedSid,
        uid,
        mode: 'remembered',
        createdAt: Timestamp.fromMillis(nowMs - 5000),
        expiresAt: Timestamp.fromMillis(nowMs - 5000 + 30 * 24 * 60 * 60 * 1000),
        revokedAt: Timestamp.fromMillis(nowMs - 1000),
      }),
      setDoc(doc(db, `userSessions/${tamperedSid}`), {
        sessionId: tamperedSid,
        uid,
        mode: 'browser-session',
        createdAt: Timestamp.fromMillis(nowMs - 5000),
        expiresAt: Timestamp.fromMillis(nowMs - 5000 + 30 * 24 * 60 * 60 * 1000),
        revokedAt: null,
      }),
    ]);
  });

  const validDb = testEnv.authenticatedContext(uid, { email_verified: true, sid: validSid }).firestore();
  await assertSucceeds(getDoc(doc(validDb, `userPrivate/${uid}`)));

  for (const cutoff of [Timestamp.fromMillis(1), new Timestamp(0, 1000), 'invalid', null]) {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), `users/${uid}`), { sessionRevokedBefore: cutoff });
    });
    await assertFails(getDoc(doc(validDb, `userPrivate/${uid}`)));
  }
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), `users/${uid}`), { sessionRevokedBefore: deleteField() });
  });
  await assertFails(getDoc(doc(validDb, `userPrivate/${uid}`)));
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await deleteDoc(doc(context.firestore(), `users/${uid}`));
  });
  await assertSucceeds(getDoc(doc(validDb, `userPrivate/${uid}`)));
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), `users/${uid}`), {
      uid, sessionRevokedBefore: Timestamp.fromMillis(0),
    });
  });

  // Server-only session collections are never client-readable or writable.
  await assertFails(getDoc(doc(validDb, `userSessions/${validSid}`)));
  await assertFails(setDoc(doc(validDb, `userSessions/${validSid}`), { revokedAt: null }));
  await assertFails(getDoc(doc(validDb, `userSecurityState/${uid}`)));
  await assertFails(getDoc(doc(validDb, 'authChallenges/c1')));
  await assertFails(getDoc(doc(validDb, 'consumedNativeAuth/k1')));
  await assertFails(getDoc(doc(validDb, 'sessionAttempts/a1')));

  await testEnv.withSecurityRulesDisabled(async (context) => {
    await deleteDoc(doc(context.firestore(), `userSecurityState/${uid}`));
  });
  await assertFails(getDoc(doc(validDb, `userPrivate/${uid}`)));
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), `userSecurityState/${uid}`), {
      uid,
      disabled: false,
      revokedBefore: Timestamp.fromMillis(0),
    });
  });

  const missingSidDb = testEnv.authenticatedContext(uid, { email_verified: true }).firestore();
  const forgedSidDb = testEnv.authenticatedContext(uid, { email_verified: true, sid: 'f'.repeat(64) }).firestore();
  const expiredDb = testEnv.authenticatedContext(uid, { email_verified: true, sid: expiredSid }).firestore();
  const revokedDb = testEnv.authenticatedContext(uid, { email_verified: true, sid: revokedSid }).firestore();
  const tamperedDb = testEnv.authenticatedContext(uid, { email_verified: true, sid: tamperedSid }).firestore();
  const crossUserDb = testEnv.authenticatedContext(otherUid, { email_verified: true, sid: validSid }).firestore();

  for (const deniedDb of [missingSidDb, forgedSidDb, expiredDb, revokedDb, tamperedDb, crossUserDb]) {
    await assertFails(getDoc(doc(deniedDb, `userPrivate/${uid}`)));
    await assertFails(updateDoc(doc(deniedDb, `userPrivate/${uid}`), {
      uid,
      privatePreferences: { x: 1 },
      updatedAt: serverTimestamp(),
    }));
  }

  // Disabled account in userSecurityState blocks even a valid session.
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), `userSecurityState/${uid}`), {
      uid,
      disabled: true,
      revokedBefore: null,
    });
  });
  await assertFails(getDoc(doc(validDb, `userPrivate/${uid}`)));

  // Account-wide revocation cutoff blocks sessions created before revokedBefore.
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), `userSecurityState/${uid}`), {
      uid,
      disabled: false,
      revokedBefore: Timestamp.fromMillis(nowMs),
    });
  });
  await assertFails(getDoc(doc(validDb, `userPrivate/${uid}`)));

  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), `userSecurityState/${uid}`), {
      uid, disabled: false, revokedBefore: 'invalid',
    });
  });
  await assertFails(getDoc(doc(validDb, `userPrivate/${uid}`)));
});
