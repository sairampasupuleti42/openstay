import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, test } from 'node:test';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { Timestamp } from 'firebase-admin/firestore';
import {
  addStaffCaseNote,
  getStaffCase,
  listMyRequests,
  listStaffCases,
  listStaffCaseNotes,
  readSupportCaseMetrics,
  setCaseAssignment,
  transitionCaseStatus,
} from '../lib/support/member-support.js';
import { purgeExpiredSupportRecords } from '../lib/support/retention.js';
import { purgeExpiredRecords, purgeExpiredSupportConflictDenials } from '../lib/trust-safety/retention.js';

const app = initializeApp({ projectId: 'support-case-management-tests' });
after(async () => deleteApp(app));

const CASE_ID = 'a'.repeat(64);
const now = Timestamp.fromMillis(Date.now());

function snapshot(ref, data) {
  return {
    id: ref.id,
    ref,
    exists: data !== undefined,
    data: () => data,
  };
}

function compareValues(left, right) {
  const leftValue = left instanceof Timestamp ? left.toMillis() : left;
  const rightValue = right instanceof Timestamp ? right.toMillis() : right;
  if (leftValue === rightValue) return 0;
  if (leftValue === undefined || leftValue === null) return -1;
  if (rightValue === undefined || rightValue === null) return 1;
  return leftValue < rightValue ? -1 : 1;
}

class FakeQuery {
  constructor(db, path) {
    this.db = db;
    this.path = path;
    this.filters = [];
    this.orders = [];
    this.maximum = Infinity;
    this.cursor = null;
  }

  where(field, operator, value) {
    this.filters.push([field, operator, value]);
    return this;
  }

  orderBy(field, direction = 'asc') {
    this.orders.push([typeof field === 'string' ? field : '__name__', direction]);
    return this;
  }

  limit(maximum) {
    this.maximum = maximum;
    return this;
  }

  doc(id) {
    return this.db.doc(`${this.path}/${id}`);
  }

  startAfter(cursor) {
    this.cursor = cursor;
    return this;
  }

  matching(documents = this.db.documents) {
    const prefix = `${this.path}/`;
    const results = [...documents.entries()]
      .filter(([path, data]) => {
        if (!path.startsWith(prefix) || path.slice(prefix.length).includes('/')) return false;
        return this.filters.every(([field, operator, expected]) => {
          const actual = field === '__name__' ? path.slice(prefix.length) : data[field];
          if (actual === undefined) return false;
          const comparison = compareValues(actual, expected);
          if (operator === '==') return actual === expected;
          if (operator === '!=') return comparison !== 0;
          if (operator === '>') return comparison > 0;
          if (operator === '>=') return comparison >= 0;
          if (operator === '<') return comparison < 0;
          if (operator === '<=') return comparison <= 0;
          return false;
        });
      })
      .sort(([leftPath, leftData], [rightPath, rightData]) => {
        for (const [field, direction] of this.orders) {
          const left = field === '__name__' ? leftPath.split('/').at(-1) : leftData[field];
          const right = field === '__name__' ? rightPath.split('/').at(-1) : rightData[field];
          const comparison = compareValues(left, right);
          if (comparison) return direction === 'desc' ? -comparison : comparison;
        }
        return leftPath.localeCompare(rightPath);
      });
    if (this.cursor) {
      if (typeof this.cursor === 'string') {
        return results.filter(([path]) => path.slice(prefix.length) > this.cursor);
      }
      const cursorId = this.cursor.id;
      const cursorIndex = results.findIndex(([path]) => path.split('/').at(-1) === cursorId);
      return results.slice(cursorIndex + 1);
    }
    return results;
  }

  async get(transactionContext) {
    const entries = this.matching(transactionContext?.documents).slice(0, this.maximum);
    if (transactionContext) {
      for (const [path] of entries) transactionContext.reads.add(path);
    }
    const docs = entries.map(([path, data]) => {
      const ref = this.db.doc(path);
      return {
        id: ref.id,
        ref,
        exists: true,
        data: () => data,
        createTime: this.db.createTimes.get(path),
        readTime: this.db.readTime,
      };
    });
    return { docs, size: docs.length, empty: docs.length === 0 };
  }

  count() {
    return new FakeAggregateQuery(this);
  }
}

class FakeAggregateQuery {
  constructor(query) {
    this.query = query;
  }

  async get(transactionContext) {
    const documents = transactionContext?.documents ?? this.query.db.documents;
    if (transactionContext) {
      this.query.db.transactionalAggregateReads++;
    } else {
      this.query.db.nonTransactionalAggregateReads++;
    }
    const count = this.query.matching(documents).length;
    if (transactionContext) {
      for (const [path] of this.query.matching(documents)) {
        transactionContext.reads.add(path);
      }
    }
    this.query.db.onAggregateRead?.();
    return { data: () => ({ count }) };
  }
}

function fakeDb(seed = {}, options = {}) {
  const documents = new Map(Object.entries(seed));
  const db = {
    documents,
    createTimes: new Map(Object.entries(options.createTimes ?? {})),
    readTime: options.readTime ?? now,
    onAggregateRead: options.onAggregateRead,
    beforeCommit: options.beforeCommit,
    transactionAttempts: 0,
    transactionalAggregateReads: 0,
    nonTransactionalAggregateReads: 0,
    doc(path) {
      const parts = path.split('/');
      return {
        path,
        id: parts.at(-1),
        parent: { id: parts.at(-2) },
        get: async () => {
          const ref = db.doc(path);
          return snapshot(ref, documents.get(path));
        },
        collection(name) {
          return db.collection(`${path}/${name}`);
        },
      };
    },
    collection(path) {
      return new FakeQuery(db, path);
    },
    collectionGroup(name) {
      return new FakeQuery(db, `__collection_group__/${name}`);
    },
    async runTransaction(work) {
      for (let attempt = 0; attempt < 5; attempt++) {
        db.transactionAttempts++;
        const readView = new Map(documents);
        const reads = new Set();
        const writes = [];
        const transaction = {
          get: async (target) => {
            if (target instanceof FakeAggregateQuery) {
              return target.get({ documents: readView, reads });
            }
            if (target instanceof FakeQuery) return target.get({ documents: readView, reads });
            reads.add(target.path);
            return snapshot(target, readView.get(target.path));
          },
          create(ref, data) {
            if (documents.has(ref.path)) throw new Error('document already exists');
            writes.push(() => documents.set(ref.path, data));
          },
          set(ref, data) {
            writes.push(() => documents.set(ref.path, data));
          },
          update(ref, data) {
            const current = documents.get(ref.path);
            if (!current) throw new Error('document does not exist');
            writes.push(() => documents.set(ref.path, { ...current, ...data }));
          },
          delete(ref) {
            writes.push(() => documents.delete(ref.path));
          },
        };
        const result = await work(transaction);
        db.beforeCommit?.({ attempt, documents, writes });
        if ([...reads].some((path) => documents.get(path) !== readView.get(path))) continue;
        for (const write of writes) write();
        return result;
      }
      throw new Error('transaction retry limit exceeded');
    },
    batch() {
      const deletes = [];
      return {
        delete(ref) { deletes.push(ref.path); },
        async commit() { for (const path of deletes) documents.delete(path); },
      };
    },
  };
  return db;
}

