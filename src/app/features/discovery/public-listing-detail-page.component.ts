import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { PublicListingDetails } from '../../core/models/listing.model';
import { AuthService } from '../../core/auth/auth.service';
import { HostingRequestService } from '../../core/services/hosting-request.service';
import { ListingService } from '../../core/services/listing.service';

@Component({
  selector: 'app-public-listing-detail-page',
  imports: [MatButtonModule, RouterLink],
  templateUrl: './public-listing-detail-page.component.html',
  styleUrl: './public-listing-detail-page.component.scss',
})
export class PublicListingDetailPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly service = inject(ListingService);
  private readonly auth = inject(AuthService);
  private readonly requests = inject(HostingRequestService);
  private readonly destroyRef = inject(DestroyRef);
  readonly listing = signal<PublicListingDetails | null>(null);
  readonly isLoading = signal(true);
  readonly errorMessage = signal('');
  readonly isUnavailable = signal(false);
  readonly acceptedRequestId = signal<string | null>(null);
  readonly requestStatusLoading = signal(true);
  readonly requestStatusError = signal('');
  private listingId = '';
  private uid = '';
  private stopWatching?: () => void;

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
      this.stopWatching?.();
    });
    void this.loadListing();
  }

  watchRequestStatus(): void {
    this.stopWatching?.();
    this.stopWatching = undefined;
    this.acceptedRequestId.set(null);
    this.requestStatusError.set('');
    this.requestStatusLoading.set(!!this.uid);
    if (!this.uid) return;
    this.stopWatching = this.requests.watchAcceptedForListing(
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
  }

  async loadListing(): Promise<void> {
    this.isLoading.set(true);
    this.errorMessage.set('');
    this.isUnavailable.set(false);
    try {
      const listing = await this.service.getPublicListingDetails(this.listingId);
      if (listing) this.listing.set(listing);
      else {
        this.listing.set(null);
        this.isUnavailable.set(true);
      }
    } catch (error) {
      this.errorMessage.set(this.service.getErrorMessage(error));
    } finally {
      this.isLoading.set(false);
    }
  }

  accommodationLabel(value: string): string {
    return value.replaceAll('_', ' ');
  }
}
