import { isPlatformBrowser } from '@angular/common';
import {
  DestroyRef,
  Injectable,
  PLATFORM_ID,
  computed,
  inject,
  signal,
} from '@angular/core';
import {
  BeforeInstallPromptEvent,
  DESKTOP_INSTALL_MIN_WIDTH,
  INSTALL_BANNER_DISMISSED_STORAGE_KEY,
  getInstallOutcomeMessage,
  getManualInstallMessage,
  isDesktopInstallViewport,
  isStandaloneDisplayMode,
  shouldShowDesktopInstallBanner,
} from './pwa-install-logic';

import { AnalyticsService } from '../analytics/analytics.service';
import { PwaInstallSurface } from '../analytics/analytics-events';

export type InstallPromptResult = 'accepted' | 'dismissed' | 'unavailable' | 'error';

@Injectable({ providedIn: 'root' })
export class PwaInstallService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly destroyRef = inject(DestroyRef);
  private readonly analytics = inject(AnalyticsService, { optional: true });
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  readonly isInstalled = signal(this.readInitialInstalledState());
  readonly isDesktop = signal(this.readInitialDesktopState());
  readonly isDismissed = signal(this.readInitialDismissedState());
  readonly deferredPrompt = signal<BeforeInstallPromptEvent | null>(null);
  readonly isPrompting = signal(false);
  readonly installMessage = signal('');

  readonly isEligible = computed(
    () => Boolean(this.deferredPrompt()) && !this.isInstalled(),
  );

  readonly showDesktopBanner = computed(() =>
    shouldShowDesktopInstallBanner({
      isBrowser: this.isBrowser,
      isDesktop: this.isDesktop(),
      isInstalled: this.isInstalled(),
      isDismissed: this.isDismissed(),
      hasDeferredPrompt: Boolean(this.deferredPrompt()),
    }),
  );

  constructor() {
    if (!this.isBrowser || typeof window === 'undefined') {
      return;
    }

    const handleBeforeInstallPrompt = (event: Event) => {
      if (this.isInstalled()) {
        return;
      }
      event.preventDefault();
      this.deferredPrompt.set(event as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      this.deferredPrompt.set(null);
      this.isInstalled.set(true);
      this.installMessage.set('Openstay is installed.');
      this.analytics?.trackEvent('pwa_installed');
    };

    const handleViewportUpdate = () => {
      this.isDesktop.set(this.readInitialDesktopState());
    };

    const desktopMedia =
      typeof window.matchMedia === 'function'
        ? window.matchMedia(`(min-width: ${DESKTOP_INSTALL_MIN_WIDTH}px)`)
        : null;
    const standaloneMedia =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)')
        : null;

    const handleDesktopMediaChange = (event: MediaQueryListEvent) => {
      this.isDesktop.set(event.matches);
    };
    const handleStandaloneChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        this.deferredPrompt.set(null);
        this.isInstalled.set(true);
      }
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('resize', handleViewportUpdate);
    desktopMedia?.addEventListener?.('change', handleDesktopMediaChange);
    standaloneMedia?.addEventListener?.('change', handleStandaloneChange);

    this.destroyRef.onDestroy(() => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('resize', handleViewportUpdate);
      desktopMedia?.removeEventListener?.('change', handleDesktopMediaChange);
      standaloneMedia?.removeEventListener?.('change', handleStandaloneChange);
    });
  }

  async promptInstall(surface: PwaInstallSurface = 'unknown'): Promise<InstallPromptResult> {
    const prompt = this.deferredPrompt();
    const eligible = Boolean(prompt) && !this.isPrompting();
    this.analytics?.trackEvent('pwa_install_click', { surface, eligible });

    if (this.isPrompting()) {
      this.analytics?.trackEvent('pwa_install_outcome', { surface, outcome: 'unavailable' });
      return 'unavailable';
    }

    this.installMessage.set('');
    if (!prompt) {
      this.installMessage.set(getManualInstallMessage());
      this.analytics?.trackEvent('pwa_install_outcome', { surface, outcome: 'unavailable' });
      return 'unavailable';
    }

    this.deferredPrompt.set(null);
    this.isPrompting.set(true);
    try {
      await prompt.prompt();
      const { outcome } = await prompt.userChoice;
      this.installMessage.set(getInstallOutcomeMessage(outcome));
      this.analytics?.trackEvent('pwa_install_outcome', { surface, outcome });
      return outcome;
    } catch (error) {
      console.error('Could not open the Openstay installation prompt.', error);
      this.installMessage.set(
        'Openstay could not be installed automatically. Use your browser menu to select “Add to Home Screen” or “Install app”.',
      );
      this.analytics?.trackEvent('pwa_install_outcome', { surface, outcome: 'error' });
      return 'error';
    } finally {
      this.isPrompting.set(false);
    }
  }

  dismissBanner(): void {
    this.isDismissed.set(true);
    this.analytics?.trackEvent('pwa_install_dismiss', { surface: 'desktop_banner' });
    if (!this.isBrowser || typeof sessionStorage === 'undefined') {
      return;
    }
    try {
      sessionStorage.setItem(INSTALL_BANNER_DISMISSED_STORAGE_KEY, '1');
    } catch {
      // Ignore storage failures in restricted browsing contexts.
    }
  }

  clearMessage(): void {
    this.installMessage.set('');
  }

  private readInitialInstalledState(): boolean {
    if (!this.isBrowser) {
      return false;
    }
    const matchMediaStandalone =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches;
    const navigatorStandalone =
      typeof navigator !== 'undefined' &&
      'standalone' in navigator &&
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    return isStandaloneDisplayMode(matchMediaStandalone, navigatorStandalone);
  }

  private readInitialDesktopState(): boolean {
    if (!this.isBrowser || typeof window === 'undefined') {
      return false;
    }
    if (typeof window.matchMedia === 'function') {
      const desktopQuery = window.matchMedia(`(min-width: ${DESKTOP_INSTALL_MIN_WIDTH}px)`);
      if (typeof desktopQuery?.matches === 'boolean') {
        return desktopQuery.matches;
      }
    }
    return isDesktopInstallViewport(window.innerWidth);
  }

  private readInitialDismissedState(): boolean {
    if (!this.isBrowser || typeof sessionStorage === 'undefined') {
      return false;
    }
    try {
      return sessionStorage.getItem(INSTALL_BANNER_DISMISSED_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }
}
