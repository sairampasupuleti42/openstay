import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('Firebase deployment requires an explicit dispatch from main and production environment', async () => {
  const workflow = await readFile(new URL('./deploy.yml', import.meta.url), 'utf8');
  const triggers = workflow.match(/^on:\s*([\s\S]*?)^jobs:/m)?.[1];

  assert.ok(triggers);
  assert.match(triggers, /^\s*workflow_dispatch:\s*$/m);
  assert.doesNotMatch(triggers, /^\s*push:/m);
  assert.match(workflow, /^\s{4}if: github\.ref == 'refs\/heads\/main'\s*$/m);
  assert.match(workflow, /^\s{4}environment: production\s*$/m);
});
