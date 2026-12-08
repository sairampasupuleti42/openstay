import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, inject } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs/operators';

export interface SeoConfig {
  title?: string;
  description?: string;
  keywords?: string;
  image?: string;
  url?: string;
  type?: string;
  noindex?: boolean;
  structuredData?: Record<string, unknown>;
}

export const DEFAULT_SEO_CONFIG: Required<Omit<SeoConfig, 'structuredData' | 'noindex'>> = {
  title: 'Openstay — Local hosts. Meaningful stays.',
  description:
    'Discover local hosts and meaningful cultural exchange with Openstay. Connect with community hosts, find peaceful nature stays, and travel better together.',
  keywords:
    'community stays, cultural exchange, local hosts, nature retreats, travel hospitality, verified hosts, authentic lodging',
  image: 'https://openstay.org/og-image.jpg',
  url: 'https://openstay.org/',
  type: 'website',
};

@Injectable({ providedIn: 'root' })
export class SeoService {
  private readonly titleService = inject(Title);
  private readonly metaService = inject(Meta);
  private readonly document = inject(DOCUMENT);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  updateSeo(config: SeoConfig = {}): void {
    const title = config.title?.trim() || DEFAULT_SEO_CONFIG.title;
    const description = config.description?.trim() || DEFAULT_SEO_CONFIG.description;
    const keywords = config.keywords?.trim() || DEFAULT_SEO_CONFIG.keywords;
    const image = config.image?.trim() || DEFAULT_SEO_CONFIG.image;
    const type = config.type?.trim() || DEFAULT_SEO_CONFIG.type;

    let url = config.url?.trim();
    if (!url && this.isBrowser && typeof window !== 'undefined') {
      url = `${window.location.origin}${window.location.pathname}`;
    }
    if (!url) {
      url = DEFAULT_SEO_CONFIG.url;
    }

    // 1. Standard HTML Head Metadata
    this.titleService.setTitle(title);
    this.metaService.updateTag({ name: 'description', content: description });
    this.metaService.updateTag({ name: 'keywords', content: keywords });
    this.metaService.updateTag({
      name: 'robots',
      content: config.noindex
        ? 'noindex, nofollow'
        : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
    });

    // 2. OpenGraph Meta Tags
    this.metaService.updateTag({ property: 'og:site_name', content: 'Openstay' });
    this.metaService.updateTag({ property: 'og:title', content: title });
    this.metaService.updateTag({ property: 'og:description', content: description });
    this.metaService.updateTag({ property: 'og:type', content: type });
    this.metaService.updateTag({ property: 'og:url', content: url });
    this.metaService.updateTag({ property: 'og:image', content: image });

    // 3. Twitter Cards
    this.metaService.updateTag({ name: 'twitter:card', content: 'summary_large_image' });
    this.metaService.updateTag({ name: 'twitter:title', content: title });
    this.metaService.updateTag({ name: 'twitter:description', content: description });
    this.metaService.updateTag({ name: 'twitter:image', content: image });

    // 4. Canonical Link
    this.setCanonicalUrl(url);

    // 5. Dynamic JSON-LD Schema
    if (config.structuredData) {
      this.setStructuredData(config.structuredData);
    } else {
      this.removeStructuredData();
    }
  }

  setCanonicalUrl(url: string): void {
    try {
      let link: HTMLLinkElement | null = this.document.querySelector('link[rel="canonical"]');
      if (!link) {
        link = this.document.createElement('link');
        link.setAttribute('rel', 'canonical');
        this.document.head.appendChild(link);
      }
      link.setAttribute('href', url);
    } catch {
      // Graceful fallback in non-standard DOM environments
    }
  }

  setStructuredData(data: Record<string, unknown>, scriptId = 'openstay-dynamic-schema'): void {
    try {
      let script: HTMLScriptElement | null = this.document.getElementById(scriptId) as HTMLScriptElement | null;
      if (!script) {
        script = this.document.createElement('script');
        script.id = scriptId;
        script.type = 'application/ld+json';
        this.document.head.appendChild(script);
      }
      script.textContent = JSON.stringify(data);
    } catch {
      // Graceful fallback
    }
  }

  removeStructuredData(scriptId = 'openstay-dynamic-schema'): void {
    try {
      const script = this.document.getElementById(scriptId);
      if (script?.parentNode) {
        script.parentNode.removeChild(script);
      }
    } catch {
      // Graceful fallback
    }
  }

  initRouteListener(router: Router, activatedRoute: ActivatedRoute): void {
    router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe(() => {
        let currentRoute = activatedRoute.root;
        while (currentRoute.firstChild) {
          currentRoute = currentRoute.firstChild;
        }

        const data = currentRoute.snapshot.data;
        if (data && (data['title'] || data['description'] || data['noindex'])) {
          this.updateSeo({
            title: data['title'] as string | undefined,
            description: data['description'] as string | undefined,
            keywords: data['keywords'] as string | undefined,
            noindex: Boolean(data['noindex']),
          });
        }
      });
  }
}
