import {
  FieldPath,
  Timestamp,
} from 'firebase-admin/firestore';
import {
  CallableRequest,
  HttpsError,
  onCall,
} from 'firebase-functions/v2/https';
import { enforceAppCheck } from '../app-check.js';
import { getTargetFirestore } from '../firestore-db.js';
import {
  HOST_PARTICIPATION_TERMS_DIGEST,
  HOST_PARTICIPATION_TERMS_VERSION,
} from './host-participation.js';
import { summaryHasActiveRestriction } from '../trust-safety/policy.js';
import {
  isSafePublicText,
  publicTextScreeningMessage,
  screenPublicText,
} from './public-text-screening.js';

export {
  isSafePublicText,
  publicTextScreeningMessage,
  screenPublicText,
} from './public-text-screening.js';

const FUNCTIONS_REGION = 'us-central1';
const PAGE_SIZE_DEFAULT = 12;
const PAGE_SIZE_MAX = 20;
const SCAN_LIMIT = 100;
const SCAN_BATCH_SIZE = 25;
const LISTING_FIELDS = [
  'listingId',
  'hostUid',
  'title',
  'description',
  'accommodationType',
  'country',
  'city',
  'region',
  'areaDescription',
  'guestCapacity',
  'bedrooms',
  'beds',
  'bathrooms',
  'amenities',
  'houseRules',
  'status',
  'createdAt',
  'updatedAt',
  'publishedAt',
  'pausedAt',
  'archivedAt',
] as const;
const ACCOMMODATION_TYPES = [
  'private_room',
  'shared_room',
  'entire_home',
  'guest_house',
  'farm_stay',
  'other',
] as const;
const APPROVED_AMENITIES = [
  'wifi',
  'kitchen',
  'ac',
  'heating',
  'tv',
  'laundry',
  'parking',
  'pool',
  'gym',
  'pet_friendly',
  'hot_water',
  'elevator',
  'bathtub',
  'shower',
  'dishwasher',
  'microwave',
  'oven',
  'refrigerator',
  'freezer',
  'balcony',
  'garden',
  'workspace',
  'iron',
  'games',
  'bbq',
  'outdoor_furniture',
  'fireplace',
  'safe',
  'crib',
  'high_chair',
] as const;
export function assertPublicTextAllowed(value: string): void {
  const result = screenPublicText(value);
  if (result !== 'safe') {
    throw new HttpsError(
      result === 'clear-sensitive-information' ? 'invalid-argument' : 'failed-precondition',
      publicTextScreeningMessage(result),
    );
  }
}

type AccommodationType = typeof ACCOMMODATION_TYPES[number];

interface SearchFilters {
  country?: string;
  city?: string;
  accommodationType?: AccommodationType;
  minimumGuests?: number;
}

interface SearchCursor {
  filterKey: string;
  listingId: string;
  publishedAtMillis: number;
  guestCapacity: number;
}

export interface PublicListingSummary {
  listingId: string;
  title: string;
  country: string;
  city: string;
  region?: string;
  accommodationType: AccommodationType;
  guestCapacity: number;
}

export interface PublicHostProfile {
  displayName: string;
  introduction?: string;
  languages: string[];
}

export interface PublicListingDetails extends PublicListingSummary {
  description: string;
  bedrooms: number;
  beds: number;
  bathrooms: number;
  amenities: string[];
  houseRules: string[];
  host: PublicHostProfile | null;
}

export interface PublicListingPage {
  items: PublicListingSummary[];
  nextCursor: string | null;
  hasMore: boolean;
}

interface ValidPublicListingData extends Record<string, unknown> {
  listingId: string;
  hostUid: string;
  title: string;
  description: string;
  accommodationType: AccommodationType;
  country: string;
  city: string;
  region?: string;
  guestCapacity: number;
  bedrooms: number;
  beds: number;
  bathrooms: number;
  amenities: string[];
  houseRules: string[];
  status: 'published';
  createdAt: Timestamp;
  updatedAt: Timestamp;
  publishedAt: Timestamp;
}

