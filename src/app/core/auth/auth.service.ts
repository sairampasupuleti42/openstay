import { Injectable, inject } from '@angular/core';
import { FirebaseApp } from '@angular/fire/app';
import {
  Auth,
  GoogleAuthProvider,
  User,
  authState,
  browserLocalPersistence,
  browserSessionPersistence,
  reauthenticateWithPopup,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithCustomToken,
  signInWithPopup,
  signOut,
  setPersistence,
} from '@angular/fire/auth';
import { Observable, from, map, of, shareReplay, switchMap } from 'rxjs';
import { environment } from '../../../environments/environment';
import { RegistrationProfile } from './auth.models';
import { UserProfileService } from '../services/user-profile.service';
import { UserProfile } from '../models/user.model';
import { backendErrorMessage } from '../errors/backend-error-message';
import { BrowserCacheService } from '../cache/browser-cache.service';
import {
  AuthPersistenceMode,
  AuthSessionMetadata,
  authSessionMetadataKey,
  createAuthSessionMetadata,
  parseValidAuthSessionMetadata,
} from './auth-session-policy';

function isTerminalAuthError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false;
  return [
    'auth/user-token-expired',
    'auth/invalid-user-token',
    'auth/id-token-revoked',
    'auth/user-disabled',
    'auth/user-not-found',
  ].includes(String(error.code));
}

interface ServerSessionIssueResult {
  customToken: string;
  sessionId: string;
  mode: AuthPersistenceMode;
  createdAtMs: number;
  expiresAtMs: number;
}

const SESSION_ID_PATTERN = /^[a-f0-9]{64}$/;

