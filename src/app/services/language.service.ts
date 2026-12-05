import { Injectable, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { APP_TRANSLATIONS } from './default-translations';

export interface LanguageOption {
  readonly code: string;
  readonly label: string;
  readonly nativeLabel: string;
}

export const LANGUAGE_STORAGE_KEY = 'openstay_language';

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

  constructor(private readonly translate: TranslateService) {
    // Synchronously preload default translations so translations resolve immediately in tests, SSR, and before HTTP fetches complete
    Object.entries(APP_TRANSLATIONS).forEach(([code, translations]) => {
      this.translate.setTranslation(code, translations as any, true);
    });

    this.translate.onLangChange.subscribe((event) => {
      this.currentLang.set(event.lang);
    });
  }

  isSupported(code: string): boolean {
    return this.supportedLanguages.some((lang) => lang.code === code);
  }

  setInitialAppLanguage(): void {
    this.translate.setFallbackLang('en');
    let initial = 'en';

    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      try {
        const stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
        if (stored && this.isSupported(stored)) {
          initial = stored;
        }
      } catch {
        // Ignore localStorage access failures (e.g. storage disabled or quota exceeded)
      }
    }

    if (initial === 'en') {
      const browserLang = this.translate.getBrowserLang();
      if (browserLang && this.isSupported(browserLang)) {
        initial = browserLang;
      }
    }

    this.translate.use(initial);
    this.currentLang.set(initial);
  }

  changeLanguage(language: string): void {
    if (!this.isSupported(language)) {
      return;
    }

    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      try {
        window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
      } catch {
        // Ignore localStorage write failures
      }
    }

    this.translate.use(language);
    this.currentLang.set(language);
  }
}
