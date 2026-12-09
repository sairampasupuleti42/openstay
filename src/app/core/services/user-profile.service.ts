import { Injectable, inject } from '@angular/core';
import { FirebaseApp } from '@angular/fire/app';
import {
  Firestore,
  Timestamp,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
} from '@angular/fire/firestore';
import { Auth, User } from '@angular/fire/auth';
import { OperationType, rethrowFirestoreError } from '../errors/firestore-error';
import { UserPrivateProfile, UserProfile } from '../models/user.model';
import { BrowserCacheService } from '../cache/browser-cache.service';
import { environment } from '../../../environments/environment';
import { initializeConfiguredAppCheck } from '../../app-check-config';
import {
  userProfileCacheKey,
  userPrivateProfileCacheKey,
} from '../cache/browser-cache-logic';

export type UserProfileUpdates = Partial<
  Pick<UserProfile,
    'displayName'
    | 'photoURL'
    | 'bio'
    | 'country'
    | 'city'
    | 'languages'
    | 'interests'
  >
>;

export type UserPrivateProfileUpdates = Partial<
  Pick<UserPrivateProfile, 'phoneNumber' | 'privatePreferences'>
>;

type MemberProfileRequest =
  | {
    action: 'initialize';
    expectedUid: string;
    displayName: string;
    username: string;
    photoURL?: string;
  }
  | {
    action: 'ensure';
    expectedUid: string;
    displayName: string;
    usernameCandidates: string[];
    photoURL?: string;
  }
  | {
    action: 'update';
    expectedUid: string;
    updates: Record<string, unknown>;
  }
  | {
    action: 'change-username';
    expectedUid: string;
    username: string;
  };

@Injectable({ providedIn: 'root' })
export class UserProfileService {
  private readonly auth = inject(Auth, { optional: true });
  private readonly firebaseApp = inject(FirebaseApp);
  private readonly firestore = inject(Firestore);
  private readonly cache = inject(BrowserCacheService);
  private functions?: ReturnType<typeof import('firebase/functions').getFunctions>;

  async getProfile(uid: string, forceRefresh = false): Promise<UserProfile | null> {
    const cacheKey = userProfileCacheKey(uid);
    if (!forceRefresh) {
      const cached = this.cache.get<UserProfile>(cacheKey);
      if (cached) return cached;
    }

    let snapshot;
    try {
      snapshot = await getDoc(doc(this.firestore, 'users', uid));
    } catch (error) {
      rethrowFirestoreError(this.auth, error, OperationType.GET, `users/${uid}`);
    }
    if (!snapshot.exists()) return null;

    const data = snapshot.data();
    if (
      typeof data['uid'] !== 'string'
      || data['uid'] !== snapshot.id
      || typeof data['displayName'] !== 'string'
      || data['displayName'].trim().length === 0
      || typeof data['username'] !== 'string'
      || !/^[a-z0-9_]{3,20}$/.test(data['username'])
      || !Array.isArray(data['languages'])
      || !data['languages'].every((value: unknown) => typeof value === 'string')
      || !Array.isArray(data['interests'])
      || !data['interests'].every((value: unknown) => typeof value === 'string')
      || !Array.isArray(data['roles'])
      || data['roles'].length === 0
      || !data['roles'].every((value: unknown) => value === 'traveller' || value === 'host')
      || !['active', 'suspended', 'deactivated', 'deletion_pending', 'deleted'].includes(data['accountStatus'])
      || !['unverified', 'pending', 'verified'].includes(data['verificationStatus'])
      || !(data['createdAt'] instanceof Timestamp)
      || !(data['updatedAt'] instanceof Timestamp)
      || !this.optionalString(data['photoURL'])
      || !this.optionalString(data['bio'])
      || !this.optionalString(data['country'])
      || !this.optionalString(data['city'])
    ) {
      throw new Error('The saved user profile is invalid. Please contact support.');
    }

    const profile = data as unknown as UserProfile;
    this.cache.set(cacheKey, profile);
    return profile;
  }

  async getPrivateProfile(uid: string, forceRefresh = false): Promise<UserPrivateProfile | null> {
    const cacheKey = userPrivateProfileCacheKey(uid);
    if (!forceRefresh) {
      const cached = this.cache.get<UserPrivateProfile>(cacheKey);
      if (cached) return cached;
    }

    let snapshot;
    try {
      snapshot = await getDoc(doc(this.firestore, 'userPrivate', uid));
    } catch (error) {
      rethrowFirestoreError(this.auth, error, OperationType.GET, `userPrivate/${uid}`);
    }
    if (!snapshot.exists()) return null;

    const privateProfile = validatePrivateProfileData(snapshot.data(), snapshot.id);
    this.cache.set(cacheKey, privateProfile);
    return privateProfile;
  }

