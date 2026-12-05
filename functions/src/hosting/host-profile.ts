import { Timestamp } from 'firebase-admin/firestore';
import { CallableRequest, HttpsError, onCall } from 'firebase-functions/v2/https';
import { enforceAppCheck } from '../app-check.js';
import { getTargetFirestore } from '../firestore-db.js';
import { assertEligible } from '../trust-safety/policy.js';
import { assertPublicTextAllowed } from './public-listings.js';
import {
  HOST_PARTICIPATION_TERMS_DIGEST,
  HOST_PARTICIPATION_TERMS_VERSION,
} from './host-participation.js';

const callableOptions = { region: 'us-central1', enforceAppCheck };
const languagePattern = /^[a-z]{2,3}(?:-[A-Z]{2})?$/;
const profileFields = ['displayName', 'introduction', 'languages', 'visibility'] as const;

type HostProfileChanges = Partial<{
  displayName: string;
  introduction: string;
  languages: string[];
  visibility: 'private' | 'public';
}>;

export const saveOwnHostProfile = onCall(callableOptions, (request) =>
  saveHostProfile(request, getTargetFirestore()));

export async function saveHostProfile(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
): Promise<{ saved: true }> {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to update your host profile.');
  if (request.auth?.token.email_verified !== true) {
    throw new HttpsError('failed-precondition', 'Verify your email before updating your host profile.');
  }
  const input = record(request.data);
  if (!input
      || !hasOnlyKeys(input, ['action', 'expectedUid', 'profile', 'updates'])
      || input['expectedUid'] !== uid
      || (input['action'] !== 'create' && input['action'] !== 'update')
      || (input['action'] === 'create'
        ? !('profile' in input) || 'updates' in input
        : !('updates' in input) || 'profile' in input)) {
    throw new HttpsError('invalid-argument', 'The host profile request is invalid.');
  }
  const action = input['action'];
  const changes = action === 'create'
    ? parseCreateProfile(input['profile'])
    : parseProfileUpdates(input['updates']);
  const profileRef = db.doc(`hostProfiles/${uid}`);
  const consentRef = db.doc(`hostPrivate/${uid}`);

  return db.runTransaction(async (transaction) => {
    await assertEligible(transaction, db, uid, 'HOSTING');
    const [profileSnapshot, consentSnapshot] = await Promise.all([
      transaction.get(profileRef),
      transaction.get(consentRef),
    ]);
    const consent = consentSnapshot.data();
    const hasCurrentConsent = consentSnapshot.exists
      && consent?.['uid'] === uid
      && consent['termsVersion'] === HOST_PARTICIPATION_TERMS_VERSION
      && consent['termsDigest'] === HOST_PARTICIPATION_TERMS_DIGEST
      && consent['consentState'] === 'accepted'
      && typeof consent['eventId'] === 'string'
      && /^[a-f0-9]{64}$/.test(consent['eventId']);

    if (action === 'create') {
        if (!hasCurrentConsent) {
          throw new HttpsError('failed-precondition', 'Accept the current host participation terms first.');
        }
      if (profileSnapshot.exists) {
        const existing = profileSnapshot.data();
        if (validStoredProfile(existing, uid)
            && existing['visibility'] === 'private'
            && existing['displayName'] === changes.displayName
            && existing['introduction'] === changes.introduction
            && sameLanguages(existing['languages'], changes.languages)) {
          return { saved: true };
        }
        throw new HttpsError('already-exists', 'A host profile already exists.');
      }
      const now = Timestamp.now();
      transaction.create(profileRef, {
        uid,
        ...changes,
        visibility: 'private',
        createdAt: now,
        updatedAt: now,
      });
      return { saved: true };
    }

    const existing = profileSnapshot.data();
    if (!profileSnapshot.exists || !validStoredProfile(existing, uid)) {
      throw new HttpsError('failed-precondition', 'The saved host profile requires attention.');
    }
    const nextVisibility = changes.visibility ?? existing['visibility'];
    if (nextVisibility === 'public') {
      if (!hasCurrentConsent) {
        throw new HttpsError('failed-precondition', 'Accept the current host participation terms before making your profile public.');
      }
      assertPublicTextAllowed(changes.displayName ?? existing['displayName']);
      const introduction = changes.introduction ?? existing['introduction'];
      if (typeof introduction === 'string') assertPublicTextAllowed(introduction);
    }
    transaction.update(profileRef, { ...changes, updatedAt: Timestamp.now() });
    return { saved: true };
  });
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function parseCreateProfile(value: unknown): HostProfileChanges {
  const profile = record(value);
  if (!profile || !hasOnlyKeys(profile, ['displayName', 'introduction', 'languages'])
      || typeof profile['displayName'] !== 'string'
      || !Array.isArray(profile['languages'])) {
    throw new HttpsError('invalid-argument', 'The host profile details are invalid.');
  }
  const changes = parseProfileUpdates(profile);
  if (!changes.displayName || !changes.languages) {
    throw new HttpsError('invalid-argument', 'The host profile details are invalid.');
  }
  return changes;
}

function parseProfileUpdates(value: unknown): HostProfileChanges {
  const updates = record(value);
  if (!updates || !hasOnlyKeys(updates, profileFields)) {
    throw new HttpsError('invalid-argument', 'The host profile updates are invalid.');
  }
  const changes: HostProfileChanges = {};
  if ('displayName' in updates) {
    const name = updates['displayName'];
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) {
      throw new HttpsError('invalid-argument', 'Enter a public host name of up to 100 characters.');
    }
    changes.displayName = name.trim();
  }
  if ('introduction' in updates) {
    const introduction = updates['introduction'];
    if (typeof introduction !== 'string' || introduction.length > 500) {
      throw new HttpsError('invalid-argument', 'The introduction must be 500 characters or fewer.');
    }
    changes.introduction = introduction.trim();
  }
  if ('languages' in updates) {
    const languages = updates['languages'];
    if (!Array.isArray(languages)
        || languages.length > 10
        || !languages.every((language) =>
          typeof language === 'string' && languagePattern.test(language))
        || new Set(languages).size !== languages.length) {
      throw new HttpsError('invalid-argument', 'Use up to 10 unique language codes, such as en or mi.');
    }
    changes.languages = [...languages] as string[];
  }
  if ('visibility' in updates) {
    const visibility = updates['visibility'];
    if (visibility !== 'private' && visibility !== 'public') {
      throw new HttpsError('invalid-argument', 'Host profile visibility is invalid.');
    }
    changes.visibility = visibility;
  }
  return changes;
}

