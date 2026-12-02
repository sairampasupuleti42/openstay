import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { RouterLink } from '@angular/router';
import {
  DiscoverableMember,
  MemberDiscoveryVisibility,
  MemberDiscoveryVisibilityField,
} from '../../core/models/trust-safety.model';
import { TrustSafetyService } from '../../core/services/trust-safety.service';

@Component({
  selector: 'app-member-discovery-page',
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    ReactiveFormsModule,
    RouterLink,
  ],
  templateUrl: './member-discovery-page.component.html',
  styleUrl: './member-discovery-page.component.scss',
})
export class MemberDiscoveryPageComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly service = inject(TrustSafetyService);
  private readonly formBuilder = inject(FormBuilder).nonNullable;
  readonly consent = signal<boolean | null>(null);
  readonly consentState = signal<'loading' | 'loaded' | 'error'>('loading');
  readonly visibilitySyncState = signal<'confirmed' | 'reconciling' | 'error'>('confirmed');
  readonly savingConsent = signal(false);
  readonly savingVisibility = signal(false);
  readonly searching = signal(false);
  readonly error = signal('');
  readonly visibilityError = signal('');
  readonly message = signal('');
  readonly visibilityMessage = signal('');
  readonly members = signal<DiscoverableMember[]>([]);
  readonly nextCursor = signal<string | null>(null);
  readonly hasMore = signal(false);
  readonly visibility = signal<MemberDiscoveryVisibility>({
    photoURL: true,
    bio: true,
    city: true,
    country: true,
    roles: true,
    languages: true,
    interests: true,
  });
  readonly visibilityOptions: {
    field: MemberDiscoveryVisibilityField;
    label: string;
  }[] = [
    { field: 'photoURL', label: 'Profile photo' },
    { field: 'bio', label: 'About me' },
    { field: 'city', label: 'City' },
    { field: 'country', label: 'Country' },
    { field: 'roles', label: 'Member types' },
    { field: 'languages', label: 'Languages' },
    { field: 'interests', label: 'Interests' },
  ];
  readonly form = this.formBuilder.group({
    city: [''],
    country: [''],
    role: ['' as '' | 'traveller' | 'host'],
  });
  private consentRequestGeneration = 0;
  private searchGeneration = 0;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.consentRequestGeneration++;
      this.searchGeneration++;
    });
  }

  ngOnInit(): void {
    void this.loadConsent();
  }

  async loadConsent(): Promise<void> {
    const requestGeneration = ++this.consentRequestGeneration;
    this.invalidateSearch();
    this.consentState.set('loading');
    this.consent.set(null);
    this.members.set([]);
    this.error.set('');
    this.message.set('');
    try {
      const { enabled, visibility } = await this.service.getDiscoveryConsent();
      if (requestGeneration !== this.consentRequestGeneration) return;
      this.consent.set(enabled);
      this.visibility.set(visibility);
      this.visibilitySyncState.set('confirmed');
      this.visibilityError.set('');
      this.consentState.set('loaded');
      if (enabled) await this.search();
    } catch (error) {
      if (requestGeneration !== this.consentRequestGeneration) return;
      this.error.set(this.service.errorMessage(error));
      this.consentState.set('error');
    }
  }

  async updateVisibility(field: MemberDiscoveryVisibilityField, visible: boolean): Promise<void> {
    if (this.consentState() !== 'loaded'
        || this.visibilitySyncState() !== 'confirmed'
        || this.savingConsent() || this.savingVisibility()
        || this.visibility()[field] === visible) return;
    this.savingVisibility.set(true);
    this.visibilityError.set('');
    this.visibilityMessage.set('');
    try {
      const result = await this.service.setDiscoveryVisibility(field, visible);
      this.visibility.set(result.visibility);
      this.visibilityMessage.set('Your profile visibility settings have been updated.');
      this.refreshMembersAfterVisibilityChange();
    } catch (error) {
      await this.reconcileVisibilityAfterFailure(this.service.errorMessage(error));
    } finally {
      this.savingVisibility.set(false);
    }
  }

  private async reconcileVisibilityAfterFailure(updateError: string): Promise<void> {
    this.visibilitySyncState.set('reconciling');
    this.invalidateSearch();
    this.members.set([]);
    try {
      const { enabled, visibility } = await this.service.getDiscoveryConsent();
      this.consent.set(enabled);
      this.visibility.set(visibility);
      this.visibilitySyncState.set('confirmed');
      this.visibilityError.set(`${updateError} The latest saved settings were reloaded from the server.`);
      this.visibilityMessage.set('Current saved visibility settings have been refreshed.');
      this.refreshMembersAfterVisibilityChange();
    } catch (error) {
      this.visibilitySyncState.set('error');
      this.visibilityError.set(
        `${updateError} The change may have been saved, but current settings could not be confirmed. `
        + `${this.service.errorMessage(error)} Reload saved settings to verify.`,
      );
    }
  }

  async reloadVisibility(): Promise<void> {
    if (this.visibilitySyncState() === 'reconciling' || this.savingVisibility()) return;
    this.visibilitySyncState.set('reconciling');
    this.savingVisibility.set(true);
    this.invalidateSearch();
    this.members.set([]);
    try {
      const { enabled, visibility } = await this.service.getDiscoveryConsent();
      this.consent.set(enabled);
      this.visibility.set(visibility);
      this.visibilitySyncState.set('confirmed');
      this.visibilityError.set('');
      this.visibilityMessage.set('Current saved visibility settings have been refreshed.');
      this.refreshMembersAfterVisibilityChange();
    } catch (error) {
      this.visibilitySyncState.set('error');
      this.visibilityError.set(
        `Unable to reload saved visibility settings. ${this.service.errorMessage(error)}`,
      );
    } finally {
      this.savingVisibility.set(false);
    }
  }

  private refreshMembersAfterVisibilityChange(): void {
    this.members.set([]);
    this.nextCursor.set(null);
    this.hasMore.set(false);
    this.invalidateSearch();
    if (!this.consent()) return;
    void this.search();
  }

  private invalidateSearch(): void {
    this.searchGeneration += 1;
    this.searching.set(false);
  }

  handleVisibilityChange(field: MemberDiscoveryVisibilityField, event: Event): void {
    if (event.target instanceof HTMLInputElement) {
      const visible = event.target.checked;
      event.target.checked = this.visibility()[field];
      void this.updateVisibility(field, visible);
    }
  }

  async updateConsent(enabled: boolean): Promise<void> {
    if (this.consentState() !== 'loaded'
        || this.visibilitySyncState() !== 'confirmed'
        || this.savingConsent() || this.savingVisibility()
        || this.consent() === enabled) return;
    this.savingConsent.set(true);
    this.error.set('');
    this.message.set('');
    try {
      const result = await this.service.setDiscoveryConsent(enabled, crypto.randomUUID());
      this.invalidateSearch();
      this.consent.set(result.enabled);
      this.members.set([]);
      this.nextCursor.set(null);
      this.hasMore.set(false);
      this.message.set(enabled
        ? 'Your public profile is now discoverable. You can turn this off at any time.'
        : 'Your profile has been removed from member discovery.');
      if (enabled) await this.search();
    } catch (error) {
      const updateError = this.service.errorMessage(error);
      const requestGeneration = ++this.consentRequestGeneration;
      this.invalidateSearch();
      this.members.set([]);
      this.consent.set(null);
      this.consentState.set('loading');
      this.error.set(`${updateError} Refreshing your saved privacy setting.`);
      try {
        const { enabled: savedConsent, visibility } = await this.service.getDiscoveryConsent();
        if (requestGeneration !== this.consentRequestGeneration) return;
        this.consent.set(savedConsent);
        this.visibility.set(visibility);
        this.visibilitySyncState.set('confirmed');
        this.visibilityError.set('');
        this.consentState.set('loaded');
        this.message.set('Your current privacy setting was refreshed from the server.');
        if (savedConsent) await this.search();
        const searchError = this.error();
        this.error.set(
          `${updateError} The current privacy setting was refreshed from the server.`
          + (searchError ? ` ${searchError}` : ''),
        );
      } catch (refreshError) {
        if (requestGeneration !== this.consentRequestGeneration) return;
        this.error.set(
          `${updateError} The change may have been saved, but the current setting could not be confirmed. `
          + `${this.service.errorMessage(refreshError)} Retry loading your privacy setting.`,
        );
        this.consentState.set('error');
      }
    } finally {
      this.savingConsent.set(false);
    }
  }

  async search(more = false): Promise<void> {
    if (this.consentState() !== 'loaded'
        || !this.consent() || this.searching() || (more && !this.nextCursor())) return;
    const requestGeneration = ++this.searchGeneration;
    this.searching.set(true);
    this.error.set('');
    try {
      const value = this.form.getRawValue();
      const page = await this.service.searchMembers({
        ...(value.city.trim() ? { city: value.city.trim() } : {}),
        ...(value.country.trim() ? { country: value.country.trim() } : {}),
        ...(value.role ? { role: value.role } : {}),
      }, 12, more ? this.nextCursor() : null);
      if (requestGeneration !== this.searchGeneration
          || this.consentState() !== 'loaded' || !this.consent()) return;
      this.members.set(more ? [...this.members(), ...page.items] : page.items);
      this.nextCursor.set(page.nextCursor);
      this.hasMore.set(page.hasMore);
    } catch (error) {
      if (requestGeneration === this.searchGeneration) {
        this.error.set(this.service.errorMessage(error));
      }
    } finally {
      if (requestGeneration === this.searchGeneration) this.searching.set(false);
    }
  }
}
