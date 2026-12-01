"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.pausePublishedListings = pausePublishedListings;
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const LISTING_PAUSE_PAGE_SIZE = 200;
const WITHDRAWAL_LEASE_MS = 60_000;
async function pausePublishedListings(db, uid, lock, suspension) {
    let cursor;
    while (true) {
        const page = await db.runTransaction(async (transaction) => {
            const lockSnapshot = lock ? await transaction.get(lock.ref) : null;
            if (suspension) {
                const [user, state] = await Promise.all([
                    transaction.get(suspension.userRef),
                    transaction.get(suspension.stateRef),
                ]);
                if (user.data()?.['accountStatus'] !== 'suspended'
                    || state.data()?.['suspensionId'] !== suspension.suspensionId
                    || state.data()?.['status'] !== 'pending')
                    return null;
            }
            if (lock) {
                const lockData = lockSnapshot?.data();
                if (!lockSnapshot?.exists
                    || lockData?.['requestId'] !== lock.requestId
                    || lockData?.['workerId'] !== lock.workerId
                    || !(lockData['leaseExpiresAt'] instanceof firestore_1.Timestamp)
                    || lockData['leaseExpiresAt'].toMillis() <= firestore_1.Timestamp.now().toMillis()) {
                    throw new https_1.HttpsError('failed-precondition', 'The host participation change is no longer current. Retry the request.', { reason: 'stale-withdrawal-lock' });
                }
            }
            let pageQuery = db.collection('listings')
                .where('hostUid', '==', uid)
                .orderBy(firestore_1.FieldPath.documentId())
                .limit(LISTING_PAUSE_PAGE_SIZE);
            if (cursor)
                pageQuery = pageQuery.startAfter(cursor);
            const listings = await transaction.get(pageQuery);
            if (lock) {
                transaction.update(lock.ref, {
                    leaseExpiresAt: firestore_1.Timestamp.fromMillis(firestore_1.Timestamp.now().toMillis() + WITHDRAWAL_LEASE_MS),
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
            }
            for (const listing of listings.docs) {
                if (listing.data()['status'] === 'published') {
                    transaction.update(listing.ref, {
                        status: 'paused',
                        pausedAt: firestore_1.FieldValue.serverTimestamp(),
                        updatedAt: firestore_1.FieldValue.serverTimestamp(),
                    });
                }
            }
            return listings;
        });
        if (!page || page.empty)
            return;
        cursor = page.docs[page.docs.length - 1];
        if (page.size < LISTING_PAUSE_PAGE_SIZE)
            return;
    }
}