function validStoredProfile(
  value: FirebaseFirestore.DocumentData | undefined,
  uid: string,
): value is FirebaseFirestore.DocumentData & {
  displayName: string;
  visibility: 'private' | 'public';
} {
  return !!value
    && Object.keys(value).every((key) =>
      ['uid', 'displayName', 'introduction', 'languages', 'visibility', 'createdAt', 'updatedAt']
        .includes(key))
    && value['uid'] === uid
    && typeof value['displayName'] === 'string'
    && value['displayName'].trim().length > 0
    && value['displayName'].length <= 100
    && (value['introduction'] === undefined
      || (typeof value['introduction'] === 'string' && value['introduction'].length <= 500))
    && Array.isArray(value['languages'])
    && value['languages'].length <= 10
    && value['languages'].every((language: unknown) =>
      typeof language === 'string' && languagePattern.test(language))
    && new Set(value['languages']).size === value['languages'].length
    && (value['visibility'] === 'private' || value['visibility'] === 'public')
    && value['createdAt'] instanceof Timestamp
    && value['updatedAt'] instanceof Timestamp;
}

function sameLanguages(current: unknown, requested: string[] | undefined): boolean {
  return Array.isArray(current)
    && Array.isArray(requested)
    && current.length === requested.length
    && current.every((language, index) => language === requested[index]);
}
