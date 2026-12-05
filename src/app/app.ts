import { AsyncPipe } from '@angular/common';
import { Component, DestroyRef, HostListener, Injector, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FirebaseApp } from '@angular/fire/app';
import { Firestore } from '@angular/fire/firestore';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule, MatIconRegistry } from '@angular/material/icon';
import { MatToolbarModule } from '@angular/material/toolbar';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AuthService } from './core/auth/auth.service';
import { BrowserNotificationService } from './core/services/browser-notification.service';
import { NotificationService } from './core/services/notification.service';
import { PwaStatusService } from './core/services/pwa-status.service';
import { LanguageService } from './services/language.service';
import { TranslatePipe } from '@ngx-translate/core';
import { LanguageSwitcher } from './shared/components/language-switcher/language-switcher';
import { OfflineIndicator } from './shared/components/offline-indicator/offline-indicator';
import { ThemeToggle } from './shared/components/theme-toggle/theme-toggle';
import { AppFooter } from './shared/components/app-footer/app-footer.component';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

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
    OfflineIndicator,
    ThemeToggle,
    AppFooter,
  ],
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  readonly auth = inject(AuthService);
  readonly pwa = inject(PwaStatusService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  readonly languageService = inject(LanguageService);
  readonly session$ = this.auth.user$.pipe(map((user) => ({ user })));
  readonly isInstalled = signal(this.isRunningStandalone());
  readonly isMobileNavOpen = signal(false);
  readonly isChatOpen = signal(false);
  readonly isAssistantPage = signal(this.router.url.startsWith('/assistant'));
  readonly isSigningOut = signal(false);
  readonly signOutError = signal('');
  readonly unreadNotificationCount = signal(0);
  installMessage = '';
  private installPrompt: BeforeInstallPromptEvent | null = null;
  private stopWatchingUnread?: () => void;

  constructor() {
    inject(MatIconRegistry).setDefaultFontSetClass('material-symbols-outlined');
    inject(BrowserNotificationService);
    this.languageService.setInitialAppLanguage();
    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe((event) => {
        const onAssistant = event.urlAfterRedirects.startsWith('/assistant');
        this.isAssistantPage.set(onAssistant);
        if (onAssistant) {
          this.closeChat();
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

  @HostListener('window:beforeinstallprompt', ['$event'])
  captureInstallPrompt(event: Event): void {
    if (this.isInstalled()) return;
    event.preventDefault();
    this.installPrompt = event as BeforeInstallPromptEvent;
  }

  @HostListener('window:appinstalled')
  markAsInstalled(): void {
    this.installPrompt = null;
    this.isInstalled.set(true);
    this.installMessage = 'Openstay is installed.';
  }

  async installApp(): Promise<void> {
    this.closeMobileNav();
    this.installMessage = '';
    const prompt = this.installPrompt;

    if (!prompt) {
      this.installMessage =
        'Openstay is a Progressive Web App. Save it directly to your device home screen or app shelf from your browser menu (e.g. “Add to Home Screen” or “Install app”) for instant offline access—no app store download required!';
      return;
    }

    this.installPrompt = null;
    try {
      await prompt.prompt();
      const { outcome } = await prompt.userChoice;
      if (outcome === 'accepted') this.installMessage = 'Openstay is being installed and added to your device home screen.';
      else this.installMessage = 'Installation was canceled.';
    } catch (error) {
      console.error('Could not open the Openstay installation prompt.', error);
      this.installMessage =
        'Openstay could not be installed automatically. Use your browser menu to select “Add to Home Screen” or “Install app”.';
    }
  }

  private isRunningStandalone(): boolean {
    const displayMode = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(display-mode: standalone)').matches;
    const safariStandalone = typeof navigator !== 'undefined'
      && 'standalone' in navigator
      && (navigator as Navigator & { standalone?: boolean }).standalone === true;
    return displayMode || safariStandalone;
  }
}
