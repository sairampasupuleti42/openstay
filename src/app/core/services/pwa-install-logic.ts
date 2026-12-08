export const DESKTOP_INSTALL_MIN_WIDTH = 1025;
export const INSTALL_BANNER_DISMISSED_STORAGE_KEY = 'openstay:install-banner-dismissed';

export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface DesktopInstallVisibilityInput {
  readonly isBrowser: boolean;
  readonly isDesktop: boolean;
  readonly isInstalled: boolean;
  readonly isDismissed: boolean;
  readonly hasDeferredPrompt: boolean;
}

export function isDesktopInstallViewport(viewportWidth: number): boolean {
  return Number.isFinite(viewportWidth) && viewportWidth >= DESKTOP_INSTALL_MIN_WIDTH;
}

export function isStandaloneDisplayMode(
  matchMediaStandalone: boolean,
  navigatorStandalone: boolean,
): boolean {
  return matchMediaStandalone || navigatorStandalone;
}

export function shouldShowDesktopInstallBanner(
  input: DesktopInstallVisibilityInput,
): boolean {
  return (
    input.isBrowser &&
    input.isDesktop &&
    !input.isInstalled &&
    !input.isDismissed &&
    input.hasDeferredPrompt
  );
}

export function getInstallOutcomeMessage(outcome: 'accepted' | 'dismissed'): string {
  return outcome === 'accepted'
    ? 'Openstay is being installed and added to your device home screen.'
    : 'Installation was canceled.';
}

export function getManualInstallMessage(): string {
  return 'Openstay is a Progressive Web App. Save it directly to your device home screen or app shelf from your browser menu (e.g. “Add to Home Screen” or “Install app”) for instant offline access—no app store download required!';
}
