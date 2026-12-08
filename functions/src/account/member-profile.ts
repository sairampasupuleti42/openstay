import { Timestamp } from 'firebase-admin/firestore';
import { CallableRequest, HttpsError, onCall } from 'firebase-functions/v2/https';
import { enforceAppCheck } from '../app-check.js';
import { assertValidSession } from '../auth/sessions.js';
import { getTargetFirestore } from '../firestore-db.js';
import { publicTextScreeningMessage, screenPublicText } from '../hosting/public-text-screening.js';
import {
  assertEligible,
  summaryHasActiveRestriction,
} from '../trust-safety/policy.js';
import { screenMemberProfileText } from './member-profile-policy.js';

const callableOptions = { region: 'us-central1', enforceAppCheck };
const usernamePattern = /^[a-z0-9_]{3,20}$/;
const updateFields = [
  'displayName',
  'photoURL',
  'bio',
  'country',
  'city',
  'languages',
  'interests',
] as const;

type CreateProfileInput = {
  action: 'initialize' | 'ensure';
  expectedUid: string;
  displayName: string;
  photoURL?: string;
  username?: string;
  usernameCandidates?: string[];
};

type UpdateProfileInput = {
  action: 'update';
  expectedUid: string;
  updates: Record<string, unknown>;
};

type ChangeUsernameInput = {
  action: 'change-username';
  expectedUid: string;
  username: string;
};

type MemberProfileInput = CreateProfileInput | UpdateProfileInput | ChangeUsernameInput;

export const saveOwnMemberProfile = onCall(callableOptions, (request) =>
  saveMemberProfile(request, getTargetFirestore()));

export async function saveMemberProfile(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
): Promise<{ saved: true }> {
  const { uid } = await assertValidSession(request, db, { requireEmailVerified: false });

  const input = parseRequest(request.data, uid);
  if (input.action === 'initialize' || input.action === 'ensure') {
    return createOrEnsureProfile(input, db);
  }
  if (input.action === 'change-username') {
    requireVerified(request);
    return changeUsername(input, db);
  }
  if (input.action !== 'update') throw invalidProfileRequest();
  requireVerified(request);
  return updateProfile(input, db);
}

function parseRequest(value: unknown, uid: string): MemberProfileInput {
  const input = record(value);
  if (!input || input['expectedUid'] !== uid
      || typeof input['action'] !== 'string') {
    throw invalidProfileRequest();
  }
  if (input['action'] === 'initialize' || input['action'] === 'ensure') {
    const allowed = ['action', 'expectedUid', 'displayName', 'photoURL', 'username', 'usernameCandidates'];
    if (!hasOnlyKeys(input, allowed)
        || typeof input['displayName'] !== 'string'
        || input['displayName'].trim().length === 0
        || input['displayName'].length > 100
        || (input['photoURL'] !== undefined
          && (typeof input['photoURL'] !== 'string' || input['photoURL'].length > 2048))) {
      throw invalidProfileRequest();
    }
    if (input['action'] === 'initialize') {
      if (typeof input['username'] !== 'string'
          || !usernamePattern.test(input['username'])
          || input['usernameCandidates'] !== undefined) {
        throw invalidProfileRequest();
      }
      assertMemberProfileTextAllowed({
        displayName: input['displayName'],
        username: input['username'],
      });
      return {
        action: 'initialize',
        expectedUid: uid,
        displayName: input['displayName'].trim(),
        ...(typeof input['photoURL'] === 'string' ? { photoURL: input['photoURL'] } : {}),
        username: input['username'],
      };
    }

    if (input['username'] !== undefined
        || !Array.isArray(input['usernameCandidates'])
        || input['usernameCandidates'].length === 0
        || input['usernameCandidates'].length > 20
        || !input['usernameCandidates'].every((name) =>
          typeof name === 'string' && usernamePattern.test(name))
        || new Set(input['usernameCandidates']).size !== input['usernameCandidates'].length) {
      throw invalidProfileRequest();
    }
    return {
      action: 'ensure',
      expectedUid: uid,
      displayName: input['displayName'].trim(),
      ...(typeof input['photoURL'] === 'string' ? { photoURL: input['photoURL'] } : {}),
      usernameCandidates: input['usernameCandidates'] as string[],
    };
  }
  if (input['action'] === 'update') {
    if (!hasOnlyKeys(input, ['action', 'expectedUid', 'updates'])) throw invalidProfileRequest();
    const updates = record(input['updates']);
    if (!updates || Object.keys(updates).length === 0 || !hasOnlyKeys(updates, updateFields)) {
      throw invalidProfileRequest();
    }
    validateProfileUpdates(updates);
    assertMemberProfileTextAllowed(updates);
    return { action: 'update', expectedUid: uid, updates };
  }
  if (input['action'] === 'change-username') {
    if (!hasOnlyKeys(input, ['action', 'expectedUid', 'username'])
        || typeof input['username'] !== 'string'
        || !usernamePattern.test(input['username'])) {
      throw invalidProfileRequest();
    }
    assertMemberProfileTextAllowed({ username: input['username'] });
    return { action: 'change-username', expectedUid: uid, username: input['username'] };
  }
  throw invalidProfileRequest();
}

