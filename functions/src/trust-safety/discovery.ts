import { createHash, randomUUID } from 'node:crypto';
import { FieldPath, Timestamp } from 'firebase-admin/firestore';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import {
  CallableRequest,
  HttpsError,
  onCall,
} from 'firebase-functions/v2/https';
import { enforceAppCheck } from '../app-check.js';
import { getTargetFirestore, TARGET_FIRESTORE_DATABASE_ID } from '../firestore-db.js';
import { readBlockRelationship } from '../trust/blocking.js';
import { isSafePublicText } from '../hosting/public-listings.js';
import {
  assertEligible,
  assertEligibleOutsideTransaction,
  summaryHasActiveRestriction,
} from './policy.js';

const callableOptions = {
  region: 'us-central1',
  enforceAppCheck,
};
const pageSizeDefault = 12;
const pageSizeMax = 20;
const scanLimit = 100;
const idempotencyPattern = /^[A-Za-z0-9_-]{16,128}$/;
const roles = ['traveller', 'host'] as const;
const discoveryFields = [
  'photoURL',
  'bio',
  'city',
  'country',
  'roles',
  'languages',
  'interests',
] as const;
type DiscoveryField = typeof discoveryFields[number];
type DiscoveryVisibility = Record<DiscoveryField, boolean>;
const defaultVisibility: DiscoveryVisibility = {
  photoURL: true,
  bio: true,
  city: true,
  country: true,
  roles: true,
  languages: true,
  interests: true,
};
const profileLookupLimit = 60;
const profileLookupWindowMs = 60 * 60 * 1000;

export const setMemberDiscoveryConsent = onCall(callableOptions, (request) =>
  updateDiscoveryConsent(request, getTargetFirestore()));
export const getMemberDiscoveryConsent = onCall(callableOptions, (request) =>
  readDiscoveryConsent(request, getTargetFirestore()));
export const setMemberDiscoveryVisibility = onCall(callableOptions, (request) =>
  updateDiscoveryVisibility(request, getTargetFirestore()));
export const searchDiscoverableMembers = onCall(callableOptions, (request) =>
  searchMembers(request, getTargetFirestore()));
export const getDiscoverableMemberProfile = onCall(callableOptions, (request) =>
  readDiscoverableMemberProfile(request, getTargetFirestore()));
export const syncMemberDiscoveryProjection = onDocumentWritten(
  { document: 'users/{uid}', database: TARGET_FIRESTORE_DATABASE_ID, region: 'us-central1' },
  (event) => syncProjection(getTargetFirestore(), event.params['uid']),
);
export const syncMemberDiscoveryRestrictions = onDocumentWritten(
  { document: 'userRestrictions/{uid}', database: TARGET_FIRESTORE_DATABASE_ID, region: 'us-central1' },
  (event) => syncProjection(getTargetFirestore(), event.params['uid']),
);
export const syncMemberDiscoverySettings = onDocumentWritten(
  { document: 'memberDiscoverySettings/{uid}', database: TARGET_FIRESTORE_DATABASE_ID, region: 'us-central1' },
  (event) => syncProjection(getTargetFirestore(), event.params['uid']),
);

function caller(request: CallableRequest<unknown>): string {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to discover members.');
  if (request.auth?.token.email_verified !== true) {
    throw new HttpsError('failed-precondition', 'Verify your email before discovering members.');
  }
  return uid;
}

