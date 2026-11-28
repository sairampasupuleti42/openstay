import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TrustSafetyService } from '../../core/services/trust-safety.service';
import { TrustReportPageComponent } from './trust-report-page.component';

describe('TrustReportPageComponent', () => {
  afterEach(() => vi.unstubAllGlobals());

  async function createPage(role: string | null) {
    const service = {
      getStaffAccess: vi.fn().mockResolvedValue({ role }),
      listReports: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
      submitReport: vi.fn().mockResolvedValue({
        reportId: 'report-id',
        caseId: 'case-id',
        status: 'submitted',
      }),
      errorMessage: (error: unknown) => String(error),
    };
    await TestBed.configureTestingModule({
      imports: [TrustReportPageComponent],
      providers: [
        provideRouter([]),
        { provide: TrustSafetyService, useValue: service },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(TrustReportPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, service };
  }

  it('does not expose or submit a client-supplied override for ordinary members', async () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'report-idempotency-key' });
    const { fixture, service } = await createPage(null);
    const component = fixture.componentInstance;
    component.form.patchValue({
      targetId: 'target-uid',
      description: 'A report from an ordinary member.',
      rateLimitOverrideReason: 'Client-supplied override attempt.',
    });

    expect(fixture.nativeElement.textContent).not.toContain('SUPER_ADMIN override reason');
    await component.submit();

    expect(service.submitReport).toHaveBeenCalledWith({
      targetType: 'user',
      targetId: 'target-uid',
      category: 'SAFETY',
      description: 'A report from an ordinary member.',
      idempotencyKey: 'report-idempotency-key',
    });
    fixture.destroy();
  });

  it('shows the audited override field and submits its reason for SUPER_ADMIN', async () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'admin-report-idempotency-key' });
    const { fixture, service } = await createPage('SUPER_ADMIN');
    const component = fixture.componentInstance;
    component.form.patchValue({
      targetId: 'target-uid',
      description: 'A report requiring an approved exception.',
      rateLimitOverrideReason: 'Documented review exception.',
    });

    expect(fixture.nativeElement.textContent).toContain('SUPER_ADMIN override reason');
    await component.submit();

    expect(service.submitReport).toHaveBeenCalledWith({
      targetType: 'user',
      targetId: 'target-uid',
      category: 'SAFETY',
      description: 'A report requiring an approved exception.',
      rateLimitOverrideReason: 'Documented review exception.',
      idempotencyKey: 'admin-report-idempotency-key',
    });
    fixture.destroy();
  });
});
