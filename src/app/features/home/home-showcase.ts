import { ChangeDetectionStrategy, Component, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

@Component({
  selector: 'app-home-showcase',
  imports: [MatIconModule],
  templateUrl: './home-showcase.html',
  styleUrl: './home-showcase.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomeShowcase {
  readonly browseRequested = output<void>();
}
