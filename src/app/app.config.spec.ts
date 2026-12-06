// @vitest-environment jsdom
import '@angular/compiler';
import { createEnvironmentInjector, EnvironmentInjector, PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FirebaseApp } from '@angular/fire/app';
import { Firestore } from '@angular/fire/firestore';
import { BrowserTestingModule, platformBrowserTesting } from '@angular/platform-browser/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  initializeAppCheck: vi.fn(),
  doc: vi.fn(),
  getDocFromServer: vi.fn(),
  environment: {
    useEmulators: false,
    appCheckSiteKey: 'aB3_-'.repeat(8),
    firebase: {},
    firestoreDatabaseId: '',
  },
}));

vi.mock('./app.routes', () => ({ routes: [] }));
vi.mock('../environments/environment', () => ({ environment: mocks.environment }));
vi.mock('firebase/app-check', () => ({
  initializeAppCheck: mocks.initializeAppCheck,
  ReCaptchaEnterpriseProvider: class {
    constructor(readonly siteKey: string) {}
  },
}));
vi.mock('@angular/fire/firestore', async (importOriginal) => ({
  ...await importOriginal<typeof import('@angular/fire/firestore')>(),
  doc: mocks.doc,
  getDocFromServer: mocks.getDocFromServer,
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

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  afterAll(() => {
    TestBed.resetTestEnvironment();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.environment.useEmulators = false;
    mocks.environment.appCheckSiteKey = 'aB3_-'.repeat(8);
    mocks.doc.mockReturnValue({});
    mocks.getDocFromServer.mockResolvedValue({});
  });

  it('initializes App Check before the Firestore probe without enabling debug mode', () => {
    expect(Object.hasOwn(globalThis, 'FIREBASE_APPCHECK_DEBUG_TOKEN')).toBe(false);
    const injector = startApp();

    expect(mocks.initializeAppCheck).toHaveBeenCalledOnce();
    expect(mocks.initializeAppCheck).toHaveBeenCalledWith(firebaseApp, {
      provider: expect.objectContaining({ siteKey: mocks.environment.appCheckSiteKey }),
      isTokenAutoRefreshEnabled: true,
    });
    expect(mocks.doc).toHaveBeenCalledWith(firestore, 'test', 'connection');
    expect(mocks.initializeAppCheck.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.getDocFromServer.mock.invocationCallOrder[0]);
    expect(Object.hasOwn(globalThis, 'FIREBASE_APPCHECK_DEBUG_TOKEN')).toBe(false);
    injector.destroy();
  });

  it('fails startup before the Firestore probe when the key is invalid', () => {
    mocks.environment.appCheckSiteKey = '';
    expect(startApp).toThrow('Firebase App Check is required outside the emulator');
    expect(mocks.initializeAppCheck).not.toHaveBeenCalled();
    expect(mocks.getDocFromServer).not.toHaveBeenCalled();
  });

  it('propagates App Check initialization failure before the Firestore probe', () => {
    mocks.initializeAppCheck.mockImplementationOnce(() => { throw new Error('initialization failed'); });
    expect(startApp).toThrow('initialization failed');
    expect(mocks.getDocFromServer).not.toHaveBeenCalled();
  });
});
