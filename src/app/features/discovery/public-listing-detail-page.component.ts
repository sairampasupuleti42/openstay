import { Component, OnInit, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { PublicListingDetails } from '../../core/models/listing.model';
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
  readonly listing = signal<PublicListingDetails | null>(null);
  readonly isLoading = signal(true);
  readonly errorMessage = signal('');
  readonly isUnavailable = signal(false);
  private listingId = '';

  ngOnInit(): void {
    this.listingId = this.route.snapshot.paramMap.get('listingId') ?? '';
    if (!this.listingId) {
      this.isUnavailable.set(true);
      this.isLoading.set(false);
      return;
    }
    void this.loadListing();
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
