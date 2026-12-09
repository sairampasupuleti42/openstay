import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

const readEnforcementSetting = (functionsEmulator) => {
  const env = { ...process.env };
  if (functionsEmulator === undefined) delete env.FUNCTIONS_EMULATOR;
  else env.FUNCTIONS_EMULATOR = functionsEmulator;
  return execFileSync(process.execPath, [
    '-e',
    "process.stdout.write(String(require('./functions/lib/app-check.js').enforceAppCheck))",
  ], { cwd: new URL('../../', import.meta.url), env, encoding: 'utf8' });
};

test('callable App Check enforcement is enabled outside the Functions emulator', () => {
  assert.equal(readEnforcementSetting(undefined), 'true');
});

test('callable App Check enforcement is disabled only in the Functions emulator', () => {
  assert.equal(readEnforcementSetting('true'), 'false');
});

test('callable App Check enforcement is disabled when DISABLE_APP_CHECK is set', () => {
  const env = { ...process.env, DISABLE_APP_CHECK: 'true' };
  delete env.FUNCTIONS_EMULATOR;
  const result = execFileSync(process.execPath, [
    '-e',
    "process.stdout.write(String(require('./functions/lib/app-check.js').enforceAppCheck))",
  ], { cwd: new URL('../../', import.meta.url), env, encoding: 'utf8' });
  assert.equal(result, 'false');
});
