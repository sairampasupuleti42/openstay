import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const developmentEnvironment = await readFile(
  new URL('../src/environments/environment.development.ts', import.meta.url),
  'utf8',
);
const devcontainer = JSON.parse(
  await readFile(new URL('../.devcontainer/devcontainer.json', import.meta.url), 'utf8'),
);
const aiStudioWorkspace = await readFile(new URL('../.idx/dev.nix', import.meta.url), 'utf8');

test('Codespaces and AI Studio workspaces use Node 24 and expose the app preview', () => {
  assert.match(packageJson.scripts.dev, /--host 0\.0\.0\.0 --port 3000/);
  assert.match(devcontainer.image, /javascript-node:24-bookworm$/);
  assert.ok(devcontainer.forwardPorts.includes(3000));
  assert.match(aiStudioWorkspace, /channel = "stable-25\.05"/);
  assert.match(aiStudioWorkspace, /pkgs\.nodejs_24/);
  assert.match(aiStudioWorkspace, /pkgs\.jdk21/);
  assert.match(aiStudioWorkspace, /"\$PORT"/);
  assert.match(aiStudioWorkspace, /"0\.0\.0\.0"/);
});

test('local development uses the isolated demo Firebase emulators without production config', () => {
  assert.match(packageJson.scripts.dev, /ng serve/);
  assert.doesNotMatch(JSON.stringify(packageJson.scripts), /"predev"|"prewatch"/);
  assert.equal(packageJson.scripts.prestart, 'npm run config:firebase');
  assert.match(packageJson.scripts.emulators, /ng build --configuration development/);
  assert.match(packageJson.scripts.emulators, /--project demo-openstay/);
  assert.match(developmentEnvironment, /useEmulators: true/);
  assert.match(developmentEnvironment, /firestoreDatabaseId: '\(default\)'/);
  assert.match(developmentEnvironment, /projectId: 'demo-openstay'/);
});
