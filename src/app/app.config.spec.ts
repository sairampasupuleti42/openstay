// @vitest-environment jsdom
import '@angular/compiler';
import { createEnvironmentInjector, EnvironmentInjector, PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FirebaseApp } from '@angular/fire/app';
import { Firestore } from '@angular/fire/firestore';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { environment } from '../environments/environment';

const mocks = vi.hoisted(() => ({
  initializeAppCheck: vi.fn(),
}));

vi.mock('firebase/app-check', () => ({
  initializeAppCheck: mocks.initializeAppCheck,
  ReCaptchaEnterpriseProvider: class {
    constructor(readonly siteKey: string) {}
  },
}));

import { appConfig } from './app.config';

describe('App Check application initializer', () => {
  const firebaseApp = {};
  const firestore = {};

  function startApp() {
    return createEnvironmentInjector([
      ...appConfig.providers,
      { provide: PLATFORM_ID, useValue: 'browser' },
      { provide: FirebaseApp, useValue: firebaseApp },
      { provide: Firestore, useValue: firestore },
    ], TestBed.inject(EnvironmentInjector));
  }

  beforeEach(() => {
    vi.clearAllMocks();
    environment.useEmulators = false;
    environment.disableAppCheck = false;
    environment.appCheckSiteKey = 'aB3_-'.repeat(8);
  });

  it('initializes App Check before the Firestore probe without enabling debug mode', () => {
    expect(Object.hasOwn(globalThis, 'FIREBASE_APPCHECK_DEBUG_TOKEN')).toBe(false);
    const injector = startApp();

    expect(mocks.initializeAppCheck).toHaveBeenCalledOnce();
    expect(mocks.initializeAppCheck).toHaveBeenCalledWith(firebaseApp, {
      provider: expect.objectContaining({ siteKey: environment.appCheckSiteKey }),
      isTokenAutoRefreshEnabled: true,
    });
    expect(Object.hasOwn(globalThis, 'FIREBASE_APPCHECK_DEBUG_TOKEN')).toBe(false);
    injector.destroy();
  });

  it('fails startup before the Firestore probe when the key is invalid', () => {
    environment.appCheckSiteKey = '';
    expect(startApp).toThrow('Firebase App Check is required outside the emulator');
    expect(mocks.initializeAppCheck).not.toHaveBeenCalled();
  });

  it('propagates App Check initialization failure before the Firestore probe', () => {
    mocks.initializeAppCheck.mockImplementationOnce(() => { throw new Error('initialization failed'); });
    expect(startApp).toThrow('initialization failed');
  });

  it('skips App Check initialization when disableAppCheck is true', () => {
    environment.disableAppCheck = true;
    const injector = startApp();
    expect(mocks.initializeAppCheck).not.toHaveBeenCalled();
    injector.destroy();
  });
});
