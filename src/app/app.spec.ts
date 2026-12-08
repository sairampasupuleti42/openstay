import { Location, ViewportScroller } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { provideHttpClient } from '@angular/common/http';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, Scroll, provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { App } from './app';
import { routes } from './app.routes';
import { vi } from 'vitest';
import { ReplaySubject, filter, firstValueFrom } from 'rxjs';
import { AuthService } from './core/auth/auth.service';
import { User } from '@angular/fire/auth';
import { BrowserNotificationService } from './core/services/browser-notification.service';
import { appRouter } from './app.config';

describe('footer navigation scrolling', () => {
  it('scrolls to the top or the requested anchor, including on the current URL', async () => {
    const user$ = new ReplaySubject<User | null>(1);
    user$.next(null);
    const scroller = {
      getScrollPosition: vi.fn().mockReturnValue([0, 0]),
      setHistoryScrollRestoration: vi.fn(),
      scrollToPosition: vi.fn(),
      scrollToAnchor: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideHttpClient(),
        provideTranslateService({ fallbackLang: 'en' }),
        provideLocationMocks(),
        appRouter,
        { provide: ViewportScroller, useValue: scroller },
        { provide: BrowserNotificationService, useValue: {} },
        { provide: AuthService, useValue: { user$ } },
      ],
    }).compileComponents();

    TestBed.inject(Location).go('/privacy');
    const router = TestBed.inject(Router);
    const nextScroll = () =>
      firstValueFrom(router.events.pipe(filter((event) => event instanceof Scroll)));
    const host = document.createElement('app-root');
    document.body.appendChild(host);
    try {
      const initialScroll = nextScroll();
      const root = TestBed.inject(ApplicationRef).bootstrap(App, host);
      await initialScroll;
      root.changeDetectorRef.detectChanges();

      scroller.scrollToPosition.mockClear();
      const termsScroll = nextScroll();
      (host.querySelector('app-footer a[href="/terms"]') as HTMLAnchorElement).click();
      await termsScroll;
      expect(scroller.scrollToPosition).toHaveBeenCalledWith([0, 0]);

      root.changeDetectorRef.detectChanges();
      scroller.scrollToPosition.mockClear();
      const samePageScroll = nextScroll();
      (host.querySelector('app-footer a[href="/terms"]') as HTMLAnchorElement).click();
      await samePageScroll;
      expect(scroller.scrollToPosition).toHaveBeenCalledWith([0, 0]);

      const anchorScroll = nextScroll();
      (host.querySelector('app-footer a[href="/terms#conduct"]') as HTMLAnchorElement).click();
      await anchorScroll;
      expect(scroller.scrollToAnchor).toHaveBeenCalledWith('conduct');
      expect(host.querySelector('#conduct')?.textContent).toContain('Traveler Code of Conduct');

      scroller.scrollToAnchor.mockClear();
      const sameAnchorScroll = nextScroll();
      (host.querySelector('app-footer a[href="/terms#conduct"]') as HTMLAnchorElement).click();
      await sameAnchorScroll;
      expect(scroller.scrollToAnchor).toHaveBeenCalledWith('conduct');
    } finally {
      host.remove();
    }
  });
});

