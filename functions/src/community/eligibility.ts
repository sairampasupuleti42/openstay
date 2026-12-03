import { getAuth } from 'firebase-admin/auth';

export async function hasVerifiedEmail(uid: string): Promise<boolean> {
  try {
    return (await getAuth().getUser(uid)).emailVerified;
  } catch (error) {
    if (error && typeof error === 'object'
        && 'code' in error && error.code === 'auth/user-not-found') {
      return false;
    }
    throw error;
  }
}
