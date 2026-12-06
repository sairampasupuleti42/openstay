import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { initializeApp as initializeAdminApp, deleteApp as deleteAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestore, Timestamp } from 'firebase-admin/firestore';
import { initializeApp, deleteApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import {
  collection, connectFirestoreEmulator, deleteDoc, doc, getDocFromServer, getDocsFromServer,
  getFirestore, setDoc, updateDoc,
} from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';

const local = /^(127\.0\.0\.1|localhost):(\d+)$/;
const firestoreEndpoint = local.exec(process.env.FIRESTORE_EMULATOR_HOST ?? '');
const authEndpoint = local.exec(process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '');
const functionsEndpoint = local.exec(process.env.I04_FUNCTIONS_HOST ?? '');
if (process.env.GCLOUD_PROJECT !== 'demo-openstay'
    || !firestoreEndpoint || !authEndpoint || !functionsEndpoint) {
  throw new Error('Support client tests require local demo-openstay emulators.');
}

const adminApp = initializeAdminApp({ projectId: 'demo-openstay' });
const admin = getAdminFirestore(adminApp);
const clients = {};
const caseId = 'a'.repeat(64);
const selfId = 'b'.repeat(64);
const password = 'local-emulator-password';

async function makeClient(uid) {
  const app = initializeApp({ projectId: 'demo-openstay', apiKey: 'demo-key' }, uid);
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${authEndpoint[0]}`, { disableWarnings: true });
  if (uid !== 'anonymous') {
    const email = `${uid}@example.test`;
    await getAdminAuth(adminApp).createUser({ uid, email, password, emailVerified: true });
    await signInWithEmailAndPassword(auth, email, password);
  }
  const db = getFirestore(app);
  connectFirestoreEmulator(db, firestoreEndpoint[1], Number(firestoreEndpoint[2]));
  const functions = getFunctions(app, 'us-central1');
  connectFunctionsEmulator(functions, functionsEndpoint[1], Number(functionsEndpoint[2]));
  return { app, db, functions };
}

const invoke = (client, name, data) =>
  httpsCallable(client.functions, name, { timeout: 30000 })(data).then((response) => response.data);
const denied = (promise, code = 'functions/permission-denied') =>
  assert.rejects(promise, { code });

before(async () => {
  for (const uid of ['anonymous', 'member', 'other', 'support', 'handler']) {
    clients[uid] = await makeClient(uid);
  }
  const now = Timestamp.now();
  const batch = admin.batch();
  for (const uid of ['member', 'other', 'support', 'handler']) {
    batch.set(admin.doc(`users/${uid}`), { accountStatus: 'active' });
  }
  for (const uid of ['support', 'handler']) {
    batch.set(admin.doc(`staffRoles/${uid}`), { role: 'SUPPORT', status: 'active' });
  }
  for (const [id, memberUid, assignedTo] of [
    [caseId, 'member', 'handler'], [selfId, 'support', 'support'],
  ]) {
    batch.set(admin.doc(`memberSupportRequests/${id}`), {
      memberUid, assignedTo, status: 'submitted', message: 'private case',
      createdAt: now, updatedAt: now,
    });
    batch.set(admin.doc(`memberSupportRequests/${id}/notes/note`), {
      actorUid: 'handler', note: 'private note', createdAt: now,
    });
  }
  await batch.commit();
});

after(async () => {
  await Promise.all(Object.values(clients).map(({ app }) => deleteApp(app)));
  await deleteAdminApp(adminApp);
});

test('support client SDK cannot bypass Rules; callable access enforces owner, staff and conflict boundaries', async () => {
  for (const client of Object.values(clients)) {
    for (const id of [caseId, selfId]) {
      const ref = doc(client.db, `memberSupportRequests/${id}`);
      const note = doc(client.db, `memberSupportRequests/${id}/notes/note`);
      await assert.rejects(getDocFromServer(ref), { code: 'permission-denied' });
      await assert.rejects(getDocFromServer(note), { code: 'permission-denied' });
      await assert.rejects(getDocsFromServer(collection(client.db, `memberSupportRequests/${id}/notes`)),
        { code: 'permission-denied' });
      await assert.rejects(updateDoc(ref, { assignedTo: 'support' }), { code: 'permission-denied' });
      await assert.rejects(updateDoc(ref, { status: 'in_progress' }), { code: 'permission-denied' });
      await assert.rejects(setDoc(note, { note: 'forged' }), { code: 'permission-denied' });
      await assert.rejects(deleteDoc(ref), { code: 'permission-denied' });
    }
    await assert.rejects(setDoc(doc(client.db, `memberSupportRequests/${'c'.repeat(64)}`),
      { memberUid: 'member', status: 'submitted' }), { code: 'permission-denied' });
    await assert.rejects(getDocsFromServer(collection(client.db, 'memberSupportRequests')),
      { code: 'permission-denied' });
  }
  const { anonymous, member, other, support, handler } = clients;
  await denied(invoke(anonymous, 'listSupportCases', { cursor: null }), 'functions/unauthenticated');
  await denied(invoke(other, 'getSupportCase', { caseId }));
  const history = await invoke(member, 'listMyMemberSupportRequests', { cursor: null });
  assert.deepEqual(history.items.map((item) => item.requestId), [caseId]);
  assert.equal(JSON.stringify(history).includes('private note'), false);
  assert.deepEqual((await invoke(other, 'listMyMemberSupportRequests', { cursor: null })).items, []);
  await denied(invoke(other, 'listMyMemberSupportRequests', { cursor: caseId }), 'functions/invalid-argument');
  assert.deepEqual((await invoke(support, 'listSupportCases', { cursor: null })).items.map((item) => item.caseId), [caseId]);
  assert.equal((await invoke(support, 'getSupportCase', { caseId })).notes[0].note, 'private note');
  assert.equal((await invoke(support, 'listSupportCaseNotes', { caseId, cursor: null })).items.length, 1);
  assert.deepEqual(await invoke(support, 'getSupportCaseMetrics', {}), { available: false });
  const assign = (id, assigneeUid) => ({ caseId: id, assigneeUid, reason: 'Triage' });
  const status = (id) => ({ caseId: id, expectedStatus: 'submitted', status: 'in_progress', reason: 'Begin' });
  const note = (id) => ({ caseId: id, note: 'new note', idempotencyKey: 'client-note-key-0001' });
  for (const [client, name, data] of [
    [support, 'getSupportCase', { caseId: selfId }],
    [support, 'listSupportCaseNotes', { caseId: selfId, cursor: null }],
    [support, 'assignSupportCase', assign(selfId, 'handler')],
    [support, 'updateSupportCaseStatus', status(selfId)],
    [support, 'addSupportCaseNote', note(selfId)],
    [handler, 'assignSupportCase', assign(selfId, 'support')],
    [support, 'updateSupportCaseStatus', status(caseId)],
    [support, 'addSupportCaseNote', note(caseId)],
    [other, 'assignSupportCase', assign(caseId, 'other')],
    [other, 'updateSupportCaseStatus', status(caseId)],
    [other, 'listSupportCaseNotes', { caseId, cursor: null }],
    [other, 'getSupportCaseMetrics', {}],
  ]) await denied(invoke(client, name, data));
  assert.equal((await admin.doc(`memberSupportRequests/${selfId}`).get()).data().assignedTo, 'support');
  const unchanged = (await admin.doc(`memberSupportRequests/${caseId}`).get()).data();
  assert.equal(unchanged.assignedTo, 'handler');
  assert.equal(unchanged.status, 'submitted');
  await invoke(support, 'assignSupportCase', assign(caseId, 'support'));
  await invoke(support, 'addSupportCaseNote', note(caseId));
  await invoke(support, 'updateSupportCaseStatus', status(caseId));
  assert.equal((await admin.doc(`memberSupportRequests/${caseId}`).get()).data().status, 'in_progress');
  await admin.doc('userRestrictions/support').set({
    uid: 'support', activeScopes: { HOSTING: { expiresAt: null } },
  });
  await denied(invoke(support, 'getSupportCase', { caseId }), 'functions/failed-precondition');
  await admin.doc('userRestrictions/support').delete();
  await admin.doc('users/support').update({ accountStatus: 'suspended' });
  await denied(invoke(support, 'getSupportCase', { caseId }), 'functions/failed-precondition');
  await admin.doc('users/support').update({ accountStatus: 'active' });
  await admin.doc('staffRoles/support').update({ status: 'inactive' });
  await denied(invoke(support, 'getSupportCase', { caseId }));
});

test('clients cannot create, read, modify or delete checkpoint, audit or legal-hold state', async () => {
  const checkpoint = 'retentionWorkerState/supportConflictDenials';
  const protectedPaths = [
    'auditLogs/i04-audit',
    `moderationCases/${caseId}`,
    `moderationCases/${caseId}/legalHoldEvents/event`,
    'legalHoldOperations/i04-operation',
  ];
  for (const client of Object.values(clients)) {
    await assert.rejects(setDoc(doc(client.db, checkpoint), { cursor: 'forged' }),
      { code: 'permission-denied' });
    for (const path of [
      'auditLogs/i04-forged',
      `moderationCases/${caseId}/legalHoldEvents/forged`,
      'legalHoldOperations/i04-forged',
    ]) {
      await assert.rejects(setDoc(doc(client.db, path), { legalHold: false }),
        { code: 'permission-denied' });
    }
  }
  const batch = admin.batch();
  batch.set(admin.doc(checkpoint), { cursor: null });
  for (const path of protectedPaths) batch.set(admin.doc(path), { legalHold: true });
  await batch.commit();
  for (const client of Object.values(clients)) {
    for (const path of [checkpoint, ...protectedPaths]) {
      const ref = doc(client.db, path);
      await assert.rejects(getDocFromServer(ref), { code: 'permission-denied' });
      await assert.rejects(setDoc(ref, { legalHold: false }), { code: 'permission-denied' });
      await assert.rejects(updateDoc(ref, { legalHold: false }), { code: 'permission-denied' });
      await assert.rejects(deleteDoc(ref), { code: 'permission-denied' });
    }
    for (const path of ['retentionWorkerState', 'auditLogs', `moderationCases/${caseId}/legalHoldEvents`]) {
      await assert.rejects(getDocsFromServer(collection(client.db, path)),
        { code: 'permission-denied' });
    }
  }
  assert.deepEqual((await admin.doc(checkpoint).get()).data(), { cursor: null });
  for (const path of protectedPaths) assert.equal((await admin.doc(path).get()).data().legalHold, true);
});
