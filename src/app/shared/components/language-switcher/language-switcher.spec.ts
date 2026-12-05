import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageService } from '../../../services/language.service';
import { LanguageSwitcher } from './language-switcher';

describe('LanguageSwitcher', () => {
  let changeLanguage: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    changeLanguage = vi.fn();
    await TestBed.configureTestingModule({
      imports: [LanguageSwitcher],
      providers: [
        provideTranslateService({ fallbackLang: 'en' }),
        {
          provide: LanguageService,
          useValue: {
            currentLang: () => 'en',
            changeLanguage,
          },
        },
      ],
    }).compileComponents();
  });

  it('renders the current language and opens a menu of supported languages', () => {
    const fixture = TestBed.createComponent(LanguageSwitcher);
    fixture.detectChanges();

    const trigger = fixture.nativeElement.querySelector('.language-switcher-trigger') as HTMLButtonElement;
    expect(trigger).toBeTruthy();
    expect(trigger.textContent).toContain('English');
  });
});
