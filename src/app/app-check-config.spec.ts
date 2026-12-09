import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import { CustomProvider, getToken, initializeAppCheck } from 'firebase/app-check';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { assertAppCheckSiteKeyConfigured, initializeBrowserAppCheck } from './app-check-config';
import { environment } from '../environments/environment';

const validKey = 'aB3_-'.repeat(8);

describe('assertAppCheckSiteKeyConfigured', () => {
  beforeEach(() => {
    environment.disableAppCheck = false;
  });

  it('rejects missing, placeholder and structurally invalid keys outside the emulator', () => {
    for (const key of ['', '  ', 'recaptcha-site-key', 'X'.repeat(40),
      `your_${'a'.repeat(35)}`, `${validKey} `, `${validKey.slice(0, 39)}!`]) {
      expect(() => assertAppCheckSiteKeyConfigured(false, key)).toThrow(
        'Firebase App Check is required outside the emulator',
      );
    }
  });

  it('allows structurally valid keys and emulator use without a key', () => {
    expect(() => assertAppCheckSiteKeyConfigured(false, validKey)).not.toThrow();
    expect(() => assertAppCheckSiteKeyConfigured(true, '')).not.toThrow();
  });

  it('allows missing keys when App Check is disabled', () => {
    expect(() => assertAppCheckSiteKeyConfigured(false, '', true)).not.toThrow();
    environment.disableAppCheck = true;
    expect(() => assertAppCheckSiteKeyConfigured(false, '')).not.toThrow();
  });
});

describe('initializeBrowserAppCheck', () => {
  beforeEach(() => {
    environment.disableAppCheck = false;
  });

  it('initializes App Check before starting the Firestore connection check', () => {
    const calls: string[] = [];
    initializeBrowserAppCheck(true, false, validKey,
      () => calls.push('app-check'), () => calls.push('firestore'));
    expect(calls).toEqual(['app-check', 'firestore']);
  });

  it('attaches a prefetched App Check token to the first callable request', async () => {
    const app = initializeApp({ projectId: 'demo-openstay', apiKey: 'test-key', appId: 'test-app' }, 'app-check-test');
    const appCheck = initializeAppCheck(app, {
      provider: new CustomProvider({
        getToken: async () => ({ token: 'test-app-check-token', expireTimeMillis: Date.now() + 60_000 }),
      }),
      isTokenAutoRefreshEnabled: false,
    });
    const functions = getFunctions(app, 'us-central1');
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ result: { ok: true } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetch);
    try {
      await getToken(appCheck);
      await httpsCallable(functions, 'signInWithPasswordSession')({});
      expect(fetch).toHaveBeenCalledOnce();
      expect(fetch.mock.calls[0][1].headers).toMatchObject({ 'X-Firebase-AppCheck': 'test-app-check-token' });
    } finally {
      vi.unstubAllGlobals();
      await deleteApp(app);
    }
  });

  it('does not start the connection check when validation or initialization fails', () => {
    const check = vi.fn();
    const initialize = vi.fn(() => { throw new Error('initialization failed'); });
    expect(() => initializeBrowserAppCheck(true, false, '', initialize, check)).toThrow();
    expect(initialize).not.toHaveBeenCalled();
    expect(() => initializeBrowserAppCheck(true, false, validKey, initialize, check))
      .toThrow('initialization failed');
    expect(check).not.toHaveBeenCalled();
  });

  it('does not initialize App Check or probe Firestore on the server or in emulator mode', () => {
    const initialize = vi.fn();
    const check = vi.fn();
    initializeBrowserAppCheck(false, false, '', initialize, check);
    initializeBrowserAppCheck(true, true, '', initialize, check);
    expect(initialize).not.toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
  });

  it('does not initialize App Check when disableAppCheck is true', () => {
    const initialize = vi.fn();
    const check = vi.fn();
    initializeBrowserAppCheck(true, false, validKey, initialize, check, true);
    expect(initialize).not.toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
  });
});
