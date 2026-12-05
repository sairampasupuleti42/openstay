import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/auth/auth.service';
import { AccountLifecycle } from '../../core/models/account-lifecycle.model';
import { AccountLifecycleService } from '../../core/services/account-lifecycle.service';
import { AccountLifecyclePageComponent } from './account-lifecycle-page.component';

describe('AccountLifecyclePageComponent', () => {
  const lifecycle: AccountLifecycle = {
    status: 'active',
    canDeactivate: false,
    canReactivate: false,
    canRequestDeletion: false,
    blockers: [{ code: 'open_stays', count: 2 }],
    deletion: null,
  };
  const get = vi.fn();
  const requestDeletion = vi.fn();
  const cancelDeletion = vi.fn();
  const reauthenticate = vi.fn();

  beforeEach(async () => {
    get.mockReset().mockResolvedValue(lifecycle);
    requestDeletion.mockReset().mockResolvedValue(undefined);
    cancelDeletion.mockReset().mockResolvedValue(undefined);
    reauthenticate.mockReset().mockResolvedValue(undefined);
    await TestBed.configureTestingModule({
      imports: [AccountLifecyclePageComponent],
      providers: [
        provideRouter([]),
        { provide: AccountLifecycleService, useValue: { get, requestDeletion, cancelDeletion, errorMessage: () => 'Try again.' } },
        {
          provide: AuthService,
          useValue: {
            currentUser: null,
            reauthenticationMethod: 'password',
            reauthenticate,
            getErrorMessage: () => 'Try again.',
          },
        },
      ],
    }).compileComponents();
  });

  it('explains blockers and keeps destructive actions disabled', async () => {
    const fixture = TestBed.createComponent(AccountLifecyclePageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Finish or cancel your accepted stays');
    expect(text).toContain('Deletion is permanent once completed');
    const buttons = [...fixture.nativeElement.querySelectorAll('button')] as HTMLButtonElement[];
    expect(buttons.filter((button) => button.textContent?.includes('Delete my account'))[0].disabled).toBe(true);
    expect(buttons.filter((button) => button.textContent?.includes('Deactivate my account'))[0].disabled).toBe(true);
  });

  it('shows the scheduled date and reauthenticates before cancellation', async () => {
    get.mockResolvedValue({
      ...lifecycle,
      status: 'deletion_pending',
      deletion: { requestedAt: '2026-01-01T12:00:00Z', scheduledAt: '2026-01-31T12:00:00Z', requestId: 'request-id', canCancel: true },
    });
    const fixture = TestBed.createComponent(AccountLifecyclePageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Jan 31, 2026');
    expect(fixture.nativeElement.textContent).toContain('Cancel deletion request');
    const component = fixture.componentInstance;
    component.choose('cancel-deletion');
    component.password.setValue('secret');
    await component.cancelDeletion();
    expect(reauthenticate).toHaveBeenCalledWith('secret');
    expect(cancelDeletion).toHaveBeenCalledWith('request-id');
  });

  it('requires the typed confirmation and password before requesting deletion', async () => {
    get.mockResolvedValue({ ...lifecycle, canRequestDeletion: true, blockers: [] });
    const fixture = TestBed.createComponent(AccountLifecyclePageComponent);
    const component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();

    component.choose('delete');
    component.confirmation.setValue('delete');
    component.password.setValue('secret');
    expect(component.deletionConfirmed).toBe(false);
    component.confirmation.setValue('DELETE');
    component.password.setValue('');
    expect(component.deletionConfirmed).toBe(false);
    component.password.setValue('secret');
    expect(component.deletionConfirmed).toBe(true);

    await component.deleteAccount();
    expect(reauthenticate).toHaveBeenCalledWith('secret');
    expect(requestDeletion).toHaveBeenCalledWith('DELETE');
  });
});
