import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INSTALL_BANNER_DISMISSED_STORAGE_KEY } from './pwa-install-logic';
import { PwaInstallService } from './pwa-install.service';

const originalMatchMediaDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia');

function mockMatchMedia(desktop: boolean, standalone = false) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn((query: string) => ({
      matches:
        query.includes('min-width')
          ? desktop
          : query.includes('standalone')
            ? standalone
            : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe('PwaInstallService', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  afterEach(() => {
    if (originalMatchMediaDescriptor) {
      Object.defineProperty(window, 'matchMedia', originalMatchMediaDescriptor);
    } else {
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('shows desktop banner when beforeinstallprompt fires on desktop browser', () => {
    mockMatchMedia(true, false);
    const service = TestBed.inject(PwaInstallService);

    expect(service.showDesktopBanner()).toBe(false);

    const promptEvent = Object.assign(
      new Event('beforeinstallprompt', { cancelable: true }),
      {
        prompt: vi.fn().mockResolvedValue(undefined),
        userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
      },
    );
    window.dispatchEvent(promptEvent);

    expect(promptEvent.defaultPrevented).toBe(true);
    expect(service.isEligible()).toBe(true);
    expect(service.showDesktopBanner()).toBe(true);
  });

  it('hides desktop banner on mobile viewports even when beforeinstallprompt fires', () => {
    mockMatchMedia(false, false);
    const service = TestBed.inject(PwaInstallService);

    const promptEvent = Object.assign(
      new Event('beforeinstallprompt', { cancelable: true }),
      {
        prompt: vi.fn().mockResolvedValue(undefined),
        userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
      },
    );
    window.dispatchEvent(promptEvent);

    expect(service.isEligible()).toBe(true);
    expect(service.showDesktopBanner()).toBe(false);
  });

  it('prompts install and marks app installed on appinstalled event', async () => {
    mockMatchMedia(true, false);
    const service = TestBed.inject(PwaInstallService);
    const prompt = vi.fn().mockResolvedValue(undefined);
    window.dispatchEvent(
      Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
        prompt,
        userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
      }),
    );

    const outcome = await service.promptInstall();

    expect(outcome).toBe('accepted');
    expect(prompt).toHaveBeenCalledOnce();
    expect(service.installMessage()).toContain('being installed');
    expect(service.showDesktopBanner()).toBe(false);

    window.dispatchEvent(new Event('appinstalled'));
    expect(service.isInstalled()).toBe(true);
    expect(service.installMessage()).toBe('Openstay is installed.');
  });

  it('persists dismissal for the current session', () => {
    mockMatchMedia(true, false);
    const service = TestBed.inject(PwaInstallService);
    window.dispatchEvent(
      Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
        prompt: vi.fn().mockResolvedValue(undefined),
        userChoice: Promise.resolve({ outcome: 'dismissed' as const, platform: 'web' }),
      }),
    );

    expect(service.showDesktopBanner()).toBe(true);
    service.dismissBanner();

    expect(service.showDesktopBanner()).toBe(false);
    expect(sessionStorage.getItem(INSTALL_BANNER_DISMISSED_STORAGE_KEY)).toBe('1');
  });

  it('tracks install click, outcome, dismiss, and appinstalled events via window.gtag', async () => {
    const gtagSpy = vi.fn();
    window.gtag = gtagSpy;
    mockMatchMedia(true, false);
    const service = TestBed.inject(PwaInstallService);

    await service.promptInstall('nav_menu');
    expect(gtagSpy).toHaveBeenCalledWith('event', 'pwa_install_click', {
      surface: 'nav_menu',
      eligible: false,
    });
    expect(gtagSpy).toHaveBeenCalledWith('event', 'pwa_install_outcome', {
      surface: 'nav_menu',
      outcome: 'unavailable',
    });

    gtagSpy.mockClear();
    window.dispatchEvent(
      Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
        prompt: vi.fn().mockResolvedValue(undefined),
        userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
      }),
    );

    await service.promptInstall('desktop_banner');
    expect(gtagSpy).toHaveBeenCalledWith('event', 'pwa_install_click', {
      surface: 'desktop_banner',
      eligible: true,
    });
    expect(gtagSpy).toHaveBeenCalledWith('event', 'pwa_install_outcome', {
      surface: 'desktop_banner',
      outcome: 'accepted',
    });

    service.dismissBanner();
    expect(gtagSpy).toHaveBeenCalledWith('event', 'pwa_install_dismiss', {
      surface: 'desktop_banner',
    });

    window.dispatchEvent(new Event('appinstalled'));
    expect(gtagSpy).toHaveBeenCalledWith('event', 'pwa_installed', {});
    delete window.gtag;
  });
});