function validateProfileUpdates(updates: Record<string, unknown>): void {
  if ('displayName' in updates
      && (typeof updates['displayName'] !== 'string'
        || !updates['displayName'].trim()
        || updates['displayName'].length > 100)) {
    throw new HttpsError('invalid-argument', 'Enter a profile name of up to 100 characters.');
  }
  if ('photoURL' in updates
      && (typeof updates['photoURL'] !== 'string' || updates['photoURL'].length > 2048)) {
    throw new HttpsError('invalid-argument', 'The profile image reference is invalid.');
  }
  for (const field of ['bio', 'country', 'city'] as const) {
    if (field in updates
        && (typeof updates[field] !== 'string'
          || updates[field].length > (field === 'bio' ? 500 : 100))) {
      throw new HttpsError('invalid-argument', 'One or more profile fields are invalid.');
    }
  }
  for (const field of ['languages', 'interests'] as const) {
    const maxItemLength = field === 'languages' ? 40 : 60;
    if (field in updates
        && (!Array.isArray(updates[field])
          || updates[field].length > 50
          || !updates[field].every((item) =>
            typeof item === 'string' && item.length <= maxItemLength))) {
      throw new HttpsError('invalid-argument', 'One or more profile fields are invalid.');
    }
  }
}

function assertMemberProfileTextAllowed(profile: Record<string, unknown>): void {
  const result = screenMemberProfileText(profile);
  if (result === 'safe') return;
  throw new HttpsError(
    result === 'clear-sensitive-information' ? 'invalid-argument' : 'failed-precondition',
    publicTextScreeningMessage(result),
  );
}

