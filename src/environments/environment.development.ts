import firebaseAppletConfig from '../../firebase-applet-config.json';

export const environment = {
  production: false,
  useEmulators: false,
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

