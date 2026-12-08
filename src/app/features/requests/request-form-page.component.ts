import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  createAsyncGenerationTracker,
  todayCalendarDate,
} from '../../core/hosting/host-traveler-workflow-logic';
import { PublicListingDetails } from '../../core/models/listing.model';
import { AnalyticsService } from '../../core/analytics/analytics.service';
import { HostingRequestService } from '../../core/services/hosting-request.service';
import { ListingService } from '../../core/services/listing.service';
import {
  calculateStayNights,
  formatDisplayLabel,
  formatStayDateRange,
  getRequestProgressStep,
  getScenicImageForListing,
} from '../../shared/utils/stay-ui-helpers';

@Component({
  selector: 'app-request-form-page',
  imports: [ReactiveFormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, RouterLink],
  templateUrl: './request-form-page.component.html',
  styleUrl: './request-form-page.component.scss',
})
export class RequestFormPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly listings = inject(ListingService);
  private readonly requests = inject(HostingRequestService);
  private readonly analytics = inject(AnalyticsService, { optional: true });
  private readonly fb = inject(FormBuilder).nonNullable;
  private readonly loadTracker = createAsyncGenerationTracker();
  readonly minArrivalDate = todayCalendarDate();
  readonly listing = signal<PublicListingDetails | null>(null);
  readonly loading = signal(true);
  readonly submitting = signal(false);
  readonly error = signal('');
  readonly requestId = signal('');
  readonly thumbnailFailed = signal(false);
  readonly form = this.fb.group({
    startDate: ['', Validators.required],
    endDate: ['', Validators.required],
    guestCount: [1, [Validators.required, Validators.min(1), Validators.max(10)]],
    introductoryMessage: ['', [Validators.required, Validators.maxLength(2000)]],
  });
  private readonly formValue = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });
  private listingId = '';

  readonly steps = [
    { step: 1, title: 'Choose stay', icon: 'home' },
    { step: 2, title: 'Dates & guests', icon: 'calendar_month' },
    { step: 3, title: 'Introduction', icon: 'edit_note' },
    { step: 4, title: 'Host review', icon: 'mark_email_read' },
  ] as const;

  readonly currentStep = computed(() => {
    const val = this.formValue();
    return getRequestProgressStep({
      hasListing: !!this.listing(),
      startDate: val.startDate ?? '',
      endDate: val.endDate ?? '',
      guestCount: Number(val.guestCount ?? 1),
      introductoryMessage: val.introductoryMessage ?? '',
      requestId: this.requestId(),
    });
  });

  readonly stayDateSummary = computed(() => {
    const val = this.formValue();
    return formatStayDateRange(val.startDate ?? '', val.endDate ?? '');
  });

  readonly stayNights = computed(() => {
    const val = this.formValue();
    return calculateStayNights(val.startDate ?? '', val.endDate ?? '');
  });

  readonly guestCountSummary = computed(() => {
    const count = Number(this.formValue().guestCount ?? 1);
    return count === 1 ? '1 guest' : `${count} guests`;
  });

  readonly listingThumbnailUrl = computed(() =>
    getScenicImageForListing(this.listing()?.listingId ?? this.listingId),
  );

  ngOnInit(): void {
    this.listingId = this.route.snapshot.paramMap.get('listingId') ?? '';
    void this.load();
  }

  async load(): Promise<void> {
    const token = this.loadTracker.next();
    this.loading.set(true);
    this.error.set('');
    this.thumbnailFailed.set(false);
    try {
      const listing = await this.listings.getPublicListingDetails(this.listingId);
      if (!this.loadTracker.isLatest(token)) return;
      this.listing.set(listing);
      if (!listing) this.error.set('This listing is no longer available.');
    } catch (error) {
      if (!this.loadTracker.isLatest(token)) return;
      this.error.set(this.listings.getErrorMessage(error));
    } finally {
      if (this.loadTracker.isLatest(token)) {
        this.loading.set(false);
      }
    }
  }

  async submit(): Promise<void> {
    const listing = this.listing();
    if (this.submitting() || this.requestId() || !listing) return;
    this.form.markAllAsTouched();
    const values = this.form.getRawValue();
    const today = todayCalendarDate();
    if (this.form.invalid || values.endDate <= values.startDate
      || !Number.isInteger(values.guestCount) || values.guestCount > listing.guestCapacity
      || !values.introductoryMessage.trim()) {
      this.error.set('Enter valid dates (checkout after arrival), a guest count within the capacity, and a message.');
      return;
    }
    if (values.startDate < today) {
      this.error.set('Choose an arrival date of today or later.');
      return;
    }
    this.error.set('');
    this.submitting.set(true);
    try {
      const result = await this.requests.create({ listingId: this.listingId, ...values });
      this.requestId.set(result.requestId);
      this.analytics?.trackEvent('stay_request_submitted');
    } catch (error) {
      this.error.set(this.requests.errorMessage(error));
    } finally {
      this.submitting.set(false);
    }
  }

  accommodationLabel(value?: string): string {
    return value ? formatDisplayLabel(value) : 'Community stay';
  }

  onThumbnailError(): void {
    this.thumbnailFailed.set(true);
  }
}