interface ValidPublicHostData extends Record<string, unknown> {
  displayName: string;
  introduction?: string;
  languages: string[];
}

export const searchPublishedListings = onCall(
  { enforceAppCheck, region: FUNCTIONS_REGION },
  (request) => searchPublicListings(request, getTargetFirestore()),
);

export const getPublicListingDetails = onCall(
  { enforceAppCheck, region: FUNCTIONS_REGION },
  (request) => loadPublicListingDetails(request, getTargetFirestore()),
);

export async function searchPublicListings(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
): Promise<PublicListingPage> {
  const { filters, pageSize, cursor } = parseSearchRequest(request.data);
  const filterKey = getFilterKey(filters);
  if (cursor && cursor.filterKey !== filterKey) {
    throw new HttpsError('invalid-argument', 'The listing search cursor does not match these filters.');
  }

  const items: PublicListingSummary[] = [];
  let currentCursor = cursor;
  let scanned = 0;
  let hasMore = false;

  while (items.length < pageSize && scanned < SCAN_LIMIT) {
    const batchLimit = Math.min(SCAN_BATCH_SIZE, SCAN_LIMIT - scanned);
    let query = db.collection('listings').where('status', '==', 'published');
    if (filters.country) query = query.where('country', '==', filters.country);
    if (filters.city) query = query.where('city', '==', filters.city);
    if (filters.accommodationType) {
      query = query.where('accommodationType', '==', filters.accommodationType);
    }
    if (filters.minimumGuests !== undefined) {
      query = query.where('guestCapacity', '>=', filters.minimumGuests);
      query = query.orderBy('guestCapacity', 'asc');
    }
    query = query.orderBy('publishedAt', 'desc').orderBy(FieldPath.documentId(), 'desc');
    if (currentCursor) {
      query = filters.minimumGuests !== undefined
        ? query.startAfter(
          currentCursor.guestCapacity,
          Timestamp.fromMillis(currentCursor.publishedAtMillis),
          currentCursor.listingId,
        )
        : query.startAfter(
          Timestamp.fromMillis(currentCursor.publishedAtMillis),
          currentCursor.listingId,
        );
    }
    const { page, eligibleHosts } = await readEligibleBatch(db, query.limit(batchLimit));
    if (page.empty) {
      hasMore = false;
      break;
    }

    let processed = 0;
    for (const document of page.docs) {
      const data = document.data();
      const nextCursor = createCursor(document.id, data, filterKey);
      if (!nextCursor) {
        throw new HttpsError('failed-precondition', 'A published listing has invalid pagination data.');
      }
      currentCursor = nextCursor;
      scanned++;
      processed++;
      const hostUid = data['hostUid'];
      if (!eligibleHosts.has(hostUid) || !isValidPublicListing(data, document.id)) continue;
      const summary = toPublicSummary(data, document.id);
      if (!summary) continue;
      items.push(summary);
      if (items.length === pageSize) break;
    }

    hasMore = processed < page.size || page.size === batchLimit;
    if (page.size < batchLimit || items.length === pageSize) break;
  }

  if (scanned === SCAN_LIMIT && items.length < pageSize) hasMore = true;
  return {
    items,
    hasMore,
    nextCursor: hasMore && currentCursor ? encodeCursor(currentCursor) : null,
  };
}

