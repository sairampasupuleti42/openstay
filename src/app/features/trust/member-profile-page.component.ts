import {
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  OnInit,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { distinctUntilChanged, map } from 'rxjs';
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
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly service = inject(TrustSafetyService);
  private readonly heading = viewChild<ElementRef<HTMLHeadingElement>>('profileHeading');
  private requestGeneration = 0;
  private activeUsername = '';
  private lastRequestAt = 0;
  private readonly focusRefreshCooldownMs = 5 * 60 * 1000;
  readonly response = signal<DiscoverableMemberProfileResponse | null>(null);
  readonly loading = signal(true);
  readonly unavailable = signal(false);
  readonly error = signal('');

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.requestGeneration++;
    });
  }

  ngOnInit(): void {
    this.route.paramMap.pipe(
      map((params) => params.get('username') ?? ''),
      distinctUntilChanged(),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((username) => {
      void this.load(username);
    });
  }

  async load(username: string, focusOnCompletion = true): Promise<void> {
    const requestGeneration = ++this.requestGeneration;
    this.activeUsername = username;
    this.lastRequestAt = Date.now();
    this.loading.set(true);
    this.unavailable.set(false);
    this.error.set('');
    this.response.set(null);
    try {
      const response = await this.service.getMemberProfile(username);
      if (requestGeneration !== this.requestGeneration) return;
      this.response.set(response);
      this.unavailable.set(response === null);
    } catch (error) {
      if (requestGeneration !== this.requestGeneration) return;
      this.error.set(this.service.errorMessage(error));
    } finally {
      if (requestGeneration === this.requestGeneration) {
        this.loading.set(false);
        if (focusOnCompletion) this.focusHeading();
      }
    }
  }

  @HostListener('window:focus')
  refreshProfileWhenFocused(): void {
    this.refreshProfileIfEligible();
  }

  @HostListener('document:visibilitychange')
  refreshProfileWhenVisible(): void {
    if (document.visibilityState === 'visible') this.refreshProfileIfEligible();
  }

  private refreshProfileIfEligible(): void {
    if (!this.activeUsername || this.loading()
        || Date.now() - this.lastRequestAt < this.focusRefreshCooldownMs) return;
    void this.load(this.activeUsername, false);
  }

  private focusHeading(): void {
    this.heading()?.nativeElement.focus({ preventScroll: true });
  }
}