const sessionId = (uid) => createHash('sha256').update(uid).digest('hex');

function sessionUser(uid) {
  const sid = sessionId(uid);
  const createdAt = now;
  const cutoff = Timestamp.fromMillis(0);
  return {
    [`users/${uid}`]: { accountStatus: 'active', sessionRevokedBefore: cutoff },
    [`userSecurityState/${uid}`]: { uid, disabled: false, revokedBefore: cutoff },
    [`userSessions/${sid}`]: {
      sessionId: sid,
      uid,
      mode: 'browser-session',
      createdAt,
      expiresAt: Timestamp.fromMillis(createdAt.toMillis() + 8 * 60 * 60 * 1000),
      revokedAt: null,
    },
  };
}

function request(uid, data = {}) {
  return { auth: { uid, token: { email_verified: true, sid: sessionId(uid) } }, data };
}

function supportUser(uid, overrides = {}) {
  return {
    ...sessionUser(uid),
    [`staffRoles/${uid}`]: { role: 'SUPPORT', status: 'active' },
    [`userRestrictions/${uid}`]: { uid, activeScopes: {}, ...overrides },
  };
}

function staffCase(overrides = {}) {
  return {
    requestId: CASE_ID,
    memberUid: 'private-member-uid',
    message: 'A private member message',
    status: 'submitted',
    assignedTo: null,
    assignedAt: null,
    createdAt: now,
    statusUpdatedAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const denialActions = [
  'support_case_view_denied',
  'support_case_notes_view_denied',
  'support_case_assignment_denied',
  'support_case_status_denied',
  'support_case_note_denied',
];
const denialStatePath = 'retentionWorkerState/supportConflictDenials';
const retentionSeconds = 365 * 86_400;
const denialReadTime = new Timestamp(2_000_000_000, 500_000_000);
const expiredCreation = new Timestamp(denialReadTime.seconds - retentionSeconds, 500_000_000);

function denial(action, overrides = {}) {
  return { actorUid: 'support-1', action, outcome: 'denied', ...overrides };
}

test('conflict denial sweep uses server read-time metadata and exact retention boundaries', async () => {
  const seed = {};
  const createTimes = {};
  for (const [index, action] of denialActions.entries()) {
    const path = `auditLogs/expired-${index}`;
    seed[path] = denial(action);
    createTimes[path] = expiredCreation;
  }
  const recent = 'auditLogs/recent';
  const before = 'auditLogs/before-boundary';
  const unrelated = 'auditLogs/unrelated';
  seed[recent] = denial(denialActions[0]);
  createTimes[recent] = new Timestamp(expiredCreation.seconds, expiredCreation.nanoseconds + 1);
  seed[before] = denial(denialActions[0]);
  createTimes[before] = new Timestamp(expiredCreation.seconds - 1, 999_999_999);
  seed[unrelated] = { actorUid: 'support-1', action: 'other', outcome: 'denied' };
  createTimes[unrelated] = expiredCreation;
  const db = fakeDb(seed, { createTimes, readTime: denialReadTime });

  assert.equal((await purgeExpiredSupportConflictDenials(db)).deletedCount, 6);
  assert.equal(db.documents.has(recent), true);
  assert.equal(db.documents.has(unrelated), true);
  for (let index = 0; index < denialActions.length; index++) {
    assert.equal(db.documents.has(`auditLogs/expired-${index}`), false);
  }
  assert.deepEqual(db.documents.get(denialStatePath),
    Object.fromEntries(denialActions.map((action) => [action, null])));
});

test('denial sweep advances past malformed records without disclosing their fields', async () => {
  const action = denialActions[0];
  const malformed = {
    'auditLogs/01': denial(action, { caseId: CASE_ID, legalHold: true }),
    'auditLogs/02': denial(action, { actorUid: 'bad/uid' }),
    'auditLogs/03': denial(action, { outcome: 'success' }),
    'auditLogs/04': denial(action),
  };
  const seed = { ...malformed };
  const createTimes = {};
  for (let index = 0; index < 49; index++) {
    const path = `auditLogs/good-${String(index).padStart(2, '0')}`;
    seed[path] = denial(action);
    createTimes[path] = expiredCreation;
  }
  for (const path of Object.keys(malformed).slice(0, 3)) createTimes[path] = expiredCreation;
  const db = fakeDb(seed, { createTimes, readTime: denialReadTime });
  const logged = [];
  const originalWrite = process.stderr.write;
  process.stderr.write = (chunk) => { logged.push(String(chunk)); return true; };
  try {
    assert.equal((await purgeExpiredSupportConflictDenials(db)).deletedCount, 46);
  } finally {
    process.stderr.write = originalWrite;
  }
  assert.equal(logged.length, 2);
  const warning = logged.map((entry) => JSON.parse(entry)).find((entry) => entry.count === 4);
  assert.ok(warning);
  assert.equal(warning.count, 4);
  assert.equal(warning.action, action);
  assert.equal(logged[0].includes(CASE_ID), false);
  assert.equal(logged[0].includes('support-1'), false);
  assert.equal(db.documents.get(denialStatePath)[action], 'good-45');
  for (const path of Object.keys(malformed)) assert.ok(db.documents.has(path));
  assert.equal((await purgeExpiredSupportConflictDenials(db)).deletedCount, 3);
  assert.equal(db.documents.get(denialStatePath)[action], null);
});

test('denial sweep resumes deleted cursors, wraps, and bounds each action to 50 records', async () => {
  const seed = {};
  const createTimes = {};
  for (const action of denialActions) {
    for (let index = 0; index < 51; index++) {
      const path = `auditLogs/${action}-${String(index).padStart(2, '0')}`;
      seed[path] = denial(action);
      createTimes[path] = expiredCreation;
    }
  }
  const db = fakeDb(seed, { createTimes, readTime: denialReadTime });
  assert.equal((await purgeExpiredSupportConflictDenials(db)).deletedCount, 250);
  for (const action of denialActions) {
    assert.equal(db.documents.get(denialStatePath)[action], `${action}-49`);
    assert.equal(db.documents.has(`auditLogs/${action}-49`), false);
  }
  const inserted = 'auditLogs/early-insert';
  db.documents.set(inserted, denial(denialActions[0]));
  db.createTimes.set(inserted, expiredCreation);
  assert.equal((await purgeExpiredSupportConflictDenials(db)).deletedCount, 5);
  assert.equal(db.documents.has(inserted), true);
  assert.equal((await purgeExpiredSupportConflictDenials(db)).deletedCount, 1);
  assert.equal(db.documents.has(inserted), false);
});

test('denial sweep reports full, partial and empty pages per action without private log data', async () => {
  const seed = {};
  const createTimes = {};
  const counts = [50, 51, 49, 0, 1];
  for (const [actionIndex, action] of denialActions.entries()) {
    for (let index = 0; index < counts[actionIndex]; index++) {
      const path = `auditLogs/${action}-${String(index).padStart(2, '0')}`;
      seed[path] = denial(action);
      createTimes[path] = expiredCreation;
    }
  }
  let changed = false;
  const db = fakeDb(seed, {
    createTimes,
    readTime: denialReadTime,
    beforeCommit({ documents }) {
      if (changed) return;
      changed = true;
      const path = `auditLogs/${denialActions[0]}-00`;
      documents.set(path, { ...documents.get(path) });
    },
  });
  const logged = [];
  const originalWrite = process.stderr.write;
  let first;
  let second;
  process.stderr.write = (chunk) => { logged.push(String(chunk)); return true; };
  try {
    first = await purgeExpiredSupportConflictDenials(db);
    second = await purgeExpiredSupportConflictDenials(db);
  } finally {
    process.stderr.write = originalWrite;
  }
  assert.equal(first.deletedCount, 150);
  assert.deepEqual(first.actions, denialActions.map((action, index) => ({
    action, mayHaveMoreAfterCursor: index < 2,
  })));
  assert.equal(second.deletedCount, 1);
  assert.deepEqual(second.actions, denialActions.map((action) => ({
    action, mayHaveMoreAfterCursor: false,
  })));
  const warnings = logged.map((entry) => JSON.parse(entry));
  assert.deepEqual(warnings.map((entry) => entry.action), denialActions.slice(0, 2));
  for (const warning of warnings) {
    assert.deepEqual(Object.keys(warning).sort(), ['action', 'message', 'severity']);
    assert.equal(warning.severity, 'WARNING');
    assert.match(warning.message, /additional records may follow/);
    assert.equal(JSON.stringify(warning).includes('support-1'), false);
    assert.equal(JSON.stringify(warning).includes('auditLogs/'), false);
    assert.equal(JSON.stringify(warning).includes(CASE_ID), false);
  }
  assert.ok(db.transactionAttempts > 10);
});

test('scheduled retention logs a full denial page without claiming an empty backlog', async () => {
  const seed = {};
  const createTimes = {};
  for (let index = 0; index < 50; index++) {
    const path = `auditLogs/private-${String(index).padStart(2, '0')}`;
    seed[path] = denial(denialActions[0]);
    createTimes[path] = expiredCreation;
  }
  const db = fakeDb(seed, { createTimes, readTime: denialReadTime });
  const logged = [];
  const originalWrite = process.stderr.write;
  process.stderr.write = (chunk) => { logged.push(String(chunk)); return true; };
  try {
    assert.deepEqual(await purgeExpiredRecords(db, now), { deletedCount: 50 });
  } finally {
    process.stderr.write = originalWrite;
  }
  assert.equal(logged.length, 1);
  const warning = JSON.parse(logged[0]);
  assert.equal(warning.action, denialActions[0]);
  assert.match(warning.message, /additional records may follow/);
  assert.equal(logged[0].includes('private-'), false);
  assert.equal(logged[0].includes('support-1'), false);
});

test('denial sweep retries changed pages and atomically checkpoints only committed results', async () => {
  const path = 'auditLogs/case';
  const db = fakeDb({ [path]: denial(denialActions[0]) }, {
    createTimes: { [path]: expiredCreation },
    readTime: denialReadTime,
    beforeCommit({ attempt, documents }) {
      if (attempt === 0) documents.set(path, denial(denialActions[0], { legalHold: true }));
    },
  });
  assert.equal((await purgeExpiredSupportConflictDenials(db)).deletedCount, 0);
  assert.equal(db.transactionAttempts, 6);
  assert.equal(db.documents.get(path).legalHold, true);
  assert.equal(db.documents.get(denialStatePath)[denialActions[0]], null);
});

test('denial sweep retries after a document is recreated with a later creation time', async () => {
  const path = 'auditLogs/recreated';
  let db;
  db = fakeDb({ [path]: denial(denialActions[0]) }, {
    createTimes: { [path]: expiredCreation },
    readTime: denialReadTime,
    beforeCommit({ attempt, documents }) {
      if (attempt === 0) {
        documents.set(path, denial(denialActions[0]));
        db.createTimes.set(path, denialReadTime);
      }
    },
  });
  assert.equal((await purgeExpiredSupportConflictDenials(db)).deletedCount, 0);
  assert.ok(db.documents.has(path));
  assert.equal(db.transactionAttempts, 6);
});

test('denial sweep retains records when server read-time metadata is unavailable', async () => {
  const path = 'auditLogs/denial';
  const db = fakeDb({ [path]: denial(denialActions[0]) }, {
    createTimes: { [path]: expiredCreation },
  });
  db.readTime = undefined;
  assert.equal((await purgeExpiredSupportConflictDenials(db)).deletedCount, 0);
  assert.ok(db.documents.has(path));
});

test('failed page commits do not delete records or advance the checkpoint', async () => {
  const path = 'auditLogs/denial';
  const db = fakeDb({ [path]: denial(denialActions[0]) }, {
    createTimes: { [path]: expiredCreation },
    readTime: denialReadTime,
    beforeCommit() { throw new Error('transaction unavailable'); },
  });
  await assert.rejects(purgeExpiredSupportConflictDenials(db), /transaction unavailable/);
  assert.ok(db.documents.has(path));
  assert.equal(db.documents.has(denialStatePath), false);
  db.beforeCommit = undefined;
  assert.equal((await purgeExpiredSupportConflictDenials(db)).deletedCount, 1);
});

test('overlapping denial sweeps serialize through the checkpoint', async () => {
  const seed = {};
  const createTimes = {};
  for (let index = 0; index < 70; index++) {
    const path = `auditLogs/${String(index).padStart(2, '0')}`;
    seed[path] = denial(denialActions[0]);
    createTimes[path] = expiredCreation;
  }
  const db = fakeDb(seed, { createTimes, readTime: denialReadTime });
  const results = await Promise.all([
    purgeExpiredSupportConflictDenials(db),
    purgeExpiredSupportConflictDenials(db),
  ]);
  assert.equal(results[0].deletedCount + results[1].deletedCount, 70);
  assert.equal([...db.documents.keys()].filter((path) => path.startsWith('auditLogs/')).length, 0);
  assert.ok(db.transactionAttempts > 10);
});

test('denial sweep rejects malformed checkpoint state without changing audit documents', async () => {
  const path = 'auditLogs/denial';
  const db = fakeDb({
    [path]: denial(denialActions[0]),
    [denialStatePath]: { ...Object.fromEntries(denialActions.map((action) => [action, null])), extra: true },
  }, { createTimes: { [path]: expiredCreation }, readTime: denialReadTime });
  await assert.rejects(purgeExpiredSupportConflictDenials(db), /retention state requires attention/);
  assert.ok(db.documents.has(path));
});

test('scheduled retention keeps existing audits and adds denial deletions to its count', async () => {
  const expired = 'auditLogs/denial';
  const unrelated = 'auditLogs/success';
  const expiredSuccess = 'auditLogs/expired-success';
  const held = 'auditLogs/held';
  const malformed = 'auditLogs/denial-with-retention';
  const db = fakeDb({
    [expired]: denial(denialActions[0]),
    [unrelated]: { action: 'support_case_viewed', retentionAt: Timestamp.fromMillis(now.toMillis() + 10_000) },
    [expiredSuccess]: { action: 'support_case_viewed', retentionAt: now },
    [held]: { action: 'support_case_viewed', retentionAt: now, legalHold: true },
    [malformed]: denial(denialActions[0], { retentionAt: now }),
  }, { createTimes: { [expired]: expiredCreation, [malformed]: expiredCreation }, readTime: denialReadTime });
  assert.deepEqual(await purgeExpiredRecords(db, now), { deletedCount: 2 });
  assert.equal(db.documents.has(expired), false);
  assert.equal(db.documents.has(unrelated), true);
  assert.equal(db.documents.has(expiredSuccess), false);
  assert.equal(db.documents.has(held), true);
  assert.equal(db.documents.has(malformed), true);
});

test('only active, unrestricted SUPPORT staff can read support cases', async () => {
  const db = fakeDb({
    ...supportUser('support-1'),
    [`memberSupportRequests/${CASE_ID}`]: staffCase(),
  });
  const page = await listStaffCases(request('support-1', { cursor: null }), db);
  assert.equal(page.items.length, 1);
  assert.equal('message' in page.items[0], false);
  assert.equal('memberUid' in page.items[0], false);

  for (const role of ['MODERATOR', 'APPEALS_REVIEWER', 'SUPER_ADMIN']) {
    const deniedDb = fakeDb({
      ...sessionUser('staff-1'),
      'users/staff-1': { ...sessionUser('staff-1')['users/staff-1'], accountStatus: 'active' },
      'staffRoles/staff-1': { role, status: 'active' },
      'userRestrictions/staff-1': { uid: 'staff-1', activeScopes: {} },
      [`memberSupportRequests/${CASE_ID}`]: staffCase(),
    });
    await assert.rejects(
      listStaffCases(request('staff-1', { cursor: null }), deniedDb),
      { code: 'permission-denied' },
    );
  }

  const inactiveDb = fakeDb({
    ...supportUser('inactive', {}),
    'users/inactive': { accountStatus: 'deactivated' },
    [`memberSupportRequests/${CASE_ID}`]: staffCase(),
  });
  await assert.rejects(
    listStaffCases(request('inactive', { cursor: null }), inactiveDb),
    { code: 'failed-precondition' },
  );

  const restrictedDb = fakeDb({
    ...sessionUser('restricted'),
    'users/restricted': { ...sessionUser('restricted')['users/restricted'], accountStatus: 'active' },
    'staffRoles/restricted': { role: 'SUPPORT', status: 'active' },
    'userRestrictions/restricted': {
      uid: 'restricted',
      activeScopes: { HOSTING: { expiresAt: null } },
    },
    [`memberSupportRequests/${CASE_ID}`]: staffCase(),
  });
  await assert.rejects(
    listStaffCases(request('restricted', { cursor: null }), restrictedDb),
    { code: 'failed-precondition' },
  );
});

test('queue filters conflicts across pages and rejects a conflicted cursor', async () => {
  const seed = { ...supportUser('support-1') };
  const hidden = [];
  const visible = [];
  for (let index = 0; index < 85; index++) {
    const id = index.toString(16).padStart(64, '0');
    const conflicted = index < 40 || index % 4 === 0;
    seed[`memberSupportRequests/${id}`] = staffCase({
      memberUid: conflicted ? 'support-1' : 'another-member',
      updatedAt: Timestamp.fromMillis(now.toMillis() + 85 - index),
    });
    (conflicted ? hidden : visible).push(id);
  }
  const db = fakeDb(seed);
  const first = await listStaffCases(request('support-1', { cursor: null }), db);
  const second = await listStaffCases(request('support-1', { cursor: first.nextCursor }), db);
  assert.deepEqual([...first.items, ...second.items].map((item) => item.caseId), visible);
  assert.equal(first.items.length, 25);
  assert.equal(second.nextCursor, null);
  assert.equal(hidden.some((id) => JSON.stringify([first, second]).includes(id)), false);
  await assert.rejects(listStaffCases(request('support-1', { cursor: hidden[0] }), db), {
    code: 'invalid-argument',
  });
  const audits = [...db.documents.values()].filter((item) => item.action);
  assert.equal(audits.length, 2);
  assert.ok(audits.every((item) => item.action === 'support_cases_listed'));
});

test('self-conflicts deny detail, notes and mutations with minimal audit payloads', async () => {
  const path = `memberSupportRequests/${CASE_ID}`;
  const db = fakeDb({
    ...supportUser('support-1'),
    ...supportUser('support-2'),
    [path]: staffCase({ memberUid: 'support-1', assignedTo: 'support-1' }),
    [`${path}/notes/note-1`]: { actorUid: 'support-2', note: 'private note', createdAt: now },
  });
  const original = db.documents.get(path);
  const calls = [
    () => getStaffCase(request('support-1', { caseId: CASE_ID }), db),
    () => listStaffCaseNotes(request('support-1', { caseId: CASE_ID, cursor: null }), db),
    () => setCaseAssignment(request('support-1', {
      caseId: CASE_ID, assigneeUid: 'support-2', reason: 'private reason',
    }), db),
    () => transitionCaseStatus(request('support-1', {
      caseId: CASE_ID, expectedStatus: 'submitted', status: 'in_progress', reason: 'private reason',
    }), db),
    () => addStaffCaseNote(request('support-1', {
      caseId: CASE_ID, note: 'private new note', idempotencyKey: 'support-note-key-0001',
    }), db),
    () => setCaseAssignment(request('support-2', {
      caseId: CASE_ID, assigneeUid: 'support-1', reason: 'private reason',
    }), db),
  ];
  for (const call of calls) await assert.rejects(call(), { code: 'permission-denied' });
  assert.deepEqual(db.documents.get(path), original);
  assert.equal([...db.documents.keys()].filter((key) => key.startsWith(`${path}/notes/`)).length, 1);
  const audits = [...db.documents.entries()]
    .filter(([key]) => key.startsWith('auditLogs/'))
    .map(([, value]) => value);
  assert.deepEqual(audits.map((entry) => entry.action), [
    'support_case_view_denied',
    'support_case_notes_view_denied',
    'support_case_assignment_denied',
    'support_case_status_denied',
    'support_case_note_denied',
    'support_case_assignment_denied',
  ]);
  for (const [index, entry] of audits.entries()) {
    assert.deepEqual(Object.keys(entry).sort(), ['action', 'actorUid', 'outcome']);
    assert.equal(entry.actorUid, index === 5 ? 'support-2' : 'support-1');
    assert.equal(entry.outcome, 'denied');
  }
  await assert.rejects(getStaffCase(request('support-1', {
    caseId: CASE_ID, memberUid: 'another-member',
  }), db), { code: 'invalid-argument' });
});

test('a note replay is denied if its case becomes self-conflicted', async () => {
  const path = `memberSupportRequests/${CASE_ID}`;
  const db = fakeDb({
    ...supportUser('support-1'),
    [path]: staffCase({ assignedTo: 'support-1' }),
  });
  const input = { caseId: CASE_ID, note: 'note', idempotencyKey: 'support-note-key-0001' };
  await addStaffCaseNote(request('support-1', input), db);
  db.documents.set(path, { ...db.documents.get(path), memberUid: 'support-1' });
  await assert.rejects(addStaffCaseNote(request('support-1', input), db), {
    code: 'permission-denied',
  });
});

test('non-conflicted unassigned staff can triage and reassign but cannot write status or notes', async () => {
  const path = `memberSupportRequests/${CASE_ID}`;
  const db = fakeDb({
    ...supportUser('support-1'),
    ...supportUser('support-2'),
    [path]: staffCase({ assignedTo: 'support-2' }),
  });
  assert.equal((await listStaffCases(request('support-1', { cursor: null }), db)).items.length, 1);
  assert.equal((await getStaffCase(request('support-1', { caseId: CASE_ID }), db)).caseId, CASE_ID);
  assert.deepEqual(await listStaffCaseNotes(request('support-1', { caseId: CASE_ID, cursor: null }), db),
    { items: [], nextCursor: null });
  await assert.rejects(transitionCaseStatus(request('support-1', {
    caseId: CASE_ID, expectedStatus: 'submitted', status: 'in_progress', reason: 'Begin',
  }), db), { code: 'permission-denied' });
  await assert.rejects(addStaffCaseNote(request('support-1', {
    caseId: CASE_ID, note: 'note', idempotencyKey: 'support-note-key-0001',
  }), db), { code: 'permission-denied' });
  assert.deepEqual(await setCaseAssignment(request('support-1', {
    caseId: CASE_ID, assigneeUid: 'support-1', reason: 'Reassign',
  }), db), { caseId: CASE_ID, assignedTo: 'support-1', changed: true });
  assert.equal(db.documents.get(path).assignedTo, 'support-1');
});

test('transaction retries recheck conflicts and commit only the final audit', async () => {
  const path = `memberSupportRequests/${CASE_ID}`;
  for (const initialOwner of ['support-1', 'another-member']) {
    const db = fakeDb({
      ...supportUser('support-1'),
      [path]: staffCase({ memberUid: initialOwner, assignedTo: 'support-1' }),
    }, {
      beforeCommit({ attempt, documents }) {
        if (attempt === 0) documents.set(path, {
          ...documents.get(path),
          memberUid: initialOwner === 'support-1' ? 'another-member' : 'support-1',
        });
      },
    });
    const operation = transitionCaseStatus(request('support-1', {
      caseId: CASE_ID, expectedStatus: 'submitted', status: 'in_progress', reason: 'Begin',
    }), db);
    if (initialOwner === 'support-1') {
      assert.equal((await operation).status, 'in_progress');
    } else {
      await assert.rejects(operation, { code: 'permission-denied' });
      assert.equal(db.documents.get(path).status, 'submitted');
    }
    assert.equal(db.transactionAttempts, 2);
    const audits = [...db.documents.values()].filter((entry) => entry.action);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].action, initialOwner === 'support-1'
      ? 'support_case_status_changed' : 'support_case_status_denied');
  }
});

