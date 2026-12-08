import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const workflow = await readFile(new URL('./deploy.yml', import.meta.url), 'utf8');
const ci = await readFile(new URL('./ci.yml', import.meta.url), 'utf8');
const verify = workflow.split('  verify_main:')[1]?.split('  build_and_deploy:')[0];
const deploy = workflow.split('  build_and_deploy:')[1];

test('main pushes and manual dispatch verify safely while production is source-blocked', () => {
  const triggers = workflow.match(/^on:\s*([\s\S]*?)^permissions:/m)?.[1];
  assert.match(triggers, /^\s*push:\s*\n\s*branches:\s*\n\s*-\s*main\s*$/m);
  assert.match(triggers, /^\s*workflow_dispatch:\s*$/m);
  assert.match(verify, /^\s{4}if: github\.ref == 'refs\/heads\/main'\s*$/m);
  assert.match(verify, /^\s{6}FIREBASE_CONFIG_TARGET: preview\s*$/m);
  assert.doesNotMatch(verify, /secrets\.|action-hosting-deploy|firebase deploy/);
  assert.match(ci, /^\s{6}FIREBASE_CONFIG_TARGET: preview\s*$/m);
  assert.match(deploy, /^\s{4}if: \${{ false && github\.ref == 'refs\/heads\/main' }}\s*$/m);
  assert.match(deploy, /^\s{4}needs: verify_main\s*$/m);
  assert.match(deploy, /^\s{4}environment: production\s*$/m);
  assert.match(deploy, /^\s{6}FIREBASE_CONFIG_TARGET: production\s*$/m);
});

test('only blocked production job can deploy and validates configuration and credentials', async () => {
  const files = (await readdir(new URL('.', import.meta.url))).filter((name) => /\.ya?ml$/.test(name));
  for (const file of files) {
    const text = await readFile(new URL(file, import.meta.url), 'utf8');
    if (file !== 'deploy.yml') assert.doesNotMatch(text, /action-hosting-deploy|firebase\s+deploy|workflow_call/);
  }
  assert.equal((workflow.match(/action-hosting-deploy/g) ?? []).length, 1);
  assert.doesNotMatch(workflow, /workflow_call/);
  const rulesDeploys = workflow.match(/firebase-tools@\S+ deploy --only firestore:rules --project open-stay/g) ?? [];
  assert.equal(rulesDeploys.length, 1);
  assert.equal((workflow.match(/firebase\s+deploy|firebase-tools@\S+ deploy/g) ?? []).length, 1);
  assert.ok(deploy.includes('firebase-tools@latest deploy --only firestore:rules'), 'rules deploy must live in the gated job');
  assert.ok(deploy.indexOf('Deploy Firestore rules') < deploy.indexOf('action-hosting-deploy'));
  assert.match(deploy, /run: npm run config:firebase/);
  assert.match(deploy, /run: node scripts\/validate-firebase-deployment\.mjs/);
  assert.match(deploy, /firebaseServiceAccount:\s*\${{\s*secrets\./);
  assert.match(deploy, /channelId: live/);
  assert.match(deploy, /projectId: open-stay/);
  for (const name of [
    'FIREBASE_API_KEY', 'FIREBASE_AUTH_DOMAIN', 'FIREBASE_PROJECT_ID',
    'FIREBASE_FIRESTORE_DATABASE_ID', 'FIREBASE_STORAGE_BUCKET',
    'FIREBASE_MESSAGING_SENDER_ID', 'FIREBASE_APP_ID', 'FIREBASE_MEASUREMENT_ID',
    'APP_CHECK_SITE_KEY',
  ]) {
    assert.ok(deploy.includes(`${name}: \${{ vars.${name} }}`), `Missing Actions variable ${name}`);
  }
});

test('npm deploy fails closed instead of bypassing release approval', () => {
  const result = spawnSync('npm', ['run', 'deploy'], {
    cwd: new URL('../..', import.meta.url),
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Deployment is disabled/);
});
