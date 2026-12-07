import { Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { createAsyncGenerationTracker } from '../../core/hosting/host-traveler-workflow-logic';
import { UserProfile } from '../../core/models/user.model';
import { DashboardSummary, DashboardSummaryService } from '../../core/services/dashboard-summary.service';
import { TrustSafetyService } from '../../core/services/trust-safety.service';

@Component({
  selector: 'app-dashboard-page',
  imports: [RouterLink, MatButtonModule],
  templateUrl: './dashboard-page.component.html',
  styleUrl: './dashboard-page.component.scss',
})
export class DashboardPageComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly summaryService = inject(DashboardSummaryService);
  private readonly trustSafety = inject(TrustSafetyService);
  private readonly loadTracker = createAsyncGenerationTracker();

  readonly profile = signal<UserProfile | null>(null);
  readonly summary = signal<DashboardSummary | null>(null);
  readonly summaryLoading = signal(false);
  readonly errorMessage = signal('');
  readonly supportStaff = signal(false);

  readonly hostStatusLabel = computed(() => {
    const status = this.summary()?.hostEvaluation.participationStatus;
    switch (status) {
      case 'active_public':
        return 'Public host profile';
      case 'active_private':
        return 'Private host profile';
      case 'consent_withdrawn':
        return 'Hosting paused — consent withdrawn';
      case 'terms_outdated':
        return 'Action needed — updated host terms';
      default:
        return 'Not started';
    }
  });

  readonly hasStartedHosting = computed(() => {
    const status = this.summary()?.hostEvaluation.participationStatus;
    return Boolean(status && status !== 'not_started');
  });

  readonly hostPrimaryCtaLabel = computed(() =>
    this.hasStartedHosting() ? 'Manage host profile' : 'Start hosting',
  );

  constructor() {
    void this.loadDashboard();
    void this.loadSupportStaffAccess();
  }

  async loadDashboard(): Promise<void> {
    const user = this.auth.currentUser;
    if (!user) {
      await this.router.navigateByUrl('/auth/login');
      return;
    }

    const token = this.loadTracker.next();
    this.errorMessage.set('');
    this.summaryLoading.set(true);

    const [profileResult, summaryResult] = await Promise.allSettled([
      this.auth.getProfile(user.uid),
      this.summaryService.loadForCurrentUser(),
    ]);

    if (!this.loadTracker.isLatest(token)) return;

    if (profileResult.status === 'fulfilled') {
      this.profile.set(profileResult.value);
    } else {
      this.errorMessage.set(this.auth.getErrorMessage(profileResult.reason));
    }

    if (summaryResult.status === 'fulfilled') {
      this.summary.set(summaryResult.value);
    } else {
      this.summary.set(null);
      this.errorMessage.set('Some dashboard summaries could not be loaded. Please try refreshing.');
    }

    this.summaryLoading.set(false);
  }

  async logOut(): Promise<void> {
    try {
      await this.auth.logOut();
      await this.router.navigateByUrl('/');
    } catch (error) {
      this.errorMessage.set(this.auth.getErrorMessage(error));
    }
  }

  private async loadSupportStaffAccess(): Promise<void> {
    try {
      const access = await this.trustSafety.getStaffAccess();
      this.supportStaff.set(access.role === 'SUPPORT');
    } catch (error) {
      this.errorMessage.set(this.trustSafety.errorMessage(error));
    }
  }
}
