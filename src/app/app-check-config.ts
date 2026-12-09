import { FirebaseApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { environment } from '../environments/environment';

export function initializeConfiguredAppCheck(app: FirebaseApp) {
  return initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(environment.appCheckSiteKey),
    isTokenAutoRefreshEnabled: true,
  });
}

export function assertAppCheckSiteKeyConfigured(
  useEmulators: boolean,
  siteKey: string,
  disableAppCheck = environment.disableAppCheck,
): void {
  if (disableAppCheck || useEmulators) return;
  if (
    !/^[A-Za-z0-9_-]{40}$/.test(siteKey)
    || /^([A-Za-z0-9_-])\1{39}$/.test(siteKey)
    || /^(?:placeholder|replace|your|example|test)[_-]/i.test(siteKey)
  ) {
    throw new Error(
      'Firebase App Check is required outside the emulator. Configure a valid recaptchaSiteKey before starting the client.',
    );
  }
}

export function initializeBrowserAppCheck(
  isBrowser: boolean,
  useEmulators: boolean,
  siteKey: string,
  initialize: () => void,
  checkConnection: () => void,
  disableAppCheck = environment.disableAppCheck,
): void {
  if (!isBrowser || useEmulators || disableAppCheck) return;
  assertAppCheckSiteKeyConfigured(useEmulators, siteKey, disableAppCheck);
  initialize();
  checkConnection();
}
