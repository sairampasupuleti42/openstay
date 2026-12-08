import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DESKTOP_INSTALL_MIN_WIDTH,
  getInstallOutcomeMessage,
  getManualInstallMessage,
  isDesktopInstallViewport,
  isStandaloneDisplayMode,
  shouldShowDesktopInstallBanner,
} from './pwa-install-logic';

test('desktop viewport threshold matches 1025px and above', () => {
  assert.equal(isDesktopInstallViewport(1440), true);
  assert.equal(isDesktopInstallViewport(DESKTOP_INSTALL_MIN_WIDTH), true);
  assert.equal(isDesktopInstallViewport(1024), false);
  assert.equal(isDesktopInstallViewport(390), false);
  assert.equal(isDesktopInstallViewport(Number.NaN), false);
});

test('standalone display detection handles browser matchMedia and Safari standalone flag', () => {
  assert.equal(isStandaloneDisplayMode(true, false), true);
  assert.equal(isStandaloneDisplayMode(false, true), true);
  assert.equal(isStandaloneDisplayMode(false, false), false);
});

test('desktop install banner appears only when running on desktop browser with deferred prompt and not installed/dismissed', () => {
  assert.equal(
    shouldShowDesktopInstallBanner({
      isBrowser: true,
      isDesktop: true,
      isInstalled: false,
      isDismissed: false,
      hasDeferredPrompt: true,
    }),
    true,
  );

  assert.equal(
    shouldShowDesktopInstallBanner({
      isBrowser: false,
      isDesktop: true,
      isInstalled: false,
      isDismissed: false,
      hasDeferredPrompt: true,
    }),
    false,
  );

  assert.equal(
    shouldShowDesktopInstallBanner({
      isBrowser: true,
      isDesktop: false,
      isInstalled: false,
      isDismissed: false,
      hasDeferredPrompt: true,
    }),
    false,
  );

  assert.equal(
    shouldShowDesktopInstallBanner({
      isBrowser: true,
      isDesktop: true,
      isInstalled: true,
      isDismissed: false,
      hasDeferredPrompt: true,
    }),
    false,
  );

  assert.equal(
    shouldShowDesktopInstallBanner({
      isBrowser: true,
      isDesktop: true,
      isInstalled: false,
      isDismissed: true,
      hasDeferredPrompt: true,
    }),
    false,
  );

  assert.equal(
    shouldShowDesktopInstallBanner({
      isBrowser: true,
      isDesktop: true,
      isInstalled: false,
      isDismissed: false,
      hasDeferredPrompt: false,
    }),
    false,
  );
});

test('install outcome and manual fallback messages describe expected states', () => {
  assert.match(getInstallOutcomeMessage('accepted'), /being installed/i);
  assert.match(getInstallOutcomeMessage('dismissed'), /canceled/i);
  assert.match(getManualInstallMessage(), /Add to Home Screen/i);
});
