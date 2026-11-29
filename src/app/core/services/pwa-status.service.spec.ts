import { TestBed } from '@angular/core/testing';
import { SwUpdate, UnrecoverableStateEvent, VersionEvent } from '@angular/service-worker';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PwaStatusService } from './pwa-status.service';

describe('PwaStatusService', () => {
  let versionUpdates$: Subject<VersionEvent>;
  let unrecoverable$: Subject<UnrecoverableStateEvent>;
  let checkForUpdate: ReturnType<typeof vi.fn>;
  let activateUpdate: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    versionUpdates$ = new Subject<VersionEvent>();
    unrecoverable$ = new Subject<UnrecoverableStateEvent>();
    checkForUpdate = vi.fn().mockResolvedValue(false);
    activateUpdate = vi.fn().mockResolvedValue(true);

    TestBed.configureTestingModule({
      providers: [
        PwaStatusService,
        {
          provide: SwUpdate,
          useValue: {
            isEnabled: true,
            versionUpdates: versionUpdates$.asObservable(),
            unrecoverable: unrecoverable$.asObservable(),
            checkForUpdate,
            activateUpdate,
          },
        },
      ],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('tracks offline and reconnected browser events cleanly', () => {
    const service = TestBed.inject(PwaStatusService);
    expect(service.isOnline()).toBe(true);
    expect(service.connectivityBanner()).toBeNull();

    window.dispatchEvent(new Event('offline'));
    expect(service.isOnline()).toBe(false);
    expect(service.connectivityBanner()?.tone).toBe('offline');

    window.dispatchEvent(new Event('online'));
    expect(service.isOnline()).toBe(true);
    expect(service.connectivityBanner()?.tone).toBe('reconnected');

    service.dismissReconnected();
    expect(service.connectivityBanner()).toBeNull();
  });

  it('surfaces update and unrecoverable notices from SwUpdate', async () => {
    const service = TestBed.inject(PwaStatusService);
    expect(service.updateBanner()).toBeNull();

    versionUpdates$.next({
      type: 'VERSION_READY',
      currentVersion: { hash: 'old' },
      latestVersion: { hash: 'new' },
    });
    expect(service.updateAvailable()).toBe(true);
    expect(service.updateBanner()?.tone).toBe('update');

    unrecoverable$.next({
      type: 'UNRECOVERABLE_STATE',
      reason: 'Missing chunk',
    });
    expect(service.updateUnrecoverable()).toBe(true);
    expect(service.updateBanner()?.tone).toBe('reload-required');
  });

  it('checks for service worker updates when online and skips when offline', async () => {
    const service = TestBed.inject(PwaStatusService);
    checkForUpdate.mockClear();

    window.dispatchEvent(new Event('offline'));
    expect(await service.checkForUpdate()).toBe(false);
    expect(checkForUpdate).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('online'));
    expect(checkForUpdate).toHaveBeenCalled();
  });

  it('verifies live reachability via checkConnection and sets PWA cache badge when SW enabled', async () => {
    const service = TestBed.inject(PwaStatusService);
    expect(service.hasServiceWorker()).toBe(true);

    window.dispatchEvent(new Event('offline'));
    expect(service.connectivityBanner()?.badgeLabel).toBe('Offline · PWA cache active');

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue({ ok: true } as Response);
    expect(await service.checkConnection()).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith('/favicon.ico?ngsw-bypass=true', {
      method: 'HEAD',
      cache: 'no-store',
    });
    expect(service.isOnline()).toBe(true);
  });
});
