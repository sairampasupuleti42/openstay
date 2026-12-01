"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.syncMemberDiscoverySettings = exports.syncMemberDiscoveryRestrictions = exports.syncMemberDiscoveryProjection = exports.searchDiscoverableMembers = exports.getMemberDiscoveryConsent = exports.setMemberDiscoveryConsent = void 0;
exports.updateDiscoveryConsent = updateDiscoveryConsent;
exports.readDiscoveryConsent = readDiscoveryConsent;
exports.syncProjection = syncProjection;
exports.searchMembers = searchMembers;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const firestore_2 = require("firebase-functions/v2/firestore");
const https_1 = require("firebase-functions/v2/https");
const app_check_js_1 = require("../app-check.js");
const blocking_js_1 = require("../trust/blocking.js");
const public_listings_js_1 = require("../hosting/public-listings.js");
const policy_js_1 = require("./policy.js");
const callableOptions = {
    region: 'us-central1',
    enforceAppCheck: app_check_js_1.enforceAppCheck,
};
const pageSizeDefault = 12;
const pageSizeMax = 20;
const scanLimit = 100;
const idempotencyPattern = /^[A-Za-z0-9_-]{16,128}$/;
const roles = ['traveller', 'host'];
exports.setMemberDiscoveryConsent = (0, https_1.onCall)(callableOptions, (request) => updateDiscoveryConsent(request, (0, firestore_1.getFirestore)()));
exports.getMemberDiscoveryConsent = (0, https_1.onCall)(callableOptions, (request) => readDiscoveryConsent(request, (0, firestore_1.getFirestore)()));
exports.searchDiscoverableMembers = (0, https_1.onCall)(callableOptions, (request) => searchMembers(request, (0, firestore_1.getFirestore)()));
exports.syncMemberDiscoveryProjection = (0, firestore_2.onDocumentWritten)({ document: 'users/{uid}', region: 'us-central1' }, (event) => syncProjection((0, firestore_1.getFirestore)(), event.params['uid']));
exports.syncMemberDiscoveryRestrictions = (0, firestore_2.onDocumentWritten)({ document: 'userRestrictions/{uid}', region: 'us-central1' }, (event) => syncProjection((0, firestore_1.getFirestore)(), event.params['uid']));
exports.syncMemberDiscoverySettings = (0, firestore_2.onDocumentWritten)({ document: 'memberDiscoverySettings/{uid}', region: 'us-central1' }, (event) => syncProjection((0, firestore_1.getFirestore)(), event.params['uid']));
function caller(request) {
    const uid = request.auth?.uid;
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to discover members.');
    if (request.auth?.token.email_verified !== true) {
        throw new https_1.HttpsError('failed-precondition', 'Verify your email before discovering members.');
    }
    return uid;
}
function inputObject(data, fields) {
    if (!data || typeof data !== 'object' || Array.isArray(data)
        || Object.keys(data).some((key) => !fields.includes(key))) {
        throw new https_1.HttpsError('invalid-argument', 'The discovery request is invalid.');
    }
    return data;
}
function digest(value) {
    return (0, node_crypto_1.createHash)('sha256').update(value).digest('hex');
}
async function updateDiscoveryConsent(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['enabled', 'idempotencyKey']);
    const { enabled, idempotencyKey } = input;
    if (typeof enabled !== 'boolean'
        || typeof idempotencyKey !== 'string'
        || !idempotencyPattern.test(idempotencyKey)) {
        throw new https_1.HttpsError('invalid-argument', 'The discovery consent request is invalid.');
    }
    const userRef = db.doc(`users/${uid}`);
    const settingsRef = db.doc(`memberDiscoverySettings/${uid}`);
    const operationId = digest(`discovery-consent\0${uid}\0${idempotencyKey}`);
    const operationRef = db.doc(`discoveryConsentOperations/${operationId}`);
    const eventRef = settingsRef.collection('events').doc(operationId);
    const projectionRef = db.doc(`publicMemberDiscovery/${uid}`);
    return db.runTransaction(async (transaction) => {
        const [user, settings, operation] = await Promise.all([
            transaction.get(userRef),
            transaction.get(settingsRef),
            transaction.get(operationRef),
        ]);
        if (operation.exists) {
            if (operation.data()?.['enabled'] !== enabled) {
                throw new https_1.HttpsError('already-exists', 'This consent key was used for a different action.');
            }
            return { enabled };
        }
        if (!user.exists || user.data()?.['accountStatus'] === 'deleted') {
            throw new https_1.HttpsError('failed-precondition', 'This account cannot manage discovery consent.');
        }
        if (enabled)
            await (0, policy_js_1.assertEligible)(transaction, db, uid, 'DISCOVERY');
        const now = firestore_1.Timestamp.now();
        const profile = user.data() ?? {};
        if (enabled) {
            const projection = createPublicProjection(uid, profile, now);
            if (!projection) {
                throw new https_1.HttpsError('failed-precondition', 'Update your public profile before opting in.');
            }
            transaction.set(projectionRef, projection);
        }
        else {
            transaction.delete(projectionRef);
        }
        transaction.set(settingsRef, {
            uid,
            enabled,
            consentedAt: enabled ? now : settings.data()?.['consentedAt'] ?? null,
            revokedAt: enabled ? null : now,
            updatedAt: now,
        });
        transaction.create(eventRef, {
            eventId: operationId,
            uid,
            enabled,
            createdAt: now,
        });
        transaction.create(operationRef, {
            operationId,
            uid,
            enabled,
            createdAt: now,
        });
        return { enabled };
    });
}
async function readDiscoveryConsent(request, db) {
    const uid = caller(request);
    const snapshot = await db.doc(`memberDiscoverySettings/${uid}`).get();
    return { enabled: snapshot.data()?.['enabled'] === true };
}
function createPublicProjection(uid, profile, now) {
    if (profile['uid'] !== uid || profile['accountStatus'] !== 'active'
        || typeof profile['displayName'] !== 'string'
        || !(0, public_listings_js_1.isSafePublicText)(profile['displayName'])
        || typeof profile['username'] !== 'string'
        || !/^[a-z0-9_]{3,20}$/.test(profile['username'])) {
        return null;
    }
    const rolesValue = profile['roles'];
    const languagesValue = profile['languages'];
    const interestsValue = profile['interests'];
    const safeRoles = Array.isArray(rolesValue)
        ? [...new Set(rolesValue.filter((role) => typeof role === 'string' && roles.includes(role)))]
        : [];
    const safeLanguages = safeStringList(languagesValue, 20, 40);
    const safeInterests = safeStringList(interestsValue, 20, 60);
    return {
        uid,
        optedIn: true,
        displayName: profile['displayName'].trim(),
        username: profile['username'],
        ...(safeOptionalText(profile['photoURL'], 2048) ? { photoURL: profile['photoURL'] } : {}),
        ...(safeOptionalText(profile['bio'], 500) ? { bio: profile['bio'].trim() } : {}),
        ...(safeOptionalText(profile['city'], 100) ? { city: profile['city'].trim() } : {}),
        ...(safeOptionalText(profile['country'], 100) ? { country: profile['country'].trim() } : {}),
        roles: safeRoles,
        languages: safeLanguages,
        interests: safeInterests,
        updatedAt: now,
    };
}
function safeOptionalText(value, maxLength) {
    return typeof value === 'string'
        && value.trim().length > 0
        && value.length <= maxLength
        && (0, public_listings_js_1.isSafePublicText)(value);
}
function safeStringList(value, maxItems, maxLength) {
    if (!Array.isArray(value))
        return [];
    return [...new Set(value.filter((item) => typeof item === 'string' && item.trim().length > 0
            && item.length <= maxLength && (0, public_listings_js_1.isSafePublicText)(item)).map((item) => item.trim()))].slice(0, maxItems);
}
async function syncProjection(db, uid) {
    if (typeof uid !== 'string' || !uid || uid.includes('/'))
        return;
    await db.runTransaction(async (transaction) => {
        const [user, settings, restrictionSummary] = await Promise.all([
            transaction.get(db.doc(`users/${uid}`)),
            transaction.get(db.doc(`memberDiscoverySettings/${uid}`)),
            transaction.get(db.doc(`userRestrictions/${uid}`)),
        ]);
        const projectionRef = db.doc(`publicMemberDiscovery/${uid}`);
        const active = settings.data()?.['enabled'] === true
            && user.data()?.['accountStatus'] === 'active'
            && !(0, policy_js_1.summaryHasActiveRestriction)(restrictionSummary.data(), uid, 'FULL_ACCOUNT')
            && !(0, policy_js_1.summaryHasActiveRestriction)(restrictionSummary.data(), uid, 'DISCOVERY');
        const projection = active && user.data()
            ? createPublicProjection(uid, user.data(), firestore_1.Timestamp.now())
            : null;
        if (projection)
            transaction.set(projectionRef, projection);
        else
            transaction.delete(projectionRef);
    });
}
function parseSearchRequest(data) {
    const input = inputObject(data, ['filters', 'pageSize', 'cursor']);
    const rawFilters = input['filters'] ?? {};
    if (!rawFilters || typeof rawFilters !== 'object' || Array.isArray(rawFilters)
        || Object.keys(rawFilters).some((key) => !['city', 'country', 'role'].includes(key))) {
        throw new https_1.HttpsError('invalid-argument', 'Member discovery filters are invalid.');
    }
    const filters = rawFilters;
    if ((filters['city'] !== undefined && !safeOptionalText(filters['city'], 100))
        || (filters['country'] !== undefined && !safeOptionalText(filters['country'], 100))
        || (filters['role'] !== undefined
            && (typeof filters['role'] !== 'string'
                || !roles.includes(filters['role'])))) {
        throw new https_1.HttpsError('invalid-argument', 'Member discovery filters are invalid.');
    }
    const requestedSize = input['pageSize'] ?? pageSizeDefault;
    if (!Number.isInteger(requestedSize) || requestedSize < 1
        || requestedSize > pageSizeMax) {
        throw new https_1.HttpsError('invalid-argument', 'The member page size is invalid.');
    }
    const rawCursor = input['cursor'] ?? null;
    let cursor = null;
    if (rawCursor !== null) {
        if (typeof rawCursor !== 'string') {
            throw new https_1.HttpsError('invalid-argument', 'The member cursor is invalid.');
        }
        try {
            const decoded = JSON.parse(Buffer.from(rawCursor, 'base64url').toString('utf8'));
            if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)
                || typeof decoded['uid'] !== 'string'
                || typeof decoded['username'] !== 'string'
                || !/^[a-z0-9_]{3,20}$/.test(decoded['username'])) {
                throw new Error('Invalid cursor.');
            }
            cursor = decoded;
        }
        catch {
            throw new https_1.HttpsError('invalid-argument', 'The member cursor is invalid.');
        }
    }
    return {
        filters: {
            ...(typeof filters['city'] === 'string' ? { city: filters['city'].trim() } : {}),
            ...(typeof filters['country'] === 'string' ? { country: filters['country'].trim() } : {}),
            ...(typeof filters['role'] === 'string'
                ? { role: filters['role'] }
                : {}),
        },
        pageSize: requestedSize,
        cursor,
    };
}
async function searchMembers(request, db) {
    const uid = caller(request);
    const { filters, pageSize, cursor } = parseSearchRequest(request.data);
    const items = [];
    let scanned = 0;
    let currentCursor = cursor;
    let returnedCursor = null;
    let hasMore = false;
    let foundMoreEligible = false;
    let couldHaveMore = false;
    while (items.length <= pageSize && scanned < scanLimit) {
        const batchSize = Math.min(pageSize - items.length + 1, scanLimit - scanned);
        const page = await db.runTransaction(async (transaction) => {
            await (0, policy_js_1.assertEligible)(transaction, db, uid, 'DISCOVERY');
            const query = buildMemberQuery(db, filters, batchSize, currentCursor);
            const snapshot = await transaction.get(query);
            const docs = snapshot.docs;
            const candidateUids = docs.map((doc) => doc.id).filter((candidateUid) => candidateUid !== uid);
            const [userSnapshots, restrictionSnapshots, settingSnapshots] = candidateUids.length
                ? await Promise.all([
                    transaction.getAll(...candidateUids.map((candidateUid) => db.doc(`users/${candidateUid}`))),
                    transaction.getAll(...candidateUids.map((candidateUid) => db.doc(`userRestrictions/${candidateUid}`))),
                    transaction.getAll(...candidateUids.map((candidateUid) => db.doc(`memberDiscoverySettings/${candidateUid}`))),
                ])
                : [[], [], []];
            const eligibilities = await Promise.all(candidateUids.map(async (candidateUid) => {
                const block = await (0, blocking_js_1.readBlockRelationship)(transaction, db, uid, candidateUid);
                const index = candidateUids.indexOf(candidateUid);
                const user = userSnapshots[index].data();
                const restriction = restrictionSnapshots[index].data();
                return {
                    uid: candidateUid,
                    blocked: block.blocked,
                    eligible: user?.['accountStatus'] === 'active'
                        && settingSnapshots[index]?.data()?.['enabled'] === true
                        && !(0, policy_js_1.summaryHasActiveRestriction)(restriction, candidateUid, 'FULL_ACCOUNT')
                        && !(0, policy_js_1.summaryHasActiveRestriction)(restriction, candidateUid, 'DISCOVERY'),
                };
            }));
            const eligibilityByUid = new Map(eligibilities.map((item) => [item.uid, item]));
            return docs.map((doc) => ({
                profile: doc.data(),
                eligible: doc.id !== uid
                    && eligibilityByUid.get(doc.id)?.eligible === true
                    && eligibilityByUid.get(doc.id)?.blocked === false,
                id: doc.id,
            }));
        });
        if (page.length === 0)
            break;
        scanned += page.length;
        for (const entry of page) {
            const entryCursor = {
                uid: entry.id,
                username: entry.profile['username'],
            };
            currentCursor = entryCursor;
            if (entry.eligible) {
                if (items.length === pageSize) {
                    hasMore = true;
                    foundMoreEligible = true;
                    break;
                }
                items.push({
                    uid: entry.id,
                    displayName: entry.profile['displayName'],
                    username: entry.profile['username'],
                    ...(entry.profile['photoURL'] ? { photoURL: entry.profile['photoURL'] } : {}),
                    ...(entry.profile['bio'] ? { bio: entry.profile['bio'] } : {}),
                    ...(entry.profile['city'] ? { city: entry.profile['city'] } : {}),
                    ...(entry.profile['country'] ? { country: entry.profile['country'] } : {}),
                    roles: entry.profile['roles'],
                    languages: entry.profile['languages'],
                    interests: entry.profile['interests'],
                });
                returnedCursor = entryCursor;
            }
        }
        if (hasMore)
            break;
        if (page.length < batchSize)
            break;
        couldHaveMore = true;
    }
    if (!hasMore && scanned >= scanLimit && couldHaveMore)
        hasMore = true;
    const nextCursor = foundMoreEligible ? returnedCursor : currentCursor;
    return {
        items,
        hasMore,
        nextCursor: hasMore && nextCursor
            ? Buffer.from(JSON.stringify(nextCursor)).toString('base64url')
            : null,
    };
}
function buildMemberQuery(db, filters, pageSize, cursor) {
    let query = db.collection('publicMemberDiscovery')
        .where('optedIn', '==', true);
    if (filters.country)
        query = query.where('country', '==', filters.country);
    if (filters.city)
        query = query.where('city', '==', filters.city);
    if (filters.role)
        query = query.where('roles', 'array-contains', filters.role);
    query = query.orderBy('username', 'asc').orderBy(firestore_1.FieldPath.documentId(), 'asc');
    if (cursor)
        query = query.startAfter(cursor.username, cursor.uid);
    return query.limit(pageSize);
}
