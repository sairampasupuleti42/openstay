import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { CommunityService } from '../../core/services/community.service';
import { DataExportService } from '../../core/services/data-export.service';
import { HostProfileService } from '../../core/services/host-profile.service';
import { TrustSafetyService } from '../../core/services/trust-safety.service';
import { PrivacyPageComponent } from './privacy-page.component';

describe('PrivacyPageComponent', () => {
  it('requires confirmation for public host visibility and reports failed saves', async () => {
    const update = vi.fn().mockRejectedValue(new Error('Save failed'));
    await TestBed.configureTestingModule({
      imports: [PrivacyPageComponent],
      providers: [
        provideRouter([]),
        { provide: TrustSafetyService, useValue: {
          getDiscoveryConsent: vi.fn().mockResolvedValue({ enabled: false, visibility: {
            photoURL: true, bio: true, city: true, country: true, roles: true, languages: true, interests: true,
          } }),
          errorMessage: () => 'Save failed',
        } },
        { provide: CommunityService, useValue: { notificationPreferences: vi.fn().mockResolvedValue({ followers: false, likes: false, comments: false }) } },
        { provide: HostProfileService, useValue: { getOwnProfile: vi.fn().mockResolvedValue({ visibility: 'private' }), updateOwnProfile: update } },
        { provide: DataExportService, useValue: {} },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(PrivacyPageComponent);
    fixture.detectChanges();
    await fixture.componentInstance.load();
    fixture.detectChanges();
    const buttons = () => [...fixture.nativeElement.querySelectorAll('button')] as HTMLButtonElement[];
    buttons().find((button) => button.textContent?.includes('Make host profile public'))!.click();
    fixture.detectChanges();
    expect(update).not.toHaveBeenCalled();
    const confirm = buttons().find((button) => button.textContent?.includes('Confirm public host profile'))!;
    confirm.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(update).toHaveBeenCalledWith({ visibility: 'public' });
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('Save failed');
    expect(fixture.nativeElement.textContent).toContain('Private');
    expect(fixture.nativeElement.querySelectorAll('label input[type="checkbox"]').length).toBe(10);
  });
});
