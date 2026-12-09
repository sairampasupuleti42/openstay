import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

const readEnforcementSetting = (functionsEmulator, enableAppCheck) => {
  const env = { ...process.env };
  if (functionsEmulator === undefined) delete env.FUNCTIONS_EMULATOR;
  else env.FUNCTIONS_EMULATOR = functionsEmulator;
  if (enableAppCheck === undefined) delete env.ENABLE_APP_CHECK;
  else env.ENABLE_APP_CHECK = enableAppCheck;
  return execFileSync(process.execPath, [
    '-e',
    "process.stdout.write(String(require('./functions/lib/app-check.js').enforceAppCheck))",
  ], { cwd: new URL('../../', import.meta.url), env, encoding: 'utf8' });
};

test('callable App Check enforcement is disabled by default while App Check is disabled', () => {
  assert.equal(readEnforcementSetting(undefined, undefined), 'false');
});

test('callable App Check enforcement is enabled outside the Functions emulator when ENABLE_APP_CHECK is true', () => {
  assert.equal(readEnforcementSetting(undefined, 'true'), 'true');
});

test('callable App Check enforcement is disabled in the Functions emulator even when ENABLE_APP_CHECK is true', () => {
  assert.equal(readEnforcementSetting('true', 'true'), 'false');
});
