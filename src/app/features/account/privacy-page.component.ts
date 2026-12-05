import { Component, OnInit, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { CommunityNotificationPreferences } from '../../core/models/community.model';
import { HostProfileVisibility } from '../../core/models/host-profile.model';
import { MemberDiscoveryVisibility, MemberDiscoveryVisibilityField } from '../../core/models/trust-safety.model';
import { CommunityService } from '../../core/services/community.service';
import { DataExportService } from '../../core/services/data-export.service';
import { HostProfileService } from '../../core/services/host-profile.service';
import { TrustSafetyService } from '../../core/services/trust-safety.service';

@Component({
  selector: 'app-privacy-page',
  imports: [MatButtonModule, RouterLink],
  templateUrl: './privacy-page.component.html',
  styleUrl: './privacy-page.component.scss',
})
export class PrivacyPageComponent implements OnInit {
  private readonly trust = inject(TrustSafetyService);
  private readonly community = inject(CommunityService);
  private readonly exporter = inject(DataExportService);
  private readonly hostProfiles = inject(HostProfileService);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly exporting = signal(false);
  readonly error = signal('');
  readonly message = signal('');
  readonly progress = signal('');
  readonly enabled = signal(false);
  readonly visibility = signal<MemberDiscoveryVisibility | null>(null);
  readonly notifications = signal<CommunityNotificationPreferences | null>(null);
  readonly hostVisibility = signal<HostProfileVisibility | null>(null);
  readonly confirmingHostPublic = signal(false);
  readonly fields: { field: MemberDiscoveryVisibilityField; label: string }[] = [
    { field: 'photoURL', label: 'Profile photo' },
    { field: 'bio', label: 'About me' },
    { field: 'city', label: 'City' },
    { field: 'country', label: 'Country' },
    { field: 'roles', label: 'Member types' },
    { field: 'languages', label: 'Languages' },
    { field: 'interests', label: 'Interests' },
  ];
  readonly notificationFields: { field: keyof CommunityNotificationPreferences; label: string }[] = [
    { field: 'followers', label: 'New followers' },
    { field: 'likes', label: 'Likes on your posts' },
    { field: 'comments', label: 'Comments on your posts' },
  ];

  ngOnInit(): void { void this.load(); }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const [discovery, notifications, host] = await Promise.all([
        this.trust.getDiscoveryConsent(), this.community.notificationPreferences(),
        this.hostProfiles.getOwnProfile(true),
      ]);
      this.enabled.set(discovery.enabled);
      this.visibility.set(discovery.visibility);
      this.notifications.set(notifications);
      this.hostVisibility.set(host?.visibility ?? null);
      this.confirmingHostPublic.set(false);
    } catch (error) {
      this.visibility.set(null);
      this.notifications.set(null);
      this.hostVisibility.set(null);
      this.error.set(this.trust.errorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  async setConsent(): Promise<void> {
    await this.save(async () => {
      const result = await this.trust.setDiscoveryConsent(!this.enabled(), crypto.randomUUID());
      this.enabled.set(result.enabled);
    });
  }

  async setVisibility(field: MemberDiscoveryVisibilityField, event: Event): Promise<void> {
    const current = this.visibility();
    if (!current || !(event.target instanceof HTMLInputElement)) return;
    const value = event.target.checked;
    event.target.checked = current[field];
    await this.save(async () => {
      const result = await this.trust.setDiscoveryVisibility(field, value);
      this.visibility.set(result.visibility);
    });
  }

  async setNotification(field: keyof CommunityNotificationPreferences, event: Event): Promise<void> {
    const current = this.notifications();
    if (!current || !(event.target instanceof HTMLInputElement)) return;
    const value = event.target.checked;
    event.target.checked = current[field];
    await this.save(async () => {
      this.notifications.set(await this.community.updateNotificationPreferences({ ...current, [field]: value }));
    });
  }

  async setHostVisibility(visibility: HostProfileVisibility): Promise<void> {
    if (!this.hostVisibility() || this.hostVisibility() === visibility) return;
    await this.save(async () => {
      await this.hostProfiles.updateOwnProfile({ visibility });
      this.hostVisibility.set(visibility);
      this.confirmingHostPublic.set(false);
    });
  }

  private async save(action: () => Promise<void>): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      await action();
      this.message.set('Your preference has been saved.');
    } catch (error) {
      const message = this.trust.errorMessage(error);
      await this.load();
      this.error.set(`${message} ${this.visibility() ? 'Saved preferences were reloaded.' : 'Reload preferences to confirm the saved values.'}`);
    } finally {
      this.saving.set(false);
    }
  }

  async download(): Promise<void> {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.error.set('');
    this.message.set('');
    try {
      await this.exporter.download((category) => this.progress.set(category));
      this.message.set('Your download is ready. Keep the file in a safe place.');
    } catch (error) {
      this.error.set(this.trust.errorMessage(error));
    } finally {
      this.progress.set('');
      this.exporting.set(false);
    }
  }
}
