import { Component, OnInit, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { RouterLink } from '@angular/router';
import { DiscoverableMember } from '../../core/models/trust-safety.model';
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
  private readonly service = inject(TrustSafetyService);
  private readonly formBuilder = inject(FormBuilder).nonNullable;
  readonly consent = signal<boolean | null>(null);
  readonly loadingConsent = signal(true);
  readonly savingConsent = signal(false);
  readonly searching = signal(false);
  readonly error = signal('');
  readonly message = signal('');
  readonly members = signal<DiscoverableMember[]>([]);
  readonly nextCursor = signal<string | null>(null);
  readonly hasMore = signal(false);
  readonly form = this.formBuilder.group({
    city: [''],
    country: [''],
    role: ['' as '' | 'traveller' | 'host'],
  });

  ngOnInit(): void {
    void this.loadConsent();
  }

  async loadConsent(): Promise<void> {
    this.loadingConsent.set(true);
    this.error.set('');
    try {
      const { enabled } = await this.service.getDiscoveryConsent();
      this.consent.set(enabled);
      if (enabled) await this.search();
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.loadingConsent.set(false);
    }
  }

  async updateConsent(enabled: boolean): Promise<void> {
    if (this.savingConsent() || this.consent() === enabled) return;
    this.savingConsent.set(true);
    this.error.set('');
    this.message.set('');
    try {
      const result = await this.service.setDiscoveryConsent(enabled, crypto.randomUUID());
      this.consent.set(result.enabled);
      this.members.set([]);
      this.nextCursor.set(null);
      this.hasMore.set(false);
      this.message.set(enabled
        ? 'Your public profile is now discoverable. You can turn this off at any time.'
        : 'Your profile has been removed from member discovery.');
      if (enabled) await this.search();
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.savingConsent.set(false);
    }
  }

  async search(more = false): Promise<void> {
    if (!this.consent() || this.searching() || (more && !this.nextCursor())) return;
    this.searching.set(true);
    this.error.set('');
    try {
      const value = this.form.getRawValue();
      const page = await this.service.searchMembers({
        ...(value.city.trim() ? { city: value.city.trim() } : {}),
        ...(value.country.trim() ? { country: value.country.trim() } : {}),
        ...(value.role ? { role: value.role } : {}),
      }, 12, more ? this.nextCursor() : null);
      this.members.set(more ? [...this.members(), ...page.items] : page.items);
      this.nextCursor.set(page.nextCursor);
      this.hasMore.set(page.hasMore);
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.searching.set(false);
    }
  }
}
