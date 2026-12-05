import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isArrivalDateEligible,
  isCalendarDate,
} from '../src/hosting/date-policy.ts';

test('arrival eligibility uses the UTC calendar boundary', () => {
  const midnightUtc = Date.parse('2026-03-10T00:00:00.000Z');
  assert.equal(isArrivalDateEligible('2026-03-08', midnightUtc - 1), false);
  assert.equal(isArrivalDateEligible('2026-03-09', midnightUtc - 1), true);
  assert.equal(isArrivalDateEligible('2026-03-09', midnightUtc), false);
  assert.equal(isArrivalDateEligible('2026-03-10', midnightUtc), true);
  assert.equal(isArrivalDateEligible('2026-03-11', midnightUtc), true);
});

test('different member timezones cannot alter server arrival eligibility', () => {
  const nowMillis = Date.parse('2026-03-10T00:30:00.000Z');
  const now = new Date(nowMillis);
  const honoluluDate = now.toLocaleDateString('en-CA', { timeZone: 'Pacific/Honolulu' });
  const aucklandDate = now.toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' });
  assert.notEqual(honoluluDate, aucklandDate);
  assert.equal(isArrivalDateEligible('2026-03-09', nowMillis), false);
  assert.equal(isArrivalDateEligible('2026-03-10', nowMillis), true);
});

test('date-only inputs must be valid calendar dates', () => {
  assert.equal(isCalendarDate('2026-02-28'), true);
  assert.equal(isCalendarDate('2026-02-30'), false);
  assert.equal(isCalendarDate('2026-2-03'), false);
  assert.equal(isArrivalDateEligible('2026-03-10', Number.NaN), false);
});
