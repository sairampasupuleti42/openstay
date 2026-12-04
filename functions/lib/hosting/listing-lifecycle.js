"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.archiveListing = exports.resumeListing = exports.pauseListing = exports.publishListing = void 0;
exports.transitionListing = transitionListing;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const app_check_js_1 = require("../app-check.js");
const firestore_db_js_1 = require("../firestore-db.js");
const host_participation_js_1 = require("./host-participation.js");
const public_listings_js_1 = require("./public-listings.js");
const policy_js_1 = require("../trust-safety/policy.js");
const FUNCTIONS_REGION = 'us-central1';
const IDEMPOTENCY_KEY = /^[A-Za-z0-9-]{16,128}$/;
const LISTING_ID = /^[^/]{1,150}$/;
const LISTING_FIELDS = [
    'listingId',
    'hostUid',
    'title',
    'description',
    'accommodationType',
    'country',
    'city',
    'region',
    'areaDescription',
    'guestCapacity',
    'bedrooms',
    'beds',
    'bathrooms',
    'amenities',
    'houseRules',
    'status',
    'createdAt',
    'updatedAt',
    'publishedAt',
    'pausedAt',
    'archivedAt',
];
const ACCOMMODATION_TYPES = [
    'private_room',
    'shared_room',
    'entire_home',
    'guest_house',
    'farm_stay',
    'other',
];
const APPROVED_AMENITIES = [
    'wifi',
    'kitchen',
    'ac',
    'heating',
    'tv',
    'laundry',
    'parking',
    'pool',
    'gym',
    'pet_friendly',
    'hot_water',
    'elevator',
    'bathtub',
    'shower',
    'dishwasher',
    'microwave',
    'oven',
    'refrigerator',
    'freezer',
    'balcony',
    'garden',
    'workspace',
    'iron',
    'games',
    'bbq',
    'outdoor_furniture',
    'fireplace',
    'safe',
    'crib',
    'high_chair',
];
exports.publishListing = (0, https_1.onCall)({ enforceAppCheck: app_check_js_1.enforceAppCheck, region: FUNCTIONS_REGION }, (request) => transitionListing(request, 'publish'));
exports.pauseListing = (0, https_1.onCall)({ enforceAppCheck: app_check_js_1.enforceAppCheck, region: FUNCTIONS_REGION }, (request) => transitionListing(request, 'pause'));
exports.resumeListing = (0, https_1.onCall)({ enforceAppCheck: app_check_js_1.enforceAppCheck, region: FUNCTIONS_REGION }, (request) => transitionListing(request, 'resume'));
exports.archiveListing = (0, https_1.onCall)({ enforceAppCheck: app_check_js_1.enforceAppCheck, region: FUNCTIONS_REGION }, (request) => transitionListing(request, 'archive'));
async function transitionListing(request, action, db = (0, firestore_db_js_1.getTargetFirestore)()) {
    const uid = request.auth?.uid;
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to manage this listing.');
    if (request.auth?.token.email_verified !== true) {
        throw new https_1.HttpsError('failed-precondition', 'Verify your email before managing listings.');
    }
    const input = validateRequestData(request.data, action);
    const userRef = db.doc(`users/${uid}`);
    const hostProfileRef = db.doc(`hostProfiles/${uid}`);
    const consentRef = db.doc(`hostPrivate/${uid}`);
    const lockRef = db.doc(`hostPrivate/${uid}/listingLifecycleState/current`);
    const listingRef = db.doc(`listings/${input.listingId}`);
    const versionRef = db.doc(`hostPrivate/${uid}/listingLifecycleVersions/${input.listingId}`);
    const requestId = (0, node_crypto_1.createHash)('sha256')
        .update(`${uid}\0${input.idempotencyKey}`)
        .digest('hex');
    const requestRef = db.doc(`hostPrivate/${uid}/listingLifecycleRequests/${requestId}`);
    return db.runTransaction(async (transaction) => {
        await (0, policy_js_1.assertEligible)(transaction, db, uid, action === 'publish' || action === 'resume' ? 'HOSTING' : 'FULL_ACCOUNT');
        const [userSnapshot, hostProfileSnapshot, consentSnapshot, lockSnapshot, listingSnapshot, requestSnapshot, versionSnapshot,] = await Promise.all([
            transaction.get(userRef),
            transaction.get(hostProfileRef),
            transaction.get(consentRef),
            transaction.get(lockRef),
            transaction.get(listingRef),
            transaction.get(requestRef),
            transaction.get(versionRef),
        ]);
        if (!userSnapshot.exists || userSnapshot.data()?.['accountStatus'] !== 'active') {
            throw failedPrecondition('account-not-active', 'This account cannot manage listings.');
        }
        if (!isValidHostProfile(hostProfileSnapshot.data(), uid)) {
            throw failedPrecondition('host-profile-required', 'Complete your host profile before managing listings.');
        }
        if (!hasCurrentConsent(consentSnapshot.data(), uid)) {
            throw failedPrecondition('current-consent-required', 'Accept the current host participation terms before managing listings.');
        }
        if (hasActiveWithdrawalLock(lockSnapshot.data())) {
            throw failedPrecondition('withdrawal-in-progress', 'Listing changes are temporarily unavailable while host participation is being withdrawn.');
        }
        if (!listingSnapshot.exists || listingSnapshot.data()?.['hostUid'] !== uid) {
            throw new https_1.HttpsError('not-found', 'The listing could not be found.');
        }
        const listing = listingSnapshot.data();
        if (!isValidListing(listing, input.listingId)) {
            throw failedPrecondition('invalid-listing', 'The saved listing is incomplete or invalid.');
        }
        if (requestSnapshot.exists) {
            const previousRequest = requestSnapshot.data();
            if (previousRequest?.['listingId'] !== input.listingId
                || previousRequest?.['action'] !== action
                || previousRequest?.['keyHash'] !== requestId
                || !isListingStatus(previousRequest?.['status'])) {
                throw new https_1.HttpsError('already-exists', 'This request key has already been used for a different listing action.', { reason: 'idempotency-key-reused' });
            }
            if (listing.status !== previousRequest['status']
                || versionSnapshot.data()?.['requestId'] !== requestId) {
                throw failedPrecondition('stale-listing-request', 'This listing has changed since the request completed. Refresh and try again.');
            }
            return { listingId: input.listingId, status: previousRequest['status'] };
        }
        const nextStatus = getNextStatus(listing.status, action);
        if (!nextStatus) {
            const verb = action === 'publish'
                ? 'published'
                : action === 'pause'
                    ? 'paused'
                    : action === 'resume'
                        ? 'resumed'
                        : 'archived';
            throw failedPrecondition('invalid-transition', `A listing cannot be ${verb} from its current status.`);
        }
        if ((action === 'publish' || action === 'resume')
            && !hasSafePublicContent(listing)) {
            throw failedPrecondition('private-content-not-allowed', 'Remove contact details, exact addresses, or coordinates before publishing this listing.');
        }
        const lifecycleFields = {
            status: nextStatus,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        };
        if (action === 'publish' || action === 'resume') {
            lifecycleFields['publishedAt'] = firestore_1.FieldValue.serverTimestamp();
        }
        else if (action === 'pause') {
            lifecycleFields['pausedAt'] = firestore_1.FieldValue.serverTimestamp();
        }
        else {
            lifecycleFields['archivedAt'] = firestore_1.FieldValue.serverTimestamp();
        }
        if (lockSnapshot.exists)
            transaction.delete(lockRef);
        transaction.update(listingRef, lifecycleFields);
        transaction.set(versionRef, { requestId });
        transaction.create(requestRef, {
            keyHash: requestId,
            listingId: input.listingId,
            action,
            status: nextStatus,
            completedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        return { listingId: input.listingId, status: nextStatus };
    });
}
function validateRequestData(data, action) {
    if (typeof data !== 'object'
        || data === null
        || Array.isArray(data)
        || Object.keys(data).some((key) => key !== 'listingId'
            && key !== 'idempotencyKey'
            && key !== 'publicContentReviewed')) {
        throw new https_1.HttpsError('invalid-argument', 'The listing action request is invalid.');
    }
    const input = data;
    if (typeof input['listingId'] !== 'string' || !LISTING_ID.test(input['listingId'])) {
        throw new https_1.HttpsError('invalid-argument', 'The listing ID is invalid.');
    }
    if (typeof input['idempotencyKey'] !== 'string'
        || !IDEMPOTENCY_KEY.test(input['idempotencyKey'])) {
        throw new https_1.HttpsError('invalid-argument', 'The listing action request key is invalid.');
    }
    if (Object.hasOwn(input, 'publicContentReviewed')
        && input['publicContentReviewed'] !== true) {
        throw new https_1.HttpsError('invalid-argument', 'The public content review acknowledgment is invalid.');
    }
    if ((action === 'publish' || action === 'resume')
        && input['publicContentReviewed'] !== true) {
        throw failedPrecondition('publication-review-required', 'Review the public listing text before publishing or resuming.');
    }
    return {
        listingId: input['listingId'],
        idempotencyKey: input['idempotencyKey'],
    };
}
function getNextStatus(status, action) {
    if ((action === 'publish' && status === 'draft')
        || (action === 'resume' && status === 'paused')) {
        return 'published';
    }
    if (action === 'pause' && status === 'published')
        return 'paused';
    if (action === 'archive' && status !== 'archived')
        return 'archived';
    return null;
}
function hasCurrentConsent(consent, uid) {
    return consent?.['uid'] === uid
        && consent['consentState'] === 'accepted'
        && consent['termsVersion'] === host_participation_js_1.HOST_PARTICIPATION_TERMS_VERSION
        && consent['termsDigest'] === host_participation_js_1.HOST_PARTICIPATION_TERMS_DIGEST
        && typeof consent['eventId'] === 'string'
        && /^[a-f0-9]{64}$/.test(consent['eventId']);
}
function hasActiveWithdrawalLock(data) {
    if (!data)
        return false;
    return !(data['leaseExpiresAt'] instanceof firestore_1.Timestamp)
        || data['leaseExpiresAt'].toMillis() > firestore_1.Timestamp.now().toMillis();
}
function isValidHostProfile(profile, uid) {
    if (!profile
        || Object.keys(profile).some((key) => ![
            'uid',
            'displayName',
            'introduction',
            'languages',
            'visibility',
            'createdAt',
            'updatedAt',
        ].includes(key))
        || profile['uid'] !== uid
        || typeof profile['displayName'] !== 'string'
        || profile['displayName'].trim().length < 1
        || profile['displayName'].length > 100
        || (profile['introduction'] !== undefined
            && (typeof profile['introduction'] !== 'string' || profile['introduction'].length > 500))
        || !Array.isArray(profile['languages'])
        || profile['languages'].length > 10
        || !profile['languages'].every((language) => typeof language === 'string' && /^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(language))
        || new Set(profile['languages']).size !== profile['languages'].length
        || (profile['visibility'] !== 'private' && profile['visibility'] !== 'public')
        || !(profile['createdAt'] instanceof firestore_1.Timestamp)
        || !(profile['updatedAt'] instanceof firestore_1.Timestamp)) {
        return false;
    }
    return true;
}
function isValidListing(listing, listingId) {
    if (!listing
        || Object.keys(listing).some((key) => !LISTING_FIELDS.includes(key))
        || listing['listingId'] !== listingId
        || typeof listing['hostUid'] !== 'string'
        || typeof listing['title'] !== 'string'
        || listing['title'].trim().length < 10
        || listing['title'].trim().length > 100
        || typeof listing['description'] !== 'string'
        || listing['description'].trim().length < 50
        || listing['description'].trim().length > 2000
        || !ACCOMMODATION_TYPES.includes(listing['accommodationType'])
        || !isBoundedString(listing['country'], 2, 100)
        || !isBoundedString(listing['city'], 2, 100)
        || (listing['region'] !== undefined && !isBoundedString(listing['region'], 1, 100))
        || (listing['areaDescription'] !== undefined
            && !isBoundedString(listing['areaDescription'], 1, 200))
        || !isBoundedInteger(listing['guestCapacity'], 1, 10)
        || !isBoundedInteger(listing['bedrooms'], 0, 10)
        || !isBoundedInteger(listing['beds'], 1, 15)
        || typeof listing['bathrooms'] !== 'number'
        || !Number.isFinite(listing['bathrooms'])
        || listing['bathrooms'] < 1
        || listing['bathrooms'] > 10
        || !Array.isArray(listing['amenities'])
        || listing['amenities'].length > 30
        || !listing['amenities'].every((amenity) => typeof amenity === 'string'
            && APPROVED_AMENITIES.includes(amenity))
        || !Array.isArray(listing['houseRules'])
        || listing['houseRules'].length > 15
        || !listing['houseRules'].every((rule) => typeof rule === 'string' && rule.length >= 5 && rule.length <= 200)
        || !isListingStatus(listing['status'])
        || !(listing['createdAt'] instanceof firestore_1.Timestamp)
        || !(listing['updatedAt'] instanceof firestore_1.Timestamp)
        || !isOptionalTimestamp(listing['publishedAt'])
        || !isOptionalTimestamp(listing['pausedAt'])
        || !isOptionalTimestamp(listing['archivedAt'])) {
        return false;
    }
    return true;
}
function hasSafePublicContent(listing) {
    const values = [
        listing['title'],
        listing['description'],
        listing['country'],
        listing['city'],
        listing['region'],
        listing['areaDescription'],
        ...(Array.isArray(listing['houseRules']) ? listing['houseRules'] : []),
    ];
    return values.every((value) => value === undefined || (typeof value === 'string' && (0, public_listings_js_1.isSafePublicText)(value)));
}
function isBoundedString(value, min, max) {
    if (typeof value !== 'string')
        return false;
    const length = value.trim().length;
    return length >= min && length <= max;
}
function isBoundedInteger(value, min, max) {
    return typeof value === 'number'
        && Number.isInteger(value)
        && value >= min
        && value <= max;
}
function isOptionalTimestamp(value) {
    return value === undefined || value === null || value instanceof firestore_1.Timestamp;
}
function isListingStatus(value) {
    return value === 'draft'
        || value === 'published'
        || value === 'paused'
        || value === 'archived';
}
function failedPrecondition(reason, message) {
    return new https_1.HttpsError('failed-precondition', message, { reason });
}
