"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.listBlockedUsers = exports.unblockUser = exports.blockRequestParticipant = exports.blockUser = void 0;
exports.blockReference = blockReference;
exports.readBlockRelationship = readBlockRelationship;
exports.setBlock = setBlock;
exports.setBlockRequestParticipant = setBlockRequestParticipant;
exports.removeBlock = removeBlock;
exports.listBlocks = listBlocks;
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const app_check_js_1 = require("../app-check.js");
const firestore_db_js_1 = require("../firestore-db.js");
const public_listings_js_1 = require("../hosting/public-listings.js");
const options = {
    region: 'us-central1',
    enforceAppCheck: app_check_js_1.enforceAppCheck,
};
const uidPattern = /^[^/]{1,128}$/;
const pageSize = 50;
exports.blockUser = (0, https_1.onCall)(options, (request) => setBlock(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.blockRequestParticipant = (0, https_1.onCall)(options, (request) => setBlockRequestParticipant(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.unblockUser = (0, https_1.onCall)(options, (request) => removeBlock(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.listBlockedUsers = (0, https_1.onCall)(options, (request) => listBlocks(request, (0, firestore_db_js_1.getTargetFirestore)()));
function caller(request) {
    const uid = request.auth?.uid;
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to manage blocked users.');
    if (request.auth?.token.email_verified !== true) {
        throw new https_1.HttpsError('failed-precondition', 'Verify your email before managing blocked users.');
    }
    return uid;
}
function inputObject(data, fields) {
    if (!data || typeof data !== 'object' || Array.isArray(data)
        || Object.keys(data).some((key) => !fields.includes(key))) {
        throw new https_1.HttpsError('invalid-argument', 'The blocked-user request is invalid.');
    }
    return data;
}
function blockReference(db, ownerUid, targetUid) {
    return db.doc(`userBlocks/${ownerUid}/blocked/${targetUid}`);
}
async function readBlockRelationship(transaction, db, firstUid, secondUid) {
    const firstRef = blockReference(db, firstUid, secondUid);
    const secondRef = blockReference(db, secondUid, firstUid);
    const [first, second] = await Promise.all([
        transaction.get(firstRef),
        transaction.get(secondRef),
    ]);
    return {
        blocked: first.exists || second.exists,
        firstBlockedSecond: first.exists,
    };
}
async function setBlock(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['targetUid']);
    const targetUid = input['targetUid'];
    if (typeof targetUid !== 'string' || !uidPattern.test(targetUid)) {
        throw new https_1.HttpsError('invalid-argument', 'The target user is invalid.');
    }
    if (targetUid === uid) {
        throw new https_1.HttpsError('failed-precondition', 'You cannot block your own account.');
    }
    return createBlock(uid, targetUid, db);
}
async function setBlockRequestParticipant(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['requestId']);
    const requestId = input['requestId'];
    if (typeof requestId !== 'string' || !/^[a-f0-9]{64}$/.test(requestId)) {
        throw new https_1.HttpsError('invalid-argument', 'The hosting request ID is invalid.');
    }
    const stay = (await db.doc(`hostingRequests/${requestId}`).get()).data();
    if (!stay || (stay['hostUid'] !== uid && stay['travellerUid'] !== uid)) {
        throw new https_1.HttpsError('not-found', 'This participant could not be found.');
    }
    const targetUid = stay['hostUid'] === uid ? stay['travellerUid'] : stay['hostUid'];
    if (typeof targetUid !== 'string' || !uidPattern.test(targetUid) || targetUid === uid) {
        throw new https_1.HttpsError('failed-precondition', 'The participant record requires attention.');
    }
    return createBlock(uid, targetUid, db);
}
async function createBlock(uid, targetUid, db) {
    const actorRef = db.doc(`users/${uid}`);
    const targetRef = db.doc(`users/${targetUid}`);
    const blockRef = blockReference(db, uid, targetUid);
    await db.runTransaction(async (transaction) => {
        const [actor, target, existing] = await Promise.all([
            transaction.get(actorRef),
            transaction.get(targetRef),
            transaction.get(blockRef),
        ]);
        if (actor.data()?.['accountStatus'] !== 'active') {
            throw new https_1.HttpsError('failed-precondition', 'Your account cannot manage blocked users.');
        }
        if (!target.exists || (target.data()?.['uid'] !== undefined
            && target.data()?.['uid'] !== targetUid)) {
            throw new https_1.HttpsError('not-found', 'This user could not be found.');
        }
        if (existing.exists) {
            const data = existing.data();
            if (data?.['ownerUid'] !== uid || data['blockedUid'] !== targetUid) {
                throw new https_1.HttpsError('failed-precondition', 'The blocked-user record requires attention.');
            }
            return;
        }
        transaction.create(blockRef, {
            ownerUid: uid,
            blockedUid: targetUid,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
        });
    });
    return { blocked: true };
}
async function removeBlock(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['targetUid']);
    const targetUid = input['targetUid'];
    if (typeof targetUid !== 'string' || !uidPattern.test(targetUid) || targetUid === uid) {
        throw new https_1.HttpsError('invalid-argument', 'The target user is invalid.');
    }
    const actorRef = db.doc(`users/${uid}`);
    const blockRef = blockReference(db, uid, targetUid);
    await db.runTransaction(async (transaction) => {
        const [actor, existing] = await Promise.all([
            transaction.get(actorRef),
            transaction.get(blockRef),
        ]);
        if (actor.data()?.['accountStatus'] !== 'active') {
            throw new https_1.HttpsError('failed-precondition', 'Your account cannot manage blocked users.');
        }
        if (!existing.exists)
            return;
        const data = existing.data();
        if (data?.['ownerUid'] !== uid || data['blockedUid'] !== targetUid) {
            throw new https_1.HttpsError('failed-precondition', 'The blocked-user record requires attention.');
        }
        transaction.delete(blockRef);
    });
    return { blocked: false };
}
async function listBlocks(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['cursor']);
    const cursor = input['cursor'];
    if (cursor !== null && cursor !== undefined
        && (typeof cursor !== 'string' || !uidPattern.test(cursor))) {
        throw new https_1.HttpsError('invalid-argument', 'The blocked-user cursor is invalid.');
    }
    if ((await db.doc(`users/${uid}`).get()).data()?.['accountStatus'] !== 'active') {
        throw new https_1.HttpsError('failed-precondition', 'Your account cannot access blocked users.');
    }
    let query = db.collection(`userBlocks/${uid}/blocked`)
        .orderBy(firestore_1.FieldPath.documentId())
        .limit(pageSize + 1);
    if (typeof cursor === 'string')
        query = query.startAfter(cursor);
    const snapshot = await query.get();
    const docs = snapshot.docs.slice(0, pageSize);
    const profiles = docs.length
        ? await db.getAll(...docs.map((doc) => db.doc(`users/${doc.id}`)))
        : [];
    const items = docs.map((doc, index) => {
        const block = doc.data();
        if (block['ownerUid'] !== uid || block['blockedUid'] !== doc.id) {
            throw new https_1.HttpsError('failed-precondition', 'A blocked-user record requires attention.');
        }
        const displayName = profiles[index]?.data()?.['displayName'];
        return {
            uid: doc.id,
            displayName: typeof displayName === 'string'
                && displayName.trim().length > 0
                && displayName.length <= 100
                && (0, public_listings_js_1.isSafePublicText)(displayName)
                ? displayName
                : 'Openstay member',
        };
    });
    return {
        items,
        nextCursor: snapshot.size > pageSize ? docs[docs.length - 1].id : null,
    };
}
