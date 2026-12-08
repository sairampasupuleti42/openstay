"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.purgeExpiredSupportCases = void 0;
exports.purgeExpiredSupportRecords = purgeExpiredSupportRecords;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const firestore_db_js_1 = require("../firestore-db.js");
const policy_js_1 = require("../trust-safety/policy.js");
const supportRetentionMs = 365 * 86_400_000;
const auditRetentionMs = policy_js_1.TRUST_SAFETY_POLICY.securityAuditRetentionDays * 86_400_000;
const casePageSize = 50;
const noteDeletePageSize = 400;
exports.purgeExpiredSupportCases = (0, scheduler_1.onSchedule)({ schedule: 'every 24 hours', timeZone: 'UTC', region: 'us-central1' }, async () => {
    await purgeExpiredSupportRecords((0, firestore_db_js_1.getTargetFirestore)());
});
async function purgeExpiredSupportRecords(db, now = firestore_1.Timestamp.now()) {
    let cursor;
    let casesDeleted = 0;
    let notesDeleted = 0;
    while (true) {
        let query = db.collection('memberSupportRequests')
            .where('retentionAt', '<=', now)
            .orderBy('retentionAt', 'asc')
            .limit(casePageSize);
        if (cursor)
            query = query.startAfter(cursor);
        const page = await query.get();
        if (page.empty)
            break;
        for (const supportCase of page.docs) {
            const outcome = await purgeExpiredSupportCase(db, supportCase.ref, now);
            if (outcome.caseDeleted)
                casesDeleted++;
            notesDeleted += outcome.notesDeleted;
        }
        if (page.size < casePageSize)
            break;
        cursor = page.docs[page.docs.length - 1];
    }
    return { casesDeleted, notesDeleted };
}
async function purgeExpiredSupportCase(db, caseRef, now) {
    const supportCase = await caseRef.get();
    const data = supportCase.data();
    if (!data || data['status'] !== 'closed'
        || !(data['closedAt'] instanceof firestore_1.Timestamp)
        || !(data['retentionAt'] instanceof firestore_1.Timestamp)
        || data['retentionAt'].toMillis()
            !== data['closedAt'].toMillis() + supportRetentionMs
        || data['retentionAt'].toMillis() > now.toMillis()) {
        return { caseDeleted: false, notesDeleted: 0 };
    }
    const notes = await caseRef.collection('notes').limit(noteDeletePageSize).get();
    let notesDeleted = 0;
    if (!notes.empty) {
        const batch = db.batch();
        for (const note of notes.docs)
            batch.delete(note.ref);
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
            || !(current['closedAt'] instanceof firestore_1.Timestamp)
            || !(current['retentionAt'] instanceof firestore_1.Timestamp)
            || current['retentionAt'].toMillis()
                !== current['closedAt'].toMillis() + supportRetentionMs
            || current['retentionAt'].toMillis() > now.toMillis()
            || !remainingNotes.empty) {
            return false;
        }
        const auditRef = db.doc(`auditLogs/${(0, node_crypto_1.randomUUID)()}`);
        const auditNow = firestore_1.Timestamp.now();
        transaction.create(auditRef, {
            auditId: auditRef.id,
            actorUid: 'system:support-retention',
            supportCaseId: caseRef.id,
            action: 'support_case_content_deleted',
            outcome: 'success',
            createdAt: auditNow,
            retentionAt: firestore_1.Timestamp.fromMillis(auditNow.toMillis() + auditRetentionMs),
        });
        transaction.delete(caseRef);
        return true;
    });
    return { caseDeleted, notesDeleted };
}
