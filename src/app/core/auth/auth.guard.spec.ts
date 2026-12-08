import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import { User } from '@angular/fire/auth';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';
import {
  appealsAccessGuard,
  authenticatedGuard,
  dashboardGuard,
  supportCaseStaffGuard,
} from './auth.guard';
import { TrustSafetyService } from '../services/trust-safety.service';

describe('dashboardGuard', () => {
  it('allows only SUPPORT staff into support case operations', async () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: TrustSafetyService, useValue: { getStaffAccess: async () => ({ role: 'SUPPORT' }) } },
        { provide: Router, useValue: { createUrlTree: vi.fn() } },
      ],
    });
    const result = await TestBed.runInInjectionContext(() => supportCaseStaffGuard(
      {} as ActivatedRouteSnapshot,
      {} as RouterStateSnapshot,
    ));
    expect(result).toBe(true);

    const redirect = {} as UrlTree;
    const createUrlTree = vi.fn().mockReturnValue(redirect);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: TrustSafetyService, useValue: { getStaffAccess: async () => ({ role: 'SUPER_ADMIN' }) } },
        { provide: Router, useValue: { createUrlTree } },
      ],
    });
    const denied = await TestBed.runInInjectionContext(() => supportCaseStaffGuard(
      {} as ActivatedRouteSnapshot,
      {} as RouterStateSnapshot,
    ));
    expect(denied).toBe(redirect);
    expect(createUrlTree).toHaveBeenCalledWith(['/dashboard']);
  });

  it('redirects a logged-out user to login with a return URL', async () => {
    const loginRoute = {} as UrlTree;
    const createUrlTree = vi.fn().mockReturnValue(loginRoute);

    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { user$: of(null) } },
        { provide: Router, useValue: { createUrlTree } },
      ],
    });

    const result = await TestBed.runInInjectionContext(() =>
      authenticatedGuard(
        {} as ActivatedRouteSnapshot,
        { url: '/dashboard' } as RouterStateSnapshot,
      ),
    );

    expect(result).toBe(loginRoute);
    expect(createUrlTree).toHaveBeenCalledWith(['/auth/login'], {
      queryParams: { returnUrl: '/dashboard' },
    });
  });

  describe('appealsAccessGuard', () => {
    it('allows a verified suspended member to reach appeals without accessing the dashboard', async () => {
      TestBed.configureTestingModule({
        providers: [
          {
            provide: AuthService,
            useValue: { user$: of({ uid: 'suspended-member', emailVerified: true } as User) },
          },
          { provide: Router, useValue: { createUrlTree: vi.fn() } },
        ],
      });

      const result = await TestBed.runInInjectionContext(() =>
        appealsAccessGuard(
          {} as ActivatedRouteSnapshot,
          { url: '/account/appeals' } as RouterStateSnapshot,
        ),
      );

      expect(result).toBe(true);
    });
  });

  it('redirects an unverified user without creating or synchronizing a profile', async () => {
    const verificationRoute = {} as UrlTree;
    const createUrlTree = vi.fn().mockReturnValue(verificationRoute);
    const getAccountProfile = vi.fn().mockResolvedValue({
      accountStatus: 'active',
      city: undefined,
    });

    TestBed.configureTestingModule({
      providers: [
        {
          provide: AuthService,
          useValue: {
            user$: of({ uid: 'traveller-1', emailVerified: false } as User),
            getAccountProfile,
            isAccountUnavailableError: vi.fn(),
          },
        },
        { provide: Router, useValue: { createUrlTree } },
      ],
    });

    const result = await TestBed.runInInjectionContext(() =>
      dashboardGuard(
        {} as ActivatedRouteSnapshot,
        { url: '/dashboard' } as RouterStateSnapshot,
      ),
    );

    expect(result).toBe(verificationRoute);
    expect(createUrlTree).toHaveBeenCalledWith(['/auth/verify-email']);
    expect(getAccountProfile).toHaveBeenCalled();
  });

  it('routes a verified user without a completed profile to onboarding', async () => {
    const onboardingRoute = {} as UrlTree;
    const createUrlTree = vi.fn().mockReturnValue(onboardingRoute);
    const getAccountProfile = vi.fn().mockResolvedValue({
      accountStatus: 'active',
      city: undefined,
    });

    TestBed.configureTestingModule({
      providers: [
        {
          provide: AuthService,
          useValue: {
            user$: of({ uid: 'traveller-1', emailVerified: true } as User),
            getAccountProfile,
            isAccountUnavailableError: vi.fn(),
          },
        },
        { provide: Router, useValue: { createUrlTree } },
      ],
    });

    const result = await TestBed.runInInjectionContext(() =>
      dashboardGuard(
        {} as ActivatedRouteSnapshot,
        { url: '/dashboard' } as RouterStateSnapshot,
      ),
    );

    expect(result).toBe(onboardingRoute);
    expect(createUrlTree).toHaveBeenCalledWith(['/onboarding']);
  });

  it('allows a verified user with a completed profile into the dashboard', async () => {
    const getAccountProfile = vi.fn().mockResolvedValue({
      accountStatus: 'active',
      city: 'Wellington',
    });

    TestBed.configureTestingModule({
      providers: [
        {
          provide: AuthService,
          useValue: {
            user$: of({ uid: 'traveller-1', emailVerified: true } as User),
            getAccountProfile,
            isAccountUnavailableError: vi.fn(),
          },
        },
        { provide: Router, useValue: { createUrlTree: vi.fn() } },
      ],
    });

    const result = await TestBed.runInInjectionContext(() =>
      dashboardGuard(
        {} as ActivatedRouteSnapshot,
        { url: '/dashboard' } as RouterStateSnapshot,
      ),
    );

    expect(result).toBe(true);
    expect(getAccountProfile).toHaveBeenCalled();
  });

  it('blocks a suspended user even when their email is unverified', async () => {
    const unavailableRoute = {} as UrlTree;
    const createUrlTree = vi.fn().mockReturnValue(unavailableRoute);
    const getAccountProfile = vi.fn().mockRejectedValue(new Error('ACCOUNT_SUSPENDED'));
    const isAccountUnavailableError = vi.fn((error: unknown) =>
      error instanceof Error && error.message === 'ACCOUNT_SUSPENDED',
    );

    TestBed.configureTestingModule({
      providers: [
        {
          provide: AuthService,
          useValue: {
            user$: of({ uid: 'traveller-1', emailVerified: false } as User),
            getAccountProfile,
            isAccountUnavailableError,
          },
        },
        { provide: Router, useValue: { createUrlTree } },
      ],
    });

    const result = await TestBed.runInInjectionContext(() =>
      authenticatedGuard(
        {} as ActivatedRouteSnapshot,
        { url: '/dashboard' } as RouterStateSnapshot,
      ),
    );

    expect(result).toBe(unavailableRoute);
    expect(createUrlTree).toHaveBeenCalledWith(['/auth/account-unavailable']);
  });

  it('sends active authenticated users to verification until their email is verified', async () => {
    const verificationRoute = {} as UrlTree;
    const createUrlTree = vi.fn().mockReturnValue(verificationRoute);
    const getAccountProfile = vi.fn().mockResolvedValue({ accountStatus: 'active' });

    TestBed.configureTestingModule({
      providers: [
        {
          provide: AuthService,
          useValue: {
            user$: of({ uid: 'traveller-1', emailVerified: false } as User),
            getAccountProfile,
            isAccountUnavailableError: vi.fn(),
          },
        },
        { provide: Router, useValue: { createUrlTree } },
      ],
    });

    const result = await TestBed.runInInjectionContext(() =>
      authenticatedGuard(
        {} as ActivatedRouteSnapshot,
        { url: '/requests/new/listing-1' } as RouterStateSnapshot,
      ),
    );

    expect(result).toBe(verificationRoute);
    expect(createUrlTree).toHaveBeenCalledWith(['/auth/verify-email'], {
      queryParams: { returnUrl: '/requests/new/listing-1' },
    });
  });

  it('redirects an expired session cleanly back to login from authenticatedGuard and welcomeGuard', async () => {
    const loginRoute = {} as UrlTree;
    const unavailableRoute = {} as UrlTree;
    const createUrlTree = vi.fn((commands: string[]) =>
      commands[0] === '/auth/account-unavailable' ? unavailableRoute : loginRoute,
    );

    TestBed.configureTestingModule({
      providers: [
        {
          provide: AuthService,
          useValue: {
            user$: of({ uid: 'traveller-1', emailVerified: true } as User),
            getAccountProfile: vi.fn().mockRejectedValue(new Error('AUTH_SESSION_EXPIRED')),
            destinationFor: vi.fn().mockRejectedValue(new Error('ACCOUNT_SUSPENDED')),
            isAccountUnavailableError: (error: unknown) =>
              error instanceof Error && error.message === 'ACCOUNT_SUSPENDED',
          },
        },
        { provide: Router, useValue: { createUrlTree } },
      ],
    });

    const authResult = await TestBed.runInInjectionContext(() =>
      authenticatedGuard(
        {} as ActivatedRouteSnapshot,
        { url: '/dashboard' } as RouterStateSnapshot,
      ),
    );
    expect(authResult).toBe(loginRoute);
    expect(createUrlTree).toHaveBeenCalledWith(['/auth/login'], {
      queryParams: { returnUrl: '/dashboard' },
    });

    const { welcomeGuard } = await import('./auth.guard');
    const welcomeResult = await TestBed.runInInjectionContext(() =>
      welcomeGuard(
        {} as ActivatedRouteSnapshot,
        { url: '/' } as RouterStateSnapshot,
      ),
    );
    expect(welcomeResult).toBe(unavailableRoute);
  });
});
