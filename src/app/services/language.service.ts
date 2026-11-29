import { Injectable, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';

export interface LanguageOption {
  readonly code: string;
  readonly label: string;
  readonly nativeLabel: string;
}

export const SUPPORTED_LANGUAGES: readonly LanguageOption[] = [
  { code: 'en', label: 'English', nativeLabel: 'English' },
  { code: 'fr', label: 'French', nativeLabel: 'Français' },
  { code: 'es', label: 'Spanish', nativeLabel: 'Español' },
  { code: 'de', label: 'German', nativeLabel: 'Deutsch' },
  { code: 'it', label: 'Italian', nativeLabel: 'Italiano' },
  { code: 'ar', label: 'Arabic', nativeLabel: 'العربية' },
  { code: 'zh-Hans', label: 'Chinese (Simplified)', nativeLabel: '简体中文' },
  { code: 'ja', label: 'Japanese', nativeLabel: '日本語' },
  { code: 'kn', label: 'Kannada', nativeLabel: 'ಕನ್ನಡ' },
  { code: 'ml', label: 'Malayalam', nativeLabel: 'മലയാളം' },
  { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்' },
  { code: 'te', label: 'Telugu', nativeLabel: 'తెలుగు' },
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी' },
  { code: 'en-GB', label: 'English (UK)', nativeLabel: 'English (UK)' },
  { code: 'en-IN', label: 'English (India)', nativeLabel: 'English (India)' },
];

@Injectable({
  providedIn: 'root'
})
export class LanguageService {
  readonly supportedLanguages = SUPPORTED_LANGUAGES;
  readonly currentLang = signal<string>('en');

  constructor(private translate: TranslateService) {
    this.translate.onLangChange.subscribe((event) => {
      this.currentLang.set(event.lang);
    });
  }

  setInitialAppLanguage() {
    this.translate.setFallbackLang('en');
    const browserLang = this.translate.getBrowserLang();
    const resolved = browserLang?.match(/en|fr|es|de|it|ar|zh-Hans|ja|kn|ml|ta|te|hi|en-GB|en-IN/)
      ? browserLang
      : 'en';
    this.translate.use(resolved);
    this.currentLang.set(resolved);
  }

  changeLanguage(language: string) {
    this.translate.use(language);
    this.currentLang.set(language);
  }
}

