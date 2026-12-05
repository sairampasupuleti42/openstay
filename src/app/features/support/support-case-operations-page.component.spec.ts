import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { SupportCase, SupportCaseMetrics } from '../../core/models/trust-safety.model';
import { TrustSafetyService } from '../../core/services/trust-safety.service';
import { SupportCaseOperationsPageComponent } from './support-case-operations-page.component';

describe('SupportCaseOperationsPageComponent', () => {
  let service: {
    listSupportCases: ReturnType<typeof vi.fn>;
    getSupportCase: ReturnType<typeof vi.fn>;
    listSupportCaseNotes: ReturnType<typeof vi.fn>;
    assignSupportCase: ReturnType<typeof vi.fn>;
    updateSupportCaseStatus: ReturnType<typeof vi.fn>;
    addSupportCaseNote: ReturnType<typeof vi.fn>;
    getSupportCaseMetrics: ReturnType<typeof vi.fn>;
    errorMessage: ReturnType<typeof vi.fn>;
  };
  const supportCase: SupportCase = {
    caseId: 'a'.repeat(64),
    status: 'in_progress',
    assignedTo: 'support-1',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    statusUpdatedAt: new Date().toISOString(),
    closedAt: null,
    message: 'Help with my account',
    notes: [{
      noteId: '00000000-0000-4000-8000-000000000001',
      actorUid: 'support-1',
      note: 'Private investigation note',
      createdAt: new Date().toISOString(),
    }],
    nextNotesCursor: null,
  };

  beforeEach(() => {
    service = {
      listSupportCases: vi.fn().mockResolvedValue({
        items: [{
          caseId: supportCase.caseId,
          status: supportCase.status,
          assignedTo: supportCase.assignedTo,
          createdAt: supportCase.createdAt,
          updatedAt: supportCase.updatedAt,
        }],
        nextCursor: null,
      }),
      getSupportCase: vi.fn().mockResolvedValue(supportCase),
      listSupportCaseNotes: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
      assignSupportCase: vi.fn().mockResolvedValue({
        caseId: supportCase.caseId,
        assignedTo: 'support-1',
        changed: false,
      }),
      updateSupportCaseStatus: vi.fn().mockResolvedValue({
        caseId: supportCase.caseId,
        status: 'resolved',
      }),
      addSupportCaseNote: vi.fn().mockResolvedValue({ caseId: supportCase.caseId, noteId: 'note-1' }),
      getSupportCaseMetrics: vi.fn().mockResolvedValue({ available: false } satisfies SupportCaseMetrics),
      errorMessage: vi.fn((error: unknown) => String(error)),
    };
  });

  async function render() {
    await TestBed.configureTestingModule({
      imports: [SupportCaseOperationsPageComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { currentUser: { uid: 'support-1' } } },
        { provide: TrustSafetyService, useValue: service },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(SupportCaseOperationsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('loads the support queue, shows metrics withholding, and keeps case data scoped', async () => {
    const fixture = await render();
    expect(service.listSupportCases).toHaveBeenCalledWith(null, undefined);
    expect(service.getSupportCaseMetrics).toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Metrics are withheld');
    expect(fixture.nativeElement.textContent).not.toContain('member-uid');

    await fixture.componentInstance.openCase(supportCase.caseId);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Help with my account');
    expect(fixture.nativeElement.textContent).toContain('Private investigation note');
    expect(fixture.nativeElement.textContent).not.toContain('waiting for member');
    fixture.destroy();
  });

  it('uses the approved status flow and submits internal notes separately', async () => {
    const fixture = await render();
    await fixture.componentInstance.openCase(supportCase.caseId);
    fixture.componentInstance.statusForm.controls.reason.setValue('Issue resolved');
    await fixture.componentInstance.updateStatus('resolved');
    expect(service.updateSupportCaseStatus).toHaveBeenCalledWith({
      caseId: supportCase.caseId,
      expectedStatus: 'in_progress',
      status: 'resolved',
      reason: 'Issue resolved',
    });

    fixture.componentInstance.noteForm.controls.note.setValue('Private follow-up');
    await fixture.componentInstance.addNote();
    expect(service.addSupportCaseNote).toHaveBeenCalledWith(
      supportCase.caseId,
      'Private follow-up',
      expect.any(String),
    );
    fixture.destroy();
  });
});