test('assignment retries recheck target conflict and staff eligibility', async () => {
  const path = `memberSupportRequests/${CASE_ID}`;
  for (const change of ['member', 'role']) {
    const db = fakeDb({
      ...supportUser('support-1'),
      ...supportUser('support-2'),
      [path]: staffCase({ assignedTo: 'support-1' }),
    }, {
      beforeCommit({ attempt, documents }) {
        if (attempt !== 0) return;
        if (change === 'member') {
          documents.set(path, { ...documents.get(path), memberUid: 'support-2' });
        } else {
          documents.set('staffRoles/support-2', { role: 'SUPPORT', status: 'inactive' });
        }
      },
    });
    await assert.rejects(setCaseAssignment(request('support-1', {
      caseId: CASE_ID, assigneeUid: 'support-2', reason: 'Reassign',
    }), db), { code: 'permission-denied' });
    assert.equal(db.documents.get(path).assignedTo, 'support-1');
    assert.equal(db.transactionAttempts, 2);
    const audits = [...db.documents.values()].filter((entry) => entry.action);
    assert.equal(audits.length, change === 'member' ? 1 : 0);
    if (audits.length) assert.deepEqual(audits[0], {
      actorUid: 'support-1', action: 'support_case_assignment_denied', outcome: 'denied',
    });
  }
});

