import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Timestamp } from 'firebase/firestore';
import {
  TWO_DAYS_MS,
  CACHE_VERSION,
  CACHE_PREFIX,
  InMemoryStorageAdapter,
  LocalStorageAdapter,
  createCacheEnvelope,
  isCacheEnvelopeValid,
  serializeCacheEnvelope,
  deserializeCacheEnvelope,
  readCache,
  writeCache,
  removeCache,
  removeCacheByPrefix,
  clearCache,
  userProfileCacheKey,
  userPrivateProfileCacheKey,
  hostProfileCacheKey,
  hostConsentCacheKey,
  stayDetailCacheKey,
  stayOwnListingCacheKey,
  stayRequestCacheKey,
  staySearchCacheKey,
  allStaySearchCachePrefix,
  setCustomTimestampCtor,
} from './browser-cache-logic';

describe('browser-cache-logic 2-day TTL and constants', () => {
  it('defines 2-day TTL exactly equal to 48 hours in milliseconds', () => {
    assert.equal(TWO_DAYS_MS, 48 * 60 * 60 * 1000);
    assert.equal(TWO_DAYS_MS, 172_800_000);
  });

  it('creates an envelope with 2-day expiration by default', () => {
    const now = 1_700_000_000_000;
    const envelope = createCacheEnvelope({ test: 123 }, TWO_DAYS_MS, now);
    assert.equal(envelope.version, CACHE_VERSION);
    assert.equal(envelope.cachedAt, now);
    assert.equal(envelope.expiresAt, now + 172_800_000);
    assert.deepEqual(envelope.data, { test: 123 });
  });

  it('validates envelope expiration correctly', () => {
    const now = 1_700_000_000_000;
    const validEnvelope = createCacheEnvelope('sample', TWO_DAYS_MS, now);
    assert.equal(isCacheEnvelopeValid(validEnvelope, now + 1000), true);
    assert.equal(isCacheEnvelopeValid(validEnvelope, now + TWO_DAYS_MS - 1), true);
    assert.equal(isCacheEnvelopeValid(validEnvelope, now + TWO_DAYS_MS), false);
    assert.equal(isCacheEnvelopeValid(validEnvelope, now + TWO_DAYS_MS + 1000), false);
    assert.equal(isCacheEnvelopeValid(null), false);
    assert.equal(isCacheEnvelopeValid(undefined), false);
  });

  it('rejects envelope with outdated cache version', () => {
    const now = 1_700_000_000_000;
    const envelope = {
      version: 999,
      cachedAt: now,
      expiresAt: now + TWO_DAYS_MS,
      data: 'data',
    };
    assert.equal(isCacheEnvelopeValid(envelope, now), false);
  });
});

