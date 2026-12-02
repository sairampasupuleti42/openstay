import { Component, ElementRef, OnInit, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DiscoverableMemberProfileResponse } from '../../core/models/trust-safety.model';
import { TrustSafetyService } from '../../core/services/trust-safety.service';
import { CompletedStayCredibilityComponent } from './completed-stay-credibility.component';

@Component({
  selector: 'app-member-profile-page',
  imports: [CompletedStayCredibilityComponent, RouterLink],
  templateUrl: './member-profile-page.component.html',
  styleUrl: './member-profile-page.component.scss',
})
export class MemberProfilePageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly service = inject(TrustSafetyService);
  private readonly heading = viewChild<ElementRef<HTMLHeadingElement>>('profileHeading');
  readonly response = signal<DiscoverableMemberProfileResponse | null>(null);
  readonly loading = signal(true);
  readonly unavailable = signal(false);
  readonly error = signal('');

  ngOnInit(): void {
    const username = this.route.snapshot.paramMap.get('username') ?? '';
    void this.load(username);
  }

  async load(username: string): Promise<void> {
    this.loading.set(true);
    this.unavailable.set(false);
    this.error.set('');
    try {
      const response = await this.service.getMemberProfile(username);
      this.response.set(response);
      this.unavailable.set(response === null);
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.loading.set(false);
      this.focusHeading();
    }
  }

  private focusHeading(): void {
    this.heading()?.nativeElement.focus({ preventScroll: true });
  }
}