test('a retried conflict denial does not commit when actor eligibility is revoked', async () => {
  const db = fakeDb({
    ...supportUser('support-1'),
    [`memberSupportRequests/${CASE_ID}`]: staffCase({ memberUid: 'support-1' }),
  }, {
    beforeCommit({ attempt, documents }) {
      if (attempt === 0) {
        documents.set('staffRoles/support-1', { role: 'SUPPORT', status: 'inactive' });
      }
    },
  });
  await assert.rejects(getStaffCase(request('support-1', { caseId: CASE_ID }), db), {
    code: 'permission-denied',
  });
  assert.equal(db.transactionAttempts, 2);
  assert.equal([...db.documents.keys()].some((path) => path.startsWith('auditLogs/')), false);
});

test('member history remains owner-scoped and excludes assignment and staff notes', async () => {
  const memberCase = staffCase();
  const db = fakeDb({
    ...sessionUser('member-1'),
    [`memberSupportRequests/${CASE_ID}`]: memberCase,
    [`memberSupportRequests/${'b'.repeat(64)}`]: {
      ...staffCase(),
      memberUid: 'another-member',
    },
    [`memberSupportRequests/${CASE_ID}/notes/note-1`]: {
      actorUid: 'support-1',
      note: 'Private staff note',
      createdAt: now,
    },
  });
  const result = await listMyRequests(request('member-1', { cursor: null }), db);
  assert.equal(result.items.length, 0);

  memberCase.memberUid = 'member-1';
  const ownDb = fakeDb({
    ...sessionUser('member-1'),
    [`memberSupportRequests/${CASE_ID}`]: {
      ...memberCase,
      assignedTo: 'support-1',
    },
    [`memberSupportRequests/${CASE_ID}/notes/note-1`]: {
      actorUid: 'support-1',
      note: 'Private staff note',
      createdAt: now,
    },
  });
  const own = await listMyRequests(request('member-1', { cursor: null }), ownDb);
  assert.equal(own.items.length, 1);
  assert.equal('assignedTo' in own.items[0], false);
  assert.equal('notes' in own.items[0], false);
  assert.equal(JSON.stringify(own).includes('Private staff note'), false);
});

