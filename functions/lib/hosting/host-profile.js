"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.saveOwnHostProfile = void 0;
exports.saveHostProfile = saveHostProfile;
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const app_check_js_1 = require("../app-check.js");
const sessions_js_1 = require("../auth/sessions.js");
const firestore_db_js_1 = require("../firestore-db.js");
const policy_js_1 = require("../trust-safety/policy.js");
const public_listings_js_1 = require("./public-listings.js");
const host_participation_js_1 = require("./host-participation.js");
const callableOptions = { region: 'us-central1', enforceAppCheck: app_check_js_1.enforceAppCheck };
const languagePattern = /^[a-z]{2,3}(?:-[A-Z]{2})?$/;
const profileFields = ['displayName', 'introduction', 'languages', 'visibility'];
exports.saveOwnHostProfile = (0, https_1.onCall)(callableOptions, (request) => saveHostProfile(request, (0, firestore_db_js_1.getTargetFirestore)()));
async function saveHostProfile(request, db) {
    const { uid } = await (0, sessions_js_1.assertValidSession)(request, db);
    const input = record(request.data);
    if (!input
        || !hasOnlyKeys(input, ['action', 'expectedUid', 'profile', 'updates'])
        || input['expectedUid'] !== uid
        || (input['action'] !== 'create' && input['action'] !== 'update')
        || (input['action'] === 'create'
            ? !('profile' in input) || 'updates' in input
            : !('updates' in input) || 'profile' in input)) {
        throw new https_1.HttpsError('invalid-argument', 'The host profile request is invalid.');
    }
    const action = input['action'];
    const changes = action === 'create'
        ? parseCreateProfile(input['profile'])
        : parseProfileUpdates(input['updates']);
    const profileRef = db.doc(`hostProfiles/${uid}`);
    const consentRef = db.doc(`hostPrivate/${uid}`);
    return db.runTransaction(async (transaction) => {
        await (0, policy_js_1.assertEligible)(transaction, db, uid, 'HOSTING');
        const [profileSnapshot, consentSnapshot] = await Promise.all([
            transaction.get(profileRef),
            transaction.get(consentRef),
        ]);
        const consent = consentSnapshot.data();
        const hasCurrentConsent = consentSnapshot.exists
            && consent?.['uid'] === uid
            && consent['termsVersion'] === host_participation_js_1.HOST_PARTICIPATION_TERMS_VERSION
            && consent['termsDigest'] === host_participation_js_1.HOST_PARTICIPATION_TERMS_DIGEST
            && consent['consentState'] === 'accepted'
            && typeof consent['eventId'] === 'string'
            && /^[a-f0-9]{64}$/.test(consent['eventId']);
        if (action === 'create') {
            if (!hasCurrentConsent) {
                throw new https_1.HttpsError('failed-precondition', 'Accept the current host participation terms first.');
            }
            if (profileSnapshot.exists) {
                const existing = profileSnapshot.data();
                if (validStoredProfile(existing, uid)
                    && existing['visibility'] === 'private'
                    && existing['displayName'] === changes.displayName
                    && existing['introduction'] === changes.introduction
                    && sameLanguages(existing['languages'], changes.languages)) {
                    return { saved: true };
                }
                throw new https_1.HttpsError('already-exists', 'A host profile already exists.');
            }
            const now = firestore_1.Timestamp.now();
            transaction.create(profileRef, {
                uid,
                ...changes,
                visibility: 'private',
                createdAt: now,
                updatedAt: now,
            });
            return { saved: true };
        }
        const existing = profileSnapshot.data();
        if (!profileSnapshot.exists || !validStoredProfile(existing, uid)) {
            throw new https_1.HttpsError('failed-precondition', 'The saved host profile requires attention.');
        }
        const nextVisibility = changes.visibility ?? existing['visibility'];
        if (nextVisibility === 'public') {
            if (!hasCurrentConsent) {
                throw new https_1.HttpsError('failed-precondition', 'Accept the current host participation terms before making your profile public.');
            }
            (0, public_listings_js_1.assertPublicTextAllowed)(changes.displayName ?? existing['displayName']);
            const introduction = changes.introduction ?? existing['introduction'];
            if (typeof introduction === 'string')
                (0, public_listings_js_1.assertPublicTextAllowed)(introduction);
        }
        transaction.update(profileRef, { ...changes, updatedAt: firestore_1.Timestamp.now() });
        return { saved: true };
    });
}
function record(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? value
        : null;
}
function hasOnlyKeys(value, keys) {
    return Object.keys(value).every((key) => keys.includes(key));
}
function parseCreateProfile(value) {
    const profile = record(value);
    if (!profile || !hasOnlyKeys(profile, ['displayName', 'introduction', 'languages'])
        || typeof profile['displayName'] !== 'string'
        || !Array.isArray(profile['languages'])) {
        throw new https_1.HttpsError('invalid-argument', 'The host profile details are invalid.');
    }
    const changes = parseProfileUpdates(profile);
    if (!changes.displayName || !changes.languages) {
        throw new https_1.HttpsError('invalid-argument', 'The host profile details are invalid.');
    }
    return changes;
}
function parseProfileUpdates(value) {
    const updates = record(value);
    if (!updates || !hasOnlyKeys(updates, profileFields)) {
        throw new https_1.HttpsError('invalid-argument', 'The host profile updates are invalid.');
    }
    const changes = {};
    if ('displayName' in updates) {
        const name = updates['displayName'];
        if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) {
            throw new https_1.HttpsError('invalid-argument', 'Enter a public host name of up to 100 characters.');
        }
        changes.displayName = name.trim();
    }
    if ('introduction' in updates) {
        const introduction = updates['introduction'];
        if (typeof introduction !== 'string' || introduction.length > 500) {
            throw new https_1.HttpsError('invalid-argument', 'The introduction must be 500 characters or fewer.');
        }
        changes.introduction = introduction.trim();
    }
    if ('languages' in updates) {
        const languages = updates['languages'];
        if (!Array.isArray(languages)
            || languages.length > 10
            || !languages.every((language) => typeof language === 'string' && languagePattern.test(language))
            || new Set(languages).size !== languages.length) {
            throw new https_1.HttpsError('invalid-argument', 'Use up to 10 unique language codes, such as en or mi.');
        }
        changes.languages = [...languages];
    }
    if ('visibility' in updates) {
        const visibility = updates['visibility'];
        if (visibility !== 'private' && visibility !== 'public') {
            throw new https_1.HttpsError('invalid-argument', 'Host profile visibility is invalid.');
        }
        changes.visibility = visibility;
    }
    return changes;
}
function validStoredProfile(value, uid) {
    return !!value
        && Object.keys(value).every((key) => ['uid', 'displayName', 'introduction', 'languages', 'visibility', 'createdAt', 'updatedAt']
            .includes(key))
        && value['uid'] === uid
        && typeof value['displayName'] === 'string'
        && value['displayName'].trim().length > 0
        && value['displayName'].length <= 100
        && (value['introduction'] === undefined
            || (typeof value['introduction'] === 'string' && value['introduction'].length <= 500))
        && Array.isArray(value['languages'])
        && value['languages'].length <= 10
        && value['languages'].every((language) => typeof language === 'string' && languagePattern.test(language))
        && new Set(value['languages']).size === value['languages'].length
        && (value['visibility'] === 'private' || value['visibility'] === 'public')
        && value['createdAt'] instanceof firestore_1.Timestamp
        && value['updatedAt'] instanceof firestore_1.Timestamp;
}
function sameLanguages(current, requested) {
    return Array.isArray(current)
        && Array.isArray(requested)
        && current.length === requested.length
        && current.every((language, index) => language === requested[index]);
}
