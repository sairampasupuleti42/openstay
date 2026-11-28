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
  styles: `
    :host { display: block; min-height: 80vh; background: var(--openstay-cream); }
    .page { width: min(100%, 1120px); margin: auto; padding: clamp(28px, 6vw, 64px) 16px 76px; }
    .panel, .member, .state { border: 1px solid var(--openstay-border); border-radius: var(--openstay-card-radius); background: var(--openstay-warm-white); box-shadow: var(--openstay-soft-shadow); }
    .panel, .state { padding: clamp(20px, 4vw, 30px); }
    .eyebrow { color: var(--openstay-forest); font-size: 12px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; }
    h1 { margin: 10px 0; font-size: clamp(34px, 7vw, 52px); line-height: 1.05; }
    .intro, .muted { color: var(--openstay-muted); line-height: 1.65; }
    .consent { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 20px; margin-top: 24px; padding: 18px; border-radius: 18px; background: var(--openstay-cream); }
    .consent p { margin: 5px 0 0; color: var(--openstay-muted); line-height: 1.5; }
    .consent button, .actions button, .actions a { min-height: 46px; border-radius: 999px; }
    .primary { background: var(--openstay-forest); color: #fff; }
    form { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-top: 20px; }
    mat-form-field { width: 100%; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; grid-column: 1 / -1; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 16px; margin-top: 24px; }
    .member { overflow: hidden; box-shadow: none; }
    .member img { display: block; width: 100%; height: 190px; object-fit: cover; background: var(--openstay-cream); }
    .member-content { padding: 18px; }
    .member h2 { margin: 0 0 4px; font-size: 21px; }
    .username { color: var(--openstay-forest); }
    .tags { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0 0; }
    .tag { padding: 6px 10px; border-radius: 999px; background: var(--openstay-cream); font-size: 12px; }
    .error { color: #a4262c; }
    @media (max-width: 700px) { form { grid-template-columns: 1fr; } .consent { grid-template-columns: 1fr; } .actions { flex-direction: column; } .actions button { width: 100%; } }
  `,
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
