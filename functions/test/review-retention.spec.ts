import { createHash } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decideAppeal, submitAppeal } from '../src/trust-safety/appeals.js';
import { updateCase } from '../src/trust-safety/reports.js';
import { purgeExpiredRecords, updateCaseLegalHold } from '../src/trust-safety/retention.js';
import {
  listMemberReviewDecisions, moderateReview, reviewRetentionHistoryAuditId,
} from '../src/trust-safety/review-moderation.js';
import { readDataExportPage } from '../src/account/data-export.js';

type Data = Record<string, unknown>;
const day = 86_400_000;
const id = (value: string) => createHash('sha256').update(value).digest('hex');
const call = (uid: string, data: Data) => ({
  auth: { uid, token: { email_verified: true } }, data,
}) as CallableRequest<unknown>;

class Snapshot {
  readonly id: string;
  readonly exists: boolean;
  constructor(readonly ref: Ref, private readonly value: Data | undefined) {
    this.id = ref.path.split('/').at(-1)!;
    this.exists = value !== undefined;
  }
  data() { return this.value; }
}

class Ref {
  readonly id: string;
  readonly parent: { id: string };
  constructor(readonly db: MemoryDb, readonly path: string) {
    const parts = path.split('/');
    this.id = parts.at(-1)!;
    this.parent = { id: parts.at(-2)! };
  }
  collection(name: string) { return new Query(this.db, `${this.path}/${name}`); }
  async get() { return new Snapshot(this, this.db.rows.get(this.path)); }
}

class Query {
  private filters: Array<[string, string, unknown]> = [];
  private maximum = Infinity;
  private cursor: Snapshot | Ref | string | null = null;
  private order: string | null = null;
  constructor(private readonly db: MemoryDb, private readonly path: string, private readonly group = false) {}
  doc(name: string) { return new Ref(this.db, `${this.path}/${name}`); }
  where(field: string, op: string, value: unknown) {
    this.filters.push([field, op, value]);
    return this;
  }
  limit(count: number) { this.maximum = count; return this; }
  orderBy(field: unknown) { this.order = typeof field === 'string' ? field : '__name__'; return this; }
  startAfter(cursor: Snapshot | Ref | string) { this.cursor = cursor; return this; }
  async get() {
    const parts = this.path.split('/').length + 1;
    const all = [...this.db.rows.entries()]
      .filter(([path, value]) => {
        const segments = path.split('/');
        if (this.group ? segments.at(-2) !== this.path
          : segments.length !== parts || !path.startsWith(`${this.path}/`)) return false;
        return this.filters.every(([field, op, expected]) => {
          const actual = value[field];
          if (op === '==') return actual === expected;
          if (op === '<=' && expected instanceof Timestamp) {
            return actual instanceof Timestamp && actual.toMillis() <= expected.toMillis();
          }
          throw new Error(`Unsupported query: ${field} ${op}`);
        });
      })
      .map(([path, value]) => new Snapshot(new Ref(this.db, path), value));
    const sortKey = (snapshot: Snapshot): number | string => {
      const value = this.order && this.order !== '__name__' ? snapshot.data()?.[this.order] : snapshot.id;
      return value instanceof Timestamp ? value.toMillis() : String(value);
    };
    all.sort((a, b) => {
      const left = sortKey(a);
      const right = sortKey(b);
      return left < right ? -1 : left > right ? 1 : a.id.localeCompare(b.id);
    });
    const cursor = this.cursor instanceof Ref ? await this.cursor.get() : this.cursor;
    const docs = all.filter((doc) => {
      if (!cursor) return true;
      if (typeof cursor === 'string') return doc.id > cursor;
      const left = sortKey(doc);
      const right = sortKey(cursor);
      return left > right || left === right && doc.id > cursor.id;
    }).slice(0, this.maximum);
    return { docs, size: docs.length, empty: docs.length === 0 };
  }
}

class MemoryDb {
  readonly rows = new Map<string, Data>();
  doc(path: string) { return new Ref(this, path); }
  collection(path: string) { return new Query(this, path); }
  collectionGroup(path: string) { return new Query(this, path, true); }
  async runTransaction<T>(work: (transaction: {
    get: (ref: Ref | Query) => Promise<unknown>;
    create: (ref: Ref, data: Data) => void;
    update: (ref: Ref, data: Data) => void;
    set: (ref: Ref, data: Data) => void;
    delete: (ref: Ref) => void;
  }) => Promise<T>): Promise<T> {
    const writes: Array<() => void> = [];
    const result = await work({
      get: (ref) => ref.get(),
      create: (ref, data) => writes.push(() => {
        if (this.rows.has(ref.path)) throw new Error(`Already exists: ${ref.path}`);
        this.rows.set(ref.path, data);
      }),
      update: (ref, data) => writes.push(() => {
        const previous = this.rows.get(ref.path);
        if (!previous) throw new Error(`Missing document: ${ref.path}`);
        this.rows.set(ref.path, { ...previous, ...data });
      }),
      set: (ref, data) => writes.push(() => this.rows.set(ref.path, data)),
      delete: (ref) => writes.push(() => { this.rows.delete(ref.path); }),
    });
    writes.forEach((write) => write());
    return result;
  }
  firestore() { return this as unknown as Firestore; }
}

function seedStaff(db: MemoryDb, uid: string, role: string) {
  db.rows.set(`users/${uid}`, { uid, accountStatus: 'active' });
  db.rows.set(`staffRoles/${uid}`, { uid, role, status: 'active' });
  if (role === 'SUPER_ADMIN') {
    db.rows.set('platformGovernance/superAdmin', {
      uid, email: 'sairampasupuleti.42@gmail.com', status: 'active', bindingVersion: 1,
    });
  }
}

function seedReview(db: MemoryDb) {
  const reviewId = id('review');
  const caseId = id(`case\0stayReview\0${reviewId}`);
  const actionId = id('action');
  db.rows.set(`users/author`, { accountStatus: 'active' });
  db.rows.set(`moderationCases/${caseId}`, {
    caseId, targetType: 'stayReview', targetId: reviewId, targetUid: 'author',
    requestId: id('request'), reviewAuthorUid: 'author', reviewSubjectUid: 'subject',
    reporterUids: ['subject'], conflictUids: ['author', 'subject'],
    status: 'resolved', assignedTo: 'moderator', legalHold: false,
    decisionActionId: actionId,
  });
  db.rows.set(`stayReviews/${reviewId}`, {
    reviewId, requestId: id('request'), authorUid: 'author', subjectUid: 'subject', status: 'moderation_hidden',
    rating: 3, moderationCaseId: caseId, moderationDecisionId: actionId,
    moderationHistoryId: actionId,
  });
  db.rows.set(`moderationActions/${actionId}`, {
    caseId, targetType: 'stayReview', targetId: reviewId, targetUid: 'author', actorUid: 'moderator',
    action: 'stay_review_hidden', notifiedAt: Timestamp.now(), createdAt: Timestamp.now(),
    retentionAt: null,
  });
  return { caseId, reviewId, actionId };
}

