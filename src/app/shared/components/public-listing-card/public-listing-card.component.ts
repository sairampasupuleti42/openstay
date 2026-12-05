import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { PublicListingSummary } from '../../../core/models/listing.model';
import { formatDisplayLabel } from '../../utils/stay-ui-helpers';

@Component({
  selector: 'app-public-listing-card',
  imports: [RouterLink, MatIconModule],
  templateUrl: './public-listing-card.component.html',
  styleUrl: './public-listing-card.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PublicListingCardComponent {
  readonly listing = input.required<PublicListingSummary>();

  accommodationLabel(value: string): string {
    return formatDisplayLabel(value);
  }
}
