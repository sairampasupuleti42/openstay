import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { of } from 'rxjs';
import { afterEach, vi } from 'vitest';
import { AuthService } from '../../../core/auth/auth.service';
import { AuthPageComponent } from './auth-page.component';

describe('AuthPageComponent registration', () => {
  const register = vi.fn();
  const signInWithGoogle = vi.fn();
  const destinationFor = vi.fn();
  const navigateByUrl = vi.fn();
  const getErrorMessage = vi.fn();

  afterEach(() => vi.restoreAllMocks());

  beforeEach(async () => {
    register.mockReset();
    signInWithGoogle.mockReset();
    destinationFor.mockReset();
    navigateByUrl.mockReset();
    getErrorMessage.mockReset();
    await TestBed.configureTestingModule({
      imports: [AuthPageComponent],
      providers: [
        {
          provide: ActivatedRoute,
          useValue: {
            data: of({ mode: 'register' }),
            snapshot: { data: { mode: 'register' } },
          },
        },
        { provide: Router, useValue: { navigateByUrl } },
        {
          provide: AuthService,
          useValue: { register, signInWithGoogle, destinationFor, getErrorMessage },
        },
      ],
    }).compileComponents();
  });

  it('prevents registration when the passwords do not match', async () => {
    const component = TestBed.createComponent(AuthPageComponent).componentInstance;
    component.form.controls.displayName.setValue('Traveller');
    component.form.controls.username.setValue('traveller_1');
    component.form.controls.email.setValue('traveller@example.com');
    component.form.controls.password.setValue('OpenstayRoad!2026');
    component.form.controls.confirmPassword.setValue('DifferentPass!2026');

    await component.submit();

    expect(component.form.hasError('passwordMismatch')).toBe(true);
    expect(register).not.toHaveBeenCalled();
  });

  it('associates the password mismatch error with the confirmation field', async () => {
    const fixture = TestBed.createComponent(AuthPageComponent);
    const component = fixture.componentInstance;
    component.form.controls.displayName.setValue('Traveller');
    component.form.controls.username.setValue('traveller_1');
    component.form.controls.email.setValue('traveller@example.com');
    component.form.controls.password.setValue('OpenstayRoad!2026');
    component.form.controls.confirmPassword.setValue('DifferentPass!2026');
    fixture.detectChanges();

    await component.submit();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const input = fixture.nativeElement.querySelector(
      'input[formControlName="confirmPassword"]',
    ) as HTMLInputElement;
    const errorId = input.getAttribute('aria-describedby');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(input);
    expect(errorId).toBeTruthy();
    expect(fixture.nativeElement.querySelector(`#${errorId}`)?.textContent)
      .toContain('Passwords do not match.');
    expect(register).not.toHaveBeenCalled();
  });

  it('rejects invalid email before registration', async () => {
    const component = TestBed.createComponent(AuthPageComponent).componentInstance;
    component.form.controls.displayName.setValue('Traveller');
    component.form.controls.username.setValue('traveller_1');
    component.form.controls.email.setValue('not-an-email');
    component.form.controls.password.setValue('OpenstayRoad!2026');
    component.form.controls.confirmPassword.setValue('OpenstayRoad!2026');

    await component.submit();

    expect(component.form.controls.email.invalid).toBe(true);
    expect(register).not.toHaveBeenCalled();
  });

  it('rejects a weak password before registration', async () => {
    const component = TestBed.createComponent(AuthPageComponent).componentInstance;
    component.form.controls.displayName.setValue('Traveller');
    component.form.controls.username.setValue('traveller_1');
    component.form.controls.email.setValue('traveller@example.com');
    component.form.controls.password.setValue('weak');
    component.form.controls.confirmPassword.setValue('weak');

    await component.submit();

    expect(component.form.controls.password.invalid).toBe(true);
    expect(register).not.toHaveBeenCalled();
  });

  it('requires a valid username and display name before registration', async () => {
    const component = TestBed.createComponent(AuthPageComponent).componentInstance;
    component.form.controls.email.setValue('traveller@example.com');
    component.form.controls.password.setValue('OpenstayRoad!2026');
    component.form.controls.confirmPassword.setValue('OpenstayRoad!2026');
    component.form.controls.displayName.setValue(' ');
    component.form.controls.username.setValue('Not Valid');

    await component.submit();

    expect(register).not.toHaveBeenCalled();
  });

  it('passes trimmed profile details to account registration', async () => {
    const component = TestBed.createComponent(AuthPageComponent).componentInstance;
    component.form.controls.displayName.setValue(' Traveller ');
    component.form.controls.username.setValue('traveller_1');
    component.form.controls.email.setValue('traveller@example.com');
    component.form.controls.password.setValue('OpenstayRoad!2026');
    component.form.controls.confirmPassword.setValue('OpenstayRoad!2026');

    await component.submit();

    expect(register).toHaveBeenCalledWith('traveller@example.com', 'OpenstayRoad!2026', {
      displayName: 'Traveller',
      username: 'traveller_1',
    }, false);
    expect(navigateByUrl).toHaveBeenCalledWith('/auth/verify-email');
  });

  it('displays the Firebase error for an existing email', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    register.mockRejectedValue({ code: 'auth/email-already-in-use' });
    getErrorMessage.mockReturnValue('An account already exists for this email.');
    const component = TestBed.createComponent(AuthPageComponent).componentInstance;
    component.form.controls.displayName.setValue('Traveller');
    component.form.controls.username.setValue('traveller_1');
    component.form.controls.email.setValue('traveller@example.com');
    component.form.controls.password.setValue('OpenstayRoad!2026');
    component.form.controls.confirmPassword.setValue('OpenstayRoad!2026');

    await component.submit();

    expect(component.errorMessage()).toBe('An account already exists for this email.');
    expect(consoleError).toHaveBeenCalledWith('[auth] sign-up failed', {
      method: 'password',
      code: 'auth/email-already-in-use',
    });
    expect(navigateByUrl).not.toHaveBeenCalled();
  });

  it('updates the password strength label as the password changes', () => {
    const component = TestBed.createComponent(AuthPageComponent).componentInstance;

    component.form.controls.password.setValue('short');
    expect(component.passwordStrength().label).toBe('Weak');

    component.form.controls.password.setValue('OpenstayRoad!2026');
    expect(component.passwordStrength().label).toBe('Strong');
  });

  it('offers Continue with Google on the registration view', async () => {
    signInWithGoogle.mockResolvedValue({ uid: 'google-user', emailVerified: true });
    destinationFor.mockResolvedValue('/onboarding');
    const fixture = TestBed.createComponent(AuthPageComponent);
    fixture.detectChanges();

    const googleButton = fixture.nativeElement.querySelector('.google-button') as HTMLButtonElement | null;
    expect(googleButton).not.toBeNull();
    googleButton?.click();
    await fixture.whenStable();

    expect(signInWithGoogle).toHaveBeenCalledWith(false);
    expect(navigateByUrl).toHaveBeenCalledWith('/onboarding');
  });

  it('logs the Firebase code when Google sign-up popup authentication fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    signInWithGoogle.mockRejectedValue({ code: 'auth/popup-closed-by-user' });
    getErrorMessage.mockReturnValue('Google sign-in was cancelled.');
    const component = TestBed.createComponent(AuthPageComponent).componentInstance;

    await component.signInWithGoogle();

    expect(consoleError).toHaveBeenCalledWith('[auth] Google authentication failed', {
      operation: 'sign-up',
      code: 'auth/popup-closed-by-user',
    });
  });

  it('logs safe details for code-less auth failures', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    signInWithGoogle.mockRejectedValue(new Error('Google auth setup failed'));
    getErrorMessage.mockReturnValue('Google sign-in failed.');
    const component = TestBed.createComponent(AuthPageComponent).componentInstance;

    await component.signInWithGoogle();

    expect(consoleError).toHaveBeenCalledWith('[auth] Google authentication failed', {
      operation: 'sign-up',
      code: 'unknown',
      name: 'Error',
      message: 'Google auth setup failed',
    });
  });

  it('preserves uppercase internal auth codes and redacts identifying error details', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    signInWithGoogle.mockRejectedValue(Object.assign(new Error('Failed for traveler@example.com'), {
      code: 'AUTH_APP_CHECK_UNAVAILABLE',
      reason: 'app-check-token-unavailable',
    }));
    getErrorMessage.mockReturnValue('Google sign-in failed.');
    const component = TestBed.createComponent(AuthPageComponent).componentInstance;

    await component.signInWithGoogle();

    expect(consoleError).toHaveBeenCalledWith('[auth] Google authentication failed', {
      operation: 'sign-up',
      code: 'AUTH_APP_CHECK_UNAVAILABLE',
      name: 'Error',
      reason: 'app-check-token-unavailable',
      message: 'Failed for [redacted-email]',
    });
  });
});
