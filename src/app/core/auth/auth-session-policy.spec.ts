import { describe, expect, it } from 'vitest';
import {
  BROWSER_SESSION_MAX_AGE_MS,
  REMEMBERED_SESSION_MAX_AGE_MS,
  createAuthSessionMetadata,
  parseValidAuthSessionMetadata,
} from './auth-session-policy';

describe('auth session policy', () => {
  it('sets fixed 8-hour browser and 30-day remembered deadlines from Firebase auth time', () => {
    const issuedAt = Date.UTC(2026, 0, 1);
    const now = issuedAt + 1_000;

    const browserSession = createAuthSessionMetadata(
      'member-1',
      'browser-session',
      issuedAt,
      now,
    );
    const remembered = createAuthSessionMetadata('member-1', 'remembered', issuedAt, now);

    expect(browserSession.expiresAt - issuedAt).toBe(BROWSER_SESSION_MAX_AGE_MS);
    expect(remembered.expiresAt - issuedAt).toBe(REMEMBERED_SESSION_MAX_AGE_MS);
    expect(remembered.lastCheckedAt).toBe(now);
  });

  it('rejects expired, malformed, mismatched and clock-reversed session metadata', () => {
    const issuedAt = Date.UTC(2026, 0, 1);
    const metadata = createAuthSessionMetadata('member-1', 'browser-session', issuedAt, issuedAt);

    expect(parseValidAuthSessionMetadata(
      metadata,
      'member-1',
      'browser-session',
      issuedAt,
      metadata.expiresAt,
    )).toBeNull();
    expect(parseValidAuthSessionMetadata(
      metadata,
      'member-2',
      'browser-session',
      issuedAt,
      issuedAt + 1_000,
    )).toBeNull();
    expect(parseValidAuthSessionMetadata(
      metadata,
      'member-1',
      'browser-session',
      issuedAt,
      issuedAt - 1,
    )).toBeNull();
    expect(parseValidAuthSessionMetadata(
      { ...metadata, expiresAt: metadata.expiresAt + 1 },
      'member-1',
      'browser-session',
      issuedAt,
      issuedAt + 1_000,
    )).toBeNull();
    expect(parseValidAuthSessionMetadata(
      { ...metadata, lastCheckedAt: issuedAt + 2_000 },
      'member-1',
      'browser-session',
      issuedAt,
      issuedAt + 1_000,
    )).toBeNull();
  });
});
