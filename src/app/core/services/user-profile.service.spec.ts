import { TestBed } from '@angular/core/testing';
import { FirebaseApp } from '@angular/fire/app';
import { Firestore, Timestamp } from '@angular/fire/firestore';
import { describe, expect, it, vi } from 'vitest';
import { BrowserCacheService } from '../cache/browser-cache.service';
import {
  buildAutomaticUsernameCandidates,
  createPrivateProfileData,
  normalizeUsername,
  selectAvailableUsername,
  validatePrivateProfileData,
  UserProfileService,
} from './user-profile.service';

describe('UserProfileService username normalization', () => {
  it('trims and lowercases a valid username', () => {
    expect(normalizeUsername('  Travel_Guide  ')).toBe('travel_guide');
  });

  it('rejects unsupported characters', () => {
    expect(() => normalizeUsername('travel-guide')).toThrow('USERNAME_INVALID');
  });

  it('rejects names outside the length limits', () => {
    expect(() => normalizeUsername('ab')).toThrow('USERNAME_INVALID');
    expect(() => normalizeUsername('a'.repeat(21))).toThrow('USERNAME_INVALID');
  });

  it('accepts names at the length boundaries', () => {
    expect(normalizeUsername('abc')).toBe('abc');
    expect(normalizeUsername('a'.repeat(20))).toBe('a'.repeat(20));
  });
});

describe('UserProfileService username reservations', () => {
  it('selects the normalized automatic username when available', () => {
    expect(selectAvailableUsername(
      ['traveller', 'traveller_123456'],
      [{ exists: false }, { exists: false }],
      'traveller-1',
    )).toBe('traveller');
  });

  it('falls back when an automatic username is owned by another UID', () => {
    expect(selectAvailableUsername(
      ['traveller', 'traveller_123456'],
      [{ exists: true, uid: 'other-user' }, { exists: false }],
      'traveller-1',
    )).toBe('traveller_123456');
  });

  it('allows an existing reservation owned by the same UID', () => {
    expect(selectAvailableUsername(
      ['traveller'],
      [{ exists: true, uid: 'traveller-1' }],
      'traveller-1',
    )).toBe('traveller');
  });

  it('rejects automatic candidates that are all reserved', () => {
    expect(() => selectAvailableUsername(
      ['traveller', 'traveller_123456'],
      [
        { exists: true, uid: 'other-user' },
        { exists: true, uid: 'another-user' },
      ],
      'traveller-1',
    )).toThrow('USERNAME_TAKEN');
  });

  it('creates deterministic fallback candidates from UID', () => {
    const candidates = buildAutomaticUsernameCandidates(
      'Traveller',
      'traveller-123456',
    );
    expect(candidates[0]).toBe('traveller');
    expect(candidates[1]).toBe('traveller_traveller1');
    expect(candidates).toEqual(buildAutomaticUsernameCandidates(
      'Traveller',
      'traveller-123456',
    ));
  });
});

describe('UserProfileService protected fields', () => {
  it('rejects privileged public profile updates before writing', async () => {
    await TestBed.configureTestingModule({
      providers: [
        UserProfileService,
        { provide: FirebaseApp, useValue: {} },
        { provide: Firestore, useValue: {} },
        { provide: BrowserCacheService, useValue: { remove: vi.fn() } },
      ],
    }).compileComponents();
    const service = TestBed.inject(UserProfileService);

    await expect(service.updateProfile('traveller-1', {
      roles: ['host'],
    } as Parameters<UserProfileService['updateProfile']>[1])).rejects.toThrow(
      'A protected profile field cannot be updated.',
    );
  });

  it('rejects public email and verification-field updates', async () => {
    await TestBed.configureTestingModule({
      providers: [
        UserProfileService,
        { provide: FirebaseApp, useValue: {} },
        { provide: Firestore, useValue: {} },
        { provide: BrowserCacheService, useValue: { remove: vi.fn() } },
      ],
    }).compileComponents();
    const service = TestBed.inject(UserProfileService);

    await expect(service.updateProfile('traveller-1', {
      email: 'changed@example.com',
    } as Parameters<UserProfileService['updateProfile']>[1])).rejects.toThrow(
      'A protected profile field cannot be updated.',
    );
    await expect(service.updateProfile('traveller-1', {
      emailVerified: true,
    } as Parameters<UserProfileService['updateProfile']>[1])).rejects.toThrow(
      'A protected profile field cannot be updated.',
    );
  });

  it('rejects privileged private profile updates before writing', async () => {
    await TestBed.configureTestingModule({
      providers: [
        UserProfileService,
        { provide: FirebaseApp, useValue: {} },
        { provide: Firestore, useValue: {} },
        { provide: BrowserCacheService, useValue: { remove: vi.fn() } },
      ],
    }).compileComponents();
    const service = TestBed.inject(UserProfileService);

    await expect(service.updatePrivateProfile('traveller-1', {
      email: 'changed@example.com',
    } as Parameters<UserProfileService['updatePrivateProfile']>[1])).rejects.toThrow(
      'A protected private profile field cannot be updated.',
    );
  });

  it('rejects private profile UID updates before writing', async () => {
    await TestBed.configureTestingModule({
      providers: [
        UserProfileService,
        { provide: FirebaseApp, useValue: {} },
        { provide: Firestore, useValue: {} },
        { provide: BrowserCacheService, useValue: { remove: vi.fn() } },
      ],
    }).compileComponents();
    const service = TestBed.inject(UserProfileService);

    await expect(service.updatePrivateProfile('traveller-1', {
      uid: 'another-user',
    } as Parameters<UserProfileService['updatePrivateProfile']>[1])).rejects.toThrow(
      'A protected private profile field cannot be updated.',
    );
  });
});

