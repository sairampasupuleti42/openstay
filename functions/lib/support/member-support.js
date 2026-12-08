"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getSupportCaseMetrics = exports.addSupportCaseNote = exports.updateSupportCaseStatus = exports.assignSupportCase = exports.listSupportCaseNotes = exports.getSupportCase = exports.listSupportCases = exports.listMyMemberSupportRequests = exports.submitMemberSupportRequest = void 0;
exports.normalizeSupportMessage = normalizeSupportMessage;
exports.submitRequest = submitRequest;
exports.listMyRequests = listMyRequests;
exports.listStaffCases = listStaffCases;
exports.getStaffCase = getStaffCase;
exports.listStaffCaseNotes = listStaffCaseNotes;
exports.setCaseAssignment = setCaseAssignment;
exports.transitionCaseStatus = transitionCaseStatus;
exports.addStaffCaseNote = addStaffCaseNote;
exports.readSupportCaseMetrics = readSupportCaseMetrics;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const app_check_js_1 = require("../app-check.js");
const sessions_js_1 = require("../auth/sessions.js");
const firestore_db_js_1 = require("../firestore-db.js");
const policy_js_1 = require("../trust-safety/policy.js");
const callableOptions = { region: 'us-central1', enforceAppCheck: app_check_js_1.enforceAppCheck };
const idPattern = /^[a-f0-9]{64}$/;
const idempotencyPattern = /^[A-Za-z0-9_-]{16,128}$/;
const noteCursorPattern = /^[A-Za-z0-9_-]{1,128}$/;
const pageSize = 25;
const messageMaxLength = 4000;
const auditRetentionMs = policy_js_1.TRUST_SAFETY_POLICY.securityAuditRetentionDays * 86_400_000;
const supportRetentionMs = 365 * 86_400_000;
const supportStatuses = [
    'submitted',
    'in_progress',
    'waiting_for_member',
    'resolved',
    'closed',
];
const aggregateStatuses = ['submitted', 'in_progress', 'resolved', 'closed'];
const openStatuses = ['submitted', 'in_progress', 'resolved'];
const aggregateMinimum = 5;
exports.submitMemberSupportRequest = (0, https_1.onCall)(callableOptions, (request) => submitRequest(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.listMyMemberSupportRequests = (0, https_1.onCall)(callableOptions, (request) => listMyRequests(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.listSupportCases = (0, https_1.onCall)(callableOptions, (request) => listStaffCases(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.getSupportCase = (0, https_1.onCall)(callableOptions, (request) => getStaffCase(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.listSupportCaseNotes = (0, https_1.onCall)(callableOptions, (request) => listStaffCaseNotes(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.assignSupportCase = (0, https_1.onCall)(callableOptions, (request) => setCaseAssignment(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.updateSupportCaseStatus = (0, https_1.onCall)(callableOptions, (request) => transitionCaseStatus(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.addSupportCaseNote = (0, https_1.onCall)(callableOptions, (request) => addStaffCaseNote(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.getSupportCaseMetrics = (0, https_1.onCall)(callableOptions, (request) => readSupportCaseMetrics(request, (0, firestore_db_js_1.getTargetFirestore)()));
async function caller(request, db) {
    return (await (0, sessions_js_1.assertValidSession)(request, db)).uid;
}
function inputObject(data, fields) {
    if (!data || typeof data !== 'object' || Array.isArray(data)
        || Object.keys(data).some((key) => !fields.includes(key))) {
        throw new https_1.HttpsError('invalid-argument', 'The support request is invalid.');
    }
    return data;
}
function normalizeSupportMessage(value) {
    if (typeof value !== 'string' || value.length > messageMaxLength) {
        throw new https_1.HttpsError('invalid-argument', 'Enter a message of up to 4000 characters.');
    }
    const normalized = value.normalize('NFC')
        .replace(/\r\n?/g, '\n')
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .trim();
    if (!normalized || normalized.length > messageMaxLength) {
        throw new https_1.HttpsError('invalid-argument', 'Enter a message of up to 4000 characters.');
    }
    return normalized;
}
function digest(value) {
    return (0, node_crypto_1.createHash)('sha256').update(value).digest('hex');
}
function status(value) {
    return typeof value === 'string' && supportStatuses.includes(value);
}
async function supportCaller(request, db) {
    return caller(request, db);
}
async function requireSupportPermission(transaction, db, uid, permission) {
    const role = await (0, policy_js_1.assertStaffPermission)(transaction, db, uid, permission);
    if (role !== 'SUPPORT') {
        throw new https_1.HttpsError('permission-denied', 'Only authorized support staff can use this operation.');
    }
}
function supportCaseRef(db, caseId) {
    return db.doc(`memberSupportRequests/${caseId}`);
}
function requiredText(value, maximum) {
    return typeof value === 'string' && value.trim().length > 0 && value.length <= maximum;
}
function supportAudit(transaction, db, actorUid, action, now, fields = {}, minimal = false) {
    const auditRef = db.doc(`auditLogs/${(0, node_crypto_1.randomUUID)()}`);
    transaction.create(auditRef, {
        ...fields,
        actorUid,
        action,
        ...(minimal ? {} : {
            auditId: auditRef.id,
            createdAt: now,
            retentionAt: firestore_1.Timestamp.fromMillis(now.toMillis() + auditRetentionMs),
        }),
    });
}
function hasSupportConflict(uid, data) {
    return uid === data['memberUid'];
}
const conflictDenied = Symbol('support-conflict-denied');
function denySupportConflict(transaction, db, actorUid, action) {
    supportAudit(transaction, db, actorUid, action, firestore_1.Timestamp.now(), { outcome: 'denied' }, true);
    return conflictDenied;
}
async function runSupportTransaction(db, work) {
    const result = await db.runTransaction(work);
    if (result === conflictDenied) {
        throw new https_1.HttpsError('permission-denied', 'This support operation is not permitted.');
    }
    return result;
}
function timestampString(value) {
    return value instanceof firestore_1.Timestamp ? value.toDate().toISOString() : null;
}
function staffCaseSummary(caseId, data) {
    if (!status(data['status']) || !(data['createdAt'] instanceof firestore_1.Timestamp)
        || !(data['updatedAt'] instanceof firestore_1.Timestamp)
        || (data['assignedTo'] != null && typeof data['assignedTo'] !== 'string')) {
        throw new https_1.HttpsError('failed-precondition', 'This support case requires attention.');
    }
    return {
        caseId,
        status: data['status'],
        assignedTo: typeof data['assignedTo'] === 'string' ? data['assignedTo'] : null,
        createdAt: data['createdAt'].toDate().toISOString(),
        updatedAt: data['updatedAt'].toDate().toISOString(),
    };
}
function supportNotePage(snapshot, limit) {
    const docs = snapshot.docs.slice(0, limit);
    return {
        items: docs.map((doc) => {
            const data = doc.data();
            if (typeof data['actorUid'] !== 'string' || typeof data['note'] !== 'string'
                || !(data['createdAt'] instanceof firestore_1.Timestamp)) {
                throw new https_1.HttpsError('failed-precondition', 'Support case notes require attention.');
            }
            return {
                noteId: doc.id,
                actorUid: data['actorUid'],
                note: data['note'],
                createdAt: data['createdAt'].toDate().toISOString(),
            };
        }),
        nextCursor: snapshot.size > limit ? docs[docs.length - 1]?.id ?? null : null,
    };
}
async function submitRequest(request, db) {
    const memberUid = await caller(request, db);
    const input = inputObject(request.data, ['message', 'idempotencyKey']);
    const message = normalizeSupportMessage(input['message']);
    const idempotencyKey = input['idempotencyKey'];
    if (typeof idempotencyKey !== 'string' || !idempotencyPattern.test(idempotencyKey)) {
        throw new https_1.HttpsError('invalid-argument', 'The support request is invalid.');
    }
    const requestId = digest(`member-support\0${memberUid}\0${idempotencyKey}`);
    const requestRef = db.doc(`memberSupportRequests/${requestId}`);
    return db.runTransaction(async (transaction) => {
        const existing = await transaction.get(requestRef);
        if (existing.exists) {
            const saved = existing.data();
            if (saved?.['memberUid'] !== memberUid || saved['message'] !== message) {
                throw new https_1.HttpsError('already-exists', 'This request key was used for different details.');
            }
            if (!status(saved['status'])) {
                throw new https_1.HttpsError('failed-precondition', 'This support request requires attention.');
            }
            return { requestId, status: saved['status'] };
        }
        const now = firestore_1.Timestamp.now();
        transaction.create(requestRef, {
            requestId,
            memberUid,
            message,
            status: 'submitted',
            assignedTo: null,
            assignedAt: null,
            createdAt: now,
            statusUpdatedAt: now,
            updatedAt: now,
        });
        return { requestId, status: 'submitted' };
    });
}
async function listMyRequests(request, db) {
    const memberUid = await caller(request, db);
    const input = inputObject(request.data, ['cursor']);
    const cursor = input['cursor'];
    if (cursor !== null && (typeof cursor !== 'string' || !idPattern.test(cursor))) {
        throw new https_1.HttpsError('invalid-argument', 'The support request cursor is invalid.');
    }
    let query = db.collection('memberSupportRequests')
        .where('memberUid', '==', memberUid)
        .orderBy('createdAt', 'desc')
        .orderBy(firestore_1.FieldPath.documentId(), 'desc')
        .limit(pageSize + 1);
    if (typeof cursor === 'string') {
        const cursorSnapshot = await db.doc(`memberSupportRequests/${cursor}`).get();
        const cursorData = cursorSnapshot.data();
        if (!cursorSnapshot.exists || cursorData?.['memberUid'] !== memberUid
            || !(cursorData['createdAt'] instanceof firestore_1.Timestamp)) {
            throw new https_1.HttpsError('invalid-argument', 'The support request cursor is invalid.');
        }
        query = query.startAfter(cursorSnapshot);
    }
    const snapshot = await query.get();
    const docs = snapshot.docs.slice(0, pageSize);
    const items = docs.map((doc) => {
        const data = doc.data();
        if (data['memberUid'] !== memberUid || typeof data['message'] !== 'string'
            || !status(data['status']) || !(data['createdAt'] instanceof firestore_1.Timestamp)) {
            throw new https_1.HttpsError('failed-precondition', 'Support history requires attention.');
        }
        return {
            requestId: doc.id,
            message: data['message'],
            status: data['status'],
            createdAt: data['createdAt'].toDate().toISOString(),
            statusUpdatedAt: timestampString(data['statusUpdatedAt'] ?? data['createdAt']),
        };
    });
    return {
        items,
        nextCursor: snapshot.size > pageSize ? docs[docs.length - 1]?.id ?? null : null,
    };
}
async function listStaffCases(request, db) {
    const actorUid = await supportCaller(request, db);
    const input = inputObject(request.data, ['cursor', 'status']);
    const { cursor, status: filterStatus } = input;
    if ((cursor !== null && (typeof cursor !== 'string' || !idPattern.test(cursor)))
        || (filterStatus !== undefined && !status(filterStatus))) {
        throw new https_1.HttpsError('invalid-argument', 'The support case filters are invalid.');
    }
    return db.runTransaction(async (transaction) => {
        await requireSupportPermission(transaction, db, actorUid, 'support.case.read');
        let query = db.collection('memberSupportRequests')
            .orderBy('updatedAt', 'desc')
            .orderBy(firestore_1.FieldPath.documentId(), 'desc')
            .limit(pageSize + 1);
        if (typeof filterStatus === 'string') {
            query = query.where('status', '==', filterStatus);
        }
        if (typeof cursor === 'string') {
            const cursorSnapshot = await transaction.get(supportCaseRef(db, cursor));
            const cursorData = cursorSnapshot.data();
            if (!cursorData || hasSupportConflict(actorUid, cursorData)
                || !(cursorData['updatedAt'] instanceof firestore_1.Timestamp)) {
                throw new https_1.HttpsError('invalid-argument', 'The support case cursor is invalid.');
            }
            query = query.startAfter(cursorSnapshot);
        }
        const visible = [];
        while (visible.length <= pageSize) {
            const snapshot = await transaction.get(query);
            visible.push(...snapshot.docs.filter((doc) => !hasSupportConflict(actorUid, doc.data())));
            if (snapshot.size <= pageSize || visible.length > pageSize)
                break;
            query = query.startAfter(snapshot.docs[snapshot.docs.length - 1]);
        }
        const docs = visible.slice(0, pageSize);
        const items = docs.map((doc) => staffCaseSummary(doc.id, doc.data()));
        const nextCursor = visible.length > pageSize ? docs[docs.length - 1]?.id ?? null : null;
        const now = firestore_1.Timestamp.now();
        supportAudit(transaction, db, actorUid, 'support_cases_listed', now, {
            statusFilter: typeof filterStatus === 'string' ? filterStatus : null,
            resultCount: items.length,
            outcome: 'success',
        });
        return { items, nextCursor };
    });
}
async function getStaffCase(request, db) {
    const actorUid = await supportCaller(request, db);
    const input = inputObject(request.data, ['caseId']);
    const caseId = input['caseId'];
    if (typeof caseId !== 'string' || !idPattern.test(caseId)) {
        throw new https_1.HttpsError('invalid-argument', 'The support case ID is invalid.');
    }
    return runSupportTransaction(db, async (transaction) => {
        const caseRef = supportCaseRef(db, caseId);
        const [caseSnapshot] = await Promise.all([
            transaction.get(caseRef),
            requireSupportPermission(transaction, db, actorUid, 'support.case.read'),
        ]);
        const data = caseSnapshot.data();
        if (!data)
            throw new https_1.HttpsError('not-found', 'This support case could not be found.');
        if (hasSupportConflict(actorUid, data)) {
            return denySupportConflict(transaction, db, actorUid, 'support_case_view_denied');
        }
        if (typeof data['message'] !== 'string'
            || (data['status'] === 'closed'
                && (!(data['closedAt'] instanceof firestore_1.Timestamp)
                    || !(data['retentionAt'] instanceof firestore_1.Timestamp)
                    || data['retentionAt'].toMillis()
                        !== data['closedAt'].toMillis() + supportRetentionMs))) {
            throw new https_1.HttpsError('failed-precondition', 'This support case requires attention.');
        }
        const noteSnapshot = await transaction.get(caseRef.collection('notes')
            .orderBy('createdAt', 'desc')
            .orderBy(firestore_1.FieldPath.documentId(), 'desc')
            .limit(pageSize + 1));
        const notes = supportNotePage(noteSnapshot, pageSize);
        const now = firestore_1.Timestamp.now();
        supportAudit(transaction, db, actorUid, 'support_case_viewed', now, {
            supportCaseId: caseId,
            outcome: 'success',
        });
        return {
            ...staffCaseSummary(caseId, data),
            message: data['message'],
            statusUpdatedAt: timestampString(data['statusUpdatedAt'] ?? data['createdAt']),
            closedAt: timestampString(data['closedAt']),
            notes: notes.items,
            nextNotesCursor: notes.nextCursor,
        };
    });
}
async function listStaffCaseNotes(request, db) {
    const actorUid = await supportCaller(request, db);
    const input = inputObject(request.data, ['caseId', 'cursor']);
    const { caseId, cursor } = input;
    if (typeof caseId !== 'string' || !idPattern.test(caseId)
        || (cursor !== null && (typeof cursor !== 'string' || !noteCursorPattern.test(cursor)))) {
        throw new https_1.HttpsError('invalid-argument', 'The support case note cursor is invalid.');
    }
    return runSupportTransaction(db, async (transaction) => {
        const caseRef = supportCaseRef(db, caseId);
        const caseSnapshot = await transaction.get(caseRef);
        await requireSupportPermission(transaction, db, actorUid, 'support.case.read');
        const data = caseSnapshot.data();
        if (!data)
            throw new https_1.HttpsError('not-found', 'This support case could not be found.');
        if (hasSupportConflict(actorUid, data)) {
            return denySupportConflict(transaction, db, actorUid, 'support_case_notes_view_denied');
        }
        let query = caseRef.collection('notes')
            .orderBy('createdAt', 'desc')
            .orderBy(firestore_1.FieldPath.documentId(), 'desc')
            .limit(pageSize + 1);
        if (typeof cursor === 'string') {
            const cursorSnapshot = await transaction.get(caseRef.collection('notes').doc(cursor));
            if (!cursorSnapshot.exists || !(cursorSnapshot.data()?.['createdAt'] instanceof firestore_1.Timestamp)) {
                throw new https_1.HttpsError('invalid-argument', 'The support case note cursor is invalid.');
            }
            query = query.startAfter(cursorSnapshot);
        }
        const snapshot = await transaction.get(query);
        const page = supportNotePage(snapshot, pageSize);
        const now = firestore_1.Timestamp.now();
        supportAudit(transaction, db, actorUid, 'support_case_notes_viewed', now, {
            supportCaseId: caseId,
            resultCount: page.items.length,
            outcome: 'success',
        });
        return page;
    });
}
async function setCaseAssignment(request, db) {
    const actorUid = await supportCaller(request, db);
    const input = inputObject(request.data, ['caseId', 'assigneeUid', 'reason']);
    const { caseId, assigneeUid, reason } = input;
    if (typeof caseId !== 'string' || !idPattern.test(caseId)
        || (assigneeUid !== null && (typeof assigneeUid !== 'string'
            || !/^[^/]{1,128}$/.test(assigneeUid)))
        || !requiredText(reason, 500)) {
        throw new https_1.HttpsError('invalid-argument', 'The support assignment is invalid.');
    }
    return runSupportTransaction(db, async (transaction) => {
        const caseRef = supportCaseRef(db, caseId);
        const caseSnapshot = await transaction.get(caseRef);
        await requireSupportPermission(transaction, db, actorUid, 'support.case.assign');
        const data = caseSnapshot.data();
        if (!data)
            throw new https_1.HttpsError('not-found', 'This support case could not be found.');
        if (hasSupportConflict(actorUid, data)
            || (typeof assigneeUid === 'string' && hasSupportConflict(assigneeUid, data))) {
            return denySupportConflict(transaction, db, actorUid, 'support_case_assignment_denied');
        }
        staffCaseSummary(caseId, data);
        if (data['status'] === 'closed') {
            throw new https_1.HttpsError('failed-precondition', 'A closed support case cannot be reassigned.');
        }
        if (typeof assigneeUid === 'string') {
            await requireSupportPermission(transaction, db, assigneeUid, 'support.case.read');
        }
        const previousAssignee = typeof data['assignedTo'] === 'string' ? data['assignedTo'] : null;
        if (previousAssignee === assigneeUid) {
            return { caseId, assignedTo: previousAssignee, changed: false };
        }
        const now = firestore_1.Timestamp.now();
        transaction.update(caseRef, {
            assignedTo: assigneeUid,
            assignedAt: assigneeUid === null ? null : now,
            updatedAt: now,
        });
        supportAudit(transaction, db, actorUid, 'support_case_assignment_changed', now, {
            supportCaseId: caseId,
            previousAssignee,
            assignedTo: assigneeUid,
            reason: reason.trim(),
            outcome: 'success',
        });
        return { caseId, assignedTo: assigneeUid, changed: true };
    });
}
async function transitionCaseStatus(request, db) {
    const actorUid = await supportCaller(request, db);
    const input = inputObject(request.data, ['caseId', 'expectedStatus', 'status', 'reason']);
    const { caseId, expectedStatus, status: nextStatus, reason } = input;
    if (typeof caseId !== 'string' || !idPattern.test(caseId)
        || !status(expectedStatus) || !status(nextStatus)
        || !requiredText(reason, 500)) {
        throw new https_1.HttpsError('invalid-argument', 'The support status update is invalid.');
    }
    if (nextStatus === 'waiting_for_member') {
        throw new https_1.HttpsError('failed-precondition', 'Waiting for a member is unavailable until replies are supported.');
    }
    const transitions = {
        submitted: ['in_progress'],
        in_progress: ['resolved'],
        resolved: ['closed'],
    };
    if (!transitions[expectedStatus]?.includes(nextStatus)) {
        throw new https_1.HttpsError('failed-precondition', 'This support status transition is not permitted.');
    }
    return runSupportTransaction(db, async (transaction) => {
        const caseRef = supportCaseRef(db, caseId);
        const [caseSnapshot] = await Promise.all([
            transaction.get(caseRef),
            requireSupportPermission(transaction, db, actorUid, 'support.case.status'),
        ]);
        const data = caseSnapshot.data();
        if (!data)
            throw new https_1.HttpsError('not-found', 'This support case could not be found.');
        if (hasSupportConflict(actorUid, data)) {
            return denySupportConflict(transaction, db, actorUid, 'support_case_status_denied');
        }
        staffCaseSummary(caseId, data);
        if (data['status'] !== expectedStatus) {
            throw new https_1.HttpsError('failed-precondition', 'The support case changed; refresh and try again.');
        }
        if (data['assignedTo'] !== actorUid) {
            throw new https_1.HttpsError('permission-denied', 'Assign this case to yourself before changing its status.');
        }
        const now = firestore_1.Timestamp.now();
        transaction.update(caseRef, {
            status: nextStatus,
            statusUpdatedAt: now,
            updatedAt: now,
            ...(nextStatus === 'closed' ? {
                closedAt: now,
                retentionAt: firestore_1.Timestamp.fromMillis(now.toMillis() + supportRetentionMs),
            } : {}),
        });
        supportAudit(transaction, db, actorUid, 'support_case_status_changed', now, {
            supportCaseId: caseId,
            previousStatus: expectedStatus,
            status: nextStatus,
            reason: reason.trim(),
            outcome: 'success',
        });
        return { caseId, status: nextStatus };
    });
}
async function addStaffCaseNote(request, db) {
    const actorUid = await supportCaller(request, db);
    const input = inputObject(request.data, ['caseId', 'note', 'idempotencyKey']);
    const { caseId, note: rawNote, idempotencyKey } = input;
    if (typeof caseId !== 'string' || !idPattern.test(caseId)) {
        throw new https_1.HttpsError('invalid-argument', 'The support case ID is invalid.');
    }
    if (typeof idempotencyKey !== 'string' || !idempotencyPattern.test(idempotencyKey)) {
        throw new https_1.HttpsError('invalid-argument', 'The support note request is invalid.');
    }
    const note = normalizeSupportMessage(rawNote);
    const noteId = digest(`support-case-note\0${actorUid}\0${caseId}\0${idempotencyKey}`);
    return runSupportTransaction(db, async (transaction) => {
        const caseRef = supportCaseRef(db, caseId);
        const noteRef = caseRef.collection('notes').doc(noteId);
        const [caseSnapshot, existingNote] = await Promise.all([
            transaction.get(caseRef),
            transaction.get(noteRef),
            requireSupportPermission(transaction, db, actorUid, 'support.case.note'),
        ]);
        const data = caseSnapshot.data();
        if (!data)
            throw new https_1.HttpsError('not-found', 'This support case could not be found.');
        if (hasSupportConflict(actorUid, data)) {
            return denySupportConflict(transaction, db, actorUid, 'support_case_note_denied');
        }
        staffCaseSummary(caseId, data);
        if (existingNote.exists) {
            const saved = existingNote.data();
            if (saved?.['actorUid'] !== actorUid || saved['note'] !== note) {
                throw new https_1.HttpsError('already-exists', 'This key was used for a different support note.');
            }
            return { caseId, noteId };
        }
        if (data['status'] === 'closed') {
            throw new https_1.HttpsError('failed-precondition', 'A closed support case cannot receive a note.');
        }
        if (data['assignedTo'] !== actorUid) {
            throw new https_1.HttpsError('permission-denied', 'Assign this case to yourself before adding a note.');
        }
        const now = firestore_1.Timestamp.now();
        transaction.create(noteRef, {
            actorUid,
            note,
            createdAt: now,
        });
        transaction.update(caseRef, { updatedAt: now });
        supportAudit(transaction, db, actorUid, 'support_case_note_added', now, {
            supportCaseId: caseId,
            outcome: 'success',
        });
        return { caseId, noteId };
    });
}
async function countSupportCases(transaction, db, filter) {
    const snapshot = await transaction.get(filter(db.collection('memberSupportRequests')).count());
    return snapshot.data().count;
}
async function readSupportCaseMetrics(request, db) {
    const actorUid = await supportCaller(request, db);
    inputObject(request.data, []);
    return db.runTransaction(async (transaction) => {
        await requireSupportPermission(transaction, db, actorUid, 'support.case.metrics');
        const [waitCount, ...counts] = await Promise.all([
            countSupportCases(transaction, db, (query) => query.where('status', '==', 'waiting_for_member')),
            ...aggregateStatuses.map((caseStatus) => countSupportCases(transaction, db, (query) => query.where('status', '==', caseStatus))),
        ]);
        const statusCounts = Object.fromEntries(aggregateStatuses.map((caseStatus, index) => [caseStatus, counts[index]]));
        const assignedCounts = await Promise.all(openStatuses.map((caseStatus) => countSupportCases(transaction, db, (query) => query
            .where('status', '==', caseStatus)
            .where('assignedTo', '>', ''))));
        const ownCases = await transaction.get(db.collection('memberSupportRequests')
            .where('memberUid', '==', actorUid));
        let ownWaitCount = 0;
        let ownAssigned = 0;
        for (const doc of ownCases.docs) {
            const data = doc.data();
            if (!hasSupportConflict(actorUid, data))
                continue;
            const caseStatus = data['status'];
            if (caseStatus === 'waiting_for_member')
                ownWaitCount++;
            const aggregateStatus = aggregateStatuses.find((item) => item === caseStatus);
            if (aggregateStatus)
                statusCounts[aggregateStatus]--;
            if (openStatuses.some((item) => item === caseStatus)
                && typeof data['assignedTo'] === 'string' && data['assignedTo'] > '')
                ownAssigned++;
        }
        const assigned = assignedCounts.reduce((total, count) => total + count, 0) - ownAssigned;
        const openCases = openStatuses.reduce((total, caseStatus) => total + statusCounts[caseStatus], 0);
        const unassigned = openCases - assigned;
        const available = waitCount - ownWaitCount === 0
            && Object.values(statusCounts).every((count) => count >= aggregateMinimum)
            && assigned >= aggregateMinimum
            && unassigned >= aggregateMinimum;
        supportAudit(transaction, db, actorUid, 'support_case_metrics_viewed', firestore_1.Timestamp.now(), {
            outcome: available ? 'success' : 'suppressed',
        });
        if (!available)
            return { available: false };
        return {
            available: true,
            openCases,
            statusDistribution: statusCounts,
            workload: { assigned, unassigned },
        };
    });
}