export async function loadPublicListingDetails(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
): Promise<PublicListingDetails | null> {
  const listingId = parseListingDetailsRequest(request.data);
  const publicData = await db.runTransaction(async (transaction) => {
    const listingSnapshot = await transaction.get(db.doc(`listings/${listingId}`));
    const data = listingSnapshot.data();
    if (!listingSnapshot.exists || !data || !isValidPublicListing(data, listingSnapshot.id)) {
      return null;
    }
    const hostUid = data['hostUid'];
    const [userSnapshot, consentSnapshot, hostSnapshot, restrictionSummary] = await Promise.all([
      transaction.get(db.doc(`users/${hostUid}`)),
      transaction.get(db.doc(`hostPrivate/${hostUid}`)),
      transaction.get(db.doc(`hostProfiles/${hostUid}`)),
      transaction.get(db.doc(`userRestrictions/${hostUid}`)),
    ]);
    if (userSnapshot.data()?.['accountStatus'] !== 'active'
      || summaryHasActiveRestriction(restrictionSummary.data(), hostUid, 'FULL_ACCOUNT')
      || summaryHasActiveRestriction(restrictionSummary.data(), hostUid, 'DISCOVERY')
      || !hasCurrentConsent(consentSnapshot.data(), hostUid)) {
      return null;
    }
    return {
      listing: data,
      host: hostSnapshot.exists
        ? toPublicHostProfile(hostSnapshot.data(), hostUid)
        : null,
    };
  });
  if (!publicData) return null;
  const { listing: data, host } = publicData;
  return {
    ...toPublicSummary(data, listingId)!,
    description: data['description'],
    bedrooms: data['bedrooms'],
    beds: data['beds'],
    bathrooms: data['bathrooms'],
    amenities: [...data['amenities']],
    houseRules: [...data['houseRules']],
    host,
  };
}

function parseSearchRequest(data: unknown): {
  filters: SearchFilters;
  pageSize: number;
  cursor: SearchCursor | null;
} {
  if (!isRecord(data) || !hasOnlyKeys(data, ['filters', 'pageSize', 'cursor'])) {
    throw new HttpsError('invalid-argument', 'The listing search request is invalid.');
  }
  const filterInput = data['filters'];
  if (!isRecord(filterInput)
    || !hasOnlyKeys(filterInput, ['country', 'city', 'accommodationType', 'minimumGuests'])) {
    throw new HttpsError('invalid-argument', 'The listing search filters are invalid.');
  }

  const filters: SearchFilters = {};
  for (const field of ['country', 'city'] as const) {
    const value = filterInput[field];
    if (value !== undefined) {
      if (typeof value !== 'string' || value.trim().length < 2 || value.trim().length > 100) {
        throw new HttpsError('invalid-argument', `The ${field} filter is invalid.`);
      }
      filters[field] = value.trim();
    }
  }
  const accommodationType = filterInput['accommodationType'];
  if (accommodationType !== undefined) {
    if (!ACCOMMODATION_TYPES.includes(accommodationType as AccommodationType)) {
      throw new HttpsError('invalid-argument', 'The accommodation type filter is invalid.');
    }
    filters.accommodationType = accommodationType as AccommodationType;
  }
  const minimumGuests = filterInput['minimumGuests'];
  if (minimumGuests !== undefined) {
    if (typeof minimumGuests !== 'number'
      || !Number.isInteger(minimumGuests)
      || minimumGuests < 1
      || minimumGuests > 10) {
      throw new HttpsError('invalid-argument', 'The minimum guest count is invalid.');
    }
    filters.minimumGuests = minimumGuests;
  }

  const pageSize = data['pageSize'] ?? PAGE_SIZE_DEFAULT;
  if (typeof pageSize !== 'number'
    || !Number.isInteger(pageSize)
    || pageSize < 1
    || pageSize > PAGE_SIZE_MAX) {
    throw new HttpsError('invalid-argument', `The page size must be from 1 to ${PAGE_SIZE_MAX}.`);
  }
  const cursor = data['cursor'] === undefined || data['cursor'] === null
    ? null
    : decodeCursor(data['cursor']);
  return { filters, pageSize, cursor };
}

function parseListingDetailsRequest(data: unknown): string {
  if (!isRecord(data)
    || !hasOnlyKeys(data, ['listingId'])
    || typeof data['listingId'] !== 'string'
    || !/^[^/]{1,150}$/.test(data['listingId'])) {
    throw new HttpsError('invalid-argument', 'The listing detail request is invalid.');
  }
  return data['listingId'];
}

function getFilterKey(filters: SearchFilters): string {
  return JSON.stringify({
    country: filters.country ?? null,
    city: filters.city ?? null,
    accommodationType: filters.accommodationType ?? null,
    minimumGuests: filters.minimumGuests ?? null,
  });
}

