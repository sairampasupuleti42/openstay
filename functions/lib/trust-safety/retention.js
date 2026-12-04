"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.purgeExpiredTrustSafetyRecords = exports.setModerationCaseLegalHold = void 0;
exports.updateCaseLegalHold = updateCaseLegalHold;
exports.purgeExpiredRecords = purgeExpiredRecords;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const https_1 = require("firebase-functions/v2/https");
const app_check_js_1 = require("../app-check.js");
const firestore_db_js_1 = require("../firestore-db.js");
const policy_js_1 = require("./policy.js");
const retentionCallableOptions = {
    region: 'us-central1',
    enforceAppCheck: app_check_js_1.enforceAppCheck,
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
];
exports.setModerationCaseLegalHold = (0, https_1.onCall)(retentionCallableOptions, (request) => updateCaseLegalHold(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.purgeExpiredTrustSafetyRecords = (0, scheduler_1.onSchedule)({ schedule: 'every 24 hours', timeZone: 'UTC', region: 'us-central1' }, async () => {
    await purgeExpiredRecords((0, firestore_db_js_1.getTargetFirestore)());
});
function caller(request) {
    const uid = request.auth?.uid;
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to continue.');
    if (request.auth?.token.email_verified !== true) {
        throw new https_1.HttpsError('failed-precondition', 'Verify your email before continuing.');
    }
    return uid;
}
function inputObject(data, fields) {
    if (!data || typeof data !== 'object' || Array.isArray(data)
        || Object.keys(data).some((key) => !fields.includes(key))) {
        throw new https_1.HttpsError('invalid-argument', 'The legal hold request is invalid.');
    }
    return data;
}
function digest(value) {
    return (0, node_crypto_1.createHash)('sha256').update(value).digest('hex');
}
function validText(value, maximum) {
    return typeof value === 'string' && value.trim().length > 0 && value.length <= maximum;
}
function reporterUids(data) {
    const reporters = data['reporterUids'];
    return Array.isArray(reporters) && reporters.every((uid) => typeof uid === 'string')
        ? reporters
        : typeof data['reporterUid'] === 'string'
            ? [data['reporterUid']]
            : [];
}
async function updateCaseLegalHold(request, db) {
    const actorUid = caller(request);
    const input = inputObject(request.data, ['caseId', 'held', 'reason', 'idempotencyKey']);
    const { caseId, held, reason, idempotencyKey } = input;
    if (typeof caseId !== 'string' || !idPattern.test(caseId)
        || typeof held !== 'boolean'
        || !validText(reason, 1000)
        || typeof idempotencyKey !== 'string' || !idempotencyPattern.test(idempotencyKey)) {
        throw new https_1.HttpsError('invalid-argument', 'The legal hold request is invalid.');
    }
    const operationId = digest(`legal-hold\0${actorUid}\0${idempotencyKey}`);
    const caseRef = db.doc(`moderationCases/${caseId}`);
    const operationRef = db.doc(`legalHoldOperations/${operationId}`);
    const eventRef = caseRef.collection('legalHoldEvents').doc(operationId);
    const auditRef = db.doc(`auditLogs/${(0, node_crypto_1.randomUUID)()}`);
    return db.runTransaction(async (transaction) => {
        const [caseSnapshot, existingOperation, role] = await Promise.all([
            transaction.get(caseRef),
            transaction.get(operationRef),
            (0, policy_js_1.assertStaffPermission)(transaction, db, actorUid, 'moderation.legalHold'),
        ]);
        const caseData = caseSnapshot.data();
        if (!caseData)
            throw new https_1.HttpsError('not-found', 'This case could not be found.');
        if (caseData['targetUid'] === actorUid || reporterUids(caseData).includes(actorUid)) {
            throw new https_1.HttpsError('permission-denied', 'An independent administrator is required.');
        }
        if (role !== 'SUPER_ADMIN') {
            throw new https_1.HttpsError('permission-denied', 'A super administrator is required.');
        }
        if (existingOperation.exists) {
            const saved = existingOperation.data();
            if (saved?.['caseId'] !== caseId || saved?.['held'] !== held
                || saved?.['reason'] !== reason.trim()) {
                throw new https_1.HttpsError('already-exists', 'This key was used for another legal hold change.');
            }
            return { caseId, held };
        }
        const now = firestore_1.Timestamp.now();
        const retentionAt = firestore_1.Timestamp.fromMillis(now.toMillis() + policy_js_1.TRUST_SAFETY_POLICY.securityAuditRetentionDays * 86_400_000);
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
async function purgeExpiredRecords(db, now = firestore_1.Timestamp.now()) {
    let deletedCount = 0;
    for (const collectionName of retainedCollections) {
        const expired = await db.collection(collectionName)
            .where('retentionAt', '<=', now)
            .orderBy('retentionAt', 'asc')
            .limit(purgeLimit)
            .get();
        for (const document of expired.docs) {
            if (await purgeRetainedDocument(db, document.ref, now))
                deletedCount++;
        }
    }
    const expiredRestrictions = await db.collectionGroup('items')
        .where('retentionAt', '<=', now)
        .orderBy('retentionAt', 'asc')
        .limit(purgeLimit)
        .get();
    for (const document of expiredRestrictions.docs) {
        if (await purgeRetainedDocument(db, document.ref, now))
            deletedCount++;
    }
    const expiredCases = await db.collection('moderationCases')
        .where('retentionAt', '<=', now)
        .orderBy('retentionAt', 'asc')
        .limit(purgeLimit)
        .get();
    for (const document of expiredCases.docs) {
        if (await purgeCaseShell(db, document.ref, now))
            deletedCount++;
    }
    return { deletedCount };
}
async function purgeRetainedDocument(db, documentRef, now) {
    return db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(documentRef);
        const data = snapshot.data();
        if (!data || !(data['retentionAt'] instanceof firestore_1.Timestamp)
            || data['retentionAt'].toMillis() > now.toMillis()
            || data['legalHold'] === true)
            return false;
        const caseId = data['caseId'];
        let caseRef = null;
        if (typeof caseId === 'string') {
            if (!idPattern.test(caseId))
                return false;
            caseRef = db.doc(`moderationCases/${caseId}`);
            const caseSnapshot = await transaction.get(caseRef);
            if (!caseSnapshot.exists || caseSnapshot.data()?.['legalHold'] === true)
                return false;
            if (documentRef.parent.id === 'appeals'
                && ['submitted', 'under_review'].includes(String(data['status'])))
                return false;
        }
        let reporterStatus = null;
        let appealEvents = null;
        if (documentRef.parent.id === 'reports') {
            reporterStatus = await transaction.get(db.doc(`reportStatuses/${documentRef.id}`));
        }
        if (documentRef.parent.id === 'appeals') {
            appealEvents = await transaction.get(documentRef.collection('events').limit(451));
            if (appealEvents.size > 450)
                return false;
        }
        if (reporterStatus?.exists)
            transaction.delete(reporterStatus.ref);
        for (const event of appealEvents?.docs ?? [])
            transaction.delete(event.ref);
        transaction.delete(documentRef);
        return true;
    });
}
async function purgeCaseShell(db, caseRef, now) {
    return db.runTransaction(async (transaction) => {
        const caseSnapshot = await transaction.get(caseRef);
        const caseData = caseSnapshot.data();
        if (!caseData || !(caseData['retentionAt'] instanceof firestore_1.Timestamp)
            || caseData['retentionAt'].toMillis() > now.toMillis()
            || caseData['legalHold'] === true)
            return false;
        const caseId = caseRef.id;
        const related = await Promise.all([
            ...retainedCollections.map((collectionName) => transaction.get(db.collection(collectionName).where('caseId', '==', caseId).limit(1))),
            transaction.get(db.collectionGroup('items').where('caseId', '==', caseId).limit(1)),
        ]);
        if (related.some((query) => !query.empty))
            return false;
        const [notes, holdEvents] = await Promise.all([
            transaction.get(caseRef.collection('notes').limit(451)),
            transaction.get(caseRef.collection('legalHoldEvents').limit(451)),
        ]);
        if (notes.size > 450 || holdEvents.size > 450)
            return false;
        if (holdEvents.docs.some((event) => !(event.data()['retentionAt'] instanceof firestore_1.Timestamp)
            || event.data()['retentionAt'].toMillis() > now.toMillis()))
            return false;
        for (const note of notes.docs)
            transaction.delete(note.ref);
        for (const event of holdEvents.docs)
            transaction.delete(event.ref);
        transaction.delete(caseRef);
        return true;
    });
}
