import { Component, OnInit, inject, signal } from '@angular/core';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { AnalyticsService } from '../../../core/analytics/analytics.service';
import { AuthService } from '../../../core/auth/auth.service';
import {
  HOST_PARTICIPATION_TERMS_TEXT,
  HOST_PARTICIPATION_TERMS_VERSION,
  HOST_PARTICIPATION_TERMS_DIGEST,
  HostPrivateProfile,
  HostProfile,
  HostProfileVisibility,
} from '../../../core/models/host-profile.model';
import { HostProfileService } from '../../../core/services/host-profile.service';
import {
  createAsyncGenerationTracker,
  evaluateHostProfileState,
  parseLanguageCodes,
} from '../../../core/hosting/host-traveler-workflow-logic';

const LANGUAGE_CODE = /^[a-z]{2,3}(?:-[A-Z]{2})?$/;

@Component({
  selector: 'app-host-onboarding',
  providers: [HostProfileService],
  imports: [
    RouterLink,
    ReactiveFormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatInputModule,
    TranslatePipe,
  ],
  templateUrl: './host-onboarding.component.html',
  styleUrl: './host-onboarding.component.scss',
})
export class HostOnboardingComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly analytics = inject(AnalyticsService, { optional: true });
  private readonly hostProfiles = inject(HostProfileService);
  private readonly formBuilder = inject(FormBuilder).nonNullable;
  private readonly loadTracker = createAsyncGenerationTracker();
  readonly termsText = HOST_PARTICIPATION_TERMS_TEXT;
  readonly termsVersion = HOST_PARTICIPATION_TERMS_VERSION;
  readonly privacyWarning =
    'Your host profile starts private. If you make it public, only the profile details you provide will be shared. Do not include phone numbers, email addresses, exact residential addresses, or other sensitive personal information in your name or introduction. Free text can still reveal sensitive information, so review it before making your profile public.';
  readonly isLoadingProfile = signal(true);
  readonly isSubmitting = signal(false);
  readonly isSavingProfile = signal(false);
  readonly isUpdatingVisibility = signal(false);
  readonly isWithdrawing = signal(false);
  readonly isResuming = signal(false);
  readonly isComplete = signal(false);
  readonly isWithdrawn = signal(false);
  readonly canWithdraw = signal(false);
  readonly confirmingPublicVisibility = signal(false);
  readonly existingProfile = signal<HostProfile | null>(null);
  readonly consentState = signal<HostPrivateProfile | null>(null);
  readonly errorMessage = signal('');
  readonly profileErrorMessage = signal('');
  readonly profileSuccessMessage = signal('');
  private consentEventId: string | null = null;
  private consentRequest: ConsentRequest | null = null;
  private withdrawalRequest: ConsentRequest | null = null;
  private resumeRequest: ConsentRequest | null = null;
  private hasLoadedOnce = false;
  readonly form = this.formBuilder.group({
    displayName: [
      this.auth.currentUser?.displayName ?? '',
      [Validators.required, Validators.pattern(/\S/), Validators.maxLength(100)],
    ],
    introduction: ['', Validators.maxLength(500)],
    languages: ['', languageListValidator],
    consent: [false, Validators.requiredTrue],
  });

  async ngOnInit(): Promise<void> {
    const token = this.loadTracker.next();
    if (!this.hasLoadedOnce) {
      this.isLoadingProfile.set(true);
    }
    try {
      const existingProfile = await this.hostProfiles.getOwnProfile(true);
      const consent = await this.hostProfiles.getOwnConsentState(true);
      if (!this.loadTracker.isLatest(token)) return;
      this.applyConsent(consent);
      if (existingProfile) {
        this.existingProfile.set(existingProfile);
        this.populateFormFromProfile(existingProfile);
        this.isComplete.set(true);
      }
      this.hasLoadedOnce = true;
    } catch (error) {
      if (!this.loadTracker.isLatest(token)) return;
      this.errorMessage.set(this.auth.getErrorMessage(error));
    } finally {
      if (this.loadTracker.isLatest(token)) {
        this.isLoadingProfile.set(false);
      }
    }
  }

  profileEvaluation() {
    return evaluateHostProfileState(
      this.existingProfile(),
      this.consentState(),
      HOST_PARTICIPATION_TERMS_VERSION,
      HOST_PARTICIPATION_TERMS_DIGEST,
    );
  }

  hostInitials(name: string): string {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'OH';
    return parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('');
  }

  previewLanguages(): string[] {
    return parseLanguageCodes(this.form.controls.languages.value ?? '');
  }

  async submit(): Promise<void> {
    this.errorMessage.set('');
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    if (!this.auth.currentUser) {
      this.errorMessage.set('Sign in again before starting a host profile.');
      return;
    }

    this.isSubmitting.set(true);
    try {
      this.consentRequest ??= this.newConsentRequest();
      const values = this.form.getRawValue();
      this.consentEventId = await this.hostProfiles.acceptParticipation(
        this.consentRequest.key, this.consentRequest.expectedEventId,
      );
      this.isWithdrawn.set(false);
      this.canWithdraw.set(true);
      this.consentState.set({
        uid: this.auth.currentUser.uid,
        termsVersion: HOST_PARTICIPATION_TERMS_VERSION,
        termsDigest: HOST_PARTICIPATION_TERMS_DIGEST,
        consentState: 'accepted',
        eventId: this.consentEventId,
        updatedAt: this.consentState()?.updatedAt as HostPrivateProfile['updatedAt'],
      });
      const displayName = values.displayName.trim();
      const introduction = values.introduction.trim();
      const languages = parseLanguages(values.languages);
      await this.hostProfiles.createProfile({
        displayName,
        ...(introduction ? { introduction } : {}),
        languages,
      });
      this.existingProfile.set({
        uid: this.auth.currentUser.uid,
        displayName,
        ...(introduction ? { introduction } : {}),
        languages,
        visibility: 'private',
        createdAt: this.existingProfile()?.createdAt as HostProfile['createdAt'],
        updatedAt: this.existingProfile()?.updatedAt as HostProfile['updatedAt'],
      });
      this.form.markAsPristine();
      this.isComplete.set(true);
      this.analytics?.trackEvent('host_profile_created');
    } catch (error) {
      if (isStaleConsentRequest(error)) this.consentRequest = null;
      await this.handleConsentError(error);
    } finally {
      this.isSubmitting.set(false);
    }
  }

  async saveProfileEdits(): Promise<void> {
    this.profileErrorMessage.set('');
    this.profileSuccessMessage.set('');
    this.form.controls.displayName.markAsTouched();
    this.form.controls.introduction.markAsTouched();
    this.form.controls.languages.markAsTouched();
    if (
      this.form.controls.displayName.invalid
      || this.form.controls.introduction.invalid
      || this.form.controls.languages.invalid
      || this.isSavingProfile()
    ) {
      return;
    }

    this.isSavingProfile.set(true);
    try {
      const displayName = this.form.controls.displayName.value.trim();
      const introduction = this.form.controls.introduction.value.trim();
      const languages = parseLanguages(this.form.controls.languages.value);
      await this.hostProfiles.updateOwnProfile({
        displayName,
        introduction,
        languages,
      });
      this.existingProfile.update((current) => current ? {
        ...current,
        displayName,
        introduction,
        languages,
      } : current);
      this.form.markAsPristine();
      this.profileSuccessMessage.set('Your host profile changes have been saved.');
    } catch (error) {
      this.profileErrorMessage.set(this.auth.getErrorMessage(error));
    } finally {
      this.isSavingProfile.set(false);
    }
  }

  requestPublicVisibility(): void {
    this.profileErrorMessage.set('');
    this.profileSuccessMessage.set('');
    if (this.isWithdrawn()) {
      this.profileErrorMessage.set(
        'Agree to the current host participation terms before making your host profile public.',
      );
      return;
    }
    this.confirmingPublicVisibility.set(true);
  }

  cancelPublicVisibility(): void {
    this.confirmingPublicVisibility.set(false);
  }

  async setVisibility(visibility: HostProfileVisibility): Promise<void> {
    if (this.isUpdatingVisibility()) return;
    if (visibility === 'public' && this.isWithdrawn()) {
      this.profileErrorMessage.set(
        'Agree to the current host participation terms before making your host profile public.',
      );
      return;
    }
    this.profileErrorMessage.set('');
    this.profileSuccessMessage.set('');
    this.isUpdatingVisibility.set(true);
    try {
      await this.hostProfiles.updateOwnProfile({ visibility });
      this.existingProfile.update((current) => current ? { ...current, visibility } : current);
      this.confirmingPublicVisibility.set(false);
      this.profileSuccessMessage.set(
        visibility === 'public'
          ? 'Your host profile is now public on published listings.'
          : 'Your host profile is now private.',
      );
    } catch (error) {
      this.profileErrorMessage.set(this.auth.getErrorMessage(error));
    } finally {
      this.isUpdatingVisibility.set(false);
    }
  }

  async withdrawConsent(): Promise<void> {
    this.errorMessage.set('');
    this.profileSuccessMessage.set('');
    this.confirmingPublicVisibility.set(false);
    this.isWithdrawing.set(true);
    try {
      this.withdrawalRequest ??= this.newConsentRequest();
      this.consentEventId = await this.hostProfiles.withdrawParticipation(
        this.withdrawalRequest.key, this.withdrawalRequest.expectedEventId,
      );
      this.withdrawalRequest = null;
      this.isWithdrawn.set(true);
      this.canWithdraw.set(false);
      this.consentState.update((current) => current ? {
        ...current,
        consentState: 'withdrawn',
        eventId: this.consentEventId ?? current.eventId,
      } : {
        uid: this.auth.currentUser?.uid ?? '',
        termsVersion: HOST_PARTICIPATION_TERMS_VERSION,
        termsDigest: HOST_PARTICIPATION_TERMS_DIGEST,
        consentState: 'withdrawn',
        eventId: this.consentEventId ?? '',
        updatedAt: null as unknown as HostPrivateProfile['updatedAt'],
      });
      this.form.controls.consent.reset(false);
    } catch (error) {
      if (isStaleConsentRequest(error)) this.withdrawalRequest = null;
      await this.handleConsentError(error);
    } finally {
      this.isWithdrawing.set(false);
    }
  }

  async resumeHosting(): Promise<void> {
    this.errorMessage.set('');
    this.profileSuccessMessage.set('');
    if (this.form.controls.consent.invalid) {
      this.form.controls.consent.markAsTouched();
      return;
    }

    this.isResuming.set(true);
    try {
      this.resumeRequest ??= this.newConsentRequest();
      this.consentEventId = await this.hostProfiles.acceptParticipation(
        this.resumeRequest.key, this.resumeRequest.expectedEventId,
      );
      this.resumeRequest = null;
      this.isWithdrawn.set(false);
      this.canWithdraw.set(true);
      this.consentState.update((current) => ({
        uid: current?.uid ?? this.auth.currentUser?.uid ?? '',
        termsVersion: HOST_PARTICIPATION_TERMS_VERSION,
        termsDigest: HOST_PARTICIPATION_TERMS_DIGEST,
        consentState: 'accepted',
        eventId: this.consentEventId ?? '',
        updatedAt: (current?.updatedAt ?? null) as HostPrivateProfile['updatedAt'],
      }));
    } catch (error) {
      if (isStaleConsentRequest(error)) this.resumeRequest = null;
      await this.handleConsentError(error);
    } finally {
      this.isResuming.set(false);
    }
  }

  private populateFormFromProfile(profile: HostProfile): void {
    this.form.patchValue({
      displayName: typeof profile.displayName === 'string' ? profile.displayName : '',
      introduction: typeof profile.introduction === 'string' ? profile.introduction : '',
      languages: Array.isArray(profile.languages) ? profile.languages.join(', ') : '',
    });
  }

  private newConsentRequest(): ConsentRequest {
    return { key: globalThis.crypto.randomUUID(), expectedEventId: this.consentEventId };
  }

  private applyConsent(consent: HostPrivateProfile | null): void {
    this.consentState.set(consent);
    this.consentEventId = consent?.eventId ?? null;
    this.canWithdraw.set(consent?.consentState === 'accepted');
    this.isWithdrawn.set(
      consent?.consentState !== 'accepted'
      || consent.termsVersion !== HOST_PARTICIPATION_TERMS_VERSION
      || consent.termsDigest !== HOST_PARTICIPATION_TERMS_DIGEST,
    );
  }

  private async handleConsentError(error: unknown): Promise<void> {
    if (isStaleConsentRequest(error)) {
      try {
        this.applyConsent(await this.hostProfiles.getOwnConsentState(true));
      } catch {
        this.errorMessage.set('Could not refresh your consent. Reload the page before trying again.');
        return;
      }
    }
    this.errorMessage.set(this.auth.getErrorMessage(error));
  }
}

interface ConsentRequest {
  key: string;
  expectedEventId: string | null;
}

function isStaleConsentRequest(error: unknown): boolean {
  return typeof error === 'object'
    && error !== null
    && 'details' in error
    && typeof error.details === 'object'
    && error.details !== null
    && 'reason' in error.details
    && error.details.reason === 'stale-consent-request';
}

export const languageListValidator: ValidatorFn = (
  control: AbstractControl,
): ValidationErrors | null => {
  const value = typeof control.value === 'string' ? control.value.trim() : '';
  if (!value) return null;
  const languages = parseLanguages(value);
  return languages.length <= 10
    && languages.every((language) => LANGUAGE_CODE.test(language))
    && new Set(languages).size === languages.length
    ? null
    : { languageList: true };
};

function parseLanguages(value: string): string[] {
  return value.split(',').map((language) => language.trim()).filter(Boolean);
}