function createCursor(
  listingId: string,
  data: Record<string, unknown>,
  filterKey: string,
): SearchCursor | null {
  if (!(data['publishedAt'] instanceof Timestamp)
    || typeof data['guestCapacity'] !== 'number'
    || !Number.isInteger(data['guestCapacity'])) return null;
  return {
    filterKey,
    listingId,
    publishedAtMillis: data['publishedAt'].toMillis(),
    guestCapacity: data['guestCapacity'],
  };
}

function encodeCursor(cursor: SearchCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function decodeCursor(value: unknown): SearchCursor {
  if (typeof value !== 'string'
    || value.length > 1024
    || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new HttpsError('invalid-argument', 'The listing search cursor is invalid.');
  }
  try {
    const decoded = Buffer.from(value, 'base64url').toString('utf8');
    const cursor = JSON.parse(decoded) as unknown;
    if (!isRecord(cursor)
      || !hasOnlyKeys(cursor, ['filterKey', 'listingId', 'publishedAtMillis', 'guestCapacity'])
      || typeof cursor['filterKey'] !== 'string'
      || typeof cursor['listingId'] !== 'string'
      || !/^[^/]{1,150}$/.test(cursor['listingId'])
      || typeof cursor['publishedAtMillis'] !== 'number'
      || !Number.isFinite(cursor['publishedAtMillis'])
      || typeof cursor['guestCapacity'] !== 'number'
      || !Number.isInteger(cursor['guestCapacity'])
      || cursor['guestCapacity'] < 1
      || cursor['guestCapacity'] > 10
      || Buffer.from(decoded, 'utf8').toString('base64url') !== value) {
      throw new Error('Invalid cursor.');
    }
    return cursor as unknown as SearchCursor;
  } catch {
    throw new HttpsError('invalid-argument', 'The listing search cursor is invalid.');
  }
}

async function readEligibleBatch(
  db: FirebaseFirestore.Firestore,
  query: FirebaseFirestore.Query,
): Promise<{ page: FirebaseFirestore.QuerySnapshot; eligibleHosts: Set<string> }> {
  return db.runTransaction(async (transaction) => {
    const page = await transaction.get(query);
    const hostUids = page.docs.map((document) => document.data()['hostUid']);
  const uniqueUids = [...new Set(hostUids.filter(
    (uid): uid is string => typeof uid === 'string' && uid.length > 0,
  ))];
    const eligibility = await Promise.all(uniqueUids.map(async (uid) => {
      const [user, consent, restrictionSummary] = await Promise.all([
        transaction.get(db.doc(`users/${uid}`)),
        transaction.get(db.doc(`hostPrivate/${uid}`)),
        transaction.get(db.doc(`userRestrictions/${uid}`)),
      ]);
      return user.data()?.['accountStatus'] === 'active'
        && !summaryHasActiveRestriction(restrictionSummary.data(), uid, 'FULL_ACCOUNT')
        && !summaryHasActiveRestriction(restrictionSummary.data(), uid, 'DISCOVERY')
        && hasCurrentConsent(consent.data(), uid)
        ? uid
        : null;
    }));
    return {
      page,
      eligibleHosts: new Set(eligibility.filter((uid): uid is string => uid !== null)),
    };
  });
}

function hasCurrentConsent(
  consent: Record<string, unknown> | undefined,
  hostUid: string,
): boolean {
  return consent?.['uid'] === hostUid
    && consent['termsVersion'] === HOST_PARTICIPATION_TERMS_VERSION
    && consent['termsDigest'] === HOST_PARTICIPATION_TERMS_DIGEST
    && consent['consentState'] === 'accepted'
    && typeof consent['eventId'] === 'string'
    && /^[a-f0-9]{64}$/.test(consent['eventId']);
}

export function isValidPublicListing(
  data: Record<string, unknown>,
  listingId: string,
): data is ValidPublicListingData {
  if (Object.keys(data).some((field) => !LISTING_FIELDS.includes(field as typeof LISTING_FIELDS[number]))
    || data['listingId'] !== listingId
    || typeof data['hostUid'] !== 'string'
    || data['hostUid'].length < 1
    || data['hostUid'].length > 128
    || data['hostUid'].includes('/')
    || data['status'] !== 'published'
    || !(data['publishedAt'] instanceof Timestamp)
    || !(data['createdAt'] instanceof Timestamp)
    || !(data['updatedAt'] instanceof Timestamp)
    || typeof data['title'] !== 'string'
    || data['title'].trim().length < 10
    || data['title'].trim().length > 100
    || typeof data['description'] !== 'string'
    || data['description'].trim().length < 50
    || data['description'].trim().length > 2000
    || !isSafeListingText(data)
    || !ACCOMMODATION_TYPES.includes(data['accommodationType'] as AccommodationType)
    || !isBoundedString(data['country'], 2, 100)
    || !isBoundedString(data['city'], 2, 100)
    || (data['region'] !== undefined && !isBoundedString(data['region'], 1, 100))
    || !isIntegerInRange(data['guestCapacity'], 1, 10)
    || !isIntegerInRange(data['bedrooms'], 0, 10)
    || !isIntegerInRange(data['beds'], 1, 15)
    || typeof data['bathrooms'] !== 'number'
    || !Number.isFinite(data['bathrooms'])
    || data['bathrooms'] < 1
    || data['bathrooms'] > 10
    || !Array.isArray(data['amenities'])
    || data['amenities'].length > 30
    || !data['amenities'].every((amenity) =>
      typeof amenity === 'string'
        && APPROVED_AMENITIES.includes(amenity as typeof APPROVED_AMENITIES[number]),
    )
    || !Array.isArray(data['houseRules'])
    || data['houseRules'].length > 15
    || !data['houseRules'].every((rule) =>
      typeof rule === 'string' && rule.length >= 5 && rule.length <= 200,
    )) {
    return false;
  }
  return true;
}

function isSafeListingText(data: Record<string, unknown>): boolean {
  const values = [
    data['title'],
    data['description'],
    data['country'],
    data['city'],
    data['region'],
    data['areaDescription'],
    ...(Array.isArray(data['houseRules']) ? data['houseRules'] : []),
  ];
  return values.every((value) => value === undefined
    || (typeof value === 'string' && isSafePublicText(value)));
}

function toPublicSummary(
  data: Record<string, unknown>,
  listingId: string,
): PublicListingSummary | null {
  if (!isValidPublicListing(data, listingId)) return null;
  return {
    listingId,
    title: data['title'],
    country: data['country'],
    city: data['city'],
    ...(typeof data['region'] === 'string' ? { region: data['region'] } : {}),
    accommodationType: data['accommodationType'] as AccommodationType,
    guestCapacity: data['guestCapacity'],
  };
}

function toPublicHostProfile(
  data: Record<string, unknown> | undefined,
  hostUid: string,
): PublicHostProfile | null {
  if (!data
    || Object.keys(data).some((key) => ![
      'uid',
      'displayName',
      'introduction',
      'languages',
      'visibility',
      'createdAt',
      'updatedAt',
    ].includes(key))
    || data['uid'] !== hostUid
    || data['visibility'] !== 'public'
    || typeof data['displayName'] !== 'string'
    || !data['displayName'].trim()
    || data['displayName'].length > 100
    || !isSafePublicText(data['displayName'])
    || (data['introduction'] !== undefined
      && (typeof data['introduction'] !== 'string'
        || data['introduction'].length > 500
        || !isSafePublicText(data['introduction'])))
    || !Array.isArray(data['languages'])
    || data['languages'].length > 10
    || !data['languages'].every((language) =>
      typeof language === 'string' && /^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(language),
    )
    || !(data['createdAt'] instanceof Timestamp)
    || !(data['updatedAt'] instanceof Timestamp)) {
    return null;
  }
  const safeProfile = data as ValidPublicHostData;
  return {
    displayName: safeProfile.displayName,
    ...(safeProfile.introduction !== undefined
      ? { introduction: safeProfile.introduction }
      : {}),
    languages: [...safeProfile.languages],
  };
}

function isBoundedString(value: unknown, min: number, max: number): value is string {
  if (typeof value !== 'string') return false;
  const length = value.trim().length;
  return length >= min && length <= max;
}

function isIntegerInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}
