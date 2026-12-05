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
  if (await accountUnavailable(auth, user)) {
    return router.createUrlTree(['/auth/account-unavailable']);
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
  if (await accountUnavailable(auth, user)) {
    return router.createUrlTree(['/auth/account-unavailable']);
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
  if (await accountUnavailable(auth, user)) {
    return router.createUrlTree(['/auth/account-unavailable']);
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
  return router.createUrlTree([await auth.destinationFor(user)]);
};

async function accountUnavailable(
  auth: AuthService,
  user: NonNullable<AuthService['currentUser']>,
): Promise<boolean> {
  try {
    await auth.getAccountProfile(user);
    return false;
  } catch (error) {
    if (auth.isAccountUnavailableError(error)) return true;
    throw error;
  }
}
