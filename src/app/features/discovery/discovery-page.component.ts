import { Component, ElementRef, OnInit, ViewChild, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { ActivatedRoute, Router } from '@angular/router';
import {
  AccommodationType,
  PublicListingFilters,
  PublicListingSummary,
} from '../../core/models/listing.model';
import { ListingService } from '../../core/services/listing.service';
import { getOfflineActionNotice } from '../../core/services/network-status-logic';
import { PublicListingCardComponent } from '../../shared/components/public-listing-card/public-listing-card.component';

const ACCOMMODATION_OPTIONS: { value: AccommodationType; label: string }[] = [
  { value: 'private_room', label: 'Private room' },
  { value: 'shared_room', label: 'Shared room' },
  { value: 'entire_home', label: 'Entire home' },
  { value: 'guest_house', label: 'Guest house' },
  { value: 'farm_stay', label: 'Farm stay' },
  { value: 'other', label: 'Other' },
];

const QUICK_FILTER_TABS: readonly { value: '' | AccommodationType; label: string }[] = [
  { value: '', label: 'All stays' },
  { value: 'entire_home', label: 'Entire home' },
  { value: 'private_room', label: 'Private room' },
  { value: 'guest_house', label: 'Guest house' },
  { value: 'farm_stay', label: 'Farm stay' },
];

@Component({
  selector: 'app-discovery-page',
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    PublicListingCardComponent,
    ReactiveFormsModule,
  ],
  templateUrl: './discovery-page.component.html',
  styleUrl: './discovery-page.component.scss',
})
export class DiscoveryPageComponent implements OnInit {
  @ViewChild('filtersDialog') private filtersDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('filterToggle') private filterToggle?: ElementRef<HTMLButtonElement>;
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly service = inject(ListingService);
  private readonly formBuilder = inject(FormBuilder).nonNullable;
  readonly accommodationOptions = ACCOMMODATION_OPTIONS;
  readonly quickFilterTabs = QUICK_FILTER_TABS;
  readonly guestOptions = Array.from({ length: 10 }, (_, index) => index + 1);
  readonly skeletonSlots = [1, 2, 3];
  readonly listings = signal<PublicListingSummary[]>([]);
  readonly isLoading = signal(true);
  readonly isLoadingMore = signal(false);
  readonly errorMessage = signal('');
  readonly nextCursor = signal<string | null>(null);
  readonly hasMore = signal(false);
  readonly searchSubmitted = signal(false);
  private currentFilters: PublicListingFilters = {};
  private searchGeneration = 0;
  readonly form = this.formBuilder.group({
    country: [''],
    city: [''],
    accommodationType: ['' as '' | AccommodationType],
    minimumGuests: [0],
  });

  ngOnInit(): void {
    const params = this.route.snapshot.queryParamMap;
    this.form.patchValue({
      country: params.get('country') ?? '',
      city: params.get('city') ?? params.get('destination') ?? '',
      accommodationType: this.parseAccommodationType(params.get('accommodationType')),
      minimumGuests: this.parseGuestCount(params.get('minimumGuests')),
    });
    this.currentFilters = this.buildFilters();
    this.searchSubmitted.set(Object.keys(this.currentFilters).length > 0);
    void this.searchListings(false);
  }

  async search(): Promise<void> {
    this.currentFilters = this.buildFilters();
    this.searchSubmitted.set(Object.keys(this.currentFilters).length > 0);
    this.listings.set([]);
    this.nextCursor.set(null);
    this.hasMore.set(false);
    let navigationError = '';
    try {
      await this.router.navigate([], {
        relativeTo: this.route,
        queryParams: {
          country: this.currentFilters.country ?? null,
          city: this.currentFilters.city ?? null,
          accommodationType: this.currentFilters.accommodationType ?? null,
          minimumGuests: this.currentFilters.minimumGuests ?? null,
          destination: null,
        },
      });
    } catch (error) {
      navigationError = this.service.getErrorMessage(error);
    }
    this.closeMobileFilters();
    await this.searchListings(false);
    if (navigationError) this.errorMessage.set(navigationError);
  }

  openMobileFilters(): void {
    const dialog = this.filtersDialog?.nativeElement;
    if (dialog && !dialog.open) dialog.showModal();
  }

