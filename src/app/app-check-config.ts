export function assertAppCheckSiteKeyConfigured(
  useEmulators: boolean,
  siteKey: string,
): void {
  if (!useEmulators && !siteKey.trim()) {
    throw new Error(
      'Firebase App Check is required for callable Functions outside the emulator. Configure recaptchaSiteKey before starting the client.',
    );
  }
}
