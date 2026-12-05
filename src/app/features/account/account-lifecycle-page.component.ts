import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import {
  AccountLifecycle,
  AccountLifecycleBlocker,
} from '../../core/models/account-lifecycle.model';
import { AccountLifecycleService } from '../../core/services/account-lifecycle.service';

type PendingAction = 'deactivate' | 'delete' | 'cancel-deletion' | null;

const blockerMessages: Record<AccountLifecycleBlocker['code'], string> = {
  pending_requests: 'Resolve your pending hosting requests by cancelling or declining them.',
  open_stays: 'Finish or cancel your accepted stays that are not yet completed.',
  stay_review_required: 'You have more request history than we can check automatically. Contact support to continue.',
  active_restriction: 'An active trust and safety restriction must end or be lifted first.',
  open_appeal: 'An appeal is still open. Wait for the decision before deleting your account.',
  account_suspended: 'This account is suspended. Account changes are unavailable while a suspension applies.',
};

@Component({
  selector: 'app-account-lifecycle-page',
  imports: [DatePipe, MatButtonModule, ReactiveFormsModule, RouterLink],
  templateUrl: './account-lifecycle-page.component.html',
  styleUrl: './account-lifecycle-page.component.scss',
})
export class AccountLifecyclePageComponent implements OnInit {
  private readonly service = inject(AccountLifecycleService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly lifecycle = signal<AccountLifecycle | null>(null);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly pending = signal<PendingAction>(null);
  readonly error = signal('');
  readonly success = signal('');
  readonly confirmation = new FormControl('', { nonNullable: true });
  readonly password = new FormControl('', { nonNullable: true });
  readonly usesPassword = this.auth.reauthenticationMethod === 'password';
  readonly blockers = computed(() =>
    (this.lifecycle()?.blockers ?? []).map((blocker) => ({
      code: blocker.code,
      text: blockerMessages[blocker.code] ?? 'This account needs attention before it can change.',
      count: blocker.count,
    })));

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      this.lifecycle.set(await this.service.get());
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  choose(action: PendingAction): void {
    this.pending.set(action);
    this.confirmation.reset();
    this.password.reset();
    this.error.set('');
    this.success.set('');
  }

  get deletionConfirmed(): boolean {
    return this.confirmation.value.trim() === 'DELETE'
      && (!this.usesPassword || this.password.value.length > 0);
  }

  async deactivate(): Promise<void> {
    await this.run(async () => {
      await this.service.deactivate();
      this.success.set('Your account is deactivated. Sign in any time to reactivate it.');
    });
  }

  async reactivate(): Promise<void> {
    await this.run(async () => {
      await this.service.reactivate();
      this.success.set('Your account is active again.');
      await this.router.navigateByUrl('/dashboard');
    });
  }

  async deleteAccount(): Promise<void> {
    if (!this.deletionConfirmed) return;
    await this.run(async () => {
      await this.auth.reauthenticate(this.password.value);
      await this.service.requestDeletion('DELETE');
      this.success.set('Deletion requested. You can cancel during the 30-day grace period.');
    });
  }

  async cancelDeletion(): Promise<void> {
    const requestId = this.lifecycle()?.deletion?.requestId;
    if (!requestId || (this.usesPassword && !this.password.value)) return;
    await this.run(async () => {
      await this.auth.reauthenticate(this.password.value);
      await this.service.cancelDeletion(requestId);
      this.success.set('Deletion cancelled. Your account is active again.');
    });
  }

  async signOut(): Promise<void> {
    await this.auth.logOut();
    await this.router.navigateByUrl('/');
  }

  private async run(action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.success.set('');
    try {
      await action();
      this.pending.set(null);
      await this.refreshProfileCache();
      await this.load();
    } catch (error) {
      this.error.set(this.auth.getErrorMessage(error));
    } finally {
      this.busy.set(false);
      this.password.reset();
    }
  }

  private async refreshProfileCache(): Promise<void> {
    const user = this.auth.currentUser;
    if (!user) return;
    try {
      await this.auth.getProfile(user.uid, true);
    } catch {
      // The status page reads from the server, so a stale cache is not fatal.
    }
  }
}
