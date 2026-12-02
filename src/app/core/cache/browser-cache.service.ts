import { Injectable } from '@angular/core';
import {
  CacheStorageAdapter,
  InMemoryStorageAdapter,
  LocalStorageAdapter,
  TWO_DAYS_MS,
  clearCache,
  readCache,
  removeCache,
  removeCacheByPrefix,
  writeCache,
} from './browser-cache-logic';

@Injectable({ providedIn: 'root' })
export class BrowserCacheService {
  private readonly adapter: CacheStorageAdapter;

  constructor() {
    this.adapter = this.resolveStorageAdapter();
  }

  get<T>(key: string, forceRefresh = false): T | null {
    if (forceRefresh) return null;
    return readCache<T>(this.adapter, key);
  }

  set<T>(key: string, data: T, ttlMs: number = TWO_DAYS_MS): void {
    if (data === null || data === undefined) {
      this.remove(key);
      return;
    }
    writeCache(this.adapter, key, data, ttlMs);
  }

  remove(key: string): void {
    removeCache(this.adapter, key);
  }

  removeByPrefix(prefix: string): void {
    removeCacheByPrefix(this.adapter, prefix);
  }

  clear(): void {
    clearCache(this.adapter);
  }

  async getOrFetch<T>(
    key: string,
    fetcher: () => Promise<T>,
    options?: { ttlMs?: number; forceRefresh?: boolean },
  ): Promise<T> {
    const forceRefresh = options?.forceRefresh ?? false;
    const ttlMs = options?.ttlMs ?? TWO_DAYS_MS;

    if (!forceRefresh) {
      const cached = this.get<T>(key);
      if (cached !== null) {
        return cached;
      }
    }

    const fresh = await fetcher();
    if (fresh !== null && fresh !== undefined) {
      this.set(key, fresh, ttlMs);
    }
    return fresh;
  }

  private resolveStorageAdapter(): CacheStorageAdapter {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        const testKey = '__openstay_storage_probe__';
        window.localStorage.setItem(testKey, '1');
        window.localStorage.removeItem(testKey);
        return new LocalStorageAdapter(window.localStorage);
      } catch {
        // Fall back to in-memory if localStorage is disabled or throws SecurityError
      }
    }
    return new InMemoryStorageAdapter();
  }
}
