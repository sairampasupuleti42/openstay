import { AggregateField, FieldPath, Timestamp } from 'firebase-admin/firestore';
import { CallableRequest, HttpsError, onCall } from 'firebase-functions/v2/https';
import { enforceAppCheck } from '../app-check.js';
import { getTargetFirestore } from '../firestore-db.js';
import { assertEligibleOutsideTransaction } from '../trust-safety/policy.js';

const options = { region: 'us-central1', enforceAppCheck };
const listingStatuses = ['draft', 'published', 'paused', 'archived'] as const;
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

export interface DashboardRequestSummary {
  total: number;
  pendingCount: number;
  activeNowCount: number;
  upcomingCount: number;
  pastCount: number;
  cancelledCount: number;
  declinedCount: number;
  actionNeededCompletionCount: number;
  completedCount: number;
}

export interface DashboardListingSummary {
  total: number;
  draft: number;
  published: number;
  paused: number;
  archived: number;
}

export interface MyDashboardSummary {
  travellerRequests: DashboardRequestSummary | null;
  incomingRequests: DashboardRequestSummary | null;
  listings: DashboardListingSummary | null;
  unreadMessages: number | null;
  warnings: string[];
}

export const getMyDashboardSummary = onCall(options, (request) =>
  loadMyDashboardSummary(request, getTargetFirestore()));

export async function loadMyDashboardSummary(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
): Promise<MyDashboardSummary> {
  const uid = caller(request);
  if (!request.data || typeof request.data !== 'object' || Array.isArray(request.data)
      || Object.keys(request.data).length > 0) {
    throw new HttpsError('invalid-argument', 'The dashboard summary request is invalid.');
  }

  const [travellerResult, hostResult, unreadResult] = await Promise.allSettled([
    summarizeRequestsFor(uid, 'travellerUid', db),
    summarizeHostData(uid, db),
    summarizeUnreadMessages(uid, db),
  ]);
  const warnings: string[] = [];

  let travellerRequests: DashboardRequestSummary | null = null;
  if (travellerResult.status === 'fulfilled') {
    travellerRequests = travellerResult.value;
  } else {
    warnings.push('Could not load your travel requests.');
  }

  let listings: DashboardListingSummary | null = null;
  let incomingRequests: DashboardRequestSummary | null = null;
  if (hostResult.status === 'fulfilled') {
    listings = hostResult.value.listings;
    incomingRequests = hostResult.value.incomingRequests;
    warnings.push(...hostResult.value.warnings);
  } else {
    warnings.push('Could not load your host listings summary.');
    warnings.push('Could not load incoming hosting requests.');
  }

  let unreadMessages: number | null = null;
  if (unreadResult.status === 'fulfilled') {
    unreadMessages = unreadResult.value;
  } else {
    warnings.push('Could not load unread messages count.');
  }

  return { travellerRequests, incomingRequests, listings, unreadMessages, warnings };
}

function caller(request: CallableRequest<unknown>): string {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to view your dashboard summary.');
  if (request.auth?.token.email_verified !== true) {
    throw new HttpsError('failed-precondition', 'Verify your email before viewing your dashboard summary.');
  }
  return uid;
}

async function summarizeHostData(
  uid: string,
  db: FirebaseFirestore.Firestore,
): Promise<{
  listings: DashboardListingSummary | null;
  incomingRequests: DashboardRequestSummary | null;
  warnings: string[];
}> {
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
  const warnings: string[] = [];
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

async function summarizeRequestsFor(
  uid: string,
  participantField: 'hostUid' | 'travellerUid',
  db: FirebaseFirestore.Firestore,
): Promise<DashboardRequestSummary> {
  await assertEligibleOutsideTransaction(db, uid, 'FULL_ACCOUNT');
  const today = todayDate();
  const participantRequests = db.collection('hostingRequests')
    .where(participantField, '==', uid);
  const accepted = participantRequests.where('status', '==', 'accepted');
  const ended = accepted.where('endDate', '<', today);
  const awaitingConfirmation = accepted
    .where('completionStatus', '==', 'pending')
    .where('completionReason', '==', 'awaiting_confirmation');
  const viewerConfirmationField = participantField === 'hostUid' ? 'hostConfirmedAt' : 'travellerConfirmedAt';
  const minimumTimestamp = new Timestamp(-62_135_596_800, 0);
  const maximumTimestamp = new Timestamp(253_402_300_799, 999_999_999);

  const [
    pendingCount,
    acceptedCount,
    cancelledCount,
    declinedCount,
    activeNowCount,
    upcomingCount,
    pastCount,
    completedCount,
    endedCount,
    endedPendingCompletionCount,
    endedCompletedCount,
    awaitingConfirmationCount,
    awaitingConfirmationByViewerCount,
  ] = await Promise.all([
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
    throw new HttpsError('internal', 'The dashboard request summary is inconsistent.');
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

async function summarizeListings(
  uid: string,
  db: FirebaseFirestore.Firestore,
): Promise<DashboardListingSummary> {
  const ownedListings = db.collection('listings').where('hostUid', '==', uid);
  const [draft, published, paused, archived] = await Promise.all(
    listingStatuses.map((status) => count(ownedListings.where('status', '==', status))),
  );
  return { total: draft + published + paused + archived, draft, published, paused, archived };
}

async function summarizeUnreadMessages(uid: string, db: FirebaseFirestore.Firestore): Promise<number> {
  await assertEligibleOutsideTransaction(db, uid, 'MESSAGING');
  const actor = await db.doc(`users/${uid}`).get();
  if (actor.data()?.['accountStatus'] !== 'active') {
    throw new HttpsError('failed-precondition', 'Your account cannot access conversations.');
  }

  const unreadField = new FieldPath('unreadByUid', uid);
  const conversations = db.collection('conversations')
    .where('participantUids', 'array-contains', uid);
  const [result, countResult] = await Promise.all([
    conversations.aggregate({ unreadCount: AggregateField.sum(unreadField) }).get(),
    conversations.count().get(),
  ]);
  const conversationCount: unknown = countResult.data().count;
  if (typeof conversationCount !== 'number'
      || !Number.isSafeInteger(conversationCount) || conversationCount < 0) {
    throw new HttpsError('failed-precondition', 'The conversation summary requires attention.');
  }
  if (conversationCount === 0) return 0;
  const unreadCount: unknown = result.data()['unreadCount'];
  if (typeof unreadCount !== 'number' || !Number.isSafeInteger(unreadCount) || unreadCount < 0) {
    throw new HttpsError('failed-precondition', 'The unread message summary requires attention.');
  }
  return unreadCount;
}

async function count(query: FirebaseFirestore.Query): Promise<number> {
  const result = await query.count().get();
  const value: unknown = result.data().count;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new HttpsError('internal', 'A dashboard summary count is invalid.');
  }
  return value;
}

function todayDate(): string {
  return new Date().toISOString().slice(0, 10);
}
