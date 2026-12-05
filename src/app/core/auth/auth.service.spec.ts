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

const authMocks = vi.hoisted(() => ({
  authState: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  setPersistence: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  signInWithPopup: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock('@angular/fire/auth', async () => {
  const { InjectionToken } = await import('@angular/core');
  return {
    Auth: new InjectionToken('Auth'),
    browserLocalPersistence: { kind: 'local' },
    browserSessionPersistence: { kind: 'session' },
    EmailAuthProvider: { credential: vi.fn() },
    GoogleAuthProvider: class {},
    createUserWithEmailAndPassword: authMocks.createUserWithEmailAndPassword,
    authState: authMocks.authState,
    reauthenticateWithCredential: vi.fn(),
    reauthenticateWithPopup: vi.fn(),
    reload: vi.fn(),
    sendEmailVerification: vi.fn(),
    sendPasswordResetEmail: vi.fn(),
    setPersistence: authMocks.setPersistence,
    signInWithEmailAndPassword: authMocks.signInWithEmailAndPassword,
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
    authMocks.createUserWithEmailAndPassword.mockReset();
    authMocks.signInWithEmailAndPassword.mockReset();
    authMocks.signInWithPopup.mockReset();
    authMocks.setPersistence.mockReset();
    authMocks.signOut.mockReset();
    activeAuth = null;
    signOutSpy = vi.fn().mockImplementation(async () => {
      if (activeAuth) activeAuth.currentUser = null;
    });
    authMocks.signOut.mockImplementation((auth: { signOut: () => Promise<void> }) => auth.signOut());
    authMocks.setPersistence.mockResolvedValue(undefined);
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
    authMocks.signInWithEmailAndPassword.mockImplementation(async () => {
      auth.currentUser = nextUser;
      return { user: nextUser };
    });
    const profile = { uid: nextUser.uid, accountStatus: 'active' };
    TestBed.configureTestingModule({
      providers: [
        AuthService,
        BrowserCacheService,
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
});

function sessionUser(uid: string, authTime: number): User {
  return {
    uid,
    emailVerified: true,
    getIdTokenResult: vi.fn().mockResolvedValue({ authTime: new Date(authTime).toISOString() }),
  } as unknown as User;
}

function saveSession(
  uid: string,
  authTime: number,
  mode: 'browser-session' | 'remembered' = 'browser-session',
): void {
  const metadata = createAuthSessionMetadata(uid, mode, authTime, Date.now());
  const storage = mode === 'remembered' ? window.localStorage : window.sessionStorage;
  storage.setItem(authSessionMetadataKey(uid, mode), JSON.stringify(metadata));
}
