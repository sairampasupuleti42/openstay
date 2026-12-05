import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import {
  assertFails,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';

const projectId = 'demo-openstay';
const objectPath = 'm56-storage-rules/private.txt';
let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId,
    storage: {
      rules: await readFile(new URL('./storage.rules', import.meta.url), 'utf8'),
    },
  });
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await context.storage().ref(objectPath).putString('rules-test-fixture');
  });
});

after(async () => {
  await testEnv?.cleanup();
});

test('Storage Rules deny reads, writes, deletes, and listing for every client', async () => {
  const clients = [
    testEnv.unauthenticatedContext().storage(),
    testEnv.authenticatedContext('m56-member').storage(),
  ];

  for (const storage of clients) {
    const object = storage.ref(objectPath);
    await assertFails(object.getMetadata());
    await assertFails(object.putString('client-write'));
    await assertFails(object.delete());
    await assertFails(storage.ref().listAll());
  }
});
