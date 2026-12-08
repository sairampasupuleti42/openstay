import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnalyticsService } from './analytics.service';

describe('AnalyticsService', () => {
  const originalGtagDescriptor = Object.getOwnPropertyDescriptor(window, 'gtag');
  const originalDataLayerDescriptor = Object.getOwnPropertyDescriptor(window, 'dataLayer');

  afterEach(() => {
    if (originalGtagDescriptor) {
      Object.defineProperty(window, 'gtag', originalGtagDescriptor);
    } else {
      delete window.gtag;
    }
    if (originalDataLayerDescriptor) {
      Object.defineProperty(window, 'dataLayer', originalDataLayerDescriptor);
    } else {
      delete window.dataLayer;
    }
    vi.restoreAllMocks();
  });

  it('sends sanitized custom events through window.gtag', () => {
    const gtagSpy = vi.fn();
    window.gtag = gtagSpy;

    const analytics = TestBed.inject(AnalyticsService);
    const dispatched = analytics.trackEvent('sign_up_success', {
      method: 'password',
      email: 'hidden@example.com',
      uid: 'secret-uid',
    } as never);

    expect(dispatched).toBe(true);
    expect(gtagSpy).toHaveBeenCalledWith('event', 'sign_up_success', { method: 'password' });
  });

  it('pushes onto window.dataLayer if window.gtag has not loaded yet', () => {
    delete window.gtag;
    window.dataLayer = [];

    const analytics = TestBed.inject(AnalyticsService);
    const dispatched = analytics.trackEvent('pwa_install_click', {
      surface: 'desktop_banner',
      eligible: true,
    });

    expect(dispatched).toBe(true);
    expect(window.dataLayer).toEqual([
      ['event', 'pwa_install_click', { surface: 'desktop_banner', eligible: true }],
    ]);
  });

  it('fails gracefully when window.gtag throws or is absent', () => {
    window.gtag = vi.fn(() => {
      throw new Error('Blocked by extension');
    });

    const analytics = TestBed.inject(AnalyticsService);
    expect(() =>
      analytics.trackEvent('pwa_install_click', { surface: 'nav_menu', eligible: false }),
    ).not.toThrow();
    expect(
      analytics.trackEvent('pwa_install_click', { surface: 'nav_menu', eligible: false }),
    ).toBe(false);
  });

  it('no-ops cleanly during server-side rendering', () => {
    const gtagSpy = vi.fn();
    window.gtag = gtagSpy;

    TestBed.configureTestingModule({
      providers: [{ provide: PLATFORM_ID, useValue: 'server' }],
    });

    const analytics = TestBed.inject(AnalyticsService);
    const dispatched = analytics.trackEvent('sign_up_success', { method: 'google' });

    expect(dispatched).toBe(false);
    expect(gtagSpy).not.toHaveBeenCalled();
  });
});
