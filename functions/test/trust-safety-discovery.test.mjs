import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import {
  searchMembers,
  syncProjection,
  updateDiscoveryConsent,
} from '../lib/trust-safety/discovery.js';

if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT !== 'demo-openstay') {
  throw new Error('Trust safety discovery tests require the demo-openstay Firestore emulator.');
}

const app = initializeApp({ projectId: 'demo-openstay' });
const db = getFirestore(app);
const runId = randomUUID();
after(async () => deleteApp(app));

const uid = (label) => `${label}-${runId}`;
const call = (userId, data) => ({
  auth: userId ? { uid: userId, token: { email_verified: true } } : undefined,
  data,
});

async function seedProfile(userId, username, changes = {}) {
  await db.doc(`users/${userId}`).set({
    uid: userId,
    username,
    displayName: `Member ${username}`,
    bio: 'A short public profile.',
    city: 'Pune',
    country: 'India',
    roles: ['traveller'],
    languages: ['en'],
    interests: ['walking'],
    email: `${username}@private.example`,
    phoneNumber: '+91 99999 88888',
    accountStatus: 'active',
    verificationStatus: 'verified',
    ...changes,
  });
}

async function optIn(userId, suffix) {
  return updateDiscoveryConsent(call(userId, {
    enabled: true,
    idempotencyKey: `discovery-consent-enable-${suffix}-001`,
  }), db);
}

test('discovery is disabled by default and consent revocation removes the public projection', async () => {
  const viewerUid = uid('discovery-viewer');
  const memberUid = uid('discovery-opt-in');
  await Promise.all([
    seedProfile(viewerUid, `viewer_${runId.slice(0, 5)}`),
    seedProfile(memberUid, `member_${runId.slice(0, 5)}`),
  ]);
  assert.equal((await db.doc(`publicMemberDiscovery/${memberUid}`).get()).exists, false);
  const beforeConsent = await searchMembers(call(viewerUid, {
    filters: {},
    pageSize: 10,
    cursor: null,
  }), db);
  assert.deepEqual(beforeConsent.items, []);

  await optIn(memberUid, 'first');
  const projection = (await db.doc(`publicMemberDiscovery/${memberUid}`).get()).data();
  assert.equal(projection.optedIn, true);
  assert.equal(projection.email, undefined);
  assert.equal(projection.phoneNumber, undefined);
  assert.equal(projection.verificationStatus, undefined);
  assert.equal(projection.bio, 'A short public profile.');
  assert.deepEqual(projection.roles, ['traveller']);

  await db.doc(`users/${memberUid}`).update({ accountStatus: 'suspended' });
  await syncProjection(db, memberUid);
  assert.equal((await db.doc(`publicMemberDiscovery/${memberUid}`).get()).exists, false);
  await updateDiscoveryConsent(call(memberUid, {
    enabled: false,
    idempotencyKey: 'discovery-consent-disable-suspended-001',
  }), db);
  assert.equal((await db.doc(`memberDiscoverySettings/${memberUid}`).get()).data().enabled, false);
});

test('member search paginates safely and excludes restrictions, suspensions, and bidirectional blocks', async () => {
  const viewerUid = uid('directory-viewer');
  const allowedA = uid('directory-allowed-a');
  const allowedB = uid('directory-allowed-b');
  const restricted = uid('directory-restricted');
  const suspended = uid('directory-suspended');
  const blockedOneWay = uid('directory-blocked-one-way');
  const blockedReverse = uid('directory-blocked-reverse');
  const notOptedIn = uid('directory-not-opted-in');
  const shortId = runId.replaceAll('-', '').slice(0, 7);
  await Promise.all([
    seedProfile(viewerUid, `viewer_${shortId}`),
    seedProfile(allowedA, `alpha_${shortId}`),
    seedProfile(allowedB, `bravo_${shortId}`),
    seedProfile(restricted, `charlie_${shortId}`),
    seedProfile(suspended, `delta_${shortId}`),
    seedProfile(blockedOneWay, `echo_${shortId}`),
    seedProfile(blockedReverse, `foxtrot_${shortId}`),
    seedProfile(notOptedIn, `golf_${shortId}`),
  ]);
  await Promise.all([
    optIn(allowedA, 'a'),
    optIn(allowedB, 'b'),
    optIn(restricted, 'restricted'),
    optIn(suspended, 'suspended'),
    optIn(blockedOneWay, 'block-one'),
    optIn(blockedReverse, 'block-reverse'),
  ]);
  await db.doc(`users/${suspended}`).update({ accountStatus: 'suspended' });
  await db.doc(`userRestrictions/${restricted}`).set({
    uid: restricted,
    activeScopes: {
      DISCOVERY: {
        restrictionId: createHash('sha256').update('restricted-member').digest('hex'),
        expiresAt: Timestamp.fromMillis(Date.now() + 60_000),
      },
    },
  });
  await db.doc(`userBlocks/${viewerUid}/blocked/${blockedOneWay}`).set({
    ownerUid: viewerUid,
    blockedUid: blockedOneWay,
  });
  await db.doc(`userBlocks/${blockedReverse}/blocked/${viewerUid}`).set({
    ownerUid: blockedReverse,
    blockedUid: viewerUid,
  });
  const first = await searchMembers(call(viewerUid, {
    filters: { country: 'India', city: 'Pune', role: 'traveller' },
    pageSize: 1,
    cursor: null,
  }), db);
  assert.equal(first.items.length, 1);
  assert.equal(first.hasMore, true);
  assert.equal(first.items[0].email, undefined);
  assert.equal(first.items[0].phoneNumber, undefined);
  const second = await searchMembers(call(viewerUid, {
    filters: { country: 'India', city: 'Pune', role: 'traveller' },
    pageSize: 1,
    cursor: first.nextCursor,
  }), db);
  assert.equal(second.items.length, 1);
  assert.notEqual(first.items[0].uid, second.items[0].uid);
  assert.ok([allowedA, allowedB].includes(first.items[0].uid));
  assert.ok([allowedA, allowedB].includes(second.items[0].uid));
  assert.equal(second.hasMore, false);

  await db.doc(`userRestrictions/${viewerUid}`).set({
    uid: viewerUid,
    activeScopes: {
      DISCOVERY: {
        restrictionId: createHash('sha256').update('restricted-viewer').digest('hex'),
        expiresAt: Timestamp.fromMillis(Date.now() + 60_000),
      },
    },
  });
  await assert.rejects(searchMembers(call(viewerUid, {
    filters: {},
    pageSize: 1,
    cursor: null,
  }), db), { code: 'failed-precondition' });
});