function inputObject(data: unknown, fields: string[]): Record<string, unknown> {
  if (!data || typeof data !== 'object' || Array.isArray(data)
      || Object.keys(data).some((key) => !fields.includes(key))) {
    throw new HttpsError('invalid-argument', 'The discovery request is invalid.');
  }
  return data as Record<string, unknown>;
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function isLookupTimestampArray(value: unknown): value is Timestamp[] {
  return Array.isArray(value)
    && value.length <= profileLookupLimit
    && value.every((timestamp) => timestamp instanceof Timestamp);
}

export async function updateDiscoveryConsent(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = caller(request);
  const input = inputObject(request.data, ['enabled', 'idempotencyKey']);
  const { enabled, idempotencyKey } = input;
  if (typeof enabled !== 'boolean'
      || typeof idempotencyKey !== 'string'
      || !idempotencyPattern.test(idempotencyKey)) {
    throw new HttpsError('invalid-argument', 'The discovery consent request is invalid.');
  }
  const userRef = db.doc(`users/${uid}`);
  const settingsRef = db.doc(`memberDiscoverySettings/${uid}`);
  const operationId = digest(`discovery-consent\0${uid}\0${idempotencyKey}`);
  const operationRef = db.doc(`discoveryConsentOperations/${operationId}`);
  const eventRef = settingsRef.collection('events').doc(operationId);
  const projectionRef = db.doc(`publicMemberDiscovery/${uid}`);
  return db.runTransaction(async (transaction) => {
    const [user, settings, operation] = await Promise.all([
      transaction.get(userRef),
      transaction.get(settingsRef),
      transaction.get(operationRef),
    ]);
    if (!user.exists || ['deleted', 'deletion_pending', 'deactivated'].includes(user.data()?.['accountStatus'])) {
      throw new HttpsError('failed-precondition', 'This account cannot manage discovery consent.');
    }
    if (operation.exists) {
      if (operation.data()?.['enabled'] !== enabled) {
        throw new HttpsError('already-exists', 'This consent key was used for a different action.');
      }
      return { enabled };
    }
    if (enabled) await assertEligible(transaction, db, uid, 'DISCOVERY');
    const now = Timestamp.now();
    const profile = user.data() ?? {};
    if (enabled) {
      const projection = createPublicProjection(
        uid,
        profile,
        now,
        discoveryVisibility(settings.data()),
      );
      if (!projection) {
        throw new HttpsError('failed-precondition', 'Update your public profile before opting in.');
      }
      transaction.set(projectionRef, projection);
    } else {
      transaction.delete(projectionRef);
    }
    transaction.set(settingsRef, {
      uid,
      enabled,
      visibility: discoveryVisibility(settings.data()),
      consentedAt: enabled ? now : settings.data()?.['consentedAt'] ?? null,
      revokedAt: enabled ? null : now,
      updatedAt: now,
    }, { merge: true });
    transaction.create(eventRef, {
      eventId: operationId,
      uid,
      enabled,
      createdAt: now,
    });
    transaction.create(operationRef, {
      operationId,
      uid,
      enabled,
      createdAt: now,
    });
    return { enabled };
  });
}

export async function readDiscoveryConsent(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = caller(request);
  const snapshot = await db.doc(`memberDiscoverySettings/${uid}`).get();
  return {
    enabled: snapshot.data()?.['enabled'] === true,
    visibility: discoveryVisibility(snapshot.data()),
  };
}

export async function updateDiscoveryVisibility(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = caller(request);
  const input = inputObject(request.data, ['field', 'visible']);
  const field = input['field'];
  const visible = input['visible'];
  if (typeof field !== 'string'
      || !discoveryFields.includes(field as DiscoveryField)
      || typeof visible !== 'boolean') {
    throw new HttpsError('invalid-argument', 'The profile visibility setting is invalid.');
  }
  const userRef = db.doc(`users/${uid}`);
  const settingsRef = db.doc(`memberDiscoverySettings/${uid}`);
  const restrictionRef = db.doc(`userRestrictions/${uid}`);
  const projectionRef = db.doc(`publicMemberDiscovery/${uid}`);
  return db.runTransaction(async (transaction) => {
    const [user, settings, restriction] = await Promise.all([
      transaction.get(userRef),
      transaction.get(settingsRef),
      transaction.get(restrictionRef),
    ]);
    if (!user.exists || ['deleted', 'deletion_pending', 'deactivated'].includes(user.data()?.['accountStatus'])) {
      throw new HttpsError('failed-precondition', 'This account cannot manage discovery settings.');
    }
    const visibility = {
      ...discoveryVisibility(settings.data()),
      [field]: visible,
    };
    const now = Timestamp.now();
    const settingsData = {
      uid,
      visibility,
      updatedAt: now,
    };
    transaction.set(settingsRef, settingsData, { merge: true });
    const active = settings.data()?.['enabled'] === true
      && user.data()?.['accountStatus'] === 'active'
      && !summaryHasActiveRestriction(restriction.data(), uid, 'FULL_ACCOUNT')
      && !summaryHasActiveRestriction(restriction.data(), uid, 'DISCOVERY');
    const projection = active && user.data()
      ? createPublicProjection(uid, user.data()!, now, visibility)
      : null;
    if (projection) transaction.set(projectionRef, projection);
    else transaction.delete(projectionRef);
    return { visibility };
  });
}

export function createPublicProjection(
  uid: string,
  profile: FirebaseFirestore.DocumentData,
  now: Timestamp,
  visibility: DiscoveryVisibility = defaultVisibility,
): FirebaseFirestore.DocumentData | null {
  if (profile['uid'] !== uid || profile['accountStatus'] !== 'active'
      || typeof profile['displayName'] !== 'string'
      || !isSafePublicText(profile['displayName'])
      || typeof profile['username'] !== 'string'
      || !/^[a-z0-9_]{3,20}$/.test(profile['username'])
      || !isSafePublicText(profile['username'])) {
    return null;
  }
  const rolesValue = profile['roles'];
  const languagesValue = profile['languages'];
  const interestsValue = profile['interests'];
  const safeRoles = Array.isArray(rolesValue)
    ? [...new Set(rolesValue.filter((role): role is typeof roles[number] =>
      typeof role === 'string' && roles.includes(role as typeof roles[number])))]
    : [];
  const safeLanguages = safeStringList(languagesValue, 20, 40);
  const safeInterests = safeStringList(interestsValue, 20, 60);
  return {
    uid,
    optedIn: true,
    displayName: profile['displayName'].trim(),
    username: profile['username'],
    ...(visibility.photoURL && safeOptionalText(profile['photoURL'], 2048)
      ? { photoURL: profile['photoURL'] }
      : {}),
    ...(visibility.bio && safeOptionalText(profile['bio'], 500)
      ? { bio: profile['bio'].trim() }
      : {}),
    ...(visibility.city && safeOptionalText(profile['city'], 100)
      ? { city: profile['city'].trim() }
      : {}),
    ...(visibility.country && safeOptionalText(profile['country'], 100)
      ? { country: profile['country'].trim() }
      : {}),
    ...(visibility.roles ? { roles: safeRoles } : {}),
    ...(visibility.languages ? { languages: safeLanguages } : {}),
    ...(visibility.interests ? { interests: safeInterests } : {}),
    updatedAt: now,
  };
}

function discoveryVisibility(
  settings: FirebaseFirestore.DocumentData | undefined,
): DiscoveryVisibility {
  const raw = settings?.['visibility'];
  if (raw === undefined) return { ...defaultVisibility };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return Object.fromEntries(discoveryFields.map((field) => [field, false])) as DiscoveryVisibility;
  }
  return Object.fromEntries(
    discoveryFields.map((field) => [field, raw[field] === true]),
  ) as DiscoveryVisibility;
}

