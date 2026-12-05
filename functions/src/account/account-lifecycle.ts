import { createHash, randomUUID } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { FieldPath, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { CallableRequest, HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { error as logError } from 'firebase-functions/logger';
import { enforceAppCheck } from '../app-check.js';
import { getTargetFirestore, TARGET_FIRESTORE_DATABASE_ID } from '../firestore-db.js';
import {
  isSuperAdminUidBound,
  RESTRICTION_SCOPES,
  SUPER_ADMIN_BINDING_PATH,
  summaryHasActiveRestriction,
  TRUST_SAFETY_POLICY,
} from '../trust-safety/policy.js';

const callableOptions = { region: 'us-central1', enforceAppCheck };
export const DELETION_CONFIRMATION = 'DELETE';
export const RECENT_SIGN_IN_SECONDS = 300;
const DELETION_GRACE_SECONDS = 30 * 24 * 60 * 60;
const DELETION_LEASE_MS = 10 * 60_000;
const PAGE_SIZE = 100;
const SCAN_PAGE_LIMIT = 10;
const BLOCKER_COUNT_CAP = 26;
const DELETED_DISPLAY_NAME = 'Deleted member';

export type AccountLifecycleBlockerCode =
  | 'pending_requests'
  | 'open_stays'
  | 'stay_review_required'
  | 'active_restriction'
  | 'open_appeal'
  | 'account_suspended';

export interface AccountLifecycleBlocker {
  code: AccountLifecycleBlockerCode;
  count: number | null;
}

type Read = (query: FirebaseFirestore.Query) => Promise<FirebaseFirestore.QuerySnapshot>;

export const getMyAccountLifecycle = onCall(callableOptions, (request) =>
  readLifecycle(request, getTargetFirestore()));
export const deactivateMyAccount = onCall(callableOptions, (request) =>
  deactivateAccount(request, getTargetFirestore()));
export const reactivateMyAccount = onCall(callableOptions, (request) =>
  reactivateAccount(request, getTargetFirestore()));
export const requestMyAccountDeletion = onCall(callableOptions, (request) =>
  requestAccountDeletion(request, getTargetFirestore()));
export const cancelMyAccountDeletion = onCall(callableOptions, (request) =>
  cancelAccountDeletion(request, getTargetFirestore()));

export const processAccountDeletionRequest = onDocumentUpdated(
  {
    document: 'users/{uid}',
    database: TARGET_FIRESTORE_DATABASE_ID,
    region: 'us-central1',
    retry: true,
    timeoutSeconds: 540,
  },
  async (event) => {
    if (
      event.data?.before.data()?.['accountStatus'] === 'deletion_pending'
      || event.data?.after.data()?.['accountStatus'] !== 'deletion_pending'
    ) return;
    await processAccountDeletion(getTargetFirestore(), event.params.uid);
  },
);

export const resumeAccountDeletions = onSchedule(
  { region: 'us-central1', schedule: 'every 60 minutes', timeoutSeconds: 540 },
  async () => {
    const db = getTargetFirestore();
    await processDueAccountDeletions(db);
  },
);

export async function processDueAccountDeletions(db: FirebaseFirestore.Firestore): Promise<void> {
  const pending = await db.collection('accountLifecycle')
    .where('deletionStatus', '==', 'pending')
    .where('deletionScheduledAt', '<=', Timestamp.now())
    .orderBy('deletionScheduledAt')
    .limit(10)
    .get();
  for (const item of pending.docs) {
    try {
      await processAccountDeletion(db, item.id);
    } catch (error) {
      logError('Account deletion processing failed', { uid: item.id, error });
    }
  }
}

function caller(request: CallableRequest<unknown>): string {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to manage your account.');
  if (request.auth?.token.email_verified !== true) {
    throw new HttpsError('failed-precondition', 'Verify your email before managing your account.');
  }
  return uid;
}

function inputObject(data: unknown, fields: string[]): Record<string, unknown> {
  const value = data ?? {};
  if (typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).some((key) => !fields.includes(key))) {
    throw new HttpsError('invalid-argument', 'The account request is invalid.');
  }
  return value as Record<string, unknown>;
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function iso(value: unknown): string | null {
  return value instanceof Timestamp ? value.toDate().toISOString() : null;
}

function statusOf(data: FirebaseFirestore.DocumentData | undefined): string {
  const status = data?.['accountStatus'];
  return typeof status === 'string' ? status : 'unknown';
}

function writeAudit(
  transaction: FirebaseFirestore.Transaction,
  db: FirebaseFirestore.Firestore,
  uid: string,
  action: string,
  now: Timestamp,
): void {
  const auditRef = db.doc(`auditLogs/${randomUUID()}`);
  transaction.create(auditRef, {
    auditId: auditRef.id,
    actorUid: uid,
    targetUid: uid,
    action,
    createdAt: now,
    retentionAt: Timestamp.fromMillis(
      now.toMillis() + TRUST_SAFETY_POLICY.securityAuditRetentionDays * 86_400_000,
    ),
  });
}

async function assertLifecycleNotSuperAdmin(
  transaction: FirebaseFirestore.Transaction,
  db: FirebaseFirestore.Firestore,
  uid: string,
): Promise<void> {
  const binding = await transaction.get(db.doc(SUPER_ADMIN_BINDING_PATH));
  if (isSuperAdminUidBound(binding.data(), uid)) {
    throw new HttpsError(
      'failed-precondition',
      'The designated Super Admin is protected from account lifecycle changes.',
    );
  }
}

async function openStayBlockers(
  read: Read,
  db: FirebaseFirestore.Firestore,
  uid: string,
): Promise<AccountLifecycleBlocker[]> {
  let pending = 0;
  let open = 0;
  let incomplete = false;
  for (const field of ['hostUid', 'travellerUid'] as const) {
    let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
    let pages = 0;
    while (true) {
      if (pages++ >= SCAN_PAGE_LIMIT) {
        incomplete = true;
        break;
      }
      let query = db.collection('hostingRequests')
        .where(field, '==', uid)
        .orderBy(FieldPath.documentId())
        .limit(PAGE_SIZE);
      if (cursor) query = query.startAfter(cursor);
      const page = await read(query);
      for (const item of page.docs) {
        const data = item.data();
        if (data['status'] === 'pending') pending++;
        else if (data['status'] === 'accepted' && data['completionStatus'] !== 'completed') open++;
      }
      if (page.size < PAGE_SIZE) break;
      cursor = page.docs[page.docs.length - 1];
    }
  }
  const blockers: AccountLifecycleBlocker[] = [];
  if (pending > 0) blockers.push({ code: 'pending_requests', count: Math.min(pending, BLOCKER_COUNT_CAP) });
  if (open > 0) blockers.push({ code: 'open_stays', count: Math.min(open, BLOCKER_COUNT_CAP) });
  if (incomplete) blockers.push({ code: 'stay_review_required', count: null });
  return blockers;
}

async function trustSafetyBlockers(
  transaction: FirebaseFirestore.Transaction | null,
  db: FirebaseFirestore.Firestore,
  uid: string,
  read: Read,
): Promise<AccountLifecycleBlocker[]> {
  const summaryRef = db.doc(`userRestrictions/${uid}`);
  const summary = transaction ? await transaction.get(summaryRef) : await summaryRef.get();
  const blockers: AccountLifecycleBlocker[] = [];
  if (RESTRICTION_SCOPES.some((scope) =>
    summaryHasActiveRestriction(summary.data(), uid, scope))) {
    blockers.push({ code: 'active_restriction', count: null });
  }
  const appeals = await read(db.collection('appeals')
    .where('targetUid', '==', uid)
    .where('status', 'in', ['submitted', 'under_review'])
    .limit(1));
  if (!appeals.empty) blockers.push({ code: 'open_appeal', count: null });
  return blockers;
}

// Deactivation only waits for the member's own open obligations. Deletion additionally
// defers to active restrictions and open appeals so it cannot be used to evade them.
export async function collectBlockers(
  db: FirebaseFirestore.Firestore,
  uid: string,
  scope: 'deactivate' | 'delete',
  transaction: FirebaseFirestore.Transaction | null = null,
): Promise<AccountLifecycleBlocker[]> {
  const read: Read = (query) => (transaction ? transaction.get(query) : query.get());
  const blockers = await openStayBlockers(read, db, uid);
  if (scope === 'delete') blockers.push(...await trustSafetyBlockers(transaction, db, uid, read));
  return blockers;
}

export async function readLifecycle(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = caller(request);
  inputObject(request.data, []);
  const [user, lifecycle, superAdminBinding] = await Promise.all([
    db.doc(`users/${uid}`).get(),
    db.doc(`accountLifecycle/${uid}`).get(),
    db.doc(SUPER_ADMIN_BINDING_PATH).get(),
  ]);
  if (!user.exists) throw new HttpsError('not-found', 'This account could not be found.');
  const status = statusOf(user.data());
  const protectedSuperAdmin = isSuperAdminUidBound(superAdminBinding.data(), uid);
  const movable = status === 'active' || status === 'deactivated';
  const blockers: AccountLifecycleBlocker[] = status === 'suspended'
    ? [{ code: 'account_suspended', count: null }]
    : movable ? await collectBlockers(db, uid, 'delete') : [];
  const stayBlocked = blockers.some((blocker) =>
    ['pending_requests', 'open_stays', 'stay_review_required'].includes(blocker.code));
  const deletionData = lifecycle.data();
  const scheduledAt = deletionData?.['deletionScheduledAt'];
  const lease = deletionData?.['leaseExpiresAt'];
  return {
    status,
    canDeactivate: !protectedSuperAdmin && status === 'active' && !stayBlocked,
    canReactivate: !protectedSuperAdmin && status === 'deactivated',
    canRequestDeletion: !protectedSuperAdmin && movable && blockers.length === 0,
    blockers,
    deletion: status === 'deletion_pending'
      ? {
        requestedAt: iso(deletionData?.['deletionRequestedAt']),
        scheduledAt: iso(scheduledAt),
        requestId: typeof deletionData?.['deletionRequestId'] === 'string'
          ? deletionData['deletionRequestId'] : null,
        canCancel: deletionData?.['deletionStatus'] === 'pending'
          && !protectedSuperAdmin
          && typeof deletionData?.['deletionRequestId'] === 'string'
          && scheduledAt instanceof Timestamp && scheduledAt.toMillis() > Date.now()
          && deletionData?.['processingStartedAt'] == null
          && (!(lease instanceof Timestamp) || lease.toMillis() <= Date.now()),
      }
      : null,
  };
}

export async function deactivateAccount(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = caller(request);
  inputObject(request.data, []);
  const userRef = db.doc(`users/${uid}`);
  const lifecycleRef = db.doc(`accountLifecycle/${uid}`);
  return db.runTransaction(async (transaction) => {
    await assertLifecycleNotSuperAdmin(transaction, db, uid);
    const user = await transaction.get(userRef);
    const status = statusOf(user.data());
    if (status === 'deactivated') return { status };
    if (status !== 'active') {
      throw new HttpsError('failed-precondition', 'This account cannot be deactivated.');
    }
    if ((await collectBlockers(db, uid, 'deactivate', transaction)).length > 0) {
      throw new HttpsError(
        'failed-precondition',
        'Resolve your pending requests and open stays before deactivating your account.',
      );
    }
    const now = Timestamp.now();
    transaction.update(userRef, { accountStatus: 'deactivated', updatedAt: now });
    transaction.set(lifecycleRef, {
      uid,
      deactivatedAt: now,
      updatedAt: now,
    }, { merge: true });
    writeAudit(transaction, db, uid, 'account_deactivated', now);
    return { status: 'deactivated' };
  });
}

export async function reactivateAccount(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = caller(request);
  inputObject(request.data, []);
  const userRef = db.doc(`users/${uid}`);
  const lifecycleRef = db.doc(`accountLifecycle/${uid}`);
  return db.runTransaction(async (transaction) => {
    await assertLifecycleNotSuperAdmin(transaction, db, uid);
    const user = await transaction.get(userRef);
    const status = statusOf(user.data());
    if (status === 'active') return { status };
    if (status !== 'deactivated') {
      throw new HttpsError('failed-precondition', 'This account cannot be reactivated.');
    }
    const now = Timestamp.now();
    transaction.update(userRef, { accountStatus: 'active', updatedAt: now });
    transaction.set(lifecycleRef, {
      uid,
      deactivatedAt: FieldValue.delete(),
      reactivatedAt: now,
      updatedAt: now,
    }, { merge: true });
    writeAudit(transaction, db, uid, 'account_reactivated', now);
    return { status: 'active' };
  });
}

export function assertRecentSignIn(
  authTime: unknown,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): void {
  if (typeof authTime !== 'number' || !Number.isFinite(authTime)
      || nowSeconds - authTime > RECENT_SIGN_IN_SECONDS || authTime > nowSeconds + 60) {
    throw new HttpsError(
      'failed-precondition',
      'Confirm your sign-in again before managing account deletion.',
      { reason: 'recent-sign-in-required' },
    );
  }
}

export async function requestAccountDeletion(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = caller(request);
  const input = inputObject(request.data, ['confirmation']);
  if (input['confirmation'] !== DELETION_CONFIRMATION) {
    throw new HttpsError('invalid-argument', 'Type DELETE to confirm account deletion.');
  }
  const userRef = db.doc(`users/${uid}`);
  const lifecycleRef = db.doc(`accountLifecycle/${uid}`);
  return db.runTransaction(async (transaction) => {
    await assertLifecycleNotSuperAdmin(transaction, db, uid);
    const user = await transaction.get(userRef);
    const status = statusOf(user.data());
    if (status === 'deletion_pending') return { status };
    assertRecentSignIn(request.auth?.token['auth_time']);
    if (status !== 'active' && status !== 'deactivated') {
      throw new HttpsError('failed-precondition', 'This account cannot be deleted.');
    }
    if ((await collectBlockers(db, uid, 'delete', transaction)).length > 0) {
      throw new HttpsError(
        'failed-precondition',
        'Resolve your pending requests, open stays, restrictions, and appeals before deleting your account.',
      );
    }
    const now = Timestamp.now();
    transaction.update(userRef, { accountStatus: 'deletion_pending', updatedAt: now });
    transaction.set(lifecycleRef, {
      uid,
      deletionStatus: 'pending',
      previousStatus: status,
      deletionRequestedAt: now,
      deletionScheduledAt: new Timestamp(now.seconds + DELETION_GRACE_SECONDS, now.nanoseconds),
      deletionRequestId: randomUUID(),
      deactivatedAt: FieldValue.delete(),
      processingStartedAt: FieldValue.delete(),
      lastErrorCode: FieldValue.delete(),
      attempts: 0,
      leaseExpiresAt: null,
      updatedAt: now,
    }, { merge: true });
    writeAudit(transaction, db, uid, 'account_deletion_requested', now);
    return { status: 'deletion_pending' };
  });
}

export async function cancelAccountDeletion(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = caller(request);
  const input = inputObject(request.data, ['requestId']);
  const requestId = input['requestId'];
  if (typeof requestId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId)) {
    throw new HttpsError('invalid-argument', 'The deletion request is invalid.');
  }
  assertRecentSignIn(request.auth?.token['auth_time']);
  const userRef = db.doc(`users/${uid}`);
  const lifecycleRef = db.doc(`accountLifecycle/${uid}`);
  return db.runTransaction(async (transaction) => {
    await assertLifecycleNotSuperAdmin(transaction, db, uid);
    const [user, lifecycle] = await Promise.all([transaction.get(userRef), transaction.get(lifecycleRef)]);
    const data = lifecycle.data();
    const status = statusOf(user.data());
    if (status === 'active' && data?.['deletionStatus'] === 'cancelled'
        && data['lastCancelledRequestId'] === requestId) return { status };
    const scheduledAt = data?.['deletionScheduledAt'];
    const lease = data?.['leaseExpiresAt'];
    if (status !== 'deletion_pending' || data?.['deletionStatus'] !== 'pending'
        || data['deletionRequestId'] !== requestId
        || !(scheduledAt instanceof Timestamp) || scheduledAt.toMillis() <= Date.now()
        || data['processingStartedAt'] != null
        || (lease instanceof Timestamp && lease.toMillis() > Date.now())) {
      throw new HttpsError('failed-precondition', 'This deletion request can no longer be cancelled.');
    }
    const now = Timestamp.now();
    transaction.update(userRef, { accountStatus: 'active', updatedAt: now });
    transaction.update(lifecycleRef, {
      deletionStatus: 'cancelled',
      lastCancelledRequestId: requestId,
      deletionCancelledAt: now,
      deletionRequestId: FieldValue.delete(),
      deletionRequestedAt: FieldValue.delete(),
      deletionScheduledAt: FieldValue.delete(),
      previousStatus: FieldValue.delete(),
      leaseExpiresAt: FieldValue.delete(),
      processingStartedAt: FieldValue.delete(),
      lastErrorCode: FieldValue.delete(),
      updatedAt: now,
    });
    writeAudit(transaction, db, uid, 'account_deletion_cancelled', now);
    return { status: 'active' };
  });
}

export type DeletionOutcome = 'completed' | 'skipped' | 'leased';

export async function processAccountDeletion(
  db: FirebaseFirestore.Firestore,
  uid: string,
): Promise<DeletionOutcome> {
  const userRef = db.doc(`users/${uid}`);
  const lifecycleRef = db.doc(`accountLifecycle/${uid}`);
  const claimed = await db.runTransaction(async (transaction) => {
    const [user, lifecycle, superAdminBinding] = await Promise.all([
      transaction.get(userRef),
      transaction.get(lifecycleRef),
      transaction.get(db.doc(SUPER_ADMIN_BINDING_PATH)),
    ]);
    if (isSuperAdminUidBound(superAdminBinding.data(), uid)) return 'skipped' as const;
    if (statusOf(user.data()) !== 'deletion_pending'
        || lifecycle.data()?.['deletionStatus'] !== 'pending') return 'skipped' as const;
    const scheduledAt = lifecycle.data()?.['deletionScheduledAt'];
    if (!(scheduledAt instanceof Timestamp) || scheduledAt.toMillis() > Date.now()) {
      return 'skipped' as const;
    }
    const lease = lifecycle.data()?.['leaseExpiresAt'];
    if (lease instanceof Timestamp && lease.toMillis() > Date.now()) return 'leased' as const;
    transaction.update(lifecycleRef, {
      leaseExpiresAt: Timestamp.fromMillis(Date.now() + DELETION_LEASE_MS),
      processingStartedAt: lifecycle.data()?.['processingStartedAt'] ?? Timestamp.now(),
      attempts: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return 'claimed' as const;
  });
  if (claimed !== 'claimed') return claimed;

  try {
    await eraseMemberData(db, uid);
    try {
      await getAuth().deleteUser(uid);
    } catch (error) {
      if ((error as { code?: string }).code !== 'auth/user-not-found') throw error;
    }
    await db.runTransaction(async (transaction) => {
      const [user, lifecycle] = await Promise.all([transaction.get(userRef), transaction.get(lifecycleRef)]);
      if (statusOf(user.data()) !== 'deletion_pending'
          || lifecycle.data()?.['deletionStatus'] !== 'pending') return;
      const profile = user.data() ?? {};
      const now = Timestamp.now();
      transaction.set(userRef, {
        uid,
        displayName: DELETED_DISPLAY_NAME,
        languages: [],
        interests: [],
        roles: Array.isArray(profile['roles']) ? profile['roles'] : ['traveller'],
        accountStatus: 'deleted',
        verificationStatus: profile['verificationStatus'] ?? 'unverified',
        createdAt: profile['createdAt'] ?? now,
        updatedAt: now,
        deletedAt: now,
      });
      transaction.update(lifecycleRef, {
        deletionStatus: 'complete',
        deletionCompletedAt: now,
        leaseExpiresAt: null,
        lastErrorCode: FieldValue.delete(),
        updatedAt: now,
      });
      writeAudit(transaction, db, uid, 'account_deletion_completed', now);
    });
    return 'completed';
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    try {
      await lifecycleRef.update({
        leaseExpiresAt: null,
        lastErrorCode: typeof code === 'string' ? code : 'unknown',
        updatedAt: FieldValue.serverTimestamp(),
      });
    } catch (recordError) {
      logError('Could not record account deletion failure', { uid, error: recordError });
    }
    throw error;
  }
}

// Every step is idempotent so an interrupted deletion can resume from the beginning.
export async function eraseMemberData(
  db: FirebaseFirestore.Firestore,
  uid: string,
): Promise<void> {
  if (isSuperAdminUidBound(
    (await db.doc(SUPER_ADMIN_BINDING_PATH).get()).data(),
    uid,
  )) {
    throw new HttpsError(
      'failed-precondition',
      'The designated Super Admin is protected from account deletion.',
    );
  }
  await tombstoneCommunityPosts(db, uid);
  await removeCommunityComments(db, uid);
  await removeCommunityReactions(db, uid);
  await archiveHostListings(db, uid);
  await deleteInBatches(db, db.collection('notifications').where('recipientUid', '==', uid));
  await deleteInBatches(db, db.collection('usernames').where('uid', '==', uid));
  for (const path of [
    `notificationCounts/${uid}`,
    `hostProfiles/${uid}`,
    `userPrivate/${uid}`,
    `memberDiscoverySettings/${uid}`,
    `publicMemberDiscovery/${uid}`,
    `communityNotificationPreferences/${uid}`,
    `communityFollowCounts/${uid}`,
    `communityFollows/${uid}`,
    `userBlocks/${uid}`,
  ]) {
    await db.recursiveDelete(db.doc(path));
  }
}

async function deleteInBatches(
  db: FirebaseFirestore.Firestore,
  query: FirebaseFirestore.Query,
): Promise<void> {
  while (true) {
    const page = await query.limit(200).get();
    if (page.empty) return;
    const batch = db.batch();
    for (const item of page.docs) batch.delete(item.ref);
    await batch.commit();
  }
}

// Mirrors the existing author delete: the body is removed unless a legal hold applies.
async function tombstoneCommunityPosts(db: FirebaseFirestore.Firestore, uid: string): Promise<void> {
  let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
  while (true) {
    let query = db.collection('communityPosts')
      .where('authorUid', '==', uid)
      .orderBy(FieldPath.documentId())
      .limit(PAGE_SIZE);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    if (page.empty) return;
    const open = page.docs.filter((item) => item.data()['status'] !== 'deleted');
    if (open.length) {
      const cases = await db.getAll(...open.map((item) =>
        db.doc(`moderationCases/${digest(`case\0communityPost\0${item.id}`)}`)));
      const batch = db.batch();
      const now = Timestamp.now();
      open.forEach((item, index) => {
        batch.update(item.ref, {
          ...(cases[index].data()?.['legalHold'] === true ? {} : { body: '' }),
          audience: 'private',
          status: 'deleted',
          publishedAt: null,
          updatedAt: now,
          audienceConsentAt: null,
          audienceConsentVersion: null,
        });
      });
      await batch.commit();
    }
    if (page.size < PAGE_SIZE) return;
    cursor = page.docs[page.docs.length - 1];
  }
}

async function removeCommunityComments(db: FirebaseFirestore.Firestore, uid: string): Promise<void> {
  let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
  while (true) {
    let query = db.collectionGroup('comments').where('authorUid', '==', uid).limit(50);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    if (page.empty) return;
    for (const item of page.docs) {
      const postRef = item.ref.parent.parent;
      if (!postRef) continue;
      const caseRef = db.doc(`moderationCases/${digest(`case\0communityComment\0${postRef.id}/${item.id}`)}`);
      await db.runTransaction(async (transaction) => {
        const [comment, post, moderationCase] = await Promise.all([
          transaction.get(item.ref),
          transaction.get(postRef),
          transaction.get(caseRef),
        ]);
        if (!comment.exists || comment.data()?.['status'] !== 'active') return;
        const count = post.data()?.['commentCount'];
        if (post.exists && Number.isInteger(count) && count >= 1) {
          transaction.update(postRef, { commentCount: count - 1 });
        }
        if (moderationCase.data()?.['legalHold'] === true) {
          transaction.update(item.ref, { status: 'deleted', updatedAt: Timestamp.now() });
        } else {
          transaction.delete(item.ref);
        }
      });
    }
    if (page.size < 50) return;
    cursor = page.docs[page.docs.length - 1];
  }
}

async function removeCommunityReactions(db: FirebaseFirestore.Firestore, uid: string): Promise<void> {
  while (true) {
    const page = await db.collectionGroup('reactions').where('memberUid', '==', uid).limit(50).get();
    if (page.empty) return;
    for (const item of page.docs) {
      const postRef = item.ref.parent.parent;
      if (!postRef) {
        await item.ref.delete();
        continue;
      }
      await db.runTransaction(async (transaction) => {
        const [reaction, post] = await Promise.all([transaction.get(item.ref), transaction.get(postRef)]);
        if (!reaction.exists) return;
        const count = post.data()?.['reactionCount'];
        if (post.exists && Number.isInteger(count) && count >= 1) {
          transaction.update(postRef, { reactionCount: count - 1 });
        }
        transaction.delete(item.ref);
      });
    }
  }
}

// Listings are archived, not erased: no listing-deletion policy is approved and other
// participants' request, stay, and review history references them.
async function archiveHostListings(db: FirebaseFirestore.Firestore, uid: string): Promise<void> {
  let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
  while (true) {
    let query = db.collection('listings')
      .where('hostUid', '==', uid)
      .orderBy(FieldPath.documentId())
      .limit(200);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    if (page.empty) return;
    const open = page.docs.filter((item) => item.data()['status'] !== 'archived');
    if (open.length) {
      const batch = db.batch();
      for (const item of open) {
        batch.update(item.ref, {
          status: 'archived',
          archivedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      await batch.commit();
    }
    if (page.size < 200) return;
    cursor = page.docs[page.docs.length - 1];
  }
}
