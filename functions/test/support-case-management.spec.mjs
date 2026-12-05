import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { Timestamp } from 'firebase-admin/firestore';
import {
  addStaffCaseNote,
  getStaffCase,
  listMyRequests,
  listStaffCases,
  readSupportCaseMetrics,
  setCaseAssignment,
  transitionCaseStatus,
} from '../lib/support/member-support.js';
import { purgeExpiredSupportRecords } from '../lib/support/retention.js';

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

  matching() {
    const prefix = `${this.path}/`;
    const results = [...this.db.documents.entries()]
      .filter(([path, data]) => {
        if (!path.startsWith(prefix) || path.slice(prefix.length).includes('/')) return false;
        return this.filters.every(([field, operator, expected]) => {
          const actual = field === '__name__' ? path.slice(prefix.length) : data[field];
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
      const cursorId = this.cursor.id;
      const cursorIndex = results.findIndex(([path]) => path.split('/').at(-1) === cursorId);
      return results.slice(cursorIndex + 1);
    }
    return results;
  }

  async get() {
    const entries = this.matching().slice(0, this.maximum);
    const docs = entries.map(([path, data]) => {
      const ref = this.db.doc(path);
      return {
        id: ref.id,
        ref,
        exists: true,
        data: () => data,
      };
    });
    return { docs, size: docs.length, empty: docs.length === 0 };
  }

  count() {
    return {
      get: async () => ({ data: () => ({ count: this.matching().length }) }),
    };
  }
}

function fakeDb(seed = {}) {
  const documents = new Map(Object.entries(seed));
  const db = {
    documents,
    doc(path) {
      const parts = path.split('/');
      return {
        path,
        id: parts.at(-1),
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
    async runTransaction(work) {
      const transaction = {
        get: async (target) => target instanceof FakeQuery
          ? target.get()
          : snapshot(target, documents.get(target.path)),
        create(ref, data) {
          if (documents.has(ref.path)) throw new Error('document already exists');
          documents.set(ref.path, data);
        },
        update(ref, data) {
          const current = documents.get(ref.path);
          if (!current) throw new Error('document does not exist');
          documents.set(ref.path, { ...current, ...data });
        },
        delete(ref) {
          documents.delete(ref.path);
        },
      };
      return work(transaction);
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

function request(uid, data = {}) {
  return { auth: { uid, token: { email_verified: true } }, data };
}

function supportUser(uid, overrides = {}) {
  return {
    [`users/${uid}`]: { accountStatus: 'active' },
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
      'users/staff-1': { accountStatus: 'active' },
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
    'users/restricted': { accountStatus: 'active' },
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

test('member history remains owner-scoped and excludes assignment and staff notes', async () => {
  const memberCase = staffCase();
  const db = fakeDb({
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
    'users/member-1': { accountStatus: 'active' },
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
