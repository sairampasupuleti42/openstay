import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PwaInstallService } from '../../../core/services/pwa-install.service';
import { InstallBanner } from './install-banner';

const originalMatchMediaDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia');

function mockDesktopMatchMedia(desktop: boolean, standalone = false) {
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

describe('InstallBanner', () => {
  beforeEach(async () => {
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

  it('stays hidden until the app is eligible for installation on desktop', async () => {
    mockDesktopMatchMedia(true, false);
    await TestBed.configureTestingModule({
      imports: [InstallBanner],
      providers: [provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();

    const fixture = TestBed.createComponent(InstallBanner);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.install-banner')).toBeNull();

    window.dispatchEvent(
      Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
        prompt: vi.fn().mockResolvedValue(undefined),
        userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
      }),
    );
    fixture.detectChanges();

    const banner = fixture.nativeElement.querySelector('.install-banner') as HTMLElement | null;
    expect(banner).toBeTruthy();
    expect(banner?.textContent).toContain('Install Openstay for desktop');
    expect(banner?.querySelector('.install-banner__cta')).toBeTruthy();
  });

  it('stays hidden on non-desktop viewports even when eligible', async () => {
    mockDesktopMatchMedia(false, false);
    await TestBed.configureTestingModule({
      imports: [InstallBanner],
      providers: [provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();

    const fixture = TestBed.createComponent(InstallBanner);
    fixture.detectChanges();

    window.dispatchEvent(
      Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
        prompt: vi.fn().mockResolvedValue(undefined),
        userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
      }),
    );
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.install-banner')).toBeNull();
  });

  it('triggers installation and hides banner when Install CTA or Not now is clicked', async () => {
    mockDesktopMatchMedia(true, false);
    await TestBed.configureTestingModule({
      imports: [InstallBanner],
      providers: [provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();

    const pwaInstall = TestBed.inject(PwaInstallService);
    const fixture = TestBed.createComponent(InstallBanner);
    fixture.detectChanges();

    const prompt = vi.fn().mockResolvedValue(undefined);
    window.dispatchEvent(
      Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
        prompt,
        userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
      }),
    );
    fixture.detectChanges();

    const gtagSpy = vi.fn();
    window.gtag = gtagSpy;
    try {
      (fixture.nativeElement.querySelector('.install-banner__cta') as HTMLButtonElement).click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(prompt).toHaveBeenCalledOnce();
      expect(pwaInstall.installMessage()).toContain('being installed');
      expect(fixture.nativeElement.querySelector('.install-banner')).toBeNull();
      expect(gtagSpy).toHaveBeenCalledWith('event', 'pwa_install_click', {
        surface: 'desktop_banner',
        eligible: true,
      });
    } finally {
      delete window.gtag;
    }
  });

  it('dismisses cleanly when Not now is clicked', async () => {
    mockDesktopMatchMedia(true, false);
    await TestBed.configureTestingModule({
      imports: [InstallBanner],
      providers: [provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();

    const fixture = TestBed.createComponent(InstallBanner);
    fixture.detectChanges();

    window.dispatchEvent(
      Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
        prompt: vi.fn().mockResolvedValue(undefined),
        userChoice: Promise.resolve({ outcome: 'dismissed' as const, platform: 'web' }),
      }),
    );
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.install-banner')).toBeTruthy();

    (fixture.nativeElement.querySelector('.install-banner__dismiss') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.install-banner')).toBeNull();
  });
});