function safeOptionalText(value: unknown, maxLength: number): value is string {
  return typeof value === 'string'
    && value.trim().length > 0
    && value.length <= maxLength
    && isSafePublicText(value);
}

function safeStringList(value: unknown, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string =>
    typeof item === 'string' && item.trim().length > 0
      && item.length <= maxLength && isSafePublicText(item),
  ).map((item) => item.trim()))].slice(0, maxItems);
}

export async function syncProjection(
  db: FirebaseFirestore.Firestore,
  uid: string,
): Promise<void> {
  if (typeof uid !== 'string' || !uid || uid.includes('/')) return;
  await db.runTransaction(async (transaction) => {
    const [user, settings, restrictionSummary] = await Promise.all([
      transaction.get(db.doc(`users/${uid}`)),
      transaction.get(db.doc(`memberDiscoverySettings/${uid}`)),
      transaction.get(db.doc(`userRestrictions/${uid}`)),
    ]);
    const projectionRef = db.doc(`publicMemberDiscovery/${uid}`);
    const active = settings.data()?.['enabled'] === true
      && user.data()?.['accountStatus'] === 'active'
      && !summaryHasActiveRestriction(restrictionSummary.data(), uid, 'FULL_ACCOUNT')
      && !summaryHasActiveRestriction(restrictionSummary.data(), uid, 'DISCOVERY');
    const projection = active && user.data()
      ? createPublicProjection(
        uid,
        user.data()!,
        Timestamp.now(),
        discoveryVisibility(settings.data()),
      )
      : null;
    if (projection) transaction.set(projectionRef, projection);
    else transaction.delete(projectionRef);
  });
}

interface MemberSearchFilters {
  city?: string;
  country?: string;
  role?: typeof roles[number];
}

interface MemberSearchCursor {
  uid: string;
  username: string;
}