describe('browser-cache-logic Timestamp and Date serialization', () => {
  it('roundtrips Firestore Timestamp preserving instanceof Timestamp', () => {
    const ts = new Timestamp(1_700_000_123, 456_000);
    const data = {
      uid: 'user-abc',
      displayName: 'Alice Host',
      createdAt: ts,
      updatedAt: ts,
      publishedAt: null,
    };

    const envelope = createCacheEnvelope(data);
    const serialized = serializeCacheEnvelope(envelope);
    assert.ok(typeof serialized === 'string');
    assert.ok(serialized.includes('__openstay_ts__'));

    const revivedEnvelope = deserializeCacheEnvelope<typeof data>(serialized);
    assert.ok(revivedEnvelope !== null);
    assert.equal(revivedEnvelope.data.uid, 'user-abc');
    assert.equal(revivedEnvelope.data.publishedAt, null);

    const revivedCreated = revivedEnvelope.data.createdAt;
    assert.ok(revivedCreated instanceof Timestamp, 'createdAt must be an instance of Timestamp');
    assert.equal(revivedCreated.seconds, 1_700_000_123);
    assert.equal(revivedCreated.nanoseconds, 456_000);
    assert.equal(revivedCreated.toDate().getTime(), ts.toDate().getTime());
    assert.equal(revivedCreated.toMillis(), ts.toMillis());
  });

  it('roundtrips Date instances preserving Date type and ISO value', () => {
    const date = new Date('2026-12-01T10:00:00.000Z');
    const envelope = createCacheEnvelope({ reviewedAt: date });
    const serialized = serializeCacheEnvelope(envelope);
    const revived = deserializeCacheEnvelope<{ reviewedAt: Date }>(serialized);

    assert.ok(revived !== null);
    assert.ok(revived.data.reviewedAt instanceof Date);
    assert.equal(revived.data.reviewedAt.toISOString(), '2026-12-01T10:00:00.000Z');
  });

  it('supports custom Timestamp constructor when injected', () => {
    class CustomTimestamp {
      constructor(readonly seconds: number, readonly nanoseconds = 0) {}
      toDate() { return new Date(this.seconds * 1000); }
      toMillis() { return this.seconds * 1000; }
    }

    setCustomTimestampCtor(CustomTimestamp as any);
    try {
      const original = new CustomTimestamp(500, 100);
      const envelope = createCacheEnvelope({ time: original });
      const serialized = serializeCacheEnvelope(envelope);
      const revived = deserializeCacheEnvelope<{ time: CustomTimestamp }>(serialized);

      assert.ok(revived !== null);
      assert.ok(revived.data.time instanceof CustomTimestamp);
      assert.equal(revived.data.time.seconds, 500);
    } finally {
      setCustomTimestampCtor(null);
    }
  });

  it('handles nested objects, arrays, and primitives correctly', () => {
    const complex = {
      listingId: 'lst-1',
      guestCapacity: 4,
      amenities: ['wifi', 'parking'],
      host: {
        uid: 'host-1',
        joinedAt: new Timestamp(1_600_000_000, 0),
      },
      tags: [
        { label: 'Featured', addedAt: new Timestamp(1_650_000_000, 0) },
      ],
    };

    const serialized = serializeCacheEnvelope(createCacheEnvelope(complex));
    const revived = deserializeCacheEnvelope<typeof complex>(serialized);
    assert.ok(revived !== null);
    assert.equal(revived.data.listingId, 'lst-1');
    assert.equal(revived.data.guestCapacity, 4);
    assert.deepEqual(revived.data.amenities, ['wifi', 'parking']);
    assert.ok(revived.data.host.joinedAt instanceof Timestamp);
    assert.ok(revived.data.tags[0].addedAt instanceof Timestamp);
  });
});

describe('browser-cache-logic storage operations and invalidation', () => {
  it('reads and writes to InMemoryStorageAdapter', () => {
    const storage = new InMemoryStorageAdapter();
    const now = 1_700_000_000_000;
    const key = userProfileCacheKey('uid-123');

    // Cache miss initially
    assert.equal(readCache(storage, key, now), null);

    // Write item
    writeCache(storage, key, { displayName: 'Bob' }, TWO_DAYS_MS, now);

    // Cache hit within 2 days
    const cached = readCache<{ displayName: string }>(storage, key, now + 1000);
    assert.deepEqual(cached, { displayName: 'Bob' });

    // Cache miss after 2 days and key is purged
    assert.equal(readCache(storage, key, now + TWO_DAYS_MS + 10), null);
    assert.equal(storage.getItem(key), null);
  });

  it('removes specific cache entry', () => {
    const storage = new InMemoryStorageAdapter();
    const key = stayDetailCacheKey('lst-xyz');
    writeCache(storage, key, { title: 'Beach Cabin' });
    assert.ok(readCache(storage, key) !== null);

    removeCache(storage, key);
    assert.equal(readCache(storage, key), null);
  });

  it('removes entries by prefix', () => {
    const storage = new InMemoryStorageAdapter();
    writeCache(storage, staySearchCacheKey({ city: 'Auckland' }, 12, null), { results: [1] });
    writeCache(storage, staySearchCacheKey({ city: 'Wellington' }, 12, null), { results: [2] });
    writeCache(storage, stayDetailCacheKey('stay-1'), { title: 'Stay 1' });
    writeCache(storage, userProfileCacheKey('user-1'), { name: 'User 1' });

    assert.ok(readCache(storage, staySearchCacheKey({ city: 'Auckland' }, 12, null)) !== null);
    assert.ok(readCache(storage, staySearchCacheKey({ city: 'Wellington' }, 12, null)) !== null);

    // Invalidate all stay search results
    removeCacheByPrefix(storage, allStaySearchCachePrefix());

    assert.equal(readCache(storage, staySearchCacheKey({ city: 'Auckland' }, 12, null)), null);
    assert.equal(readCache(storage, staySearchCacheKey({ city: 'Wellington' }, 12, null)), null);
    // Other cache keys should remain untouched
    assert.ok(readCache(storage, stayDetailCacheKey('stay-1')) !== null);
    assert.ok(readCache(storage, userProfileCacheKey('user-1')) !== null);
  });

  it('clears all openstay cache entries', () => {
    const storage = new InMemoryStorageAdapter();
    writeCache(storage, userProfileCacheKey('u1'), { name: 'U1' });
    writeCache(storage, stayDetailCacheKey('s1'), { title: 'S1' });
    storage.setItem('unrelated_key', 'keep_me');

    clearCache(storage);
    assert.equal(readCache(storage, userProfileCacheKey('u1')), null);
    assert.equal(readCache(storage, stayDetailCacheKey('s1')), null);
    assert.equal(storage.getItem('unrelated_key'), 'keep_me');
  });
});

