import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const required = {
  apiKey: 'FIREBASE_API_KEY',
  authDomain: 'FIREBASE_AUTH_DOMAIN',
  projectId: 'FIREBASE_PROJECT_ID',
  firestoreDatabaseId: 'FIREBASE_FIRESTORE_DATABASE_ID',
  storageBucket: 'FIREBASE_STORAGE_BUCKET',
  messagingSenderId: 'FIREBASE_MESSAGING_SENDER_ID',
  appId: 'FIREBASE_APP_ID',
  recaptchaSiteKey: 'APP_CHECK_SITE_KEY',
};

function normalizeAuthDomain(value) {
  let authDomain = value.trim();
  if (authDomain.includes('://')) {
    let url;
    try {
      url = new URL(authDomain);
    } catch {
      throw new Error('FIREBASE_AUTH_DOMAIN must be a hostname or an HTTPS origin.');
    }
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    ) {
      throw new Error('FIREBASE_AUTH_DOMAIN must be a hostname or an HTTPS origin.');
    }
    authDomain = url.host;
  }
  if (/[/?#]/.test(authDomain)) {
    throw new Error('FIREBASE_AUTH_DOMAIN must be a hostname, not a URL path.');
  }
  return authDomain;
}

export function makeFirebaseConfig(env) {
  const missing = Object.values(required).filter((name) => !env[name]?.trim());
  if (missing.length) {
    throw new Error(`Missing Firebase configuration: ${missing.join(', ')}. Set these in .env or the environment.`);
  }

  const config = Object.fromEntries(
    Object.entries(required).map(([field, name]) => [field, env[name].trim()]),
  );
  config.authDomain = normalizeAuthDomain(config.authDomain);
  config.measurementId = env.FIREBASE_MEASUREMENT_ID?.trim() ?? '';

  const target = env.FIREBASE_CONFIG_TARGET?.trim();
  if (target && !['preview', 'production'].includes(target)) {
    throw new Error('FIREBASE_CONFIG_TARGET must be preview or production.');
  }
  if (target === 'preview') {
    const productionResources = [
      'open-stay', 'open-stay.firebaseapp.com', 'open-stay.web.app',
      'open-stay.appspot.com', 'open-stay.firebasestorage.app',
    ];
    if (
      config.firestoreDatabaseId === 'ai-studio-openstay-20290013-588c-471b-a107-af926b068fd8' ||
      [config.projectId, config.authDomain, config.storageBucket].some(
        (value) => productionResources.includes(value.toLowerCase()),
      )
    ) {
      throw new Error('Preview configuration must not use known production Firebase resources.');
    }
  }
  if (target === 'production') {
    const placeholders = Object.entries(required)
      .filter(([field]) =>
        /^(?:test|demo|example|placeholder|replace|your|changeme)(?:[-_ ]|$)|^<[^>]+>$/i.test(config[field]) ||
        /^(?:localhost|127\.0\.0\.1)$/i.test(config[field]) ||
        /\.(?:example|example\.com|invalid|test)$/i.test(config[field]),
      )
      .map(([, name]) => name);
    if (placeholders.length) {
      throw new Error(`Production Firebase configuration contains placeholder values: ${placeholders.join(', ')}.`);
    }
  }
  if (target === 'production' && (
    config.projectId !== 'open-stay' ||
    config.firestoreDatabaseId !== 'ai-studio-openstay-20290013-588c-471b-a107-af926b068fd8'
  )) {
    throw new Error('Production configuration must match the repository Firebase project and Firestore database.');
  }
  if (target === 'production' && (
    (/\.(?:firebaseapp\.com|web\.app)$/i.test(config.authDomain) &&
      !['open-stay.firebaseapp.com', 'open-stay.web.app'].includes(config.authDomain.toLowerCase())) ||
    (/\.(?:appspot\.com|firebasestorage\.app)$/i.test(config.storageBucket) &&
      !['open-stay.appspot.com', 'open-stay.firebasestorage.app'].includes(config.storageBucket.toLowerCase()))
  )) {
    throw new Error('Production configuration contains a Firebase resource from another project.');
  }
  return config;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.loadEnvFile('.env');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const env = { ...process.env };
  if (!env.FIREBASE_FIRESTORE_DATABASE_ID?.trim() && !env.FIREBASE_CONFIG_TARGET?.trim() && existsSync('firebase.json')) {
    try {
      const firebaseJson = JSON.parse(readFileSync('firebase.json', 'utf8'));
      if (typeof firebaseJson?.firestore?.database === 'string' && firebaseJson.firestore.database.trim()) {
        env.FIREBASE_FIRESTORE_DATABASE_ID = firebaseJson.firestore.database.trim();
      }
    } catch {
      // Leave unset so makeFirebaseConfig reports the missing variable explicitly.
    }
  }

  const output = resolve('src/environments/firebase-config.generated.ts');
  try {
    const config = makeFirebaseConfig(env);
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, `export default ${JSON.stringify(config, null, 2)};\n`, { mode: 0o600 });
  } catch (error) {
    if (existsSync(output)) {
      console.warn('[config] Using existing firebase-config.generated.ts due to missing runtime env vars:', error.message);
      process.exit(0);
    }
    throw error;
  }
}
