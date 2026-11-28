import { DatePipe } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Listing } from '../../../core/models/listing.model';
import { ListingService } from '../../../core/services/listing.service';

@Component({
  selector: 'app-listing-detail-page',
  imports: [DatePipe, MatButtonModule, RouterLink],
  templateUrl: './listing-detail-page.component.html',
  styleUrl: './listing-detail-page.component.scss',
})
export class ListingDetailPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly listingsService = inject(ListingService);
  readonly listing = signal<Listing | null>(null);
  readonly isLoading = signal(true);
  readonly errorMessage = signal('');

  async ngOnInit(): Promise<void> {
    const listingId = this.route.snapshot.paramMap.get('listingId');
    if (!listingId) {
      this.errorMessage.set('This listing could not be found.');
      this.isLoading.set(false);
      return;
    }
    try {
      const listing = await this.listingsService.getOwnListing(listingId);
      if (!listing) this.errorMessage.set('This listing could not be found.');
      else this.listing.set(listing);
    } catch (error) {
      this.errorMessage.set(this.listingsService.getErrorMessage(error));
    } finally {
      this.isLoading.set(false);
    }
  }

  statusLabel(status: Listing['status']): string {
    return status.charAt(0).toUpperCase() + status.slice(1);
  }

  accommodationLabel(value: string): string {
    return value.replaceAll('_', ' ');
  }
}
