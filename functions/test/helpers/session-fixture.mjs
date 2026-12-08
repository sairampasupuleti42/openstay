import { createHash } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';

export function testSessionId(uid) {
  return createHash('sha256').update(`test-session:${uid}`).digest('hex');
}

export async function ensureTestSession(db, uid) {
  const sid = testSessionId(uid);
  const nowMs = Date.now();
  const profileRef = db.doc(`users/${uid}`);
  const securityRef = db.doc(`userSecurityState/${uid}`);
  await db.runTransaction(async (transaction) => {
    const [profileSnapshot, securitySnapshot] = await Promise.all([
      transaction.get(profileRef),
      transaction.get(securityRef),
    ]);
    const profileCutoff = profileSnapshot.data()?.['sessionRevokedBefore'];
    const security = securitySnapshot.data();

    if (!securitySnapshot.exists) {
      if (profileSnapshot.exists
          && profileCutoff != null
          && !(profileCutoff instanceof Timestamp)) {
        return;
      }
      const cutoff = profileCutoff instanceof Timestamp
        ? profileCutoff
        : Timestamp.fromMillis(0);
      transaction.create(securityRef, {
        uid,
        disabled: false,
        revokedBefore: cutoff,
        updatedAt: Timestamp.fromMillis(nowMs),
      });
      if (profileSnapshot.exists && profileCutoff == null) {
        transaction.update(profileRef, { sessionRevokedBefore: cutoff });
      }
      return;
    }

    if (profileSnapshot.exists
        && profileCutoff == null
        && security?.['uid'] === uid
        && typeof security['disabled'] === 'boolean'
        && security['revokedBefore'] instanceof Timestamp) {
      transaction.update(profileRef, { sessionRevokedBefore: security['revokedBefore'] });
    }
  });
  await db.doc(`userSessions/${sid}`).set({
    sessionId: sid,
    uid,
    mode: 'browser-session',
    createdAt: Timestamp.fromMillis(nowMs),
    expiresAt: Timestamp.fromMillis(nowMs + 8 * 60 * 60 * 1000),
    revokedAt: null,
  }, { merge: true });
  return sid;
}
