import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHomeExploreQueryParams,
  calculateStayNights,
  formatDisplayLabel,
  formatStayDateRange,
  getAmenityIcon,
  getRequestProgressStep,
  getScenicImageForListing,
  SCENIC_NATURE_IMAGES,
} from './stay-ui-helpers';

test('getScenicImageForListing deterministically picks from verified local images', () => {
  const first = getScenicImageForListing('listing-abc');
  const second = getScenicImageForListing('listing-abc');
  assert.equal(first, second);
  assert.ok(SCENIC_NATURE_IMAGES.includes(first as (typeof SCENIC_NATURE_IMAGES)[number]));
});

test('calculateStayNights validates ISO dates and computes positive night counts', () => {
  assert.equal(calculateStayNights('2030-01-10', '2030-01-15'), 5);
  assert.equal(calculateStayNights('2030-01-10', '2030-01-11'), 1);
  assert.equal(calculateStayNights('2030-01-10', '2030-01-10'), null);
  assert.equal(calculateStayNights('2030-01-15', '2030-01-10'), null);
  assert.equal(calculateStayNights('2030-02-30', '2030-03-02'), null);
  assert.equal(calculateStayNights('', '2030-01-15'), null);
});

test('formatStayDateRange renders human summary or prompt', () => {
  assert.equal(formatStayDateRange('2030-01-10', '2030-01-15'), 'Jan 10 – Jan 15 · 5 nights');
  assert.equal(formatStayDateRange('2030-01-10', '2030-01-11'), 'Jan 10 – Jan 11 · 1 night');
  assert.equal(formatStayDateRange('', ''), 'Select arrival & checkout dates');
});

test('getAmenityIcon maps known amenities and falls back cleanly', () => {
  assert.equal(getAmenityIcon('wifi'), 'wifi');
  assert.equal(getAmenityIcon('Free Parking'), 'local_parking');
  assert.equal(getAmenityIcon('air-conditioning'), 'ac_unit');
  assert.equal(getAmenityIcon('unknown_perk'), 'check_circle');
});

test('formatDisplayLabel formats accommodation and amenity labels', () => {
  assert.equal(formatDisplayLabel('private_room'), 'Private room');
  assert.equal(formatDisplayLabel('wifi'), 'Wi-Fi');
  assert.equal(formatDisplayLabel(''), '');
});

test('buildHomeExploreQueryParams omits empty and zero defaults', () => {
  assert.deepEqual(
    buildHomeExploreQueryParams({ destination: ' Lisbon ', accommodationType: '', minimumGuests: 0 }),
    { destination: 'Lisbon' },
  );
  assert.deepEqual(
    buildHomeExploreQueryParams({ destination: 'Kyoto', accommodationType: 'entire_home', minimumGuests: 3 }),
    { destination: 'Kyoto', accommodationType: 'entire_home', minimumGuests: 3 },
  );
  assert.deepEqual(
    buildHomeExploreQueryParams({ destination: '  ', accommodationType: '', minimumGuests: 0 }),
    {},
  );
});

test('getRequestProgressStep reflects active journey phase', () => {
  assert.equal(
    getRequestProgressStep({
      hasListing: false,
      startDate: '',
      endDate: '',
      guestCount: 1,
      introductoryMessage: '',
      requestId: '',
    }),
    1,
  );
  assert.equal(
    getRequestProgressStep({
      hasListing: true,
      startDate: '',
      endDate: '',
      guestCount: 2,
      introductoryMessage: '',
      requestId: '',
    }),
    2,
  );
  assert.equal(
    getRequestProgressStep({
      hasListing: true,
      startDate: '2030-01-10',
      endDate: '2030-01-15',
      guestCount: 2,
      introductoryMessage: '',
      requestId: '',
    }),
    3,
  );
  assert.equal(
    getRequestProgressStep({
      hasListing: true,
      startDate: '2030-01-10',
      endDate: '2030-01-15',
      guestCount: 2,
      introductoryMessage: 'Hello',
      requestId: 'req-123',
    }),
    4,
  );
});
