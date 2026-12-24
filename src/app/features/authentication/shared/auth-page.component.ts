import { Component, ElementRef, OnInit, computed, effect, inject, signal } from '@angular/core';
import {
  AbstractControl,
  FormControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { User } from '@angular/fire/auth';
import { map } from 'rxjs';
import { toSignal } from '@angular/core/rxjs-interop';
import { AuthService } from '../../../core/auth/auth.service';
import { AnalyticsService } from '../../../core/analytics/analytics.service';

function authErrorDetails(error: unknown): Record<string, string> {
  const details: Record<string, string> = { code: 'unknown' };
  if (typeof error !== 'object' || error === null) return details;
  if ('code' in error && typeof error['code'] === 'string' && /^[A-Za-z][A-Za-z0-9_/-]{0,80}$/.test(error['code'])) {
    details['code'] = error['code'];
  }
  if ('name' in error && typeof error['name'] === 'string' && /^[A-Za-z][A-Za-z0-9.-]{0,40}$/.test(error['name'])) {
    details['name'] = error['name'];
  }
  if ('reason' in error && typeof error['reason'] === 'string' && /^[a-z][a-z0-9-]{0,80}$/.test(error['reason'])) {
    details['reason'] = error['reason'];
  }
  if ('message' in error && typeof error['message'] === 'string') {
    const message = error['message']
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[redacted-email]')
      .replace(/\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted-token]')
      .replace(/https?:\/\/[^\s)]+/g, '[redacted-url]')
      .replace(/[\r\n\t]/g, ' ')
      .slice(0, 240);
    if (message) details['message'] = message;
  }
  return details;
}