function newAttemptId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 14)}-attempt`;
}

function newGoogleBindingSecret(): string {
  if (typeof globalThis.crypto?.getRandomValues !== 'function') {
    throw new Error('Secure browser APIs are required for Google sign-in. Use a secure connection and try again.');
  }
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(value: string): Promise<string> {
  if (typeof globalThis.crypto?.subtle?.digest !== 'function') {
    throw new Error('Secure browser APIs are required for Google sign-in. Use a secure connection and try again.');
  }
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function isRecoverableAuthError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false;
  return [
    'auth/network-request-failed',
    'auth/too-many-requests',
    'auth/timeout',
    'auth/internal-error',
  ].includes(String(error.code));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly app = inject(FirebaseApp, { optional: true });
  private readonly auth = inject(Auth);
  private readonly profiles = inject(UserProfileService);
  private readonly cache = inject(BrowserCacheService);
  private functions?: ReturnType<typeof import('firebase/functions').getFunctions>;
  private lastObservedUid: string | null | undefined;
  private pendingAuthTransition: Promise<void> | null = null;
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  readonly user$: Observable<User | null> = authState(this.auth).pipe(
    switchMap((user) => {
      this.clearCacheOnIdentityChange(user);
      if (!user) return of(null);
      return from(this.isSessionValid(user)).pipe(map((valid) => valid ? user : null));
    }),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  get currentUser(): User | null {
    return this.auth.currentUser;
  }

  async requireCurrentUser(): Promise<User> {
    await this.auth.authStateReady?.();
    const user = this.auth.currentUser;
    if (!user) throw new Error('NO_SIGNED_IN_USER');
    if (!await this.isSessionValid(user)) throw new Error('AUTH_SESSION_EXPIRED');
    try {
      await user.getIdToken();
    } catch (error) {
      if (this.auth.currentUser?.uid === user.uid && isTerminalAuthError(error)) {
        await this.invalidateSession(user);
        throw new Error('AUTH_SESSION_EXPIRED');
      }
      throw error;
    }
    if (this.auth.currentUser?.uid !== user.uid) {
      throw new Error('AUTH_ACCOUNT_CHANGED');
    }
    return user;
  }

  async register(
    email: string,
    password: string,
    profile: RegistrationProfile,
    rememberDevice = false,
  ): Promise<void> {
    const attemptId = newAttemptId();
    const user = await this.startAuthenticatedSession(
      rememberDevice,
      async () => {
        const issued = await this.callSessionFunction<
          { email: string; password: string; rememberDevice: boolean; attemptId: string },
          ServerSessionIssueResult
        >('registerWithPasswordSession', { email, password, rememberDevice, attemptId });
        const credential = await signInWithCustomToken(this.auth, issued.customToken);
        return { user: credential.user, issued };
      },
    );
    await this.profiles.createInitialProfile(user, {
      displayName: profile.displayName,
      username: profile.username,
    });
    await sendEmailVerification(user);
  }

  async signIn(email: string, password: string, rememberDevice = false): Promise<User> {
    const attemptId = newAttemptId();
    const user = await this.startAuthenticatedSession(
      rememberDevice,
      async () => {
        const issued = await this.callSessionFunction<
          { email: string; password: string; rememberDevice: boolean; attemptId: string },
          ServerSessionIssueResult
        >('signInWithPasswordSession', { email, password, rememberDevice, attemptId });
        const credential = await signInWithCustomToken(this.auth, issued.customToken);
        return { user: credential.user, issued };
      },
    );
    await this.ensureAccountAccess(user);
    if (!user.emailVerified) await sendEmailVerification(user);
    return user;
  }

  async signInWithGoogle(rememberDevice = false): Promise<User> {
    const attemptId = newAttemptId();
    const bindingSecret = newGoogleBindingSecret();
    const bindingSecretHash = await sha256Hex(bindingSecret);
    const user = await this.startAuthenticatedSession(
      rememberDevice,
      async () => {
        const { challengeId } = await this.callSessionFunction<
          { rememberDevice: boolean; attemptId: string; bindingSecretHash: string },
          { challengeId: string; expiresAtMs: number }
        >('createAuthChallenge', { rememberDevice, attemptId, bindingSecretHash });
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ nonce: challengeId });
        const result = await signInWithPopup(this.auth, provider);
        const googleCredential = GoogleAuthProvider.credentialFromResult(result);
        if (!googleCredential?.idToken) {
          throw new Error('Google sign-in proof is missing. Please try again.');
        }
        const issued = await this.callSessionFunction<
          { challengeId: string; googleIdToken: string; attemptId: string; bindingSecret: string },
          ServerSessionIssueResult
        >('establishGoogleSession', {
          challengeId,
          googleIdToken: googleCredential.idToken,
          attemptId,
          bindingSecret,
        });
        const credential = await signInWithCustomToken(this.auth, issued.customToken);
        return { user: credential.user, issued };
      },
    );
    await this.ensureAccountAccess(user);
    if (!user.emailVerified) await sendEmailVerification(user);
    return user;
  }

  async sendPasswordReset(email: string): Promise<void> {
    await sendPasswordResetEmail(this.auth, email);
  }

  async resendVerification(): Promise<void> {
    const user = this.currentUser;
    if (!user) throw new Error('NO_SIGNED_IN_USER');
    await sendEmailVerification(user);
  }

  async refreshCurrentUser(): Promise<User | null> {
    const user = this.currentUser;
    if (!user) return null;
    await reload(user);
    if (user.emailVerified) await user.getIdToken(true);
    return user;
  }

  async destinationFor(user: User): Promise<string> {
    const profile = await this.profiles.getProfile(user.uid);
    if (profile && this.isLifecycleRestricted(profile)) {
      return user.emailVerified ? '/account/lifecycle' : '/auth/verify-email';
    }
    if (profile) await this.assertAccountActive(profile);
    if (!user.emailVerified) return '/auth/verify-email';
    return profile?.city?.trim() ? '/dashboard' : '/onboarding';
  }

  async ensureAccountAccess(user: User): Promise<UserProfile> {
    const profile = await this.profiles.ensureProfile(user);
    if (!this.isLifecycleRestricted(profile)) await this.assertAccountActive(profile);
    return profile;
  }

  async getAccountProfile(user: User, forceRefresh = false): Promise<UserProfile | null> {
    const profile = await this.profiles.getProfile(user.uid, forceRefresh);
    if (profile) await this.assertAccountActive(profile);
    return profile;
  }

  private isLifecycleRestricted(profile: UserProfile): boolean {
    return profile.accountStatus === 'deactivated' || profile.accountStatus === 'deletion_pending';
  }

  private clearCacheOnIdentityChange(user: User | null): void {
    const uid = user?.uid ?? null;
    if (this.lastObservedUid !== undefined && uid !== this.lastObservedUid) {
      this.clearExpiryTimer();
      if (this.lastObservedUid) this.clearIdentityData(this.lastObservedUid);
    }
    this.lastObservedUid = uid;
  }

  private async startAuthenticatedSession(
    rememberDevice: boolean,
    authenticate: () => Promise<{ user: User; issued: ServerSessionIssueResult }>,
  ): Promise<User> {
    const mode: AuthPersistenceMode = rememberDevice ? 'remembered' : 'browser-session';
    const authenticatedUser: { user: User | null } = { user: null };
    const operation = (async () => {
      await setPersistence(
        this.auth,
        rememberDevice ? browserLocalPersistence : browserSessionPersistence,
      );
      const { user, issued } = await authenticate();
      authenticatedUser.user = user;
      const now = Date.now();
      const metadata = createAuthSessionMetadata(
        user.uid,
        issued.mode,
        issued.createdAtMs,
        now,
        issued.sessionId,
      );
      if (
        issued.mode !== mode
        || !SESSION_ID_PATTERN.test(issued.sessionId)
        || metadata.expiresAt !== issued.expiresAtMs
        || now >= metadata.expiresAt
      ) {
        throw new Error('AUTH_SESSION_METADATA_INVALID');
      }
      this.clearSessionMetadata(user.uid);
      if (!this.writeSessionMetadata(metadata)) {
        throw new Error('AUTH_SESSION_METADATA_INVALID');
      }
      this.scheduleExpiry(user, metadata.expiresAt);
      return user;
    })();
    const settled = operation.then(() => undefined, () => undefined);
    this.pendingAuthTransition = settled;
    try {
      return await operation;
    } catch (error) {
      if (authenticatedUser.user
          && this.auth.currentUser?.uid === authenticatedUser.user.uid
          && !isRecoverableAuthError(error)) {
        try {
          await signOut(this.auth);
        } finally {
          this.clearIdentityData(authenticatedUser.user.uid);
        }
      }
      throw error;
    } finally {
      if (this.pendingAuthTransition === settled) this.pendingAuthTransition = null;
    }
  }

  private async isSessionValid(user: User): Promise<boolean> {
    let token: Awaited<ReturnType<User['getIdTokenResult']>>;
    try {
      await this.auth.authStateReady?.();
      if (this.pendingAuthTransition) await this.pendingAuthTransition;
      if (this.auth.currentUser?.uid !== user.uid) return false;
      token = await user.getIdTokenResult();
    } catch (error) {
      if (this.auth.currentUser?.uid !== user.uid) return false;
      if (isTerminalAuthError(error)) {
        await this.invalidateSession(user);
        return false;
      }
      const metadata = this.readSessionMetadata(user.uid, null, Date.now(), undefined);
      if (!metadata) {
        const now = Date.now();
        const expiresAt = this.readFixedSessionDeadline(user.uid, now);
        if (expiresAt !== null && now >= expiresAt) await this.invalidateSession(user);
        return false;
      }
      this.scheduleExpiry(user, metadata.expiresAt);
      return true;
    }
    if (this.auth.currentUser?.uid !== user.uid) return false;
    const sid = token.claims?.['sid'];
    if (typeof sid !== 'string' || !SESSION_ID_PATTERN.test(sid)) {
      await this.invalidateSession(user);
      return false;
    }
    const now = Date.now();
    const metadata = this.readSessionMetadata(user.uid, null, now, sid);
    if (!metadata) {
      await this.invalidateSession(user);
      return false;
    }
    const updatedMetadata = { ...metadata, lastCheckedAt: now };
    if (!this.writeSessionMetadata(updatedMetadata)) {
      await this.invalidateSession(user);
      return false;
    }
    this.scheduleExpiry(user, metadata.expiresAt);
    return true;
  }

  private readSessionMetadata(
    uid: string,
    authTime: number | null,
    now: number,
    expectedSessionId?: string,
  ): AuthSessionMetadata | null {
    const candidates: Array<{ mode: AuthPersistenceMode; storage: Storage; raw: string }> = [];
    for (const mode of ['browser-session', 'remembered'] as const) {
      const storage = this.getStorage(mode);
      if (!storage) continue;
      try {
        const raw = storage.getItem(authSessionMetadataKey(uid, mode));
        if (raw !== null) candidates.push({ mode, storage, raw });
      } catch {
        return null;
      }
    }
    if (candidates.length !== 1) return null;
    const candidate = candidates[0];
    let value: unknown;
    try {
      value = JSON.parse(candidate.raw);
    } catch {
      return null;
    }
    if (authTime !== null) {
      return parseValidAuthSessionMetadata(value, uid, candidate.mode, authTime, now, expectedSessionId);
    }
    if (!isRecord(value) || typeof value['issuedAt'] !== 'number') return null;
    return parseValidAuthSessionMetadata(
      value,
      uid,
      candidate.mode,
      value['issuedAt'],
      now,
      expectedSessionId,
    );
  }

  private readFixedSessionDeadline(uid: string, now: number): number | null {
    const candidates: Array<{ mode: AuthPersistenceMode; raw: string }> = [];
    for (const mode of ['browser-session', 'remembered'] as const) {
      const storage = this.getStorage(mode);
      if (!storage) continue;
      try {
        const raw = storage.getItem(authSessionMetadataKey(uid, mode));
        if (raw !== null) candidates.push({ mode, raw });
      } catch {
        return null;
      }
    }
    if (candidates.length !== 1) return null;
    let value: unknown;
    try {
      value = JSON.parse(candidates[0].raw);
    } catch {
      return null;
    }
    if (!isRecord(value)) return null;
    const issuedAt = value['issuedAt'];
    const checkedAt = value['lastCheckedAt'];
    const expiresAt = value['expiresAt'];
    const maxAge = candidates[0].mode === 'remembered'
      ? 30 * 24 * 60 * 60 * 1000
      : 8 * 60 * 60 * 1000;
    if (value['version'] !== 1 || value['uid'] !== uid
        || value['mode'] !== candidates[0].mode
        || !isFiniteTimestamp(issuedAt) || !isFiniteTimestamp(checkedAt)
        || !isFiniteTimestamp(expiresAt) || expiresAt !== issuedAt + maxAge
        || issuedAt > now || checkedAt < issuedAt || checkedAt > now) {
      return null;
    }
    return expiresAt;
  }

  private writeSessionMetadata(metadata: AuthSessionMetadata): boolean {
    const storage = this.getStorage(metadata.mode);
    if (!storage) return false;
    try {
      storage.setItem(
        authSessionMetadataKey(metadata.uid, metadata.mode),
        JSON.stringify(metadata),
      );
      return true;
    } catch {
      return false;
    }
  }

  private getStorage(mode: AuthPersistenceMode): Storage | null {
    if (typeof window === 'undefined') return null;
    try {
      return mode === 'remembered' ? window.localStorage : window.sessionStorage;
    } catch {
      return null;
    }
  }

  private clearSessionMetadata(uid: string): void {
    for (const mode of ['browser-session', 'remembered'] as const) {
      try {
        this.getStorage(mode)?.removeItem(authSessionMetadataKey(uid, mode));
      } catch {
        continue;
      }
    }
  }

  private clearIdentityData(uid: string): void {
    this.cache.clearForIdentity(uid);
    this.clearSessionMetadata(uid);
  }

  private async invalidateSession(user: User): Promise<void> {
    try {
      if (this.auth.currentUser?.uid === user.uid) {
        await this.revokeServerSessionBestEffort();
        await signOut(this.auth);
      }
    } finally {
      this.clearIdentityData(user.uid);
    }
  }

  private scheduleExpiry(user: User, expiresAt: number): void {
    this.clearExpiryTimer();
    if (this.auth.currentUser?.uid !== user.uid) return;
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) {
      this.expiryTimer = setTimeout(() => {
        if (this.auth.currentUser?.uid !== user.uid) return;
        void this.invalidateSession(user).catch(() => this.clearIdentityData(user.uid));
      }, 0);
      return;
    }
    this.expiryTimer = setTimeout(() => {
      if (this.auth.currentUser?.uid !== user.uid) return;
      void this.isSessionValid(user).catch(() => this.clearIdentityData(user.uid));
    }, Math.min(remaining, 60 * 60 * 1000));
  }

  private clearExpiryTimer(): void {
    if (this.expiryTimer !== null) clearTimeout(this.expiryTimer);
    this.expiryTimer = null;
  }

  private async assertAccountActive(profile: UserProfile): Promise<void> {
    if (this.isLifecycleRestricted(profile)) {
      // Stay signed in so the member can reach the account lifecycle page.
      throw new Error('ACCOUNT_LIFECYCLE_RESTRICTED');
    }
    if (profile.accountStatus !== 'active') {
      try {
        await signOut(this.auth);
      } finally {
        this.clearExpiryTimer();
        this.clearIdentityData(this.currentUser?.uid ?? profile.uid);
      }
      throw new Error(
        profile.accountStatus === 'suspended'
          ? 'ACCOUNT_SUSPENDED'
          : 'ACCOUNT_DELETED',
      );
    }
  }

  isAccountUnavailableError(error: unknown): boolean {
    return error instanceof Error &&
      (error.message === 'ACCOUNT_SUSPENDED'
        || error.message === 'ACCOUNT_DELETED'
        || error.message === 'ACCOUNT_LIFECYCLE_RESTRICTED');
  }

  getProfile(uid: string, forceRefresh = false) {
    return this.profiles.getProfile(uid, forceRefresh);
  }

  saveProfile(uid: string, profile: Parameters<UserProfileService['updateProfile']>[1]) {
    return this.profiles.updateProfile(uid, profile);
  }

  get reauthenticationMethod(): 'password' | 'google' {
    return this.currentUser?.providerData.some((provider) => provider.providerId === 'password')
      ? 'password'
      : 'google';
  }

  async reauthenticate(password?: string): Promise<void> {
    const user = this.currentUser;
    if (!user) throw new Error('NO_SIGNED_IN_USER');
    let issued: ServerSessionIssueResult;
    if (this.reauthenticationMethod === 'password') {
      if (!user.email || !password) throw new Error('PASSWORD_REQUIRED');
      issued = await this.callSessionFunction<
        { password: string },
        ServerSessionIssueResult
      >('reauthenticatePasswordSession', { password });
    } else {
      const token = await user.getIdTokenResult();
      const sid = token.claims?.['sid'];
      if (typeof sid !== 'string' || !SESSION_ID_PATTERN.test(sid)) {
        throw new Error('AUTH_SESSION_EXPIRED');
      }
      const attemptId = newAttemptId();
      const bindingSecret = newGoogleBindingSecret();
      const bindingSecretHash = await sha256Hex(bindingSecret);
      const { challengeId } = await this.callSessionFunction<
        { sessionId: string; attemptId: string; bindingSecretHash: string },
        { challengeId: string; expiresAtMs: number }
      >('createAuthChallenge', { sessionId: sid, attemptId, bindingSecretHash });
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ nonce: challengeId });
      const result = await reauthenticateWithPopup(user, provider);
      const googleCredential = GoogleAuthProvider.credentialFromResult(result);
      if (!googleCredential?.idToken) {
        throw new Error('Google sign-in proof is missing. Please try again.');
      }
      issued = await this.callSessionFunction<
        {
          sessionId: string;
          challengeId: string;
          googleIdToken: string;
          attemptId: string;
          bindingSecret: string;
        },
        ServerSessionIssueResult
      >('reauthenticateGoogleSession', {
        sessionId: sid,
        challengeId,
        googleIdToken: googleCredential.idToken,
        attemptId,
        bindingSecret,
      });
    }
    const credential = await signInWithCustomToken(this.auth, issued.customToken);
    const updated = createAuthSessionMetadata(
      credential.user.uid,
      issued.mode,
      issued.createdAtMs,
      Date.now(),
      issued.sessionId,
    );
    this.writeSessionMetadata(updated);
    this.scheduleExpiry(credential.user, updated.expiresAt);
    await credential.user.getIdToken(true);
  }

  async logOut(): Promise<void> {
    const uid = this.currentUser?.uid;
    try {
      await this.revokeServerSessionBestEffort();
      await signOut(this.auth);
    } finally {
      this.clearExpiryTimer();
      if (uid) this.clearIdentityData(uid);
    }
  }

  private async revokeServerSessionBestEffort(): Promise<void> {
    if (!this.app || !this.auth.currentUser) return;
    try {
      await this.callSessionFunction<Record<string, never>, { revoked: true }>(
        'revokeCurrentSession',
        {},
      );
    } catch {
      // Offline or already-expired sign-out still clears local state.
    }
  }

  private async getFunctions() {
    const sdk = await import('firebase/functions');
    if (!this.functions) {
      if (!this.app) throw new Error('AUTH_SESSION_METADATA_INVALID');
      this.functions = sdk.getFunctions(this.app, 'us-central1');
      if (environment.useEmulators) {
        sdk.connectFunctionsEmulator(this.functions, '127.0.0.1', 5001);
      }
    }
    return { sdk, functions: this.functions };
  }

  private async callSessionFunction<TRequest, TResponse>(
    name: string,
    data: TRequest,
  ): Promise<TResponse> {
    const { sdk, functions } = await this.getFunctions();
    return (await sdk.httpsCallable<TRequest, TResponse>(functions, name)(data)).data;
  }

  getErrorMessage(error: unknown): string {
    if (error instanceof Error && [
      'USERNAME_TAKEN',
      'USERNAME_CONFLICT',
      'USERNAME_INVALID',
    ].includes(error.message)) {
      if (error.message === 'USERNAME_INVALID') {
        return 'Use 3–20 lowercase letters, numbers, or underscores.';
      }
      return 'That username is already in use. Choose another username.';
    }
    if (error instanceof Error && error.message === 'ACCOUNT_SUSPENDED') {
      return 'This account has been suspended. Contact support for assistance.';
    }
    if (error instanceof Error && error.message === 'ACCOUNT_DELETED') {
      return 'This account is no longer available. Contact support for assistance.';
    }
    if (error instanceof Error && error.message === 'ACCOUNT_LIFECYCLE_RESTRICTED') {
      return 'This account is deactivated or being deleted. Manage it from your account status page.';
    }
    if (error instanceof Error && error.message === 'PASSWORD_REQUIRED') {
      return 'Enter your password to confirm this action.';
    }
    if (error instanceof Error && error.message === 'NO_SIGNED_IN_USER') {
      return 'Sign in again to request a verification email.';
    }
    if (error instanceof Error && error.message === 'AUTH_ACCOUNT_CHANGED') {
      return 'Your account changed. Please retry the action.';
    }
    if (error instanceof Error && error.message === 'AUTH_SESSION_EXPIRED') {
      return 'Your session has expired. Sign in again and retry.';
    }
    const code = typeof error === 'object' && error !== null && 'code' in error
      ? String(error.code)
      : '';
    switch (code) {
      case 'auth/email-already-in-use':
        return 'An account already exists for this email. Try signing in instead.';
      case 'auth/invalid-credential':
      case 'auth/user-not-found':
      case 'auth/wrong-password':
        return 'The email or password is incorrect.';
      case 'auth/weak-password':
        return 'Choose a stronger password with at least 8 characters.';
      case 'auth/invalid-email':
        return 'Enter a valid email address.';
      case 'USERNAME_TAKEN':
      case 'USERNAME_CONFLICT':
        return 'That username is already in use. Choose another username.';
      case 'USERNAME_INVALID':
        return 'Use 3–20 lowercase letters, numbers, or underscores.';
      case 'auth/popup-closed-by-user':
        return 'Google sign-in was cancelled.';
      case 'auth/popup-blocked':
        return 'Your browser blocked the Google sign-in window. Allow pop-ups and try again.';
      case 'AUTH_SESSION_METADATA_INVALID':
        return 'Your sign-in session could not be verified. Sign in again to continue.';
      default:
        return backendErrorMessage(error);
    }
  }

  isUnknownEmailError(error: unknown): boolean {
    return typeof error === 'object'
      && error !== null
      && 'code' in error
      && error.code === 'auth/user-not-found';
  }
}
