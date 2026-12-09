import { TestBed } from '@angular/core/testing';
import { Auth, User } from '@angular/fire/auth';
import { Subject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';
import { BrowserCacheService } from '../cache/browser-cache.service';
import { UserProfileService } from '../services/user-profile.service';
import { stayRequestCacheKey, userProfileCacheKey } from '../cache/browser-cache-logic';
import {
  authSessionMetadataKey,
  createAuthSessionMetadata,
} from './auth-session-policy';
import { environment } from '../../../environments/environment';

const TEST_SESSION_ID = 'a'.repeat(64);

const authMocks = vi.hoisted(() => ({
  authState: vi.fn(),
  setPersistence: vi.fn(),
  signInWithCustomToken: vi.fn(),
  signInWithPopup: vi.fn(),
  reauthenticateWithPopup: vi.fn(),
  googleCredentialFromResult: vi.fn(),
  googleProviderSetCustomParameters: vi.fn(),
  signOut: vi.fn(),
  httpsCallable: vi.fn(),
  getFunctions: vi.fn(),
  connectFunctionsEmulator: vi.fn(),
  initializeAppCheck: vi.fn(),
  getAppCheckToken: vi.fn(),
  sendEmailVerification: vi.fn(),
}));

vi.mock('@angular/fire/app', async () => {
  const { InjectionToken } = await import('@angular/core');
  return {
    FirebaseApp: new InjectionToken('FirebaseApp'),
  };
});

vi.mock('firebase/functions', () => ({
  getFunctions: authMocks.getFunctions,
  connectFunctionsEmulator: authMocks.connectFunctionsEmulator,
  httpsCallable: authMocks.httpsCallable,
}));

vi.mock('firebase/app-check', () => ({
  initializeAppCheck: authMocks.initializeAppCheck,
  getToken: authMocks.getAppCheckToken,
  ReCaptchaEnterpriseProvider: class {},
}));

vi.mock('@angular/fire/auth', async () => {
  const { InjectionToken } = await import('@angular/core');
  return {
    Auth: new InjectionToken('Auth'),
    browserLocalPersistence: { kind: 'local' },
    browserSessionPersistence: { kind: 'session' },
    EmailAuthProvider: { credential: vi.fn() },
    GoogleAuthProvider: class {
      static credentialFromResult = authMocks.googleCredentialFromResult;
      setCustomParameters = authMocks.googleProviderSetCustomParameters;
    },
    authState: authMocks.authState,
    reauthenticateWithCredential: vi.fn(),
    reauthenticateWithPopup: authMocks.reauthenticateWithPopup,
    reload: vi.fn(),
    sendEmailVerification: authMocks.sendEmailVerification,
    sendPasswordResetEmail: vi.fn(),
    setPersistence: authMocks.setPersistence,
    signInWithCustomToken: authMocks.signInWithCustomToken,
    signInWithPopup: authMocks.signInWithPopup,
    signOut: authMocks.signOut,
  };
});

describe('AuthService', () => {
  let signOutSpy: ReturnType<typeof vi.fn>;
  let activeAuth: { currentUser: User | null } | null;

  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    environment.useEmulators = false;
    environment.disableAppCheck = false;
    authMocks.signInWithCustomToken.mockReset();
    authMocks.signInWithPopup.mockReset();
    authMocks.reauthenticateWithPopup.mockReset();
    authMocks.googleCredentialFromResult.mockReset();
    authMocks.googleProviderSetCustomParameters.mockReset();
    authMocks.setPersistence.mockReset();
    authMocks.signOut.mockReset();
    authMocks.httpsCallable.mockReset();
    authMocks.getFunctions.mockReset();
    authMocks.connectFunctionsEmulator.mockReset();
    authMocks.initializeAppCheck.mockReset().mockReturnValue({});
    authMocks.getAppCheckToken.mockReset().mockResolvedValue({ token: 'app-check-token' });
    authMocks.sendEmailVerification.mockReset().mockResolvedValue(undefined);
    authMocks.getFunctions.mockReturnValue({});
    authMocks.httpsCallable.mockImplementation((_fns: unknown, name: string) => {
      if (name === 'revokeCurrentSession') {
        return vi.fn().mockResolvedValue({ data: { revoked: true } });
      }
      if (name === 'createAuthChallenge') {
        return vi.fn().mockResolvedValue({ data: { challengeId: 'b'.repeat(64), expiresAtMs: Date.now() + 60_000 } });
      }
      return vi.fn().mockResolvedValue({ data: {} });
    });
    activeAuth = null;
    signOutSpy = vi.fn().mockImplementation(async () => {
      if (activeAuth) activeAuth.currentUser = null;
    });
    authMocks.signOut.mockImplementation((auth: { signOut: () => Promise<void> }) => auth.signOut());
    authMocks.setPersistence.mockResolvedValue(undefined);
    authMocks.googleCredentialFromResult.mockReturnValue({ idToken: 'verified-google-proof' });
    authMocks.authState.mockReturnValue(new Subject<User | null>());
  });

  it('clears browser cache on logOut', async () => {
    TestBed.configureTestingModule({
      providers: [
        AuthService,
        BrowserCacheService,
        {
          provide: Auth,
          useValue: {
            currentUser: { uid: 'user-1' },
            signOut: signOutSpy,
            onAuthStateChanged: vi.fn(() => () => {}),
          },
        },
        { provide: UserProfileService, useValue: {} },
      ],
    });
    activeAuth = {
      currentUser: { uid: 'user-1' } as User,
    };

    const cache = TestBed.inject(BrowserCacheService);
    cache.set(userProfileCacheKey('user-1'), { uid: 'user-1' });
    cache.set(userProfileCacheKey('user-2'), { uid: 'user-2' });
    cache.set(stayRequestCacheKey('req-1', 'user-1'), { requestId: 'req-1' });

    const service = TestBed.inject(AuthService);
    await service.logOut();

    expect(signOutSpy).toHaveBeenCalledOnce();
    expect(cache.get(userProfileCacheKey('user-1'))).toBeNull();
    expect(cache.get(stayRequestCacheKey('req-1', 'user-1'))).toBeNull();
    expect(cache.get(userProfileCacheKey('user-2'))).toEqual({ uid: 'user-2' });
  });

  it('clears browser cache even if Firebase signOut fails', async () => {
    signOutSpy.mockRejectedValue(new Error('Network offline'));

    TestBed.configureTestingModule({
      providers: [
        AuthService,
        BrowserCacheService,
        {
          provide: Auth,
          useValue: {
            currentUser: { uid: 'user-1' },
            signOut: signOutSpy,
            onAuthStateChanged: vi.fn(() => () => {}),
          },
        },
        { provide: UserProfileService, useValue: {} },
      ],
    });

    const cache = TestBed.inject(BrowserCacheService);
    cache.set(userProfileCacheKey('user-1'), { uid: 'user-1' });

    const service = TestBed.inject(AuthService);
    await expect(service.logOut()).rejects.toThrow('Network offline');
    expect(cache.get(userProfileCacheKey('user-1'))).toBeNull();
  });

  it('clears cached member data when auth changes between accounts or becomes signed out', () => {
    const userState = new Subject<User | null>();
    authMocks.authState.mockReturnValueOnce(userState);
    const auth: { currentUser: User | null; signOut: typeof signOutSpy; onAuthStateChanged: ReturnType<typeof vi.fn> } = {
      currentUser: null,
      signOut: signOutSpy,
      onAuthStateChanged: vi.fn(() => () => {}),
    };
    activeAuth = auth;
    TestBed.configureTestingModule({
      providers: [
        AuthService,
        BrowserCacheService,
        { provide: Auth, useValue: auth },
        { provide: UserProfileService, useValue: {} },
      ],
    });

    const cache = TestBed.inject(BrowserCacheService);
    const service = TestBed.inject(AuthService);
    const subscription = service.user$.subscribe();
    const authTime = Date.now() - 1000;
    const firstUser = sessionUser('user-1', authTime);
    saveSession(firstUser.uid, authTime);
    auth.currentUser = firstUser;
    userState.next(firstUser);

    cache.set(userProfileCacheKey('user-1'), { uid: 'user-1' });
    const secondUser = sessionUser('user-2', authTime);
    saveSession(secondUser.uid, authTime);
    auth.currentUser = secondUser;
    userState.next(secondUser);
    expect(cache.get(userProfileCacheKey('user-1'))).toBeNull();

    cache.set(userProfileCacheKey('user-2'), { uid: 'user-2' });
    auth.currentUser = null;
    userState.next(null);
    expect(cache.get(userProfileCacheKey('user-2'))).toBeNull();
    subscription.unsubscribe();
  });

  it('uses browser-session persistence by default and local persistence only after explicit opt-in', async () => {
    const auth: {
      currentUser: User | null;
      signOut: typeof signOutSpy;
      onAuthStateChanged: ReturnType<typeof vi.fn>;
    } = {
      currentUser: null,
      signOut: signOutSpy,
      onAuthStateChanged: vi.fn(() => () => {}),
    };
    activeAuth = auth;
    let nextUser = sessionUser('member-session', Date.now() - 1000);
    let currentMode: 'browser-session' | 'remembered' = 'browser-session';
    authMocks.httpsCallable.mockImplementation((_fns: unknown, name: string) => {
      if (name === 'signInWithPasswordSession') {
        return vi.fn().mockImplementation(async (payload: { rememberDevice: boolean }) => {
          const createdAtMs = Date.now() - 1000;
          currentMode = payload.rememberDevice ? 'remembered' : 'browser-session';
          return {
            data: {
              customToken: `custom-${currentMode}`,
              sessionId: TEST_SESSION_ID,
              mode: currentMode,
              createdAtMs,
              expiresAtMs: createdAtMs + (currentMode === 'remembered' ? 30 * 24 * 60 * 60 * 1000 : 8 * 60 * 60 * 1000),
            },
          };
        });
      }
      return vi.fn().mockResolvedValue({ data: { revoked: true } });
    });
    authMocks.signInWithCustomToken.mockImplementation(async () => {
      auth.currentUser = nextUser;
      return { user: nextUser };
    });
    const profile = { uid: nextUser.uid, accountStatus: 'active' };
    const { FirebaseApp } = await import('@angular/fire/app');
    TestBed.configureTestingModule({
      providers: [
        AuthService,
        BrowserCacheService,
        { provide: FirebaseApp, useValue: {} },
        { provide: Auth, useValue: auth },
        { provide: UserProfileService, useValue: { ensureProfile: vi.fn().mockResolvedValue(profile) } },
      ],
    });

    const service = TestBed.inject(AuthService);
    await service.signIn('member@example.com', 'password');
    expect(authMocks.setPersistence).toHaveBeenLastCalledWith(auth, { kind: 'session' });
    expect(window.sessionStorage.getItem(
      authSessionMetadataKey(nextUser.uid, 'browser-session'),
    )).not.toBeNull();
    await service.logOut();

    const rememberedUser = sessionUser('member-remembered', Date.now() - 1000);
    nextUser = rememberedUser;
    auth.currentUser = null;
    await service.signIn('member@example.com', 'password', true);
    expect(authMocks.setPersistence).toHaveBeenLastCalledWith(auth, { kind: 'local' });
    expect(window.localStorage.getItem(
      authSessionMetadataKey(rememberedUser.uid, 'remembered'),
    )).not.toBeNull();
    await service.logOut();
  });

  it('sends the selected Google mode at challenge creation and exchanges the nonce-bound provider token', async () => {
    const user = sessionUser('google-session-user', Date.now() - 1000);
    const auth: {
      currentUser: User | null;
      signOut: typeof signOutSpy;
      onAuthStateChanged: ReturnType<typeof vi.fn>;
    } = {
      currentUser: null,
      signOut: signOutSpy,
      onAuthStateChanged: vi.fn(() => () => {}),
    };
    activeAuth = auth;
    authMocks.signInWithPopup.mockImplementation(async () => {
      auth.currentUser = user;
      return { user };
    });
    authMocks.signInWithCustomToken.mockImplementation(async () => {
      auth.currentUser = user;
      return { user };
    });
    const challenge = 'c'.repeat(64);
    const callPayloads: Array<{ name: string; payload: Record<string, unknown> }> = [];
    authMocks.httpsCallable.mockImplementation((_functions: unknown, name: string) =>
      vi.fn(async (payload: Record<string, unknown>) => {
        callPayloads.push({ name, payload });
        if (name === 'createAuthChallenge') {
          return { data: { challengeId: challenge, expiresAtMs: Date.now() + 60_000 } };
        }
        if (name === 'establishGoogleSession') {
          const createdAtMs = Date.now() - 1000;
          return {
            data: {
              customToken: 'google-session-custom-token',
              sessionId: TEST_SESSION_ID,
              mode: 'remembered',
              createdAtMs,
              expiresAtMs: createdAtMs + 30 * 24 * 60 * 60 * 1000,
            },
          };
        }
        return { data: {} };
      }),
    );

    const { FirebaseApp } = await import('@angular/fire/app');
    TestBed.configureTestingModule({
      providers: [
        AuthService,
        BrowserCacheService,
        { provide: FirebaseApp, useValue: {} },
        { provide: Auth, useValue: auth },
        {
          provide: UserProfileService,
          useValue: { ensureProfile: vi.fn().mockResolvedValue({ uid: user.uid, accountStatus: 'active' }) },
        },
      ],
    });

    await TestBed.inject(AuthService).signInWithGoogle(true);

    expect(authMocks.setPersistence).toHaveBeenLastCalledWith(auth, { kind: 'local' });
    expect(authMocks.googleProviderSetCustomParameters).toHaveBeenCalledWith({ nonce: challenge });
    expect(callPayloads[0].name).toBe('createAuthChallenge');
    expect(callPayloads[0].payload).toMatchObject({
      rememberDevice: true,
    });
    expect(callPayloads[0].payload['attemptId']).toEqual(expect.any(String));
    expect(callPayloads[0].payload['bindingSecretHash']).toMatch(/^[a-f0-9]{64}$/);
    expect(callPayloads[0].payload).not.toHaveProperty('bindingSecret');
    expect(callPayloads[1].name).toBe('establishGoogleSession');
    expect(callPayloads[1].payload).toMatchObject({
      challengeId: challenge,
      googleIdToken: 'verified-google-proof',
      attemptId: callPayloads[0].payload['attemptId'],
    });
    expect(callPayloads[1].payload['bindingSecret']).toMatch(/^[a-f0-9]{64}$/);
    const bindingDigest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(String(callPayloads[1].payload['bindingSecret'])),
    );
    expect(Array.from(new Uint8Array(bindingDigest), (byte) => byte.toString(16).padStart(2, '0')).join(''))
      .toBe(callPayloads[0].payload['bindingSecretHash']);
    expect(callPayloads[1].payload).not.toHaveProperty('rememberDevice');
  });

  it('uses a session-bound nonce and attempt proof for Google reauthentication', async () => {
    const user = Object.assign(sessionUser('google-reauth-user', Date.now() - 1000), {
      providerData: [{ providerId: 'google.com' }],
    }) as User;
    const auth: {
      currentUser: User | null;
      signOut: typeof signOutSpy;
      onAuthStateChanged: ReturnType<typeof vi.fn>;
    } = {
      currentUser: user,
      signOut: signOutSpy,
      onAuthStateChanged: vi.fn(() => () => {}),
    };
    activeAuth = auth;
    const challenge = 'd'.repeat(64);
    const callPayloads: Array<{ name: string; payload: Record<string, unknown> }> = [];
    authMocks.reauthenticateWithPopup.mockResolvedValue({ user });
    authMocks.signInWithCustomToken.mockResolvedValue({ user });
    authMocks.httpsCallable.mockImplementation((_functions: unknown, name: string) =>
      vi.fn(async (payload: Record<string, unknown>) => {
        callPayloads.push({ name, payload });
        if (name === 'createAuthChallenge') {
          return { data: { challengeId: challenge, expiresAtMs: Date.now() + 60_000 } };
        }
        if (name === 'reauthenticateGoogleSession') {
          const createdAtMs = Date.now() - 1000;
          return {
            data: {
              customToken: 'google-reauth-custom-token',
              sessionId: TEST_SESSION_ID,
              mode: 'browser-session',
              createdAtMs,
              expiresAtMs: createdAtMs + 8 * 60 * 60 * 1000,
            },
          };
        }
        return { data: {} };
      }),
    );

    const { FirebaseApp } = await import('@angular/fire/app');
    TestBed.configureTestingModule({
      providers: [
        AuthService,
        BrowserCacheService,
        { provide: FirebaseApp, useValue: {} },
        { provide: Auth, useValue: auth },
        { provide: UserProfileService, useValue: {} },
      ],
    });

    await TestBed.inject(AuthService).reauthenticate();

    expect(callPayloads[0].name).toBe('createAuthChallenge');
    expect(callPayloads[0].payload['sessionId']).toBe(TEST_SESSION_ID);
    expect(callPayloads[0].payload['bindingSecretHash']).toMatch(/^[a-f0-9]{64}$/);
    expect(authMocks.googleProviderSetCustomParameters).toHaveBeenCalledWith({ nonce: challenge });
    expect(callPayloads[1].name).toBe('reauthenticateGoogleSession');
    expect(callPayloads[1].payload).toMatchObject({
      sessionId: TEST_SESSION_ID,
      challengeId: challenge,
      googleIdToken: 'verified-google-proof',
      attemptId: callPayloads[0].payload['attemptId'],
    });
    expect(callPayloads[1].payload['bindingSecret']).toMatch(/^[a-f0-9]{64}$/);
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(String(callPayloads[1].payload['bindingSecret'])),
    );
    expect(Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(''))
      .toBe(callPayloads[0].payload['bindingSecretHash']);
  });

  it('signs out an expired or untracked session and clears only that identity cache', async () => {
    const state = new Subject<User | null>();
    authMocks.authState.mockReturnValueOnce(state);
    const auth: {
      currentUser: User | null;
      signOut: typeof signOutSpy;
      onAuthStateChanged: ReturnType<typeof vi.fn>;
    } = {
      currentUser: null,
      signOut: signOutSpy,
      onAuthStateChanged: vi.fn(() => () => {}),
    };
    TestBed.configureTestingModule({
      providers: [
        AuthService,
        BrowserCacheService,
        { provide: Auth, useValue: auth },
        { provide: UserProfileService, useValue: {} },
      ],
    });
    activeAuth = auth;
    const cache = TestBed.inject(BrowserCacheService);
    cache.set(userProfileCacheKey('expired-member'), { uid: 'expired-member' });
    cache.set(userProfileCacheKey('other-member'), { uid: 'other-member' });
    const received: Array<User | null> = [];
    const subscription = TestBed.inject(AuthService).user$.subscribe((user) => received.push(user));
    const authTime = Date.now() - 9 * 60 * 60 * 1000;
    const user = sessionUser('expired-member', authTime);
    saveSession(user.uid, authTime, 'browser-session');
    auth.currentUser = user;

    state.next(user);
    await vi.waitFor(() => expect(signOutSpy).toHaveBeenCalled());

    expect(received).not.toContain(user);
    expect(cache.get(userProfileCacheKey('expired-member'))).toBeNull();
    expect(cache.get(userProfileCacheKey('other-member'))).toEqual({ uid: 'other-member' });
    subscription.unsubscribe();
  });

  it('keeps an active session during a recoverable token-refresh failure', async () => {
    const state = new Subject<User | null>();
    authMocks.authState.mockReturnValueOnce(state);
    const auth = {
      currentUser: null as User | null,
      signOut: signOutSpy,
      onAuthStateChanged: vi.fn(() => () => {}),
      authStateReady: vi.fn().mockResolvedValue(undefined),
    };
    activeAuth = auth;
    TestBed.configureTestingModule({
      providers: [
        AuthService,
        BrowserCacheService,
        { provide: Auth, useValue: auth },
        { provide: UserProfileService, useValue: {} },
      ],
    });
    const authTime = Date.now() - 1000;
    const user = sessionUser('refreshing-member', authTime);
    vi.mocked(user.getIdTokenResult).mockRejectedValueOnce({
      code: 'auth/network-request-failed',
    });
    saveSession(user.uid, authTime);
    auth.currentUser = user;
    const received: Array<User | null> = [];
    const subscription = TestBed.inject(AuthService).user$.subscribe((value) => received.push(value));

    state.next(user);
    await vi.waitFor(() => expect(received).toContain(user));

    expect(signOutSpy).not.toHaveBeenCalled();
    subscription.unsubscribe();
  });

  it('signs out when Firebase confirms that the refresh token is expired', async () => {
    const state = new Subject<User | null>();
    authMocks.authState.mockReturnValueOnce(state);
    const auth = {
      currentUser: null as User | null,
      signOut: signOutSpy,
      onAuthStateChanged: vi.fn(() => () => {}),
      authStateReady: vi.fn().mockResolvedValue(undefined),
    };
    activeAuth = auth;
    TestBed.configureTestingModule({
      providers: [
        AuthService,
        BrowserCacheService,
        { provide: Auth, useValue: auth },
        { provide: UserProfileService, useValue: {} },
      ],
    });
    const authTime = Date.now() - 1000;
    const user = sessionUser('revoked-member', authTime);
    vi.mocked(user.getIdTokenResult).mockRejectedValueOnce({
      code: 'auth/user-token-expired',
    });
    saveSession(user.uid, authTime);
    auth.currentUser = user;
    const subscription = TestBed.inject(AuthService).user$.subscribe();

    state.next(user);
    await vi.waitFor(() => expect(signOutSpy).toHaveBeenCalledOnce());
    subscription.unsubscribe();
  });

  it('waits for Firebase initialization and obtains the current token before a request', async () => {
    const user = sessionUser('ready-member', Date.now() - 1000);
    saveSession(user.uid, Date.parse((await user.getIdTokenResult()).authTime));
    let markReady!: () => void;
    const ready = new Promise<void>((resolve) => { markReady = resolve; });
    const auth = {
      currentUser: null as User | null,
      authStateReady: vi.fn(() => ready),
      signOut: signOutSpy,
      onAuthStateChanged: vi.fn(() => () => {}),
    };
    TestBed.configureTestingModule({
      providers: [
        AuthService,
        BrowserCacheService,
        { provide: Auth, useValue: auth },
        { provide: UserProfileService, useValue: {} },
      ],
    });
    const service = TestBed.inject(AuthService);
    const pending = service.requireCurrentUser();
    expect(auth.authStateReady).toHaveBeenCalledOnce();
    const getIdToken = vi.fn().mockResolvedValue('fresh-id-token');
    const readyUser = Object.assign(user, { getIdToken });
    auth.currentUser = readyUser;
    markReady();

    await expect(pending).resolves.toBe(readyUser);
    expect(getIdToken).toHaveBeenCalledOnce();
  });

  it.each([
    ['shared-device', 'browser-session', 8 * 60 * 60 * 1000],
    ['remembered-device', 'remembered', 30 * 24 * 60 * 60 * 1000],
  ] as const)('rejects database actions after the fixed %s deadline', async (_label, mode, maxAge) => {
    const authTime = Date.now() - maxAge - 1000;
    const user = sessionUser(`expired-${mode}`, authTime);
    const auth = {
      currentUser: user,
      authStateReady: vi.fn().mockResolvedValue(undefined),
      signOut: signOutSpy,
      onAuthStateChanged: vi.fn(() => () => {}),
    };
    activeAuth = auth;
    saveSession(user.uid, authTime, mode);
    TestBed.configureTestingModule({
      providers: [
        AuthService,
        BrowserCacheService,
        { provide: Auth, useValue: auth },
        { provide: UserProfileService, useValue: {} },
      ],
    });

    await expect(TestBed.inject(AuthService).requireCurrentUser())
      .rejects.toThrow('AUTH_SESSION_EXPIRED');
    expect(user.getIdToken).not.toHaveBeenCalled();
    expect(signOutSpy).toHaveBeenCalledOnce();
  });

  it('uses a refreshed token without signing out after a transient token-result failure', async () => {
    const authTime = Date.now() - 1000;
    const user = sessionUser('refreshable-member', authTime);
    vi.mocked(user.getIdTokenResult).mockRejectedValueOnce({ code: 'auth/network-request-failed' });
    const auth = {
      currentUser: user,
      authStateReady: vi.fn().mockResolvedValue(undefined),
      signOut: signOutSpy,
      onAuthStateChanged: vi.fn(() => () => {}),
    };
    activeAuth = auth;
    saveSession(user.uid, authTime);
    TestBed.configureTestingModule({
      providers: [
        AuthService,
        BrowserCacheService,
        { provide: Auth, useValue: auth },
        { provide: UserProfileService, useValue: {} },
      ],
    });

    await expect(TestBed.inject(AuthService).requireCurrentUser()).resolves.toBe(user);
    expect(user.getIdToken).toHaveBeenCalledOnce();
    expect(signOutSpy).not.toHaveBeenCalled();
  });

  it('lets Firebase refresh an expired ID token before database access', async () => {
    const authTime = Date.now() - 1000;
    const user = sessionUser('expired-id-token-member', authTime);
    const currentResult = await user.getIdTokenResult();
    vi.mocked(user.getIdTokenResult).mockResolvedValue({
      ...currentResult,
      expirationTime: new Date(0).toISOString(),
    });
    vi.mocked(user.getIdToken).mockResolvedValue('refreshed-id-token');
    const auth = {
      currentUser: user,
      authStateReady: vi.fn().mockResolvedValue(undefined),
      signOut: signOutSpy,
      onAuthStateChanged: vi.fn(() => () => {}),
    };
    activeAuth = auth;
    saveSession(user.uid, authTime);
    TestBed.configureTestingModule({
      providers: [
        AuthService,
        BrowserCacheService,
        { provide: Auth, useValue: auth },
        { provide: UserProfileService, useValue: {} },
      ],
    });

    await expect(TestBed.inject(AuthService).requireCurrentUser()).resolves.toBe(user);
    expect(user.getIdToken).toHaveBeenCalledOnce();
    expect(user.getIdToken).toHaveBeenCalledWith();
    expect(signOutSpy).not.toHaveBeenCalled();
  });

  it('does not continue a database action if the Firebase account switches during token refresh', async () => {
    const authTime = Date.now() - 1000;
    const user = sessionUser('first-member', authTime);
    const otherUser = sessionUser('second-member', authTime);
    const auth = {
      currentUser: user as User | null,
      authStateReady: vi.fn().mockResolvedValue(undefined),
      signOut: signOutSpy,
      onAuthStateChanged: vi.fn(() => () => {}),
    };
    activeAuth = auth;
    saveSession(user.uid, authTime);
    vi.mocked(user.getIdToken).mockImplementation(async () => {
      auth.currentUser = otherUser;
      return 'token-for-first-member';
    });
    TestBed.configureTestingModule({
      providers: [
        AuthService,
        BrowserCacheService,
        { provide: Auth, useValue: auth },
        { provide: UserProfileService, useValue: {} },
      ],
    });

    await expect(TestBed.inject(AuthService).requireCurrentUser())
      .rejects.toThrow('AUTH_ACCOUNT_CHANGED');
  });

  it('rejects a database action and signs out when Firebase confirms token revocation', async () => {
    const authTime = Date.now() - 1000;
    const user = sessionUser('revoked-action-member', authTime);
    vi.mocked(user.getIdTokenResult).mockRejectedValueOnce({ code: 'auth/invalid-user-token' });
    const auth = {
      currentUser: user,
      authStateReady: vi.fn().mockResolvedValue(undefined),
      signOut: signOutSpy,
      onAuthStateChanged: vi.fn(() => () => {}),
    };
    activeAuth = auth;
    saveSession(user.uid, authTime);
    TestBed.configureTestingModule({
      providers: [
        AuthService,
        BrowserCacheService,
        { provide: Auth, useValue: auth },
        { provide: UserProfileService, useValue: {} },
      ],
    });

    await expect(TestBed.inject(AuthService).requireCurrentUser())
      .rejects.toThrow('AUTH_SESSION_EXPIRED');
    expect(user.getIdToken).not.toHaveBeenCalled();
    expect(signOutSpy).toHaveBeenCalledOnce();
  });

  it('signs out if Firebase rejects the current token as expired', async () => {
    const authTime = Date.now() - 1000;
    const user = sessionUser('expired-current-token-member', authTime);
    vi.mocked(user.getIdToken).mockRejectedValueOnce({ code: 'auth/user-token-expired' });
    const auth = {
      currentUser: user,
      authStateReady: vi.fn().mockResolvedValue(undefined),
      signOut: signOutSpy,
      onAuthStateChanged: vi.fn(() => () => {}),
    };
    activeAuth = auth;
    saveSession(user.uid, authTime);
    TestBed.configureTestingModule({
      providers: [
        AuthService,
        BrowserCacheService,
        { provide: Auth, useValue: auth },
        { provide: UserProfileService, useValue: {} },
      ],
    });

    await expect(TestBed.inject(AuthService).requireCurrentUser())
      .rejects.toThrow('AUTH_SESSION_EXPIRED');
    expect(signOutSpy).toHaveBeenCalledOnce();
  });

  it('rejects a legacy native token without a server session sid claim and signs out', async () => {
    const authTime = Date.now() - 1000;
    const legacyUser = {
      uid: 'legacy-member',
      emailVerified: true,
      getIdTokenResult: vi.fn().mockResolvedValue({ authTime: new Date(authTime).toISOString(), claims: {} }),
      getIdToken: vi.fn().mockResolvedValue('legacy-id-token'),
    } as unknown as User;
    const auth: { currentUser: User | null; signOut: typeof signOutSpy } = {
      currentUser: legacyUser,
      signOut: signOutSpy,
    };
    activeAuth = auth;
    saveSession(legacyUser.uid, authTime);
    TestBed.configureTestingModule({
      providers: [
        AuthService,
        BrowserCacheService,
        { provide: Auth, useValue: auth },
        { provide: UserProfileService, useValue: {} },
      ],
    });

    await expect(TestBed.inject(AuthService).requireCurrentUser())
      .rejects.toThrow('AUTH_SESSION_EXPIRED');
    expect(signOutSpy).toHaveBeenCalledOnce();
  });

  describe('password sign-in session establishment', () => {
    const DAY = 24 * 60 * 60 * 1000;

    function validResponse(mode: 'browser-session' | 'remembered', overrides: Record<string, unknown> = {}) {
      const createdAtMs = Date.now() - 1000;
      return {
        customToken: 'custom-token',
        sessionId: TEST_SESSION_ID,
        mode,
        createdAtMs,
        expiresAtMs: createdAtMs + (mode === 'remembered' ? 30 * DAY : 8 * 60 * 60 * 1000),
        ...overrides,
      };
    }

    async function setup(options: {
      response?: (rememberDevice: boolean) => unknown;
      provideApp?: boolean;
      claimsSid?: string;
    } = {}) {
      const revoke = vi.fn().mockResolvedValue({ data: { revoked: true } });
      const auth: {
        currentUser: User | null;
        signOut: typeof signOutSpy;
        onAuthStateChanged: ReturnType<typeof vi.fn>;
      } = { currentUser: null, signOut: signOutSpy, onAuthStateChanged: vi.fn(() => () => {}) };
      activeAuth = auth;
      const user = sessionUser('member-1', Date.now() - 1000, options.claimsSid ?? TEST_SESSION_ID);
      authMocks.httpsCallable.mockImplementation((_fns: unknown, name: string) => {
        if (name === 'signInWithPasswordSession') {
          return vi.fn().mockImplementation(async (payload: { rememberDevice: boolean }) => ({
            data: (options.response ?? ((remember: boolean) =>
              validResponse(remember ? 'remembered' : 'browser-session')))(payload.rememberDevice),
          }));
        }
        return revoke;
      });
      authMocks.signInWithCustomToken.mockImplementation(async () => {
        auth.currentUser = user;
        return { user };
      });
      const { FirebaseApp } = await import('@angular/fire/app');
      TestBed.configureTestingModule({
        providers: [
          AuthService,
          BrowserCacheService,
          ...(options.provideApp === false ? [] : [{ provide: FirebaseApp, useValue: {} }]),
          { provide: Auth, useValue: auth },
          {
            provide: UserProfileService,
            useValue: { ensureProfile: vi.fn().mockResolvedValue({ uid: user.uid, accountStatus: 'active' }) },
          },
        ],
      });
      return { service: TestBed.inject(AuthService), auth, user, revoke };
    }

    function expectNoStoredMetadata(): void {
      expect(window.sessionStorage.length).toBe(0);
      expect(window.localStorage.length).toBe(0);
    }

    it('waits for App Check before calling password sign-in', async () => {
      const { service } = await setup();
      let releaseToken: (value: { token: string }) => void = () => {};
      authMocks.getAppCheckToken.mockReturnValue(new Promise((resolve) => { releaseToken = resolve; }));
      const signIn = service.signIn('member@example.com', 'password');
      await vi.waitFor(() => expect(authMocks.getAppCheckToken).toHaveBeenCalledOnce());
      expect(authMocks.httpsCallable).not.toHaveBeenCalled();
      releaseToken({ token: 'app-check-token' });
      await signIn;
      expect(authMocks.httpsCallable).toHaveBeenCalled();
    });

    it('reports App Check token failures without sending credentials to the callable or logging them', async () => {
      const { service, auth } = await setup();
      authMocks.getAppCheckToken.mockRejectedValue({
        code: 'appCheck/fetch-status-error',
        message: 'member@example.com password secret-token',
        customData: { httpStatus: 403, unrelated: 'secret-token' },
      });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const failure = await service.signIn('member@example.com', 'password').catch((error) => error);
        expect(failure).toMatchObject({ code: 'AUTH_APP_CHECK_UNAVAILABLE', reason: 'app-check-token-unavailable' });
        expect(service.getErrorMessage(failure)).toContain('App verification failed');
        expect(authMocks.httpsCallable).not.toHaveBeenCalled();
        expect(auth.currentUser).toBeNull();
        expect(warn).toHaveBeenCalledWith('[auth] app verification failed', {
          operation: 'signInWithPasswordSession',
          code: 'appCheck/fetch-status-error',
          httpStatus: 403,
          correlationId: expect.stringMatching(/^[a-f0-9]{16}$/),
        });
        const logged = JSON.stringify(warn.mock.calls);
        for (const secret of ['member@example.com', 'password', 'secret-token']) {
          expect(logged).not.toContain(secret);
        }
      } finally {
        warn.mockRestore();
      }
    });

    it('does not describe an unauthenticated password callable response as an expired session', async () => {
      const { service, auth } = await setup();
      authMocks.httpsCallable.mockReturnValue(vi.fn().mockRejectedValue({
        code: 'functions/unauthenticated',
        message: 'UNAUTHENTICATED',
      }));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const failure = await service.signIn('member@example.com', 'password').catch((error) => error);
        expect(service.getErrorMessage(failure)).toBe(
          'Sign-in could not be verified. Check your email and password and try again. If the problem persists, contact support.',
        );
        expect(authMocks.signInWithCustomToken).not.toHaveBeenCalled();
        expect(auth.currentUser).toBeNull();
        expectNoStoredMetadata();
        expect(service.getErrorMessage(new Error('AUTH_SESSION_EXPIRED')))
          .toBe('Your session has expired. Sign in again and retry.');
      } finally {
        warn.mockRestore();
      }
    });

    it('requires App Check for registration and does not call the callable or report an expired session', async () => {
      const { service, auth } = await setup();
      authMocks.getAppCheckToken.mockRejectedValue({ code: 'appCheck/fetch-status-error' });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const failure = await service
          .register('new@example.com', 'password', { displayName: 'New', username: 'new_user' })
          .catch((error) => error);
        expect(service.getErrorMessage(failure)).toContain('App verification failed');
        expect(authMocks.httpsCallable).not.toHaveBeenCalled();
        expect(auth.currentUser).toBeNull();
      } finally {
        warn.mockRestore();
      }
    });

    it('skips App Check token requirement when disableAppCheck is true', async () => {
      environment.disableAppCheck = true;
      const { service } = await setup();
      await service.signIn('member@example.com', 'password');
      expect(authMocks.getAppCheckToken).not.toHaveBeenCalled();
      expect(authMocks.httpsCallable).toHaveBeenCalled();
    });

    it('does not describe an unauthenticated registration response as an expired session', async () => {
      const { service } = await setup();
      authMocks.httpsCallable.mockReturnValue(vi.fn().mockRejectedValue({ code: 'functions/unauthenticated' }));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const failure = await service
          .register('new@example.com', 'password', { displayName: 'New', username: 'new_user' })
          .catch((error) => error);
        expect(service.getErrorMessage(failure)).toContain('could not verify this request');
      } finally {
        warn.mockRestore();
      }
    });

    it('stores browser-session metadata only in sessionStorage when Remember is unchecked', async () => {
      const { service, user } = await setup();
      await service.signIn('member@example.com', 'password', false);
      const raw = window.sessionStorage.getItem(authSessionMetadataKey(user.uid, 'browser-session'));
      expect(raw).not.toBeNull();
      expect(window.localStorage.length).toBe(0);
      const stored = JSON.parse(raw as string);
      expect(stored).toMatchObject({ version: 1, uid: user.uid, mode: 'browser-session', sessionId: TEST_SESSION_ID });
      expect(stored.expiresAt - stored.issuedAt).toBe(8 * 60 * 60 * 1000);
    });

    it('stores remembered metadata only in localStorage when Remember is checked', async () => {
      const { service, user } = await setup();
      await service.signIn('member@example.com', 'password', true);
      const raw = window.localStorage.getItem(authSessionMetadataKey(user.uid, 'remembered'));
      expect(raw).not.toBeNull();
      expect(window.sessionStorage.length).toBe(0);
      const stored = JSON.parse(raw as string);
      expect(stored).toMatchObject({ mode: 'remembered', sessionId: TEST_SESSION_ID });
      expect(stored.expiresAt - stored.issuedAt).toBe(30 * DAY);
    });

    const invalidResponses: Array<[string, (remember: boolean) => unknown]> = [
      ['response is not an object', () => 'ok'],
      ['missing customToken', (r) => validResponse(r ? 'remembered' : 'browser-session', { customToken: undefined })],
      ['missing sid', (r) => validResponse(r ? 'remembered' : 'browser-session', { sessionId: undefined })],
      ['malformed sid', (r) => validResponse(r ? 'remembered' : 'browser-session', { sessionId: 'short' })],
      ['invalid mode', (r) => validResponse(r ? 'remembered' : 'browser-session', { mode: 'forever' })],
      ['mode differs from request', (r) => validResponse(r ? 'browser-session' : 'remembered')],
      ['missing createdAtMs', (r) => validResponse(r ? 'remembered' : 'browser-session', { createdAtMs: undefined })],
      ['ISO string createdAtMs', (r) => validResponse(r ? 'remembered' : 'browser-session', { createdAtMs: new Date().toISOString() })],
      ['Firestore-style timestamp object', (r) => validResponse(r ? 'remembered' : 'browser-session', {
        createdAtMs: { seconds: 1, nanoseconds: 0 },
      })],
      ['unix-seconds expiry', (r) => validResponse(r ? 'remembered' : 'browser-session', {
        expiresAtMs: Math.floor(Date.now() / 1000),
      })],
      ['expiry earlier than creation', (r) => {
        const base = validResponse(r ? 'remembered' : 'browser-session');
        return { ...base, expiresAtMs: base.createdAtMs - 1 };
      }],
      ['lifetime beyond the mode limit', (r) => {
        const base = validResponse(r ? 'remembered' : 'browser-session');
        return { ...base, expiresAtMs: base.expiresAtMs + 1 };
      }],
      ['already expired', (r) => {
        const createdAtMs = Date.now() - 31 * DAY;
        return validResponse(r ? 'remembered' : 'browser-session', {
          createdAtMs,
          expiresAtMs: createdAtMs + (r ? 30 * DAY : 8 * 60 * 60 * 1000),
        });
      }],
    ];

    for (const remember of [false, true]) {
      for (const [name, response] of invalidResponses) {
        it(`rejects an invalid backend response before Firebase sign-in (${remember ? 'remembered' : 'browser-session'}): ${name}`, async () => {
          const { service, auth, revoke } = await setup({ response });
          const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
          const failure = await service.signIn('member@example.com', 'password', remember).catch((e) => e);
          expect(failure).toMatchObject({ code: 'AUTH_SESSION_METADATA_INVALID' });
          expect(service.getErrorMessage(failure)).toBe(
            'Your sign-in session could not be verified. Sign in again to continue.',
          );
          const raw = response(remember) as Record<string, unknown> | string;
          const carriesToken = typeof raw === 'object' && typeof raw['customToken'] === 'string';
          // A rejected response that still carries a server token is exchanged only to revoke
          // the session its own sid claim names; otherwise nothing was issued to the client.
          expect(authMocks.signInWithCustomToken).toHaveBeenCalledTimes(carriesToken ? 1 : 0);
          expect(revoke).toHaveBeenCalledTimes(carriesToken ? 1 : 0);
          expect(failure.cleanup).toBe(carriesToken ? 'revoked' : 'not-attempted');
          expect(auth.currentUser).toBeNull();
          expectNoStoredMetadata();
          warn.mockRestore();
        });
      }
    }

    it('signs out and revokes the server session when the sid claim does not match the response', async () => {
      const { service, auth, user, revoke } = await setup({ claimsSid: 'b'.repeat(64) });
      const failure = await service.signIn('member@example.com', 'password').catch((e) => e);
      expect(failure).toMatchObject({
        code: 'AUTH_SESSION_METADATA_INVALID',
        reason: 'sid-claim-mismatch',
      });
      // Revocation carries no client-supplied session id: the server derives it from the
      // verified token, and the unverified response sessionId is never sent.
      expect(revoke).toHaveBeenCalledTimes(1);
      expect(revoke).toHaveBeenCalledWith({});
      expect(JSON.stringify(revoke.mock.calls)).not.toContain(TEST_SESSION_ID);
      expect(failure.cleanup).toBe('revoked');
      expect(signOutSpy).toHaveBeenCalled();
      expect(auth.currentUser).toBeNull();
      expect(window.sessionStorage.getItem(authSessionMetadataKey(user.uid, 'browser-session'))).toBeNull();
    });

    it('reports an unconfirmed revocation instead of claiming cleanup, and still signs out locally', async () => {
      const { service, auth, revoke } = await setup({ claimsSid: 'b'.repeat(64) });
      revoke.mockRejectedValue(Object.assign(new Error('offline'), { code: 'functions/unavailable' }));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const failure = await service.signIn('member@example.com', 'password').catch((e) => e);
      expect(failure).toMatchObject({ reason: 'sid-claim-mismatch', cleanup: 'revoke-failed' });
      expect(signOutSpy).toHaveBeenCalled();
      expect(auth.currentUser).toBeNull();
      expectNoStoredMetadata();
      expect(warn).toHaveBeenCalledWith('[auth] session setup rejected', expect.objectContaining({
        reason: 'sid-claim-mismatch',
        cleanup: 'revoke-failed',
      }));
      warn.mockRestore();
    });

    it('distinguishes a browser storage write failure and leaves no authenticated user', async () => {
      const { service, auth, revoke } = await setup();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('quota', 'QuotaExceededError');
      });
      const failure = await service.signIn('member@example.com', 'password').catch((e) => e);
      setItem.mockRestore();
      expect(failure).toMatchObject({ code: 'AUTH_SESSION_STORAGE_UNAVAILABLE', reason: 'storage-write-failed' });
      expect(service.getErrorMessage(failure)).toContain('blocked storage');
      expect(revoke).toHaveBeenCalled();
      expect(signOutSpy).toHaveBeenCalled();
      expect(auth.currentUser).toBeNull();
      expectNoStoredMetadata();
      expect(failure.cleanup).toBe('revoked');
      expect(warn).toHaveBeenCalledWith('[auth] session setup rejected', {
        operation: 'signInWithPasswordSession',
        reason: 'storage-write-failed',
        cleanup: 'revoked',
        correlationId: expect.stringMatching(/^[a-f0-9]{16}$/),
      });
      warn.mockRestore();
    });

    it('treats an inaccessible storage API as a storage failure and clears partial authentication', async () => {
      const { service, auth, revoke } = await setup();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const getter = vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
        throw new DOMException('denied', 'SecurityError');
      });
      const failure = await service.signIn('member@example.com', 'password').catch((e) => e);
      getter.mockRestore();
      expect(failure).toMatchObject({ code: 'AUTH_SESSION_STORAGE_UNAVAILABLE', reason: 'storage-write-failed' });
      expect(revoke).toHaveBeenCalled();
      expect(signOutSpy).toHaveBeenCalled();
      expect(auth.currentUser).toBeNull();
      warn.mockRestore();
    });

    it('logs callable transport failures with a backend-correlatable id and no credentials', async () => {
      vi.spyOn(crypto, 'randomUUID').mockReturnValue('attempt-fixed-vector-1' as `${string}-${string}-${string}-${string}-${string}`);
      const { service } = await setup();
      authMocks.httpsCallable.mockImplementation(() => vi.fn().mockRejectedValue(
        Object.assign(new Error('boom for member@example.com'), { code: 'functions/internal' }),
      ));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      await service.signIn('member@example.com', 'hunter2-password').catch(() => undefined);
      // Mirrors the backend vector in functions/test/sessions.test.mjs.
      expect(warn).toHaveBeenCalledWith('[auth] session callable failed', {
        operation: 'signInWithPasswordSession',
        code: 'functions/internal',
        correlationId: '6951589ac35d5106',
      });
      const logged = JSON.stringify(warn.mock.calls);
      for (const secret of ['member@example.com', 'hunter2-password', 'attempt-fixed-vector-1']) {
        expect(logged).not.toContain(secret);
      }
      warn.mockRestore();
      vi.restoreAllMocks();
    });

    it('never logs credentials, tokens, session ids or email when rejecting metadata', async () => {
      const { service } = await setup({ response: () => ({ customToken: 'secret-token', sessionId: 'bad' }) });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      await service.signIn('member@example.com', 'hunter2-password').catch(() => undefined);
      const logged = JSON.stringify(warn.mock.calls);
      for (const secret of ['secret-token', 'member@example.com', 'hunter2-password', 'bad"']) {
        expect(logged).not.toContain(secret);
      }
      warn.mockRestore();
    });

    it('fails closed before any callable when the Firebase app is unavailable', async () => {
      const { service, auth } = await setup({ provideApp: false });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const failure = await service.signIn('member@example.com', 'password').catch((e) => e);
      expect(failure).toMatchObject({ code: 'AUTH_SERVICE_UNAVAILABLE', reason: 'firebase-app-unavailable' });
      expect(authMocks.signInWithCustomToken).not.toHaveBeenCalled();
      expect(auth.currentUser).toBeNull();
      warn.mockRestore();
    });

    it('fails closed when Functions initialization throws', async () => {
      const { service, auth } = await setup();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      authMocks.getFunctions.mockImplementation(() => { throw new Error('init failed'); });
      const failure = await service.signIn('member@example.com', 'password').catch((e) => e);
      expect(failure).toMatchObject({ code: 'AUTH_SERVICE_UNAVAILABLE', reason: 'functions-init-failed' });
      expect(service.getErrorMessage(failure)).toContain('temporarily unavailable');
      expect(authMocks.signInWithCustomToken).not.toHaveBeenCalled();
      expect(auth.currentUser).toBeNull();
      warn.mockRestore();
    });

    it('restores a valid stored session after a page refresh and rejects malformed metadata', async () => {
      const state = new Subject<User | null>();
      authMocks.authState.mockReturnValue(state);
      const { service, auth, user } = await setup();
      await service.signIn('member@example.com', 'password', true);
      const stored = window.localStorage.getItem(authSessionMetadataKey(user.uid, 'remembered')) as string;
      TestBed.resetTestingModule();

      const refreshed = await setup();
      window.localStorage.setItem(authSessionMetadataKey(user.uid, 'remembered'), stored);
      auth.currentUser = user;
      refreshed.auth.currentUser = user;
      const received: Array<User | null> = [];
      const subscription = refreshed.service.user$.subscribe((value) => received.push(value));
      state.next(user);
      await vi.waitFor(() => expect(received).toContain(user));
      subscription.unsubscribe();

      TestBed.resetTestingModule();
      const tampered = await setup();
      window.localStorage.setItem(
        authSessionMetadataKey(user.uid, 'remembered'),
        JSON.stringify({ ...JSON.parse(stored), sessionId: 'c'.repeat(64) }),
      );
      tampered.auth.currentUser = user;
      const accepted: Array<User | null> = [];
      const second = tampered.service.user$.subscribe((value) => accepted.push(value));
      state.next(user);
      await vi.waitFor(() => expect(signOutSpy).toHaveBeenCalled());
      expect(accepted).not.toContain(user);
      second.unsubscribe();
    });

    it('completes interrupted registration profile creation on retry without re-registering email', async () => {
      const registeredUser = sessionUser('pending-profile-user', Date.now() - 1000);
      Object.assign(registeredUser, { emailVerified: false });
      const auth: { currentUser: User | null; signOut: typeof signOutSpy; authStateReady: () => Promise<void> } = {
        currentUser: null,
        signOut: signOutSpy,
        authStateReady: vi.fn().mockResolvedValue(undefined),
      };
      activeAuth = auth;
      const registerCallable = vi.fn().mockImplementation(async () => ({
        data: validResponse('browser-session'),
      }));
      authMocks.httpsCallable.mockImplementation((_fns: unknown, name: string) => {
        if (name === 'registerWithPasswordSession') return registerCallable;
        return vi.fn().mockResolvedValue({ data: { revoked: true } });
      });
      authMocks.signInWithCustomToken.mockImplementation(async () => {
        auth.currentUser = registeredUser;
        return { user: registeredUser };
      });
      const createInitialProfile = vi.fn()
        .mockRejectedValueOnce(Object.assign(new Error('The username is already in use.'), { code: 'functions/already-exists' }))
        .mockResolvedValueOnce(undefined);
      const { FirebaseApp } = await import('@angular/fire/app');
      TestBed.configureTestingModule({
        providers: [
          AuthService,
          BrowserCacheService,
          { provide: FirebaseApp, useValue: {} },
          { provide: Auth, useValue: auth },
          { provide: UserProfileService, useValue: { createInitialProfile } },
        ],
      });
      const service = TestBed.inject(AuthService);

      await expect(service.register('new@example.com', 'OpenstayRoad!2026', {
        displayName: 'New Member',
        username: 'taken_name',
      })).rejects.toThrow('The username is already in use.');

      await expect(service.register('new@example.com', 'OpenstayRoad!2026', {
        displayName: 'New Member',
        username: 'fresh_name',
      })).resolves.toBeUndefined();

      expect(registerCallable).toHaveBeenCalledOnce();
      expect(createInitialProfile).toHaveBeenCalledTimes(2);
      expect(authMocks.sendEmailVerification).toHaveBeenCalledOnce();
    });

    it('completes sign-in and registration when verification email sending hits a recoverable limit', async () => {
      const unverifiedUser = Object.assign(sessionUser('unverified-member', Date.now() - 1000), {
        emailVerified: false,
      });
      const auth: { currentUser: User | null; signOut: typeof signOutSpy } = {
        currentUser: null,
        signOut: signOutSpy,
      };
      activeAuth = auth;
      authMocks.httpsCallable.mockReturnValue(vi.fn().mockImplementation(async () => ({
        data: validResponse('browser-session'),
      })));
      authMocks.signInWithCustomToken.mockImplementation(async () => {
        auth.currentUser = unverifiedUser;
        return { user: unverifiedUser };
      });
      authMocks.sendEmailVerification.mockRejectedValueOnce({ code: 'auth/too-many-requests' });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { FirebaseApp } = await import('@angular/fire/app');
      TestBed.configureTestingModule({
        providers: [
          AuthService,
          BrowserCacheService,
          { provide: FirebaseApp, useValue: {} },
          { provide: Auth, useValue: auth },
          {
            provide: UserProfileService,
            useValue: { ensureProfile: vi.fn().mockResolvedValue({ uid: unverifiedUser.uid, accountStatus: 'active' }) },
          },
        ],
      });
      const service = TestBed.inject(AuthService);

      await expect(service.signIn('unverified@example.com', 'OpenstayRoad!2026')).resolves.toBe(unverifiedUser);
      expect(warn).toHaveBeenCalledWith('[auth] verification email deferred', {
        operation: 'signIn',
        code: 'auth/too-many-requests',
      });
      warn.mockRestore();
    });

    it('maps disabled account, provider configuration, and popup authorization errors cleanly', async () => {
      const { service } = await setup();
      expect(service.getErrorMessage({
        code: 'functions/permission-denied',
        message: 'This account has been disabled.',
      })).toContain('disabled');
      expect(service.getErrorMessage({
        code: 'functions/permission-denied',
        message: 'This account is unavailable.',
      })).toContain('no longer available');
      expect(service.getErrorMessage({ code: 'auth/operation-not-allowed' }))
        .toContain('not currently enabled');
      expect(service.getErrorMessage({ code: 'auth/unauthorized-domain' }))
        .toContain('not authorized from this domain');
      expect(service.getErrorMessage({ code: 'auth/account-exists-with-different-credential' }))
        .toContain('different sign-in method');
      expect(service.getErrorMessage({ code: 'auth/cancelled-popup-request' }))
        .toBe('Google sign-in was cancelled.');
    });

    it('tracks sign_up_success and sign_in_success events via GA gtag without exposing PII', async () => {
      const gtagSpy = vi.fn();
      window.gtag = gtagSpy;
      try {
        const registeredUser = sessionUser('tracked-user', Date.now() - 1000);
        Object.assign(registeredUser, { emailVerified: false });
        const auth: { currentUser: User | null; signOut: typeof signOutSpy; authStateReady: () => Promise<void> } = {
          currentUser: null,
          signOut: signOutSpy,
          authStateReady: vi.fn().mockResolvedValue(undefined),
        };
        activeAuth = auth;
        authMocks.httpsCallable.mockReturnValue(vi.fn().mockImplementation(async () => ({
          data: validResponse('browser-session'),
        })));
        authMocks.signInWithCustomToken.mockImplementation(async () => {
          auth.currentUser = registeredUser;
          return { user: registeredUser };
        });
        const createInitialProfile = vi.fn()
          .mockRejectedValueOnce(new Error('profile write failed'))
          .mockResolvedValueOnce(undefined);
        const ensureProfile = vi.fn().mockResolvedValue({ uid: registeredUser.uid, accountStatus: 'active' });
        const { FirebaseApp } = await import('@angular/fire/app');
        TestBed.configureTestingModule({
          providers: [
            AuthService,
            BrowserCacheService,
            { provide: FirebaseApp, useValue: {} },
            { provide: Auth, useValue: auth },
            { provide: UserProfileService, useValue: { createInitialProfile, ensureProfile } },
          ],
        });
        const service = TestBed.inject(AuthService);

        await expect(service.register('traveler@example.com', 'OpenstayRoad!2026', {
          displayName: 'Traveler One',
          username: 'traveler_one',
        })).rejects.toThrow('profile write failed');
        expect(gtagSpy).not.toHaveBeenCalled();

        await expect(service.register('traveler@example.com', 'OpenstayRoad!2026', {
          displayName: 'Traveler One',
          username: 'traveler_one',
        })).resolves.toBeUndefined();
        expect(gtagSpy).toHaveBeenCalledWith('event', 'sign_up_success', { method: 'password' });

        gtagSpy.mockClear();
        await expect(service.signIn('traveler@example.com', 'OpenstayRoad!2026')).resolves.toBe(registeredUser);
        expect(gtagSpy).toHaveBeenCalledWith('event', 'sign_in_success', { method: 'password' });
        expect(JSON.stringify(gtagSpy.mock.calls)).not.toContain('traveler@example.com');
        expect(JSON.stringify(gtagSpy.mock.calls)).not.toContain('tracked-user');
      } finally {
        delete window.gtag;
      }
    });
  });
});

function sessionUser(uid: string, authTime: number, sid = TEST_SESSION_ID): User {
  return {
    uid,
    emailVerified: true,
    getIdTokenResult: vi.fn().mockResolvedValue({
      authTime: new Date(authTime).toISOString(),
      claims: { sid },
    }),
    getIdToken: vi.fn().mockResolvedValue('current-id-token'),
  } as unknown as User;
}

function saveSession(
  uid: string,
  authTime: number,
  mode: 'browser-session' | 'remembered' = 'browser-session',
  sid = TEST_SESSION_ID,
): void {
  const metadata = createAuthSessionMetadata(uid, mode, authTime, Date.now(), sid);
  const storage = mode === 'remembered' ? window.localStorage : window.sessionStorage;
  storage.setItem(authSessionMetadataKey(uid, mode), JSON.stringify(metadata));
}
