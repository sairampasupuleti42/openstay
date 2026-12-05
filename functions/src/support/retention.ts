import { randomUUID } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { getTargetFirestore } from '../firestore-db.js';
import { TRUST_SAFETY_POLICY } from '../trust-safety/policy.js';

const supportRetentionMs = 365 * 86_400_000;
const auditRetentionMs = TRUST_SAFETY_POLICY.securityAuditRetentionDays * 86_400_000;
const casePageSize = 50;
const noteDeletePageSize = 400;

export const purgeExpiredSupportCases = onSchedule(
  { schedule: 'every 24 hours', timeZone: 'UTC', region: 'us-central1' },
  async () => {
    await purgeExpiredSupportRecords(getTargetFirestore());
  },
);

export async function purgeExpiredSupportRecords(
  db: FirebaseFirestore.Firestore,
  now: Timestamp = Timestamp.now(),
): Promise<{ casesDeleted: number; notesDeleted: number }> {
  let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
  let casesDeleted = 0;
  let notesDeleted = 0;
  while (true) {
    let query = db.collection('memberSupportRequests')
      .where('retentionAt', '<=', now)
      .orderBy('retentionAt', 'asc')
      .limit(casePageSize);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    if (page.empty) break;
    for (const supportCase of page.docs) {
      const outcome = await purgeExpiredSupportCase(db, supportCase.ref, now);
      if (outcome.caseDeleted) casesDeleted++;
      notesDeleted += outcome.notesDeleted;
    }
    if (page.size < casePageSize) break;
    cursor = page.docs[page.docs.length - 1];
  }
  return { casesDeleted, notesDeleted };
}

async function purgeExpiredSupportCase(
  db: FirebaseFirestore.Firestore,
  caseRef: FirebaseFirestore.DocumentReference,
  now: Timestamp,
): Promise<{ caseDeleted: boolean; notesDeleted: number }> {
  const supportCase = await caseRef.get();
  const data = supportCase.data();
  if (!data || data['status'] !== 'closed'
      || !(data['closedAt'] instanceof Timestamp)
      || !(data['retentionAt'] instanceof Timestamp)
      || data['retentionAt'].toMillis()
        !== data['closedAt'].toMillis() + supportRetentionMs
      || data['retentionAt'].toMillis() > now.toMillis()) {
    return { caseDeleted: false, notesDeleted: 0 };
  }

  const notes = await caseRef.collection('notes').limit(noteDeletePageSize).get();
  let notesDeleted = 0;
  if (!notes.empty) {
    const batch = db.batch();
    for (const note of notes.docs) batch.delete(note.ref);
    await batch.commit();
    notesDeleted = notes.size;
    if (notes.size === noteDeletePageSize) {
      return { caseDeleted: false, notesDeleted };
    }
  }

  const caseDeleted = await db.runTransaction(async (transaction) => {
    const [currentCase, remainingNotes] = await Promise.all([
      transaction.get(caseRef),
      transaction.get(caseRef.collection('notes').limit(1)),
    ]);
    const current = currentCase.data();
    if (!current || current['status'] !== 'closed'
        || !(current['closedAt'] instanceof Timestamp)
        || !(current['retentionAt'] instanceof Timestamp)
        || current['retentionAt'].toMillis()
          !== current['closedAt'].toMillis() + supportRetentionMs
        || current['retentionAt'].toMillis() > now.toMillis()
        || !remainingNotes.empty) {
      return false;
    }
    const auditRef = db.doc(`auditLogs/${randomUUID()}`);
    const auditNow = Timestamp.now();
    transaction.create(auditRef, {
      auditId: auditRef.id,
      actorUid: 'system:support-retention',
      supportCaseId: caseRef.id,
      action: 'support_case_content_deleted',
      outcome: 'success',
      createdAt: auditNow,
      retentionAt: Timestamp.fromMillis(auditNow.toMillis() + auditRetentionMs),
    });
    transaction.delete(caseRef);
    return true;
  });
  return { caseDeleted, notesDeleted };
}
