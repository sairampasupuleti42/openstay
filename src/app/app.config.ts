import { isPlatformBrowser } from '@angular/common';
import {
  ApplicationConfig,
  PLATFORM_ID,
  inject,
  provideBrowserGlobalErrorListeners,
  provideEnvironmentInitializer,
  isDevMode,
} from '@angular/core';
import { provideRouter, withInMemoryScrolling } from '@angular/router';
import { routes } from './app.routes';
import { provideServiceWorker } from '@angular/service-worker';
import { FirebaseApp, provideFirebaseApp } from '@angular/fire/app';
import { provideAuth, connectAuthEmulator, getAuth } from '@angular/fire/auth';
import {
  Firestore,
  provideFirestore,
  connectFirestoreEmulator,
  doc,
  getDocFromServer,
  getFirestore,
} from '@angular/fire/firestore';
import { provideStorage, connectStorageEmulator, getStorage } from '@angular/fire/storage';
import { AppCheck, provideAppCheck } from '@angular/fire/app-check';
import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { environment } from '../environments/environment';
import { HttpBackend, provideHttpClient } from '@angular/common/http';
import { provideTranslateLoader, provideTranslateService } from '@ngx-translate/core';
import { MultiTranslateHttpLoader } from 'ngx-translate-multi-http-loader';
import { assertAppCheckSiteKeyConfigured } from './app-check-config';

function initializeConfiguredFirebase() {
  if (!environment.useEmulators) {
    const missingOptions = Object.entries(environment.firebase)
      .filter(([, value]) => typeof value !== 'string' || !value.trim())
      .map(([key]) => key);
    if (missingOptions.length > 0) {
      throw new Error(
        `Firebase configuration is incomplete. Set: ${missingOptions.join(', ')}.`,
      );
    }
    if (isPlatformBrowser(inject(PLATFORM_ID))) {
      try {
        assertAppCheckSiteKeyConfigured(
          environment.useEmulators,
          environment.appCheckSiteKey,
        );
      } catch (error) {
        console.warn(
          error instanceof Error
            ? error.message
            : 'Firebase App Check site key is not configured; continuing without client App Check initialization.',
        );
      }
    }
  }
  return initializeApp(environment.firebase);
}

async function testConnection(firestore: Firestore): Promise<void> {
  try {
    await getDocFromServer(doc(firestore, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export const appRouter = provideRouter(
  routes,
  withInMemoryScrolling({ scrollPositionRestoration: 'enabled', anchorScrolling: 'enabled' }),
);

export const appConfig: ApplicationConfig = {
  providers: [
    provideHttpClient(),
    provideTranslateService({
      fallbackLang: 'en',
      loader: provideTranslateLoader(() =>
        new MultiTranslateHttpLoader(inject(HttpBackend), [
          { prefix: './assets/i18n/', suffix: '.json' },
        ]),
      ),
    }),
    provideBrowserGlobalErrorListeners(),
    appRouter,
    provideFirebaseApp(() => initializeConfiguredFirebase()),
    provideAuth(() => {
      const auth = getAuth(inject(FirebaseApp));
      if (environment.useEmulators) {
        connectAuthEmulator(auth, 'http://127.0.0.1:9099', {
          disableWarnings: true,
        });
      }
      return auth;
    }),
    provideFirestore(() => {
      const app = inject(FirebaseApp);
      const firestore = environment.firestoreDatabaseId
        ? getFirestore(app, environment.firestoreDatabaseId)
        : getFirestore(app);
      if (environment.useEmulators) {
        connectFirestoreEmulator(firestore, '127.0.0.1', 8080);
      }
      return firestore;
    }),
    provideStorage(() => {
      const storage = getStorage(inject(FirebaseApp));
      if (environment.useEmulators) {
        connectStorageEmulator(storage, '127.0.0.1', 9199);
      }
      return storage;
    }),
    provideEnvironmentInitializer(() => {
      if (!isPlatformBrowser(inject(PLATFORM_ID)) || environment.useEmulators) {
        return;
      }
      void testConnection(inject(Firestore));
    }),
    ...(environment.useEmulators || !environment.appCheckSiteKey.trim()
      ? []
      : [
          provideAppCheck(() =>
            initializeAppCheck(inject(FirebaseApp), {
              provider: new ReCaptchaEnterpriseProvider(environment.appCheckSiteKey),
              isTokenAutoRefreshEnabled: true,
            }),
          ),
          provideEnvironmentInitializer(() => {
            inject(AppCheck);
          }),
        ]),
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:5000',
    }),
  ],
};
