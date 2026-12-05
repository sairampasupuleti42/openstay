import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

try {
  process.loadEnvFile('.env');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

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

const missing = Object.values(required).filter((name) => !process.env[name]?.trim());
if (missing.length) {
  throw new Error(`Missing Firebase configuration: ${missing.join(', ')}. Set these in .env or the environment.`);
}

const config = Object.fromEntries(
  Object.entries(required).map(([field, name]) => [field, process.env[name].trim()]),
);
config.measurementId = process.env.FIREBASE_MEASUREMENT_ID?.trim() ?? '';

const output = resolve('src/environments/firebase-config.generated.ts');
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `export default ${JSON.stringify(config, null, 2)};\n`, { mode: 0o600 });
