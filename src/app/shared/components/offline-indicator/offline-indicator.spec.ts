import { TestBed } from '@angular/core/testing';
import { SwUpdate } from '@angular/service-worker';
import { EMPTY } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PwaStatusService } from '../../../core/services/pwa-status.service';
import { OfflineIndicator } from './offline-indicator';

describe('OfflineIndicator', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [OfflineIndicator],
      providers: [
        PwaStatusService,
        {
          provide: SwUpdate,
          useValue: {
            isEnabled: true,
            versionUpdates: EMPTY,
            unrecoverable: EMPTY,
            checkForUpdate: vi.fn().mockResolvedValue(false),
            activateUpdate: vi.fn().mockResolvedValue(true),
          },
        },
      ],
    }).compileComponents();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('stays hidden while online and shows the offline indicator when connection drops', () => {
    const fixture = TestBed.createComponent(OfflineIndicator);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.offline-indicator')).toBeNull();

    window.dispatchEvent(new Event('offline'));
    fixture.detectChanges();

    const banner = fixture.nativeElement.querySelector('.status-banner--offline') as HTMLElement | null;
    expect(banner).toBeTruthy();
    expect(banner?.textContent).toContain('You are offline');
    expect(banner?.textContent).toContain('Offline · PWA cache active');
    expect(banner?.textContent).toContain('Retry connection');
  });

  it('triggers a live connection check when Retry connection is clicked', async () => {
    const pwa = TestBed.inject(PwaStatusService);
    const checkSpy = vi.spyOn(pwa, 'checkConnection').mockResolvedValue(true);

    const fixture = TestBed.createComponent(OfflineIndicator);
    fixture.detectChanges();

    window.dispatchEvent(new Event('offline'));
    fixture.detectChanges();

    const retryButton = fixture.nativeElement.querySelector(
      '.status-banner__action',
    ) as HTMLButtonElement;
    retryButton.click();
    fixture.detectChanges();

    expect(checkSpy).toHaveBeenCalledOnce();
  });
});