test('assignment is limited to eligible SUPPORT staff and status changes follow the approved transitions', async () => {
  const db = fakeDb({
    ...supportUser('support-1'),
    ...supportUser('support-2'),
    ...sessionUser('member-1'),
    'users/member-1': { ...sessionUser('member-1')['users/member-1'], accountStatus: 'active' },
    'userRestrictions/member-1': { uid: 'member-1', activeScopes: {} },
    [`memberSupportRequests/${CASE_ID}`]: staffCase(),
  });
  await assert.rejects(setCaseAssignment(request('support-1', {
    caseId: CASE_ID,
    assigneeUid: 'member-1',
    reason: 'Assign handler',
  }), db), { code: 'permission-denied' });

  await setCaseAssignment(request('support-1', {
    caseId: CASE_ID,
    assigneeUid: 'support-2',
    reason: 'Route to the appropriate handler',
  }), db);
  await assert.rejects(transitionCaseStatus(request('support-1', {
    caseId: CASE_ID,
    expectedStatus: 'submitted',
    status: 'in_progress',
    reason: 'Begin review',
  }), db), { code: 'permission-denied' });

  await setCaseAssignment(request('support-2', {
    caseId: CASE_ID,
    assigneeUid: 'support-2',
    reason: 'Take ownership',
  }), db);
  const started = await transitionCaseStatus(request('support-2', {
    caseId: CASE_ID,
    expectedStatus: 'submitted',
    status: 'in_progress',
    reason: 'Begin review',
  }), db);
  assert.equal(started.status, 'in_progress');

  await assert.rejects(transitionCaseStatus(request('support-2', {
    caseId: CASE_ID,
    expectedStatus: 'in_progress',
    status: 'submitted',
    reason: 'Invalid reverse transition',
  }), db), { code: 'failed-precondition' });
  await assert.rejects(transitionCaseStatus(request('support-2', {
    caseId: CASE_ID,
    expectedStatus: 'in_progress',
    status: 'waiting_for_member',
    reason: 'No member reply channel exists',
  }), db), { code: 'failed-precondition' });
  await transitionCaseStatus(request('support-2', {
    caseId: CASE_ID,
    expectedStatus: 'in_progress',
    status: 'resolved',
    reason: 'Member issue is resolved',
  }), db);
  await transitionCaseStatus(request('support-2', {
    caseId: CASE_ID,
    expectedStatus: 'resolved',
    status: 'closed',
    reason: 'Close after resolution',
  }), db);
  const closedCase = db.documents.get(`memberSupportRequests/${CASE_ID}`);
  assert.equal(closedCase.status, 'closed');
  assert.equal(
    closedCase.retentionAt.toMillis(),
    closedCase.closedAt.toMillis() + 365 * 86_400_000,
  );
  await assert.rejects(setCaseAssignment(request('support-2', {
    caseId: CASE_ID,
    assigneeUid: null,
    reason: 'Attempt to reassign closed case',
  }), db), { code: 'failed-precondition' });
});