describe('App', () => {
  let user$: ReplaySubject<User | null>;
  let logOut: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    sessionStorage.clear();
    user$ = new ReplaySubject<User | null>(1);
    logOut = vi.fn().mockImplementation(async () => user$.next(null));
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideHttpClient(),
        provideTranslateService({ fallbackLang: 'en' }),
        provideRouter(routes),
        { provide: BrowserNotificationService, useValue: {} },
        {
          provide: AuthService,
          useValue: { user$, logOut, getErrorMessage: () => 'Could not sign out.' },
        },
      ],
    })
      .compileComponents();
    user$.next(null);
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render the Openstay shell', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.brand')?.textContent).toContain('Openstay');
  });

  it('provides a skip link and session-appropriate mobile navigation', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.skip-link')?.getAttribute('href')).toBe('#main-content');
    expect(compiled.querySelector('#main-content')?.getAttribute('tabindex')).toBe('-1');
    expect(compiled.querySelector('.bottom-nav')?.textContent).toContain('Sign in');
    expect(compiled.querySelector('.bottom-nav')?.textContent).not.toContain('Messages');

    user$.next({ uid: 'signed-in-user' } as User);
    fixture.detectChanges();
    expect(compiled.querySelector('.bottom-nav')?.textContent).toContain('Messages');
    expect(compiled.querySelector('.bottom-nav')?.textContent).toContain('Dashboard');
    expect(compiled.querySelector('.bottom-nav')?.textContent).not.toContain('Sign in');
  });

  it('keeps all primary links available in the collapsible mobile navigation', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const menuToggle = fixture.nativeElement.querySelector(
      '.mobile-menu-toggle',
    ) as HTMLButtonElement;
    expect(menuToggle.getAttribute('aria-expanded')).toBe('false');

    menuToggle.click();
    fixture.detectChanges();

    const navigation = fixture.nativeElement.querySelector(
      '#primary-navigation',
    ) as HTMLElement;
    expect(menuToggle.getAttribute('aria-expanded')).toBe('true');
    expect(navigation.classList.contains('mobile-open')).toBe(true);
    expect(navigation.textContent).toContain('Home');
    expect(navigation.textContent).toContain('Explore');
    expect(navigation.textContent).toContain('Sign in');
    expect(navigation.textContent).toContain('Join Openstay');
    expect(
      fixture.nativeElement.querySelector('.nav-backdrop'),
    ).toBeTruthy();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(menuToggle.getAttribute('aria-expanded')).toBe('false');
    expect(navigation.classList.contains('mobile-open')).toBe(false);
    expect(fixture.nativeElement.querySelector('.nav-backdrop')).toBeNull();

    menuToggle.click();
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('.nav-backdrop') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(menuToggle.getAttribute('aria-expanded')).toBe('false');
    expect(fixture.nativeElement.querySelector('.nav-backdrop')).toBeNull();
  });

  it('hides Join and Sign in while authenticated and restores them after sign out', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.signin-link')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.join-link')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.signout-link')).toBeNull();

    user$.next({ uid: 'signed-in-user' } as User);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.signin-link')).toBeNull();
    expect(fixture.nativeElement.querySelector('.join-link')).toBeNull();
    expect(fixture.nativeElement.querySelector('.signout-link')).toBeTruthy();

    user$.next(null);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.signin-link')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.join-link')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.signout-link')).toBeNull();
  });

  it('waits for the initial session state before showing authentication actions', () => {
    const pendingUser$ = new ReplaySubject<User | null>(1);
    TestBed.overrideProvider(AuthService, { useValue: { user$: pendingUser$ } });
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.signin-link')).toBeNull();
    expect(fixture.nativeElement.querySelector('.signout-link')).toBeNull();

    pendingUser$.next({ uid: 'restored-user' } as User);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.signout-link')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.signin-link')).toBeNull();
  });

  it('signs out from the shared navigation and leaves the protected page', async () => {
    user$.next({ uid: 'signed-in-user' } as User);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    fixture.componentInstance.toggleMobileNav();
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('.signout-link') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(logOut).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith('/');
    expect(fixture.componentInstance.isMobileNavOpen()).toBe(false);
    expect(fixture.nativeElement.querySelector('.signin-link')).toBeTruthy();
  });

  it('shows a sign-out error and keeps the session when sign-out fails', async () => {
    user$.next({ uid: 'signed-in-user' } as User);
    logOut.mockRejectedValue(new Error('Sign-out failed'));
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('.signout-link') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent)
      .toContain('Could not sign out.');
    expect(fixture.nativeElement.querySelector('.signout-link')).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('should prompt supported browsers to install the app', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    const prompt = vi.fn().mockResolvedValue(undefined);
    const installEvent = Object.assign(
      new Event('beforeinstallprompt', { cancelable: true }),
      {
        prompt,
        userChoice: Promise.resolve({ outcome: 'accepted', platform: 'web' }),
      },
    );
    window.dispatchEvent(installEvent);

    const gtagSpy = vi.fn();
    window.gtag = gtagSpy;
    try {
      const installButton = fixture.nativeElement.querySelector(
        '.install-link',
      ) as HTMLButtonElement;
      installButton.click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(prompt).toHaveBeenCalledOnce();
      expect(fixture.nativeElement.querySelector('[role="status"]')?.textContent)
        .toContain('being installed');
      expect(gtagSpy).toHaveBeenCalledWith('event', 'pwa_install_click', {
        surface: 'nav_menu',
        eligible: true,
      });
    } finally {
      delete window.gtag;
    }
  });

  it('should explain how to install when the browser has no native prompt', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('.install-link') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[role="status"]')?.textContent)
      .toContain('Add to Home Screen');
  });

  it('renders the OfflineIndicator component inside App shell when connection changes', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-offline-indicator')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.status-banner')).toBeNull();

    window.dispatchEvent(new Event('offline'));
    fixture.detectChanges();

    const offlineIndicator = fixture.nativeElement.querySelector('app-offline-indicator .status-banner--offline') as HTMLElement | null;
    expect(offlineIndicator).toBeTruthy();
    expect(offlineIndicator?.textContent).toContain('You are offline');
    expect(offlineIndicator?.textContent).toContain('Retry connection');

    window.dispatchEvent(new Event('online'));
    fixture.detectChanges();

    const reconnectedIndicator = fixture.nativeElement.querySelector('app-offline-indicator .status-banner--reconnected') as HTMLElement | null;
    expect(reconnectedIndicator).toBeTruthy();
    expect(reconnectedIndicator?.textContent).toContain('Back online');
  });

  it('renders the dedicated InstallBanner on desktop when eligible for PWA install', async () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: query.includes('min-width'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    try {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('app-install-banner')).toBeTruthy();
      expect(fixture.nativeElement.querySelector('app-install-banner .install-banner')).toBeNull();

      const prompt = vi.fn().mockResolvedValue(undefined);
      window.dispatchEvent(
        Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
          prompt,
          userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
        }),
      );
      fixture.detectChanges();

      const banner = fixture.nativeElement.querySelector(
        'app-install-banner .install-banner',
      ) as HTMLElement | null;
      expect(banner).toBeTruthy();
      expect(banner?.textContent).toContain('Install Openstay for desktop');

      (banner?.querySelector('.install-banner__cta') as HTMLButtonElement).click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(prompt).toHaveBeenCalledOnce();
      expect(fixture.nativeElement.querySelector('.install-message')?.textContent)
        .toContain('being installed');
      expect(fixture.nativeElement.querySelector('app-install-banner .install-banner')).toBeNull();
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(window, 'matchMedia', originalDescriptor);
      } else {
        delete (window as { matchMedia?: unknown }).matchMedia;
      }
    }
  });
});
