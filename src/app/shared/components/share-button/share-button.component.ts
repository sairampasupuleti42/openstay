import { ChangeDetectionStrategy, Component, input, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { ShareService } from '../../../core/services/share.service';

@Component({
  selector: 'app-share-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule],
  templateUrl: './share-button.component.html',
  styleUrl: './share-button.component.scss',
})
export class ShareButtonComponent {
  private readonly shareService = inject(ShareService);

  readonly title = input<string>('');
  readonly text = input<string>('');
  readonly url = input<string>('');
  readonly buttonLabel = input<string>('Share');
  readonly variant = input<'stroked' | 'flat' | 'icon'>('stroked');

  readonly feedback = this.shareService.feedbackMessage;
  readonly isSharing = signal(false);

  async share(): Promise<void> {
    if (this.isSharing()) return;
    this.isSharing.set(true);
    try {
      await this.shareService.share({
        title: this.title(),
        text: this.text(),
        url: this.url() || undefined,
      });
    } finally {
      this.isSharing.set(false);
    }
  }
}
