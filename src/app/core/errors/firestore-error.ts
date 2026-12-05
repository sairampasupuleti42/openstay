import { Auth } from '@angular/fire/auth';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function isFirestorePermissionError(error: unknown): boolean {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    if (String((error as { code: unknown }).code) === 'permission-denied') {
      return true;
    }
  }
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('Missing or insufficient permissions');
}

export function handleFirestoreError(
  auth: Auth | null,
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const currentUser = auth?.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) ?? [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function rethrowFirestoreError(
  auth: Auth | null,
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  if (isFirestorePermissionError(error)) {
    handleFirestoreError(auth, error, operationType, path);
  }
  throw error;
}

