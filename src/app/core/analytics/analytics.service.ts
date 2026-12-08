import { isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, inject } from '@angular/core';
import {
  AnalyticsEventName,
  AnalyticsEventPayloadMap,
  buildAnalyticsEvent,
} from './analytics-events';

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (
      command: 'event' | 'config' | 'js' | 'set' | 'consent',
      targetOrEvent: unknown,
      params?: Record<string, unknown>,
    ) => void;
  }
}

@Injectable({ providedIn: 'root' })
export class AnalyticsService {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  trackEvent<K extends AnalyticsEventName>(
    name: K,
    params?: AnalyticsEventPayloadMap[K],
  ): boolean {
    if (!this.isBrowser || typeof window === 'undefined') {
      return false;
    }

    const event = buildAnalyticsEvent(name, params);

    try {
      if (typeof window.gtag === 'function') {
        window.gtag('event', event.name, event.params);
        return true;
      }

      if (Array.isArray(window.dataLayer)) {
        window.dataLayer.push(['event', event.name, event.params]);
        return true;
      }
    } catch {
      return false;
    }

    return false;
  }
}
