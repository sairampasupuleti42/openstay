import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isSafePublicText,
  publicTextScreeningMessage,
  screenPublicText,
} from '../src/hosting/public-text-screening.ts';

test('clearly detected contact and exact-location text is rejected', () => {
  for (const value of [
    'Email host@example.com to arrange a visit.',
    'Visit https://example.test before arrival.',
    'Call +1 (415) 555-0134 to arrange a visit.',
    'Meet at 40.748400, -73.985700.',
    'Visit 221B Baker Street when you arrive.',
  ]) {
    assert.equal(screenPublicText(value), 'clear-sensitive-information');
    assert.equal(isSafePublicText(value), false);
  }
});

test('uncertain phone-number matches are distinguishable from clear detections', () => {
  const result = 'The reference number is 9876543210.';
  assert.equal(screenPublicText(result), 'uncertain-match');
  assert.equal(isSafePublicText(result), false);
  const warning = publicTextScreeningMessage('uncertain-match');
  assert.match(warning, /may contain contact or exact-location information/i);
  assert.match(warning, /review it and remove anything private, then resubmit/i);
  assert.match(warning, /helps reduce exposure risk/i);
  assert.match(warning, /cannot guarantee privacy/i);
  assert.equal(warning.includes(result), false);
  assert.equal(
    screenPublicText('Phone 9876543210 for details.'),
    'clear-sensitive-information',
  );
});

test('ordinary dates, quantities, and descriptions remain allowed', () => {
  for (const value of [
    'Bookings are open from 2025-2026 for guests visiting the city.',
    'Available 2026-01-01 to 2026-12-31, with a bright room.',
    'Enjoy 24/7 access, with 2 bedrooms and space for 4 guests.',
    'A comfortable apartment with a kitchen, garden and a quiet workspace.',
  ]) {
    assert.equal(screenPublicText(value), 'safe', value);
    assert.equal(isSafePublicText(value), true, value);
  }
});
