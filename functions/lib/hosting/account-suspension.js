"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.pauseListingsOnAccountSuspension = void 0;
exports.suspendAccount = suspendAccount;
exports.reactivateAccount = reactivateAccount;
exports.pauseListingsForSuspendedAccount = pauseListingsForSuspendedAccount;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const firestore_2 = require("firebase-functions/v2/firestore");
const https_1 = require("firebase-functions/v2/https");
const firestore_db_js_1 = require("../firestore-db.js");
const listing_state_js_1 = require("./listing-state.js");
function suspensionRefs(db, uid) {
    return {
        userRef: db.doc(`users/${uid}`),
        stateRef: db.doc(`hostPrivate/${uid}/listingLifecycleState/suspension`),
    };
}
async function suspendAccount(db, uid, expectedPreviousSuspensionId) {
    const { userRef, stateRef } = suspensionRefs(db, uid);
    const suspensionId = (0, node_crypto_1.randomUUID)();
    await db.runTransaction(async (transaction) => {
        const securityRef = db.doc(`userSecurityState/${uid}`);
        const [user, state, security] = await Promise.all([
            transaction.get(userRef),
            transaction.get(stateRef),
            transaction.get(securityRef),
        ]);
        if (user.data()?.['accountStatus'] === 'suspended') {
            if ((state.data()?.['status'] === 'pending' || state.data()?.['status'] === 'complete')
                && state.data()?.['previousSuspensionId'] === expectedPreviousSuspensionId) {
                const securityData = security.data();
                const cutoff = securityData?.['revokedBefore'];
                const profileCutoff = user.data()?.['sessionRevokedBefore'];
                if (!security.exists || securityData?.['uid'] !== uid
                    || securityData['disabled'] !== true || !(cutoff instanceof firestore_1.Timestamp)
                    || !(profileCutoff instanceof firestore_1.Timestamp)
                    || !cutoff.isEqual(profileCutoff)) {
                    throw new https_1.HttpsError('failed-precondition', 'Account security state requires administrative reconciliation.');
                }
                return;
            }
            throw new https_1.HttpsError('failed-precondition', 'This suspension requires administrative reconciliation.');
        }
        if (user.data()?.['accountStatus'] !== 'active') {
            throw new https_1.HttpsError('failed-precondition', 'Only an active account can be suspended.');
        }
        if (state.exists
            ? state.data()?.['status'] !== 'reactivated'
                || state.data()?.['suspensionId'] !== expectedPreviousSuspensionId
            : expectedPreviousSuspensionId !== null) {
            throw new https_1.HttpsError('failed-precondition', 'The account suspension state has changed.');
        }
        transaction.set(stateRef, {
            suspensionId,
            previousSuspensionId: expectedPreviousSuspensionId,
            status: 'pending',
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        const previousCutoff = security.data()?.['revokedBefore'];
        const previousProfileCutoff = user.data()?.['sessionRevokedBefore'];
        if ((previousCutoff != null && !(previousCutoff instanceof firestore_1.Timestamp))
            || (previousProfileCutoff != null && !(previousProfileCutoff instanceof firestore_1.Timestamp))) {
            throw new https_1.HttpsError('failed-precondition', 'Account security state requires administrative reconciliation.');
        }
        const cutoff = firestore_1.Timestamp.fromMillis(Math.max(Date.now(), previousCutoff instanceof firestore_1.Timestamp ? previousCutoff.toMillis() : 0, previousProfileCutoff instanceof firestore_1.Timestamp ? previousProfileCutoff.toMillis() : 0) + 1);
        transaction.update(userRef, {
            accountStatus: 'suspended',
            sessionRevokedBefore: cutoff,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        transaction.set(securityRef, {
            uid,
            disabled: true,
            revokedBefore: cutoff,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        }, { merge: true });
    });
}
async function reactivateAccount(db, uid, expectedSuspensionId) {
    const { userRef, stateRef } = suspensionRefs(db, uid);
    const securityRef = db.doc(`userSecurityState/${uid}`);
    await db.runTransaction(async (transaction) => {
        const [user, state, security] = await Promise.all([
            transaction.get(userRef),
            transaction.get(stateRef),
            transaction.get(securityRef),
        ]);
        if (user.data()?.['accountStatus'] === 'active'
            && state.data()?.['status'] === 'reactivated'
            && state.data()?.['suspensionId'] === expectedSuspensionId) {
            const securityData = security.data();
            const cutoff = securityData?.['revokedBefore'];
            const profileCutoff = user.data()?.['sessionRevokedBefore'];
            if (!security.exists || securityData?.['uid'] !== uid
                || securityData['disabled'] !== false || !(cutoff instanceof firestore_1.Timestamp)
                || !(profileCutoff instanceof firestore_1.Timestamp)
                || !cutoff.isEqual(profileCutoff)) {
                throw new https_1.HttpsError('failed-precondition', 'Account security state requires administrative reconciliation.');
            }
            return;
        }
        if (user.data()?.['accountStatus'] !== 'suspended'
            || state.data()?.['status'] !== 'complete'
            || state.data()?.['suspensionId'] !== expectedSuspensionId) {
            throw new https_1.HttpsError('failed-precondition', 'Suspension processing must complete before reactivation.');
        }
        const profileCutoff = user.data()?.['sessionRevokedBefore'];
        const securityData = security.data();
        const securityCutoff = securityData?.['revokedBefore'];
        if (!(profileCutoff instanceof firestore_1.Timestamp)
            || !security.exists || !securityData
            || securityData['uid'] !== uid
            || securityData['disabled'] !== true
            || !(securityCutoff instanceof firestore_1.Timestamp)
            || !profileCutoff.isEqual(securityCutoff)) {
            throw new https_1.HttpsError('failed-precondition', 'Account security state requires administrative reconciliation.');
        }
        const revokedBefore = securityCutoff;
        transaction.update(stateRef, { status: 'reactivated', updatedAt: firestore_1.FieldValue.serverTimestamp() });
        transaction.update(userRef, {
            accountStatus: 'active',
            sessionRevokedBefore: revokedBefore,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        transaction.set(securityRef, {
            uid,
            disabled: false,
            revokedBefore,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        }, { merge: true });
    });
}
exports.pauseListingsOnAccountSuspension = (0, firestore_2.onDocumentUpdated)({
    document: 'users/{uid}',
    database: firestore_db_js_1.TARGET_FIRESTORE_DATABASE_ID,
    region: 'us-central1',
    retry: true,
}, async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (before?.['accountStatus'] === 'suspended'
        || after?.['accountStatus'] !== 'suspended') {
        return;
    }
    await pauseListingsForSuspendedAccount((0, firestore_db_js_1.getTargetFirestore)(), event.params.uid);
});
async function pauseListingsForSuspendedAccount(db, uid) {
    const { userRef, stateRef } = suspensionRefs(db, uid);
    const [user, state] = await Promise.all([userRef.get(), stateRef.get()]);
    if (user.data()?.['accountStatus'] !== 'suspended')
        return;
    const suspensionId = state.data()?.['suspensionId'];
    if (state.data()?.['status'] === 'complete')
        return;
    if (state.data()?.['status'] !== 'pending' || typeof suspensionId !== 'string') {
        throw new https_1.HttpsError('failed-precondition', 'This suspension requires administrative reconciliation.');
    }
    await (0, listing_state_js_1.pausePublishedListings)(db, uid, undefined, { userRef, stateRef, suspensionId });
    await db.runTransaction(async (transaction) => {
        const [currentUser, currentState] = await Promise.all([
            transaction.get(userRef),
            transaction.get(stateRef),
        ]);
        if (currentUser.data()?.['accountStatus'] === 'suspended'
            && currentState.data()?.['suspensionId'] === suspensionId
            && currentState.data()?.['status'] === 'pending') {
            transaction.update(stateRef, { status: 'complete', updatedAt: firestore_1.FieldValue.serverTimestamp() });
        }
    });
}
