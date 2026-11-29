import { isPlatformBrowser } from '@angular/common';
import {
  ApplicationRef,
  DestroyRef,
  Injectable,
  PLATFORM_ID,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SwUpdate } from '@angular/service-worker';
import { filter, first } from 'rxjs';
import {
  deriveConnectionState,
  getConnectivityBanner,
  getUpdateBanner,
  shouldCheckForSwUpdate,
} from './network-status-logic';

const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const RECONNECTED_BANNER_AUTO_DISMISS_MS = 5000;

@Injectable({ providedIn: 'root' })
export class PwaStatusService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly appRef = inject(ApplicationRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly swUpdate = inject(SwUpdate, { optional: true });
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  readonly isOnline = signal(this.readInitialOnlineState());
  readonly wasEverOffline = signal(!this.isOnline());
  readonly reconnectedDismissed = signal(false);
  readonly updateAvailable = signal(false);
  readonly updateUnrecoverable = signal(false);
  readonly isCheckingUpdate = signal(false);
  readonly isActivatingUpdate = signal(false);

  readonly connectionState = computed(() =>
    deriveConnectionState(this.isOnline(), this.wasEverOffline()),
  );
  readonly connectivityBanner = computed(() =>
    getConnectivityBanner(this.connectionState(), this.reconnectedDismissed()),
  );
  readonly updateBanner = computed(() =>
    getUpdateBanner(this.updateAvailable(), this.updateUnrecoverable()),
  );

  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private updatePollInterval: ReturnType<typeof setInterval> | null = null;

  constructor() {
    if (!this.isBrowser) {
      return;
    }

    const handleOnline = () => {
      this.isOnline.set(true);
      if (this.wasEverOffline()) {
        this.reconnectedDismissed.set(false);
        this.clearReconnectTimer();
        this.reconnectTimer = setTimeout(() => {
          this.reconnectedDismissed.set(true);
          this.reconnectTimer = null;
        }, RECONNECTED_BANNER_AUTO_DISMISS_MS);
      }
      void this.checkForUpdate();
    };

    const handleOffline = () => {
      this.clearReconnectTimer();
      this.isOnline.set(false);
      this.wasEverOffline.set(true);
      this.reconnectedDismissed.set(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    this.destroyRef.onDestroy(() => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      this.clearReconnectTimer();
      if (this.updatePollInterval !== null) {
        clearInterval(this.updatePollInterval);
        this.updatePollInterval = null;
      }
    });

    if (this.swUpdate?.isEnabled) {
      this.swUpdate.versionUpdates
        .pipe(
          filter((event) => event.type === 'VERSION_READY'),
          takeUntilDestroyed(this.destroyRef),
        )
        .subscribe(() => {
          this.updateAvailable.set(true);
        });

      this.swUpdate.unrecoverable
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(() => {
          this.updateUnrecoverable.set(true);
        });

      this.appRef.isStable
        .pipe(first(Boolean), takeUntilDestroyed(this.destroyRef))
        .subscribe(() => {
          void this.checkForUpdate();
          this.updatePollInterval = setInterval(() => {
            void this.checkForUpdate();
          }, UPDATE_CHECK_INTERVAL_MS);
        });
    }
  }

  dismissReconnected(): void {
    this.clearReconnectTimer();
    this.reconnectedDismissed.set(true);
  }

  async checkForUpdate(): Promise<boolean> {
    if (
      !this.swUpdate ||
      !shouldCheckForSwUpdate(this.isBrowser, this.swUpdate.isEnabled, this.isOnline()) ||
      this.isCheckingUpdate()
    ) {
      return false;
    }

    this.isCheckingUpdate.set(true);
    try {
      return await this.swUpdate.checkForUpdate();
    } catch {
      return false;
    } finally {
      this.isCheckingUpdate.set(false);
    }
  }

  async activateUpdate(): Promise<void> {
    if (!this.isBrowser || this.isActivatingUpdate()) {
      return;
    }

    this.isActivatingUpdate.set(true);
    try {
      if (this.swUpdate?.isEnabled && this.updateAvailable()) {
        await this.swUpdate.activateUpdate();
      }
    } finally {
      this.isActivatingUpdate.set(false);
      window.location.reload();
    }
  }

  private readInitialOnlineState(): boolean {
    if (!this.isBrowser || typeof navigator === 'undefined') {
      return true;
    }
    return navigator.onLine !== false;
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