async function createOrEnsureProfile(
  input: CreateProfileInput,
  db: FirebaseFirestore.Firestore,
): Promise<{ saved: true }> {
  const profileRef = db.doc(`users/${input.expectedUid}`);
  const privateRef = db.doc(`userPrivate/${input.expectedUid}`);
  const securityRef = db.doc(`userSecurityState/${input.expectedUid}`);
  return db.runTransaction(async (transaction) => {
    const [profileSnapshot, privateSnapshot, securitySnapshot] = await Promise.all([
      transaction.get(profileRef),
      transaction.get(privateRef),
      transaction.get(securityRef),
    ]);
    const existingCutoff = profileSnapshot.data()?.['sessionRevokedBefore'];
    const securityCutoff = securitySnapshot.data()?.['revokedBefore'];
    if ((existingCutoff != null && !(existingCutoff instanceof Timestamp))
        || (securityCutoff != null && !(securityCutoff instanceof Timestamp))) {
      throw new HttpsError('failed-precondition', 'Account security state requires administrative reconciliation.');
    }
    const sessionRevokedBefore = Timestamp.fromMillis(Math.max(
      existingCutoff instanceof Timestamp ? existingCutoff.toMillis() : 0,
      securityCutoff instanceof Timestamp ? securityCutoff.toMillis() : 0,
    ));

    let username: string;
    let reservationRef: FirebaseFirestore.DocumentReference;
    let reservationSnapshot: FirebaseFirestore.DocumentSnapshot;
    if (profileSnapshot.exists) {
      const existing = profileSnapshot.data();
      const existingUsername = existing?.['username'];
      const accountStatus = existing?.['accountStatus'];
      if (accountStatus === 'active') {
        await assertEligible(transaction, db, input.expectedUid, 'FULL_ACCOUNT');
      } else if (accountStatus === 'deactivated' || accountStatus === 'deletion_pending') {
        await assertNoFullAccountRestriction(transaction, db, input.expectedUid);
      } else {
        throw new HttpsError('failed-precondition', 'This account cannot update its profile.');
      }
      if (existing?.['uid'] !== input.expectedUid
          || typeof existingUsername !== 'string'
          || !usernamePattern.test(existingUsername)) {
        throw new HttpsError('failed-precondition', 'The saved profile requires attention.');
      }
      if (input.action === 'initialize' && input.username !== existingUsername) {
        throw new HttpsError('already-exists', 'The username does not match the saved profile.');
      }
      username = existingUsername;
      reservationRef = db.doc(`usernames/${username}`);
      reservationSnapshot = await transaction.get(reservationRef);
      if (reservationSnapshot.exists && reservationSnapshot.data()?.['uid'] !== input.expectedUid) {
        throw new HttpsError('already-exists', 'The username is already in use.');
      }
      if (!(existingCutoff instanceof Timestamp)
          || existingCutoff.toMillis() !== sessionRevokedBefore.toMillis()) {
        transaction.update(profileRef, { sessionRevokedBefore });
      }
    } else {
      await assertNoFullAccountRestriction(transaction, db, input.expectedUid);
      const candidates = input.action === 'initialize'
        ? [input.username!]
        : input.usernameCandidates!.filter((candidate) =>
          screenPublicText(candidate) === 'safe');
      if (input.action === 'ensure') {
        assertMemberProfileTextAllowed({ displayName: input.displayName });
      }
      if (candidates.length === 0) {
        throw new HttpsError('failed-precondition', 'Choose a different username and try again.');
      }
      const reservationRefs = candidates.map((candidate) => db.doc(`usernames/${candidate}`));
      const reservationSnapshots = await Promise.all(
        reservationRefs.map((ref) => transaction.get(ref)),
      );
      const selectedIndex = reservationSnapshots.findIndex((snapshot) =>
        !snapshot.exists || snapshot.data()?.['uid'] === input.expectedUid);
      if (selectedIndex < 0) throw new HttpsError('already-exists', 'The username is already in use.');
      username = candidates[selectedIndex];
      reservationRef = reservationRefs[selectedIndex];
      reservationSnapshot = reservationSnapshots[selectedIndex];
      assertMemberProfileTextAllowed({ displayName: input.displayName, username });
      const now = Timestamp.now();
      transaction.create(profileRef, {
        uid: input.expectedUid,
        displayName: input.displayName,
        username,
        ...(input.photoURL ? { photoURL: input.photoURL } : {}),
        languages: [],
        interests: [],
        roles: ['traveller'],
        accountStatus: 'active',
        verificationStatus: 'unverified',
        sessionRevokedBefore,
        createdAt: now,
        updatedAt: now,
      });
    }

    const now = Timestamp.now();
    if (!privateSnapshot.exists) {
      transaction.create(privateRef, {
        uid: input.expectedUid,
        privatePreferences: {},
        updatedAt: now,
      });
    } else {
      transaction.set(privateRef, { uid: input.expectedUid, updatedAt: now }, { merge: true });
    }
    if (!reservationSnapshot.exists) {
      transaction.create(reservationRef, {
        uid: input.expectedUid,
        createdAt: now,
        updatedAt: now,
      });
    }
    return { saved: true };
  });
}

async function assertNoFullAccountRestriction(
  transaction: FirebaseFirestore.Transaction,
  db: FirebaseFirestore.Firestore,
  uid: string,
): Promise<void> {
  const restrictionSnapshot = await transaction.get(db.doc(`userRestrictions/${uid}`));
  if (summaryHasActiveRestriction(restrictionSnapshot.data(), uid, 'FULL_ACCOUNT')) {
    throw new HttpsError(
      'failed-precondition',
      'This account is currently restricted.',
      { reason: 'full-account-restriction' },
    );
  }
}

async function updateProfile(
  input: UpdateProfileInput,
  db: FirebaseFirestore.Firestore,
): Promise<{ saved: true }> {
  const profileRef = db.doc(`users/${input.expectedUid}`);
  return db.runTransaction(async (transaction) => {
    await assertEligible(transaction, db, input.expectedUid, 'FULL_ACCOUNT');
    const profileSnapshot = await transaction.get(profileRef);
    const profile = profileSnapshot.data();
    if (!profileSnapshot.exists || !validStoredProfile(profile, input.expectedUid)) {
      throw new HttpsError('failed-precondition', 'The saved profile requires attention.');
    }
    const next = { ...input.updates, updatedAt: Timestamp.now() };
    transaction.update(profileRef, next);
    return { saved: true };
  });
}

