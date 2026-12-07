"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.revokeModerationRestriction = exports.applyModerationRestriction = exports.listStaffRoles = exports.setStaffRole = exports.SUPER_ADMIN_GLOBAL_PERMISSIONS = exports.SUPER_ADMIN_BINDING_PATH = exports.SUPER_ADMIN_EMAIL = exports.TRUST_SAFETY_POLICY = exports.RESTRICTION_SCOPES = exports.STAFF_ROLES = void 0;
exports.isSuperAdminUidBound = isSuperAdminUidBound;
exports.isActiveSuperAdminBinding = isActiveSuperAdminBinding;
exports.provisionSuperAdmin = provisionSuperAdmin;
exports.restrictionRef = restrictionRef;
exports.hasActiveRestriction = hasActiveRestriction;
exports.summaryHasActiveRestriction = summaryHasActiveRestriction;
exports.summaryHasAnyActiveRestriction = summaryHasAnyActiveRestriction;
exports.assertEligible = assertEligible;
exports.assertEligibleOutsideTransaction = assertEligibleOutsideTransaction;
exports.assertStaffPermission = assertStaffPermission;
exports.changeStaffRole = changeStaffRole;
exports.readStaffRoles = readStaffRoles;
exports.applyRestriction = applyRestriction;
exports.revokeRestriction = revokeRestriction;
exports.isStaffRole = isStaffRole;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const app_check_js_1 = require("../app-check.js");
const firestore_db_js_1 = require("../firestore-db.js");
exports.STAFF_ROLES = [
    'SUPER_ADMIN',
    'MODERATOR',
    'SUPPORT',
    'APPEALS_REVIEWER',
];
exports.RESTRICTION_SCOPES = [
    'HOSTING',
    'MESSAGING',
    'DISCOVERY',
    'FULL_ACCOUNT',
];
exports.TRUST_SAFETY_POLICY = Object.freeze({
    restrictionDays: Object.freeze({ 2: 7, 3: 30, 4: 90 }),
    reportRetentionDays: Object.freeze({ unsubstantiated: 365, confirmed: 730 }),
    decisionRetentionDaysAfterRestrictionEnds: 730,
    appealRetentionDaysAfterDecision: 730,
    securityAuditRetentionDays: 365,
    maxCasePageSize: 50,
});
const staffOptions = {
    region: 'us-central1',
    enforceAppCheck: app_check_js_1.enforceAppCheck,
};
const uidPattern = /^[^/]{1,128}$/;
const caseIdPattern = /^[a-f0-9]{64}$/;
const idempotencyPattern = /^[A-Za-z0-9_-]{16,128}$/;
const reasonMaxLength = 2000;
exports.SUPER_ADMIN_EMAIL = 'sairampasupuleti.42@gmail.com';
exports.SUPER_ADMIN_BINDING_PATH = 'platformGovernance/superAdmin';
exports.SUPER_ADMIN_GLOBAL_PERMISSIONS = [
    'staff.manage',
    'moderation.case.read',
    'moderation.case',
    'moderation.restrict',
    'moderation.legalHold',
    'appeals.review',
    'member.manage',
    'hosting.manage',
    'listings.manage',
    'requests.manage',
    'bookings.manage',
    'messaging.manage',
    'community.manage',
    'trustSafety.manage',
    'moderation.manage',
    'appeals.manage',
    'platform.manage',
];
exports.setStaffRole = (0, https_1.onCall)(staffOptions, (request) => changeStaffRole(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.listStaffRoles = (0, https_1.onCall)(staffOptions, (request) => readStaffRoles(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.applyModerationRestriction = (0, https_1.onCall)(staffOptions, (request) => applyRestriction(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.revokeModerationRestriction = (0, https_1.onCall)(staffOptions, (request) => revokeRestriction(request, (0, firestore_db_js_1.getTargetFirestore)()));
function isSuperAdminUidBound(binding, uid) {
    return binding?.['uid'] === uid;
}
function isActiveSuperAdminBinding(binding, uid) {
    return isSuperAdminUidBound(binding, uid)
        && binding?.['email'] === exports.SUPER_ADMIN_EMAIL
        && binding?.['status'] === 'active'
        && binding?.['bindingVersion'] === 1;
}
async function provisionSuperAdmin(db, identity, approval) {
    if (!identity || typeof identity.uid !== 'string' || !uidPattern.test(identity.uid)
        || identity.email !== exports.SUPER_ADMIN_EMAIL || identity.emailVerified !== true
        || identity.disabled !== false) {
        throw new https_1.HttpsError('failed-precondition', 'The designated Firebase Auth identity could not be verified.');
    }
    if (!approval || !requiredText(approval.operatorPrincipal, 256)
        || !requiredText(approval.approverPrincipal, 256)
        || approval.operatorPrincipal.trim() === approval.approverPrincipal.trim()
        || !requiredText(approval.changeId, 128)
        || !requiredText(approval.approvalReference, 256)
        || !requiredText(approval.reason, 1000)) {
        throw new https_1.HttpsError('invalid-argument', 'The approved bootstrap record is incomplete.');
    }
    const bindingRef = db.doc(exports.SUPER_ADMIN_BINDING_PATH);
    const userRef = db.doc(`users/${identity.uid}`);
    const roleRef = db.doc(`staffRoles/${identity.uid}`);
    const restrictionRefForUser = db.doc(`userRestrictions/${identity.uid}`);
    const operationRef = db.doc(`superAdminProvisioningOperations/${identity.uid}`);
    const auditRef = db.doc(`auditLogs/super-admin-bootstrap-${identity.uid}`);
    return db.runTransaction(async (transaction) => {
        const [binding, user, role, restrictions, operation, audit, activeAdmins] = await Promise.all([
            transaction.get(bindingRef),
            transaction.get(userRef),
            transaction.get(roleRef),
            transaction.get(restrictionRefForUser),
            transaction.get(operationRef),
            transaction.get(auditRef),
            transaction.get(db.collection('staffRoles')
                .where('status', '==', 'active')
                .where('role', '==', 'SUPER_ADMIN')
                .limit(2)),
        ]);
        if (binding.exists) {
            if (!isActiveSuperAdminBinding(binding.data(), identity.uid)
                || role.data()?.['role'] !== 'SUPER_ADMIN'
                || role.data()?.['status'] !== 'active'
                || !operation.exists || !audit.exists) {
                throw new https_1.HttpsError('failed-precondition', 'Existing Super Admin state requires operator review.');
            }
            return { uid: identity.uid, created: false };
        }
        if (!user.exists || user.data()?.['uid'] !== identity.uid
            || user.data()?.['accountStatus'] !== 'active'
            || summaryHasAnyActiveRestriction(restrictions.data(), identity.uid)
            || role.exists || operation.exists || audit.exists || activeAdmins.size > 0) {
            throw new https_1.HttpsError('failed-precondition', 'Super Admin bootstrap state requires operator review.');
        }
        const now = firestore_1.Timestamp.now();
        const retentionAt = firestore_1.Timestamp.fromMillis(now.toMillis() + exports.TRUST_SAFETY_POLICY.securityAuditRetentionDays * 86_400_000);
        transaction.create(bindingRef, {
            uid: identity.uid,
            email: exports.SUPER_ADMIN_EMAIL,
            status: 'active',
            bindingVersion: 1,
            provisionedAt: now,
            operatorPrincipal: approval.operatorPrincipal.trim(),
            approverPrincipal: approval.approverPrincipal.trim(),
            changeId: approval.changeId.trim(),
        });
        transaction.create(roleRef, {
            uid: identity.uid,
            role: 'SUPER_ADMIN',
            status: 'active',
            assignedBy: 'trusted-bootstrap',
            assignedAt: now,
            updatedAt: now,
        });
        transaction.create(operationRef, {
            action: 'super_admin_provisioned',
            targetUid: identity.uid,
            changeId: approval.changeId.trim(),
            approverPrincipal: approval.approverPrincipal.trim(),
            approvalReference: approval.approvalReference.trim(),
            reason: approval.reason.trim(),
            createdAt: now,
        });
        transaction.create(auditRef, {
            auditId: auditRef.id,
            operatorPrincipal: approval.operatorPrincipal.trim(),
            approverPrincipal: approval.approverPrincipal.trim(),
            targetUid: identity.uid,
            action: 'super_admin_provisioned',
            changeId: approval.changeId.trim(),
            approvalReference: approval.approvalReference.trim(),
            reason: approval.reason.trim(),
            outcome: 'success',
            createdAt: now,
            retentionAt,
        });
        return { uid: identity.uid, created: true };
    });
}
function restrictionRef(db, uid, restrictionId) {
    return db.doc(`userRestrictions/${uid}/items/${restrictionId}`);
}
function hasActiveRestriction(data, uid, scope, now = firestore_1.Timestamp.now()) {
    if (!data || data['uid'] !== uid || data['scope'] !== scope || data['status'] !== 'active') {
        return false;
    }
    const expiresAt = data['expiresAt'];
    return expiresAt === null
        || !(expiresAt instanceof firestore_1.Timestamp)
        || expiresAt.toMillis() > now.toMillis();
}
function summaryHasActiveRestriction(summary, uid, scope, now = firestore_1.Timestamp.now()) {
    if (!summary)
        return false;
    const activeScopes = summary['activeScopes'];
    if (summary['uid'] !== uid || !activeScopes
        || typeof activeScopes !== 'object' || Array.isArray(activeScopes)) {
        return true;
    }
    if (!(scope in activeScopes))
        return false;
    const value = activeScopes[scope];
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return true;
    const expiresAt = value['expiresAt'];
    return expiresAt === null
        || !(expiresAt instanceof firestore_1.Timestamp)
        || expiresAt.toMillis() > now.toMillis();
}
function summaryHasAnyActiveRestriction(summary, uid) {
    const scopes = summary?.['activeScopes'];
    if (summary && scopes && typeof scopes === 'object' && !Array.isArray(scopes)
        && Object.keys(scopes).some((scope) => !exports.RESTRICTION_SCOPES.some((known) => known === scope))) {
        return true;
    }
    return exports.RESTRICTION_SCOPES.some((scope) => summaryHasActiveRestriction(summary, uid, scope));
}
async function assertEligible(transaction, db, uid, scope) {
    const [user, restrictionSummary] = await Promise.all([
        transaction.get(db.doc(`users/${uid}`)),
        transaction.get(db.doc(`userRestrictions/${uid}`)),
    ]);
    if (user.data()?.['accountStatus'] !== 'active') {
        throw new https_1.HttpsError('failed-precondition', 'This account cannot perform this action.', {
            reason: 'account-not-active',
        });
    }
    if (summaryHasActiveRestriction(restrictionSummary.data(), uid, 'FULL_ACCOUNT')) {
        throw new https_1.HttpsError('failed-precondition', 'This account is currently restricted.', {
            reason: 'full-account-restriction',
        });
    }
    if (scope !== 'FULL_ACCOUNT'
        && summaryHasActiveRestriction(restrictionSummary.data(), uid, scope)) {
        throw new https_1.HttpsError('failed-precondition', 'This action is currently restricted.', {
            reason: `restriction-${scope.toLowerCase()}`,
        });
    }
}
async function assertEligibleOutsideTransaction(db, uid, scope) {
    const [user, restrictionSummary] = await Promise.all([
        db.doc(`users/${uid}`).get(),
        db.doc(`userRestrictions/${uid}`).get(),
    ]);
    if (user.data()?.['accountStatus'] !== 'active'
        || summaryHasActiveRestriction(restrictionSummary.data(), uid, 'FULL_ACCOUNT')
        || (scope !== 'FULL_ACCOUNT'
            && summaryHasActiveRestriction(restrictionSummary.data(), uid, scope))) {
        throw new https_1.HttpsError('failed-precondition', 'This account cannot perform this action.', {
            reason: 'account-or-restriction-ineligible',
        });
    }
}
async function assertStaffPermission(transaction, db, uid, permission) {
    await assertEligible(transaction, db, uid, 'FULL_ACCOUNT');
    const [restrictions, binding, snapshot] = await Promise.all([
        transaction.get(db.doc(`userRestrictions/${uid}`)),
        transaction.get(db.doc(exports.SUPER_ADMIN_BINDING_PATH)),
        transaction.get(db.doc(`staffRoles/${uid}`)),
    ]);
    if (summaryHasAnyActiveRestriction(restrictions.data(), uid)) {
        throw new https_1.HttpsError('failed-precondition', 'Restricted accounts cannot use staff privileges.');
    }
    const role = snapshot.data()?.['role'];
    if (!snapshot.exists || snapshot.data()?.['status'] !== 'active'
        || !isStaffRole(role)) {
        throw new https_1.HttpsError('permission-denied', 'You are not authorized to perform this operation.');
    }
    const designated = isActiveSuperAdminBinding(binding.data(), uid);
    if (role === 'SUPER_ADMIN' && !designated) {
        throw new https_1.HttpsError('permission-denied', 'You are not authorized to perform this operation.');
    }
    if (designated && role !== 'SUPER_ADMIN') {
        throw new https_1.HttpsError('failed-precondition', 'The designated Super Admin role requires operator review.');
    }
    const staffRole = role;
    const rolePermissions = {
        SUPER_ADMIN: exports.SUPER_ADMIN_GLOBAL_PERMISSIONS,
        MODERATOR: ['moderation.case.read', 'moderation.case', 'moderation.restrict'],
        SUPPORT: [
            'moderation.case.read',
            'support.case.read',
            'support.case.assign',
            'support.case.status',
            'support.case.note',
            'support.case.metrics',
        ],
        APPEALS_REVIEWER: ['appeals.review'],
    };
    if (!rolePermissions[staffRole].includes(permission)) {
        throw new https_1.HttpsError('permission-denied', 'Your staff role does not allow this operation.');
    }
    return staffRole;
}
function requireCaller(request) {
    const uid = request.auth?.uid;
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to continue.');
    if (request.auth?.token.email_verified !== true) {
        throw new https_1.HttpsError('failed-precondition', 'Verify your email before continuing.');
    }
    return uid;
}
function parseObject(data, fields) {
    if (!isRecord(data)
        || Object.keys(data).some((key) => !fields.includes(key))) {
        throw new https_1.HttpsError('invalid-argument', 'The moderation request is invalid.');
    }
    return data;
}
function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function requiredText(value, maxLength) {
    return typeof value === 'string'
        && value.trim().length > 0
        && value.length <= maxLength;
}
function selectedScope(value) {
    return typeof value === 'string' && exports.RESTRICTION_SCOPES.includes(value);
}
function selectedRole(value) {
    return value === null || (typeof value === 'string' && exports.STAFF_ROLES.includes(value));
}
function digest(value) {
    return (0, node_crypto_1.createHash)('sha256').update(value).digest('hex');
}
function caseReporters(data) {
    const reporters = data['reporterUids'];
    return Array.isArray(reporters) && reporters.every((uid) => typeof uid === 'string')
        ? reporters
        : typeof data['reporterUid'] === 'string'
            ? [data['reporterUid']]
            : [];
}
function caseConflictsActor(data, uid) {
    const conflicts = data['conflictUids'];
    const reporters = data['reporterUids'];
    return data['targetUid'] === uid
        || caseReporters(data).includes(uid)
        || Array.isArray(conflicts) && conflicts.includes(uid)
        || conflicts !== undefined
            && (!Array.isArray(conflicts) || !conflicts.every((value) => typeof value === 'string'))
        || reporters !== undefined
            && (!Array.isArray(reporters) || !reporters.every((value) => typeof value === 'string'));
}
async function changeStaffRole(request, db) {
    const actorUid = requireCaller(request);
    const input = parseObject(request.data, ['targetUid', 'role', 'reason', 'idempotencyKey']);
    const { targetUid, role, reason, idempotencyKey } = input;
    if (typeof targetUid !== 'string' || !uidPattern.test(targetUid)
        || !selectedRole(role)
        || !requiredText(reason, 500)
        || typeof idempotencyKey !== 'string' || !idempotencyPattern.test(idempotencyKey)) {
        throw new https_1.HttpsError('invalid-argument', 'The staff role request is invalid.');
    }
    if (actorUid === targetUid) {
        throw new https_1.HttpsError('failed-precondition', 'You cannot change your own staff role.');
    }
    const operationId = digest(`staff-role\0${actorUid}\0${idempotencyKey}`);
    const operationRef = db.doc(`staffRoleOperations/${operationId}`);
    const roleRef = db.doc(`staffRoles/${targetUid}`);
    const targetRef = db.doc(`users/${targetUid}`);
    const targetRestrictionsRef = db.doc(`userRestrictions/${targetUid}`);
    const superAdminBindingRef = db.doc(exports.SUPER_ADMIN_BINDING_PATH);
    const auditRef = db.doc(`auditLogs/${(0, node_crypto_1.randomUUID)()}`);
    return db.runTransaction(async (transaction) => {
        const [existingOperation, target, existingRole, targetRestrictions, superAdminBinding] = await Promise.all([
            transaction.get(operationRef),
            transaction.get(targetRef),
            transaction.get(roleRef),
            transaction.get(targetRestrictionsRef),
            transaction.get(superAdminBindingRef),
        ]);
        await assertStaffPermission(transaction, db, actorUid, 'staff.manage');
        const binding = superAdminBinding.data();
        if (isSuperAdminUidBound(binding, targetUid)
            || existingRole.data()?.['role'] === 'SUPER_ADMIN'
            || role === 'SUPER_ADMIN') {
            throw new https_1.HttpsError('failed-precondition', 'The Super Admin designation can only be changed through the controlled bootstrap process.');
        }
        if (existingOperation.exists) {
            const saved = existingOperation.data();
            if (saved?.['targetUid'] !== targetUid
                || saved?.['role'] !== role
                || saved?.['reason'] !== reason.trim()) {
                throw new https_1.HttpsError('already-exists', 'This operation key was used for another role change.');
            }
            return { changed: true, role: saved['role'] };
        }
        if (role !== null && (!target.exists
            || target.data()?.['accountStatus'] !== 'active'
            || summaryHasAnyActiveRestriction(targetRestrictions.data(), targetUid))) {
            throw new https_1.HttpsError('failed-precondition', 'Only an active, unrestricted member can receive a staff role.');
        }
        if (role === null && !existingRole.exists)
            return { changed: false, role: null };
        const previousRole = existingRole.data()?.['status'] === 'active'
            ? existingRole.data()?.['role']
            : null;
        if (previousRole === role)
            return { changed: false, role };
        const now = firestore_1.Timestamp.now();
        const retentionAt = firestore_1.Timestamp.fromMillis(now.toMillis() + exports.TRUST_SAFETY_POLICY.securityAuditRetentionDays * 86_400_000);
        if (role === null) {
            if (existingRole.exists)
                transaction.delete(roleRef);
        }
        else {
            transaction.set(roleRef, {
                uid: targetUid,
                role,
                status: 'active',
                assignedBy: actorUid,
                assignedAt: now,
                updatedAt: now,
            });
        }
        transaction.create(operationRef, {
            operationId,
            actorUid,
            targetUid,
            role,
            reason: reason.trim(),
            createdAt: now,
            retentionAt,
        });
        transaction.create(auditRef, {
            auditId: auditRef.id,
            actorUid,
            targetUid,
            action: role === null ? 'staff_role_revoked' : 'staff_role_assigned',
            role,
            previousRole: previousRole ?? null,
            reason: reason.trim(),
            createdAt: now,
            retentionAt,
        });
        return { changed: true, role };
    });
}
async function readStaffRoles(request, db) {
    const uid = requireCaller(request);
    const input = parseObject(request.data, ['cursor']);
    const cursor = input['cursor'];
    if (cursor !== null && (typeof cursor !== 'string' || !uidPattern.test(cursor))) {
        throw new https_1.HttpsError('invalid-argument', 'The staff role cursor is invalid.');
    }
    await db.runTransaction(async (transaction) => assertStaffPermission(transaction, db, uid, 'staff.manage'));
    let query = db.collection('staffRoles')
        .where('status', '==', 'active')
        .orderBy(firestore_1.FieldPath.documentId())
        .limit(26);
    if (typeof cursor === 'string')
        query = query.startAfter(cursor);
    const snapshot = await query.get();
    const docs = snapshot.docs.slice(0, 25);
    const binding = (await db.doc(exports.SUPER_ADMIN_BINDING_PATH).get()).data();
    return {
        items: docs.filter((doc) => doc.data()['role'] !== 'SUPER_ADMIN'
            || isActiveSuperAdminBinding(binding, doc.id)).map((doc) => ({
            uid: doc.id,
            role: doc.data()['role'],
            assignedAt: doc.data()['assignedAt'] instanceof firestore_1.Timestamp
                ? doc.data()['assignedAt'].toDate().toISOString()
                : null,
        })),
        nextCursor: snapshot.size > 25 ? docs[docs.length - 1]?.id ?? null : null,
    };
}
async function applyRestriction(request, db) {
    const actorUid = requireCaller(request);
    const input = parseObject(request.data, [
        'targetUid', 'scope', 'level', 'reason', 'caseId', 'idempotencyKey', 'emergency',
    ]);
    const { targetUid, scope, level, reason, caseId, idempotencyKey, emergency } = input;
    if (typeof targetUid !== 'string' || !uidPattern.test(targetUid)
        || !selectedScope(scope)
        || ![1, 2, 3, 4, 5].includes(level)
        || !requiredText(reason, reasonMaxLength)
        || typeof caseId !== 'string' || !caseIdPattern.test(caseId)
        || typeof idempotencyKey !== 'string' || !idempotencyPattern.test(idempotencyKey)
        || (emergency !== undefined && typeof emergency !== 'boolean')) {
        throw new https_1.HttpsError('invalid-argument', 'The moderation decision is invalid.');
    }
    const decisionLevel = level;
    const operationId = digest(`restriction-apply\0${actorUid}\0${idempotencyKey}`);
    const operationRef = db.doc(`moderationOperations/${operationId}`);
    const caseRef = db.doc(`moderationCases/${caseId}`);
    const targetRef = db.doc(`users/${targetUid}`);
    const stateRef = decisionLevel === 1 ? null : restrictionRef(db, targetUid, operationId);
    const restrictionSummaryRef = db.doc(`userRestrictions/${targetUid}`);
    const auditRef = db.doc(`auditLogs/${(0, node_crypto_1.randomUUID)()}`);
    const actionRef = db.doc(`moderationActions/${operationId}`);
    return db.runTransaction(async (transaction) => {
        const [existing, moderationCase, target, state, restrictionSummary] = await Promise.all([
            transaction.get(operationRef),
            transaction.get(caseRef),
            transaction.get(targetRef),
            stateRef ? transaction.get(stateRef) : Promise.resolve(null),
            transaction.get(restrictionSummaryRef),
        ]);
        const actorRole = await assertStaffPermission(transaction, db, actorUid, 'moderation.restrict');
        if (existing.exists) {
            const saved = existing.data();
            if (saved?.['targetUid'] !== targetUid || saved?.['scope'] !== scope
                || saved?.['level'] !== decisionLevel || saved?.['caseId'] !== caseId
                || saved?.['reason'] !== reason.trim() || saved?.['emergency'] !== (emergency === true)) {
                throw new https_1.HttpsError('already-exists', 'This operation key was used for another decision.');
            }
            return { actionId: saved['actionId'], restrictionId: saved['restrictionId'] ?? null };
        }
        const caseData = moderationCase.data();
        if (!caseData || caseData['status'] === 'closed'
            || caseData['targetType'] === 'stayReview'
            || caseData['targetUid'] !== targetUid
            || caseConflictsActor(caseData, actorUid)
            || (caseData['assignedTo'] && caseData['assignedTo'] !== actorUid)) {
            throw new https_1.HttpsError('failed-precondition', 'This case cannot be used for this decision.');
        }
        if (!target.exists || target.data()?.['accountStatus'] === 'deleted') {
            throw new https_1.HttpsError('not-found', 'The member could not be found.');
        }
        if (decisionLevel === 5 && actorRole !== 'SUPER_ADMIN') {
            throw new https_1.HttpsError('permission-denied', 'Permanent restrictions require senior authorization.');
        }
        const actionId = operationId;
        const restrictionId = decisionLevel === 1 ? null : actionId;
        const expiresAt = decisionLevel === 2 || decisionLevel === 3 || decisionLevel === 4
            ? firestore_1.Timestamp.fromMillis(Date.now() + exports.TRUST_SAFETY_POLICY.restrictionDays[decisionLevel] * 86_400_000)
            : null;
        const now = firestore_1.Timestamp.now();
        const retentionAt = expiresAt
            ? firestore_1.Timestamp.fromMillis(expiresAt.toMillis()
                + exports.TRUST_SAFETY_POLICY.decisionRetentionDaysAfterRestrictionEnds * 86_400_000)
            : decisionLevel === 5
                ? null
                : firestore_1.Timestamp.fromMillis(now.toMillis()
                    + exports.TRUST_SAFETY_POLICY.decisionRetentionDaysAfterRestrictionEnds * 86_400_000);
        const auditRetentionAt = firestore_1.Timestamp.fromMillis(now.toMillis() + exports.TRUST_SAFETY_POLICY.securityAuditRetentionDays * 86_400_000);
        const linkedReports = await transaction.get(db.collection('reports')
            .where('caseId', '==', caseId).limit(51));
        if (linkedReports.size > 50) {
            throw new https_1.HttpsError('resource-exhausted', 'This case has too many linked reports to update safely.');
        }
        if (stateRef && restrictionId) {
            const activeScopes = currentActiveScopes(restrictionSummary.data(), targetUid, now);
            activeScopes[scope] = {
                expiresAt: latestExpiry(activeScopes[scope]?.expiresAt, expiresAt),
            };
            transaction.set(stateRef, {
                uid: targetUid,
                scope,
                restrictionId,
                level: decisionLevel,
                status: 'active',
                expiresAt,
                emergency: emergency === true,
                humanReviewRequired: emergency === true,
                caseId,
                issuedBy: actorUid,
                reason: reason.trim(),
                retentionAt,
                createdAt: now,
                updatedAt: now,
            });
            transaction.set(restrictionSummaryRef, {
                uid: targetUid,
                activeScopes,
                updatedAt: now,
            });
        }
        for (const report of linkedReports.docs) {
            transaction.update(report.ref, { status: 'resolved' });
            transaction.set(db.doc(`reportStatuses/${report.id}`), {
                reporterUid: report.data()['reporterUid'],
                status: 'resolved',
                createdAt: report.data()['createdAt'],
            });
        }
        transaction.create(actionRef, {
            actionId,
            caseId,
            actorUid,
            targetUid,
            action: decisionLevel === 1 ? 'warning_issued' : 'restriction_applied',
            scope,
            level: decisionLevel,
            restrictionId,
            reason: reason.trim(),
            emergency: emergency === true,
            createdAt: now,
            restrictionEndsAt: expiresAt,
            retentionAt,
        });
        transaction.create(auditRef, {
            auditId: auditRef.id,
            actorUid,
            targetUid,
            caseId,
            action: decisionLevel === 1 ? 'warning_issued' : 'restriction_applied',
            scope,
            level: decisionLevel,
            restrictionId,
            reason: reason.trim(),
            createdAt: now,
            retentionAt: auditRetentionAt,
        });
        transaction.create(operationRef, {
            operationId,
            actionId,
            restrictionId,
            actorUid,
            targetUid,
            caseId,
            scope,
            level: decisionLevel,
            reason: reason.trim(),
            emergency: emergency === true,
            createdAt: now,
            retentionAt,
        });
        transaction.update(caseRef, {
            status: 'resolved',
            decisionActionId: actionId,
            decisionActorUid: actorUid,
            resolution: 'substantiated',
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        return { actionId, restrictionId };
    });
}
async function revokeRestriction(request, db) {
    const actorUid = requireCaller(request);
    const input = parseObject(request.data, [
        'targetUid', 'scope', 'restrictionId', 'reason', 'caseId', 'idempotencyKey',
    ]);
    const { targetUid, scope, restrictionId, reason, caseId, idempotencyKey } = input;
    if (typeof targetUid !== 'string' || !uidPattern.test(targetUid)
        || !selectedScope(scope)
        || typeof restrictionId !== 'string' || !caseIdPattern.test(restrictionId)
        || !requiredText(reason, reasonMaxLength)
        || typeof caseId !== 'string' || !caseIdPattern.test(caseId)
        || typeof idempotencyKey !== 'string' || !idempotencyPattern.test(idempotencyKey)) {
        throw new https_1.HttpsError('invalid-argument', 'The restriction reversal is invalid.');
    }
    const operationId = digest(`restriction-revoke\0${actorUid}\0${idempotencyKey}`);
    const operationRef = db.doc(`moderationOperations/${operationId}`);
    const caseRef = db.doc(`moderationCases/${caseId}`);
    const stateRef = restrictionRef(db, targetUid, restrictionId);
    const restrictionSummaryRef = db.doc(`userRestrictions/${targetUid}`);
    const actionRef = db.doc(`moderationActions/${operationId}`);
    const originalActionRef = db.doc(`moderationActions/${restrictionId}`);
    const originalOperationRef = db.doc(`moderationOperations/${restrictionId}`);
    const auditRef = db.doc(`auditLogs/${(0, node_crypto_1.randomUUID)()}`);
    return db.runTransaction(async (transaction) => {
        const [existing, moderationCase, state, restrictionSummary, originalAction, originalOperation] = await Promise.all([
            transaction.get(operationRef),
            transaction.get(caseRef),
            transaction.get(stateRef),
            transaction.get(restrictionSummaryRef),
            transaction.get(originalActionRef),
            transaction.get(originalOperationRef),
        ]);
        await assertStaffPermission(transaction, db, actorUid, 'moderation.restrict');
        if (existing.exists) {
            const saved = existing.data();
            if (saved?.['targetUid'] !== targetUid
                || saved?.['scope'] !== scope
                || saved?.['restrictionId'] !== restrictionId
                || saved?.['caseId'] !== caseId
                || saved?.['reason'] !== reason.trim()) {
                throw new https_1.HttpsError('already-exists', 'This operation key was used for another reversal.');
            }
            return { revoked: true };
        }
        const caseData = moderationCase.data();
        if (!caseData || caseData['status'] === 'closed'
            || caseData['targetType'] === 'stayReview'
            || caseData['targetUid'] !== targetUid
            || caseConflictsActor(caseData, actorUid)
            || (caseData['assignedTo'] && caseData['assignedTo'] !== actorUid)) {
            throw new https_1.HttpsError('failed-precondition', 'This case cannot be used for this reversal.');
        }
        const current = state.data();
        if (!current || current['restrictionId'] !== restrictionId
            || current['scope'] !== scope
            || current['status'] !== 'active') {
            throw new https_1.HttpsError('failed-precondition', 'The restriction is no longer current.');
        }
        const now = firestore_1.Timestamp.now();
        const retentionAt = firestore_1.Timestamp.fromMillis(now.toMillis() + exports.TRUST_SAFETY_POLICY.decisionRetentionDaysAfterRestrictionEnds * 86_400_000);
        const auditRetentionAt = firestore_1.Timestamp.fromMillis(now.toMillis() + exports.TRUST_SAFETY_POLICY.securityAuditRetentionDays * 86_400_000);
        const activeScopes = currentActiveScopes(restrictionSummary.data(), targetUid, now);
        const restrictionItems = db.collection(`userRestrictions/${targetUid}/items`);
        const [permanentRestrictions, timedRestrictions] = await Promise.all([
            transaction.get(restrictionItems
                .where('scope', '==', scope)
                .where('status', '==', 'active')
                .where('expiresAt', '==', null)
                .limit(2)),
            transaction.get(restrictionItems
                .where('scope', '==', scope)
                .where('status', '==', 'active')
                .where('expiresAt', '>', now)
                .orderBy('expiresAt', 'desc')
                .limit(2)),
        ]);
        const hasOtherPermanent = permanentRestrictions.docs
            .some((restriction) => restriction.id !== restrictionId);
        const otherTimed = timedRestrictions.docs
            .find((restriction) => restriction.id !== restrictionId);
        if (hasOtherPermanent) {
            activeScopes[scope] = { expiresAt: null };
        }
        else if (otherTimed) {
            const nextExpiry = otherTimed.data()['expiresAt'];
            if (!(nextExpiry instanceof firestore_1.Timestamp)) {
                throw new https_1.HttpsError('failed-precondition', 'The restriction summary requires attention.');
            }
            activeScopes[scope] = { expiresAt: nextExpiry };
        }
        else {
            delete activeScopes[scope];
        }
        transaction.update(stateRef, {
            status: 'revoked',
            revokedBy: actorUid,
            revokedAt: now,
            updatedAt: now,
            reversalReason: reason.trim(),
            retentionAt,
        });
        transaction.set(restrictionSummaryRef, {
            uid: targetUid,
            activeScopes,
            updatedAt: now,
        });
        if (originalAction.exists) {
            transaction.update(originalActionRef, { retentionAt });
        }
        if (originalOperation.exists) {
            transaction.update(originalOperationRef, { retentionAt });
        }
        transaction.create(actionRef, {
            actionId: operationId,
            caseId,
            actorUid,
            targetUid,
            action: 'restriction_revoked',
            scope,
            restrictionId,
            reason: reason.trim(),
            createdAt: now,
            retentionAt,
        });
        transaction.create(auditRef, {
            auditId: auditRef.id,
            actorUid,
            targetUid,
            caseId,
            action: 'restriction_revoked',
            scope,
            restrictionId,
            reason: reason.trim(),
            createdAt: now,
            retentionAt: auditRetentionAt,
        });
        transaction.create(operationRef, {
            operationId,
            actorUid,
            targetUid,
            scope,
            restrictionId,
            caseId,
            reason: reason.trim(),
            createdAt: now,
            retentionAt,
        });
        return { revoked: true };
    });
}
function isStaffRole(value) {
    return typeof value === 'string' && exports.STAFF_ROLES.includes(value);
}
function currentActiveScopes(summary, uid, now) {
    if (!summary)
        return {};
    const activeScopes = summary['activeScopes'];
    if (summary['uid'] !== uid || !activeScopes
        || typeof activeScopes !== 'object' || Array.isArray(activeScopes)) {
        throw new https_1.HttpsError('failed-precondition', 'The restriction summary requires attention.');
    }
    const active = {};
    for (const [scope, value] of Object.entries(activeScopes)) {
        if (!selectedScope(scope) || !isRecord(value)
            || !(value['expiresAt'] === null || value['expiresAt'] instanceof firestore_1.Timestamp)) {
            throw new https_1.HttpsError('failed-precondition', 'The restriction summary requires attention.');
        }
        if (value['expiresAt'] === null || value['expiresAt'].toMillis() > now.toMillis()) {
            active[scope] = { expiresAt: value['expiresAt'] };
        }
    }
    return active;
}
function latestExpiry(current, added) {
    if (current === undefined)
        return added;
    if (current === null || added === null)
        return null;
    return added.toMillis() > current.toMillis() ? added : current;
}
