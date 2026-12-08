import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthService } from './auth.service';
import { TrustSafetyService } from '../services/trust-safety.service';

export const authenticatedGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const user = await firstValueFrom(auth.user$);
  if (!user) {
    return router.createUrlTree(['/auth/login'], {
      queryParams: { returnUrl: state.url },
    });
  }
  const availability = await checkAccountAccess(auth, user);
  if (availability === 'unavailable') {
    return router.createUrlTree(['/auth/account-unavailable']);
  }
  if (availability === 'unauthenticated') {
    return router.createUrlTree(['/auth/login'], {
      queryParams: { returnUrl: state.url },
    });
  }
  if (!user.emailVerified) {
    return router.createUrlTree(['/auth/verify-email'], {
      queryParams: { returnUrl: state.url },
    });
  }
  return true;
};

export const appealsAccessGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const user = await firstValueFrom(auth.user$);
  if (!user) {
    return router.createUrlTree(['/auth/login'], {
      queryParams: { returnUrl: state.url },
    });
  }
  if (!user.emailVerified) {
    return router.createUrlTree(['/auth/verify-email'], {
      queryParams: { returnUrl: state.url },
    });
  }
  return true;
};

export const accountLifecycleGuard: CanActivateFn = appealsAccessGuard;

export const trustSafetyStaffGuard: CanActivateFn = async () => {
  const trustSafety = inject(TrustSafetyService);
  const router = inject(Router);
  const access = await trustSafety.getStaffAccess();
  return access.canReviewCases
    ? true
    : router.createUrlTree(['/dashboard']);
};

export const supportCaseStaffGuard: CanActivateFn = async () => {
  const trustSafety = inject(TrustSafetyService);
  const router = inject(Router);
  const access = await trustSafety.getStaffAccess();
  return access.role === 'SUPPORT'
    ? true
    : router.createUrlTree(['/dashboard']);
};

export const appealsReviewerGuard: CanActivateFn = async () => {
  const trustSafety = inject(TrustSafetyService);
  const router = inject(Router);
  const access = await trustSafety.getStaffAccess();
  return access.canReviewAppeals
    ? true
    : router.createUrlTree(['/dashboard']);
};

export const staffAdministrationGuard: CanActivateFn = async () => {
  const trustSafety = inject(TrustSafetyService);
  const router = inject(Router);
  const access = await trustSafety.getStaffAccess();
  return access.canManageStaff
    ? true
    : router.createUrlTree(['/dashboard']);
};

export const onboardingGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const user = await firstValueFrom(auth.user$);
  if (!user) return router.createUrlTree(['/auth/login']);
  const availability = await checkAccountAccess(auth, user);
  if (availability === 'unavailable') {
    return router.createUrlTree(['/auth/account-unavailable']);
  }
  if (availability === 'unauthenticated') {
    return router.createUrlTree(['/auth/login']);
  }
  if (!user.emailVerified) return router.createUrlTree(['/auth/verify-email']);
  const profile = await auth.getAccountProfile(user);
  return profile?.city?.trim()
    ? router.createUrlTree(['/dashboard'])
    : true;
};

export const dashboardGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const user = await firstValueFrom(auth.user$);
  if (!user) return router.createUrlTree(['/auth/login']);
  const availability = await checkAccountAccess(auth, user);
  if (availability === 'unavailable') {
    return router.createUrlTree(['/auth/account-unavailable']);
  }
  if (availability === 'unauthenticated') {
    return router.createUrlTree(['/auth/login']);
  }
  if (!user.emailVerified) return router.createUrlTree(['/auth/verify-email']);
  const profile = await auth.getAccountProfile(user);
  return profile?.city?.trim()
    ? true
    : router.createUrlTree(['/onboarding']);
};

export const welcomeGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const user = await firstValueFrom(auth.user$);
  if (!user) return true;
  try {
    return router.createUrlTree([await auth.destinationFor(user)]);
  } catch (error) {
    if (auth.isAccountUnavailableError?.(error)) {
      return router.createUrlTree(['/auth/account-unavailable']);
    }
    if (isSessionInvalidError(error)) {
      return true;
    }
    throw error;
  }
};

function isSessionInvalidError(error: unknown): boolean {
  return error instanceof Error && [
    'NO_SIGNED_IN_USER',
    'AUTH_SESSION_EXPIRED',
    'AUTH_ACCOUNT_CHANGED',
  ].includes(error.message);
}

async function checkAccountAccess(
  auth: AuthService,
  user: NonNullable<AuthService['currentUser']>,
): Promise<'ok' | 'unavailable' | 'unauthenticated'> {
  try {
    await auth.getAccountProfile(user);
    return 'ok';
  } catch (error) {
    if (auth.isAccountUnavailableError(error)) return 'unavailable';
    if (isSessionInvalidError(error)) return 'unauthenticated';
    throw error;
  }
}
