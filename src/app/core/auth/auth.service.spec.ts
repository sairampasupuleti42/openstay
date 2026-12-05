import { TestBed } from '@angular/core/testing';
import { Auth } from '@angular/fire/auth';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';
import { BrowserCacheService } from '../cache/browser-cache.service';
import { UserProfileService } from '../services/user-profile.service';
import { stayRequestCacheKey, userProfileCacheKey } from '../cache/browser-cache-logic';

describe('AuthService', () => {
  let signOutSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    signOutSpy = vi.fn().mockResolvedValue(undefined);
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

    const cache = TestBed.inject(BrowserCacheService);
    cache.set(userProfileCacheKey('user-1'), { uid: 'user-1' });
    cache.set(stayRequestCacheKey('req-1', 'user-1'), { requestId: 'req-1' });

    const service = TestBed.inject(AuthService);
    await service.logOut();

    expect(signOutSpy).toHaveBeenCalledOnce();
    expect(cache.get(userProfileCacheKey('user-1'))).toBeNull();
    expect(cache.get(stayRequestCacheKey('req-1', 'user-1'))).toBeNull();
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
});