test('notes are staff-only, assigned-handler controlled, and audit entries omit note content', async () => {
  const db = fakeDb({
    ...supportUser('support-1'),
    ...supportUser('support-2'),
    ...sessionUser('member-1'),
    [`memberSupportRequests/${CASE_ID}`]: staffCase({ assignedTo: 'support-1' }),
  });
  await assert.rejects(addStaffCaseNote(request('support-2', {
    caseId: CASE_ID,
    note: 'Unauthorized note',
    idempotencyKey: 'support-note-key-0001',
  }), db), { code: 'permission-denied' });

  const noteInput = {
    caseId: CASE_ID,
    note: 'Private staff note',
    idempotencyKey: 'support-note-key-0001',
  };
  const added = await addStaffCaseNote(request('support-1', noteInput), db);
  assert.deepEqual(await addStaffCaseNote(request('support-1', noteInput), db), added);
  assert.equal([...db.documents.keys()].filter((path) =>
    path.startsWith(`memberSupportRequests/${CASE_ID}/notes/`)).length, 1);
  const detail = await getStaffCase(request('support-1', { caseId: CASE_ID }), db);
  assert.equal(detail.notes[0].note, 'Private staff note');
  assert.equal('memberUid' in detail, false);

  const member = await listMyRequests(request('member-1', { cursor: null }), db);
  assert.equal(JSON.stringify(member).includes('Private staff note'), false);
  const audit = [...db.documents.entries()]
    .filter(([path]) => path.startsWith('auditLogs/'))
    .map(([, data]) => data);
  assert.ok(audit.some((entry) => entry.action === 'support_case_note_added'));
  assert.equal(audit.some((entry) => entry.note === 'Private staff note'), false);
});

test('support retention honors the closure deadline, deletes notes retry-safely, and preserves audit evidence', async () => {
  const closedAt = Timestamp.fromMillis(now.toMillis() - 365 * 86_400_000);
  const retentionAt = Timestamp.fromMillis(closedAt.toMillis() + 365 * 86_400_000);
  const seed = {
    ...supportUser('support-1'),
    [`memberSupportRequests/${CASE_ID}`]: staffCase({
      status: 'closed',
      assignedTo: 'support-1',
      closedAt,
      retentionAt,
    }),
    [`memberSupportRequests/${CASE_ID}/notes/note-1`]: {
      actorUid: 'support-1',
      note: 'Retained until case expiry',
      createdAt: now,
    },
  };
  const db = fakeDb(seed);
  const beforeDeadline = await purgeExpiredSupportRecords(
    db,
    Timestamp.fromMillis(retentionAt.toMillis() - 1),
  );
  assert.equal(beforeDeadline.casesDeleted, 0);
  assert.ok(db.documents.has(`memberSupportRequests/${CASE_ID}`));

  const due = await purgeExpiredSupportRecords(db, retentionAt);
  assert.equal(due.casesDeleted, 1);
  assert.equal(due.notesDeleted, 1);
  assert.equal(db.documents.has(`memberSupportRequests/${CASE_ID}`), false);
  const deletionAudit = [...db.documents.values()].find((entry) =>
    entry.action === 'support_case_content_deleted');
  assert.ok(deletionAudit);
  assert.equal('message' in deletionAudit, false);
  assert.equal('note' in deletionAudit, false);

  const manyNotesId = 'c'.repeat(64);
  const manyNotesSeed = {
    [`memberSupportRequests/${manyNotesId}`]: staffCase({
      status: 'closed',
      closedAt,
      retentionAt,
    }),
  };
  for (let index = 0; index < 401; index++) {
    manyNotesSeed[`memberSupportRequests/${manyNotesId}/notes/note-${index}`] = {
      actorUid: 'support-1',
      note: `Note ${index}`,
      createdAt: now,
    };
  }
  const retryDb = fakeDb(manyNotesSeed);
  const firstPass = await purgeExpiredSupportRecords(retryDb, retentionAt);
  assert.deepEqual(firstPass, { casesDeleted: 0, notesDeleted: 400 });
  assert.ok(retryDb.documents.has(`memberSupportRequests/${manyNotesId}`));
  const retryPass = await purgeExpiredSupportRecords(retryDb, retentionAt);
  assert.deepEqual(retryPass, { casesDeleted: 1, notesDeleted: 1 });
  assert.equal(retryDb.documents.has(`memberSupportRequests/${manyNotesId}`), false);

  const activeCaseDb = fakeDb({
    [`memberSupportRequests/${'d'.repeat(64)}`]: staffCase({
      status: 'in_progress',
      closedAt,
      retentionAt,
    }),
  });
  const activeCaseResult = await purgeExpiredSupportRecords(activeCaseDb, retentionAt);
  assert.equal(activeCaseResult.casesDeleted, 0);
  assert.ok(activeCaseDb.documents.has(`memberSupportRequests/${'d'.repeat(64)}`));
});

