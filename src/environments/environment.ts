import firebaseAppletConfig from './firebase-config.generated';

export const environment = {
  production: true,
  useEmulators: false,
  disableAppCheck: false,
  appCheckSiteKey: firebaseAppletConfig.recaptchaSiteKey || '',
  firestoreDatabaseId: firebaseAppletConfig.firestoreDatabaseId,
  firebase: {
    apiKey: firebaseAppletConfig.apiKey,
    authDomain: firebaseAppletConfig.authDomain,
    projectId: firebaseAppletConfig.projectId,
    storageBucket: firebaseAppletConfig.storageBucket,
    messagingSenderId: firebaseAppletConfig.messagingSenderId,
    appId: firebaseAppletConfig.appId,
    ...(firebaseAppletConfig.measurementId
      ? { measurementId: firebaseAppletConfig.measurementId }
      : {}),
  },
};

