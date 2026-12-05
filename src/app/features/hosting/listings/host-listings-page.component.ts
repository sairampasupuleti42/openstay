import { DatePipe } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import {
  createAsyncGenerationTracker,
} from '../../../core/hosting/host-traveler-workflow-logic';
import { Listing, ListingStatus } from '../../../core/models/listing.model';
import { ListingService } from '../../../core/services/listing.service';

type ListingAction = 'publish' | 'pause' | 'resume' | 'archive';
type PublicationAction = 'publish' | 'resume';

@Component({
  selector: 'app-host-listings-page',
  imports: [DatePipe, MatButtonModule, RouterLink],
  templateUrl: './host-listings-page.component.html',
  styleUrl: './host-listings-page.component.scss',
})
export class HostListingsPageComponent implements OnInit {
  private readonly listingsService = inject(ListingService);
  private readonly loadTracker = createAsyncGenerationTracker();
  readonly listings = signal<Listing[]>([]);
  readonly isLoading = signal(true);
  readonly isLoadingMore = signal(false);
  readonly hasMore = signal(false);
  readonly pendingAction = signal<string | null>(null);
  readonly publicationReview = signal<{ listingId: string; action: PublicationAction } | null>(null);
  readonly errorMessage = signal('');
  readonly successMessage = signal('');
  private readonly requestKeys = new Map<string, string>();

  ngOnInit(): void {
    void this.loadListings();
  }

  async loadListings(loadMore = false): Promise<void> {
    if (loadMore && (this.isLoadingMore() || !this.hasMore())) return;
    const token = this.loadTracker.next();
    if (loadMore) this.isLoadingMore.set(true);
    else this.isLoading.set(true);
    this.errorMessage.set('');
    try {
      const current = this.listings();
      const lastListing = loadMore ? current[current.length - 1] : undefined;
      const page = await this.listingsService.getOwnListings(20, lastListing);
      if (!this.loadTracker.isLatest(token)) return;
      this.listings.set(loadMore ? [...current, ...page] : page);
      this.hasMore.set(page.length === 20);
    } catch (error) {
      if (!this.loadTracker.isLatest(token)) return;
      this.errorMessage.set(this.listingsService.getErrorMessage(error));
    } finally {
      if (this.loadTracker.isLatest(token)) {
        this.isLoading.set(false);
        this.isLoadingMore.set(false);
      }
    }
  }

  statusLabel(status: ListingStatus): string {
    return status.charAt(0).toUpperCase() + status.slice(1);
  }

  isActionPendingFor(listingId: string): boolean {
    return this.pendingAction()?.startsWith(`${listingId}:`) ?? false;
  }

  requestPublicationReview(listing: Listing, action: PublicationAction): void {
    this.errorMessage.set('');
    this.successMessage.set('');
    this.publicationReview.set({ listingId: listing.listingId, action });
  }

  confirmPublicationReview(listing: Listing, action: PublicationAction): void {
    const review = this.publicationReview();
    if (review?.listingId !== listing.listingId || review.action !== action) return;
    this.publicationReview.set(null);
    void this.performReviewedAction(listing, action);
  }

  cancelPublicationReview(): void {
    this.publicationReview.set(null);
  }

  actionLabel(listing: Listing, action: ListingAction): string {
    if (this.pendingAction() === `${listing.listingId}:${action}`) {
      return action === 'publish' ? 'Publishing…'
        : action === 'pause' ? 'Pausing…'
          : action === 'resume' ? 'Resuming…'
            : 'Archiving…';
    }
    return action === 'publish' ? 'Publish'
      : action === 'pause' ? 'Pause'
        : action === 'resume' ? 'Resume'
          : 'Archive';
  }

  async performAction(listing: Listing, action: ListingAction): Promise<void> {
    if (action === 'publish' || action === 'resume') {
      this.errorMessage.set('Review the public listing text before publishing or resuming.');
      return;
    }
    await this.runAction(listing, action);
  }

  private async performReviewedAction(
    listing: Listing,
    action: PublicationAction,
  ): Promise<void> {
    await this.runAction(listing, action, true);
  }

  private async runAction(
    listing: Listing,
    action: ListingAction,
    publicContentReviewed?: true,
  ): Promise<void> {
    if (
      (action === 'publish' || action === 'resume')
      && publicContentReviewed !== true
    ) {
      this.errorMessage.set('Review the public listing text before publishing or resuming.');
      return;
    }
    const operationId = `${listing.listingId}:${action}`;
    if (this.pendingAction()) return;

    this.errorMessage.set('');
    this.successMessage.set('');
    this.pendingAction.set(operationId);
    const idempotencyKey = this.requestKeys.get(operationId) ?? globalThis.crypto.randomUUID();
    this.requestKeys.set(operationId, idempotencyKey);
    try {
      switch (action) {
        case 'publish':
          await this.listingsService.publishListing(
            listing.listingId,
            idempotencyKey,
            true,
          );
          break;
        case 'pause':
          await this.listingsService.pauseListing(listing.listingId, idempotencyKey);
          break;
        case 'resume':
          await this.listingsService.resumeListing(
            listing.listingId,
            idempotencyKey,
            true,
          );
          break;
        case 'archive':
          await this.listingsService.archiveListing(listing.listingId, idempotencyKey);
          break;
      }
      this.requestKeys.delete(operationId);
      const completed = action === 'publish' ? 'published'
        : action === 'pause' ? 'paused'
          : action === 'resume' ? 'resumed'
            : 'archived';
      this.successMessage.set(`Listing ${completed}.`);
      await this.loadListings();
    } catch (error) {
      if (this.isStaleListingRequest(error)) {
        this.requestKeys.delete(operationId);
        await this.loadListings();
        if (!this.errorMessage()) {
          this.errorMessage.set('This listing changed. Review its current status before trying again.');
        }
        return;
      }
      this.errorMessage.set(this.listingsService.getErrorMessage(error));
    } finally {
      this.pendingAction.set(null);
    }
  }

  private isStaleListingRequest(error: unknown): boolean {
    return typeof error === 'object'
      && error !== null
      && 'details' in error
      && typeof error.details === 'object'
      && error.details !== null
      && 'reason' in error.details
      && error.details.reason === 'stale-listing-request';
  }
}
