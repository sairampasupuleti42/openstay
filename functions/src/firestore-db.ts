import { getFirestore } from 'firebase-admin/firestore';

export const TARGET_FIRESTORE_DATABASE_ID =
  'ai-studio-openstay-20290013-588c-471b-a107-af926b068fd8';

export function getTargetFirestoreDatabaseId(): string {
  const configured = process.env['FIRESTORE_DATABASE_ID']?.trim();
  if (configured) return configured;
  if (process.env['FIRESTORE_EMULATOR_HOST']) return '(default)';
  return TARGET_FIRESTORE_DATABASE_ID;
}

export function getTargetFirestore(): FirebaseFirestore.Firestore {
  const databaseId = getTargetFirestoreDatabaseId();
  return databaseId === '(default)' ? getFirestore() : getFirestore(databaseId);
}
