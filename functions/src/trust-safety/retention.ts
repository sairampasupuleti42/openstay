import { createHash, randomUUID } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { CallableRequest, HttpsError, onCall } from 'firebase-functions/v2/https';
import { enforceAppCheck } from '../app-check.js';
import { getTargetFirestore } from '../firestore-db.js';
import { assertStaffPermission, TRUST_SAFETY_POLICY } from './policy.js';

const retentionCallableOptions = {
  region: 'us-central1',
  enforceAppCheck,
};
const idPattern = /^[a-f0-9]{64}$/;
const idempotencyPattern = /^[A-Za-z0-9_-]{16,128}$/;
const purgeLimit = 50;
const retainedCollections = [
  'reports',
  'appeals',
  'moderationActions',
  'moderationOperations',
  'appealOperations',
  'auditLogs',
  'staffRoleOperations',
  'legalHoldOperations',
  'communityPostOperations',
  'communityEngagementOperations',
  'communityRateLimits',
] as const;

export const setModerationCaseLegalHold = onCall(retentionCallableOptions, (request) =>
  updateCaseLegalHold(request, getTargetFirestore()));

export const purgeExpiredTrustSafetyRecords = onSchedule(
  { schedule: 'every 24 hours', timeZone: 'UTC', region: 'us-central1' },
  async () => {
    await purgeExpiredRecords(getTargetFirestore());
  },
);

function caller(request: CallableRequest<unknown>): string {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to continue.');
  if (request.auth?.token.email_verified !== true) {
    throw new HttpsError('failed-precondition', 'Verify your email before continuing.');
  }
  return uid;
}

