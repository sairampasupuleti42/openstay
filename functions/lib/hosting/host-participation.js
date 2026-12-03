"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.withdrawHostParticipation = exports.acceptHostParticipation = exports.HOST_PARTICIPATION_TERMS_DIGEST = exports.HOST_PARTICIPATION_TERMS_VERSION = void 0;
exports.recordParticipationEvent = recordParticipationEvent;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const app_check_js_1 = require("../app-check.js");
const firestore_db_js_1 = require("../firestore-db.js");
const listing_state_js_1 = require("./listing-state.js");
const policy_js_1 = require("../trust-safety/policy.js");
exports.HOST_PARTICIPATION_TERMS_VERSION = 'host-participation-v1';
const TERMS_TEXT = 'Hosting on Openstay is voluntary and free. Openstay does not charge you to participate. You choose whether to host and may stop participating. Only host profile fields marked public can be viewed by others. Do not include private contact details or your exact residential address in public profile text. Openstay does not provide background checks, identity verification, insurance, or safety guarantees.';
exports.HOST_PARTICIPATION_TERMS_DIGEST = (0, node_crypto_1.createHash)('sha256').update(TERMS_TEXT).digest('hex');
const IDEMPOTENCY_KEY = /^[A-Za-z0-9-]{16,128}$/;
const RATE_WINDOW_MS = 60 * 60 * 1000;
const MAX_EVENTS_PER_WINDOW = 10;
const WITHDRAWAL_LEASE_MS = 60_000;
const FUNCTIONS_REGION = 'us-central1';
exports.acceptHostParticipation = (0, https_1.onCall)({ enforceAppCheck: app_check_js_1.enforceAppCheck, region: FUNCTIONS_REGION }, (request) => recordParticipationEvent(request, 'accepted'));
exports.withdrawHostParticipation = (0, https_1.onCall)({ enforceAppCheck: app_check_js_1.enforceAppCheck, region: FUNCTIONS_REGION, timeoutSeconds: 300 }, (request) => recordParticipationEvent(request, 'withdrawn'));
async function recordParticipationEvent(request, eventType) {
    const uid = request.auth?.uid;
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to manage hosting consent.');
    if (request.auth?.token.email_verified !== true) {
        throw new https_1.HttpsError('failed-precondition', 'Verify your email before managing hosting consent.');
    }
    const data = request.data;
    if (!data
        || Array.isArray(data)
        || Object.keys(data).length !== (eventType === 'accepted' ? 4 : 2)
        || typeof data['idempotencyKey'] !== 'string'
        || !IDEMPOTENCY_KEY.test(data['idempotencyKey'])
        || !(data['expectedEventId'] === null
            || (typeof data['expectedEventId'] === 'string'
                && /^[a-f0-9]{64}$/.test(data['expectedEventId'])))
        || (eventType === 'accepted' && (typeof data['termsVersion'] !== 'string'
            || typeof data['termsText'] !== 'string'))) {
        throw new https_1.HttpsError('invalid-argument', 'The consent request is invalid.');
    }
    if (eventType === 'accepted'
        && (data['termsVersion'] !== exports.HOST_PARTICIPATION_TERMS_VERSION
            || data['termsText'] !== TERMS_TEXT)) {
        throw new https_1.HttpsError('failed-precondition', 'The hosting terms have changed. Reload and review them before agreeing.');
    }
    const idempotencyKey = data['idempotencyKey'];
    const db = (0, firestore_db_js_1.getTargetFirestore)();
    const userRef = db.doc(`users/${uid}`);
    const eventId = (0, node_crypto_1.createHash)('sha256')
        .update(`${uid}\0${idempotencyKey}`)
        .digest('hex');
    const privateRef = db.doc(`hostPrivate/${uid}`);
    const lockRef = db.doc(`hostPrivate/${uid}/listingLifecycleState/current`);
    const workerId = (0, node_crypto_1.randomUUID)();
    const eventRef = privateRef.collection('consentEvents').doc(eventId);
    const legacyEventRefs = ['accepted', 'withdrawn'].map((type) => privateRef.collection('consentEvents').doc((0, node_crypto_1.createHash)('sha256').update(`${uid}\0${type}\0${idempotencyKey}`).digest('hex')));
    let withdrawalStarted = false;
    try {
        if (eventType === 'withdrawn') {
            const existingEventId = await beginWithdrawal(db, uid, idempotencyKey, data['expectedEventId'], eventId, eventRef, legacyEventRefs, privateRef, userRef, lockRef, workerId);
            if (existingEventId)
                return { eventId: existingEventId };
            withdrawalStarted = true;
            await (0, listing_state_js_1.pausePublishedListings)(db, uid, { ref: lockRef, requestId: eventId, workerId });
        }
        return await db.runTransaction(async (transaction) => {
            const [userSnapshot, eventSnapshot, privateSnapshot, ...legacySnapshots] = await Promise.all([
                transaction.get(userRef),
                transaction.get(eventRef),
                transaction.get(privateRef),
                ...legacyEventRefs.map((ref) => transaction.get(ref)),
            ]);
            const lockSnapshot = await transaction.get(lockRef);
            const accountStatus = userSnapshot.data()?.['accountStatus'];
            if (!userSnapshot.exists || (accountStatus !== 'active'
                && !(accountStatus === 'suspended' && eventType === 'withdrawn'))) {
                throw new https_1.HttpsError('failed-precondition', 'This account cannot manage hosting consent.');
            }
            if (eventType === 'accepted')
                await (0, policy_js_1.assertEligible)(transaction, db, uid, 'HOSTING');
            if (eventType === 'accepted' && hasActiveWithdrawalLock(lockSnapshot.data())) {
                throw new https_1.HttpsError('failed-precondition', 'Host participation cannot be resumed while a withdrawal is being completed.', { reason: 'withdrawal-in-progress' });
            }
            const existingEvents = [eventSnapshot, ...legacySnapshots].filter((snapshot) => snapshot.exists);
            if (existingEvents.length > 1) {
                throw new https_1.HttpsError('already-exists', 'The consent request key has already been used.');
            }
            if (existingEvents.length === 1) {
                const existingEvent = existingEvents[0];
                const event = existingEvent.data();
                if (event?.['uid'] !== uid
                    || event['eventType'] !== eventType
                    || event['idempotencyKey'] !== idempotencyKey
                    || event['expectedEventId'] !== data['expectedEventId']) {
                    throw new https_1.HttpsError('already-exists', 'The consent request key has already been used.');
                }
                if (privateSnapshot.data()?.['eventId'] !== existingEvent.id
                    || privateSnapshot.data()?.['consentState'] !== eventType) {
                    throw new https_1.HttpsError('failed-precondition', 'This consent request is no longer current. Start a new request.', { reason: 'stale-consent-request' });
                }
                return { eventId: existingEvent.id };
            }
            const privateData = privateSnapshot.data();
            if ((privateSnapshot.exists ? privateData?.['eventId'] : null) !== data['expectedEventId']) {
                throw new https_1.HttpsError('failed-precondition', 'This consent request is no longer current. Start a new request.', { reason: 'stale-consent-request' });
            }
            if (eventType === 'withdrawn'
                && (!privateSnapshot.exists
                    || privateData?.['consentState'] !== 'accepted'
                    || typeof privateData['termsVersion'] !== 'string'
                    || typeof privateData['termsDigest'] !== 'string')) {
                throw new https_1.HttpsError('failed-precondition', 'There is no current hosting consent to withdraw.');
            }
            if (eventType === 'withdrawn' && !ownsActiveWithdrawalLock(lockSnapshot.data(), eventId, workerId)) {
                throw new https_1.HttpsError('failed-precondition', 'The host participation change is no longer current. Retry the request.', { reason: 'stale-withdrawal-lock' });
            }
            const recentEvents = await transaction.get(privateRef.collection('consentEvents')
                .where('recordedAt', '>=', firestore_1.Timestamp.fromMillis(firestore_1.Timestamp.now().toMillis() - RATE_WINDOW_MS))
                .limit(MAX_EVENTS_PER_WINDOW));
            if (recentEvents.size >= MAX_EVENTS_PER_WINDOW) {
                throw new https_1.HttpsError('resource-exhausted', 'Too many consent changes. Please try again later.');
            }
            const termsVersion = eventType === 'accepted'
                ? exports.HOST_PARTICIPATION_TERMS_VERSION
                : privateData?.['termsVersion'];
            const termsDigest = eventType === 'accepted'
                ? exports.HOST_PARTICIPATION_TERMS_DIGEST
                : privateData?.['termsDigest'];
            if (eventType === 'accepted' && lockSnapshot.exists)
                transaction.delete(lockRef);
            transaction.create(eventRef, {
                eventId,
                uid,
                eventType,
                termsVersion,
                termsDigest,
                recordedAt: firestore_1.FieldValue.serverTimestamp(),
                idempotencyKey,
                expectedEventId: data['expectedEventId'],
            });
            transaction.set(privateRef, {
                uid,
                termsVersion,
                termsDigest,
                consentState: eventType,
                eventId,
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
            if (eventType === 'withdrawn')
                transaction.delete(lockRef);
            return { eventId };
        });
    }
    catch (error) {
        if (withdrawalStarted) {
            await releaseWithdrawalLock(db, lockRef, eventId, workerId);
        }
        throw error;
    }
}
async function beginWithdrawal(db, uid, idempotencyKey, expectedEventId, eventId, eventRef, legacyEventRefs, privateRef, userRef, lockRef, workerId) {
    return db.runTransaction(async (transaction) => {
        const [userSnapshot, eventSnapshot, privateSnapshot, lockSnapshot, ...legacySnapshots] = await Promise.all([
            transaction.get(userRef),
            transaction.get(eventRef),
            transaction.get(privateRef),
            transaction.get(lockRef),
            ...legacyEventRefs.map((ref) => transaction.get(ref)),
        ]);
        const accountStatus = userSnapshot.data()?.['accountStatus'];
        if (!userSnapshot.exists || (accountStatus !== 'active' && accountStatus !== 'suspended')) {
            throw new https_1.HttpsError('failed-precondition', 'This account cannot manage hosting consent.');
        }
        const existingEvents = [eventSnapshot, ...legacySnapshots].filter((snapshot) => snapshot.exists);
        if (existingEvents.length > 1) {
            throw new https_1.HttpsError('already-exists', 'The consent request key has already been used.');
        }
        if (existingEvents.length === 1) {
            const existingEvent = existingEvents[0];
            const event = existingEvent.data();
            if (event?.['uid'] !== uid
                || event['eventType'] !== 'withdrawn'
                || event['idempotencyKey'] !== idempotencyKey
                || event['expectedEventId'] !== expectedEventId) {
                throw new https_1.HttpsError('already-exists', 'The consent request key has already been used.');
            }
            if (privateSnapshot.data()?.['eventId'] !== existingEvent.id
                || privateSnapshot.data()?.['consentState'] !== 'withdrawn') {
                throw new https_1.HttpsError('failed-precondition', 'This consent request is no longer current. Start a new request.', { reason: 'stale-consent-request' });
            }
            return existingEvent.id;
        }
        const privateData = privateSnapshot.data();
        if ((privateSnapshot.exists ? privateData?.['eventId'] : null) !== expectedEventId) {
            throw new https_1.HttpsError('failed-precondition', 'This consent request is no longer current. Start a new request.', { reason: 'stale-consent-request' });
        }
        if (!privateSnapshot.exists
            || privateData?.['consentState'] !== 'accepted'
            || typeof privateData['termsVersion'] !== 'string'
            || typeof privateData['termsDigest'] !== 'string') {
            throw new https_1.HttpsError('failed-precondition', 'There is no current hosting consent to withdraw.');
        }
        const recentEvents = await transaction.get(privateRef.collection('consentEvents')
            .where('recordedAt', '>=', firestore_1.Timestamp.fromMillis(firestore_1.Timestamp.now().toMillis() - RATE_WINDOW_MS))
            .limit(MAX_EVENTS_PER_WINDOW));
        if (recentEvents.size >= MAX_EVENTS_PER_WINDOW) {
            throw new https_1.HttpsError('resource-exhausted', 'Too many consent changes. Please try again later.');
        }
        if (hasActiveWithdrawalLock(lockSnapshot.data())) {
            throw new https_1.HttpsError('failed-precondition', 'Another host participation change is being completed. Retry shortly.', { reason: 'withdrawal-in-progress' });
        }
        transaction.set(lockRef, {
            requestId: eventId,
            workerId,
            leaseExpiresAt: firestore_1.Timestamp.fromMillis(firestore_1.Timestamp.now().toMillis() + WITHDRAWAL_LEASE_MS),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        return null;
    });
}
async function releaseWithdrawalLock(db, lockRef, requestId, workerId) {
    await db.runTransaction(async (transaction) => {
        const lockSnapshot = await transaction.get(lockRef);
        if (ownsActiveWithdrawalLock(lockSnapshot.data(), requestId, workerId)) {
            transaction.delete(lockRef);
        }
    });
}
function hasActiveWithdrawalLock(data) {
    if (!data)
        return false;
    if (!(data['leaseExpiresAt'] instanceof firestore_1.Timestamp))
        return true;
    return data['leaseExpiresAt'].toMillis() > firestore_1.Timestamp.now().toMillis();
}
function ownsActiveWithdrawalLock(data, requestId, workerId) {
    return data?.['requestId'] === requestId
        && data['workerId'] === workerId
        && hasActiveWithdrawalLock(data);
}
