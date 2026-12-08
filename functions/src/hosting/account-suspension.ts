import { randomUUID } from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { getTargetFirestore, TARGET_FIRESTORE_DATABASE_ID } from '../firestore-db.js';
import { pausePublishedListings } from './listing-state.js';

function suspensionRefs(db: FirebaseFirestore.Firestore, uid: string) {
  return {
    userRef: db.doc(`users/${uid}`),
    stateRef: db.doc(`hostPrivate/${uid}/listingLifecycleState/suspension`),
  };
}

export async function suspendAccount(
  db: FirebaseFirestore.Firestore,
  uid: string,
  expectedPreviousSuspensionId: string | null,
): Promise<void> {
  const { userRef, stateRef } = suspensionRefs(db, uid);
  const suspensionId = randomUUID();
  await db.runTransaction(async (transaction) => {
    const securityRef = db.doc(`userSecurityState/${uid}`);
    const [user, state, security] = await Promise.all([
      transaction.get(userRef),
      transaction.get(stateRef),
      transaction.get(securityRef),
    ]);
    if (user.data()?.['accountStatus'] === 'suspended') {
      if (
        (state.data()?.['status'] === 'pending' || state.data()?.['status'] === 'complete')
        && state.data()?.['previousSuspensionId'] === expectedPreviousSuspensionId
      ) {
        const securityData = security.data();
        const cutoff = securityData?.['revokedBefore'];
        const profileCutoff = user.data()?.['sessionRevokedBefore'];
        if (!security.exists || securityData?.['uid'] !== uid
            || securityData['disabled'] !== true || !(cutoff instanceof Timestamp)
            || !(profileCutoff instanceof Timestamp)
            || !cutoff.isEqual(profileCutoff)) {
          throw new HttpsError('failed-precondition', 'Account security state requires administrative reconciliation.');
        }
        return;
      }
      throw new HttpsError('failed-precondition', 'This suspension requires administrative reconciliation.');
    }
    if (user.data()?.['accountStatus'] !== 'active') {
      throw new HttpsError('failed-precondition', 'Only an active account can be suspended.');
    }
    if (
      state.exists
        ? state.data()?.['status'] !== 'reactivated'
          || state.data()?.['suspensionId'] !== expectedPreviousSuspensionId
        : expectedPreviousSuspensionId !== null
    ) {
      throw new HttpsError('failed-precondition', 'The account suspension state has changed.');
    }
    transaction.set(stateRef, {
      suspensionId,
      previousSuspensionId: expectedPreviousSuspensionId,
      status: 'pending',
      updatedAt: FieldValue.serverTimestamp(),
    });
    const previousCutoff = security.data()?.['revokedBefore'];
    const previousProfileCutoff = user.data()?.['sessionRevokedBefore'];
    if ((previousCutoff != null && !(previousCutoff instanceof Timestamp))
        || (previousProfileCutoff != null && !(previousProfileCutoff instanceof Timestamp))) {
      throw new HttpsError('failed-precondition', 'Account security state requires administrative reconciliation.');
    }
    const cutoff = Timestamp.fromMillis(Math.max(
      Date.now(),
      previousCutoff instanceof Timestamp ? previousCutoff.toMillis() : 0,
      previousProfileCutoff instanceof Timestamp ? previousProfileCutoff.toMillis() : 0,
    ) + 1);
    transaction.update(userRef, {
      accountStatus: 'suspended',
      sessionRevokedBefore: cutoff,
      updatedAt: FieldValue.serverTimestamp(),
    });
    transaction.set(securityRef, {
      uid,
      disabled: true,
      revokedBefore: cutoff,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  });
}

export async function reactivateAccount(
  db: FirebaseFirestore.Firestore,
  uid: string,
  expectedSuspensionId: string,
): Promise<void> {
  const { userRef, stateRef } = suspensionRefs(db, uid);
  const securityRef = db.doc(`userSecurityState/${uid}`);
  await db.runTransaction(async (transaction) => {
    const [user, state, security] = await Promise.all([
      transaction.get(userRef),
      transaction.get(stateRef),
      transaction.get(securityRef),
    ]);
    if (
      user.data()?.['accountStatus'] === 'active'
      && state.data()?.['status'] === 'reactivated'
      && state.data()?.['suspensionId'] === expectedSuspensionId
    ) {
      const securityData = security.data();
      const cutoff = securityData?.['revokedBefore'];
      const profileCutoff = user.data()?.['sessionRevokedBefore'];
      if (!security.exists || securityData?.['uid'] !== uid
          || securityData['disabled'] !== false || !(cutoff instanceof Timestamp)
          || !(profileCutoff instanceof Timestamp)
          || !cutoff.isEqual(profileCutoff)) {
        throw new HttpsError('failed-precondition', 'Account security state requires administrative reconciliation.');
      }
      return;
    }
    if (
      user.data()?.['accountStatus'] !== 'suspended'
      || state.data()?.['status'] !== 'complete'
      || state.data()?.['suspensionId'] !== expectedSuspensionId
    ) {
      throw new HttpsError('failed-precondition', 'Suspension processing must complete before reactivation.');
    }
    const profileCutoff = user.data()?.['sessionRevokedBefore'];
    const securityData = security.data();
    const securityCutoff = securityData?.['revokedBefore'];
    if (!(profileCutoff instanceof Timestamp)
        || !security.exists || !securityData
        || securityData['uid'] !== uid
        || securityData['disabled'] !== true
        || !(securityCutoff instanceof Timestamp)
        || !profileCutoff.isEqual(securityCutoff)) {
      throw new HttpsError('failed-precondition', 'Account security state requires administrative reconciliation.');
    }
    const revokedBefore = securityCutoff;
    transaction.update(stateRef, { status: 'reactivated', updatedAt: FieldValue.serverTimestamp() });
    transaction.update(userRef, {
      accountStatus: 'active',
      sessionRevokedBefore: revokedBefore,
      updatedAt: FieldValue.serverTimestamp(),
    });
    transaction.set(securityRef, {
      uid,
      disabled: false,
      revokedBefore,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  });
}

export const pauseListingsOnAccountSuspension = onDocumentUpdated(
  {
    document: 'users/{uid}',
    database: TARGET_FIRESTORE_DATABASE_ID,
    region: 'us-central1',
    retry: true,
  },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (
      before?.['accountStatus'] === 'suspended'
      || after?.['accountStatus'] !== 'suspended'
    ) {
      return;
    }
    await pauseListingsForSuspendedAccount(getTargetFirestore(), event.params.uid);
  },
);

export async function pauseListingsForSuspendedAccount(
  db: FirebaseFirestore.Firestore,
  uid: string,
): Promise<void> {
  const { userRef, stateRef } = suspensionRefs(db, uid);
  const [user, state] = await Promise.all([userRef.get(), stateRef.get()]);
  if (user.data()?.['accountStatus'] !== 'suspended') return;
  const suspensionId = state.data()?.['suspensionId'];
  if (state.data()?.['status'] === 'complete') return;
  if (state.data()?.['status'] !== 'pending' || typeof suspensionId !== 'string') {
    throw new HttpsError('failed-precondition', 'This suspension requires administrative reconciliation.');
  }
  await pausePublishedListings(db, uid, undefined, { userRef, stateRef, suspensionId });
  await db.runTransaction(async (transaction) => {
    const [currentUser, currentState] = await Promise.all([
      transaction.get(userRef),
      transaction.get(stateRef),
    ]);
    if (
      currentUser.data()?.['accountStatus'] === 'suspended'
      && currentState.data()?.['suspensionId'] === suspensionId
      && currentState.data()?.['status'] === 'pending'
    ) {
      transaction.update(stateRef, { status: 'complete', updatedAt: FieldValue.serverTimestamp() });
    }
  });
}
