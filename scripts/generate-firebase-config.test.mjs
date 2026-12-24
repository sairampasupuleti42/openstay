import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { makeFirebaseConfig } from './generate-firebase-config.mjs';
import { validateServiceAccount } from './validate-firebase-deployment.mjs';

const values = {
  FIREBASE_API_KEY: 'test-api-key',
  FIREBASE_AUTH_DOMAIN: 'demo.example.test',
  FIREBASE_PROJECT_ID: 'demo-openstay',
  FIREBASE_FIRESTORE_DATABASE_ID: 'test-database',
  FIREBASE_STORAGE_BUCKET: 'demo.example.test',
  FIREBASE_MESSAGING_SENDER_ID: '123456789',
  FIREBASE_APP_ID: 'test-app-id',
  APP_CHECK_SITE_KEY: 'test-site-key',
};
const database = JSON.parse(readFileSync(new URL('../firebase.json', import.meta.url))).firestore.database;
const defaultProject = JSON.parse(readFileSync(new URL('../.firebaserc', import.meta.url))).projects.default;
const production = {
  ...values,
  FIREBASE_API_KEY: 'fixture-api-value',
  FIREBASE_APP_ID: 'fixture-app-value',
  APP_CHECK_SITE_KEY: 'fixture-site-value',
  FIREBASE_CONFIG_TARGET: 'production',
  FIREBASE_PROJECT_ID: 'open-stay',
  FIREBASE_FIRESTORE_DATABASE_ID: database,
  FIREBASE_AUTH_DOMAIN: 'open-stay.firebaseapp.com',
  FIREBASE_STORAGE_BUCKET: 'open-stay.firebasestorage.app',
};
const script = fileURLToPath(new URL('./generate-firebase-config.mjs', import.meta.url));

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'openstay-firebase-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('generates config from .env with environment variables taking precedence', (t) => {
  const dir = workspace(t);
  writeFileSync(join(dir, '.env'), Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n'));
  const result = spawnSync(process.execPath, [script], {
    cwd: dir,
    env: { FIREBASE_PROJECT_ID: 'override-project' },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  const output = readFileSync(join(dir, 'src/environments/firebase-config.generated.ts'), 'utf8');
  const config = JSON.parse(output.slice('export default '.length, -2));
  assert.equal(config.projectId, 'override-project');
  assert.equal(config.recaptchaSiteKey, values.APP_CHECK_SITE_KEY);
  assert.equal(config.firestoreDatabaseId, values.FIREBASE_FIRESTORE_DATABASE_ID);
});

test('CLI fails explicitly when required Firebase configuration is missing', (t) => {
  const result = spawnSync(process.execPath, [script], {
    cwd: workspace(t),
    env: { ...values, APP_CHECK_SITE_KEY: ' ' },
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Missing Firebase configuration: APP_CHECK_SITE_KEY/);
});

test('CLI falls back to firebase.json firestore.database when FIREBASE_FIRESTORE_DATABASE_ID and target are unset', (t) => {
  const dir = workspace(t);
  writeFileSync(join(dir, 'firebase.json'), JSON.stringify({ firestore: { database } }));
  const { FIREBASE_FIRESTORE_DATABASE_ID: _, ...withoutDb } = values;
  const result = spawnSync(process.execPath, [script], {
    cwd: dir,
    env: withoutDb,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  const output = readFileSync(join(dir, 'src/environments/firebase-config.generated.ts'), 'utf8');
  const config = JSON.parse(output.slice('export default '.length, -2));
  assert.equal(config.firestoreDatabaseId, database);
});

test('CLI does not write App Check debug configuration to the client', (t) => {
  const dir = workspace(t);
  const result = spawnSync(process.execPath, [script], {
    cwd: dir,
    env: { ...values, FIREBASE_APPCHECK_DEBUG_TOKEN: 'true', APP_CHECK_DEBUG_TOKEN: 'true' },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  const output = readFileSync(join(dir, 'src/environments/firebase-config.generated.ts'), 'utf8');
  const config = JSON.parse(output.slice('export default '.length, -2));
  assert.deepEqual(Object.keys(config).sort(), [
    'apiKey', 'appId', 'authDomain', 'firestoreDatabaseId', 'measurementId',
    'messagingSenderId', 'projectId', 'recaptchaSiteKey', 'storageBucket',
  ].sort());
});

test('requires configuration and excludes App Check debug tokens', () => {
  assert.throws(() => makeFirebaseConfig({ ...values, APP_CHECK_SITE_KEY: ' ' }), /APP_CHECK_SITE_KEY/);
  const config = makeFirebaseConfig({ ...values, APP_CHECK_DEBUG_TOKEN: 'true' });
  assert.equal(config.firestoreDatabaseId, 'test-database');
  assert.equal(config.recaptchaSiteKey, 'test-site-key');
  assert.deepEqual(Object.keys(config).sort(), [
    'apiKey', 'appId', 'authDomain', 'firestoreDatabaseId', 'measurementId',
    'messagingSenderId', 'projectId', 'recaptchaSiteKey', 'storageBucket',
  ].sort());
});

test('normalizes an HTTPS auth domain to the hostname Firebase expects', () => {
  const config = makeFirebaseConfig({
    ...values,
    FIREBASE_AUTH_DOMAIN: 'https://open-stay.firebaseapp.com/',
  });
  assert.equal(config.authDomain, 'open-stay.firebaseapp.com');
  assert.throws(
    () => makeFirebaseConfig({ ...values, FIREBASE_AUTH_DOMAIN: 'https://open-stay.firebaseapp.com/path' }),
    /FIREBASE_AUTH_DOMAIN must be a hostname/,
  );
});

test('preview rejects known production project, database, auth and bucket resources', () => {
  const preview = { ...values, FIREBASE_CONFIG_TARGET: 'preview' };
  assert.doesNotThrow(() => makeFirebaseConfig(preview));
  for (const [field, value] of [
    ['FIREBASE_PROJECT_ID', 'open-stay'],
    ['FIREBASE_FIRESTORE_DATABASE_ID', database],
    ['FIREBASE_AUTH_DOMAIN', 'OPEN-STAY.firebaseapp.com'],
    ['FIREBASE_STORAGE_BUCKET', 'open-stay.firebasestorage.app'],
  ]) {
    assert.throws(() => makeFirebaseConfig({ ...preview, [field]: value }), /Preview configuration/);
  }
});

test('production requires the correct project and database and rejects mismatched default resources', () => {
  assert.equal(defaultProject, production.FIREBASE_PROJECT_ID);
  assert.doesNotThrow(() => makeFirebaseConfig(production));
  for (const [field, value] of [
    ['FIREBASE_PROJECT_ID', 'demo-openstay'],
    ['FIREBASE_FIRESTORE_DATABASE_ID', '(default)'],
    ['FIREBASE_AUTH_DOMAIN', 'demo-openstay.firebaseapp.com'],
    ['FIREBASE_STORAGE_BUCKET', 'demo-openstay.appspot.com'],
  ]) {
    assert.throws(() => makeFirebaseConfig({ ...production, [field]: value }), /Production (?:Firebase )?configuration/);
  }
  assert.throws(() => makeFirebaseConfig({ ...values, FIREBASE_CONFIG_TARGET: 'staging' }), /FIREBASE_CONFIG_TARGET/);
});

test('production rejects recognizable placeholders without printing their values', () => {
  for (const [field, value] of [
    ['APP_CHECK_SITE_KEY', 'test-site-key'],
    ['FIREBASE_API_KEY', '<api-key>'],
    ['FIREBASE_APP_ID', 'YOUR_APP_ID'],
    ['FIREBASE_AUTH_DOMAIN', 'placeholder.example'],
    ['FIREBASE_AUTH_DOMAIN', 'localhost'],
    ['FIREBASE_STORAGE_BUCKET', 'bucket.example.com'],
  ]) {
    assert.throws(() => makeFirebaseConfig({ ...production, [field]: value }), (error) =>
      error.message.includes(field) && !error.message.includes(value),
    );
  }
});

test('deployment credential must be valid JSON for the intended project', () => {
  const account = { type: 'service_account', project_id: 'open-stay',
    client_email: 'test@open-stay.iam.gserviceaccount.com', private_key: 'test-key' };
  assert.doesNotThrow(() => validateServiceAccount(JSON.stringify(account)));
  for (const invalid of [undefined, '{', '{}',
    JSON.stringify({ ...account, project_id: 'other' }),
    JSON.stringify({ ...account, client_email: 'test@other.iam.gserviceaccount.com' }),
    JSON.stringify({ ...account, private_key: '' })]) {
    assert.throws(() => validateServiceAccount(invalid));
  }
});
