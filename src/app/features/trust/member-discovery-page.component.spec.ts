import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { TrustSafetyService } from '../../core/services/trust-safety.service';
import { MemberDiscoveryPageComponent } from './member-discovery-page.component';

describe('MemberDiscoveryPageComponent', () => {
  it('keeps discovery private by default and does not search until consent is enabled', async () => {
    const service = {
      getDiscoveryConsent: vi.fn().mockResolvedValue({ enabled: false }),
      searchMembers: vi.fn(),
      setDiscoveryConsent: vi.fn(),
      errorMessage: (error: unknown) => String(error),
    };
    await TestBed.configureTestingModule({
      imports: [MemberDiscoveryPageComponent],
      providers: [
        provideRouter([]),
        { provide: TrustSafetyService, useValue: service },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(MemberDiscoveryPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Your profile is not discoverable');
    expect(fixture.nativeElement.textContent).toContain('Opt in to discovery');
    expect(service.searchMembers).not.toHaveBeenCalled();
    fixture.destroy();
  });
});
