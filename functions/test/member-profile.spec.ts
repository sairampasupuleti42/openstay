import { describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';
import type { Firestore } from 'firebase-admin/firestore';
import { Timestamp } from 'firebase-admin/firestore';
import { saveMemberProfile } from '../src/account/member-profile.js';
import { screenMemberProfileText } from '../src/account/member-profile-policy.js';
import { createPublicProjection } from '../src/trust-safety/discovery.js';

const uid = 'screened-member';

function request(
  data: unknown,
  authenticatedUid = uid,
  emailVerified = true,
): CallableRequest<unknown> {
  return {
    auth: { uid: authenticatedUid, token: { email_verified: emailVerified } },
    data,
  } as CallableRequest<unknown>;
}

function inMemoryFirestore(seed: Record<string, Record<string, unknown>> = {}): {
  db: Firestore;
  documents: Map<string, Record<string, unknown>>;
} {
  const documents = new Map(Object.entries(seed));
  const db = {
    doc: (path: string) => ({ path }),
    runTransaction: async (callback: (transaction: {
      get: (ref: { path: string }) => Promise<{
        exists: boolean;
        data: () => Record<string, unknown> | undefined;
      }>;
      create: (ref: { path: string }, value: Record<string, unknown>) => void;
      set: (ref: { path: string }, value: Record<string, unknown>) => void;
      update: (ref: { path: string }, value: Record<string, unknown>) => void;
      delete: (ref: { path: string }) => void;
    }) => unknown) => callback({
      get: async (ref) => ({
        exists: documents.has(ref.path),
        data: () => documents.get(ref.path),
      }),
      create: (ref, value) => documents.set(ref.path, value),
      set: (ref, value) => documents.set(ref.path, value),
      update: (ref, value) => documents.set(ref.path, {
        ...documents.get(ref.path),
        ...value,
      }),
      delete: (ref) => documents.delete(ref.path),
    }),
  } as unknown as Firestore;
  return { db, documents };
}

function storedProfile(accountStatus = 'active'): Record<string, unknown> {
  const now = Timestamp.now();
  return {
    uid,
    displayName: 'Walking member',
    username: 'walking_member',
    languages: [],
    interests: [],
    roles: ['traveller'],
    accountStatus,
    verificationStatus: 'unverified',
    createdAt: now,
    updatedAt: now,
  };
}

function ensureRequest() {
  return {
    action: 'ensure',
    expectedUid: uid,
    displayName: 'Walking member',
    usernameCandidates: ['walking_member'],
  };
}

describe('member profile public-text screening', () => {
  it.each([
    ['displayName', 'member@example.com', 'invalid-argument'],
    ['bio', 'Call me at +1 415-555-2671', 'invalid-argument'],
    ['city', '12 Main Street', 'invalid-argument'],
    ['interests', ['12345678'], 'failed-precondition'],
  ] as const)('rejects or warns for %s without echoing the submitted text', async (
    field,
    value,
    expectedCode,
  ) => {
    const data = {
      action: 'update',
      expectedUid: uid,
      updates: { [field]: value },
    };
    const { db } = inMemoryFirestore();
    const rawLog = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const rawWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const rawError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await expect(saveMemberProfile(request(data), db)).rejects.toMatchObject({
        code: expectedCode,
        message: expect.not.stringContaining(
          typeof value === 'string' ? value : value[0],
        ),
      });
      expect(rawLog).not.toHaveBeenCalled();
      expect(rawWarn).not.toHaveBeenCalled();
      expect(rawError).not.toHaveBeenCalled();
    } finally {
      rawLog.mockRestore();
      rawWarn.mockRestore();
      rawError.mockRestore();
    }
  });

  it('classifies every public profile text field and leaves private fields out', () => {
    for (const field of [
      'displayName',
      'username',
      'bio',
      'country',
      'city',
      'languages',
      'interests',
    ]) {
      expect(screenMemberProfileText({ [field]: '12345678' })).toBe('uncertain-match');
    }
    expect(screenMemberProfileText({
      phoneNumber: '+1 415-555-2671',
      privatePreferences: { address: '12 Main Street' },
    })).toBe('safe');
  });

  it('does not project legacy member profiles with unsafe usernames', () => {
    expect(createPublicProjection(uid, {
      uid,
      accountStatus: 'active',
      displayName: 'Walking member',
      username: '12345678',
    }, Timestamp.now())).toBeNull();
  });

  it('screens profile initialization, edits, and username changes on the server', async () => {
    const { db } = inMemoryFirestore();
    const actions = [
      {
        action: 'initialize',
        expectedUid: uid,
        displayName: 'Safe member',
        username: '12345678',
      },
      {
        action: 'update',
        expectedUid: uid,
        updates: { bio: 'A safe bio with contact me at member@example.com' },
      },
      {
        action: 'change-username',
        expectedUid: uid,
        username: '12345678',
      },
    ];
    for (const data of actions) {
      await expect(saveMemberProfile(request(data), db)).rejects.toMatchObject({
        code: expect.stringMatching(/invalid-argument|failed-precondition/),
      });
    }
  });

  it('creates member and private profile records through the server write path', async () => {
    const { db, documents } = inMemoryFirestore();
    await expect(saveMemberProfile(request({
      action: 'initialize',
      expectedUid: uid,
      displayName: 'A member who enjoys walking',
      username: 'walking_member',
    }), db)).resolves.toEqual({ saved: true });

    expect(documents.has(`users/${uid}`)).toBe(true);
    expect(documents.has(`userPrivate/${uid}`)).toBe(true);
    expect(documents.has('usernames/walking_member')).toBe(true);
  });

  it.each([
    ['initialize', {
      action: 'initialize',
      expectedUid: uid,
      displayName: 'A member who enjoys walking',
      username: 'walking_member',
    }],
    ['ensure', ensureRequest()],
  ])('preserves unverified registration for new accounts using %s', async (_action, data) => {
    const { db, documents } = inMemoryFirestore();
    await expect(saveMemberProfile(request(data, uid, false), db))
      .resolves.toEqual({ saved: true });

    expect(documents.get(`users/${uid}`)?.['verificationStatus']).toBe('unverified');
  });

  it.each([
    ['initialize', {
      action: 'initialize',
      expectedUid: uid,
      displayName: 'Walking member',
      username: 'walking_member',
    }],
    ['ensure', ensureRequest()],
  ])('blocks %s for an existing suspended account', async (_action, data) => {
    const { db, documents } = inMemoryFirestore({
      [`users/${uid}`]: storedProfile('suspended'),
    });

    await expect(saveMemberProfile(request(data), db)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect([...documents.keys()]).toEqual([`users/${uid}`]);
  });

  it.each([
    ['initialize', {
      action: 'initialize',
      expectedUid: uid,
      displayName: 'Walking member',
      username: 'walking_member',
    }],
    ['ensure', ensureRequest()],
  ])('blocks %s for an existing full-account restriction', async (_action, data) => {
    const { db, documents } = inMemoryFirestore({
      [`users/${uid}`]: storedProfile(),
      [`userRestrictions/${uid}`]: {
        uid,
        activeScopes: { FULL_ACCOUNT: { expiresAt: null } },
      },
    });
    const before = [...documents.keys()];

    await expect(saveMemberProfile(request(data), db)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect([...documents.keys()]).toEqual(before);
  });

  it('blocks new-profile initialization when an active restriction summary exists', async () => {
    const { db, documents } = inMemoryFirestore({
      [`userRestrictions/${uid}`]: {
        uid,
        activeScopes: { FULL_ACCOUNT: { expiresAt: null } },
      },
    });

    await expect(saveMemberProfile(request({
      action: 'initialize',
      expectedUid: uid,
      displayName: 'Walking member',
      username: 'walking_member',
    }), db)).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(documents.has(`users/${uid}`)).toBe(false);
  });

  it('allows ensure for an eligible existing account without requiring verified email', async () => {
    const { db, documents } = inMemoryFirestore({
      [`users/${uid}`]: storedProfile(),
    });

    await expect(saveMemberProfile(request(ensureRequest(), uid, false), db))
      .resolves.toEqual({ saved: true });
    expect(documents.get(`users/${uid}`)?.['verificationStatus']).toBe('unverified');
  });

  it.each(['deactivated', 'deletion_pending'])(
    'preserves ensure access for the %s account lifecycle',
    async (accountStatus) => {
      const { db, documents } = inMemoryFirestore({
        [`users/${uid}`]: storedProfile(accountStatus),
      });

      await expect(saveMemberProfile(request(ensureRequest(), uid, false), db))
        .resolves.toEqual({ saved: true });
      expect(documents.get(`users/${uid}`)?.['accountStatus']).toBe(accountStatus);
    },
  );

  it('requires correction before accepting profile edits', async () => {
    const now = Timestamp.now();
    const { db, documents } = inMemoryFirestore({
      [`users/${uid}`]: {
        ...storedProfile(),
        verificationStatus: 'verified',
        createdAt: now,
        updatedAt: now,
      },
    });
    await expect(saveMemberProfile(request({
      action: 'update',
      expectedUid: uid,
      updates: { bio: 'Contact me at member@example.com' },
    }), db)).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(saveMemberProfile(request({
      action: 'update',
      expectedUid: uid,
      updates: { bio: 'I enjoy quiet walks and local gardens.' },
    }), db)).resolves.toEqual({ saved: true });

    expect(documents.get(`users/${uid}`)?.['bio']).toBe(
      'I enjoy quiet walks and local gardens.',
    );
  });

  it('requires authentication, verified email, and an eligible account for edits', async () => {
    const { db } = inMemoryFirestore({
      [`users/${uid}`]: { uid, accountStatus: 'suspended' },
    });
    const update = {
      action: 'update',
      expectedUid: uid,
      updates: { bio: 'A safe profile bio.' },
    };
    await expect(saveMemberProfile({
      auth: undefined,
      data: update,
    } as CallableRequest<unknown>, db)).rejects.toMatchObject({
      code: 'unauthenticated',
    });
    await expect(saveMemberProfile(request(update, uid, false), db)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    await expect(saveMemberProfile(request(update), db)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
  });

  it('rejects profile lists with oversized elements and accepts boundary lengths', async () => {
    const { db } = inMemoryFirestore({
      [`users/${uid}`]: storedProfile(),
    });
    for (const [field, value] of [
      ['languages', ['x'.repeat(41)]],
      ['interests', ['x'.repeat(61)]],
    ] as const) {
      await expect(saveMemberProfile(request({
        action: 'update',
        expectedUid: uid,
        updates: { [field]: value },
      }), db)).rejects.toMatchObject({ code: 'invalid-argument' });
    }

    await expect(saveMemberProfile(request({
      action: 'update',
      expectedUid: uid,
      updates: {
        languages: ['x'.repeat(40)],
        interests: ['x'.repeat(60)],
      },
    }), db)).resolves.toEqual({ saved: true });
  });

  it('rejects attempts to write another member profile', async () => {
    const { db } = inMemoryFirestore();
    await expect(saveMemberProfile(request({
      action: 'initialize',
      expectedUid: 'another-member',
      displayName: 'A safe name',
      username: 'safe_member',
    }), db)).rejects.toMatchObject({ code: 'invalid-argument' });
  });
});
