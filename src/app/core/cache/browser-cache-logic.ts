import { Timestamp } from 'firebase/firestore';

export const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000; // 172,800,000 ms (48 hours)
export const CACHE_PREFIX = 'openstay:v1:';
export const CACHE_VERSION = 1;

export const TIMESTAMP_TAG = '__openstay_ts__';
export const DATE_TAG = '__openstay_date__';

export interface CacheEnvelope<T> {
  version: number;
  cachedAt: number;
  expiresAt: number;
  data: T;
}

export interface CacheStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  getAllKeys(): string[];
}

export class InMemoryStorageAdapter implements CacheStorageAdapter {
  private readonly store = new Map<string, string>();

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  getAllKeys(): string[] {
    return Array.from(this.store.keys());
  }

  clear(): void {
    this.store.clear();
  }
}

export class LocalStorageAdapter implements CacheStorageAdapter {
  constructor(private readonly storage: Storage) {}

  getItem(key: string): string | null {
    try {
      return this.storage.getItem(key);
    } catch {
      return null;
    }
  }

  setItem(key: string, value: string): void {
    try {
      this.storage.setItem(key, value);
    } catch {
      // Handle QuotaExceededError: evict expired or oldest openstay entries
      this.evictToMakeSpace();
      try {
        this.storage.setItem(key, value);
      } catch {
        // Silently fail if storage is completely blocked
      }
    }
  }

  removeItem(key: string): void {
    try {
      this.storage.removeItem(key);
    } catch {
      // Ignore storage errors on remove
    }
  }

  getAllKeys(): string[] {
    const keys: string[] = [];
    try {
      for (let i = 0; i < this.storage.length; i += 1) {
        const k = this.storage.key(i);
        if (k !== null) keys.push(k);
      }
    } catch {
      // Ignore
    }
    return keys;
  }

  private evictToMakeSpace(): void {
    const openstayKeys = this.getAllKeys().filter((k) => k.startsWith(CACHE_PREFIX));
    const now = Date.now();
    const entries: { key: string; cachedAt: number; isExpired: boolean }[] = [];

    for (const key of openstayKeys) {
      const raw = this.getItem(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && 'expiresAt' in parsed) {
          const isExpired = now >= Number(parsed.expiresAt);
          entries.push({ key, cachedAt: Number(parsed.cachedAt) || 0, isExpired });
        } else {
          entries.push({ key, cachedAt: 0, isExpired: true });
        }
      } catch {
        entries.push({ key, cachedAt: 0, isExpired: true });
      }
    }

    // First remove all expired items
    const expired = entries.filter((e) => e.isExpired);
    for (const e of expired) {
      this.removeItem(e.key);
    }

    // If still have more than 30 items, remove oldest half
    const remaining = entries.filter((e) => !e.isExpired);
    if (remaining.length > 20) {
      remaining.sort((a, b) => a.cachedAt - b.cachedAt);
      const toRemove = remaining.slice(0, Math.ceil(remaining.length / 2));
      for (const item of toRemove) {
        this.removeItem(item.key);
      }
    }
  }
}

export type TimestampConstructor = {
  new (seconds: number, nanoseconds?: number): {
    seconds: number;
    nanoseconds: number;
    toDate(): Date;
    toMillis(): number;
  };
};

let customTimestampCtor: TimestampConstructor | null = null;

export function setCustomTimestampCtor(ctor: TimestampConstructor | null): void {
  customTimestampCtor = ctor;
}

export function isTimestampLike(
  val: unknown,
): val is { seconds: number; nanoseconds: number; toMillis?: () => number; toDate?: () => Date } {
  if (val === null || typeof val !== 'object') return false;
  if (val instanceof Timestamp) return true;
  if (customTimestampCtor && val instanceof customTimestampCtor) return true;
  const candidate = val as Record<string, unknown>;
  return (
    typeof candidate['seconds'] === 'number' &&
    typeof candidate['nanoseconds'] === 'number' &&
    (typeof candidate['toMillis'] === 'function' || typeof candidate['toDate'] === 'function')
  );
}

export function serializeValue(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (isTimestampLike(val)) {
    return {
      [TIMESTAMP_TAG]: true,
      seconds: val.seconds,
      nanoseconds: val.nanoseconds,
    };
  }
  if (val instanceof Date) {
    return {
      [DATE_TAG]: true,
      iso: val.toISOString(),
    };
  }
  if (Array.isArray(val)) {
    return val.map(serializeValue);
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = serializeValue(v);
    }
    return out;
  }
  return val;
}

