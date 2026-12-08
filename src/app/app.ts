import { AsyncPipe } from '@angular/common';
import { Component, DestroyRef, HostListener, Injector, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FirebaseApp } from '@angular/fire/app';
import { Firestore } from '@angular/fire/firestore';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule, MatIconRegistry } from '@angular/material/icon';
import { MatToolbarModule } from '@angular/material/toolbar';
import { ActivatedRoute, NavigationCancel, NavigationEnd, NavigationError, NavigationStart, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AuthService } from './core/auth/auth.service';
import { BrowserNotificationService } from './core/services/browser-notification.service';
import { NotificationService } from './core/services/notification.service';
import { PwaInstallService } from './core/services/pwa-install.service';
import { PwaStatusService } from './core/services/pwa-status.service';
import { SeoService } from './core/services/seo.service';
import { LanguageService } from './services/language.service';
import { TranslatePipe } from '@ngx-translate/core';
import { LanguageSwitcher } from './shared/components/language-switcher/language-switcher';
import { InstallBanner } from './shared/components/install-banner/install-banner';
import { OfflineIndicator } from './shared/components/offline-indicator/offline-indicator';
import { ThemeToggle } from './shared/components/theme-toggle/theme-toggle';
import { AppFooter } from './shared/components/app-footer/app-footer.component';
import { MainLoadingSkeleton } from './shared/components/main-loading-skeleton/main-loading-skeleton';

@Component({
  imports: [
    AsyncPipe,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    MatButtonModule,
    MatIconModule,
    MatToolbarModule,
    TranslatePipe,
    LanguageSwitcher,
    InstallBanner,
    OfflineIndicator,
    ThemeToggle,
    AppFooter,
    MainLoadingSkeleton,
  ],
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  readonly auth = inject(AuthService);
  readonly pwa = inject(PwaStatusService);
  readonly pwaInstall = inject(PwaInstallService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly seo = inject(SeoService, { optional: true });
  readonly languageService = inject(LanguageService);
  readonly session$ = this.auth.user$.pipe(map((user) => ({ user })));
  readonly isInstalled = this.pwaInstall.isInstalled;
  readonly isMobileNavOpen = signal(false);
  readonly isChatOpen = signal(false);
  readonly isAssistantPage = signal(this.router.url.startsWith('/assistant'));
  readonly isSigningOut = signal(false);
  readonly signOutError = signal('');
  readonly isNavigating = signal(false);
  readonly unreadNotificationCount = signal(0);
  private stopWatchingUnread?: () => void;

  get installMessage(): string {
    return this.pwaInstall.installMessage();
  }

  constructor() {
    inject(MatIconRegistry).setDefaultFontSetClass('material-symbols-outlined');
    inject(BrowserNotificationService);
    this.languageService.setInitialAppLanguage();
    if (this.seo) {
      this.seo.initRouteListener(this.router, this.route);
    }
    this.router.events
      .pipe(takeUntilDestroyed())
      .subscribe((event) => {
        if (event instanceof NavigationStart) {
          this.isNavigating.set(true);
        } else if (
          event instanceof NavigationEnd ||
          event instanceof NavigationCancel ||
          event instanceof NavigationError
        ) {
          this.isNavigating.set(false);
          const onAssistant = event instanceof NavigationEnd && event.urlAfterRedirects.startsWith('/assistant');
          this.isAssistantPage.set(onAssistant);
          if (onAssistant) {
            this.closeChat();
          }
        }
      });

    this.auth.user$.pipe(takeUntilDestroyed()).subscribe((user) => {
      this.stopWatchingUnread?.();
      this.stopWatchingUnread = undefined;
      this.unreadNotificationCount.set(0);

      if (!user) return;
      const hasFirebase = Boolean(
        this.injector.get(FirebaseApp, null) && this.injector.get(Firestore, null),
      );
      if (!hasFirebase) return;

      const notifications = this.injector.get(NotificationService);
      this.stopWatchingUnread = notifications.watchUnreadCount(
        user.uid,
        (count) => this.unreadNotificationCount.set(count),
        () => this.unreadNotificationCount.set(0),
      );
    });

    this.destroyRef.onDestroy(() => {
      this.stopWatchingUnread?.();
    });
  }

  toggleChat(): void {
    this.isChatOpen.update((isOpen) => !isOpen);
  }

  closeChat(): void {
    this.isChatOpen.set(false);
  }

  changeLanguage(lang: string) {
    this.languageService.changeLanguage(lang);
  }

  toggleMobileNav(): void {
    this.isMobileNavOpen.update((isOpen) => !isOpen);
  }

  closeMobileNav(): void {
    this.isMobileNavOpen.set(false);
  }

  async signOut(): Promise<void> {
    if (this.isSigningOut()) return;
    this.isSigningOut.set(true);
    this.signOutError.set('');
    try {
      await this.auth.logOut();
      this.closeMobileNav();
      await this.router.navigateByUrl('/');
    } catch (error) {
      this.signOutError.set(this.auth.getErrorMessage(error));
    } finally {
      this.isSigningOut.set(false);
    }
  }

  @HostListener('document:keydown', ['$event'])
  closeMobileNavOnEscape(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      this.closeMobileNav();
      this.closeChat();
    }
  }

  async installApp(): Promise<void> {
    this.closeMobileNav();
    await this.pwaInstall.promptInstall('nav_menu');
  }
}
