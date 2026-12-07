import assert from 'node:assert/strict';
import { ensureTestSession } from './helpers/session-fixture.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import {
  readDiscoverableMemberProfile,
  searchMembers,
  syncProjection,
  updateDiscoveryConsent,
  updateDiscoveryVisibility,
} from '../lib/trust-safety/discovery.js';

if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT !== 'demo-openstay') {
  throw new Error('Trust safety discovery tests require the demo-openstay Firestore emulator.');
}

const app = initializeApp({ projectId: 'demo-openstay' });
const db = getFirestore(app);
const runId = randomUUID();
const usernameSuffix = runId.replaceAll('-', '')
  .replace(/\d/g, (digit) => String.fromCharCode(97 + Number(digit)))
  .slice(0, 7);
after(async () => deleteApp(app));

const uid = (label) => `${label}-${runId}`;
const call = async (userId, data) => {
  const sid = userId ? await ensureTestSession(db, userId) : undefined;
  return {
  auth: userId ? { uid: userId, token: { email_verified: true , ...(sid ? { sid } : {})} } : undefined,
  data,
};
};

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
  return updateDiscoveryConsent(await call(userId, {
    enabled: true,
    idempotencyKey: `discovery-consent-enable-${suffix}-001`,
  }), db);
}

test('discovery is disabled by default and consent revocation removes the public projection', async () => {
  const viewerUid = uid('discovery-viewer');
  const memberUid = uid('discovery-opt-in');
  await Promise.all([
    seedProfile(viewerUid, `viewer_${usernameSuffix.slice(0, 5)}`),
    seedProfile(memberUid, `member_${usernameSuffix.slice(0, 5)}`),
  ]);
  assert.equal((await db.doc(`publicMemberDiscovery/${memberUid}`).get()).exists, false);
  const beforeConsent = await searchMembers(await call(viewerUid, {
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
  await updateDiscoveryConsent(await call(memberUid, {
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
  const shortId = usernameSuffix;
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
  const first = await searchMembers(await call(viewerUid, {
    filters: { country: 'India', city: 'Pune', role: 'traveller' },
    pageSize: 1,
    cursor: null,
  }), db);
  assert.equal(first.items.length, 1);
  assert.equal(first.hasMore, true);
  assert.equal(first.items[0].email, undefined);
  assert.equal(first.items[0].phoneNumber, undefined);
  const second = await searchMembers(await call(viewerUid, {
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
  await assert.rejects(searchMembers(await call(viewerUid, {
    filters: {},
    pageSize: 1,
    cursor: null,
  }), db), { code: 'failed-precondition' });
});

test('visibility updates preserve legacy defaults and immediately remove hidden fields from projections and search', async () => {
  const viewerUid = uid('visibility-viewer');
  const memberUid = uid('visibility-member');
  const shortId = usernameSuffix;
  await Promise.all([
    seedProfile(viewerUid, `view_${shortId}`),
    seedProfile(memberUid, `hidden_${shortId}`),
  ]);
  await optIn(memberUid, 'visibility');

  const legacyProjection = (await db.doc(`publicMemberDiscovery/${memberUid}`).get()).data();
  assert.equal(legacyProjection.bio, 'A short public profile.');
  assert.equal(legacyProjection.city, 'Pune');

  await updateDiscoveryVisibility(await call(memberUid, { field: 'bio', visible: false }), db);
  await Promise.all([
    updateDiscoveryVisibility(await call(memberUid, { field: 'city', visible: false }), db),
    updateDiscoveryVisibility(await call(memberUid, { field: 'interests', visible: false }), db),
  ]);
  const settings = (await db.doc(`memberDiscoverySettings/${memberUid}`).get()).data();
  assert.equal(settings.visibility.bio, false);
  assert.equal(settings.visibility.city, false);
  assert.equal(settings.visibility.interests, false);
  assert.equal(settings.visibility.country, true);

  const projection = (await db.doc(`publicMemberDiscovery/${memberUid}`).get()).data();
  assert.equal('bio' in projection, false);
  assert.equal('city' in projection, false);
  assert.equal('interests' in projection, false);
  const page = await searchMembers(await call(viewerUid, {
    filters: {},
    pageSize: 10,
    cursor: null,
  }), db);
  const result = page.items.find((member) => member.uid === memberUid);
  assert.ok(result);
  assert.equal('bio' in result, false);
  assert.equal('city' in result, false);
  assert.equal('interests' in result, false);
  assert.deepEqual(settings.visibility, {
    photoURL: true,
    bio: false,
    city: false,
    country: true,
    roles: true,
    languages: true,
    interests: false,
  });
});

test('profile lookup normalizes usernames and returns only visible profile fields and aggregate credibility', async () => {
  const viewerUid = uid('profile-viewer');
  const memberUid = uid('profile-member');
  const username = `profile_${usernameSuffix}`;
  await Promise.all([
    seedProfile(viewerUid, `reader_${usernameSuffix}`),
    seedProfile(memberUid, username),
  ]);
  await optIn(memberUid, 'profile');
  await updateDiscoveryVisibility(await call(memberUid, { field: 'bio', visible: false }), db);
  await db.doc(`profileReviewStats/${memberUid}`).set({
    uid: memberUid,
    reviewCount: 3,
    ratingTotal: 13,
    updatedAt: Timestamp.now(),
    reviewerUid: 'private-reviewer',
    requestId: 'private-request',
  });

  const response = await readDiscoverableMemberProfile(await call(viewerUid, {
    username: `  ${username.toUpperCase()}  `,
  }), db);
  assert.deepEqual(response, {
    profile: {
      displayName: `Member ${username}`,
      username,
      city: 'Pune',
      country: 'India',
      roles: ['traveller'],
      languages: ['en'],
      interests: ['walking'],
    },
    credibility: {
      reviewCount: 3,
      averageRating: 4.3,
    },
  });
  assert.equal('bio' in response.profile, false);
  assert.equal('email' in response.profile, false);
  assert.equal('phoneNumber' in response.profile, false);
  assert.equal('verificationStatus' in response.profile, false);
  assert.equal('reviewerUid' in response.credibility, false);
  assert.equal('requestId' in response.credibility, false);
});

test('profile lookup masks unavailable targets and enforces caller, restriction, block, and username validation', async () => {
  const viewerUid = uid('lookup-viewer');
  const blockedUid = uid('lookup-blocked');
  const reverseBlockedUid = uid('lookup-reverse-blocked');
  const restrictedUid = uid('lookup-restricted');
  const suspendedUid = uid('lookup-suspended');
  const revokedUid = uid('lookup-revoked');
  const shortId = usernameSuffix;
  await Promise.all([
    seedProfile(viewerUid, `lookup_${shortId}`),
    seedProfile(blockedUid, `blocked_${shortId}`),
    seedProfile(reverseBlockedUid, `reverse_${shortId}`),
    seedProfile(restrictedUid, `restricted_${shortId}`),
    seedProfile(suspendedUid, `suspended_${shortId}`),
    seedProfile(revokedUid, `revoked_${shortId}`),
  ]);
  await Promise.all([
    optIn(blockedUid, 'lookup-blocked'),
    optIn(reverseBlockedUid, 'lookup-reverse-blocked'),
    optIn(restrictedUid, 'lookup-restricted'),
    optIn(suspendedUid, 'lookup-suspended'),
    optIn(revokedUid, 'lookup-revoked'),
  ]);
  await db.doc(`userBlocks/${viewerUid}/blocked/${blockedUid}`).set({
    ownerUid: viewerUid,
    blockedUid,
  });
  await db.doc(`userBlocks/${reverseBlockedUid}/blocked/${viewerUid}`).set({
    ownerUid: reverseBlockedUid,
    blockedUid: viewerUid,
  });
  await db.doc(`userRestrictions/${restrictedUid}`).set({
    uid: restrictedUid,
    activeScopes: {
      DISCOVERY: {
        restrictionId: createHash('sha256').update('lookup-restricted').digest('hex'),
        expiresAt: Timestamp.fromMillis(Date.now() + 60_000),
      },
    },
  });
  await db.doc(`users/${suspendedUid}`).update({ accountStatus: 'suspended' });
  await updateDiscoveryConsent(await call(revokedUid, {
    enabled: false,
    idempotencyKey: 'discovery-consent-revoke-stale-projection-001',
  }), db);
  await db.doc(`publicMemberDiscovery/${revokedUid}`).set({
    uid: revokedUid,
    optedIn: true,
    displayName: `Member revoked_${shortId}`,
    username: `revoked_${shortId}`,
  });

  const unknown = await readDiscoverableMemberProfile(await call(viewerUid, {
    username: `missing_${shortId}`,
  }), db);
  const blocked = await readDiscoverableMemberProfile(await call(viewerUid, {
    username: `blocked_${shortId}`,
  }), db);
  const restricted = await readDiscoverableMemberProfile(await call(viewerUid, {
    username: `restricted_${shortId}`,
  }), db);
  const reverseBlocked = await readDiscoverableMemberProfile(await call(viewerUid, {
    username: `reverse_${shortId}`,
  }), db);
  const suspended = await readDiscoverableMemberProfile(await call(viewerUid, {
    username: `suspended_${shortId}`,
  }), db);
  const revokedWithStaleProjection = await readDiscoverableMemberProfile(await call(viewerUid, {
    username: `revoked_${shortId}`,
  }), db);
  assert.equal(unknown, null);
  assert.equal(blocked, null);
  assert.equal(restricted, null);
  assert.equal(reverseBlocked, null);
  assert.equal(suspended, null);
  assert.equal(revokedWithStaleProjection, null);

  await assert.rejects(readDiscoverableMemberProfile(await call(viewerUid, { username: 'bad/name' }), db),
    { code: 'invalid-argument' });
  await assert.rejects(readDiscoverableMemberProfile({
    auth: { uid: viewerUid, token: { email_verified: false } },
    data: { username: `blocked_${shortId}` },
  }, db), { code: 'failed-precondition' });

  await db.doc(`users/${viewerUid}`).update({ accountStatus: 'suspended' });
  await assert.rejects(readDiscoverableMemberProfile(await call(viewerUid, {
    username: `blocked_${shortId}`,
  }), db), { code: 'failed-precondition' });
  await db.doc(`users/${viewerUid}`).update({ accountStatus: 'active' });
  await db.doc(`userRestrictions/${viewerUid}`).set({
    uid: viewerUid,
    activeScopes: {
      DISCOVERY: {
        restrictionId: createHash('sha256').update('lookup-caller-restricted').digest('hex'),
        expiresAt: Timestamp.fromMillis(Date.now() + 60_000),
      },
    },
  });
  await assert.rejects(readDiscoverableMemberProfile(await call(viewerUid, {
    username: `blocked_${shortId}`,
  }), db), { code: 'failed-precondition' });
});

test('profile lookup rate limit serializes concurrent requests in the caller settings document', async () => {
  const viewerUid = uid('lookup-rate-viewer');
  const memberUid = uid('lookup-rate-member');
  const shortId = usernameSuffix;
  await Promise.all([
    seedProfile(viewerUid, `rate_${shortId}`),
    seedProfile(memberUid, `rate_target_${shortId}`),
  ]);
  await optIn(memberUid, 'lookup-rate');
  const recentLookups = Array.from({ length: 58 }, (_, index) =>
    Timestamp.fromMillis(Date.now() - (index + 1) * 1000),
  );
  await db.doc(`memberDiscoverySettings/${viewerUid}`).set({
    uid: viewerUid,
    profileLookupTimestamps: recentLookups,
  }, { merge: true });

  const outcomes = await Promise.allSettled(Array.from({ length: 5 }, async () =>
    readDiscoverableMemberProfile(await call(viewerUid, { username: `rate_target_${shortId}` }), db),
  ));
  assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 2);
  assert.equal(outcomes.filter((result) => result.status === 'rejected'
    && result.reason.code === 'resource-exhausted').length, 3);
  const settings = (await db.doc(`memberDiscoverySettings/${viewerUid}`).get()).data();
  assert.equal(settings.profileLookupTimestamps.length, 60);
});

test('profile lookup rate limit expires timestamps after the rolling hour', async () => {
  const viewerUid = uid('lookup-expiry-viewer');
  const memberUid = uid('lookup-expiry-member');
  const shortId = usernameSuffix;
  await Promise.all([
    seedProfile(viewerUid, `expire_${shortId}`),
    seedProfile(memberUid, `exp_target_${shortId}`),
  ]);
  await optIn(memberUid, 'lookup-expiry');
  const expiredLookups = Array.from({ length: 60 }, (_, index) =>
    Timestamp.fromMillis(Date.now() - 60 * 60 * 1000 - (index + 1) * 1000),
  );
  await db.doc(`memberDiscoverySettings/${viewerUid}`).set({
    uid: viewerUid,
    profileLookupTimestamps: expiredLookups,
  }, { merge: true });

  const response = await readDiscoverableMemberProfile(await call(viewerUid, {
    username: `exp_target_${shortId}`,
  }), db);
  assert.ok(response);
  const settings = (await db.doc(`memberDiscoverySettings/${viewerUid}`).get()).data();
  assert.equal(settings.profileLookupTimestamps.length, 1);
});