test('support aggregates withhold all counts unless every approved privacy bucket is at least five', async () => {
  const seed = { ...supportUser('support-1') };
  const counts = { submitted: 5, in_progress: 5, resolved: 5, closed: 5 };
  let index = 0;
  for (const [caseStatus, count] of Object.entries(counts)) {
    for (let item = 0; item < count; item++) {
      const caseId = index.toString(16).padStart(64, '0');
      seed[`memberSupportRequests/${caseId}`] = staffCase({
        status: caseStatus,
        assignedTo: caseStatus !== 'closed' && item < 3 ? `support-${item}` : null,
      });
      index++;
    }
  }
  const db = fakeDb(seed);
  const metrics = await readSupportCaseMetrics(request('support-1'), db);
  assert.equal(metrics.available, true);
  assert.equal(metrics.openCases, 15);
  assert.deepEqual(metrics.statusDistribution, counts);
  assert.equal(metrics.workload.assigned, 9);
  assert.equal(metrics.workload.unassigned, 6);
  assert.equal(JSON.stringify(metrics).includes('private-member-uid'), false);
  db.documents.set(`memberSupportRequests/${'f'.repeat(64)}`, staffCase({
    status: 'waiting_for_member',
  }));
  assert.deepEqual(
    await readSupportCaseMetrics(request('support-1'), db),
    { available: false },
  );

  const smallDb = fakeDb({
    ...supportUser('support-1'),
    ...Object.fromEntries(Array.from({ length: 4 }, (_, item) => [
      `memberSupportRequests/${item.toString(16).padStart(64, '0')}`,
      staffCase({ status: 'submitted' }),
    ])),
  });
  const suppressed = await readSupportCaseMetrics(request('support-1'), smallDb);
  assert.deepEqual(suppressed, { available: false });
});

test('metrics exclude conflicted cases before status, waiting and workload suppression', async () => {
  const seed = { ...supportUser('support-1') };
  let index = 0;
  for (const caseStatus of ['submitted', 'in_progress', 'resolved', 'closed']) {
    for (let item = 0; item < 5; item++) {
      const path = `memberSupportRequests/${(index++).toString(16).padStart(64, '0')}`;
      seed[path] = staffCase({
        status: caseStatus,
        assignedTo: caseStatus !== 'closed' && item < 2 ? 'support-2' : null,
      });
    }
  }
  const ownAssigned = `memberSupportRequests/${(index++).toString(16).padStart(64, '0')}`;
  const ownUnassigned = `memberSupportRequests/${(index++).toString(16).padStart(64, '0')}`;
  const ownWaiting = `memberSupportRequests/${(index++).toString(16).padStart(64, '0')}`;
  seed[ownAssigned] = staffCase({ memberUid: 'support-1', assignedTo: 'support-2' });
  seed[ownUnassigned] = staffCase({ memberUid: 'support-1' });
  seed[ownWaiting] = staffCase({ memberUid: 'support-1', status: 'waiting_for_member' });
  const db = fakeDb(seed);
  assert.deepEqual(await readSupportCaseMetrics(request('support-1'), db), {
    available: true,
    openCases: 15,
    statusDistribution: { submitted: 5, in_progress: 5, resolved: 5, closed: 5 },
    workload: { assigned: 6, unassigned: 9 },
  });
  const eligible = '0'.repeat(64);
  const path = `memberSupportRequests/${eligible}`;
  db.documents.set(path, { ...db.documents.get(path), memberUid: 'support-1' });
  assert.deepEqual(await readSupportCaseMetrics(request('support-1'), db), { available: false });
  db.documents.set(path, { ...db.documents.get(path), memberUid: 'another-member' });
  assert.equal((await readSupportCaseMetrics(request('support-1'), db)).available, true);
  const audits = [...db.documents.values()].filter((item) => item.action);
  assert.ok(audits.every((item) => item.action === 'support_case_metrics_viewed'));
});

test('metrics retry when a counted case becomes self-conflicted', async () => {
  const seed = { ...supportUser('support-1') };
  let index = 0;
  for (const caseStatus of ['submitted', 'in_progress', 'resolved', 'closed']) {
    for (let item = 0; item < 5; item++) {
      seed[`memberSupportRequests/${(index++).toString(16).padStart(64, '0')}`] = staffCase({
        status: caseStatus,
        assignedTo: caseStatus !== 'closed' && item < 2 ? 'support-2' : null,
      });
    }
  }
  const path = `memberSupportRequests/${'0'.repeat(64)}`;
  let db;
  let changed = false;
  db = fakeDb(seed, {
    onAggregateRead() {
      if (changed) return;
      changed = true;
      db.documents.set(path, { ...db.documents.get(path), memberUid: 'support-1' });
    },
  });
  assert.deepEqual(await readSupportCaseMetrics(request('support-1'), db), { available: false });
  assert.equal(db.transactionAttempts, 2);
  assert.equal(db.transactionalAggregateReads, 16);
  assert.equal(db.nonTransactionalAggregateReads, 0);
  const audits = [...db.documents.values()].filter((item) => item.action);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].outcome, 'suppressed');
});

