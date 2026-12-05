import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TrustSafetyService } from '../../core/services/trust-safety.service';
import { MemberSupportPageComponent } from './member-support-page.component';

describe('MemberSupportPageComponent', () => {
  let service: {
    listSupportRequests: ReturnType<typeof vi.fn>;
    submitSupportRequest: ReturnType<typeof vi.fn>;
    errorMessage: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    service = {
      listSupportRequests: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
      submitSupportRequest: vi.fn().mockResolvedValue({ requestId: 'request-1', status: 'submitted' }),
      errorMessage: vi.fn((error: unknown) => String(error)),
    };
  });

  async function render() {
    await TestBed.configureTestingModule({
      imports: [MemberSupportPageComponent],
      providers: [
        provideRouter([]),
        { provide: TrustSafetyService, useValue: service },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(MemberSupportPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('shows the empty state and submits a request before refreshing the member history', async () => {
    const fixture = await render();
    expect(fixture.nativeElement.textContent).toContain('You have not submitted a support request.');

    fixture.componentInstance.form.controls.message.setValue('I need help with my account.');
    await fixture.componentInstance.submit();
    fixture.detectChanges();

    expect(service.submitSupportRequest).toHaveBeenCalledWith({
      message: 'I need help with my account.',
      idempotencyKey: expect.any(String),
    });
    expect(fixture.nativeElement.textContent).toContain('Current status: submitted.');
    expect(service.listSupportRequests).toHaveBeenCalledTimes(2);
    fixture.destroy();
  });

  it('displays the member request status and exposes a retry after history load failure', async () => {
    service.listSupportRequests
      .mockResolvedValueOnce({
        items: [{
          requestId: 'mine',
          message: 'My request',
          status: 'submitted',
          createdAt: new Date().toISOString(),
        }],
        nextCursor: null,
      })
      .mockRejectedValueOnce(new Error('temporary failure'));
    const fixture = await render();
    expect(fixture.nativeElement.textContent).toContain('Status: submitted');
    await fixture.componentInstance.load();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('temporary failure');
    expect(fixture.nativeElement.querySelector('.requests-panel button').textContent)
      .toContain('Try again');
    fixture.destroy();
  });

  it('keeps form validation and submission failures visible', async () => {
    service.submitSupportRequest.mockRejectedValue(new Error('request unavailable'));
    const fixture = await render();
    await fixture.componentInstance.submit();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Enter a message.');

    fixture.componentInstance.form.controls.message.setValue('Help');
    await fixture.componentInstance.submit();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('request unavailable');
    fixture.destroy();
  });
});
