import { describe, expect, it } from 'vitest';
import { assertAppCheckSiteKeyConfigured } from './app-check-config';

describe('assertAppCheckSiteKeyConfigured', () => {
  it('rejects a missing site key when callable App Check enforcement is active', () => {
    expect(() => assertAppCheckSiteKeyConfigured(false, '  ')).toThrow(
      'Firebase App Check is required for callable Functions outside the emulator',
    );
  });

  it('allows configured site keys and emulator use without a site key', () => {
    expect(() => assertAppCheckSiteKeyConfigured(false, 'recaptcha-site-key')).not.toThrow();
    expect(() => assertAppCheckSiteKeyConfigured(true, '')).not.toThrow();
  });
});
