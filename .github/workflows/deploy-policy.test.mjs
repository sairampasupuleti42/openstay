import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';

const workflow = await readFile(new URL('./deploy.yml', import.meta.url), 'utf8');
const ci = await readFile(new URL('./ci.yml', import.meta.url), 'utf8');
const verify = workflow.split('  verify_main:')[1]?.split('  build_and_deploy:')[0];
const deploy = workflow.split('  build_and_deploy:')[1];

test('main pushes and manual dispatch verify safely while production deployment is frozen', () => {
  const triggers = workflow.match(/^on:\s*([\s\S]*?)^permissions:/m)?.[1];
  assert.match(triggers, /^\s*push:\s*\n\s*branches:\s*\n\s*-\s*main\s*$/m);
  assert.match(triggers, /^\s*workflow_dispatch:\s*$/m);
  assert.match(verify, /^\s{4}if: github\.ref == 'refs\/heads\/main'\s*$/m);
  assert.match(verify, /^\s{6}FIREBASE_CONFIG_TARGET: preview\s*$/m);
  assert.match(verify, /npm run test:rules/);
  assert.match(verify, /npm run test:storage/);
  assert.match(verify, /npm run test:hosting/);
  assert.doesNotMatch(verify, /secrets\.|action-hosting-deploy|firebase deploy/);
  assert.match(ci, /^\s{6}FIREBASE_CONFIG_TARGET: preview\s*$/m);
  assert.match(deploy, /^\s{4}if: false\s*$/m);
  assert.match(deploy, /^\s{4}needs: verify_main\s*$/m);
  assert.match(deploy, /^\s{4}environment: production\s*$/m);
  assert.match(deploy, /^\s{6}FIREBASE_CONFIG_TARGET: production\s*$/m);
});

test('frozen production job retains the reviewed deployment configuration', async () => {
  const files = (await readdir(new URL('.', import.meta.url))).filter((name) => /\.ya?ml$/.test(name));
  for (const file of files) {
    const text = await readFile(new URL(file, import.meta.url), 'utf8');
    if (file !== 'deploy.yml') assert.doesNotMatch(text, /action-hosting-deploy|firebase\s+deploy|workflow_call/);
  }
  assert.equal((workflow.match(/action-hosting-deploy/g) ?? []).length, 1);
  assert.doesNotMatch(workflow, /workflow_call/);
  const deploymentSteps = [
    ['Deploy Firestore rules', 'deploy --only firestore:rules --project open-stay --non-interactive'],
    ['Deploy Firestore indexes', 'deploy --only firestore:indexes --project open-stay --non-interactive'],
    ['Deploy Firebase Functions', 'deploy --only functions --project open-stay --non-interactive'],
    ['Deploy to Firebase', 'FirebaseExtended/action-hosting-deploy@v0'],
  ];
  let previousStepIndex = deploy.indexOf('- name: Build');
  for (const [name, operation] of deploymentSteps) {
    const stepIndex = deploy.indexOf(`- name: ${name}`);
    const nextStepIndex = deploy.indexOf('\n      - name:', stepIndex + 1);
    const step = deploy.slice(stepIndex, nextStepIndex === -1 ? undefined : nextStepIndex);
    assert.ok(stepIndex > previousStepIndex, `${name} must run after the previous build/deployment step`);
    assert.doesNotMatch(step, /^\s+if:/m, `${name} must not be conditionally skipped`);
    assert.ok(step.includes(operation), `${name} must deploy its configured target`);
    previousStepIndex = stepIndex;
  }
  assert.equal((workflow.match(/firebase-tools@\S+ deploy --only/g) ?? []).length, 3);
  assert.ok(deploy.includes('firebase-tools@latest deploy --only firestore:rules'), 'rules deploy must live in the gated job');
  assert.ok(deploy.indexOf('Deploy Firestore rules') < deploy.indexOf('Deploy Firestore indexes'));
  assert.ok(deploy.indexOf('Deploy Firestore indexes') < deploy.indexOf('Deploy Firebase Functions'));
  assert.ok(deploy.indexOf('Deploy Firebase Functions') < deploy.indexOf('action-hosting-deploy'));
  assert.match(deploy, /- name: Normalize Firebase auth domain[\s\S]*?FIREBASE_AUTH_DOMAIN=\$\{url\.hostname\}/);
  assert.match(deploy, /run: npm run config:firebase/);
  assert.match(deploy, /run: node scripts\/validate-firebase-deployment\.mjs/);
  assert.match(deploy, /firebaseServiceAccount:\s*\${{\s*secrets\./);
  assert.match(deploy, /channelId: live/);
  assert.match(deploy, /projectId: open-stay/);
  const functionsDeployIndex = deploy.indexOf('- name: Deploy Firebase Functions');
  const functionsDeployEnd = deploy.indexOf('\n      - name:', functionsDeployIndex + 1);
  const functionsDeploy = deploy.slice(functionsDeployIndex, functionsDeployEnd);
  assert.match(functionsDeploy, /OPENSTAY_FIREBASE_WEB_API_KEY:\s*\$\{\{\s*vars\.FIREBASE_API_KEY\s*\|\|\s*secrets\.FIREBASE_API_KEY\s*\}\}/);
  assert.match(functionsDeploy, /GOOGLE_OAUTH_CLIENT_ID:\s*\$\{\{\s*vars\.GOOGLE_OAUTH_CLIENT_ID\s*\|\|\s*secrets\.GOOGLE_OAUTH_CLIENT_ID\s*\}\}/);
  assert.match(functionsDeploy, /functions\/\.env\.open-stay/);
  assert.match(functionsDeploy, /Missing Functions auth configuration/);
  assert.match(functionsDeploy, /\['ENABLE_APP_CHECK', 'true'\]/);
  for (const name of [
    'FIREBASE_API_KEY', 'FIREBASE_AUTH_DOMAIN', 'FIREBASE_PROJECT_ID',
    'FIREBASE_FIRESTORE_DATABASE_ID', 'FIREBASE_STORAGE_BUCKET',
    'FIREBASE_MESSAGING_SENDER_ID', 'FIREBASE_APP_ID', 'FIREBASE_MEASUREMENT_ID',
    'APP_CHECK_SITE_KEY',
  ]) {
    assert.ok(deploy.includes(`${name}: \${{ vars.${name} || secrets.${name} }}`), `Missing Actions variable ${name}`);
  }
});

test('npm deploy runs rules, then functions, then hosting after local verification', async () => {
  const { scripts } = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.equal(scripts.deploy, 'npm run deploy:rules && npm run deploy:functions && npm run deploy:hosting');
  assert.match(scripts.predeploy, /npm run lint.*test:config.*node -e .*readFileSync\('firestore\.rules'\)\.equals\(fs\.readFileSync\('firebase\/firestore\.rules'\)\).*functions run build.*npm run build/);
  assert.match(scripts['deploy:rules'], /--only firestore:rules --project open-stay/);
  assert.match(scripts['deploy:functions'], /--only functions --project open-stay/);
  assert.match(scripts['deploy:hosting'], /--only hosting --project open-stay/);
});
