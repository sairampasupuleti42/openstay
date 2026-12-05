import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import {
  provisionSuperAdmin,
  SUPER_ADMIN_EMAIL,
} from '../lib/trust-safety/policy.js';

const projectId = process.env.FIREBASE_PROJECT_ID;
const approval = {
  operatorPrincipal: process.env.SUPER_ADMIN_BOOTSTRAP_OPERATOR,
  approverPrincipal: process.env.SUPER_ADMIN_BOOTSTRAP_APPROVER,
  changeId: process.env.SUPER_ADMIN_BOOTSTRAP_CHANGE_ID,
  approvalReference: process.env.SUPER_ADMIN_BOOTSTRAP_APPROVAL,
  reason: process.env.SUPER_ADMIN_BOOTSTRAP_REASON,
};

if (process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('Super Admin bootstrap is unavailable against a Firebase emulator.');
}
if (!projectId) throw new Error('Set FIREBASE_PROJECT_ID to the explicitly approved project.');

const app = initializeApp({ credential: applicationDefault(), projectId });
const authUser = await getAuth(app).getUserByEmail(SUPER_ADMIN_EMAIL);
if (authUser.email !== SUPER_ADMIN_EMAIL || authUser.emailVerified !== true || authUser.disabled) {
  throw new Error('The designated Firebase Auth account is not verified and enabled.');
}

const result = await provisionSuperAdmin(
  getFirestore(app),
  {
    uid: authUser.uid,
    email: authUser.email,
    emailVerified: authUser.emailVerified,
    disabled: authUser.disabled,
  },
  approval,
);
console.info(JSON.stringify({
  projectId,
  uid: result.uid,
  created: result.created,
}));