function parseSearchRequest(data: unknown): {
  filters: MemberSearchFilters;
  pageSize: number;
  cursor: MemberSearchCursor | null;
} {
  const input = inputObject(data, ['filters', 'pageSize', 'cursor']);
  const rawFilters = input['filters'] ?? {};
  if (!rawFilters || typeof rawFilters !== 'object' || Array.isArray(rawFilters)
      || Object.keys(rawFilters).some((key) => !['city', 'country', 'role'].includes(key))) {
    throw new HttpsError('invalid-argument', 'Member discovery filters are invalid.');
  }
  const filters = rawFilters as Record<string, unknown>;
  if ((filters['city'] !== undefined && !safeOptionalText(filters['city'], 100))
      || (filters['country'] !== undefined && !safeOptionalText(filters['country'], 100))
      || (filters['role'] !== undefined
        && (typeof filters['role'] !== 'string'
          || !roles.includes(filters['role'] as typeof roles[number])))) {
    throw new HttpsError('invalid-argument', 'Member discovery filters are invalid.');
  }
  const requestedSize = input['pageSize'] ?? pageSizeDefault;
  if (!Number.isInteger(requestedSize) || (requestedSize as number) < 1
      || (requestedSize as number) > pageSizeMax) {
    throw new HttpsError('invalid-argument', 'The member page size is invalid.');
  }
  const rawCursor = input['cursor'] ?? null;
  let cursor: MemberSearchCursor | null = null;
  if (rawCursor !== null) {
    if (typeof rawCursor !== 'string') {
      throw new HttpsError('invalid-argument', 'The member cursor is invalid.');
    }
    try {
      const decoded = JSON.parse(Buffer.from(rawCursor, 'base64url').toString('utf8')) as unknown;
      if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)
          || typeof (decoded as Record<string, unknown>)['uid'] !== 'string'
          || typeof (decoded as Record<string, unknown>)['username'] !== 'string'
          || !/^[a-z0-9_]{3,20}$/.test((decoded as Record<string, string>)['username'])) {
        throw new Error('Invalid cursor.');
      }
      cursor = decoded as MemberSearchCursor;
    } catch {
      throw new HttpsError('invalid-argument', 'The member cursor is invalid.');
    }
  }
  return {
    filters: {
      ...(typeof filters['city'] === 'string' ? { city: filters['city'].trim() } : {}),
      ...(typeof filters['country'] === 'string' ? { country: filters['country'].trim() } : {}),
      ...(typeof filters['role'] === 'string'
        ? { role: filters['role'] as typeof roles[number] }
        : {}),
    },
    pageSize: requestedSize as number,
    cursor,
  };
}

