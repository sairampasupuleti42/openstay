import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { deleteApp, getApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import * as functions from '../lib/index.js';

if (process.env.GCLOUD_PROJECT !== 'demo-openstay'
    || process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:18667'
    || process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:18670'
    || process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  throw new Error('Callable boundary tests require the isolated demo-openstay emulators.');
}

const publicEndpoints = new Set([
  'createAuthChallenge',
  'registerWithPasswordSession',
  'signInWithPasswordSession',
  'establishGoogleSession',
  'searchPublishedListings',
  'getPublicListingDetails',
]);
const callableEntries = Object.entries(functions)
  .filter(([, value]) => value?.__endpoint?.callableTrigger !== undefined);

after(async () => {
  await deleteApp(getApp());
});

test('all non-public callable exports reject anonymous requests', async (t) => {
  for (const name of publicEndpoints) {
    assert.ok(callableEntries.some(([endpoint]) => endpoint === name), `Missing public endpoint ${name}`);
  }
  for (const [name, endpoint] of callableEntries) {
    if (publicEndpoints.has(name)) continue;
    await t.test(name, async () => {
      await assert.rejects(endpoint.run({ data: {} }), (error) => error.code === 'unauthenticated');
    });
  }
});

test('protected callables reject a nonexistent session before processing input', async (t) => {
  for (const [name, endpoint] of callableEntries) {
    if (publicEndpoints.has(name)
        || name === 'reauthenticateGoogleSession'
        || name === 'revokeCurrentSession') continue;
    await t.test(name, async () => {
      const request = {
        auth: {
          uid: 'boundary-test-user',
          token: { email_verified: true, sid: 'a'.repeat(64) },
        },
        data: {},
      };
      await assert.rejects(endpoint.run(request), (error) => error.code === 'unauthenticated');
    });
  }
});

test('protected callables reject a revoked session before processing input', async (t) => {
  const uid = 'boundary-test-user';
  const sid = 'b'.repeat(64);
  const createdAt = Timestamp.fromMillis(Date.now() - 1000);
  const db = getFirestore();
  await Promise.all([
    db.doc(`userSessions/${sid}`).set({
      uid,
      mode: 'browser-session',
      createdAt,
      expiresAt: Timestamp.fromMillis(createdAt.toMillis() + 8 * 60 * 60 * 1000),
      revokedAt: Timestamp.now(),
    }),
    db.doc(`userSecurityState/${uid}`).set({
      uid,
      disabled: false,
      revokedBefore: Timestamp.fromMillis(0),
    }),
  ]);
  for (const [name, endpoint] of callableEntries) {
    if (publicEndpoints.has(name)
        || name === 'reauthenticateGoogleSession'
        || name === 'revokeCurrentSession') continue;
    await t.test(name, async () => {
      const request = { auth: { uid, token: { email_verified: true, sid } }, data: {} };
      await assert.rejects(endpoint.run(request), (error) => error.code === 'unauthenticated');
    });
  }
});

test('single-session revocation permits an idempotent retry for a missing session', async () => {
  const result = await functions.revokeCurrentSession.run({
    auth: { uid: 'boundary-test-user', token: { sid: 'c'.repeat(64) } },
    data: {},
  });
  assert.deepEqual(result, { revoked: true });
});
