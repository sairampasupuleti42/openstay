import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HostingRequestService } from '../../core/services/hosting-request.service';
import { TrustSafetyService } from '../../core/services/trust-safety.service';
import { TrustReportPageComponent } from './trust-report-page.component';

describe('TrustReportPageComponent', () => {
  afterEach(() => vi.unstubAllGlobals());

  async function createPage(
    role: string | null,
    list = vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
    query: Record<string, string> = {},
  ) {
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
        { provide: HostingRequestService, useValue: { list, errorMessage: (error: unknown) => String(error) } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } },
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
      targetType: 'user',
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

  it('selects a request from either paginated history and submits its ID', async () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'report-key' });
    const mine = { requestId: 'mine-1', listingId: 'listing-1', startDate: '2030-01-01', endDate: '2030-01-03', status: 'pending' };
    const incoming = { requestId: 'incoming-1', listingId: 'listing-2', startDate: '2030-02-01', endDate: '2030-02-03', status: 'accepted' };
    const older = { ...mine, requestId: 'mine-2', startDate: '2029-01-01' };
    const list = vi.fn().mockImplementation((kind: string, cursor: string | null) => Promise.resolve(
      kind === 'incoming' ? { items: [incoming], nextCursor: null }
        : cursor ? { items: [older], nextCursor: null } : { items: [mine], nextCursor: 'next-page' },
    ));
    const { fixture, service } = await createPage(null, list);
    const component = fixture.componentInstance;
    expect(list).toHaveBeenCalledWith('mine', null);
    expect(list).toHaveBeenCalledWith('incoming', null);
    expect(fixture.nativeElement.textContent).toContain('Load more my requests and stays');
    await component.loadRequests('mine', true);
    fixture.detectChanges();
    expect(list).toHaveBeenCalledWith('mine', 'next-page');
    expect(component.requestHistory().mine.items.map((item) => item.requestId)).toEqual(['mine-1', 'mine-2']);

    const select = fixture.nativeElement.querySelector('mat-select[formcontrolname="targetId"]') as HTMLElement;
    select.click();
    fixture.detectChanges();
    await fixture.whenStable();
    const options = Array.from(document.querySelectorAll('mat-option')) as HTMLElement[];
    expect(options.some((option) => option.textContent?.includes('2029-01-01'))).toBe(true);
    const option = options.find((item) => item.textContent?.includes('listing-2'));
    expect(option).toBeDefined();
    option!.click();
    fixture.detectChanges();
    component.form.controls.description.setValue('A concern about this stay.');
    await component.submit();
    expect(service.submitReport).toHaveBeenCalledWith(expect.objectContaining({
      targetType: 'hostingRequest', targetId: 'incoming-1',
    }));
    fixture.destroy();
  });

  it('preserves a prefilled request outside loaded pages and clears it when the target type changes', async () => {
    const { fixture, service } = await createPage(null, undefined, {
      targetType: 'hostingRequest', targetId: 'linked-request',
    });
    const component = fixture.componentInstance;
    expect(component.form.controls.targetId.value).toBe('linked-request');
    component.form.controls.description.setValue('A concern about this stay.');
    await component.submit();
    expect(service.submitReport).toHaveBeenCalledWith(expect.objectContaining({ targetId: 'linked-request' }));
    component.form.controls.targetType.setValue('user');
    expect(component.form.controls.targetId.value).toBe('');
    fixture.destroy();
  });

  it('can submit a community post target to the existing private report flow', async () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'community-report-idempotency-key' });
    const { fixture, service } = await createPage(null, undefined, {
      targetType: 'communityPost',
      targetId: 'a'.repeat(64),
    });
    const component = fixture.componentInstance;
    expect(component.form.controls.targetType.value).toBe('communityPost');
    component.form.controls.description.setValue('A report about a community post.');
    await component.submit();

    expect(service.submitReport).toHaveBeenCalledWith({
      targetType: 'communityPost',
      targetId: 'a'.repeat(64),
      category: 'SAFETY',
      description: 'A report about a community post.',
      idempotencyKey: 'community-report-idempotency-key',
    });
    fixture.destroy();
  });

  it('shows history loading errors and retries without losing already loaded requests', async () => {
    const mine = { requestId: 'mine-1', listingId: 'listing-1', startDate: '2030-01-01', endDate: '2030-01-03', status: 'pending' };
    const list = vi.fn().mockImplementation((kind: string, cursor: string | null) => {
      if (kind === 'incoming') return Promise.resolve({ items: [], nextCursor: null });
      if (!cursor) return Promise.resolve({ items: [mine], nextCursor: 'next-page' });
      return Promise.reject(new Error('History unavailable'));
    });
    const { fixture } = await createPage(null, list);
    await fixture.componentInstance.loadRequests('mine', true);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('History unavailable');
    expect(fixture.componentInstance.requestHistory().mine.items).toEqual([mine]);
    list.mockResolvedValueOnce({ items: [], nextCursor: null });
    (fixture.nativeElement.querySelector('button[type="button"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(list).toHaveBeenLastCalledWith('mine', 'next-page');
    expect(fixture.componentInstance.requestHistory().mine.items).toEqual([mine]);
    expect(fixture.nativeElement.textContent).not.toContain('History unavailable');
    fixture.destroy();
  });

  it('shows the audited override field and submits its reason for SUPER_ADMIN', async () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'admin-report-idempotency-key' });
    const { fixture, service } = await createPage('SUPER_ADMIN');
    const component = fixture.componentInstance;
    component.form.patchValue({
      targetType: 'user',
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
