import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('Firebase deployment runs on main updates and uses the production environment', async () => {
  const workflow = await readFile(new URL('./deploy.yml', import.meta.url), 'utf8');
  const triggers = workflow.match(/^on:\s*([\s\S]*?)^jobs:/m)?.[1];

  assert.ok(triggers);
  assert.match(triggers, /^\s*push:\s*\n\s*branches:\s*\n\s*-\s*main\s*$/m);
  assert.match(triggers, /^\s*workflow_dispatch:\s*$/m);
  assert.match(workflow, /^\s{4}if: github\.ref == 'refs\/heads\/main'\s*$/m);
  assert.match(workflow, /^\s{4}environment: production\s*$/m);
});

test('deployment uses Actions variables for client config and a secret for credentials', async () => {
  const workflow = await readFile(new URL('./deploy.yml', import.meta.url), 'utf8');
  for (const name of [
    'FIREBASE_API_KEY',
    'FIREBASE_AUTH_DOMAIN',
    'FIREBASE_PROJECT_ID',
    'FIREBASE_FIRESTORE_DATABASE_ID',
    'FIREBASE_STORAGE_BUCKET',
    'FIREBASE_MESSAGING_SENDER_ID',
    'FIREBASE_APP_ID',
    'FIREBASE_MEASUREMENT_ID',
    'APP_CHECK_SITE_KEY',
  ]) {
    assert.ok(workflow.includes(`${name}: \${{ vars.${name} }}`), `Missing Actions variable ${name}`);
  }
  assert.match(workflow, /firebaseServiceAccount:\s*\${{\s*secrets\./);
});
