import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { Router } from '@angular/router';
import {
  CURATED_STAY_PLANNERS,
  DESTINATION_GALLERY_PHOTOS,
  DESTINATION_SUGGESTIONS,
  DestinationGalleryPhoto,
  HERO_BANNER_IMAGE,
  TRAVELER_EXPERIENCES,
  getVisibleWindow,
  wrapCarouselIndex,
} from './home-gallery.data';
import { buildHomeExploreQueryParams } from '../../shared/utils/stay-ui-helpers';
import { HomeShowcase } from './home-showcase';

@Component({
  selector: 'app-home-page',
  imports: [ReactiveFormsModule, MatButtonModule, MatIconModule, HomeShowcase],
  templateUrl: './home-page.component.html',
  styleUrl: './home-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown.escape)': 'closeLightbox()',
  },
})
export class HomePageComponent implements OnInit {
  private readonly router = inject(Router);
  readonly destinationControl = new FormControl('', { nonNullable: true });
  readonly accommodationControl = new FormControl('', { nonNullable: true });
  readonly guestsControl = new FormControl(0, { nonNullable: true });
  readonly heroSearchForm = new FormGroup({
    destination: this.destinationControl,
    accommodationType: this.accommodationControl,
    minimumGuests: this.guestsControl,
  });
  readonly isLoading = signal(true);

  readonly heroImage = HERO_BANNER_IMAGE;
  readonly suggestions = DESTINATION_SUGGESTIONS;
  readonly curatedStays = CURATED_STAY_PLANNERS;
  readonly galleryPhotos = DESTINATION_GALLERY_PHOTOS;
  readonly experiences = TRAVELER_EXPERIENCES;

  readonly galleryIndex = signal(0);
  readonly experienceIndex = signal(0);
  readonly activeLightboxPhoto = signal<DestinationGalleryPhoto | null>(null);
  readonly failedImageUrls = signal<ReadonlySet<string>>(new Set());

  readonly visibleGalleryPhotos = computed(() =>
    getVisibleWindow(this.galleryPhotos, this.galleryIndex(), 4),
  );

  readonly visibleExperiences = computed(() =>
    getVisibleWindow(this.experiences, this.experienceIndex(), 3),
  );

  ngOnInit(): void {
    setTimeout(() => {
      this.isLoading.set(false);
    }, 300);
  }

  chooseDestination(destination: string): void {
    this.destinationControl.setValue(destination);
  }

  search(): void {
    const queryParams = buildHomeExploreQueryParams({
      destination: this.destinationControl.value,
      accommodationType: this.accommodationControl.value,
      minimumGuests: Number(this.guestsControl.value) || 0,
    });
    void this.router.navigate(['/explore'], { queryParams });
  }

  exploreStay(destination: string): void {
    void this.router.navigate(['/explore'], {
      queryParams: destination ? { destination } : {},
    });
  }

  stepGallery(delta: number): void {
    this.galleryIndex.update((index) =>
      wrapCarouselIndex(index, delta, this.galleryPhotos.length),
    );
  }

  stepExperiences(delta: number): void {
    this.experienceIndex.update((index) =>
      wrapCarouselIndex(index, delta, this.experiences.length),
    );
  }

  openLightbox(photo: DestinationGalleryPhoto): void {
    this.activeLightboxPhoto.set(photo);
  }

  closeLightbox(): void {
    this.activeLightboxPhoto.set(null);
  }

  markImageFailed(url: string): void {
    this.failedImageUrls.update((current) => {
      const next = new Set(current);
      next.add(url);
      return next;
    });
  }

  isImageFailed(url: string): boolean {
    return this.failedImageUrls().has(url);
  }

  starList(rating: number): number[] {
    return Array.from({ length: rating }, (_, index) => index);
  }
}
