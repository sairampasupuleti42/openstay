import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { DashboardSummary, DashboardSummaryService } from '../../core/services/dashboard-summary.service';
import { TrustSafetyService } from '../../core/services/trust-safety.service';
import { DashboardPageComponent } from './dashboard-page.component';

describe('DashboardPageComponent trust and safety', () => {
  it('links to safety reports and appeals while accurately explaining availability', async () => {
    await TestBed.configureTestingModule({
      imports: [DashboardPageComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: {
          currentUser: { uid: 'viewer' },
          getProfile: async () => ({ displayName: 'Traveller' }),
          getErrorMessage: (error: unknown) => String(error),
        } },
        { provide: TrustSafetyService, useValue: {
          getStaffAccess: async () => ({ role: null }),
          errorMessage: (error: unknown) => String(error),
        } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(DashboardPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Identity verification is not available.');
    expect(text).toContain('does not collect identity documents');
    expect(text).toContain('You can submit a private report for review.');
    expect(text).toContain('do not automatically restrict a member');
    expect(text).not.toContain('verified badge');
    const links = Array.from(fixture.nativeElement.querySelectorAll('.dashboard-grid a') as NodeListOf<HTMLAnchorElement>)
      .map((link) => link.getAttribute('href'));
    expect(links).toEqual(expect.arrayContaining([
      '/explore', '/hosting', '/requests/mine', '/requests/incoming',
      '/messages', '/notifications', '/account/blocked-users',
      '/account/appeals', '/account/trust/report', '/account/support', '/community',
    ]));
    expect(fixture.nativeElement.querySelector('a[href="/staff/support/cases"]')).toBeNull();
    fixture.destroy();
  });

  it('links only SUPPORT staff to the support case workspace', async () => {
    await TestBed.configureTestingModule({
      imports: [DashboardPageComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: {
          currentUser: { uid: 'support-staff' },
          getProfile: async () => ({ displayName: 'Support' }),
          getErrorMessage: (error: unknown) => String(error),
        } },
        { provide: TrustSafetyService, useValue: {
          getStaffAccess: async () => ({ role: 'SUPPORT' }),
          errorMessage: (error: unknown) => String(error),
        } },
        { provide: DashboardSummaryService, useValue: { loadForCurrentUser: async () => null } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(DashboardPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('a[href="/staff/support/cases"]')).toBeTruthy();
    fixture.destroy();
  });

  it('renders authoritative host, travel, listing, and unread connection summaries when available', async () => {
    const summary: DashboardSummary = {
      hostEvaluation: {
        participationStatus: 'active_public',
        hasCurrentConsent: true,
        hasOutdatedConsent: false,
        canPublishProfile: true,
        canManageListings: true,
        isPublic: true,
      },
      hostDisplayName: 'Aroha Host',
      listings: { total: 4, draft: 1, published: 2, paused: 1, archived: 0 },
      travellerRequests: {
        total: 3,
        pendingCount: 2,
        activeNowCount: 1,
        upcomingCount: 0,
        pastCount: 0,
        cancelledCount: 0,
        declinedCount: 0,
        actionNeededCompletionCount: 1,
        completedCount: 0,
      },
      incomingRequests: {
        total: 2,
        pendingCount: 1,
        activeNowCount: 0,
        upcomingCount: 1,
        pastCount: 0,
        cancelledCount: 0,
        declinedCount: 0,
        actionNeededCompletionCount: 0,
        completedCount: 0,
      },
      unreadNotifications: 5,
      unreadMessages: 3,
      warnings: [],
    };

    await TestBed.configureTestingModule({
      imports: [DashboardPageComponent],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            currentUser: { uid: 'viewer' },
            getProfile: async () => ({ displayName: 'Aroha' }),
            getErrorMessage: (error: unknown) => String(error),
          },
        },
        {
          provide: DashboardSummaryService,
          useValue: { loadForCurrentUser: async () => summary },
        },
        { provide: TrustSafetyService, useValue: {
          getStaffAccess: async () => ({ role: null }),
          errorMessage: (error: unknown) => String(error),
        } },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(DashboardPageComponent);
    fixture.detectChanges();
    await fixture.componentInstance.loadDashboard();
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('2 pending requests');
    expect(text).toContain('1 awaiting stay completion');
    expect(text).toContain('Public host profile');
    expect(text).toContain('2 published');
    expect(text).toContain('Manage host profile');
    expect(text).toContain('3 unread messages');
    expect(text).toContain('5 unread notifications');
    expect(fixture.nativeElement.querySelector('a[href="/hosting/listings"]')).toBeTruthy();
    fixture.destroy();
  });

  it('shows withdrawn status when host consent was withdrawn', async () => {
    const withdrawnSummary: DashboardSummary = {
      hostEvaluation: {
        participationStatus: 'consent_withdrawn',
        hasCurrentConsent: false,
        hasOutdatedConsent: false,
        canPublishProfile: false,
        canManageListings: false,
        isPublic: false,
      },
      hostDisplayName: 'Aroha Host',
      listings: { total: 1, draft: 0, published: 0, paused: 1, archived: 0 },
      travellerRequests: {
        total: 0, pendingCount: 0, activeNowCount: 0, upcomingCount: 0,
        pastCount: 0, cancelledCount: 0, declinedCount: 0,
        actionNeededCompletionCount: 0, completedCount: 0,
      },
      incomingRequests: {
        total: 0, pendingCount: 0, activeNowCount: 0, upcomingCount: 0,
        pastCount: 0, cancelledCount: 0, declinedCount: 0,
        actionNeededCompletionCount: 0, completedCount: 0,
      },
      unreadNotifications: 0,
      unreadMessages: 0,
      warnings: [],
    };

    await TestBed.configureTestingModule({
      imports: [DashboardPageComponent],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            currentUser: { uid: 'viewer' },
            getProfile: async () => ({ displayName: 'Aroha' }),
            getErrorMessage: (error: unknown) => String(error),
          },
        },
        {
          provide: DashboardSummaryService,
          useValue: { loadForCurrentUser: async () => withdrawnSummary },
        },
        { provide: TrustSafetyService, useValue: {
          getStaffAccess: async () => ({ role: null }),
          errorMessage: (error: unknown) => String(error),
        } },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(DashboardPageComponent);
    fixture.detectChanges();
    await fixture.componentInstance.loadDashboard();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Hosting paused — consent withdrawn');
    fixture.destroy();
  });
});
