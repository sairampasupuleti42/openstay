export const REMEMBERED_SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const BROWSER_SESSION_MAX_AGE_MS = 8 * 60 * 60 * 1000;

export type AuthPersistenceMode = 'browser-session' | 'remembered';

export interface AuthSessionMetadata {
  version: 1;
  uid: string;
  mode: AuthPersistenceMode;
  sessionId?: string;
  issuedAt: number;
  lastCheckedAt: number;
  expiresAt: number;
}

export function authSessionMetadataKey(uid: string, mode: AuthPersistenceMode): string {
  return `openstay:auth-session:${mode}:${encodeURIComponent(uid)}`;
}

export function createAuthSessionMetadata(
  uid: string,
  mode: AuthPersistenceMode,
  issuedAt: number,
  now: number,
  sessionId?: string,
): AuthSessionMetadata {
  const metadata: AuthSessionMetadata = {
    version: 1,
    uid,
    mode,
    issuedAt,
    lastCheckedAt: now,
    expiresAt: issuedAt + maxAgeFor(mode),
  };
  if (sessionId !== undefined) {
    metadata.sessionId = sessionId;
  }
  return metadata;
}

export function parseValidAuthSessionMetadata(
  value: unknown,
  uid: string,
  mode: AuthPersistenceMode,
  authTime: number,
  now: number,
  expectedSessionId?: string,
): AuthSessionMetadata | null {
  if (!isRecord(value)
    || value['version'] !== 1
    || value['uid'] !== uid
    || value['mode'] !== mode
    || (expectedSessionId !== undefined && value['sessionId'] !== expectedSessionId)
    || value['issuedAt'] !== authTime
    || value['expiresAt'] !== authTime + maxAgeFor(mode)
    || !isFiniteTimestamp(value['lastCheckedAt'])
    || !isFiniteTimestamp(value['expiresAt'])
    || !isFiniteTimestamp(authTime)
    || !isFiniteTimestamp(now)
    || now < authTime
    || now < value['lastCheckedAt']
    || now >= value['expiresAt']
    || value['lastCheckedAt'] < authTime) {
    return null;
  }
  return value as unknown as AuthSessionMetadata;
}

function maxAgeFor(mode: AuthPersistenceMode): number {
  return mode === 'remembered'
    ? REMEMBERED_SESSION_MAX_AGE_MS
    : BROWSER_SESSION_MAX_AGE_MS;
}

function isFiniteTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