export function deserializeValue(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) {
    return val.map(deserializeValue);
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (
      obj[TIMESTAMP_TAG] === true &&
      typeof obj['seconds'] === 'number' &&
      typeof obj['nanoseconds'] === 'number'
    ) {
      const Ctor = customTimestampCtor ?? Timestamp;
      return new Ctor(obj['seconds'], obj['nanoseconds']);
    }
    if (obj[DATE_TAG] === true && typeof obj['iso'] === 'string') {
      return new Date(obj['iso']);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = deserializeValue(v);
    }
    return out;
  }
  return val;
}

export function createCacheEnvelope<T>(
  data: T,
  ttlMs = TWO_DAYS_MS,
  now = Date.now(),
): CacheEnvelope<T> {
  return {
    version: CACHE_VERSION,
    cachedAt: now,
    expiresAt: now + ttlMs,
    data,
  };
}

export function isCacheEnvelopeValid<T>(
  envelope: CacheEnvelope<T> | null | undefined,
  now = Date.now(),
): boolean {
  if (!envelope || typeof envelope !== 'object') return false;
  if (envelope.version !== CACHE_VERSION) return false;
  if (typeof envelope.expiresAt !== 'number') return false;
  return now < envelope.expiresAt;
}

export function serializeCacheEnvelope<T>(envelope: CacheEnvelope<T>): string {
  const prepared = {
    ...envelope,
    data: serializeValue(envelope.data),
  };
  return JSON.stringify(prepared);
}

export function deserializeCacheEnvelope<T>(raw: string): CacheEnvelope<T> | null {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.version !== CACHE_VERSION) return null;
    return {
      version: parsed.version,
      cachedAt: Number(parsed.cachedAt),
      expiresAt: Number(parsed.expiresAt),
      data: deserializeValue(parsed.data) as T,
    };
  } catch {
    return null;
  }
}

export function readCache<T>(
  storage: CacheStorageAdapter,
  key: string,
  now = Date.now(),
): T | null {
  const raw = storage.getItem(key);
  if (!raw) return null;
  const envelope = deserializeCacheEnvelope<T>(raw);
  if (!envelope || !isCacheEnvelopeValid(envelope, now)) {
    storage.removeItem(key);
    return null;
  }
  return envelope.data;
}

export function writeCache<T>(
  storage: CacheStorageAdapter,
  key: string,
  data: T,
  ttlMs = TWO_DAYS_MS,
  now = Date.now(),
): boolean {
  try {
    const envelope = createCacheEnvelope(data, ttlMs, now);
    const serialized = serializeCacheEnvelope(envelope);
    storage.setItem(key, serialized);
    return true;
  } catch {
    return false;
  }
}

export function removeCache(storage: CacheStorageAdapter, key: string): void {
  storage.removeItem(key);
}

export function removeCacheByPrefix(storage: CacheStorageAdapter, prefix: string): void {
  const keys = storage.getAllKeys();
  for (const key of keys) {
    if (key.startsWith(prefix)) {
      storage.removeItem(key);
    }
  }
}

export function clearCache(storage: CacheStorageAdapter): void {
  removeCacheByPrefix(storage, CACHE_PREFIX);
}

// -------------------------------------------------------------
// Cache Key Builders for Profile and Stay Data
// -------------------------------------------------------------

export function userProfileCacheKey(uid: string): string {
  return `${CACHE_PREFIX}user-profile:${uid}`;
}

export function userPrivateProfileCacheKey(uid: string): string {
  return `${CACHE_PREFIX}user-private:${uid}`;
}

export function hostProfileCacheKey(uid: string): string {
  return `${CACHE_PREFIX}host-profile:${uid}`;
}

export function hostConsentCacheKey(uid: string): string {
  return `${CACHE_PREFIX}host-consent:${uid}`;
}

export function stayDetailCachePrefix(): string {
  return `${CACHE_PREFIX}stay-detail:`;
}

export function stayDetailCacheKey(listingId: string): string {
  return `${stayDetailCachePrefix()}${listingId}`;
}

export function stayOwnListingCacheKey(listingId: string): string {
  return `${CACHE_PREFIX}stay-own:${listingId}`;
}

export function stayRequestCacheKey(requestId: string, uid?: string | null): string {
  const normalizedUid = uid?.trim();
  return normalizedUid
    ? `${CACHE_PREFIX}stay-request:${normalizedUid}:${requestId}`
    : `${CACHE_PREFIX}stay-request:${requestId}`;
}

export function allStaySearchCachePrefix(): string {
  return `${CACHE_PREFIX}stay-search:`;
}

export function staySearchCacheKey(
  filters: unknown,
  pageSize: number,
  cursor: string | null,
): string {
  const normalized = stableStringify({ filters, pageSize, cursor });
  return `${allStaySearchCachePrefix()}${normalized}`;
}

function stableStringify(obj: unknown): string {
  if (obj === null || typeof obj !== 'object') return String(obj);
  if (Array.isArray(obj)) return `[${obj.map(stableStringify).join(',')}]`;
  const entries = Object.entries(obj as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}
