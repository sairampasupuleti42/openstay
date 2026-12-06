import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const script = fileURLToPath(new URL('./generate-firebase-config.mjs', import.meta.url));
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

test('fails explicitly when required Firebase configuration is missing', (t) => {
  const dir = workspace(t);
  const result = spawnSync(process.execPath, [script], {
    cwd: dir,
    env: { ...values, APP_CHECK_SITE_KEY: ' ' },
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Missing Firebase configuration: APP_CHECK_SITE_KEY/);
});

test('does not include App Check debug configuration in generated client config', (t) => {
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
