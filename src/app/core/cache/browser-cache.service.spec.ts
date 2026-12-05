import { TestBed } from '@angular/core/testing';
import { describe, expect, it, beforeEach } from 'vitest';
import { BrowserCacheService } from './browser-cache.service';
import { userProfileCacheKey, TWO_DAYS_MS } from './browser-cache-logic';

describe('BrowserCacheService', () => {
  let service: BrowserCacheService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [BrowserCacheService],
    });
    service = TestBed.inject(BrowserCacheService);
    service.clear();
  });

  it('stores and retrieves data with 2-day caching', () => {
    const key = userProfileCacheKey('test-user-1');
    expect(service.get(key)).toBeNull();

    service.set(key, { displayName: 'Taylor' });
    expect(service.get(key)).toEqual({ displayName: 'Taylor' });
  });

  it('bypasses cache when forceRefresh is true', () => {
    const key = userProfileCacheKey('test-user-2');
    service.set(key, { displayName: 'Jordan' });

    expect(service.get(key, false)).toEqual({ displayName: 'Jordan' });
    expect(service.get(key, true)).toBeNull();
  });

  it('fetches and caches on miss using getOrFetch', async () => {
    const key = userProfileCacheKey('test-user-3');
    let fetchCount = 0;
    const fetcher = async () => {
      fetchCount += 1;
      return { displayName: 'Alex', count: fetchCount };
    };

    // First call calls fetcher
    const first = await service.getOrFetch(key, fetcher);
    expect(first).toEqual({ displayName: 'Alex', count: 1 });
    expect(fetchCount).toBe(1);

    // Second call reads from cache without calling fetcher
    const second = await service.getOrFetch(key, fetcher);
    expect(second).toEqual({ displayName: 'Alex', count: 1 });
    expect(fetchCount).toBe(1);

    // Third call with forceRefresh bypasses cache and updates it
    const third = await service.getOrFetch(key, fetcher, { forceRefresh: true });
    expect(third).toEqual({ displayName: 'Alex', count: 2 });
    expect(fetchCount).toBe(2);
  });

  it('removes specific entries and entries by prefix', () => {
    service.set('openstay:v1:test:a', 'value-a');
    service.set('openstay:v1:test:b', 'value-b');
    service.set('openstay:v1:other:c', 'value-c');

    service.remove('openstay:v1:test:a');
    expect(service.get('openstay:v1:test:a')).toBeNull();
    expect(service.get('openstay:v1:test:b')).toBe('value-b');

    service.removeByPrefix('openstay:v1:test:');
    expect(service.get('openstay:v1:test:b')).toBeNull();
    expect(service.get('openstay:v1:other:c')).toBe('value-c');
  });

  it('clears only the selected identity cache and prevents pending fetches from repopulating it', async () => {
    const previousKey = userProfileCacheKey('user-a');
    const otherKey = userProfileCacheKey('user-ab');
    service.set(previousKey, { uid: 'user-a' });
    service.set(otherKey, { uid: 'user-ab' });
    service.set('unrelated_key', 'preserve');
    let finishFetch!: (value: { uid: string }) => void;
    const pending = service.getOrFetch(previousKey, () => new Promise((resolve) => {
      finishFetch = resolve;
    }), { forceRefresh: true });

    service.clearForIdentity('user-a');
    finishFetch({ uid: 'user-a' });

    await expect(pending).rejects.toThrow('CACHE_CONTEXT_CHANGED');
    expect(service.get(previousKey)).toBeNull();
    expect(service.get(otherKey)).toEqual({ uid: 'user-ab' });
    expect(service.get('unrelated_key')).toBe('preserve');
  });
});