test('conflict filtering suppresses workload buckets at four and releases them at five', async () => {
  for (const bucket of ['assigned', 'unassigned']) {
    const seed = { ...supportUser('support-1') };
    const candidates = [];
    let index = 0;
    for (const caseStatus of ['submitted', 'in_progress', 'resolved', 'closed']) {
      for (let item = 0; item < 6; item++) {
        const path = `memberSupportRequests/${(index++).toString(16).padStart(64, '0')}`;
        const assigned = caseStatus !== 'closed' && (bucket === 'assigned' ? item < 2 : item < 4);
        seed[path] = staffCase({ status: caseStatus, assignedTo: assigned ? 'support-2' : null });
        if (caseStatus !== 'closed' && item === (bucket === 'assigned' ? 0 : 4)) {
          candidates.push(path);
        }
      }
    }
    const db = fakeDb(seed);
    for (const path of candidates.slice(0, 2)) {
      db.documents.set(path, { ...db.documents.get(path), memberUid: 'support-1' });
    }
    assert.deepEqual(await readSupportCaseMetrics(request('support-1'), db), { available: false });
    const path = candidates[0];
    db.documents.set(path, { ...db.documents.get(path), memberUid: 'another-member' });
    const metrics = await readSupportCaseMetrics(request('support-1'), db);
    assert.equal(metrics.available, true);
    assert.equal(metrics.workload[bucket], 5);
  }
});

test('support aggregates use one snapshot when cases close between count reads', async () => {
  const seed = { ...supportUser('support-1') };
  const unassignedPaths = [];
  let index = 0;
  for (const caseStatus of ['submitted', 'in_progress', 'resolved', 'closed']) {
    for (let item = 0; item < 5; item++) {
      const path = `memberSupportRequests/${(index++).toString(16).padStart(64, '0')}`;
      const assigned = caseStatus !== 'closed' && (
        (caseStatus !== 'resolved' && item < 2) || (caseStatus === 'resolved' && item === 0)
      );
      seed[path] = staffCase({ status: caseStatus, assignedTo: assigned ? 'support-1' : null });
      if (caseStatus !== 'closed' && !assigned) unassignedPaths.push(path);
    }
  }
  let reads = 0;
  let db;
  db = fakeDb(seed, {
    onAggregateRead() {
      if (++reads !== 5) return;
      for (const path of unassignedPaths.slice(0, 6)) {
        db.documents.set(path, { ...db.documents.get(path), status: 'closed' });
      }
    },
  });

  assert.deepEqual(await readSupportCaseMetrics(request('support-1'), db), { available: false });
  assert.equal(db.transactionAttempts, 2);
  assert.equal(db.transactionalAggregateReads, 16);
  assert.equal(db.nonTransactionalAggregateReads, 0);
  assert.deepEqual(await readSupportCaseMetrics(request('support-1'), db), { available: false });
});

test('support workload suppresses assigned or unassigned buckets of four but permits five', async () => {
  const seed = { ...supportUser('support-1') };
  let index = 0;
  let fifthUnassignedPath;
  const assignedPaths = [];
  for (const caseStatus of ['submitted', 'in_progress', 'resolved', 'closed']) {
    for (let item = 0; item < 5; item++) {
      const path = `memberSupportRequests/${(index++).toString(16).padStart(64, '0')}`;
      const unassigned = caseStatus === 'submitted' && item < 4;
      seed[path] = staffCase({
        status: caseStatus,
        assignedTo: caseStatus === 'closed' || unassigned ? null : 'support-1',
      });
      if (caseStatus === 'submitted' && item === 4) fifthUnassignedPath = path;
      if (caseStatus !== 'closed' && !unassigned) assignedPaths.push(path);
    }
  }
  const db = fakeDb(seed);
  assert.deepEqual(await readSupportCaseMetrics(request('support-1'), db), { available: false });
  db.documents.set(fifthUnassignedPath, {
    ...db.documents.get(fifthUnassignedPath),
    assignedTo: null,
  });
  const metrics = await readSupportCaseMetrics(request('support-1'), db);
  assert.equal(metrics.available, true);
  assert.deepEqual(metrics.workload, { assigned: 10, unassigned: 5 });
  for (const path of assignedPaths.slice(1, 7)) {
    db.documents.set(path, { ...db.documents.get(path), assignedTo: null });
  }
  assert.deepEqual(await readSupportCaseMetrics(request('support-1'), db), { available: false });
  const reassigned = assignedPaths[1];
  db.documents.set(reassigned, { ...db.documents.get(reassigned), assignedTo: 'support-1' });
  const minimumAssigned = await readSupportCaseMetrics(request('support-1'), db);
  assert.equal(minimumAssigned.available, true);
  assert.deepEqual(minimumAssigned.workload, { assigned: 5, unassigned: 10 });
});

test('metrics transaction retries authorization after concurrent role or restriction changes', async () => {
  for (const changedPath of ['staffRoles/support-1', 'userRestrictions/support-1']) {
    let db;
    let changed = false;
    db = fakeDb(supportUser('support-1'), {
      onAggregateRead() {
        if (changed) return;
        changed = true;
        db.documents.set(changedPath, changedPath.startsWith('staffRoles/')
          ? { role: 'SUPPORT', status: 'inactive' }
          : { uid: 'support-1', activeScopes: { HOSTING: { expiresAt: null } } });
      },
    });
    await assert.rejects(readSupportCaseMetrics(request('support-1'), db), {
      code: changedPath.startsWith('staffRoles/') ? 'permission-denied' : 'failed-precondition',
    });
    assert.equal([...db.documents.keys()].some((path) => path.startsWith('auditLogs/')), false);
  }
});

test('metrics transaction retry recomputes counts and commits only one audit record', async () => {
  const seed = { ...supportUser('support-1') };
  let submittedCasePath;
  let index = 0;
  for (const caseStatus of ['submitted', 'in_progress', 'resolved', 'closed']) {
    for (let item = 0; item < 5; item++) {
      const path = `memberSupportRequests/${(index++).toString(16).padStart(64, '0')}`;
      const assigned = caseStatus !== 'closed' && (
        (caseStatus !== 'resolved' && item < 2) || (caseStatus === 'resolved' && item === 0)
      );
      seed[path] = staffCase({ status: caseStatus, assignedTo: assigned ? 'support-1' : null });
      if (caseStatus === 'submitted' && item === 0) submittedCasePath = path;
    }
  }
  let db;
  let changed = false;
  db = fakeDb(seed, {
    onAggregateRead() {
      if (changed) return;
      changed = true;
      db.documents.set(submittedCasePath, {
        ...db.documents.get(submittedCasePath),
        status: 'closed',
      });
    },
  });

  assert.deepEqual(await readSupportCaseMetrics(request('support-1'), db), { available: false });
  assert.equal(db.transactionAttempts, 2);
  assert.equal(db.transactionalAggregateReads, 16);
  assert.equal(db.nonTransactionalAggregateReads, 0);
  const auditRecords = [...db.documents.entries()]
    .filter(([path]) => path.startsWith('auditLogs/'))
    .map(([, data]) => data);
  assert.equal(auditRecords.length, 1);
  assert.equal(auditRecords[0].action, 'support_case_metrics_viewed');
  assert.equal(auditRecords[0].outcome, 'suppressed');
});
