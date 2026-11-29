import { TestBed } from '@angular/core/testing';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LANGUAGE_STORAGE_KEY, LanguageService } from './language.service';

describe('LanguageService', () => {
  let service: LanguageService;
  let translate: TranslateService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService({ fallbackLang: 'en' }),
        LanguageService,
      ],
    });
    service = TestBed.inject(LanguageService);
    translate = TestBed.inject(TranslateService);
  });

  it('preloads default translations so navigation keys resolve immediately', () => {
    expect(translate.instant('NAV.HOME')).toBe('Home');
    expect(translate.instant('NAV.EXPLORE')).toBe('Explore');
    expect(translate.instant('NAV.SIGN_IN')).toBe('Sign in');
    expect(translate.instant('NAV.JOIN_OPENSTAY')).toBe('Join Openstay');
    expect(translate.instant('NAV.INSTALL_APP')).toBe('Install app');
  });

  it('persists selected language in browser storage and updates the signal', () => {
    const useSpy = vi.spyOn(translate, 'use');
    service.changeLanguage('es');

    expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('es');
    expect(service.currentLang()).toBe('es');
    expect(useSpy).toHaveBeenCalledWith('es');
  });

  it('does not persist unsupported language codes', () => {
    service.changeLanguage('xx_INVALID');
    expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBeNull();
    expect(service.currentLang()).toBe('en');
  });

  it('restores stored language on setInitialAppLanguage', () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, 'fr');
    const useSpy = vi.spyOn(translate, 'use');

    service.setInitialAppLanguage();

    expect(service.currentLang()).toBe('fr');
    expect(useSpy).toHaveBeenCalledWith('fr');
  });

  it('falls back to browser language when storage is empty', () => {
    vi.spyOn(translate, 'getBrowserLang').mockReturnValue('de');
    const useSpy = vi.spyOn(translate, 'use');

    service.setInitialAppLanguage();

    expect(service.currentLang()).toBe('de');
    expect(useSpy).toHaveBeenCalledWith('de');
  });

  it('falls back to en when both storage and browser language are unsupported', () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, 'unsupported_lang');
    vi.spyOn(translate, 'getBrowserLang').mockReturnValue('xx_unknown');
    const useSpy = vi.spyOn(translate, 'use');

    service.setInitialAppLanguage();

    expect(service.currentLang()).toBe('en');
    expect(useSpy).toHaveBeenCalledWith('en');
  });
});
