import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { LanguageOption, LanguageService, SUPPORTED_LANGUAGES } from '../../../services/language.service';

@Component({
  selector: 'app-footer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatIconModule, TranslatePipe],
  templateUrl: './app-footer.component.html',
  styleUrl: './app-footer.component.scss',
})
export class AppFooter {
  readonly languageService = inject(LanguageService);
  readonly supportedLanguages: readonly LanguageOption[] = SUPPORTED_LANGUAGES;
  readonly currentYear = new Date().getFullYear();

  changeLanguage(languageCode: string): void {
    this.languageService.changeLanguage(languageCode);
  }
}
