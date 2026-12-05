import { DatePipe } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  createAsyncGenerationTracker,
  getAllowedHostListingActions,
} from '../../../core/hosting/host-traveler-workflow-logic';
import { Listing } from '../../../core/models/listing.model';
import { ListingService } from '../../../core/services/listing.service';

type ListingAction = 'publish' | 'pause' | 'resume' | 'archive';
type PublicationAction = 'publish' | 'resume';

@Component({
  selector: 'app-listing-detail-page',
  imports: [DatePipe, MatButtonModule, RouterLink],
  templateUrl: './listing-detail-page.component.html',
  styleUrl: './listing-detail-page.component.scss',
})
export class ListingDetailPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly listingsService = inject(ListingService);
  private readonly loadTracker = createAsyncGenerationTracker();
  private readonly requestKeys = new Map<string, string>();
  private listingId = '';
  readonly listing = signal<Listing | null>(null);
  readonly isLoading = signal(true);
  readonly errorMessage = signal('');
  readonly actionError = signal('');
  readonly successMessage = signal('');
  readonly pendingAction = signal<ListingAction | null>(null);
  readonly publicationReview = signal<PublicationAction | null>(null);

  ngOnInit(): void {
    this.listingId = this.route.snapshot.paramMap.get('listingId') ?? '';
    void this.loadListing();
  }

  async loadListing(): Promise<void> {
    if (!this.listingId) {
      this.errorMessage.set('This listing could not be found.');
      this.isLoading.set(false);
      return;
    }
    const token = this.loadTracker.next();
    this.isLoading.set(true);
    this.errorMessage.set('');
    try {
      const listing = await this.listingsService.getOwnListing(this.listingId);
      if (!this.loadTracker.isLatest(token)) return;
      if (!listing) {
        this.listing.set(null);
        this.errorMessage.set('This listing could not be found.');
      } else {
        this.listing.set(listing);
      }
    } catch (error) {
      if (!this.loadTracker.isLatest(token)) return;
      this.errorMessage.set(this.listingsService.getErrorMessage(error));
    } finally {
      if (this.loadTracker.isLatest(token)) {
        this.isLoading.set(false);
      }
    }
  }

  allowedActions() {
    const saved = this.listing();
    return saved ? getAllowedHostListingActions(saved.status) : null;
  }

  statusLabel(status: Listing['status']): string {
    return status.charAt(0).toUpperCase() + status.slice(1);
  }

  statusGuidance(status: Listing['status']): string {
    switch (status) {
      case 'draft':
        return 'This listing is a private draft. Review all fields before publishing it to traveler discovery.';
      case 'published':
        return 'This listing is published and discoverable in Explore.';
      case 'paused':
        return 'This listing is paused and hidden from Explore. Existing requests remain accessible.';
      case 'archived':
        return 'This listing is archived and can no longer be published or edited.';
    }
  }

  accommodationLabel(value: string): string {
    return value.replaceAll('_', ' ');
  }

  requestPublicationReview(action: PublicationAction): void {
    this.actionError.set('');
    this.successMessage.set('');
    this.publicationReview.set(action);
  }

  cancelPublicationReview(): void {
    this.publicationReview.set(null);
  }

  async confirmPublicationReview(action: PublicationAction): Promise<void> {
    if (this.publicationReview() !== action) return;
    this.publicationReview.set(null);
    await this.runLifecycleAction(action, true);
  }

  async performAction(action: ListingAction): Promise<void> {
    if (action === 'publish' || action === 'resume') {
      this.actionError.set('Review the public listing text before publishing or resuming.');
      return;
    }
    await this.runLifecycleAction(action);
  }

  private async runLifecycleAction(
    action: ListingAction,
    publicContentReviewed?: true,
  ): Promise<void> {
    const current = this.listing();
    if (!current || this.pendingAction()) return;
    if ((action === 'publish' || action === 'resume') && publicContentReviewed !== true) {
      this.actionError.set('Review the public listing text before publishing or resuming.');
      return;
    }

    const operationId = `${current.listingId}:${action}`;
    this.actionError.set('');
    this.successMessage.set('');
    this.pendingAction.set(action);
    const idempotencyKey = this.requestKeys.get(operationId) ?? globalThis.crypto.randomUUID();
    this.requestKeys.set(operationId, idempotencyKey);

    try {
      switch (action) {
        case 'publish':
          await this.listingsService.publishListing(current.listingId, idempotencyKey, true);
          break;
        case 'pause':
          await this.listingsService.pauseListing(current.listingId, idempotencyKey);
          break;
        case 'resume':
          await this.listingsService.resumeListing(current.listingId, idempotencyKey, true);
          break;
        case 'archive':
          await this.listingsService.archiveListing(current.listingId, idempotencyKey);
          break;
      }
      this.requestKeys.delete(operationId);
      const completed = action === 'publish' ? 'published'
        : action === 'pause' ? 'paused'
          : action === 'resume' ? 'resumed'
            : 'archived';
      this.successMessage.set(`Listing ${completed}.`);
      await this.loadListing();
    } catch (error) {
      if (this.isStaleListingRequest(error)) {
        this.requestKeys.delete(operationId);
        await this.loadListing();
        if (!this.actionError()) {
          this.actionError.set('This listing changed. Review its current status before trying again.');
        }
        return;
      }
      this.actionError.set(this.listingsService.getErrorMessage(error));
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
