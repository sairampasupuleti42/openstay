import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  PLATFORM_ID,
  inject,
  signal,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { Router, RouterLink } from '@angular/router';
import { PublicListingSummary } from '../../core/models/listing.model';
import { ListingService } from '../../core/services/listing.service';
import { getOfflineActionNotice } from '../../core/services/network-status-logic';
import { HomeFeaturedSectionsComponent } from './home-featured-sections.component';
import { HomeShowcase } from './home-showcase';
import { buildHomeExploreQueryParams } from '../../shared/utils/stay-ui-helpers';

const HERO_IMAGE = {
  url: '/assets/images/hero_alpine_lake_1796131847088.jpg',
  alt: 'Forest-covered mountains surrounding a calm alpine lake',
} as const;

@Component({
  selector: 'app-home-page',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatIconModule,
    RouterLink,
    HomeFeaturedSectionsComponent,
    HomeShowcase,
  ],
  templateUrl: './home-page.component.html',
  styleUrl: './home-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomePageComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly listingService = inject(ListingService);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  readonly destinationControl = new FormControl('', { nonNullable: true });
  readonly accommodationControl = new FormControl('', { nonNullable: true });
  readonly guestsControl = new FormControl(0, { nonNullable: true });
  readonly heroSearchForm = new FormGroup({
    destination: this.destinationControl,
    accommodationType: this.accommodationControl,
    minimumGuests: this.guestsControl,
  });
  readonly heroImage = HERO_IMAGE;
  readonly heroImageFailed = signal(false);
  readonly featuredListings = signal<PublicListingSummary[]>([]);
  readonly isLoadingFeatured = signal(true);
  readonly featuredError = signal('');
  private featuredRequestInFlight = false;

  ngOnInit(): void {
    if (this.isBrowser) void this.loadFeaturedListings();
  }

  search(): void {
    const queryParams = buildHomeExploreQueryParams({
      destination: this.destinationControl.value,
      accommodationType: this.accommodationControl.value,
      minimumGuests: Number(this.guestsControl.value) || 0,
    });
    void this.router.navigate(['/explore'], { queryParams });
  }

  searchExplore(): void {
    void this.router.navigate(['/explore']);
  }

  async loadFeaturedListings(): Promise<void> {
    if (this.featuredRequestInFlight) return;
    this.featuredRequestInFlight = true;
    this.isLoadingFeatured.set(true);
    this.featuredError.set('');

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.featuredError.set(getOfflineActionNotice('Featured published stays'));
      this.isLoadingFeatured.set(false);
      this.featuredRequestInFlight = false;
      return;
    }

    try {
      const page = await this.listingService.searchPublishedListings({}, 6);
      this.featuredListings.set(page.items);
    } catch (error) {
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      this.featuredError.set(
        isOffline
          ? getOfflineActionNotice('Featured published stays')
          : this.listingService.getErrorMessage(error),
      );
    } finally {
      this.isLoadingFeatured.set(false);
      this.featuredRequestInFlight = false;
    }
  }
}