export async function searchMembers(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = caller(request);
  const { filters, pageSize, cursor } = parseSearchRequest(request.data);
  const items: FirebaseFirestore.DocumentData[] = [];
  let scanned = 0;
  let currentCursor = cursor;
  let returnedCursor: MemberSearchCursor | null = null;
  let hasMore = false;
  let foundMoreEligible = false;
  let couldHaveMore = false;
  while (items.length <= pageSize && scanned < scanLimit) {
    const batchSize = Math.min(pageSize - items.length + 1, scanLimit - scanned);
    const page = await db.runTransaction(async (transaction) => {
      await assertEligible(transaction, db, uid, 'DISCOVERY');
      const query = buildMemberQuery(db, filters, batchSize, currentCursor);
      const snapshot = await transaction.get(query);
      const docs = snapshot.docs;
      const candidateUids = docs.map((doc) => doc.id).filter((candidateUid) => candidateUid !== uid);
      const [userSnapshots, restrictionSnapshots, settingSnapshots] = candidateUids.length
        ? await Promise.all([
          transaction.getAll(...candidateUids.map((candidateUid) => db.doc(`users/${candidateUid}`))),
          transaction.getAll(...candidateUids.map((candidateUid) => db.doc(`userRestrictions/${candidateUid}`))),
          transaction.getAll(...candidateUids.map((candidateUid) => db.doc(`memberDiscoverySettings/${candidateUid}`))),
        ])
        : [[], [], []];
      const eligibilities = await Promise.all(candidateUids.map(async (candidateUid) => {
        const block = await readBlockRelationship(transaction, db, uid, candidateUid);
        const index = candidateUids.indexOf(candidateUid);
        const user = userSnapshots[index].data();
        const indexedProfile = docs.find((doc) => doc.id === candidateUid)?.data();
        const currentProfile = user
          ? createPublicProjection(
            candidateUid,
            user,
            Timestamp.now(),
            discoveryVisibility(settingSnapshots[index]?.data()),
          )
          : null;
        const restriction = restrictionSnapshots[index].data();
        return {
          uid: candidateUid,
          blocked: block.blocked,
          profile: currentProfile,
          cursorUsername: indexedProfile?.['username'],
          eligible: user?.['accountStatus'] === 'active'
            && settingSnapshots[index]?.data()?.['enabled'] === true
            && !summaryHasActiveRestriction(restriction, candidateUid, 'FULL_ACCOUNT')
            && !summaryHasActiveRestriction(restriction, candidateUid, 'DISCOVERY')
            && currentProfile !== null
            && currentProfile?.['username'] === indexedProfile?.['username']
            && matchesSearchFilters(currentProfile, filters),
        };
      }));
      const eligibilityByUid = new Map(eligibilities.map((item) => [item.uid, item]));
      return docs.map((doc) => {
        const eligibility = eligibilityByUid.get(doc.id);
        return {
          profile: eligibility?.profile,
          cursorUsername: doc.data()['username'] as string,
          eligible: doc.id !== uid
            && eligibility?.eligible === true
            && eligibility.blocked === false,
          id: doc.id,
        };
      });
    });
    if (page.length === 0) break;
    scanned += page.length;
    for (const entry of page) {
      const entryCursor = {
        uid: entry.id,
        username: entry.cursorUsername,
      };
      currentCursor = entryCursor;
      if (entry.eligible && entry.profile) {
        if (items.length === pageSize) {
          hasMore = true;
          foundMoreEligible = true;
          break;
        }
        items.push({
          uid: entry.id,
          displayName: entry.profile['displayName'],
          username: entry.profile['username'],
          ...(entry.profile['photoURL'] ? { photoURL: entry.profile['photoURL'] } : {}),
          ...(entry.profile['bio'] ? { bio: entry.profile['bio'] } : {}),
          ...(entry.profile['city'] ? { city: entry.profile['city'] } : {}),
          ...(entry.profile['country'] ? { country: entry.profile['country'] } : {}),
          ...(Array.isArray(entry.profile['roles']) ? { roles: entry.profile['roles'] } : {}),
          ...(Array.isArray(entry.profile['languages'])
            ? { languages: entry.profile['languages'] }
            : {}),
          ...(Array.isArray(entry.profile['interests'])
            ? { interests: entry.profile['interests'] }
            : {}),
        });
        returnedCursor = entryCursor;
      }
    }
    if (hasMore) break;
    if (page.length < batchSize) break;
    couldHaveMore = true;
  }
  if (!hasMore && scanned >= scanLimit && couldHaveMore) hasMore = true;
  const nextCursor = foundMoreEligible ? returnedCursor : currentCursor;
  return {
    items,
    hasMore,
    nextCursor: hasMore && nextCursor
      ? Buffer.from(JSON.stringify(nextCursor)).toString('base64url')
      : null,
  };
}

function matchesSearchFilters(
  profile: FirebaseFirestore.DocumentData | null,
  filters: MemberSearchFilters,
): boolean {
  return profile !== null
    && (!filters.city || profile['city'] === filters.city)
    && (!filters.country || profile['country'] === filters.country)
    && (!filters.role
      || (Array.isArray(profile['roles']) && profile['roles'].includes(filters.role)));
}