  async createInitialProfile(
    user: User,
    profile: { displayName: string; username: string },
  ): Promise<void> {
    const displayName = profile.displayName.trim();
    if (!displayName) throw new Error('A display name is required.');
    const username = normalizeUsername(profile.username);
    await this.saveMemberProfile({
      action: 'initialize',
      expectedUid: user.uid,
      displayName,
      username,
      ...(user.photoURL ? { photoURL: user.photoURL } : {}),
    });
    this.cache.remove(userProfileCacheKey(user.uid));
    this.cache.remove(userPrivateProfileCacheKey(user.uid));
  }

  async createProfile(uid: string, displayName: string, email?: string): Promise<void> {
    await this.saveMemberProfile({
      action: 'ensure',
      expectedUid: uid,
      displayName: displayName.trim() || 'Openstay member',
      usernameCandidates: buildAutomaticUsernameCandidates(email?.split('@')[0] ?? '', uid),
    });
    this.cache.remove(userProfileCacheKey(uid));
    this.cache.remove(userPrivateProfileCacheKey(uid));
  }

  async ensureProfile(user: User): Promise<UserProfile> {
    const emailName = user.email?.split('@')[0] ?? '';
    const displayName = user.displayName?.trim() || 'Openstay member';
    try {
      await this.saveMemberProfile({
        action: 'ensure',
        expectedUid: user.uid,
        displayName,
        ...(user.photoURL ? { photoURL: user.photoURL } : {}),
        usernameCandidates: buildAutomaticUsernameCandidates(emailName, user.uid),
      });
    } catch (error) {
      if (!isFullAccountRestrictionError(error)) throw error;
      const existing = await this.getProfile(user.uid, true);
      if (!existing || existing.accountStatus !== 'active') throw error;
      return existing;
    }
    this.cache.remove(userProfileCacheKey(user.uid));
    this.cache.remove(userPrivateProfileCacheKey(user.uid));

    const created = await this.getProfile(user.uid, true);
    if (!created) throw new Error('The user profile could not be created.');
    return created;
  }

  async updateProfile(uid: string, updates: UserProfileUpdates): Promise<void> {
    this.assertNoProtectedPublicFields(updates);
    try {
      await this.saveMemberProfile({
        action: 'update',
        expectedUid: uid,
        updates: updates as Record<string, unknown>,
      });
    } catch (error) {
      if (!isMissingSavedProfileError(error) || this.auth?.currentUser?.uid !== uid) {
        throw error;
      }
      const existing = await this.getProfile(uid, true);
      if (existing) throw error;
      await this.ensureProfile(this.auth.currentUser);
      await this.saveMemberProfile({
        action: 'update',
        expectedUid: uid,
        updates: updates as Record<string, unknown>,
      });
    }
    this.cache.remove(userProfileCacheKey(uid));
  }

  async updatePrivateProfile(
    uid: string,
    updates: UserPrivateProfileUpdates,
  ): Promise<void> {
    this.assertNoProtectedPrivateFields(updates);
    try {
      await setDoc(
        doc(this.firestore, 'userPrivate', uid),
        { ...updates, updatedAt: serverTimestamp() },
        { merge: true },
      );
      this.cache.remove(userPrivateProfileCacheKey(uid));
    } catch (error) {
      rethrowFirestoreError(this.auth, error, OperationType.UPDATE, `userPrivate/${uid}`);
    }
  }

