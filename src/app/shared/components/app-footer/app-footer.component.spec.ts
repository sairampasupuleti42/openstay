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

  it('renders links to legal policies (Privacy Policy and Terms of Service)', () => {
    const el = fixture.nativeElement as HTMLElement;
    const links = Array.from(el.querySelectorAll('.footer-nav-list a')) as HTMLAnchorElement[];
    const hrefs = links.map((l) => l.getAttribute('href') || l.getAttribute('routerLink'));

    expect(hrefs.some((h) => h?.includes('privacy'))).toBe(true);
    expect(hrefs.some((h) => h?.includes('terms'))).toBe(true);
  });

  it('renders accessible social media contact icons with external links', () => {
    const el = fixture.nativeElement as HTMLElement;
    const socialLinks = Array.from(el.querySelectorAll('.social-icon-btn')) as HTMLAnchorElement[];

    expect(socialLinks.length).toBeGreaterThanOrEqual(4);
    socialLinks.forEach((link) => {
      expect(link.getAttribute('aria-label')).toBeTruthy();
      expect(link.getAttribute('title')).toBeTruthy();
      if (link.getAttribute('href')?.startsWith('http')) {
        expect(link.getAttribute('target')).toBe('_blank');
        expect(link.getAttribute('rel')).toContain('noopener');
      }
    });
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
