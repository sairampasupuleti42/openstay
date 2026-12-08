import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { Timestamp } from 'firebase-admin/firestore';
import {
  listMyRequests,
  normalizeSupportMessage,
  submitRequest,
} from '../lib/support/member-support.js';

const app = initializeApp({ projectId: 'member-support-unit-tests' });
after(async () => deleteApp(app));

const sessionId = (uid) => createHash('sha256').update(uid).digest('hex');
const call = (uid, data, emailVerified = true) => ({
  auth: uid ? { uid, token: { email_verified: emailVerified, sid: sessionId(uid) } } : undefined,
  data,
});

function snapshot(path, data) {
  return {
    id: path.split('/').at(-1),
    exists: Boolean(data),
    data: () => data,
  };
}

function fakeDb(seed = {}) {
  const documents = new Map(Object.entries(seed));
  for (const uid of ['member-1', 'member-2']) {
    const sid = sessionId(uid);
    const createdAt = Timestamp.now();
    const cutoff = Timestamp.fromMillis(0);
    documents.set(`userSessions/${sid}`, {
      sessionId: sid,
      uid,
      mode: 'browser-session',
      createdAt,
      expiresAt: Timestamp.fromMillis(createdAt.toMillis() + 8 * 60 * 60 * 1000),
      revokedAt: null,
    });
    documents.set(`userSecurityState/${uid}`, { uid, disabled: false, revokedBefore: cutoff });
    const profilePath = `users/${uid}`;
    documents.set(profilePath, {
      ...(documents.get(profilePath) ?? {}),
      accountStatus: 'active',
      sessionRevokedBefore: cutoff,
    });
  }
  const reference = (path) => ({
    path,
    id: path.split('/').at(-1),
    get: async () => snapshot(path, documents.get(path)),
  });
  const db = {
    doc: reference,
    collection(name) {
      return {
        where(field, _operator, value) {
          const clauses = [[field, value]];
          const query = {
            orderBy() { return query; },
            limit() { return query; },
            startAfter(cursor) {
              query.after = cursor.id;
              return query;
            },
            async get() {
              const entries = [...documents.entries()]
                .filter(([path, data]) => path.startsWith(`${name}/`)
                  && clauses.every(([key, expected]) => data[key] === expected))
                .sort(([, left], [, right]) => right.createdAt.toMillis() - left.createdAt.toMillis());
              const start = query.after
                ? entries.findIndex(([path]) => path.split('/').at(-1) === query.after) + 1
                : 0;
              const docs = entries.slice(start).map(([path, data]) => ({
                id: path.split('/').at(-1),
                data: () => data,
              }));
              return { docs, size: docs.length };
            },
          };
          return query;
        },
      };
    },
    async runTransaction(work) {
      return work({
        get: async (ref) => snapshot(ref.path, documents.get(ref.path)),
        create(ref, data) {
          if (documents.has(ref.path)) throw new Error('document already exists');
          documents.set(ref.path, data);
        },
      });
    },
    documents,
  };
  return db;
}

test('normalizes bounded plain-text messages and rejects empty or oversized input', () => {
  assert.equal(normalizeSupportMessage(' \r\nHelp\u0000 me\r\n'), 'Help me');
  assert.throws(() => normalizeSupportMessage(' \u0000 '), { code: 'invalid-argument' });
  assert.throws(() => normalizeSupportMessage('x'.repeat(4001)), { code: 'invalid-argument' });
});

test('submission requires verified authentication, rejects unsupported fields, and stores only normalized input', async () => {
  const db = fakeDb();
  const data = { message: '  Help\u0000 me  ', idempotencyKey: 'support-request-key-0001' };
  await assert.rejects(submitRequest(call(null, data), db), { code: 'unauthenticated' });
  await assert.rejects(submitRequest(call('member-1', data, false), db), {
    code: 'failed-precondition',
  });
  await assert.rejects(submitRequest(call('member-1', { ...data, status: 'closed' }), db), {
    code: 'invalid-argument',
  });

  const result = await submitRequest(call('member-1', data), db);
  const stored = db.documents.get(`memberSupportRequests/${result.requestId}`);
  assert.equal(result.status, 'submitted');
  assert.equal(stored.memberUid, 'member-1');
  assert.equal(stored.message, 'Help me');
  assert.equal(stored.status, 'submitted');
  assert.ok(stored.createdAt instanceof Timestamp);
  assert.equal(stored.updatedAt.toMillis(), stored.createdAt.toMillis());
});

test('idempotent submissions do not duplicate records and reject key reuse with different content', async () => {
  const db = fakeDb();
  const key = 'support-request-idempotency-0001';
  const first = await submitRequest(call('member-1', { message: 'Help', idempotencyKey: key }), db);
  assert.deepEqual(
    await submitRequest(call('member-1', { message: ' Help ', idempotencyKey: key }), db),
    first,
  );
  await assert.rejects(
    submitRequest(call('member-1', { message: 'Different issue', idempotencyKey: key }), db),
    { code: 'already-exists' },
  );
  assert.equal(
    [...db.documents.keys()].filter((path) => path.startsWith('memberSupportRequests/')).length,
    1,
  );
});

test('history queries scope results to the caller and reject another member’s cursor', async () => {
  const now = Timestamp.now();
  const ownRequestId = 'a'.repeat(64);
  const otherRequestId = 'b'.repeat(64);
  const db = fakeDb({
    [`memberSupportRequests/${ownRequestId}`]: {
      memberUid: 'member-1', message: 'Mine', status: 'submitted', createdAt: now,
    },
    [`memberSupportRequests/${otherRequestId}`]: {
      memberUid: 'member-2', message: 'Not mine', status: 'submitted', createdAt: now,
    },
  });
  const page = await listMyRequests(call('member-1', { cursor: null }), db);
  assert.deepEqual(page.items.map(({ requestId }) => requestId), [ownRequestId]);
  await assert.rejects(
    listMyRequests(call('member-1', { cursor: otherRequestId }), db),
    { code: 'invalid-argument' },
  );
});
