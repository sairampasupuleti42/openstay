import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { PwaStatusService } from '../../../core/services/pwa-status.service';

@Component({
  selector: 'app-offline-indicator',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule],
  templateUrl: './offline-indicator.html',
  styleUrl: './offline-indicator.scss',
})
export class OfflineIndicator {
  readonly pwa = inject(PwaStatusService);
}
