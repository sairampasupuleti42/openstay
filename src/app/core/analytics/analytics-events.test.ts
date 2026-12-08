import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAnalyticsEvent, sanitizeAnalyticsParams } from './analytics-events';

test('buildAnalyticsEvent formats sign_up_success and pwa_install_click with clean params', () => {
  assert.deepEqual(buildAnalyticsEvent('sign_up_success', { method: 'password' }), {
    name: 'sign_up_success',
    params: { method: 'password' },
  });

  assert.deepEqual(
    buildAnalyticsEvent('pwa_install_click', { surface: 'desktop_banner', eligible: true }),
    {
      name: 'pwa_install_click',
      params: { surface: 'desktop_banner', eligible: true },
    },
  );
});

test('sanitizeAnalyticsParams strips PII keys, email-like values, and non-primitive fields', () => {
  const sanitized = sanitizeAnalyticsParams({
    method: 'google',
    eligible: false,
    attempt: 2,
    email: 'traveler@example.com',
    uid: 'user-123',
    userId: 'user-123',
    displayName: 'Alex Host',
    username: 'alexhost',
    token: 'secret-jwt',
    password: 'hunter2',
    phoneNumber: '+15550101',
    introductoryMessage: 'Hello host!',
    surface: 'member@example.com',
    nested: { a: 1 },
    badNumber: Number.NaN,
    empty: '   ',
  });

  assert.deepEqual(sanitized, {
    method: 'google',
    eligible: false,
    attempt: 2,
  });
});

test('sanitizeAnalyticsParams truncates overly long string values and rejects invalid keys', () => {
  const sanitized = sanitizeAnalyticsParams({
    surface: ` ${'x'.repeat(140)} `,
    'Invalid Key!': 'ignored',
  });

  assert.deepEqual(sanitized, {
    surface: 'x'.repeat(100),
  });
});