describe('browser-cache-logic LocalStorageAdapter quota resilience', () => {
  it('evicts expired and oldest items when storage quota is reached', () => {
    const fakeStore = new Map<string, string>();
    let throwOnNextSet = false;

    const fakeStorage: Storage = {
      getItem(k: string) { return fakeStore.get(k) ?? null; },
      setItem(k: string, v: string) {
        if (throwOnNextSet) {
          throwOnNextSet = false;
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        }
        fakeStore.set(k, v);
      },
      removeItem(k: string) { fakeStore.delete(k); },
      clear() { fakeStore.clear(); },
      key(i: number) { return Array.from(fakeStore.keys())[i] ?? null; },
      get length() { return fakeStore.size; },
    };

    const adapter = new LocalStorageAdapter(fakeStorage);
    const now = 1_700_000_000_000;

    // Seed expired item
    const expiredEnvelope = createCacheEnvelope('expired', 1000, now - 5000);
    fakeStore.set('openstay:v1:expired-1', serializeCacheEnvelope(expiredEnvelope));

    // Seed valid item
    const validEnvelope = createCacheEnvelope('valid', TWO_DAYS_MS, now);
    fakeStore.set('openstay:v1:valid-1', serializeCacheEnvelope(validEnvelope));

    // Force quota error on next set
    throwOnNextSet = true;
    adapter.setItem('openstay:v1:new-item', '{"version":1,"cachedAt":' + now + ',"expiresAt":' + (now + 1000) + ',"data":"new"}');

    // Expired item should have been evicted to make room
    assert.equal(fakeStore.get('openstay:v1:expired-1'), undefined);
    // New item should be saved on retry
    assert.equal(fakeStore.get('openstay:v1:new-item'), '{"version":1,"cachedAt":' + now + ',"expiresAt":' + (now + 1000) + ',"data":"new"}');
  });
});

describe('browser-cache-logic key generators', () => {
  it('produces expected key prefixes and structures', () => {
    assert.equal(userProfileCacheKey('usr-1'), 'openstay:v1:user-profile:usr-1');
    assert.equal(userPrivateProfileCacheKey('usr-1'), 'openstay:v1:user-private:usr-1');
    assert.equal(hostProfileCacheKey('hst-1'), 'openstay:v1:host-profile:hst-1');
    assert.equal(hostConsentCacheKey('hst-1'), 'openstay:v1:host-consent:hst-1');
    assert.equal(stayDetailCacheKey('lst-100'), 'openstay:v1:stay-detail:lst-100');
    assert.equal(stayOwnListingCacheKey('lst-100'), 'openstay:v1:stay-own:lst-100');
    assert.equal(stayRequestCacheKey('req-50'), 'openstay:v1:stay-request:req-50');
    assert.equal(stayRequestCacheKey('req-50', 'usr-1'), 'openstay:v1:stay-request:usr-1:req-50');
    assert.equal(allStaySearchCachePrefix(), 'openstay:v1:stay-search:');
  });

  it('produces deterministic stay search keys regardless of filter key ordering', () => {
    const keyA = staySearchCacheKey({ city: 'Rome', guestCapacity: 2 }, 12, null);
    const keyB = staySearchCacheKey({ guestCapacity: 2, city: 'Rome' }, 12, null);
    assert.equal(keyA, keyB);
  });
});
