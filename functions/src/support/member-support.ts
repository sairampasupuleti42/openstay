import { createHash } from 'node:crypto';
import { FieldPath, Timestamp } from 'firebase-admin/firestore';
import { CallableRequest, HttpsError, onCall } from 'firebase-functions/v2/https';
import { enforceAppCheck } from '../app-check.js';
import { getTargetFirestore } from '../firestore-db.js';

const callableOptions = { region: 'us-central1', enforceAppCheck };
const idPattern = /^[a-f0-9]{64}$/;
const idempotencyPattern = /^[A-Za-z0-9_-]{16,128}$/;
const pageSize = 25;
const messageMaxLength = 4000;

export const submitMemberSupportRequest = onCall(callableOptions, (request) =>
  submitRequest(request, getTargetFirestore()));
export const listMyMemberSupportRequests = onCall(callableOptions, (request) =>
  listMyRequests(request, getTargetFirestore()));

function caller(request: CallableRequest<unknown>): string {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to contact support.');
  if (request.auth?.token.email_verified !== true) {
    throw new HttpsError('failed-precondition', 'Verify your email before contacting support.');
  }
  return uid;
}

function inputObject(data: unknown, fields: string[]): Record<string, unknown> {
  if (!data || typeof data !== 'object' || Array.isArray(data)
      || Object.keys(data).some((key) => !fields.includes(key))) {
    throw new HttpsError('invalid-argument', 'The support request is invalid.');
  }
  return data as Record<string, unknown>;
}

export function normalizeSupportMessage(value: unknown): string {
  if (typeof value !== 'string' || value.length > messageMaxLength) {
    throw new HttpsError('invalid-argument', 'Enter a message of up to 4000 characters.');
  }
  const normalized = value.normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
  if (!normalized || normalized.length > messageMaxLength) {
    throw new HttpsError('invalid-argument', 'Enter a message of up to 4000 characters.');
  }
  return normalized;
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export async function submitRequest(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const memberUid = caller(request);
  const input = inputObject(request.data, ['message', 'idempotencyKey']);
  const message = normalizeSupportMessage(input['message']);
  const idempotencyKey = input['idempotencyKey'];
  if (typeof idempotencyKey !== 'string' || !idempotencyPattern.test(idempotencyKey)) {
    throw new HttpsError('invalid-argument', 'The support request is invalid.');
  }

  const requestId = digest(`member-support\0${memberUid}\0${idempotencyKey}`);
  const requestRef = db.doc(`memberSupportRequests/${requestId}`);
  return db.runTransaction(async (transaction) => {
    const existing = await transaction.get(requestRef);
    if (existing.exists) {
      const saved = existing.data();
      if (saved?.['memberUid'] !== memberUid || saved['message'] !== message) {
        throw new HttpsError('already-exists', 'This request key was used for different details.');
      }
      if (typeof saved['status'] !== 'string') {
        throw new HttpsError('failed-precondition', 'This support request requires attention.');
      }
      return { requestId, status: saved['status'] };
    }

    const now = Timestamp.now();
    transaction.create(requestRef, {
      requestId,
      memberUid,
      message,
      status: 'submitted',
      createdAt: now,
      updatedAt: now,
    });
    return { requestId, status: 'submitted' as const };
  });
}

export async function listMyRequests(
  request: CallableRequest<unknown>,
  db: FirebaseFirestore.Firestore,
) {
  const memberUid = caller(request);
  const input = inputObject(request.data, ['cursor']);
  const cursor = input['cursor'];
  if (cursor !== null && (typeof cursor !== 'string' || !idPattern.test(cursor))) {
    throw new HttpsError('invalid-argument', 'The support request cursor is invalid.');
  }

  let query = db.collection('memberSupportRequests')
    .where('memberUid', '==', memberUid)
    .orderBy('createdAt', 'desc')
    .orderBy(FieldPath.documentId(), 'desc')
    .limit(pageSize + 1);
  if (typeof cursor === 'string') {
    const cursorSnapshot = await db.doc(`memberSupportRequests/${cursor}`).get();
    const cursorData = cursorSnapshot.data();
    if (!cursorSnapshot.exists || cursorData?.['memberUid'] !== memberUid
        || !(cursorData['createdAt'] instanceof Timestamp)) {
      throw new HttpsError('invalid-argument', 'The support request cursor is invalid.');
    }
    query = query.startAfter(cursorSnapshot);
  }

  const snapshot = await query.get();
  const docs = snapshot.docs.slice(0, pageSize);
  const items = docs.map((doc) => {
    const data = doc.data();
    if (data['memberUid'] !== memberUid || typeof data['message'] !== 'string'
        || typeof data['status'] !== 'string' || !(data['createdAt'] instanceof Timestamp)) {
      throw new HttpsError('failed-precondition', 'Support history requires attention.');
    }
    return {
      requestId: doc.id,
      message: data['message'],
      status: data['status'],
      createdAt: data['createdAt'].toDate().toISOString(),
    };
  });
  return {
    items,
    nextCursor: snapshot.size > pageSize ? docs[docs.length - 1]?.id ?? null : null,
  };
}