export async function readDiscoverableMemberProfile(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const uid = caller(request);
  const input = inputObject(request.data, ['username']);
  const rawUsername = input['username'];
  if (typeof rawUsername !== 'string') {
    throw new HttpsError('invalid-argument', 'The profile username is invalid.');
  }
  const username = rawUsername.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    throw new HttpsError('invalid-argument', 'The profile username is invalid.');
  }
  const settingsRef = db.doc(`memberDiscoverySettings/${uid}`);
  const windowMs = profileLookupWindowMs;
  const result = await db.runTransaction(async (transaction) => {
    await assertEligible(transaction, db, uid, 'DISCOVERY');
    const callerSettingsSnapshot = await transaction.get(settingsRef);
    const callerSettings = callerSettingsSnapshot.data();
    const now = Timestamp.now();
    const storedLookups = callerSettings?.['profileLookupTimestamps'];
    if (storedLookups !== undefined && !isLookupTimestampArray(storedLookups)) {
      throw new HttpsError('failed-precondition', 'Profile lookup limits require attention.');
    }
    const lookupTimestamps = isLookupTimestampArray(storedLookups) ? storedLookups : [];
    if (lookupTimestamps.some((timestamp) => timestamp.toMillis() > now.toMillis())) {
      throw new HttpsError('failed-precondition', 'Profile lookup limits require attention.');
    }
    const recentLookups = lookupTimestamps.filter((timestamp) =>
      now.toMillis() - timestamp.toMillis() < windowMs,
    );
    if (recentLookups.length >= profileLookupLimit) {
      throw new HttpsError('resource-exhausted', 'Too many profile lookups. Try again later.');
    }
    const matches = await transaction.get(
      db.collection('publicMemberDiscovery')
        .where('optedIn', '==', true)
        .where('username', '==', username)
        .limit(2),
    );
    const projectionDoc = matches.size === 1 ? matches.docs[0] : undefined;
    let response: FirebaseFirestore.DocumentData | null = null;
    if (projectionDoc) {
      const targetUid = projectionDoc.id;
      const [target, targetSettings, targetRestrictions, reviewStats] = await Promise.all([
        transaction.get(db.doc(`users/${targetUid}`)),
        transaction.get(db.doc(`memberDiscoverySettings/${targetUid}`)),
        transaction.get(db.doc(`userRestrictions/${targetUid}`)),
        transaction.get(db.doc(`profileReviewStats/${targetUid}`)),
      ]);
      const block = await readBlockRelationship(transaction, db, uid, targetUid);
      const targetProfile = target.data();
      const visibility = discoveryVisibility(targetSettings.data());
      const targetProjection = targetProfile
        ? createPublicProjection(targetUid, targetProfile, now, visibility)
        : null;
      const eligible = targetSettings.data()?.['enabled'] === true
        && targetProfile?.['accountStatus'] === 'active'
        && !summaryHasActiveRestriction(targetRestrictions.data(), targetUid, 'FULL_ACCOUNT')
        && !summaryHasActiveRestriction(targetRestrictions.data(), targetUid, 'DISCOVERY')
        && !block.blocked
        && projectionDoc.data()?.['uid'] === targetUid
        && projectionDoc.data()?.['username'] === username
        && targetProfile?.['username'] === username
        && targetProjection !== null;
      if (eligible && targetProjection) {
        const credibility = publicReviewStats(reviewStats.data(), targetUid);
        response = {
          profile: {
            displayName: targetProjection['displayName'],
            username: targetProjection['username'],
            ...(targetProjection['photoURL'] ? { photoURL: targetProjection['photoURL'] } : {}),
            ...(targetProjection['bio'] ? { bio: targetProjection['bio'] } : {}),
            ...(targetProjection['city'] ? { city: targetProjection['city'] } : {}),
            ...(targetProjection['country'] ? { country: targetProjection['country'] } : {}),
            ...(Array.isArray(targetProjection['roles'])
              ? { roles: targetProjection['roles'] }
              : {}),
            ...(Array.isArray(targetProjection['languages'])
              ? { languages: targetProjection['languages'] }
              : {}),
            ...(Array.isArray(targetProjection['interests'])
              ? { interests: targetProjection['interests'] }
              : {}),
          },
          credibility,
        };
      }
    }
    transaction.set(settingsRef, {
      profileLookupTimestamps: [...recentLookups, now],
      updatedAt: now,
    }, { merge: true });
    return response;
  });
  return result;
}

function publicReviewStats(
  data: FirebaseFirestore.DocumentData | undefined,
  uid: string,
): { reviewCount: number; averageRating: number | null } {
  if (!data) return { reviewCount: 0, averageRating: null };
  const reviewCount = data['reviewCount'];
  const ratingTotal = data['ratingTotal'];
  if (data['uid'] !== uid || !Number.isInteger(reviewCount) || reviewCount < 1
      || !Number.isInteger(ratingTotal) || ratingTotal < reviewCount
      || ratingTotal > reviewCount * 5) {
    throw new HttpsError('failed-precondition', 'The profile credibility summary requires attention.');
  }
  return {
    reviewCount,
    averageRating: Math.round((ratingTotal / reviewCount) * 10) / 10,
  };
}

function buildMemberQuery(
  db: FirebaseFirestore.Firestore,
  filters: MemberSearchFilters,
  pageSize: number,
  cursor: MemberSearchCursor | null,
): FirebaseFirestore.Query {
  let query: FirebaseFirestore.Query = db.collection('publicMemberDiscovery')
    .where('optedIn', '==', true);
  if (filters.country) query = query.where('country', '==', filters.country);
  if (filters.city) query = query.where('city', '==', filters.city);
  if (filters.role) query = query.where('roles', 'array-contains', filters.role);
  query = query.orderBy('username', 'asc').orderBy(FieldPath.documentId(), 'asc');
  if (cursor) query = query.startAfter(cursor.username, cursor.uid);
  return query.limit(pageSize);
}
