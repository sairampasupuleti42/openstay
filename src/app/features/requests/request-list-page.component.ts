import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  createAsyncGenerationTracker,
  groupHostingRequests,
  isAcceptedStayActiveNow,
  isCheckoutDayAwaitingPostCheckout,
  summarizeRequests,
  todayCalendarDate,
} from '../../core/hosting/host-traveler-workflow-logic';
import { HostingRequest } from '../../core/models/hosting-request.model';
import { HostingRequestService } from '../../core/services/hosting-request.service';

@Component({
  selector: 'app-request-list-page',
  imports: [MatButtonModule, RouterLink],
  templateUrl: './request-list-page.component.html',
  styleUrl: './request-list-page.component.scss',
})
export class RequestListPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly service = inject(HostingRequestService);
  private readonly loadTracker = createAsyncGenerationTracker();
  readonly kind = this.route.snapshot.data['kind'] === 'incoming' ? 'incoming' : 'mine';
  readonly items = signal<HostingRequest[]>([]);
  readonly cursor = signal<string | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly summary = computed(() => summarizeRequests(this.items(), todayCalendarDate()));
  readonly sections = computed(() =>
    groupHostingRequests(this.items(), this.kind, todayCalendarDate()),
  );

  ngOnInit(): void { void this.load(); }

  async load(more = false): Promise<void> {
    if (this.loading() || (more && !this.cursor())) return;
    const token = this.loadTracker.next();
    this.loading.set(true);
    this.error.set('');
    try {
      const page = await this.service.list(this.kind, more ? this.cursor() : null);
      if (!this.loadTracker.isLatest(token)) return;
      this.items.set(more ? [...this.items(), ...page.items] : page.items);
      this.cursor.set(page.nextCursor);
    } catch (error) {
      if (!this.loadTracker.isLatest(token)) return;
      this.error.set(this.service.errorMessage(error));
    } finally {
      if (this.loadTracker.isLatest(token)) {
        this.loading.set(false);
      }
    }
  }

  isActiveNow(request: HostingRequest): boolean {
    return isAcceptedStayActiveNow(request, todayCalendarDate());
  }

  isCheckoutToday(request: HostingRequest): boolean {
    return isCheckoutDayAwaitingPostCheckout(
      request.status,
      request.completion.status,
      request.endDate,
      todayCalendarDate(),
    );
  }
}