afterEach(() => vi.useRealTimers());

describe('review legal holds and retention', () => {
  it('exports only the owner safe appeal outcome before and after retention cleanup', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const db = new MemoryDb();
    const reviewId = id('export-review');
    const requestId = id('export-request');
    const actionId = id('export-action');
    const caseId = id(`case\0stayReview\0${reviewId}`);
    const appealId = id(`appeal\0author\0${actionId}`);
    const deadline = Timestamp.fromMillis(Date.now() - 1);
    db.rows.set('users/author', { uid: 'author', accountStatus: 'active' });
    db.rows.set('users/subject', { uid: 'subject', accountStatus: 'active' });
    db.rows.set(`hostingRequests/${requestId}`, { requestId, hostUid: 'subject', travellerUid: 'author' });
    db.rows.set(`stayReviews/${reviewId}`, {
      reviewId, requestId, authorUid: 'author', subjectUid: 'subject', status: 'published',
      rating: 3, text: 'My review', moderationHistoryId: actionId,
    });
    db.rows.set(`moderationCases/${caseId}`, {
      caseId, targetType: 'stayReview', targetId: reviewId, targetUid: 'author',
      reviewAuthorUid: 'author', reviewSubjectUid: 'subject', status: 'closed',
      closedAt: Timestamp.fromMillis(Date.now() - 181 * day),
      retentionAt: deadline, legalHold: false,
    });
    const originalDecision = {
      actionId, caseId, targetType: 'stayReview', targetId: reviewId,
      targetUid: 'author', action: 'stay_review_hidden', retentionAt: deadline,
    };
    db.rows.set(`moderationActions/${actionId}`, originalDecision);
    const originalAppeal = {
      appealId, caseId, decisionActionId: actionId, targetUid: 'author',
      contentTargetType: 'stayReview', contentTargetId: reviewId,
      status: 'decided', outcome: 'overturned', decidedAt: Timestamp.now(),
      retentionAt: deadline, decidedBy: 'private-staff',
      reason: 'private-reason', decisionReason: 'private-decision-reason',
      additionalEvidence: 'private-evidence', reporterUid: 'private-reporter',
      internalStaffNotes: 'private-notes', investigationMaterial: 'private-investigation',
    };
    db.rows.set(`appeals/${appealId}`, originalAppeal);
    const exportReviews = (uid = 'author') =>
      readDataExportPage(call(uid, { category: 'reviews', cursor: null }), db.firestore());
    const expectedAppeal = {
      status: 'decided', outcome: 'overturned', decisionReason: null,
      decidedAt: new Date(Date.now()).toISOString(),
    };
    expect((await exportReviews()).items[0]).toMatchObject({
      id: reviewId, text: 'My review', moderationAppeal: expectedAppeal,
    });
    expect(JSON.stringify(await exportReviews())).not.toMatch(
      /private-staff|private-reason|private-decision-reason|private-evidence|private-reporter|private-notes|private-investigation/,
    );
    expect((await exportReviews('subject')).items).toEqual([]);
    for (const invalid of [
      { actionId: id('another-action') },
      { caseId: id('another-case') },
      { targetType: 'communityPost' },
      { targetId: id('another-review') },
      { targetUid: 'subject' },
      { action: 'stay_review_restored' },
    ]) {
      db.rows.set(`moderationActions/${actionId}`, { ...originalDecision, ...invalid });
      await expect(exportReviews()).rejects.toMatchObject({ code: 'failed-precondition' });
    }
    db.rows.set(`moderationActions/${actionId}`, originalDecision);
    for (const invalid of [
      { targetUid: 'subject' },
      { appealId: id('another-appeal') },
      { caseId: id('another-case') },
      { decisionActionId: id('another-action') },
      { contentTargetType: 'communityPost' },
      { contentTargetId: id('another-review') },
    ]) {
      db.rows.set(`appeals/${appealId}`, { ...originalAppeal, ...invalid });
      await expect(exportReviews()).rejects.toMatchObject({ code: 'failed-precondition' });
    }
    for (const invalid of [['decided'], {}, 1, null, 'unknown']) {
      db.rows.set(`appeals/${appealId}`, { ...originalAppeal, status: invalid });
      await expect(exportReviews()).rejects.toMatchObject({ code: 'failed-precondition' });
    }
    for (const invalid of [['overturned'], {}, 1, null, 'modified']) {
      db.rows.set(`appeals/${appealId}`, { ...originalAppeal, outcome: invalid });
      await expect(exportReviews()).rejects.toMatchObject({ code: 'failed-precondition' });
    }
    for (const status of ['submitted', 'under_review']) {
      db.rows.set(`appeals/${appealId}`, { ...originalAppeal, status, outcome: null, decidedAt: null });
      expect((await exportReviews()).items[0]['moderationAppeal']).toEqual({
        status, outcome: null, decidedAt: null, decisionReason: null,
      });
    }
    db.rows.set(`appeals/${appealId}`, { ...originalAppeal, status: 'submitted' });
    await expect(exportReviews()).rejects.toMatchObject({ code: 'failed-precondition' });
    db.rows.set(`appeals/${appealId}`, { ...originalAppeal, outcome: 'upheld' });
    expect((await exportReviews()).items[0]['moderationAppeal']).toMatchObject({ outcome: 'upheld' });
    db.rows.set(`appeals/${appealId}`, originalAppeal);
    const review = db.rows.get(`stayReviews/${reviewId}`)!;
    db.rows.set(`stayReviews/${reviewId}`, {
      ...review, status: 'moderation_hidden', moderationDecisionId: actionId,
      moderationCaseId: id('another-case'),
    });
    await expect(exportReviews()).rejects.toMatchObject({ code: 'failed-precondition' });
    db.rows.set(`stayReviews/${reviewId}`, {
      ...review, status: 'moderation_hidden', moderationCaseId: caseId,
      moderationDecisionId: id('newer-action'),
    });
    await expect(exportReviews()).rejects.toMatchObject({ code: 'failed-precondition' });
    db.rows.set(`stayReviews/${reviewId}`, {
      ...review, status: 'moderation_hidden', moderationCaseId: caseId, moderationDecisionId: actionId,
    });
    expect((await exportReviews()).items[0]['moderationAppeal']).toMatchObject(expectedAppeal);
    db.rows.set(`stayReviews/${reviewId}`, review);
    db.rows.set(`hostingRequests/${requestId}`, { requestId, hostUid: 'subject', travellerUid: 'another' });
    expect((await exportReviews()).items).toEqual([]);
    db.rows.set(`hostingRequests/${requestId}`, { requestId, hostUid: 'subject', travellerUid: 'author' });
    await expect(readDataExportPage(call('subject', {
      category: 'reviews', uid: 'author',
    }), db.firestore())).rejects.toMatchObject({ code: 'invalid-argument' });
    db.rows.set('users/inactive', { uid: 'inactive', accountStatus: 'deactivated' });
    await expect(exportReviews('inactive')).rejects.toMatchObject({ code: 'failed-precondition' });
    await purgeExpiredRecords(db.firestore(), Timestamp.now());
    expect(db.rows.has(`appeals/${appealId}`)).toBe(false);
    const after = await exportReviews();
    expect(after.items[0]).toMatchObject({ id: reviewId, moderationAppeal: expectedAppeal });
    db.rows.set(`moderationActions/${actionId}`, { ...originalDecision, targetId: id('another-review') });
    await expect(exportReviews()).rejects.toMatchObject({ code: 'failed-precondition' });
    db.rows.delete(`moderationActions/${actionId}`);
    const decisionHistoryPath = `auditLogs/${reviewRetentionHistoryAuditId(`moderationActions/${actionId}`)}`;
    const decisionHistory = db.rows.get(decisionHistoryPath)!;
    expect(decisionHistory).toBeDefined();
    for (const invalid of [
      { reviewCaseId: id('another-case') },
      { targetUid: 'subject' },
      { decisionActionId: id('another-action') },
      { decision: 'stay_review_restored' },
    ]) {
      db.rows.set(decisionHistoryPath, { ...decisionHistory, ...invalid });
      await expect(exportReviews()).rejects.toMatchObject({ code: 'failed-precondition' });
    }
    db.rows.set(decisionHistoryPath, decisionHistory);
    db.rows.set(`stayReviews/${reviewId}`, {
      ...review, status: 'moderation_hidden', moderationCaseId: caseId,
      moderationDecisionId: id('newer-action'),
    });
    await expect(exportReviews()).rejects.toMatchObject({ code: 'failed-precondition' });
    db.rows.set(`stayReviews/${reviewId}`, review);
    expect(JSON.stringify(after)).not.toMatch(/private-staff|private-reason|private-decision-reason|private-evidence|private-reporter|private-notes|private-investigation/);
    expect(after.nextCursor).toBeNull();

    const historyPath = `auditLogs/${reviewRetentionHistoryAuditId(`appeals/${appealId}`)}`;
    const history = db.rows.get(historyPath)!;
    db.rows.set(historyPath, {
      ...history, reason: 'private-audit-reason', reporterUid: 'private-audit-reporter',
      internalStaffNotes: 'private-audit-notes',
    });
    expect(JSON.stringify(await exportReviews())).not.toMatch(/private-audit/);
    for (const invalid of [
      { targetUid: 'subject' },
      { decisionActionId: id('another-action') },
      { appealId: id('another-appeal') },
      { reviewCaseId: id('another-case') },
      { action: 'stay_review_decision_retained' },
      ...[['overturned'], {}, 1, null, 'modified'].map((outcome) => ({ outcome })),
      { decidedAt: 'invalid' },
      { retentionAt: null },
    ]) {
      db.rows.set(historyPath, { ...history, ...invalid });
      await expect(exportReviews()).rejects.toMatchObject({ code: 'failed-precondition' });
    }
    db.rows.set(historyPath, { ...history, retentionAt: Timestamp.fromMillis(Date.now() - 1) });
    expect((await exportReviews()).items[0]).not.toHaveProperty('moderationAppeal');
  });

  it('exports an expired compact outcome only while a linked case legal hold preserves it', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const db = new MemoryDb();
    const reviewId = id('held-export-review');
    const requestId = id('held-export-request');
    const actionId = id('held-export-decision');
    const appealId = id(`appeal\0author\0${actionId}`);
    const caseId = id(`case\0stayReview\0${reviewId}`);
    const historyId = reviewRetentionHistoryAuditId(`appeals/${appealId}`);
    const decisionHistoryId = reviewRetentionHistoryAuditId(`moderationActions/${actionId}`);
    const expired = Timestamp.fromMillis(Date.now() - 1);
    seedStaff(db, 'admin', 'SUPER_ADMIN');
    db.rows.set('users/author', { uid: 'author', accountStatus: 'active' });
    db.rows.set(`hostingRequests/${requestId}`, { requestId, hostUid: 'subject', travellerUid: 'author' });
    db.rows.set(`stayReviews/${reviewId}`, {
      reviewId, requestId, authorUid: 'author', subjectUid: 'subject',
      status: 'moderation_hidden', rating: 4, text: 'My review',
      moderationCaseId: caseId, moderationDecisionId: actionId, retentionAt: expired,
    });
    db.rows.set(`moderationCases/${caseId}`, {
      caseId, targetType: 'stayReview', targetId: reviewId, targetUid: 'author',
      reviewAuthorUid: 'author', reviewSubjectUid: 'subject',
      status: 'closed', closedAt: Timestamp.fromMillis(Date.now() - 180 * day),
      retentionAt: expired, legalHold: true, decisionActionId: actionId,
      requestId, reporterUids: ['subject'], conflictUids: ['author', 'subject'],
    });
    db.rows.set(`moderationActions/${actionId}`, {
      actionId, caseId, targetType: 'stayReview', targetId: reviewId,
      targetUid: 'author', actorUid: 'moderator', action: 'stay_review_hidden',
      createdAt: Timestamp.fromMillis(Date.now() - 181 * day), retentionAt: expired,
    });
    db.rows.set(`appeals/${appealId}`, {
      appealId, caseId, targetUid: 'author', decisionActionId: actionId,
      contentTargetType: 'stayReview', contentTargetId: reviewId,
      status: 'decided', outcome: 'overturned', decidedAt: Timestamp.now(),
      decidedBy: 'private-staff', retentionAt: expired,
      reason: 'private appeal reason', additionalEvidence: 'private evidence',
      reporterUid: 'private-reporter', internalStaffNotes: 'private-notes',
    });
    const decidedAt = (db.rows.get(`appeals/${appealId}`)?.['decidedAt'] as Timestamp).toDate().toISOString();
    const exportReviews = async () => {
      const first = await readDataExportPage(
        call('author', { category: 'reviews', cursor: null }), db.firestore(),
      );
      return first.nextCursor
        ? readDataExportPage(call('author', {
          category: 'reviews', cursor: first.nextCursor,
        }), db.firestore())
        : first;
    };
    await purgeExpiredRecords(db.firestore(), Timestamp.now());
    expect(db.rows.has(`auditLogs/${historyId}`)).toBe(true);
    expect(db.rows.has(`auditLogs/${decisionHistoryId}`)).toBe(true);
    expect(db.rows.has(`stayReviews/${reviewId}`)).toBe(false);
    expect(db.rows.has(`appeals/${appealId}`)).toBe(false);
    vi.setSystemTime(Date.now() + 366 * day);
    await purgeExpiredRecords(db.firestore(), Timestamp.now());
    expect(db.rows.has(`auditLogs/${decisionHistoryId}`)).toBe(true);
    const heldExport = await exportReviews();
    expect(heldExport.items[0]).toEqual({
      id: reviewId,
      moderationAppeal: {
        status: 'decided', outcome: 'overturned', decisionReason: null,
        decidedAt,
      },
    });
    expect(JSON.stringify(heldExport)).not.toMatch(
      /legalHold|private|reporter|internalStaffNotes|evidence|investigation/,
    );
    const heldCasePath = `moderationCases/${caseId}`;
    const heldCase = db.rows.get(heldCasePath)!;
    db.rows.set(heldCasePath, { ...heldCase, targetId: id('mismatched-review') });
    await expect(exportReviews()).rejects.toMatchObject({ code: 'failed-precondition' });
    db.rows.delete(heldCasePath);
    expect((await exportReviews()).items).toEqual([]);
    db.rows.set(heldCasePath, heldCase);
    const release = {
      caseId, held: false, reason: 'Release expired hold', idempotencyKey: 'release-expired-hold-01',
    };
    await updateCaseLegalHold(call('admin', release), db.firestore());
    await updateCaseLegalHold(call('admin', release), db.firestore());
    await purgeExpiredRecords(db.firestore(), Timestamp.now());
    expect(db.rows.has(`auditLogs/${historyId}`)).toBe(false);
    expect(db.rows.has(`auditLogs/${decisionHistoryId}`)).toBe(false);
    expect((await exportReviews()).items).toEqual([]);
    expect(db.rows.get(heldCasePath)?.['legalHold']).not.toBe(true);
  });

  it('does not let a review hold preserve another review or malformed hold metadata', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const db = new MemoryDb();
    const expired = Timestamp.fromMillis(Date.now() - 1);
    const records = ['held-a', 'unheld-b', 'malformed-c'].map((label, index) => {
      const reviewId = id(`compact-review-${label}`);
      const caseId = id(`case\0stayReview\0${reviewId}`);
      const authorUid = `author-${index}`;
      const subjectUid = `subject-${index}`;
      const decisionActionId = id(`decision-${label}`);
      const appealId = id(`appeal\0${authorUid}\0${decisionActionId}`);
      const auditId = reviewRetentionHistoryAuditId(`appeals/${appealId}`);
      const caseAuditId = reviewRetentionHistoryAuditId(`auditLogs/${id(`case-event-${label}`)}`);
      const legalHold = index === 0 ? true : index === 2 ? 'true' : false;
      db.rows.set(`moderationCases/${caseId}`, {
        caseId, targetType: 'stayReview', targetId: reviewId,
        targetUid: authorUid, reviewAuthorUid: authorUid,
        reviewSubjectUid: subjectUid, status: 'closed',
        closedAt: Timestamp.fromMillis(Date.now() - 181 * day),
        retentionAt: expired, legalHold,
      });
      db.rows.set(`auditLogs/${auditId}`, {
        auditId, action: 'stay_review_appeal_retained', targetUid: authorUid,
        reviewId, reviewCaseId: caseId, decisionActionId, appealId,
        outcome: 'upheld', decidedAt: expired, retentionAt: expired,
      });
      db.rows.set(`auditLogs/${caseAuditId}`, {
        auditId: caseAuditId, action: 'stay_review_case_audit_retained',
        targetUid: authorUid, reviewId, reviewCaseId: caseId,
        event: 'legal_hold_applied', decidedAt: expired, retentionAt: expired,
      });
      return { caseId, auditId, caseAuditId };
    });

    await purgeExpiredRecords(db.firestore(), Timestamp.now());

    expect(db.rows.has(`auditLogs/${records[0].auditId}`)).toBe(true);
    expect(db.rows.has(`auditLogs/${records[0].caseAuditId}`)).toBe(false);
    expect(db.rows.has(`auditLogs/${records[1].auditId}`)).toBe(false);
    expect(db.rows.has(`auditLogs/${records[2].auditId}`)).toBe(false);
    expect(db.rows.get(`moderationCases/${records[0].caseId}`)?.['legalHold']).toBe(true);
    expect(db.rows.get(`moderationCases/${records[2].caseId}`)?.['legalHold']).not.toBe(true);
  });

  it('exports only the latest compact outcome and never falls back to an older appeal', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const db = new MemoryDb();
    const reviewId = id('multi-appeal-review');
    const caseId = id(`case\0stayReview\0${reviewId}`);
    const earlierDecisionId = id('earlier-appeal-decision');
    const latestDecisionId = id('latest-appeal-decision');
    const earlierAppealId = id(`appeal\0author\0${earlierDecisionId}`);
    const latestAppealId = id(`appeal\0author\0${latestDecisionId}`);
    const retainUntil = Timestamp.fromMillis(Date.now() + day);
    const seedHistory = (
      appealId: string,
      decisionActionId: string,
      outcome: 'upheld' | 'overturned',
      decidedAt: Timestamp,
      retentionAt = retainUntil,
    ) => {
      const historyId = reviewRetentionHistoryAuditId(`appeals/${appealId}`);
      db.rows.set(`auditLogs/${historyId}`, {
        auditId: historyId, action: 'stay_review_appeal_retained',
        targetUid: 'author', reviewId, reviewCaseId: caseId,
        decisionActionId, appealId, outcome, decidedAt, retentionAt,
      });
    };
    db.rows.set('users/author', { uid: 'author', accountStatus: 'active' });
    seedHistory(
      earlierAppealId, earlierDecisionId, 'upheld',
      Timestamp.fromMillis(Date.now() - 2 * day),
    );
    seedHistory(
      latestAppealId, latestDecisionId, 'overturned',
      Timestamp.fromMillis(Date.now() - day),
    );
    const first = await readDataExportPage(
      call('author', { category: 'reviews', cursor: null }), db.firestore(),
    );
    expect(first.nextCursor).toBe('reviewAppealHistory');
    const latest = await readDataExportPage(
      call('author', { category: 'reviews', cursor: first.nextCursor }), db.firestore(),
    );
    expect(latest.items).toHaveLength(1);
    expect(latest.items[0]).toMatchObject({
      id: reviewId, moderationAppeal: { outcome: 'overturned' },
    });

    seedHistory(
      latestAppealId, latestDecisionId, 'overturned',
      Timestamp.fromMillis(Date.now() - day), Timestamp.fromMillis(Date.now() - 1),
    );
    const expiredLatest = await readDataExportPage(
      call('author', { category: 'reviews', cursor: 'reviewAppealHistory' }), db.firestore(),
    );
    expect(expiredLatest.items).toEqual([]);

    seedHistory(
      latestAppealId, latestDecisionId, 'overturned',
      Timestamp.fromMillis(Date.now() - day),
    );
    const latestHistoryId = reviewRetentionHistoryAuditId(`appeals/${latestAppealId}`);
    db.rows.set(`auditLogs/${latestHistoryId}`, {
      ...db.rows.get(`auditLogs/${latestHistoryId}`)!,
      outcome: ['overturned'],
    });
    await expect(readDataExportPage(
      call('author', { category: 'reviews', cursor: 'reviewAppealHistory' }), db.firestore(),
    )).rejects.toMatchObject({ code: 'failed-precondition' });
  });

  it('purges review content at 180 days while preserving pending appeal status and linkage only', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const db = new MemoryDb();
    seedStaff(db, 'reviewer', 'APPEALS_REVIEWER');
    const { caseId, reviewId, actionId } = seedReview(db);
    const appealId = id(`appeal\0author\0${actionId}`);
    const deadline = Timestamp.fromMillis(Date.now() - 1);
    db.rows.set(`moderationCases/${caseId}`, {
      ...db.rows.get(`moderationCases/${caseId}`),
      status: 'closed', closedAt: Timestamp.fromMillis(Date.now() - 181 * day),
      retentionAt: deadline, legalHold: true,
    });
    db.rows.set(`stayReviews/${reviewId}`, {
      ...db.rows.get(`stayReviews/${reviewId}`), moderationCaseId: caseId,
      moderationDecisionId: actionId, retentionAt: deadline, text: 'private review content',
    });
    db.rows.set(`moderationActions/${actionId}`, {
      ...db.rows.get(`moderationActions/${actionId}`), retentionAt: deadline,
      reason: 'private moderation reason',
    });
    db.rows.set(`appeals/${appealId}`, {
      appealId, caseId, targetUid: 'author', decisionActionId: actionId,
      contentTargetType: 'stayReview', contentTargetId: reviewId,
      status: 'under_review', assignedTo: 'reviewer', retentionAt: deadline,
      reason: 'private appeal content', additionalEvidence: 'private evidence',
    });

    await purgeExpiredRecords(db.firestore(), Timestamp.now());

    expect(db.rows.has(`stayReviews/${reviewId}`)).toBe(false);
    expect(db.rows.get(`appeals/${appealId}`)).toMatchObject({
      status: 'under_review', reason: null, additionalEvidence: null, retentionAt: null,
    });
    expect(db.rows.get(`appeals/${appealId}`)).not.toHaveProperty('outcome');
    expect(db.rows.get(`moderationActions/${actionId}`)).toMatchObject({
      reason: null, retentionAt: null,
    });
    expect(db.rows.get(`moderationCases/${caseId}`)).toMatchObject({
      retentionState: 'review_metadata_only',
      legalHold: true,
      requestId: null,
      reporterUids: null,
      conflictUids: null,
    });
    const exportPage = await readDataExportPage(
      call('author', { category: 'reviews', cursor: null }), db.firestore(),
    );
    expect(exportPage.items).toEqual([]);
    expect(JSON.stringify([...db.rows.values()])).not.toMatch(
      /private review content|private moderation reason|private appeal content|private evidence/,
    );
    const beforeUnavailableOverturn = JSON.stringify([...db.rows]);
    await expect(decideAppeal(call('reviewer', {
      appealId, outcome: 'overturned', reason: 'Restore the review',
      idempotencyKey: 'post-retention-overturn-001',
    }), db.firestore())).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(JSON.stringify([...db.rows])).toBe(beforeUnavailableOverturn);
    await decideAppeal(call('reviewer', {
      appealId, outcome: 'upheld', reason: 'Decision confirmed',
      idempotencyKey: 'post-retention-upheld-001',
    }), db.firestore());
    expect(db.rows.get(`appeals/${appealId}`)).toMatchObject({
      status: 'decided', outcome: 'upheld',
    });
    await purgeExpiredRecords(db.firestore(), Timestamp.now());
    expect(db.rows.has(`appeals/${appealId}`)).toBe(false);
    expect([...db.rows.values()]).toContainEqual(expect.objectContaining({
      action: 'stay_review_appeal_retained', appealId, outcome: 'upheld',
    }));
  });

  it('keeps review export pagination stable with a retained appeal outcome', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const db = new MemoryDb();
    const requestId = id('paged-export-request');
    db.rows.set('users/author', { uid: 'author', accountStatus: 'active' });
    db.rows.set(`hostingRequests/${requestId}`, { requestId, hostUid: 'subject', travellerUid: 'author' });
    for (let index = 0; index < 11; index++) {
      const reviewId = id(`paged-review-${index}`);
      const actionId = id(`paged-action-${index}`);
      const appealId = id(`appeal\0author\0${actionId}`);
      const historyId = reviewRetentionHistoryAuditId(`appeals/${appealId}`);
      db.rows.set(`stayReviews/${reviewId}`, {
        reviewId, requestId, authorUid: 'author', status: 'published',
        rating: 5, moderationHistoryId: actionId,
      });
      db.rows.set(`auditLogs/${historyId}`, {
        auditId: historyId, action: 'stay_review_appeal_retained', targetUid: 'author',
        decisionActionId: actionId, appealId, reviewCaseId: id(`case\0stayReview\0${reviewId}`),
        outcome: 'overturned', decidedAt: Timestamp.now(),
        retentionAt: Timestamp.fromMillis(Date.now() + day),
      });
    }
    const first = await readDataExportPage(call('author', { category: 'reviews', cursor: null }), db.firestore());
    expect(first.items).toHaveLength(10);
    expect(first.nextCursor).toBeTruthy();
    expect(await readDataExportPage(call('author', { category: 'reviews', cursor: null }), db.firestore()))
      .toEqual(first);
    const second = await readDataExportPage(call('author', {
      category: 'reviews', cursor: first.nextCursor,
    }), db.firestore());
    expect(second.items).toHaveLength(1);
    const pages = [first, second];
    let cursor = second.nextCursor;
    for (let count = 0; cursor && count < 4; count++) {
      const page = await readDataExportPage(call('author', {
        category: 'reviews', cursor,
      }), db.firestore());
      pages.push(page);
      cursor = page.nextCursor;
    }
    expect(cursor).toBeNull();
    const items = pages.flatMap((page) => page.items);
    expect(new Set(items.map((item) => item['id'])).size).toBe(11);
    expect(items.every((item) =>
      (item['moderationAppeal'] as { outcome: string }).outcome === 'overturned')).toBe(true);
  });

  it('keeps review hide and restore case-linked and anonymous', async () => {
    const db = new MemoryDb();
    seedStaff(db, 'moderator', 'MODERATOR');
    const { caseId, reviewId } = seedReview(db);
    db.rows.set(`stayReviews/${reviewId}`, {
      reviewId, requestId: id('request'), authorUid: 'author', subjectUid: 'subject',
      status: 'published', rating: 3,
    });
    db.rows.set(`publishedStayReviews/${reviewId}`, {
      reviewId, subjectUid: 'subject', status: 'published', rating: 3, text: null,
    });
    db.rows.set('profileReviewStats/subject', { uid: 'subject', reviewCount: 1, ratingTotal: 3 });
    db.rows.set(`reports/${id('report')}`, { caseId, reporterUid: 'subject', createdAt: Timestamp.now() });
    const hide = {
      caseId, action: 'hide', reason: 'Reviewed report', idempotencyKey: 'review-hide-test-key-001',
    };
    const hidden = await moderateReview(call('moderator', hide), db.firestore());
    expect(await moderateReview(call('moderator', hide), db.firestore())).toEqual(hidden);
    expect(db.rows.has(`publishedStayReviews/${reviewId}`)).toBe(false);
    await moderateReview(call('moderator', {
      ...hide, action: 'restore', idempotencyKey: 'review-restore-test-key-001',
    }), db.firestore());
    expect(db.rows.get(`publishedStayReviews/${reviewId}`)).toMatchObject({
      subjectUid: 'subject', rating: 3, text: null,
    });
    expect(db.rows.get(`publishedStayReviews/${reviewId}`)).not.toHaveProperty('authorUid');
  });

  it('rejects malformed appeal outcomes before any transaction or writes', async () => {
    const db = new MemoryDb();
    seedStaff(db, 'reviewer', 'APPEALS_REVIEWER');
    const { caseId, reviewId, actionId } = seedReview(db);
    const appealId = id(`appeal\0author\0${actionId}`);
    db.rows.set(`appeals/${appealId}`, {
      appealId, caseId, targetUid: 'author', decisionActionId: actionId,
      contentTargetType: 'stayReview', contentTargetId: reviewId,
      status: 'under_review', assignedTo: 'reviewer', retentionAt: null,
    });
    db.rows.set('profileReviewStats/subject', { uid: 'subject', reviewCount: 0, ratingTotal: 0 });
    const before = JSON.stringify([...db.rows]);
    const runTransaction = vi.spyOn(db, 'runTransaction');
    for (const outcome of [['overturned'], ['upheld'], ['modified'], {}, 1, null, false, 'unknown']) {
      await expect(decideAppeal(call('reviewer', {
        appealId, outcome, reason: 'Reviewed appeal', idempotencyKey: 'invalid-outcome-key-001',
      }), db.firestore())).rejects.toMatchObject({ code: 'invalid-argument' });
      expect(JSON.stringify([...db.rows])).toBe(before);
    }
    expect(runTransaction).not.toHaveBeenCalled();
    expect(db.rows.has(`publishedStayReviews/${reviewId}`)).toBe(false);
  });

  it.each(['upheld', 'overturned'])('decides a valid %s review appeal atomically and retry-safely', async (outcome) => {
    const db = new MemoryDb();
    seedStaff(db, 'reviewer', 'APPEALS_REVIEWER');
    const { caseId, reviewId, actionId } = seedReview(db);
    const appealId = id(`appeal\0author\0${actionId}`);
    db.rows.set(`appeals/${appealId}`, {
      appealId, caseId, targetUid: 'author', decisionActionId: actionId,
      contentTargetType: 'stayReview', contentTargetId: reviewId,
      status: 'under_review', assignedTo: 'reviewer', retentionAt: null,
    });
    db.rows.set('profileReviewStats/subject', { uid: 'subject', reviewCount: 0, ratingTotal: 0 });
    const request = call('reviewer', {
      appealId, outcome, reason: 'Reviewed appeal', idempotencyKey: 'valid-review-outcome-001',
    });
    const result = await decideAppeal(request, db.firestore());
    expect(result).toMatchObject({ appealId, outcome });
    expect(await decideAppeal(request, db.firestore())).toMatchObject({ appealId, outcome });
    expect(db.rows.get(`appeals/${appealId}`)).toMatchObject({ status: 'decided', outcome });
    expect(db.rows.get(`stayReviews/${reviewId}`)?.['status'])
      .toBe(outcome === 'overturned' ? 'published' : 'moderation_hidden');
    expect(db.rows.has(`publishedStayReviews/${reviewId}`)).toBe(outcome === 'overturned');
    expect([...db.rows.values()].filter((row) => row['action'] === 'appeal_decided'
      || row['action'] === 'stay_review_restored_after_appeal')).toHaveLength(2);
  });

  it('authorizes independent super administrators, keeps retries atomic, and preserves community holds', async () => {
    const db = new MemoryDb();
    seedStaff(db, 'admin', 'SUPER_ADMIN');
    seedStaff(db, 'moderator', 'MODERATOR');
    const { caseId } = seedReview(db);
    const input = {
      caseId, held: true, reason: 'Authorized preservation', idempotencyKey: 'hold-apply-key-00001',
    };
    const invoke = (actor: string, data: Data = input) =>
      updateCaseLegalHold(call(actor, data), db.firestore());
    await expect(invoke('admin', { ...input, held: 'true' }))
      .rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(invoke('moderator')).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(invoke('nobody')).rejects.toMatchObject({ code: 'failed-precondition' });
    db.rows.set('userRestrictions/admin', { uid: 'admin', activeScopes: { MESSAGING: { expiresAt: null } } });
    await expect(invoke('admin')).rejects.toMatchObject({ code: 'failed-precondition' });
    db.rows.delete('userRestrictions/admin');
    const original = db.rows.get(`moderationCases/${caseId}`)!;
    db.rows.set(`moderationCases/${caseId}`, { ...original, conflictUids: ['author', 'subject', 'admin'] });
    await expect(invoke('admin')).rejects.toMatchObject({ code: 'permission-denied' });
    db.rows.set(`moderationCases/${caseId}`, { ...original, conflictUids: ['author'] });
    await expect(invoke('admin')).rejects.toMatchObject({ code: 'failed-precondition' });
    db.rows.set(`moderationCases/${caseId}`, original);
    db.rows.set(`moderationCases/${caseId}`, { ...original, legalHold: 'false' });
    await expect(invoke('admin')).rejects.toMatchObject({ code: 'failed-precondition' });
    db.rows.set(`moderationCases/${caseId}`, original);
    expect([...db.rows.keys()].filter((path) => path.startsWith('legalHoldOperations/'))).toHaveLength(0);
    expect(await invoke('admin')).toEqual({ caseId, held: true });
    expect(await invoke('admin')).toEqual({ caseId, held: true });
    await expect(invoke('admin', {
      ...input, idempotencyKey: 'hold-apply-new-key-0001',
    })).rejects.toMatchObject({ code: 'failed-precondition' });
    await expect(invoke('admin', { ...input, reason: 'Different reason' }))
      .rejects.toMatchObject({ code: 'already-exists' });
    expect([...db.rows.keys()].filter((path) => path.startsWith('legalHoldOperations/'))).toHaveLength(1);
    expect([...db.rows.values()].filter((row) => row['action'] === 'legal_hold_applied')).toHaveLength(1);
    expect(db.rows.get(`moderationCases/${caseId}`)?.['legalHold']).toBe(true);
    const release = { ...input, held: false, idempotencyKey: 'hold-release-key-001' };
    await invoke('admin', release);
    await invoke('admin', release);
    expect(db.rows.get(`moderationCases/${caseId}`)?.['legalHold']).toBe(false);
    expect([...db.rows.values()].filter((row) => row['action'] === 'legal_hold_released')).toHaveLength(1);
    const communityId = id('community-case');
    db.rows.set(`moderationCases/${communityId}`, {
      targetType: 'communityPost', targetUid: 'author', reporterUids: ['subject'],
      status: 'closed', legalHold: false,
    });
    await invoke('admin', { ...input, caseId: communityId, idempotencyKey: 'community-hold-key-001' });
    const event = [...db.rows.entries()].find(([path]) => path.startsWith(`moderationCases/${communityId}/legalHoldEvents/`))![1];
    expect((event['retentionAt'] as Timestamp).toMillis() - (event['createdAt'] as Timestamp).toMillis()).toBe(365 * day);
  });

  it('purges review content at 180 days and preserves only retry-safe compact history', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const db = new MemoryDb();
    seedStaff(db, 'moderator', 'MODERATOR');
    seedStaff(db, 'reviewer', 'APPEALS_REVIEWER');
    seedStaff(db, 'admin', 'SUPER_ADMIN');
    const { caseId, reviewId, actionId } = seedReview(db);
    const appealId = id(`appeal\0author\0${actionId}`);
    db.rows.set(`appeals/${appealId}`, {
      appealId, caseId, targetUid: 'author', decisionActionId: actionId,
      contentTargetType: 'stayReview', contentTargetId: reviewId,
      status: 'under_review', assignedTo: 'reviewer', retentionAt: null,
    });
    db.rows.set('stayReviews/ordinary', { status: 'published', retentionAt: Timestamp.now() });
    db.rows.set('supportCases/unrelated', { retentionAt: Timestamp.now(), status: 'closed' });
    await updateCase(call('moderator', { caseId, status: 'closed', resolution: 'substantiated' }), db.firestore());
    const closed = db.rows.get(`moderationCases/${caseId}`)!;
    const deadline = (closed['retentionAt'] as Timestamp).toMillis();
    expect(deadline - (closed['closedAt'] as Timestamp).toMillis()).toBe(180 * day);
    await purgeExpiredRecords(db.firestore(), Timestamp.fromMillis(deadline - 1));
    expect(db.rows.has(`stayReviews/${reviewId}`)).toBe(true);
    await purgeExpiredRecords(db.firestore(), Timestamp.fromMillis(deadline));
    expect(db.rows.has(`stayReviews/${reviewId}`)).toBe(false);
    expect(db.rows.get(`appeals/${appealId}`)).toMatchObject({
      status: 'under_review', reason: null, additionalEvidence: null, retentionAt: null,
    });
    vi.setSystemTime(deadline + 1);
    await decideAppeal(call('reviewer', {
      appealId, outcome: 'upheld', reason: 'Decision confirmed', idempotencyKey: 'review-decision-key-001',
    }), db.firestore());
    expect((db.rows.get(`appeals/${appealId}`)?.['retentionAt'] as Timestamp).toMillis()).toBe(deadline);
    expect((db.rows.get(`moderationActions/${actionId}`)?.['retentionAt'] as Timestamp).toMillis()).toBe(deadline);
    expect((db.rows.get(`moderationCases/${caseId}`)?.['retentionAt'] as Timestamp).toMillis()).toBe(deadline);
    const hold = { caseId, held: true, reason: 'Preserve for legal hold', idempotencyKey: 'hold-before-cleanup-01' };
    const historyPath = `auditLogs/${reviewRetentionHistoryAuditId(
      `auditLogs/${id('preexisting-history')}`,
    )}`;
    db.rows.set(historyPath, {
      auditId: historyPath.split('/')[1], reviewCaseId: caseId,
      reviewId, targetUid: 'author', action: 'stay_review_case_audit_retained',
      retentionAt: Timestamp.fromMillis(Date.now() - 1),
    });
    await updateCaseLegalHold(call('admin', hold), db.firestore());
    await purgeExpiredRecords(db.firestore(), Timestamp.now());
    expect(db.rows.has(`appeals/${appealId}`)).toBe(false);
    expect(db.rows.has(`stayReviews/${reviewId}`)).toBe(false);
    expect(db.rows.has(historyPath)).toBe(false);
    await updateCaseLegalHold(call('admin', { ...hold, held: false, idempotencyKey: 'release-before-cleanup-01' }), db.firestore());
    await purgeExpiredRecords(db.firestore(), Timestamp.now());
    const auditCount = [...db.rows.values()].filter((row) =>
      row['caseId'] === caseId || row['reviewCaseId'] === caseId).length;
    await purgeExpiredRecords(db.firestore(), Timestamp.now());
    expect(db.rows.has(`stayReviews/${reviewId}`)).toBe(false);
    expect(db.rows.has(`moderationCases/${caseId}`)).toBe(false);
    expect(db.rows.has(historyPath)).toBe(false);
    expect(db.rows.has('stayReviews/ordinary')).toBe(true);
    expect(db.rows.has('supportCases/unrelated')).toBe(true);
    const audits = [...db.rows.values()].filter((row) =>
      row['caseId'] === caseId || row['reviewCaseId'] === caseId);
    expect(audits).toHaveLength(auditCount);
    expect(audits).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'stay_review_decision_retained', decisionActionId: actionId, decision: 'stay_review_hidden' }),
      expect.objectContaining({ action: 'stay_review_appeal_retained', appealId, outcome: 'upheld' }),
      expect.objectContaining({ action: 'stay_review_case_audit_retained', event: 'legal_hold_applied' }),
      expect.objectContaining({ action: 'stay_review_case_audit_retained', event: 'legal_hold_released' }),
      expect.objectContaining({ action: 'stay_review_permanently_deleted', retentionAt: null }),
    ]));
    expect(audits.filter((row) => row['reviewCaseId'] === caseId)
      .every((row) => !('reason' in row) && !('additionalEvidence' in row)
        && row['retentionAt'] instanceof Timestamp && row['createdAt'] instanceof Timestamp
        && row['retentionAt'].toMillis() - row['createdAt'].toMillis() === 365 * day)).toBe(true);
  });

  it('retains an open-case appeal until closure and leaves community appeals on the generic policy', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const db = new MemoryDb();
    seedStaff(db, 'moderator', 'MODERATOR');
    seedStaff(db, 'reviewer', 'APPEALS_REVIEWER');
    const { caseId, actionId, reviewId } = seedReview(db);
    const reviewAppealId = id(`appeal\0author\0${actionId}`);
    db.rows.set(`appeals/${reviewAppealId}`, {
      caseId, targetUid: 'author', decisionActionId: actionId, status: 'under_review',
      contentTargetType: 'stayReview', contentTargetId: reviewId,
      assignedTo: 'reviewer', retentionAt: null,
    });
    await decideAppeal(call('reviewer', {
      appealId: reviewAppealId, outcome: 'upheld', reason: 'Review complete',
      idempotencyKey: 'open-review-decision-key-001',
    }), db.firestore());
    expect(db.rows.get(`appeals/${reviewAppealId}`)?.['retentionAt']).toBeNull();
    const appealActionId = id('appeal-decision\0reviewer\0open-review-decision-key-001');
    expect(db.rows.get(`moderationActions/${appealActionId}`)?.['retentionAt']).toBeNull();
    for (const path of [`moderationCases/${caseId}`, `moderationActions/${actionId}`, `stayReviews/${reviewId}`]) {
      db.rows.set(path, { ...db.rows.get(path), retentionAt: Timestamp.now() });
    }
    await purgeExpiredRecords(db.firestore(), Timestamp.fromMillis(Date.now() + 1000 * day));
    expect(db.rows.has(`stayReviews/${reviewId}`)).toBe(true);
    expect(db.rows.has(`moderationActions/${actionId}`)).toBe(true);
    expect(db.rows.has(`moderationCases/${caseId}`)).toBe(true);
    await updateCase(call('moderator', { caseId, status: 'closed', resolution: 'substantiated' }), db.firestore());
    const deadline = (db.rows.get(`moderationCases/${caseId}`)?.['retentionAt'] as Timestamp).toMillis();
    expect((db.rows.get(`appeals/${reviewAppealId}`)?.['retentionAt'] as Timestamp).toMillis()).toBe(deadline);
    expect((db.rows.get(`moderationActions/${appealActionId}`)?.['retentionAt'] as Timestamp).toMillis()).toBe(deadline);

    const communityCase = id('community-appeal-case');
    const communityAction = id('community-appeal-action');
    const communityAppeal = id(`appeal\0author\0${communityAction}`);
    db.rows.set(`moderationCases/${communityCase}`, {
      targetType: 'communityPost', targetUid: 'author', status: 'resolved',
      reporterUids: ['subject'], retentionAt: null,
    });
    db.rows.set(`moderationActions/${communityAction}`, {
      action: 'community_content_removed', actorUid: 'moderator', targetUid: 'author',
      caseId: communityCase, retentionAt: null,
    });
    db.rows.set(`appeals/${communityAppeal}`, {
      caseId: communityCase, targetUid: 'author', decisionActionId: communityAction,
      status: 'under_review', assignedTo: 'reviewer', retentionAt: null,
    });
    await decideAppeal(call('reviewer', {
      appealId: communityAppeal, outcome: 'upheld', reason: 'Community decision confirmed',
      idempotencyKey: 'community-decision-key-001',
    }), db.firestore());
    const communityRetention = db.rows.get(`appeals/${communityAppeal}`)?.['retentionAt'] as Timestamp;
    expect(communityRetention.toMillis() - Date.now()).toBe(730 * day);
  });

  it('deletes an unheld closed review at the exact 180-day deadline, not before', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const db = new MemoryDb();
    seedStaff(db, 'moderator', 'MODERATOR');
    const { caseId, reviewId } = seedReview(db);
    await updateCase(call('moderator', { caseId, status: 'closed', resolution: 'substantiated' }), db.firestore());
    const deadline = (db.rows.get(`moderationCases/${caseId}`)?.['retentionAt'] as Timestamp).toMillis();
    await purgeExpiredRecords(db.firestore(), Timestamp.fromMillis(deadline - 1));
    expect(db.rows.has(`stayReviews/${reviewId}`)).toBe(true);
    await purgeExpiredRecords(db.firestore(), Timestamp.fromMillis(deadline));
    expect(db.rows.has(`stayReviews/${reviewId}`)).toBe(false);
  });

  it('deletes published case-linked review content under an active hold and decrements its projection once', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const db = new MemoryDb();
    seedStaff(db, 'moderator', 'MODERATOR');
    const { caseId, reviewId } = seedReview(db);
    const reviewPath = `stayReviews/${reviewId}`;
    const casePath = `moderationCases/${caseId}`;
    db.rows.set(reviewPath, {
      ...db.rows.get(reviewPath), status: 'published', moderationCaseId: null,
      moderationDecisionId: null, moderationHistoryId: null, text: 'review body',
    });
    db.rows.set(`publishedStayReviews/${reviewId}`, {
      reviewId, subjectUid: 'subject', rating: 3, text: null, status: 'published',
      publishedAt: Timestamp.now(),
    });
    db.rows.set('profileReviewStats/subject', {
      uid: 'subject', reviewCount: 1, ratingTotal: 3,
    });
    await updateCase(call('moderator', {
      caseId, status: 'closed', resolution: 'unsubstantiated',
    }), db.firestore());
    const deadline = db.rows.get(casePath)?.['retentionAt'] as Timestamp;
    db.rows.set(casePath, { ...db.rows.get(casePath), legalHold: true });
    await purgeExpiredRecords(db.firestore(), deadline);
    expect(db.rows.has(reviewPath)).toBe(false);
    expect(db.rows.has(`publishedStayReviews/${reviewId}`)).toBe(false);
    expect(db.rows.get('profileReviewStats/subject')).toMatchObject({
      reviewCount: 0, ratingTotal: 0,
    });
    await purgeExpiredRecords(db.firestore(), deadline);
    expect(db.rows.get('profileReviewStats/subject')).toMatchObject({
      reviewCount: 0, ratingTotal: 0,
    });
  });

  it.each([-1, 0, 1])('uses the same inclusive appeal deadline at offset %i ms', async (offset) => {
    vi.useFakeTimers();
    const base = Date.parse('2026-01-01T00:00:00Z');
    vi.setSystemTime(base);
    const db = new MemoryDb();
    const { actionId } = seedReview(db);
    vi.setSystemTime(base + 30 * day + offset);
    const member = await listMemberReviewDecisions(call('author', {}), db.firestore());
    expect(member.items[0].canAppeal).toBe(offset <= 0);
    const request = call('author', {
      decisionActionId: actionId, reason: 'Please reconsider', idempotencyKey: 'boundary-appeal-key-001',
    });
    if (offset > 0) {
      await expect(submitAppeal(request, db.firestore())).rejects.toMatchObject({ code: 'failed-precondition' });
    } else {
      expect((await submitAppeal(request, db.firestore())).status).toBe('submitted');
    }
  });
});
