"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteConversationMessage = exports.reactToConversationMessage = exports.markConversationRead = exports.listConversations = exports.sendConversationMessage = exports.openConversation = void 0;
exports.canExportConversation = canExportConversation;
exports.getOrCreateConversation = getOrCreateConversation;
exports.sendMessage = sendMessage;
exports.toggleMessageReaction = toggleMessageReaction;
exports.deleteMessage = deleteMessage;
exports.listParticipantConversations = listParticipantConversations;
exports.markRead = markRead;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const app_check_js_1 = require("../app-check.js");
const firestore_db_js_1 = require("../firestore-db.js");
const host_participation_js_1 = require("./host-participation.js");
const public_listings_js_1 = require("./public-listings.js");
const blocking_js_1 = require("../trust/blocking.js");
const policy_js_1 = require("../trust-safety/policy.js");
const options = { region: 'us-central1', enforceAppCheck: app_check_js_1.enforceAppCheck };
const idPattern = /^[a-f0-9]{64}$/;
const idempotencyPattern = /^[A-Za-z0-9_-]{16,128}$/;
const messageMaxLength = 2000;
const pageSize = 20;
const maxMessagesPerMinute = 20;
const rateWindowMs = 60_000;
const minTimestampSeconds = -62_135_596_800;
const maxTimestampSeconds = 253_402_300_799;
const cursorTokenPattern = /^[A-Za-z0-9_-]{43}$/;
const cursorLifetimeMs = 15 * 60 * 1000;
const maxActiveConversationCursors = 100;
const allowedReactionEmojis = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const replyPreviewMaxLength = 120;
exports.openConversation = (0, https_1.onCall)(options, (request) => getOrCreateConversation(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.sendConversationMessage = (0, https_1.onCall)(options, (request) => sendMessage(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.listConversations = (0, https_1.onCall)(options, (request) => listParticipantConversations(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.markConversationRead = (0, https_1.onCall)(options, (request) => markRead(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.reactToConversationMessage = (0, https_1.onCall)(options, (request) => toggleMessageReaction(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.deleteConversationMessage = (0, https_1.onCall)(options, (request) => deleteMessage(request, (0, firestore_db_js_1.getTargetFirestore)()));
function inputObject(data, fields) {
    if (!data || typeof data !== 'object' || Array.isArray(data)
        || Object.keys(data).some((key) => !fields.includes(key))) {
        throw new https_1.HttpsError('invalid-argument', 'The conversation request is invalid.');
    }
    return data;
}
function caller(request) {
    const uid = request.auth?.uid;
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to access conversations.');
    if (request.auth?.token.email_verified !== true) {
        throw new https_1.HttpsError('failed-precondition', 'Verify your email before accessing conversations.');
    }
    return uid;
}
function assertRequestParticipants(data, requestId) {
    if (!data
        || data['requestId'] !== requestId
        || typeof data['listingId'] !== 'string'
        || typeof data['hostUid'] !== 'string'
        || typeof data['travellerUid'] !== 'string'
        || data['hostUid'] === data['travellerUid']) {
        throw new https_1.HttpsError('failed-precondition', 'The hosting request cannot be used for messaging.');
    }
    return {
        listingId: data['listingId'],
        hostUid: data['hostUid'],
        travellerUid: data['travellerUid'],
    };
}
function eligibleHost(hostUid, host, consent, lock) {
    const consentData = consent.data();
    const lockData = lock.data();
    return host.data()?.['accountStatus'] === 'active'
        && consentData?.['uid'] === hostUid
        && consentData['consentState'] === 'accepted'
        && consentData['termsVersion'] === host_participation_js_1.HOST_PARTICIPATION_TERMS_VERSION
        && consentData['termsDigest'] === host_participation_js_1.HOST_PARTICIPATION_TERMS_DIGEST
        && typeof consentData['eventId'] === 'string'
        && idPattern.test(consentData['eventId'])
        && (!lockData || (lockData['leaseExpiresAt'] instanceof firestore_1.Timestamp
            && lockData['leaseExpiresAt'].toMillis() <= Date.now()));
}
function eligibleTraveller(traveller) {
    return traveller.data()?.['accountStatus'] === 'active';
}
function eligibleParticipants(hostUid, host, traveller, consent, lock) {
    return eligibleTraveller(traveller) && eligibleHost(hostUid, host, consent, lock);
}
function validConversation(data, requestId, listingId, hostUid, travellerUid) {
    return data?.['requestId'] === requestId
        && data['conversationId'] === requestId
        && data['listingId'] === listingId
        && data['hostUid'] === hostUid
        && data['travellerUid'] === travellerUid
        && Array.isArray(data['participantUids'])
        && data['participantUids'].length === 2
        && data['participantUids'][0] === hostUid
        && data['participantUids'][1] === travellerUid;
}
async function canExportConversation(tx, db, uid, conversationId) {
    if (!idPattern.test(conversationId))
        return false;
    const [conversation, stay] = await Promise.all([
        tx.get(db.doc(`conversations/${conversationId}`)),
        tx.get(db.doc(`hostingRequests/${conversationId}`)),
    ]);
    const data = conversation.data();
    const request = stay.data();
    const hostUid = request?.['hostUid'];
    const travellerUid = request?.['travellerUid'];
    const listingId = request?.['listingId'];
    if (request?.['requestId'] !== conversationId
        || typeof hostUid !== 'string' || typeof travellerUid !== 'string'
        || hostUid === travellerUid || typeof listingId !== 'string'
        || (uid !== hostUid && uid !== travellerUid)
        || !validConversation(data, conversationId, listingId, hostUid, travellerUid))
        return false;
    const [host, traveller, consent, lock] = await Promise.all([
        tx.get(db.doc(`users/${hostUid}`)),
        tx.get(db.doc(`users/${travellerUid}`)),
        tx.get(db.doc(`hostPrivate/${hostUid}`)),
        tx.get(db.doc(`hostPrivate/${hostUid}/listingLifecycleState/current`)),
    ]);
    if (!eligibleParticipants(hostUid, host, traveller, consent, lock))
        return false;
    try {
        await Promise.all([
            (0, policy_js_1.assertEligible)(tx, db, hostUid, 'MESSAGING'),
            (0, policy_js_1.assertEligible)(tx, db, travellerUid, 'MESSAGING'),
        ]);
    }
    catch (error) {
        if (error instanceof https_1.HttpsError && error.code === 'failed-precondition')
            return false;
        throw error;
    }
    return true;
}
async function resolveConversationCursor(value, uid, db) {
    if (value === null || value === undefined)
        return null;
    if (typeof value !== 'string' || !cursorTokenPattern.test(value)) {
        throw new https_1.HttpsError('invalid-argument', 'The conversation cursor is invalid.');
    }
    const stateRef = conversationCursorRef(db, uid);
    const snapshot = await stateRef.get();
    const state = snapshot.data();
    const cursors = state?.['cursors'];
    const found = state?.['token'] === value ? state : isRecord(cursors)
        ? cursors[value]
        : undefined;
    const cursor = isRecord(found) ? found : undefined;
    const updatedAt = cursor?.['updatedAt'];
    const conversationId = cursor?.['conversationId'];
    const expiresAt = cursor?.['expiresAt'];
    if (!snapshot.exists || !state
        || state['uid'] !== uid
        || !cursor
        || !(updatedAt instanceof firestore_1.Timestamp)
        || typeof conversationId !== 'string'
        || !idPattern.test(conversationId)
        || !(expiresAt instanceof firestore_1.Timestamp)
        || expiresAt.toMillis() <= Date.now()
        || updatedAt.seconds < minTimestampSeconds
        || updatedAt.seconds > maxTimestampSeconds
        || !Number.isInteger(updatedAt.nanoseconds)
        || updatedAt.nanoseconds < 0
        || updatedAt.nanoseconds > 999_999_999) {
        throw new https_1.HttpsError('invalid-argument', 'The conversation cursor is invalid.');
    }
    return {
        seconds: updatedAt.seconds,
        nanoseconds: updatedAt.nanoseconds,
        conversationId,
    };
}
function conversationCursorRef(db, uid) {
    const ownerId = (0, node_crypto_1.createHash)('sha256').update(uid).digest('hex');
    return db.doc(`conversationListCursors/${ownerId}`);
}
function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
async function storeConversationCursor(db, uid, updatedAt, conversationId) {
    const token = (0, node_crypto_1.randomBytes)(32).toString('base64url');
    const ref = conversationCursorRef(db, uid);
    await db.runTransaction(async (tx) => {
        const snapshot = await tx.get(ref);
        const state = snapshot.data();
        const existing = isRecord(state?.['cursors'])
            ? state['cursors']
            : typeof state?.['token'] === 'string'
                ? { [state['token']]: state }
                : undefined;
        if (snapshot.exists && (state?.['uid'] !== uid || !isRecord(existing))) {
            throw new https_1.HttpsError('failed-precondition', 'Conversation cursor state requires attention.');
        }
        const now = Date.now();
        const active = {};
        for (const [key, value] of Object.entries(existing ?? {})) {
            if (!cursorTokenPattern.test(key) || !isRecord(value) || !(value['expiresAt'] instanceof firestore_1.Timestamp)
                || !(value['updatedAt'] instanceof firestore_1.Timestamp)
                || typeof value['conversationId'] !== 'string' || !idPattern.test(value['conversationId'])) {
                throw new https_1.HttpsError('failed-precondition', 'Conversation cursor state requires attention.');
            }
            if (value['expiresAt'].toMillis() > now) {
                active[key] = {
                    updatedAt: value['updatedAt'],
                    conversationId: value['conversationId'],
                    expiresAt: value['expiresAt'],
                };
            }
        }
        if (Object.keys(active).length >= maxActiveConversationCursors) {
            throw new https_1.HttpsError('resource-exhausted', 'Too many active conversation cursors. Please try again later.');
        }
        active[token] = {
            updatedAt,
            conversationId,
            expiresAt: firestore_1.Timestamp.fromMillis(now + cursorLifetimeMs),
        };
        tx.set(ref, { uid, cursors: active });
    });
    return token;
}
function newConversation(requestId, listingId, hostUid, travellerUid) {
    return {
        conversationId: requestId,
        requestId,
        listingId,
        hostUid,
        travellerUid,
        participantUids: [hostUid, travellerUid],
        unreadByUid: { [hostUid]: 0, [travellerUid]: 0 },
        lastMessageAt: null,
        lastMessageSenderUid: null,
        createdAt: firestore_1.FieldValue.serverTimestamp(),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    };
}
async function getOrCreateConversation(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['requestId']);
    const requestId = input['requestId'];
    if (typeof requestId !== 'string' || !idPattern.test(requestId)) {
        throw new https_1.HttpsError('invalid-argument', 'The request ID is invalid.');
    }
    const requestRef = db.doc(`hostingRequests/${requestId}`);
    const conversationRef = db.doc(`conversations/${requestId}`);
    const [requestSnapshot, conversationSnapshot, host, traveller, viewerBlockedOther] = await db.runTransaction(async (tx) => {
        const requestDoc = await tx.get(requestRef);
        const participants = assertRequestParticipants(requestDoc.data(), requestId);
        if (uid !== participants.hostUid && uid !== participants.travellerUid) {
            throw new https_1.HttpsError('not-found', 'This conversation could not be found.');
        }
        const [conversationDoc, hostDoc, travellerDoc, consentDoc, lockDoc, actorDoc] = await Promise.all([
            tx.get(conversationRef),
            tx.get(db.doc(`users/${participants.hostUid}`)),
            tx.get(db.doc(`users/${participants.travellerUid}`)),
            tx.get(db.doc(`hostPrivate/${participants.hostUid}`)),
            tx.get(db.doc(`hostPrivate/${participants.hostUid}/listingLifecycleState/current`)),
            tx.get(db.doc(`users/${uid}`)),
        ]);
        if (!eligibleParticipants(participants.hostUid, hostDoc, travellerDoc, consentDoc, lockDoc)
            || !eligibleTraveller(actorDoc)) {
            throw new https_1.HttpsError('failed-precondition', 'The conversation participants are not currently eligible.');
        }
        await Promise.all([
            (0, policy_js_1.assertEligible)(tx, db, participants.hostUid, 'MESSAGING'),
            (0, policy_js_1.assertEligible)(tx, db, participants.travellerUid, 'MESSAGING'),
        ]);
        const relationship = await (0, blocking_js_1.readBlockRelationship)(tx, db, uid, uid === participants.hostUid ? participants.travellerUid : participants.hostUid);
        if (conversationDoc.exists) {
            if (!validConversation(conversationDoc.data(), requestId, participants.listingId, participants.hostUid, participants.travellerUid)) {
                throw new https_1.HttpsError('failed-precondition', 'The conversation requires attention.');
            }
        }
        else {
            if (relationship.blocked) {
                throw new https_1.HttpsError('failed-precondition', 'This interaction is unavailable.');
            }
            if (requestDoc.data()?.['status'] !== 'accepted') {
                throw new https_1.HttpsError('failed-precondition', 'Messaging is available only for accepted stays.');
            }
            tx.create(conversationRef, newConversation(requestId, participants.listingId, participants.hostUid, participants.travellerUid));
        }
        return [requestDoc, conversationDoc, hostDoc, travellerDoc, relationship.firstBlockedSecond];
    });
    const participants = assertRequestParticipants(requestSnapshot.data(), requestId);
    return {
        conversationId: requestId,
        requestId,
        listingId: participants.listingId,
        status: requestSnapshot.data()?.['status'],
        viewerHasBlockedOther: viewerBlockedOther,
        otherParticipantName: (() => {
            const profile = uid === participants.hostUid ? traveller.data() : host.data();
            const name = profile?.['displayName'];
            return typeof name === 'string' && name.trim() && (0, public_listings_js_1.isSafePublicText)(name) ? name : 'Openstay member';
        })(),
        created: !conversationSnapshot.exists,
    };
}
function normalizeMessage(value) {
    if (typeof value !== 'string') {
        throw new https_1.HttpsError('invalid-argument', 'Enter a message of up to 2,000 characters.');
    }
    const normalized = value.normalize('NFKC').replace(/\r\n?/g, '\n').trim();
    if (!normalized || normalized.length > messageMaxLength
        || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(normalized)
        || !(0, public_listings_js_1.isSafePublicText)(normalized)) {
        throw new https_1.HttpsError('invalid-argument', 'Enter a message of up to 2,000 characters without contact details or exact addresses.');
    }
    return normalized;
}
function validMessageId(value) {
    return typeof value === 'string' && value.length >= 1 && value.length <= 128 && !value.includes('/');
}
function buildReplySnippet(text) {
    const collapsed = text.replace(/\s+/g, ' ').trim();
    if (collapsed.length <= replyPreviewMaxLength)
        return collapsed;
    return `${collapsed.slice(0, replyPreviewMaxLength - 1).trimEnd()}…`;
}
function normalizeReactionBuckets(raw, allowedParticipants) {
    if (!isRecord(raw))
        return {};
    const result = {};
    for (const emoji of allowedReactionEmojis) {
        const entries = raw[emoji];
        if (!Array.isArray(entries))
            continue;
        const filtered = [...new Set(entries.filter((entry) => typeof entry === 'string' && allowedParticipants.has(entry)))];
        if (filtered.length > 0) {
            result[emoji] = filtered;
        }
    }
    return result;
}
async function sendMessage(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['requestId', 'text', 'idempotencyKey', 'replyToMessageId']);
    const requestId = input['requestId'];
    const idempotencyKey = input['idempotencyKey'];
    const rawReplyTo = input['replyToMessageId'];
    const replyToMessageId = rawReplyTo === undefined || rawReplyTo === null ? null : rawReplyTo;
    const text = normalizeMessage(input['text']);
    if (typeof requestId !== 'string' || !idPattern.test(requestId)
        || typeof idempotencyKey !== 'string' || !idempotencyPattern.test(idempotencyKey)) {
        throw new https_1.HttpsError('invalid-argument', 'The message request is invalid.');
    }
    if (replyToMessageId !== null && !validMessageId(replyToMessageId)) {
        throw new https_1.HttpsError('invalid-argument', 'The replied message reference is invalid.');
    }
    const requestRef = db.doc(`hostingRequests/${requestId}`);
    const conversationRef = db.doc(`conversations/${requestId}`);
    const [messageId, rateLimitId] = [
        (0, node_crypto_1.createHash)('sha256').update(`${requestId}\0${uid}\0${idempotencyKey}`).digest('hex'),
        (0, node_crypto_1.createHash)('sha256').update(`${requestId}\0${uid}`).digest('hex'),
    ];
    const messageRef = conversationRef.collection('messages').doc(messageId);
    const replyTargetRef = replyToMessageId ? conversationRef.collection('messages').doc(replyToMessageId) : null;
    const rateRef = db.doc(`conversationRateLimits/${rateLimitId}`);
    await db.runTransaction(async (tx) => {
        const requestDoc = await tx.get(requestRef);
        const participants = assertRequestParticipants(requestDoc.data(), requestId);
        if (uid !== participants.hostUid && uid !== participants.travellerUid) {
            throw new https_1.HttpsError('not-found', 'This conversation could not be found.');
        }
        if (requestDoc.data()?.['status'] !== 'accepted') {
            throw new https_1.HttpsError('failed-precondition', 'Messages cannot be sent unless the stay is accepted.');
        }
        const recipientUid = uid === participants.hostUid ? participants.travellerUid : participants.hostUid;
        const [conversationDoc, sender, host, traveller, consent, lock, existingMessage, rate, replyTargetDoc] = await Promise.all([
            tx.get(conversationRef),
            tx.get(db.doc(`users/${uid}`)),
            tx.get(db.doc(`users/${participants.hostUid}`)),
            tx.get(db.doc(`users/${participants.travellerUid}`)),
            tx.get(db.doc(`hostPrivate/${participants.hostUid}`)),
            tx.get(db.doc(`hostPrivate/${participants.hostUid}/listingLifecycleState/current`)),
            tx.get(messageRef),
            tx.get(rateRef),
            replyTargetRef ? tx.get(replyTargetRef) : Promise.resolve(null),
        ]);
        const conversation = conversationDoc.data();
        if (!conversationDoc.exists || !validConversation(conversation, requestId, participants.listingId, participants.hostUid, participants.travellerUid)) {
            throw new https_1.HttpsError('failed-precondition', 'The conversation is not available.');
        }
        if (!eligibleTraveller(sender)
            || !eligibleParticipants(participants.hostUid, host, traveller, consent, lock)) {
            throw new https_1.HttpsError('failed-precondition', 'The conversation participants are not currently eligible.');
        }
        await Promise.all([
            (0, policy_js_1.assertEligible)(tx, db, participants.hostUid, 'MESSAGING'),
            (0, policy_js_1.assertEligible)(tx, db, participants.travellerUid, 'MESSAGING'),
        ]);
        if (existingMessage.exists) {
            const existing = existingMessage.data();
            const existingReply = isRecord(existing?.['replyTo']) && typeof existing['replyTo']['messageId'] === 'string'
                ? existing['replyTo']['messageId']
                : null;
            if (existing?.['senderUid'] !== uid || existing['text'] !== text
                || existing['conversationId'] !== requestId
                || existingReply !== replyToMessageId) {
                throw new https_1.HttpsError('already-exists', 'This message submission key has already been used.');
            }
            return;
        }
        if ((await (0, blocking_js_1.readBlockRelationship)(tx, db, uid, recipientUid)).blocked) {
            throw new https_1.HttpsError('failed-precondition', 'This interaction is unavailable.');
        }
        let replyTo;
        if (replyToMessageId) {
            const targetData = replyTargetDoc?.data();
            if (!replyTargetDoc?.exists
                || !targetData
                || targetData['conversationId'] !== requestId
                || typeof targetData['senderUid'] !== 'string'
                || targetData['deletedAt'] instanceof firestore_1.Timestamp
                || typeof targetData['text'] !== 'string'
                || !targetData['text'].trim()) {
                throw new https_1.HttpsError('failed-precondition', 'The message you are replying to is no longer available.');
            }
            replyTo = {
                messageId: replyToMessageId,
                senderUid: targetData['senderUid'],
                text: buildReplySnippet(targetData['text']),
            };
        }
        const now = firestore_1.Timestamp.now();
        const rateData = rate.data();
        const previousWindow = rateData?.['windowStartedAt'];
        const inWindow = previousWindow instanceof firestore_1.Timestamp
            && now.toMillis() - previousWindow.toMillis() < rateWindowMs;
        const count = inWindow && Number.isInteger(rateData?.['count']) ? rateData?.['count'] : 0;
        if (count >= maxMessagesPerMinute) {
            throw new https_1.HttpsError('resource-exhausted', 'Too many messages. Please try again later.');
        }
        const unreadByUid = conversation?.['unreadByUid'];
        if (!unreadByUid || typeof unreadByUid !== 'object'
            || !Number.isInteger(unreadByUid[recipientUid]) || unreadByUid[recipientUid] < 0) {
            throw new https_1.HttpsError('failed-precondition', 'The conversation requires attention.');
        }
        tx.create(messageRef, {
            conversationId: requestId,
            senderUid: uid,
            text,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            ...(replyTo ? { replyTo } : {}),
        });
        tx.update(conversationRef, {
            unreadByUid: { ...unreadByUid, [recipientUid]: unreadByUid[recipientUid] + 1 },
            lastMessageAt: firestore_1.FieldValue.serverTimestamp(),
            lastMessageSenderUid: uid,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        tx.set(rateRef, {
            windowStartedAt: inWindow ? previousWindow : now,
            count: count + 1,
        });
    });
    return { messageId, conversationId: requestId };
}
async function toggleMessageReaction(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['requestId', 'messageId', 'emoji']);
    const requestId = input['requestId'];
    const messageId = input['messageId'];
    const emoji = input['emoji'];
    if (typeof requestId !== 'string' || !idPattern.test(requestId)
        || !validMessageId(messageId)
        || typeof emoji !== 'string'
        || !allowedReactionEmojis.includes(emoji)) {
        throw new https_1.HttpsError('invalid-argument', 'The reaction request is invalid.');
    }
    const requestRef = db.doc(`hostingRequests/${requestId}`);
    const conversationRef = db.doc(`conversations/${requestId}`);
    const messageRef = conversationRef.collection('messages').doc(messageId);
    const reactions = await db.runTransaction(async (tx) => {
        const requestDoc = await tx.get(requestRef);
        const participants = assertRequestParticipants(requestDoc.data(), requestId);
        if (uid !== participants.hostUid && uid !== participants.travellerUid) {
            throw new https_1.HttpsError('not-found', 'This conversation could not be found.');
        }
        if (requestDoc.data()?.['status'] !== 'accepted') {
            throw new https_1.HttpsError('failed-precondition', 'Reactions are unavailable because this stay is no longer accepted.');
        }
        const recipientUid = uid === participants.hostUid ? participants.travellerUid : participants.hostUid;
        const [conversationDoc, actorDoc, host, traveller, consent, lock, messageDoc] = await Promise.all([
            tx.get(conversationRef),
            tx.get(db.doc(`users/${uid}`)),
            tx.get(db.doc(`users/${participants.hostUid}`)),
            tx.get(db.doc(`users/${participants.travellerUid}`)),
            tx.get(db.doc(`hostPrivate/${participants.hostUid}`)),
            tx.get(db.doc(`hostPrivate/${participants.hostUid}/listingLifecycleState/current`)),
            tx.get(messageRef),
        ]);
        if (!conversationDoc.exists || !validConversation(conversationDoc.data(), requestId, participants.listingId, participants.hostUid, participants.travellerUid)) {
            throw new https_1.HttpsError('failed-precondition', 'The conversation is not available.');
        }
        if (!eligibleTraveller(actorDoc)
            || !eligibleParticipants(participants.hostUid, host, traveller, consent, lock)) {
            throw new https_1.HttpsError('failed-precondition', 'The conversation participants are not currently eligible.');
        }
        await Promise.all([
            (0, policy_js_1.assertEligible)(tx, db, participants.hostUid, 'MESSAGING'),
            (0, policy_js_1.assertEligible)(tx, db, participants.travellerUid, 'MESSAGING'),
        ]);
        if ((await (0, blocking_js_1.readBlockRelationship)(tx, db, uid, recipientUid)).blocked) {
            throw new https_1.HttpsError('failed-precondition', 'This interaction is unavailable.');
        }
        const messageData = messageDoc.data();
        if (!messageDoc.exists || !messageData || messageData['conversationId'] !== requestId) {
            throw new https_1.HttpsError('not-found', 'This message could not be found.');
        }
        if (messageData['deletedAt'] instanceof firestore_1.Timestamp) {
            throw new https_1.HttpsError('failed-precondition', 'Cannot react to a deleted message.');
        }
        const allowedParticipants = new Set([participants.hostUid, participants.travellerUid]);
        const nextReactions = normalizeReactionBuckets(messageData['reactions'], allowedParticipants);
        const existing = nextReactions[emoji] ?? [];
        if (existing.includes(uid)) {
            const filtered = existing.filter((entry) => entry !== uid);
            if (filtered.length > 0) {
                nextReactions[emoji] = filtered;
            }
            else {
                delete nextReactions[emoji];
            }
        }
        else {
            nextReactions[emoji] = [...existing, uid];
        }
        tx.update(messageRef, {
            reactions: Object.keys(nextReactions).length > 0 ? nextReactions : firestore_1.FieldValue.delete(),
        });
        return nextReactions;
    });
    return { conversationId: requestId, messageId, reactions };
}
async function deleteMessage(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['requestId', 'messageId']);
    const requestId = input['requestId'];
    const messageId = input['messageId'];
    if (typeof requestId !== 'string' || !idPattern.test(requestId) || !validMessageId(messageId)) {
        throw new https_1.HttpsError('invalid-argument', 'The message delete request is invalid.');
    }
    const requestRef = db.doc(`hostingRequests/${requestId}`);
    const conversationRef = db.doc(`conversations/${requestId}`);
    const messageRef = conversationRef.collection('messages').doc(messageId);
    await db.runTransaction(async (tx) => {
        const requestDoc = await tx.get(requestRef);
        const participants = assertRequestParticipants(requestDoc.data(), requestId);
        if (uid !== participants.hostUid && uid !== participants.travellerUid) {
            throw new https_1.HttpsError('not-found', 'This conversation could not be found.');
        }
        const [conversationDoc, actorDoc, host, traveller, consent, lock, messageDoc] = await Promise.all([
            tx.get(conversationRef),
            tx.get(db.doc(`users/${uid}`)),
            tx.get(db.doc(`users/${participants.hostUid}`)),
            tx.get(db.doc(`users/${participants.travellerUid}`)),
            tx.get(db.doc(`hostPrivate/${participants.hostUid}`)),
            tx.get(db.doc(`hostPrivate/${participants.hostUid}/listingLifecycleState/current`)),
            tx.get(messageRef),
        ]);
        if (!conversationDoc.exists || !validConversation(conversationDoc.data(), requestId, participants.listingId, participants.hostUid, participants.travellerUid)) {
            throw new https_1.HttpsError('failed-precondition', 'The conversation is not available.');
        }
        if (!eligibleTraveller(actorDoc)
            || !eligibleParticipants(participants.hostUid, host, traveller, consent, lock)) {
            throw new https_1.HttpsError('failed-precondition', 'The conversation participants are not currently eligible.');
        }
        await Promise.all([
            (0, policy_js_1.assertEligible)(tx, db, participants.hostUid, 'MESSAGING'),
            (0, policy_js_1.assertEligible)(tx, db, participants.travellerUid, 'MESSAGING'),
        ]);
        const messageData = messageDoc.data();
        if (!messageDoc.exists || !messageData || messageData['conversationId'] !== requestId) {
            throw new https_1.HttpsError('not-found', 'This message could not be found.');
        }
        if (messageData['senderUid'] !== uid) {
            throw new https_1.HttpsError('permission-denied', 'You can only delete your own messages.');
        }
        if (messageData['deletedAt'] instanceof firestore_1.Timestamp) {
            return;
        }
        tx.update(messageRef, {
            text: '',
            reactions: firestore_1.FieldValue.delete(),
            deletedAt: firestore_1.FieldValue.serverTimestamp(),
            deletedByUid: uid,
        });
    });
    return { deleted: true, conversationId: requestId, messageId };
}
async function listParticipantConversations(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['cursor']);
    const cursor = await resolveConversationCursor(input['cursor'], uid, db);
    const actor = await db.doc(`users/${uid}`).get();
    await (0, policy_js_1.assertEligibleOutsideTransaction)(db, uid, 'MESSAGING');
    if (!eligibleTraveller(actor)) {
        throw new https_1.HttpsError('failed-precondition', 'Your account cannot access conversations.');
    }
    let query = db.collection('conversations')
        .where('participantUids', 'array-contains', uid)
        .orderBy('updatedAt', 'desc')
        .orderBy(firestore_1.FieldPath.documentId(), 'desc')
        .limit(pageSize + 1);
    if (cursor) {
        query = query.startAfter(new firestore_1.Timestamp(cursor.seconds, cursor.nanoseconds), cursor.conversationId);
    }
    const snapshot = await query.get();
    const docs = snapshot.docs.slice(0, pageSize);
    const relatedUids = [...new Set(docs.map((doc) => {
            const data = doc.data();
            const hostUid = data['hostUid'];
            const travellerUid = data['travellerUid'];
            if (data['requestId'] !== doc.id
                || data['conversationId'] !== doc.id
                || typeof data['listingId'] !== 'string'
                || typeof hostUid !== 'string'
                || typeof travellerUid !== 'string'
                || !validConversation(data, doc.id, data['listingId'], hostUid, travellerUid)
                || (hostUid !== uid && travellerUid !== uid)) {
                throw new https_1.HttpsError('failed-precondition', 'The conversation requires attention.');
            }
            return hostUid === uid ? travellerUid : hostUid;
        }))];
    const [relatedProfiles, relatedRestrictions] = relatedUids.length
        ? await Promise.all([
            db.getAll(...relatedUids.map((relatedUid) => db.doc(`users/${relatedUid}`))),
            db.getAll(...relatedUids.map((relatedUid) => db.doc(`userRestrictions/${relatedUid}`))),
        ])
        : [[], []];
    const profiles = new Map([actor, ...relatedProfiles].map((profile) => [profile.id, profile]));
    const restrictions = new Map(relatedUids.map((relatedUid, index) => [
        relatedUid,
        relatedRestrictions[index],
    ]));
    const hostUids = [...new Set(docs.map((doc) => doc.data()['hostUid']))];
    const [consentDocs, lockDocs] = hostUids.length
        ? await Promise.all([
            db.getAll(...hostUids.map((hostUid) => db.doc(`hostPrivate/${hostUid}`))),
            db.getAll(...hostUids.map((hostUid) => db.doc(`hostPrivate/${hostUid}/listingLifecycleState/current`))),
        ])
        : [[], []];
    const consents = new Map(hostUids.map((hostUid, index) => [hostUid, consentDocs[index]]));
    const locks = new Map(hostUids.map((hostUid, index) => [hostUid, lockDocs[index]]));
    const displayNames = new Map(relatedProfiles.map((profile) => {
        const name = profile.data()?.['displayName'];
        return [profile.id, typeof name === 'string' && name.trim() && (0, public_listings_js_1.isSafePublicText)(name) ? name : 'Openstay member'];
    }));
    const eligibleDocs = docs.filter((doc) => {
        const data = doc.data();
        const hostUid = data['hostUid'];
        const travellerUid = data['travellerUid'];
        const host = profiles.get(hostUid);
        const traveller = profiles.get(travellerUid);
        const consent = consents.get(hostUid);
        const lock = locks.get(hostUid);
        return host && traveller && consent && lock
            && !(0, policy_js_1.summaryHasActiveRestriction)(restrictions.get(hostUid)?.data(), hostUid, 'FULL_ACCOUNT')
            && !(0, policy_js_1.summaryHasActiveRestriction)(restrictions.get(hostUid)?.data(), hostUid, 'MESSAGING')
            && !(0, policy_js_1.summaryHasActiveRestriction)(restrictions.get(travellerUid)?.data(), travellerUid, 'FULL_ACCOUNT')
            && !(0, policy_js_1.summaryHasActiveRestriction)(restrictions.get(travellerUid)?.data(), travellerUid, 'MESSAGING')
            && eligibleParticipants(hostUid, host, traveller, consent, lock);
    });
    const items = eligibleDocs.map((doc) => {
        const data = doc.data();
        const otherUid = data['hostUid'] === uid ? data['travellerUid'] : data['hostUid'];
        const unreadByUid = data['unreadByUid'];
        const lastMessageAt = data['lastMessageAt'];
        if (!(data['updatedAt'] instanceof firestore_1.Timestamp)
            || !unreadByUid || typeof unreadByUid !== 'object' || Array.isArray(unreadByUid)
            || !Number.isInteger(unreadByUid[uid]) || unreadByUid[uid] < 0
            || !(lastMessageAt === null || lastMessageAt instanceof firestore_1.Timestamp)) {
            throw new https_1.HttpsError('failed-precondition', 'The conversation requires attention.');
        }
        return {
            conversationId: doc.id,
            requestId: data['requestId'],
            listingId: data['listingId'],
            otherParticipantName: displayNames.get(otherUid) ?? 'Openstay member',
            lastMessageAt: lastMessageAt instanceof firestore_1.Timestamp ? lastMessageAt.toDate().toISOString() : null,
            unreadCount: unreadByUid[uid],
        };
    });
    const last = docs[docs.length - 1];
    const lastUpdatedAt = last?.data()['updatedAt'];
    if (snapshot.size > pageSize && last && !(lastUpdatedAt instanceof firestore_1.Timestamp)) {
        throw new https_1.HttpsError('failed-precondition', 'The conversation requires attention.');
    }
    const nextCursor = snapshot.size > pageSize && last && lastUpdatedAt instanceof firestore_1.Timestamp
        ? await storeConversationCursor(db, uid, lastUpdatedAt, last.id)
        : null;
    return {
        items,
        nextCursor,
    };
}
async function markRead(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['requestId']);
    const requestId = input['requestId'];
    if (typeof requestId !== 'string' || !idPattern.test(requestId)) {
        throw new https_1.HttpsError('invalid-argument', 'The request ID is invalid.');
    }
    const conversationRef = db.doc(`conversations/${requestId}`);
    await db.runTransaction(async (tx) => {
        const [conversation, hostingRequest] = await Promise.all([
            tx.get(conversationRef),
            tx.get(db.doc(`hostingRequests/${requestId}`)),
        ]);
        const data = conversation.data();
        const participants = assertRequestParticipants(hostingRequest.data(), requestId);
        if (uid !== participants.hostUid && uid !== participants.travellerUid) {
            throw new https_1.HttpsError('not-found', 'This conversation could not be found.');
        }
        if (!conversation.exists || !data || !validConversation(data, requestId, participants.listingId, participants.hostUid, participants.travellerUid)) {
            throw new https_1.HttpsError('failed-precondition', 'The conversation requires attention.');
        }
        const [host, traveller, consent, lock] = await Promise.all([
            tx.get(db.doc(`users/${participants.hostUid}`)),
            tx.get(db.doc(`users/${participants.travellerUid}`)),
            tx.get(db.doc(`hostPrivate/${participants.hostUid}`)),
            tx.get(db.doc(`hostPrivate/${participants.hostUid}/listingLifecycleState/current`)),
        ]);
        if (!eligibleParticipants(participants.hostUid, host, traveller, consent, lock)) {
            throw new https_1.HttpsError('failed-precondition', 'The conversation participants are not currently eligible.');
        }
        await Promise.all([
            (0, policy_js_1.assertEligible)(tx, db, participants.hostUid, 'MESSAGING'),
            (0, policy_js_1.assertEligible)(tx, db, participants.travellerUid, 'MESSAGING'),
        ]);
        const unreadByUid = data['unreadByUid'];
        if (!unreadByUid || typeof unreadByUid !== 'object'
            || !Number.isInteger(unreadByUid[uid]) || unreadByUid[uid] < 0) {
            throw new https_1.HttpsError('failed-precondition', 'The conversation requires attention.');
        }
        if (unreadByUid[uid] > 0) {
            tx.update(conversationRef, {
                unreadByUid: { ...unreadByUid, [uid]: 0 },
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
        }
    });
    return { read: true };
}
