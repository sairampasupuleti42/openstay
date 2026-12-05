"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.syncMemberDiscoverySettings = exports.syncMemberDiscoveryRestrictions = exports.syncMemberDiscoveryProjection = exports.getDiscoverableMemberProfile = exports.searchDiscoverableMembers = exports.setMemberDiscoveryVisibility = exports.getMemberDiscoveryConsent = exports.setMemberDiscoveryConsent = void 0;
exports.updateDiscoveryConsent = updateDiscoveryConsent;
exports.readDiscoveryConsent = readDiscoveryConsent;
exports.updateDiscoveryVisibility = updateDiscoveryVisibility;
exports.createPublicProjection = createPublicProjection;
exports.syncProjection = syncProjection;
exports.searchMembers = searchMembers;
exports.readDiscoverableMemberProfile = readDiscoverableMemberProfile;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const firestore_2 = require("firebase-functions/v2/firestore");
const https_1 = require("firebase-functions/v2/https");
const app_check_js_1 = require("../app-check.js");
const firestore_db_js_1 = require("../firestore-db.js");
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
const discoveryFields = [
    'photoURL',
    'bio',
    'city',
    'country',
    'roles',
    'languages',
    'interests',
];
const defaultVisibility = {
    photoURL: true,
    bio: true,
    city: true,
    country: true,
    roles: true,
    languages: true,
    interests: true,
};
const profileLookupLimit = 60;
const profileLookupWindowMs = 60 * 60 * 1000;
exports.setMemberDiscoveryConsent = (0, https_1.onCall)(callableOptions, (request) => updateDiscoveryConsent(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.getMemberDiscoveryConsent = (0, https_1.onCall)(callableOptions, (request) => readDiscoveryConsent(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.setMemberDiscoveryVisibility = (0, https_1.onCall)(callableOptions, (request) => updateDiscoveryVisibility(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.searchDiscoverableMembers = (0, https_1.onCall)(callableOptions, (request) => searchMembers(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.getDiscoverableMemberProfile = (0, https_1.onCall)(callableOptions, (request) => readDiscoverableMemberProfile(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.syncMemberDiscoveryProjection = (0, firestore_2.onDocumentWritten)({ document: 'users/{uid}', database: firestore_db_js_1.TARGET_FIRESTORE_DATABASE_ID, region: 'us-central1' }, (event) => syncProjection((0, firestore_db_js_1.getTargetFirestore)(), event.params['uid']));
exports.syncMemberDiscoveryRestrictions = (0, firestore_2.onDocumentWritten)({ document: 'userRestrictions/{uid}', database: firestore_db_js_1.TARGET_FIRESTORE_DATABASE_ID, region: 'us-central1' }, (event) => syncProjection((0, firestore_db_js_1.getTargetFirestore)(), event.params['uid']));
exports.syncMemberDiscoverySettings = (0, firestore_2.onDocumentWritten)({ document: 'memberDiscoverySettings/{uid}', database: firestore_db_js_1.TARGET_FIRESTORE_DATABASE_ID, region: 'us-central1' }, (event) => syncProjection((0, firestore_db_js_1.getTargetFirestore)(), event.params['uid']));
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
function isLookupTimestampArray(value) {
    return Array.isArray(value)
        && value.length <= profileLookupLimit
        && value.every((timestamp) => timestamp instanceof firestore_1.Timestamp);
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
        if (!user.exists || ['deleted', 'deletion_pending', 'deactivated'].includes(user.data()?.['accountStatus'])) {
            throw new https_1.HttpsError('failed-precondition', 'This account cannot manage discovery consent.');
        }
        if (operation.exists) {
            if (operation.data()?.['enabled'] !== enabled) {
                throw new https_1.HttpsError('already-exists', 'This consent key was used for a different action.');
            }
            return { enabled };
        }
        if (enabled)
            await (0, policy_js_1.assertEligible)(transaction, db, uid, 'DISCOVERY');
        const now = firestore_1.Timestamp.now();
        const profile = user.data() ?? {};
        if (enabled) {
            const projection = createPublicProjection(uid, profile, now, discoveryVisibility(settings.data()));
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
            visibility: discoveryVisibility(settings.data()),
            consentedAt: enabled ? now : settings.data()?.['consentedAt'] ?? null,
            revokedAt: enabled ? null : now,
            updatedAt: now,
        }, { merge: true });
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
    return {
        enabled: snapshot.data()?.['enabled'] === true,
        visibility: discoveryVisibility(snapshot.data()),
    };
}
async function updateDiscoveryVisibility(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['field', 'visible']);
    const field = input['field'];
    const visible = input['visible'];
    if (typeof field !== 'string'
        || !discoveryFields.includes(field)
        || typeof visible !== 'boolean') {
        throw new https_1.HttpsError('invalid-argument', 'The profile visibility setting is invalid.');
    }
    const userRef = db.doc(`users/${uid}`);
    const settingsRef = db.doc(`memberDiscoverySettings/${uid}`);
    const restrictionRef = db.doc(`userRestrictions/${uid}`);
    const projectionRef = db.doc(`publicMemberDiscovery/${uid}`);
    return db.runTransaction(async (transaction) => {
        const [user, settings, restriction] = await Promise.all([
            transaction.get(userRef),
            transaction.get(settingsRef),
            transaction.get(restrictionRef),
        ]);
        if (!user.exists || ['deleted', 'deletion_pending', 'deactivated'].includes(user.data()?.['accountStatus'])) {
            throw new https_1.HttpsError('failed-precondition', 'This account cannot manage discovery settings.');
        }
        const visibility = {
            ...discoveryVisibility(settings.data()),
            [field]: visible,
        };
        const now = firestore_1.Timestamp.now();
        const settingsData = {
            uid,
            visibility,
            updatedAt: now,
        };
        transaction.set(settingsRef, settingsData, { merge: true });
        const active = settings.data()?.['enabled'] === true
            && user.data()?.['accountStatus'] === 'active'
            && !(0, policy_js_1.summaryHasActiveRestriction)(restriction.data(), uid, 'FULL_ACCOUNT')
            && !(0, policy_js_1.summaryHasActiveRestriction)(restriction.data(), uid, 'DISCOVERY');
        const projection = active && user.data()
            ? createPublicProjection(uid, user.data(), now, visibility)
            : null;
        if (projection)
            transaction.set(projectionRef, projection);
        else
            transaction.delete(projectionRef);
        return { visibility };
    });
}
function createPublicProjection(uid, profile, now, visibility = defaultVisibility) {
    if (profile['uid'] !== uid || profile['accountStatus'] !== 'active'
        || typeof profile['displayName'] !== 'string'
        || !(0, public_listings_js_1.isSafePublicText)(profile['displayName'])
        || typeof profile['username'] !== 'string'
        || !/^[a-z0-9_]{3,20}$/.test(profile['username'])
        || !(0, public_listings_js_1.isSafePublicText)(profile['username'])) {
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
        ...(visibility.photoURL && safeOptionalText(profile['photoURL'], 2048)
            ? { photoURL: profile['photoURL'] }
            : {}),
        ...(visibility.bio && safeOptionalText(profile['bio'], 500)
            ? { bio: profile['bio'].trim() }
            : {}),
        ...(visibility.city && safeOptionalText(profile['city'], 100)
            ? { city: profile['city'].trim() }
            : {}),
        ...(visibility.country && safeOptionalText(profile['country'], 100)
            ? { country: profile['country'].trim() }
            : {}),
        ...(visibility.roles ? { roles: safeRoles } : {}),
        ...(visibility.languages ? { languages: safeLanguages } : {}),
        ...(visibility.interests ? { interests: safeInterests } : {}),
        updatedAt: now,
    };
}
function discoveryVisibility(settings) {
    const raw = settings?.['visibility'];
    if (raw === undefined)
        return { ...defaultVisibility };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return Object.fromEntries(discoveryFields.map((field) => [field, false]));
    }
    return Object.fromEntries(discoveryFields.map((field) => [field, raw[field] === true]));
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
            ? createPublicProjection(uid, user.data(), firestore_1.Timestamp.now(), discoveryVisibility(settings.data()))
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
                const indexedProfile = docs.find((doc) => doc.id === candidateUid)?.data();
                const currentProfile = user
                    ? createPublicProjection(candidateUid, user, firestore_1.Timestamp.now(), discoveryVisibility(settingSnapshots[index]?.data()))
                    : null;
                const restriction = restrictionSnapshots[index].data();
                return {
                    uid: candidateUid,
                    blocked: block.blocked,
                    profile: currentProfile,
                    cursorUsername: indexedProfile?.['username'],
                    eligible: user?.['accountStatus'] === 'active'
                        && settingSnapshots[index]?.data()?.['enabled'] === true
                        && !(0, policy_js_1.summaryHasActiveRestriction)(restriction, candidateUid, 'FULL_ACCOUNT')
                        && !(0, policy_js_1.summaryHasActiveRestriction)(restriction, candidateUid, 'DISCOVERY')
                        && currentProfile !== null
                        && currentProfile?.['username'] === indexedProfile?.['username']
                        && matchesSearchFilters(currentProfile, filters),
                };
            }));
            const eligibilityByUid = new Map(eligibilities.map((item) => [item.uid, item]));
            return docs.map((doc) => {
                const eligibility = eligibilityByUid.get(doc.id);
                return {
                    profile: eligibility?.profile,
                    cursorUsername: doc.data()['username'],
                    eligible: doc.id !== uid
                        && eligibility?.eligible === true
                        && eligibility.blocked === false,
                    id: doc.id,
                };
            });
        });
        if (page.length === 0)
            break;
        scanned += page.length;
        for (const entry of page) {
            const entryCursor = {
                uid: entry.id,
                username: entry.cursorUsername,
            };
            currentCursor = entryCursor;
            if (entry.eligible && entry.profile) {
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
                    ...(Array.isArray(entry.profile['roles']) ? { roles: entry.profile['roles'] } : {}),
                    ...(Array.isArray(entry.profile['languages'])
                        ? { languages: entry.profile['languages'] }
                        : {}),
                    ...(Array.isArray(entry.profile['interests'])
                        ? { interests: entry.profile['interests'] }
                        : {}),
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
function matchesSearchFilters(profile, filters) {
    return profile !== null
        && (!filters.city || profile['city'] === filters.city)
        && (!filters.country || profile['country'] === filters.country)
        && (!filters.role
            || (Array.isArray(profile['roles']) && profile['roles'].includes(filters.role)));
}
async function readDiscoverableMemberProfile(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['username']);
    const rawUsername = input['username'];
    if (typeof rawUsername !== 'string') {
        throw new https_1.HttpsError('invalid-argument', 'The profile username is invalid.');
    }
    const username = rawUsername.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(username)) {
        throw new https_1.HttpsError('invalid-argument', 'The profile username is invalid.');
    }
    const settingsRef = db.doc(`memberDiscoverySettings/${uid}`);
    const windowMs = profileLookupWindowMs;
    const result = await db.runTransaction(async (transaction) => {
        await (0, policy_js_1.assertEligible)(transaction, db, uid, 'DISCOVERY');
        const callerSettingsSnapshot = await transaction.get(settingsRef);
        const callerSettings = callerSettingsSnapshot.data();
        const now = firestore_1.Timestamp.now();
        const storedLookups = callerSettings?.['profileLookupTimestamps'];
        if (storedLookups !== undefined && !isLookupTimestampArray(storedLookups)) {
            throw new https_1.HttpsError('failed-precondition', 'Profile lookup limits require attention.');
        }
        const lookupTimestamps = isLookupTimestampArray(storedLookups) ? storedLookups : [];
        if (lookupTimestamps.some((timestamp) => timestamp.toMillis() > now.toMillis())) {
            throw new https_1.HttpsError('failed-precondition', 'Profile lookup limits require attention.');
        }
        const recentLookups = lookupTimestamps.filter((timestamp) => now.toMillis() - timestamp.toMillis() < windowMs);
        if (recentLookups.length >= profileLookupLimit) {
            throw new https_1.HttpsError('resource-exhausted', 'Too many profile lookups. Try again later.');
        }
        const matches = await transaction.get(db.collection('publicMemberDiscovery')
            .where('optedIn', '==', true)
            .where('username', '==', username)
            .limit(2));
        const projectionDoc = matches.size === 1 ? matches.docs[0] : undefined;
        let response = null;
        if (projectionDoc) {
            const targetUid = projectionDoc.id;
            const [target, targetSettings, targetRestrictions, reviewStats] = await Promise.all([
                transaction.get(db.doc(`users/${targetUid}`)),
                transaction.get(db.doc(`memberDiscoverySettings/${targetUid}`)),
                transaction.get(db.doc(`userRestrictions/${targetUid}`)),
                transaction.get(db.doc(`profileReviewStats/${targetUid}`)),
            ]);
            const block = await (0, blocking_js_1.readBlockRelationship)(transaction, db, uid, targetUid);
            const targetProfile = target.data();
            const visibility = discoveryVisibility(targetSettings.data());
            const targetProjection = targetProfile
                ? createPublicProjection(targetUid, targetProfile, now, visibility)
                : null;
            const eligible = targetSettings.data()?.['enabled'] === true
                && targetProfile?.['accountStatus'] === 'active'
                && !(0, policy_js_1.summaryHasActiveRestriction)(targetRestrictions.data(), targetUid, 'FULL_ACCOUNT')
                && !(0, policy_js_1.summaryHasActiveRestriction)(targetRestrictions.data(), targetUid, 'DISCOVERY')
                && !block.blocked
                && projectionDoc.data()?.['uid'] === targetUid
                && projectionDoc.data()?.['username'] === username
                && targetProfile?.['username'] === username
                && targetProjection !== null;
            if (eligible && targetProjection) {
                const credibility = publicReviewStats(reviewStats.data(), targetUid);
                response = {
                    profile: {
                        displayName: targetProjection['displayName'],
                        username: targetProjection['username'],
                        ...(targetProjection['photoURL'] ? { photoURL: targetProjection['photoURL'] } : {}),
                        ...(targetProjection['bio'] ? { bio: targetProjection['bio'] } : {}),
                        ...(targetProjection['city'] ? { city: targetProjection['city'] } : {}),
                        ...(targetProjection['country'] ? { country: targetProjection['country'] } : {}),
                        ...(Array.isArray(targetProjection['roles'])
                            ? { roles: targetProjection['roles'] }
                            : {}),
                        ...(Array.isArray(targetProjection['languages'])
                            ? { languages: targetProjection['languages'] }
                            : {}),
                        ...(Array.isArray(targetProjection['interests'])
                            ? { interests: targetProjection['interests'] }
                            : {}),
                    },
                    credibility,
                };
            }
        }
        transaction.set(settingsRef, {
            profileLookupTimestamps: [...recentLookups, now],
            updatedAt: now,
        }, { merge: true });
        return response;
    });
    return result;
}
function publicReviewStats(data, uid) {
    if (!data)
        return { reviewCount: 0, averageRating: null };
    const reviewCount = data['reviewCount'];
    const ratingTotal = data['ratingTotal'];
    if (data['uid'] !== uid || !Number.isInteger(reviewCount) || reviewCount < 1
        || !Number.isInteger(ratingTotal) || ratingTotal < reviewCount
        || ratingTotal > reviewCount * 5) {
        throw new https_1.HttpsError('failed-precondition', 'The profile credibility summary requires attention.');
    }
    return {
        reviewCount,
        averageRating: Math.round((ratingTotal / reviewCount) * 10) / 10,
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