function inputObject(data: unknown, fields: string[]): Record<string, unknown> {
  if (!data || typeof data !== 'object' || Array.isArray(data)
      || Object.keys(data).some((key) => !fields.includes(key))) {
    throw new HttpsError('invalid-argument', 'The legal hold request is invalid.');
  }
  return data as Record<string, unknown>;
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function validText(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maximum;
}

function reporterUids(data: FirebaseFirestore.DocumentData): string[] {
  const reporters = data['reporterUids'];
  return Array.isArray(reporters) && reporters.every((uid) => typeof uid === 'string')
    ? reporters
    : typeof data['reporterUid'] === 'string'
      ? [data['reporterUid']]
      : [];
}

export async function updateCaseLegalHold(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const actorUid = caller(request);
  const input = inputObject(request.data, ['caseId', 'held', 'reason', 'idempotencyKey']);
  const { caseId, held, reason, idempotencyKey } = input;
  if (typeof caseId !== 'string' || !idPattern.test(caseId)
      || typeof held !== 'boolean'
      || !validText(reason, 1000)
      || typeof idempotencyKey !== 'string' || !idempotencyPattern.test(idempotencyKey)) {
    throw new HttpsError('invalid-argument', 'The legal hold request is invalid.');
  }
  const operationId = digest(`legal-hold\0${actorUid}\0${idempotencyKey}`);
  const caseRef = db.doc(`moderationCases/${caseId}`);
  const operationRef = db.doc(`legalHoldOperations/${operationId}`);
  const eventRef = caseRef.collection('legalHoldEvents').doc(operationId);
  const auditRef = db.doc(`auditLogs/${randomUUID()}`);
  return db.runTransaction(async (transaction) => {
    const [caseSnapshot, existingOperation, role] = await Promise.all([
      transaction.get(caseRef),
      transaction.get(operationRef),
      assertStaffPermission(transaction, db, actorUid, 'moderation.legalHold'),
    ]);
    const caseData = caseSnapshot.data();
    if (!caseData) throw new HttpsError('not-found', 'This case could not be found.');
    if (caseData['targetUid'] === actorUid || reporterUids(caseData).includes(actorUid)) {
      throw new HttpsError('permission-denied', 'An independent administrator is required.');
    }
    if (role !== 'SUPER_ADMIN') {
      throw new HttpsError('permission-denied', 'A super administrator is required.');
    }
    if (existingOperation.exists) {
      const saved = existingOperation.data();
      if (saved?.['caseId'] !== caseId || saved?.['held'] !== held
          || saved?.['reason'] !== reason.trim()) {
        throw new HttpsError('already-exists', 'This key was used for another legal hold change.');
      }
      return { caseId, held };
    }
    const now = Timestamp.now();
    const retentionAt = Timestamp.fromMillis(
      now.toMillis() + TRUST_SAFETY_POLICY.securityAuditRetentionDays * 86_400_000,
    );
    transaction.update(caseRef, {
      legalHold: held,
      legalHoldUpdatedAt: now,
      legalHoldUpdatedBy: actorUid,
      updatedAt: now,
    });
    transaction.create(eventRef, {
      eventId: operationId,
      caseId,
      actorUid,
      held,
      reason: reason.trim(),
      createdAt: now,
      retentionAt,
    });
    transaction.create(operationRef, {
      operationId,
      caseId,
      actorUid,
      held,
      reason: reason.trim(),
      createdAt: now,
      retentionAt,
    });
    transaction.create(auditRef, {
      auditId: auditRef.id,
      actorUid,
      caseId,
      targetUid: caseData['targetUid'] ?? null,
      action: held ? 'legal_hold_applied' : 'legal_hold_released',
      reason: reason.trim(),
      createdAt: now,
      retentionAt,
    });
    return { caseId, held };
  });
}

export async function purgeExpiredRecords(
  db: FirebaseFirestore.Firestore,
  now: Timestamp = Timestamp.now(),
): Promise<{ deletedCount: number }> {
  let deletedCount = 0;
  for (const collectionName of retainedCollections) {
    const expired = await db.collection(collectionName)
      .where('retentionAt', '<=', now)
      .orderBy('retentionAt', 'asc')
      .limit(purgeLimit)
      .get();
    for (const document of expired.docs) {
      if (await purgeRetainedDocument(db, document.ref, now)) deletedCount++;
    }
  }

  const expiredRestrictions = await db.collectionGroup('items')
    .where('retentionAt', '<=', now)
    .orderBy('retentionAt', 'asc')
    .limit(purgeLimit)
    .get();
  for (const document of expiredRestrictions.docs) {
    if (await purgeRetainedDocument(db, document.ref, now)) deletedCount++;
  }

  const expiredCases = await db.collection('moderationCases')
    .where('retentionAt', '<=', now)
    .orderBy('retentionAt', 'asc')
    .limit(purgeLimit)
    .get();
  for (const document of expiredCases.docs) {
    if (await purgeCaseShell(db, document.ref, now)) deletedCount++;
  }
  return { deletedCount };
}

async function purgeRetainedDocument(
  db: FirebaseFirestore.Firestore,
  documentRef: FirebaseFirestore.DocumentReference,
  now: Timestamp,
): Promise<boolean> {
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(documentRef);
    const data = snapshot.data();
    if (!data || !(data['retentionAt'] instanceof Timestamp)
        || data['retentionAt'].toMillis() > now.toMillis()
        || data['legalHold'] === true) return false;
    const caseId = data['caseId'];
    let caseRef: FirebaseFirestore.DocumentReference | null = null;
    if (typeof caseId === 'string') {
      if (!idPattern.test(caseId)) return false;
      caseRef = db.doc(`moderationCases/${caseId}`);
      const caseSnapshot = await transaction.get(caseRef);
      if (!caseSnapshot.exists || caseSnapshot.data()?.['legalHold'] === true) return false;
      if (documentRef.parent.id === 'appeals'
          && ['submitted', 'under_review'].includes(String(data['status']))) return false;
    }

    let reporterStatus: FirebaseFirestore.DocumentSnapshot | null = null;
    let appealEvents: FirebaseFirestore.QuerySnapshot | null = null;
    if (documentRef.parent.id === 'reports') {
      reporterStatus = await transaction.get(db.doc(`reportStatuses/${documentRef.id}`));
    }
    if (documentRef.parent.id === 'appeals') {
      appealEvents = await transaction.get(documentRef.collection('events').limit(451));
      if (appealEvents.size > 450) return false;
    }
    if (reporterStatus?.exists) transaction.delete(reporterStatus.ref);
    for (const event of appealEvents?.docs ?? []) transaction.delete(event.ref);
    transaction.delete(documentRef);
    return true;
  });
}

async function purgeCaseShell(
  db: FirebaseFirestore.Firestore,
  caseRef: FirebaseFirestore.DocumentReference,
  now: Timestamp,
): Promise<boolean> {
  return db.runTransaction(async (transaction) => {
    const caseSnapshot = await transaction.get(caseRef);
    const caseData = caseSnapshot.data();
    if (!caseData || !(caseData['retentionAt'] instanceof Timestamp)
        || caseData['retentionAt'].toMillis() > now.toMillis()
        || caseData['legalHold'] === true) return false;
    const caseId = caseRef.id;
    const related = await Promise.all([
      ...retainedCollections.map((collectionName) =>
        transaction.get(db.collection(collectionName).where('caseId', '==', caseId).limit(1))),
      transaction.get(db.collectionGroup('items').where('caseId', '==', caseId).limit(1)),
    ]);
    if (related.some((query) => !query.empty)) return false;
    const [notes, holdEvents] = await Promise.all([
      transaction.get(caseRef.collection('notes').limit(451)),
      transaction.get(caseRef.collection('legalHoldEvents').limit(451)),
    ]);
    if (notes.size > 450 || holdEvents.size > 450) return false;
    if (holdEvents.docs.some((event) =>
      !(event.data()['retentionAt'] instanceof Timestamp)
      || (event.data()['retentionAt'] as Timestamp).toMillis() > now.toMillis(),
    )) return false;
    for (const note of notes.docs) transaction.delete(note.ref);
    for (const event of holdEvents.docs) transaction.delete(event.ref);
    transaction.delete(caseRef);
    return true;
  });
}
