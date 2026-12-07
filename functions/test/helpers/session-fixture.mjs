import { createHash } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';

export function testSessionId(uid) {
  return createHash('sha256').update(`test-session:${uid}`).digest('hex');
}

export async function ensureTestSession(db, uid) {
  const sid = testSessionId(uid);
  const nowMs = Date.now();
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
