import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import {
  CuratedStayPlanner,
  DestinationGalleryPhoto,
  getVisibleWindow,
  wrapCarouselIndex,
} from './home-gallery.data';

@Component({
  selector: 'app-home-featured-sections',
  imports: [MatIconModule],
  templateUrl: './home-featured-sections.component.html',
  styleUrl: './home-featured-sections.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomeFeaturedSectionsComponent {
  readonly galleryPhotos = input.required<readonly DestinationGalleryPhoto[]>();
  readonly curatedStays = input.required<readonly CuratedStayPlanner[]>();
  readonly failedImageUrls = input.required<ReadonlySet<string>>();
  readonly exploreRequested = output<string>();
  readonly imageFailed = output<string>();
  readonly photoSelected = output<DestinationGalleryPhoto>();
  readonly galleryIndex = signal(0);

  readonly visibleGalleryPhotos = computed(() =>
    getVisibleWindow(this.galleryPhotos(), this.galleryIndex(), 4),
  );

  stepGallery(delta: number): void {
    this.galleryIndex.update((index) =>
      wrapCarouselIndex(index, delta, this.galleryPhotos().length),
    );
  }

  isImageFailed(url: string): boolean {
    return this.failedImageUrls().has(url);
  }
}
