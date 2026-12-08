import { ChangeDetectionStrategy, Component, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

interface DebugEventEntry {
  timestamp: string;
  type: string;
  name: string;
  payload: unknown;
}

@Component({
  selector: 'app-openstay-status-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, RouterLink, MatButtonModule, MatIconModule],
  templateUrl: './openstay-status-page.component.html',
  styleUrl: './openstay-status-page.component.scss',
})
export class OpenstayStatusPageComponent implements OnInit {
  readonly isOnline = signal(navigator.onLine);
  readonly userAgent = signal(navigator.userAgent);
  readonly viewport = signal(`${window.innerWidth} x ${window.innerHeight}`);
  readonly windowLocationHost = window.location.host;
  readonly navigatorCookieEnabled = navigator.cookieEnabled;
  readonly dataLayerEvents = signal<DebugEventEntry[]>([]);
  readonly storageStatus = signal<{ localCount: number; sessionCount: number; localError?: string }>({
    localCount: 0,
    sessionCount: 0,
  });
  readonly diagnosticsRun = signal(false);
  readonly diagnosticResults = signal<Array<{ name: string; status: 'pass' | 'fail' | 'warn'; detail: string }>>([]);

  ngOnInit(): void {
    window.addEventListener('online', () => this.isOnline.set(true));
    window.addEventListener('offline', () => this.isOnline.set(false));
    this.refreshMetrics();
  }

  refreshMetrics(): void {
    // Collect dataLayer events
    const rawDataLayer = (window as Window & { dataLayer?: unknown[] }).dataLayer ?? [];
    const parsedEvents: DebugEventEntry[] = [];
    for (const entry of rawDataLayer) {
      if (Array.isArray(entry)) {
        parsedEvents.push({
          timestamp: new Date().toLocaleTimeString(),
          type: String(entry[0] ?? 'call'),
          name: String(entry[1] ?? ''),
          payload: entry[2] ?? {},
        });
      }
    }
    this.dataLayerEvents.set(parsedEvents.reverse());

    // Storage metrics
    try {
      let localCount = 0;
      for (let i = 0; i < localStorage.length; i++) {
        if (localStorage.key(i)) localCount++;
      }
      let sessionCount = 0;
      for (let i = 0; i < sessionStorage.length; i++) {
        if (sessionStorage.key(i)) sessionCount++;
      }
      this.storageStatus.set({ localCount, sessionCount });
    } catch (error) {
      this.storageStatus.set({
        localCount: 0,
        sessionCount: 0,
        localError: error instanceof Error ? error.message : 'Storage restricted',
      });
    }

    this.viewport.set(`${window.innerWidth} x ${window.innerHeight}`);
  }

  runDiagnostics(): void {
    const results: Array<{ name: string; status: 'pass' | 'fail' | 'warn'; detail: string }> = [];

    // 1. Connection check
    results.push({
      name: 'Network Connection',
      status: navigator.onLine ? 'pass' : 'fail',
      detail: navigator.onLine ? 'Browser reports online status.' : 'Browser is offline.',
    });

    // 2. Secure Context & Crypto API
    const hasCrypto = typeof window.crypto?.subtle !== 'undefined' && typeof window.crypto?.getRandomValues === 'function';
    results.push({
      name: 'Secure Crypto APIs',
      status: hasCrypto ? 'pass' : 'fail',
      detail: hasCrypto ? 'window.crypto.subtle and getRandomValues available.' : 'Secure crypto APIs unavailable.',
    });

    // 3. Storage availability
    try {
      localStorage.setItem('openstay_test_probe', '1');
      localStorage.removeItem('openstay_test_probe');
      results.push({
        name: 'Web Storage (localStorage)',
        status: 'pass',
        detail: 'Successfully read and wrote local storage item.',
      });
    } catch (error) {
      results.push({
        name: 'Web Storage (localStorage)',
        status: 'fail',
        detail: error instanceof Error ? error.message : 'Blocked by browser permissions.',
      });
    }

    // 4. Google Analytics / Gtag availability
    const hasGtag = typeof (window as Window & { gtag?: unknown }).gtag === 'function';
    const hasDataLayer = Array.isArray((window as Window & { dataLayer?: unknown }).dataLayer);
    results.push({
      name: 'Google Analytics & DataLayer',
      status: hasGtag || hasDataLayer ? 'pass' : 'warn',
      detail: hasGtag ? 'window.gtag is active.' : hasDataLayer ? 'window.dataLayer active (gtag loading/blocked).' : 'Analytics undefined.',
    });

    this.diagnosticResults.set(results);
    this.diagnosticsRun.set(true);
    this.refreshMetrics();
  }

  clearDataLayer(): void {
    if ((window as Window & { dataLayer?: unknown[] }).dataLayer) {
      (window as Window & { dataLayer?: unknown[] }).dataLayer = [];
    }
    this.refreshMetrics();
  }
}
