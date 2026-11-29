import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deriveConnectionState,
  getConnectivityBanner,
  getOfflineActionNotice,
  getUpdateBanner,
  shouldCheckForSwUpdate,
} from './network-status-logic';

test('deriveConnectionState distinguishes steady online, offline, and reconnected', () => {
  assert.equal(deriveConnectionState(true, false), 'online');
  assert.equal(deriveConnectionState(false, false), 'offline');
  assert.equal(deriveConnectionState(false, true), 'offline');
  assert.equal(deriveConnectionState(true, true), 'reconnected');
});

test('getConnectivityBanner returns offline guidance when offline and hides steady online', () => {
  assert.equal(getConnectivityBanner('online', false), null);

  const offline = getConnectivityBanner('offline', false);
  assert.ok(offline);
  assert.equal(offline?.tone, 'offline');
  assert.equal(offline?.badgeLabel, 'Offline');
  assert.equal(offline?.dismissible, false);
  assert.match(offline?.detail ?? '', /Cached pages and navigation remain available/);

  const offlinePwa = getConnectivityBanner('offline', false, true);
  assert.ok(offlinePwa);
  assert.equal(offlinePwa?.badgeLabel, 'Offline · PWA cache active');

  const reconnected = getConnectivityBanner('reconnected', false);
  assert.ok(reconnected);
  assert.equal(reconnected?.tone, 'reconnected');
  assert.equal(reconnected?.badgeLabel, 'Online');
  assert.equal(reconnected?.dismissible, true);

  assert.equal(getConnectivityBanner('reconnected', true), null);
});

test('getUpdateBanner prioritizes unrecoverable state over routine update ready', () => {
  assert.equal(getUpdateBanner(false, false), null);

  const ready = getUpdateBanner(true, false);
  assert.ok(ready);
  assert.equal(ready?.tone, 'update');
  assert.equal(ready?.actionLabel, 'Update & reload');

  const unrecoverable = getUpdateBanner(true, true);
  assert.ok(unrecoverable);
  assert.equal(unrecoverable?.tone, 'reload-required');
  assert.equal(unrecoverable?.actionLabel, 'Reload now');
});

test('shouldCheckForSwUpdate requires browser, enabled SW, and online connectivity', () => {
  assert.equal(shouldCheckForSwUpdate(true, true, true), true);
  assert.equal(shouldCheckForSwUpdate(false, true, true), false);
  assert.equal(shouldCheckForSwUpdate(true, false, true), false);
  assert.equal(shouldCheckForSwUpdate(true, true, false), false);
});

test('getOfflineActionNotice formats actionable offline copy', () => {
  assert.equal(
    getOfflineActionNotice('Openstay Guide'),
    'You appear to be offline. Openstay Guide needs an active connection, while cached pages remain available.',
  );
});
