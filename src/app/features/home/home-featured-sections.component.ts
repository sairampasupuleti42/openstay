import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { PublicListingSummary } from '../../core/models/listing.model';
import { PublicListingCardComponent } from '../../shared/components/public-listing-card/public-listing-card.component';

@Component({
  selector: 'app-home-featured-sections',
  imports: [MatIconModule, RouterLink, PublicListingCardComponent],
  templateUrl: './home-featured-sections.component.html',
  styleUrl: './home-featured-sections.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomeFeaturedSectionsComponent {
  readonly listings = input.required<PublicListingSummary[]>();
  readonly isLoading = input.required<boolean>();
  readonly errorMessage = input.required<string>();
  readonly retryRequested = output<void>();
}
