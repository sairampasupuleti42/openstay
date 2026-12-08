import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { TranslatePipe } from '@ngx-translate/core';
import { PwaInstallService } from '../../../core/services/pwa-install.service';

@Component({
  selector: 'app-install-banner',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, TranslatePipe],
  templateUrl: './install-banner.html',
  styleUrl: './install-banner.scss',
})
export class InstallBanner {
  readonly pwaInstall = inject(PwaInstallService);

  async installApp(): Promise<void> {
    await this.pwaInstall.promptInstall('desktop_banner');
  }

  dismiss(): void {
    this.pwaInstall.dismissBanner();
  }
}
