import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { createAsyncGenerationTracker } from '../../core/hosting/host-traveler-workflow-logic';
import { PublicListingDetails } from '../../core/models/listing.model';
import { AuthService } from '../../core/auth/auth.service';
import { HostingRequestService } from '../../core/services/hosting-request.service';
import { ListingService } from '../../core/services/listing.service';
import { SeoService } from '../../core/services/seo.service';
import {
  formatDisplayLabel,
  getAmenityIcon,
  getScenicImageForListing,
} from '../../shared/utils/stay-ui-helpers';
import { ShareButtonComponent } from '../../shared/components/share-button/share-button.component';

@Component({
  selector: 'app-public-listing-detail-page',
  imports: [MatButtonModule, MatIconModule, RouterLink, ShareButtonComponent],
  templateUrl: './public-listing-detail-page.component.html',
  styleUrl: './public-listing-detail-page.component.scss',
})
export class PublicListingDetailPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly service = inject(ListingService);
  private readonly auth = inject(AuthService);
  private readonly requests = inject(HostingRequestService);
  private readonly seo = inject(SeoService, { optional: true });
  private readonly destroyRef = inject(DestroyRef);
  private readonly loadTracker = createAsyncGenerationTracker();
  readonly listing = signal<PublicListingDetails | null>(null);
  readonly isLoading = signal(true);
  readonly errorMessage = signal('');
  readonly isUnavailable = signal(false);
  readonly acceptedRequestId = signal<string | null>(null);
  readonly pendingRequestId = signal<string | null>(null);
  readonly requestStatusLoading = signal(true);
  readonly requestStatusError = signal('');
  readonly heroImageFailed = signal(false);
  private listingId = '';
  private uid = '';
  private stopWatchingAccepted?: () => void;
  private stopWatchingPending?: () => void;

  readonly heroImageUrl = computed(() =>
    getScenicImageForListing(this.listing()?.listingId ?? this.listingId),
  );

  ngOnInit(): void {
    this.listingId = this.route.snapshot.paramMap.get('listingId') ?? '';
    if (!this.listingId) {
      this.isUnavailable.set(true);
      this.isLoading.set(false);
      return;
    }
    const subscription = this.auth.user$.subscribe((user) => {
      this.uid = user?.uid ?? '';
      this.watchRequestStatus();
    });
    this.destroyRef.onDestroy(() => {
      subscription.unsubscribe();
      this.stopWatchingAccepted?.();
      this.stopWatchingPending?.();
      this.seo?.removeStructuredData();
    });
    void this.loadListing();
  }

  watchRequestStatus(): void {
    this.stopWatchingAccepted?.();
    this.stopWatchingPending?.();
    this.stopWatchingAccepted = undefined;
    this.stopWatchingPending = undefined;
    this.acceptedRequestId.set(null);
    this.pendingRequestId.set(null);
    this.requestStatusError.set('');
    this.requestStatusLoading.set(!!this.uid);
    if (!this.uid) return;
    this.stopWatchingAccepted = this.requests.watchAcceptedForListing(
      this.uid,
      this.listingId,
      (requestId) => {
        this.acceptedRequestId.set(requestId);
        this.requestStatusLoading.set(false);
      },
      (error) => {
        this.requestStatusError.set(this.requests.errorMessage(error));
        this.requestStatusLoading.set(false);
      },
    );
    if (typeof this.requests.watchPendingForListing === 'function') {
      this.stopWatchingPending = this.requests.watchPendingForListing(
        this.uid,
        this.listingId,
        (requestId) => {
          this.pendingRequestId.set(requestId);
        },
        (error) => {
          this.requestStatusError.set(
            `Pending request lookup failed: ${this.requests.errorMessage(error)}`,
          );
          this.requestStatusLoading.set(false);
        },
      );
    }
  }

  async loadListing(forceRefresh = false): Promise<void> {
    const token = this.loadTracker.next();
    this.isLoading.set(true);
    this.errorMessage.set('');
    this.isUnavailable.set(false);
    this.heroImageFailed.set(false);
    try {
      const listing = forceRefresh
        ? await this.service.getPublicListingDetails(this.listingId, true)
        : await this.service.getPublicListingDetails(this.listingId);
      if (!this.loadTracker.isLatest(token)) return;
      if (listing) {
        this.listing.set(listing);
        this.seo?.updateSeo({
          title: `${listing.title} — ${listing.city}, ${listing.country} — Openstay`,
          description: listing.description
            ? `${listing.description.slice(0, 150)}...`
            : `Discover ${listing.title} in ${listing.city}, hosted by ${listing.host?.displayName || 'local host'}.`,
          image: this.heroImageUrl(),
          structuredData: {
            '@context': 'https://schema.org',
            '@type': 'LodgingBusiness',
            name: listing.title,
            description: listing.description,
            address: {
              '@type': 'PostalAddress',
              addressLocality: listing.city,
              addressCountry: listing.country,
            },
          },
        });
      } else {
        this.listing.set(null);
        this.isUnavailable.set(true);
      }
    } catch (error) {
      if (!this.loadTracker.isLatest(token)) return;
      this.errorMessage.set(this.service.getErrorMessage(error));
    } finally {
      if (this.loadTracker.isLatest(token)) {
        this.isLoading.set(false);
      }
    }
  }

  accommodationLabel(value: string): string {
    return formatDisplayLabel(value);
  }

  amenityIcon(value: string): string {
    return getAmenityIcon(value);
  }

  hostInitials(name: string): string {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'OH';
    return parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('');
  }

  onHeroImageError(): void {
    this.heroImageFailed.set(true);
  }
}