  closeMobileFilters(): void {
    const dialog = this.filtersDialog?.nativeElement;
    if (dialog?.open) dialog.close();
  }

  onFiltersDialogClick(event: MouseEvent): void {
    if (event.target === event.currentTarget && window.innerWidth <= 700) {
      this.closeMobileFilters();
    }
  }

  restoreFilterFocus(): void {
    this.filterToggle?.nativeElement.focus();
  }

  activeFilterEntries(): { key: keyof PublicListingFilters; label: string }[] {
    const filters = this.currentFilters;
    return [
      ...(filters.country ? [{ key: 'country' as const, label: `Country: ${filters.country}` }] : []),
      ...(filters.city ? [{ key: 'city' as const, label: `City: ${filters.city}` }] : []),
      ...(filters.accommodationType
        ? [{ key: 'accommodationType' as const, label: this.accommodationLabel(filters.accommodationType) }]
        : []),
      ...(filters.minimumGuests
        ? [{ key: 'minimumGuests' as const, label: `${filters.minimumGuests}+ guests` }]
        : []),
    ];
  }

  removeFilter(key: keyof PublicListingFilters): void {
    if (key === 'country') this.form.controls.country.setValue('');
    if (key === 'city') this.form.controls.city.setValue('');
    if (key === 'accommodationType') this.form.controls.accommodationType.setValue('');
    if (key === 'minimumGuests') this.form.controls.minimumGuests.setValue(0);
    void this.search();
  }

  selectQuickType(value: '' | AccommodationType): void {
    if (this.form.controls.accommodationType.value === value) return;
    this.form.controls.accommodationType.setValue(value);
    void this.search();
  }

  async loadMore(): Promise<void> {
    if (this.isLoadingMore() || !this.hasMore() || !this.nextCursor()) return;
    await this.searchListings(true);
  }

  async retry(): Promise<void> {
    if (this.hasMore() && this.nextCursor() && this.listings().length > 0) {
      await this.searchListings(true);
    } else {
      await this.searchListings(false);
    }
  }

  clearFilters(): void {
    this.form.reset({ country: '', city: '', accommodationType: '', minimumGuests: 0 });
    void this.search();
  }

  accommodationLabel(value: string): string {
    return value.replaceAll('_', ' ');
  }

  private async searchListings(append: boolean): Promise<void> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.isLoading.set(false);
      this.isLoadingMore.set(false);
      this.errorMessage.set(getOfflineActionNotice('Published stay search'));
      return;
    }

    const generation = ++this.searchGeneration;
    const cursor = append ? this.nextCursor() : null;
    if (append) this.isLoadingMore.set(true);
    else this.isLoading.set(true);
    this.errorMessage.set('');
    try {
      const page = await this.service.searchPublishedListings(
        this.currentFilters,
        12,
        cursor,
      );
      if (generation !== this.searchGeneration) return;
      this.listings.set(append ? [...this.listings(), ...page.items] : page.items);
      this.nextCursor.set(page.nextCursor);
      this.hasMore.set(page.hasMore);
    } catch (error) {
      if (generation !== this.searchGeneration) return;
      const isOffline =
        typeof navigator !== 'undefined' && navigator.onLine === false;
      this.errorMessage.set(
        isOffline
          ? getOfflineActionNotice('Published stay search')
          : this.service.getErrorMessage(error),
      );
    } finally {
      if (generation === this.searchGeneration) {
        this.isLoading.set(false);
        this.isLoadingMore.set(false);
      }
    }
  }

  private buildFilters(): PublicListingFilters {
    const values = this.form.getRawValue();
    const country = values.country.trim();
    const city = values.city.trim();
    return {
      ...(country ? { country } : {}),
      ...(city ? { city } : {}),
      ...(values.accommodationType ? { accommodationType: values.accommodationType } : {}),
      ...(values.minimumGuests > 0 ? { minimumGuests: values.minimumGuests } : {}),
    };
  }

  private parseAccommodationType(value: string | null): '' | AccommodationType {
    return ACCOMMODATION_OPTIONS.some((option) => option.value === value)
      ? value as AccommodationType
      : '';
  }

  private parseGuestCount(value: string | null): number {
    const guests = Number(value);
    return Number.isInteger(guests) && guests >= 1 && guests <= 10 ? guests : 0;
  }
}
