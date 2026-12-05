import { Injectable, signal, inject, PLATFORM_ID } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';

@Injectable({
  providedIn: 'root'
})
export class ThemeService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  readonly isDarkMode = signal<boolean>(this.getInitialTheme());

  constructor() {
    if (this.isBrowser) {
      this.applyTheme(this.isDarkMode());
    }
  }

  toggleTheme(): void {
    const next = !this.isDarkMode();
    this.isDarkMode.set(next);
    if (this.isBrowser) {
      this.applyTheme(next);
      try {
        localStorage.setItem('openstay_theme', next ? 'dark' : 'light');
      } catch {
        // ignore storage errors
      }
    }
  }

  private getInitialTheme(): boolean {
    if (!this.isBrowser) return false;
    try {
      const stored = localStorage.getItem('openstay_theme');
      if (stored === 'dark') return true;
      if (stored === 'light') return false;
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  }

  private applyTheme(isDark: boolean): void {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark', 'mat-app-dark');
      root.style.colorScheme = 'dark';
    } else {
      root.classList.remove('dark', 'mat-app-dark');
      root.style.colorScheme = 'light';
    }
  }
}
