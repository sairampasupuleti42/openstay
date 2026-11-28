import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PublicListingSummary } from '../../../core/models/listing.model';

@Component({
  selector: 'app-public-listing-card',
  imports: [RouterLink],
  templateUrl: './public-listing-card.component.html',
  styleUrl: './public-listing-card.component.scss',
})
export class PublicListingCardComponent {
  readonly listing = input.required<PublicListingSummary>();

  accommodationLabel(value: string): string {
    return value.replaceAll('_', ' ');
  }
}