  async reserveUsername(uid: string, username: string): Promise<void> {
    const normalized = normalizeUsername(username);
    await runTransaction(this.firestore, async (transaction) => {
      const publicRef = doc(this.firestore, 'users', uid);
      const usernameRef = doc(this.firestore, 'usernames', normalized);
      const [publicSnapshot, reservationSnapshot] = await Promise.all([
        transaction.get(publicRef),
        transaction.get(usernameRef),
      ]);

      if (!publicSnapshot.exists()) throw new Error('PROFILE_NOT_FOUND');
      if (publicSnapshot.data()['username'] !== normalized) {
        throw new Error('PROFILE_USERNAME_MISMATCH');
      }
      if (
        reservationSnapshot.exists()
        && reservationSnapshot.data()['uid'] !== uid
      ) {
        throw new Error('USERNAME_TAKEN');
      }
      if (!reservationSnapshot.exists()) {
        transaction.set(usernameRef, {
          uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });
  }

  async changeUsername(uid: string, username: string): Promise<void> {
    const normalized = normalizeUsername(username);
    await this.saveMemberProfile({
      action: 'change-username',
      expectedUid: uid,
      username: normalized,
    });
    this.cache.remove(userProfileCacheKey(uid));
  }

  private async saveMemberProfile(input: MemberProfileRequest): Promise<void> {
    if (this.auth?.currentUser?.uid !== input.expectedUid) {
      throw new Error('CACHE_CONTEXT_CHANGED');
    }
    if (!environment.useEmulators && !environment.disableAppCheck && this.firebaseApp?.options?.apiKey && this.firebaseApp?.options?.appId) {
      try {
        const appCheck = await import('firebase/app-check');
        await appCheck.getToken(initializeConfiguredAppCheck(this.firebaseApp));
      } catch {
        throw new Error('App verification failed. Refresh the page and try again. If the problem persists, contact support.');
      }
    }
    const sdk = await import('firebase/functions');
    if (!this.functions) {
      this.functions = sdk.getFunctions(this.firebaseApp, 'us-central1');
      if (environment.useEmulators) sdk.connectFunctionsEmulator(this.functions, '127.0.0.1', 5001);
    }
    await sdk.httpsCallable<MemberProfileRequest, { saved: true }>(
      this.functions,
      'saveOwnMemberProfile',
    )(input);
    if (this.auth?.currentUser?.uid !== input.expectedUid) {
      throw new Error('CACHE_CONTEXT_CHANGED');
    }
  }

  private optionalString(value: unknown): boolean {
    return value === undefined || typeof value === 'string';
  }

  private assertNoProtectedPublicFields(
    updates: UserProfileUpdates,
  ): void {
    const protectedFields = [
      'uid',
      'email',
      'emailVerified',
      'username',
      'roles',
      'accountStatus',
      'verificationStatus',
      'createdAt',
    ];
    if (protectedFields.some((field) =>
      Object.prototype.hasOwnProperty.call(updates, field),
    )) {
      throw new Error('A protected profile field cannot be updated.');
    }
  }

  private assertNoProtectedPrivateFields(
    updates: UserPrivateProfileUpdates,
  ): void {
    const protectedFields = ['uid', 'email', 'updatedAt'];
    if (protectedFields.some((field) =>
      Object.prototype.hasOwnProperty.call(updates, field),
    )) {
      throw new Error('A protected private profile field cannot be updated.');
    }
  }
}

export function createPrivateProfileData(
  uid: string,
  updatedAt: unknown,
): Record<string, unknown> {
  return {
    uid,
    privatePreferences: {},
    updatedAt,
  };
}

export function validatePrivateProfileData(
  data: Record<string, unknown>,
  documentId: string,
): UserPrivateProfile {
  if (
    typeof data['uid'] !== 'string'
    || data['uid'] !== documentId
    || (data['phoneNumber'] !== undefined && typeof data['phoneNumber'] !== 'string')
    || typeof data['privatePreferences'] !== 'object'
    || data['privatePreferences'] === null
    || Array.isArray(data['privatePreferences'])
    || !(data['updatedAt'] instanceof Timestamp)
  ) {
    throw new Error('The saved private profile is invalid. Please contact support.');
  }

  return data as unknown as UserPrivateProfile;
}

export function normalizeUsername(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(normalized)) {
    throw new Error('USERNAME_INVALID');
  }
  return normalized;
}

export function buildAutomaticUsernameCandidates(
  value: string,
  uid: string,
): string[] {
  const normalizedBase = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 20);
  const uidKey = uid
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 12);
  const candidates: string[] = [];
  if (normalizedBase.length >= 3) candidates.push(normalizedBase.slice(0, 20));

  const fallbackBase = `traveller_${uidKey || 'user'}`.slice(0, 20);
  candidates.push(fallbackBase);
  for (let suffix = 2; suffix <= 10; suffix += 1) {
    const suffixText = `_${suffix}`;
    candidates.push(
      `${fallbackBase.slice(0, 20 - suffixText.length)}${suffixText}`,
    );
  }

  return [...new Set(candidates)].filter((candidate) =>
    /^[a-z0-9_]{3,20}$/.test(candidate),
  );
}

export function selectAvailableUsername(
  candidates: string[],
  reservations: Array<{ exists: boolean; uid?: string }>,
  uid: string,
): string {
  const availableIndex = reservations.findIndex(
    (reservation, index) =>
      index < candidates.length
      && (!reservation.exists || reservation.uid === uid),
  );
  if (availableIndex === -1) throw new Error('USERNAME_TAKEN');
  return candidates[availableIndex];
}

function isFullAccountRestrictionError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const record = error as { code?: unknown; message?: unknown; details?: unknown };
  const code = typeof record.code === 'string' ? record.code : '';
  if (code !== 'functions/failed-precondition' && code !== 'failed-precondition') return false;
  if (typeof record.details === 'object' && record.details !== null
      && (record.details as { reason?: unknown }).reason === 'full-account-restriction') {
    return true;
  }
  return typeof record.message === 'string' && record.message.includes('This account is currently restricted.');
}

function isMissingSavedProfileError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const record = error as { code?: unknown; message?: unknown };
  const code = typeof record.code === 'string' ? record.code : '';
  return (code === 'functions/failed-precondition' || code === 'failed-precondition')
    && typeof record.message === 'string'
    && record.message.includes('The saved profile requires attention.');
}
