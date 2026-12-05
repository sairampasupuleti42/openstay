import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageService } from '../../../services/language.service';
import { AppFooter } from './app-footer.component';

describe('AppFooter', () => {
  let component: AppFooter;
  let fixture: ComponentFixture<AppFooter>;
  let changeLanguageSpy: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    changeLanguageSpy = vi.fn();
    await TestBed.configureTestingModule({
      imports: [AppFooter],
      providers: [
        provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        {
          provide: LanguageService,
          useValue: {
            currentLang: () => 'en',
            changeLanguage: changeLanguageSpy,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AppFooter);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('creates the footer component', () => {
    expect(component).toBeTruthy();
  });

  it('renders copyright information with current year', () => {
    const el = fixture.nativeElement as HTMLElement;
    const copyright = el.querySelector('.footer-copyright');
    expect(copyright?.textContent).toContain(new Date().getFullYear().toString());
    expect(copyright?.textContent).toContain('Openstay');
  });

  it('renders only links to existing community, support, hosting, and legal routes', () => {
    const el = fixture.nativeElement as HTMLElement;
    const allLinks = Array.from(el.querySelectorAll('a')) as HTMLAnchorElement[];
    const hrefs = allLinks.map((link) => link.getAttribute('href'));

    expect(hrefs).toContain('/');
    expect(hrefs).toContain('/explore');
    expect(hrefs).toContain('/community');
    expect(hrefs).toContain('/account/support');
    expect(hrefs).toContain('/account/trust/report');
    expect(hrefs).toContain('/hosting');
    expect(hrefs).toContain('/privacy');
    expect(hrefs).toContain('/terms');
    expect(hrefs.every((href) => !href?.startsWith('http'))).toBe(true);
  });

  it('changes language via LanguageService when selector changes', () => {
    const el = fixture.nativeElement as HTMLElement;
    const select = el.querySelector('#footer-language-select') as HTMLSelectElement;
    expect(select).toBeTruthy();

    select.value = 'es';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(changeLanguageSpy).toHaveBeenCalledWith('es');
  });
});
