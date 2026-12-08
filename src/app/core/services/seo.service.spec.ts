import { TestBed } from '@angular/core/testing';
import { Meta, Title } from '@angular/platform-browser';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SEO_CONFIG, SeoService } from './seo.service';

describe('SeoService', () => {
  let service: SeoService;
  let titleService: Title;
  let metaService: Meta;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [SeoService],
    });
    service = TestBed.inject(SeoService);
    titleService = TestBed.inject(Title);
    metaService = TestBed.inject(Meta);
  });

  it('sets default SEO metadata when empty config provided', () => {
    service.updateSeo({});
    expect(titleService.getTitle()).toBe(DEFAULT_SEO_CONFIG.title);
    expect(metaService.getTag('name="description"')?.content).toBe(DEFAULT_SEO_CONFIG.description);
    expect(metaService.getTag('name="robots"')?.content).toContain('index, follow');
    expect(metaService.getTag('property="og:title"')?.content).toBe(DEFAULT_SEO_CONFIG.title);
  });

  it('updates title, description, and sets noindex robots when requested', () => {
    service.updateSeo({
      title: 'Member Account Settings — Openstay',
      description: 'Manage your Openstay account credentials and preferences.',
      noindex: true,
    });

    expect(titleService.getTitle()).toBe('Member Account Settings — Openstay');
    expect(metaService.getTag('name="description"')?.content).toBe(
      'Manage your Openstay account credentials and preferences.',
    );
    expect(metaService.getTag('name="robots"')?.content).toBe('noindex, nofollow');
  });

  it('creates and removes dynamic JSON-LD structured data script', () => {
    const schema = {
      '@context': 'https://schema.org',
      '@type': 'LodgingBusiness',
      name: 'Alpine Chalet',
    };

    service.setStructuredData(schema, 'test-schema-script');
    const script = document.getElementById('test-schema-script');
    expect(script).toBeTruthy();
    expect(script?.textContent).toContain('LodgingBusiness');

    service.removeStructuredData('test-schema-script');
    expect(document.getElementById('test-schema-script')).toBeNull();
  });
});
