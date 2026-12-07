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
  const caseId = id('case');
  const reviewId = id('review');
  const actionId = id('action');
  db.rows.set(`users/author`, { accountStatus: 'active' });
  db.rows.set(`moderationCases/${caseId}`, {
    caseId, targetType: 'stayReview', targetId: reviewId, targetUid: 'author',
    requestId: id('request'), reviewAuthorUid: 'author', reviewSubjectUid: 'subject',
    reporterUids: ['subject'], conflictUids: ['author', 'subject'],
    status: 'resolved', assignedTo: 'moderator', legalHold: false,
  });
  db.rows.set(`stayReviews/${reviewId}`, {
    reviewId, authorUid: 'author', subjectUid: 'subject', status: 'moderation_hidden',
    rating: 3, moderationCaseId: caseId, moderationDecisionId: actionId,
  });
  db.rows.set(`moderationActions/${actionId}`, {
    caseId, targetId: reviewId, targetUid: 'author', actorUid: 'moderator',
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
      retentionAt: deadline, legalHold: false,
    });
    const originalAppeal = {
      appealId, caseId, decisionActionId: actionId, targetUid: 'author',
      status: 'decided', outcome: 'overturned', decidedAt: Timestamp.now(),
      retentionAt: deadline, decidedBy: 'private-staff',
      reason: 'private-reason', decisionReason: 'private-decision-reason',
      additionalEvidence: 'private-evidence', reporterUid: 'private-reporter',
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
    expect((await exportReviews('subject')).items).toEqual([]);
    db.rows.set(`appeals/${appealId}`, { ...originalAppeal, targetUid: 'subject' });
    await expect(exportReviews()).rejects.toMatchObject({ code: 'failed-precondition' });
    db.rows.set(`appeals/${appealId}`, originalAppeal);
    await expect(readDataExportPage(call('subject', {
      category: 'reviews', uid: 'author',
    }), db.firestore())).rejects.toMatchObject({ code: 'invalid-argument' });
    db.rows.set('users/inactive', { uid: 'inactive', accountStatus: 'deactivated' });
    await expect(exportReviews('inactive')).rejects.toMatchObject({ code: 'failed-precondition' });
    await purgeExpiredRecords(db.firestore(), Timestamp.now());
    expect(db.rows.has(`appeals/${appealId}`)).toBe(false);
    const after = await exportReviews();
    expect(after.items[0]).toMatchObject({ id: reviewId, moderationAppeal: expectedAppeal });
    expect(JSON.stringify(after)).not.toMatch(/private-staff|private-reason|private-decision-reason|private-evidence|private-reporter/);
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
      { outcome: 'modified' },
      { decidedAt: 'invalid' },
      { retentionAt: null },
    ]) {
      db.rows.set(historyPath, { ...history, ...invalid });
      await expect(exportReviews()).rejects.toMatchObject({ code: 'failed-precondition' });
    }
    db.rows.set(historyPath, { ...history, retentionAt: Timestamp.now() });
    expect((await exportReviews()).items[0]).not.toHaveProperty('moderationAppeal');
    db.rows.delete(historyPath);
    expect((await exportReviews()).items[0]).not.toHaveProperty('moderationAppeal');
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
    expect(second.nextCursor).toBeNull();
    expect(new Set([...first.items, ...second.items].map((item) => item['id'])).size).toBe(11);
    expect([...first.items, ...second.items].every((item) =>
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

  it('authorizes independent super administrators, keeps retries atomic, and preserves community holds', async () => {
    const db = new MemoryDb();
    seedStaff(db, 'admin', 'SUPER_ADMIN');
    seedStaff(db, 'moderator', 'MODERATOR');
    const { caseId } = seedReview(db);
    const input = {
      caseId, held: true, reason: 'Authorized preservation', idempotencyKey: 'hold-apply-key-00001',
    };
    const invoke = (actor: string, data = input) => updateCaseLegalHold(call(actor, data), db.firestore());
    await expect(invoke('moderator')).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(invoke('nobody')).rejects.toMatchObject({ code: 'failed-precondition' });
    db.rows.set('userRestrictions/admin', { uid: 'admin', activeScopes: { MESSAGING: { expiresAt: null } } });
    await expect(invoke('admin')).rejects.toMatchObject({ code: 'failed-precondition' });
    db.rows.delete('userRestrictions/admin');
    const original = db.rows.get(`moderationCases/${caseId}`)!;
    db.rows.set(`moderationCases/${caseId}`, { ...original, conflictUids: ['author', 'subject', 'admin'] });
    await expect(invoke('admin')).rejects.toMatchObject({ code: 'permission-denied' });
    db.rows.set(`moderationCases/${caseId}`, { ...original, conflictUids: ['author'] });
    await expect(invoke('admin')).rejects.toMatchObject({ code: 'permission-denied' });
    db.rows.set(`moderationCases/${caseId}`, original);
    expect([...db.rows.keys()].filter((path) => path.startsWith('legalHoldOperations/'))).toHaveLength(0);
    expect(await invoke('admin')).toEqual({ caseId, held: true });
    expect(await invoke('admin')).toEqual({ caseId, held: true });
    await expect(invoke('admin', { ...input, reason: 'Different reason' }))
      .rejects.toMatchObject({ code: 'already-exists' });
    expect([...db.rows.keys()].filter((path) => path.startsWith('legalHoldOperations/'))).toHaveLength(1);
    expect([...db.rows.values()].filter((row) => row['action'] === 'legal_hold_applied')).toHaveLength(1);
    expect(db.rows.get(`moderationCases/${caseId}`)?.['legalHold']).toBe(true);
    await invoke('admin', { ...input, held: false, idempotencyKey: 'hold-release-key-001' });
    expect(db.rows.get(`moderationCases/${caseId}`)?.['legalHold']).toBe(false);
    const communityId = id('community-case');
    db.rows.set(`moderationCases/${communityId}`, {
      targetType: 'communityPost', targetUid: 'author', reporterUids: ['subject'], status: 'closed',
    });
    await invoke('admin', { ...input, caseId: communityId, idempotencyKey: 'community-hold-key-001' });
    const event = [...db.rows.entries()].find(([path]) => path.startsWith(`moderationCases/${communityId}/legalHoldEvents/`))![1];
    expect((event['retentionAt'] as Timestamp).toMillis() - (event['createdAt'] as Timestamp).toMillis()).toBe(365 * day);
  });

  it('closes at 180 days, holds pending appeals, and retains minimal history after retry-safe cleanup', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const db = new MemoryDb();
    seedStaff(db, 'moderator', 'MODERATOR');
    seedStaff(db, 'reviewer', 'APPEALS_REVIEWER');
    seedStaff(db, 'admin', 'SUPER_ADMIN');
    const { caseId, reviewId, actionId } = seedReview(db);
    const appealId = id('appeal');
    db.rows.set(`appeals/${appealId}`, {
      appealId, caseId, targetUid: 'author', decisionActionId: actionId,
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
    expect(db.rows.has(`stayReviews/${reviewId}`)).toBe(true);
    vi.setSystemTime(deadline + 1);
    await decideAppeal(call('reviewer', {
      appealId, outcome: 'upheld', reason: 'Decision confirmed', idempotencyKey: 'review-decision-key-001',
    }), db.firestore());
    expect((db.rows.get(`appeals/${appealId}`)?.['retentionAt'] as Timestamp).toMillis()).toBe(deadline);
    expect((db.rows.get(`moderationActions/${actionId}`)?.['retentionAt'] as Timestamp).toMillis()).toBe(deadline);
    expect((db.rows.get(`moderationCases/${caseId}`)?.['retentionAt'] as Timestamp).toMillis()).toBe(deadline);
    const hold = { caseId, held: true, reason: 'Preserve for legal hold', idempotencyKey: 'hold-before-cleanup-01' };
    const historyPath = `auditLogs/${id('preexisting-history')}`;
    db.rows.set(historyPath, {
      reviewCaseId: caseId, action: 'stay_review_case_audit_retained',
      retentionAt: Timestamp.fromMillis(Date.now() - 1),
    });
    await updateCaseLegalHold(call('admin', hold), db.firestore());
    await purgeExpiredRecords(db.firestore(), Timestamp.now());
    expect(db.rows.has(`appeals/${appealId}`)).toBe(true);
    expect(db.rows.has(`stayReviews/${reviewId}`)).toBe(true);
    expect(db.rows.has(historyPath)).toBe(true);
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
    const reviewAppealId = id('open-review-appeal');
    db.rows.set(`appeals/${reviewAppealId}`, {
      caseId, targetUid: 'author', decisionActionId: actionId, status: 'under_review',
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
    const communityAppeal = id('community-appeal');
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