describe('UserProfileService email source of truth', () => {
  it('creates the private profile document without an email field', () => {
    expect(createPrivateProfileData('traveller-1', 'timestamp')).toEqual({
      uid: 'traveller-1',
      privatePreferences: {},
      updatedAt: 'timestamp',
    });
  });

  it('validates a private profile without requiring an email field', () => {
    const updatedAt = new Timestamp(1, 0);
    expect(validatePrivateProfileData({
      uid: 'traveller-1',
      privatePreferences: {},
      updatedAt,
    }, 'traveller-1')).toEqual({
      uid: 'traveller-1',
      privatePreferences: {},
      updatedAt,
    });
  });
});

describe('UserProfileService recovery and restriction handling', () => {
  it('returns existing active profile when ensureProfile hits an active FULL_ACCOUNT restriction', async () => {
    const profile = {
      uid: 'restricted-member',
      displayName: 'Restricted Member',
      username: 'restricted_member',
      languages: [],
      interests: [],
      roles: ['traveller'],
      accountStatus: 'active',
      verificationStatus: 'verified',
      createdAt: new Timestamp(1, 0),
      updatedAt: new Timestamp(1, 0),
    };
    const { Auth } = await import('@angular/fire/auth');
    await TestBed.configureTestingModule({
      providers: [
        UserProfileService,
        { provide: Auth, useValue: { currentUser: { uid: 'restricted-member' } } },
        { provide: FirebaseApp, useValue: {} },
        { provide: Firestore, useValue: {} },
        { provide: BrowserCacheService, useValue: { get: vi.fn(), set: vi.fn(), remove: vi.fn() } },
      ],
    }).compileComponents();
    const service = TestBed.inject(UserProfileService);
    vi.spyOn(service as unknown as { saveMemberProfile: () => Promise<void> }, 'saveMemberProfile')
      .mockRejectedValue(Object.assign(new Error('This account is currently restricted.'), {
        code: 'functions/failed-precondition',
        details: { reason: 'full-account-restriction' },
      }));
    vi.spyOn(service, 'getProfile').mockResolvedValue(profile as never);

    await expect(service.ensureProfile({
      uid: 'restricted-member',
      email: 'member@example.com',
      displayName: 'Restricted Member',
    } as never)).resolves.toEqual(profile);
  });

  it('creates an ensured profile and retries updateProfile when onboarding finds no user document', async () => {
    const { Auth } = await import('@angular/fire/auth');
    const currentUser = { uid: 'new-member', email: 'new@example.com', displayName: 'New Member' };
    await TestBed.configureTestingModule({
      providers: [
        UserProfileService,
        { provide: Auth, useValue: { currentUser } },
        { provide: FirebaseApp, useValue: {} },
        { provide: Firestore, useValue: {} },
        { provide: BrowserCacheService, useValue: { get: vi.fn(), set: vi.fn(), remove: vi.fn() } },
      ],
    }).compileComponents();
    const service = TestBed.inject(UserProfileService);
    const saveSpy = vi.spyOn(service as unknown as { saveMemberProfile: (input: unknown) => Promise<void> }, 'saveMemberProfile')
      .mockRejectedValueOnce(Object.assign(new Error('The saved profile requires attention.'), {
        code: 'functions/failed-precondition',
      }))
      .mockResolvedValueOnce(undefined);
    vi.spyOn(service, 'getProfile').mockResolvedValue(null);
    const ensureSpy = vi.spyOn(service, 'ensureProfile').mockResolvedValue({ uid: 'new-member' } as never);

    await service.updateProfile('new-member', { city: 'Wellington' });

    expect(ensureSpy).toHaveBeenCalledWith(currentUser);
    expect(saveSpy).toHaveBeenCalledTimes(2);
  });
});
