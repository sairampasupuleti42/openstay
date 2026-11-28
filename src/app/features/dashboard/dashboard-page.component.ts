import { Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { UserProfile } from '../../core/models/user.model';

@Component({
  selector: 'app-dashboard-page',
  imports: [RouterLink, MatButtonModule],
  templateUrl: './dashboard-page.component.html',
  styleUrl: './dashboard-page.component.scss',
})
export class DashboardPageComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  readonly profile = signal<UserProfile | null>(null);
  readonly errorMessage = signal('');

  constructor() {
    void this.loadProfile();
  }

  private async loadProfile(): Promise<void> {
    const user = this.auth.currentUser;
    if (!user) {
      await this.router.navigateByUrl('/auth/login');
      return;
    }
    try {
      this.profile.set(await this.auth.getProfile(user.uid));
    } catch (error) {
      this.errorMessage.set(this.auth.getErrorMessage(error));
    }
  }

  async logOut(): Promise<void> {
    try {
      await this.auth.logOut();
      await this.router.navigateByUrl('/');
    } catch (error) {
      this.errorMessage.set(this.auth.getErrorMessage(error));
    }
  }
}
