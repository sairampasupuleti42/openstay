import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { PublicListingSummary } from '../../../core/models/listing.model';

const LISTING_NATURE_IMAGES = [
  '/assets/images/nature_alpine_valley_1796131847851.jpg',
  '/assets/images/nature_terracotta_coast_1796131849453.jpg',
  '/assets/images/nature_bamboo_forest_1796131847754.jpg',
  '/assets/images/nature_fjord_waterfall_1796131848576.jpg',
  '/assets/images/nature_coastal_cliffs_1796131847109.jpg',
  '/assets/images/hero_alpine_lake_1796131847088.jpg',
] as const;

@Component({
  selector: 'app-public-listing-card',
  imports: [RouterLink, MatIconModule],
  templateUrl: './public-listing-card.component.html',
  styleUrl: './public-listing-card.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PublicListingCardComponent {
  readonly listing = input.required<PublicListingSummary>();
  readonly imageLoadFailed = signal(false);

  readonly scenicImageUrl = computed(() => {
    const id = this.listing().listingId || 'default';
    let hash = 0;
    for (let i = 0; i < id.length; i++) {
      hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
    }
    return LISTING_NATURE_IMAGES[hash % LISTING_NATURE_IMAGES.length];
  });

  accommodationLabel(value: string): string {
    return value.replaceAll('_', ' ');
  }

  onImageError(): void {
    this.imageLoadFailed.set(true);
  }
}