async function changeUsername(
  input: ChangeUsernameInput,
  db: FirebaseFirestore.Firestore,
): Promise<{ saved: true }> {
  const uid = input.expectedUid;
  const profileRef = db.doc(`users/${uid}`);
  const newReservationRef = db.doc(`usernames/${input.username}`);
  return db.runTransaction(async (transaction) => {
    await assertEligible(transaction, db, uid, 'FULL_ACCOUNT');
    const [profileSnapshot, newReservationSnapshot] = await Promise.all([
      transaction.get(profileRef),
      transaction.get(newReservationRef),
    ]);
    const profile = profileSnapshot.data();
    if (!profileSnapshot.exists || !validStoredProfile(profile, uid)) {
      throw new HttpsError('failed-precondition', 'The saved profile requires attention.');
    }
    const currentUsername = profile['username'] as string;
    if (currentUsername === input.username) return { saved: true };
    if (newReservationSnapshot.exists
        && newReservationSnapshot.data()?.['uid'] !== uid) {
      throw new HttpsError('already-exists', 'The username is already in use.');
    }

    const oldReservationRef = db.doc(`usernames/${currentUsername}`);
    const oldReservationSnapshot = await transaction.get(oldReservationRef);
    if (oldReservationSnapshot.exists && oldReservationSnapshot.data()?.['uid'] !== uid) {
      throw new HttpsError('failed-precondition', 'The saved username requires attention.');
    }
    const now = Timestamp.now();
    transaction.set(newReservationRef, {
      uid,
      createdAt: newReservationSnapshot.exists
        ? newReservationSnapshot.data()?.['createdAt'] ?? now
        : now,
      updatedAt: now,
    });
    transaction.update(profileRef, { username: input.username, updatedAt: now });
    if (oldReservationSnapshot.exists) transaction.delete(oldReservationRef);
    return { saved: true };
  });
}

function validStoredProfile(
  profile: FirebaseFirestore.DocumentData | undefined,
  uid: string,
): profile is FirebaseFirestore.DocumentData {
  return !!profile
    && profile['uid'] === uid
    && typeof profile['displayName'] === 'string'
    && profile['displayName'].trim().length > 0
    && profile['displayName'].length <= 100
    && typeof profile['username'] === 'string'
    && usernamePattern.test(profile['username'])
    && Array.isArray(profile['languages'])
    && profile['languages'].length <= 50
    && profile['languages'].every((value: unknown) => typeof value === 'string')
    && Array.isArray(profile['interests'])
    && profile['interests'].length <= 50
    && profile['interests'].every((value: unknown) => typeof value === 'string')
    && Array.isArray(profile['roles'])
    && profile['roles'].length >= 1
    && profile['roles'].length <= 2
    && profile['roles'].every((role: unknown) => role === 'traveller' || role === 'host')
    && ['active', 'suspended', 'deactivated', 'deletion_pending', 'deleted']
      .includes(profile['accountStatus'])
    && ['unverified', 'pending', 'verified'].includes(profile['verificationStatus'])
    && (profile['photoURL'] === undefined
      || (typeof profile['photoURL'] === 'string' && profile['photoURL'].length <= 2048))
    && (profile['bio'] === undefined
      || (typeof profile['bio'] === 'string' && profile['bio'].length <= 500))
    && (profile['country'] === undefined
      || (typeof profile['country'] === 'string' && profile['country'].length <= 100))
    && (profile['city'] === undefined
      || (typeof profile['city'] === 'string' && profile['city'].length <= 100))
    && profile['createdAt'] instanceof Timestamp
    && profile['updatedAt'] instanceof Timestamp;
}

function requireVerified(request: CallableRequest<unknown>): void {
  if (request.auth?.token.email_verified !== true) {
    throw new HttpsError('failed-precondition', 'Verify your email before updating your profile.');
  }
}

function invalidProfileRequest(): HttpsError {
  return new HttpsError('invalid-argument', 'The profile request is invalid.');
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}
