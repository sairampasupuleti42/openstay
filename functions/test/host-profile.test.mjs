import assert from 'node:assert/strict';
import { ensureTestSession } from './helpers/session-fixture.mjs';
import { after, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { saveHostProfile } from '../lib/hosting/host-profile.js';
import {
  HOST_PARTICIPATION_TERMS_DIGEST,
  HOST_PARTICIPATION_TERMS_VERSION,
} from '../lib/hosting/host-participation.js';

if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT !== 'demo-openstay') {
  throw new Error('Host profile tests require the demo-openstay Firestore emulator.');
}

const app = initializeApp({ projectId: 'demo-openstay' });
const db = getFirestore(app);

after(async () => deleteApp(app));

async function request(uid, data) {
  const sid = uid ? await ensureTestSession(db, uid) : undefined;
  return { auth: { uid, token: { email_verified: true , ...(sid ? { sid } : {})} }, data };
}

async function seedHost(uid, introduction) {
  await Promise.all([
    db.doc(`users/${uid}`).set({ accountStatus: 'active' }),
    db.doc(`hostPrivate/${uid}`).set({
      uid,
      termsVersion: HOST_PARTICIPATION_TERMS_VERSION,
      termsDigest: HOST_PARTICIPATION_TERMS_DIGEST,
      consentState: 'accepted',
      eventId: 'a'.repeat(64),
    }),
  ]);
  return saveHostProfile(await request(uid, {
    action: 'create',
    expectedUid: uid,
    profile: {
      displayName: 'Openstay Host',
      introduction,
      languages: ['en'],
    },
  }), db);
}

test('public host profile writes block clear details and warn on uncertain matches', async () => {
  const uid = 'screened-host-profile';
  await seedHost(uid, 'A welcoming place to stay and enjoy the city.');

  await assert.rejects(saveHostProfile(await request(uid, {
    action: 'update',
    expectedUid: uid,
    updates: { visibility: 'public', introduction: 'Email host@example.com to arrange a visit.' },
  }), db), (error) => error.code === 'invalid-argument'
    && /remove contact details, exact addresses, or coordinates/i.test(error.message)
    && !error.message.includes('host@example.com'));

  await assert.rejects(saveHostProfile(await request(uid, {
    action: 'update',
    expectedUid: uid,
    updates: { visibility: 'public', introduction: 'The reference number is 9876543210.' },
  }), db), (error) => error.code === 'failed-precondition'
    && /may contain contact or exact-location information/i.test(error.message)
    && /review it and remove anything private, then resubmit/i.test(error.message)
    && !error.message.includes('9876543210'));

  const corrected = await saveHostProfile(await request(uid, {
    action: 'update',
    expectedUid: uid,
    updates: {
      visibility: 'public',
      introduction: 'A welcoming place to stay and enjoy the city.',
    },
  }), db);
  assert.deepEqual(corrected, { saved: true });
  const saved = (await db.doc(`hostProfiles/${uid}`).get()).data();
  assert.equal(saved.visibility, 'public');
  assert.equal(saved.introduction, 'A welcoming place to stay and enjoy the city.');
});

test('host profile writes bind the target account to the authenticated UID', async () => {
  const uid = 'screened-host-profile-owner';
  await seedHost(uid, 'A welcoming place to stay and enjoy the city.');
  await assert.rejects(saveHostProfile(await request(uid, {
    action: 'update',
    expectedUid: 'another-member',
    updates: { visibility: 'public' },
  }), db), { code: 'invalid-argument' });
});

test('host profile creation requires current consent and active verified membership', async () => {
  const noConsentUid = 'host-profile-no-consent';
  await db.doc(`users/${noConsentUid}`).set({ accountStatus: 'active' });
  await assert.rejects(saveHostProfile(await request(noConsentUid, {
    action: 'create',
    expectedUid: noConsentUid,
    profile: { displayName: 'Openstay Host', languages: ['en'] },
  }), db), { code: 'failed-precondition' });

  const suspendedUid = 'host-profile-suspended';
  await db.doc(`users/${suspendedUid}`).set({ accountStatus: 'suspended' });
  await db.doc(`hostPrivate/${suspendedUid}`).set({
    uid: suspendedUid,
    termsVersion: HOST_PARTICIPATION_TERMS_VERSION,
    termsDigest: HOST_PARTICIPATION_TERMS_DIGEST,
    consentState: 'accepted',
    eventId: 'b'.repeat(64),
  });
  await assert.rejects(saveHostProfile(await request(suspendedUid, {
    action: 'create',
    expectedUid: suspendedUid,
    profile: { displayName: 'Openstay Host', languages: ['en'] },
  }), db), { code: 'failed-precondition' });

  await assert.rejects(saveHostProfile({
    ...request(noConsentUid, {
      action: 'create',
      expectedUid: noConsentUid,
      profile: { displayName: 'Openstay Host', languages: ['en'] },
    }),
    auth: { uid: noConsentUid, token: { email_verified: false } },
  }, db), { code: 'failed-precondition' });
});