@Component({
  selector: 'app-auth-page',
  imports: [
    RouterLink,
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
  ],
  templateUrl: './auth-page.component.html',
  styleUrl: './auth-page.component.scss',
})
export class AuthPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly formBuilder = inject(FormBuilder).nonNullable;
  private readonly element: ElementRef<HTMLElement> = inject(ElementRef);
  readonly auth = inject(AuthService);
  private readonly analytics = inject(AnalyticsService, { optional: true });
  private readonly mode = toSignal(
    this.route.data.pipe(
      map((data) => typeof data['mode'] === 'string' ? data['mode'] : 'login'),
    ),
    { initialValue: 'login' },
  );
  readonly isRegister = computed(() => this.mode() === 'register');
  readonly isForgotPassword = computed(() => this.mode() === 'forgot-password');
  readonly isVerifyEmail = computed(() => this.mode() === 'verify-email');
  readonly isAccountUnavailable = computed(() => this.mode() === 'account-unavailable');
  readonly isSubmitting = signal(false);
  readonly passwordVisible = signal(false);
  readonly errorMessage = signal('');
  readonly successMessage = signal('');
  readonly confirmPasswordErrorState = {
    isErrorState: (control: FormControl | null): boolean =>
      !!control && control.touched && (control.invalid || control.parent?.hasError('passwordMismatch') === true),
  };
  readonly form = this.formBuilder.group({
    displayName: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(100)]],
    username: ['', [Validators.required, Validators.pattern(/^[a-z0-9_]{3,20}$/)]],
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(8)]],
    confirmPassword: ['', Validators.required],
    rememberDevice: false,
  }, { validators: passwordMatchValidator });
  private readonly resetRememberChoiceOnModeChange = effect(() => {
    this.mode();
    this.form.controls.rememberDevice.setValue(false, { emitEvent: false });
    this.errorMessage.set('');
    this.successMessage.set('');
  });
  private readonly passwordValue = toSignal(this.form.controls.password.valueChanges, {
    initialValue: this.form.controls.password.value,
  });
  readonly passwordStrength = computed(() => {
    const password = this.passwordValue();
    const score = [
      password.length >= 8,
      password.length >= 12,
      /[a-z]/.test(password) && /[A-Z]/.test(password),
      /\d/.test(password),
      /[^A-Za-z0-9]/.test(password),
    ].filter(Boolean).length;
    return {
      score,
      label: !password
        ? 'Not entered'
        : score <= 1
          ? 'Weak'
          : score === 2
            ? 'Fair'
            : score === 3
              ? 'Good'
              : 'Strong',
    };
  });

  ngOnInit(): void {
    if (this.isVerifyEmail()) void this.refreshVerificationStatus(false);
  }

  readonly submitLabel = computed(() => {
    if (this.isSubmitting()) return 'Please wait…';
    if (this.isRegister()) return 'Create account';
    if (this.isForgotPassword()) return 'Send reset link';
    return 'Sign in';
  });

  togglePasswordVisibility(): void {
    this.passwordVisible.update((visible) => !visible);
  }

  async submit(): Promise<void> {
    this.errorMessage.set('');
    this.successMessage.set('');
    const requiredControls = this.isForgotPassword()
      ? [this.form.controls.email]
      : this.isRegister()
        ? [
            this.form.controls.displayName,
            this.form.controls.username,
            this.form.controls.email,
            this.form.controls.password,
            this.form.controls.confirmPassword,
          ]
        : [this.form.controls.email, this.form.controls.password];
    if (
      requiredControls.some((control) => control.invalid) ||
      (this.isRegister() && this.form.hasError('passwordMismatch'))
    ) {
      requiredControls.forEach((control) => control.markAsTouched());
      const firstInvalid = requiredControls.find((control) =>
        control.invalid ||
        (control === this.form.controls.confirmPassword && this.form.hasError('passwordMismatch')),
      );
      const field = Object.entries(this.form.controls).find(([, control]) => control === firstInvalid)?.[0];
      if (field) {
        this.element.nativeElement.querySelector<HTMLInputElement>(`input[formControlName="${field}"]`)?.focus();
      }
      return;
    }

    this.isSubmitting.set(true);
    try {
      const { email, password, displayName, username, rememberDevice } = this.form.getRawValue();
      if (this.isRegister()) {
        await this.auth.register(email.trim(), password, {
          displayName: displayName.trim(),
          username: username.trim(),
        }, rememberDevice);
        await this.router.navigateByUrl('/auth/verify-email');
      } else if (this.isForgotPassword()) {
        try {
          await this.auth.sendPasswordReset(email.trim());
        } catch (error) {
          if (!this.auth.isUnknownEmailError(error)) throw error;
        }
        this.successMessage.set('If an account exists for that email, a password reset link is on its way.');
        this.analytics?.trackEvent('password_reset_requested');
      } else {
        const user = await this.auth.signIn(email.trim(), password, rememberDevice);
        await this.router.navigateByUrl(await this.destinationAfterSignIn(user));
      }
    } catch (error) {
      if (this.isRegister()) {
        console.error('[auth] sign-up failed', {
          method: 'password',
          ...authErrorDetails(error),
        });
      }
      this.errorMessage.set(this.auth.getErrorMessage(error));
    } finally {
      this.isSubmitting.set(false);
    }
  }

  async signInWithGoogle(): Promise<void> {
    this.errorMessage.set('');
    this.isSubmitting.set(true);
    try {
      const user = await this.auth.signInWithGoogle(this.form.controls.rememberDevice.value);
      await this.router.navigateByUrl(await this.destinationAfterSignIn(user));
    } catch (error) {
      console.error('[auth] Google authentication failed', {
        operation: this.isRegister() ? 'sign-up' : 'sign-in',
        ...authErrorDetails(error),
      });
      this.errorMessage.set(this.auth.getErrorMessage(error));
    } finally {
      this.isSubmitting.set(false);
    }
  }

  async resendVerification(): Promise<void> {
    this.errorMessage.set('');
    this.successMessage.set('');
    try {
      await this.auth.resendVerification();
      this.successMessage.set('A new verification email has been sent.');
    } catch (error) {
      this.errorMessage.set(this.auth.getErrorMessage(error));
    }
  }

  async checkVerification(): Promise<void> {
    await this.refreshVerificationStatus(true);
  }

  private async refreshVerificationStatus(showPendingMessage: boolean): Promise<void> {
    this.errorMessage.set('');
    try {
      const user = await this.auth.refreshCurrentUser();
      if (!user?.emailVerified) {
        if (showPendingMessage) {
          this.errorMessage.set('Your email is not verified yet. Check your inbox and try again.');
        }
        return;
      }
      await this.router.navigateByUrl(await this.destinationAfterSignIn(user));
    } catch (error) {
      this.errorMessage.set(this.auth.getErrorMessage(error));
    }
  }

  private async destinationAfterSignIn(user: User): Promise<string> {
    const destination = await this.auth.destinationFor(user);
    const returnUrl = this.safeReturnUrl();
    if (!returnUrl || destination === '/account/lifecycle') return destination;
    return destination === '/auth/verify-email'
      ? `${destination}?returnUrl=${encodeURIComponent(returnUrl)}`
      : returnUrl;
  }

  private safeReturnUrl(): string | null {
    const candidate = this.route.snapshot.queryParamMap?.get('returnUrl');
    if (!candidate?.startsWith('/') || candidate.startsWith('//') || candidate.includes('\\')) {
      return null;
    }
    try {
      const serialized = this.router.serializeUrl(this.router.parseUrl(candidate));
      return serialized.startsWith('/') && !serialized.startsWith('//') ? serialized : null;
    } catch {
      return null;
    }
  }
}

const passwordMatchValidator: ValidatorFn = (
  control: AbstractControl,
): ValidationErrors | null => {
  const password = control.get('password')?.value;
  const confirmation = control.get('confirmPassword')?.value;
  return confirmation && password !== confirmation
    ? { passwordMismatch: true }
    : null;
};
