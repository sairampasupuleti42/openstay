import assert from 'node:assert/strict';
import { ensureTestSession } from './helpers/session-fixture.mjs';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { loadMyDashboardSummary } from '../lib/hosting/dashboard-summary.js';

if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT !== 'demo-openstay') {
  throw new Error('Dashboard summary tests require the demo-openstay Firestore emulator.');
}

const app = initializeApp({ projectId: 'demo-openstay' });
const db = getFirestore(app);
after(async () => deleteApp(app));

async function call(uid) {
  const sid = uid ? await ensureTestSession(db, uid) : undefined;
  return {
    auth: { uid, token: { email_verified: true , ...(sid ? { sid } : {})} },
    data: {},
  };
}

test('aggregates owner-scoped dashboard totals beyond a first page', async () => {
  const uid = `dashboard-${randomUUID()}`;
  const batchSize = 250;
  const writes = [];
  const add = (path, data) => writes.push({ path, data });

  add(`users/${uid}`, { uid, accountStatus: 'active' });
  add(`hostProfiles/${uid}`, { uid });
  for (let index = 0; index < batchSize; index += 1) {
    add(`hostingRequests/${uid}-traveller-${index}`, {
      travellerUid: uid,
      hostUid: `host-${index}`,
      status: 'pending',
    });
    add(`hostingRequests/${uid}-host-${index}`, {
      travellerUid: `traveller-${index}`,
      hostUid: uid,
      status: 'pending',
    });
    add(`listings/${uid}-${index}`, {
      hostUid: uid,
      status: ['draft', 'published', 'paused', 'archived'][index % 4],
    });
    add(`conversations/${uid}-${index}`, {
      participantUids: [uid, `peer-${index}`],
      unreadByUid: { [uid]: index % 4 },
    });
  }

  for (let offset = 0; offset < writes.length; offset += 400) {
    const batch = db.batch();
    for (const { path, data } of writes.slice(offset, offset + 400)) {
      batch.set(db.doc(path), data);
    }
    await batch.commit();
  }

  const summary = await loadMyDashboardSummary(await call(uid), db);
  assert.deepEqual(summary.travellerRequests, {
    total: batchSize,
    pendingCount: batchSize,
    activeNowCount: 0,
    upcomingCount: 0,
    pastCount: 0,
    cancelledCount: 0,
    declinedCount: 0,
    actionNeededCompletionCount: 0,
    completedCount: 0,
  });
  assert.deepEqual(summary.incomingRequests, summary.travellerRequests);
  assert.deepEqual(summary.listings, {
    total: batchSize,
    draft: 63,
    published: 63,
    paused: 62,
    archived: 62,
  });
  assert.equal(summary.unreadMessages, 373);
  assert.deepEqual(summary.warnings, []);
});

test('returns zero summaries for an eligible member with no dashboard records', async () => {
  const uid = `dashboard-empty-${randomUUID()}`;
  await db.doc(`users/${uid}`).set({ uid, accountStatus: 'active' });

  const summary = await loadMyDashboardSummary(await call(uid), db);
  assert.equal(summary.travellerRequests?.total, 0);
  assert.equal(summary.incomingRequests?.total, 0);
  assert.equal(summary.listings?.total, 0);
  assert.equal(summary.unreadMessages, 0);
  assert.deepEqual(summary.warnings, []);
});
