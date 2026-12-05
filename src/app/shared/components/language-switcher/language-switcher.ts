import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { LanguageService, LanguageOption, SUPPORTED_LANGUAGES } from '../../../services/language.service';

@Component({
  selector: 'app-language-switcher',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, MatMenuModule],
  templateUrl: './language-switcher.html',
  styleUrl: './language-switcher.scss',
})
export class LanguageSwitcher {
  readonly languageService = inject(LanguageService);
  readonly languages: readonly LanguageOption[] = SUPPORTED_LANGUAGES;
  readonly currentLanguageLabel = computed(() => {
    const current = (this.languageService as LanguageService).currentLang();
    const found = this.languages.find((l: LanguageOption) => l.code === current);
    return found ? found.nativeLabel : 'English';
  });

  getCurrentLang(): string {
    return (this.languageService as LanguageService).currentLang();
  }

  selectLanguage(code: string): void {
    (this.languageService as LanguageService).changeLanguage(code);
  }
}
