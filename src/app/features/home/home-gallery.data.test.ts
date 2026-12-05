import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CURATED_STAY_PLANNERS,
  DESTINATION_GALLERY_PHOTOS,
  HERO_BANNER_IMAGE,
  TRAVELER_EXPERIENCES,
  getVisibleWindow,
  wrapCarouselIndex,
} from './home-gallery.data';

test('wrapCarouselIndex wraps forward and backward across bounds', () => {
  assert.equal(wrapCarouselIndex(0, -1, 6), 5);
  assert.equal(wrapCarouselIndex(5, 1, 6), 0);
  assert.equal(wrapCarouselIndex(2, 2, 6), 4);
  assert.equal(wrapCarouselIndex(0, 1, 0), 0);
});

test('getVisibleWindow returns cyclic window of requested count', () => {
  const letters = ['A', 'B', 'C', 'D', 'E'];
  assert.deepEqual(getVisibleWindow(letters, 3, 4), ['D', 'E', 'A', 'B']);
  assert.deepEqual(getVisibleWindow(letters, 0, 10), ['A', 'B', 'C', 'D', 'E']);
  assert.deepEqual(getVisibleWindow([], 0, 4), []);
});

test('all nature media assets point to verified local generated assets', () => {
  assert.ok(HERO_BANNER_IMAGE.url.startsWith('/assets/images/'));
  assert.ok(CURATED_STAY_PLANNERS.length >= 4);
  assert.ok(DESTINATION_GALLERY_PHOTOS.length >= 4);
  assert.ok(TRAVELER_EXPERIENCES.length >= 3);

  for (const item of CURATED_STAY_PLANNERS) {
    assert.ok(item.imageUrl.startsWith('/assets/images/'));
    assert.ok(item.imageAlt.length > 10);
  }
  for (const photo of DESTINATION_GALLERY_PHOTOS) {
    assert.ok(photo.imageUrl.startsWith('/assets/images/'));
    assert.ok(photo.imageAlt.length > 10);
  }
});
