import { DatePipe } from '@angular/common';
import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router } from '@angular/router';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import { AuthService } from '../../core/auth/auth.service';
import { NotificationPage, StayNotification } from '../../core/models/notification.model';
import { NotificationService } from '../../core/services/notification.service';
import { BrowserNotificationService } from '../../core/services/browser-notification.service';
import {
  CommunityNotificationPreferences,
} from '../../core/models/community.model';
import { CommunityService } from '../../core/services/community.service';

@Component({
  selector: 'app-notification-list-page',
  imports: [DatePipe, MatButtonModule],
  templateUrl: './notification-list-page.component.html',
  styleUrl: './notification-list-page.component.scss',
})
export class NotificationListPageComponent implements OnInit, OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly service = inject(NotificationService);
  private readonly community = inject(CommunityService);
  private readonly router = inject(Router);
  readonly browserNotifications = inject(BrowserNotificationService);
  private unsubscribeNotifications?: () => void;
  private unsubscribeCount?: () => void;
  private itemLimit = 20;
  private uid = '';

  readonly items = signal<StayNotification[]>([]);
  readonly cursor = signal<QueryDocumentSnapshot<DocumentData> | null>(null);
  readonly hasOlder = signal(false);
  readonly unreadCount = signal(0);
  readonly loading = signal(true);
  readonly loadingOlder = signal(false);
  readonly markingAll = signal(false);
  readonly updatingId = signal('');
  readonly error = signal('');
  readonly actionError = signal('');
  readonly success = signal('');
  readonly engagementPreferences = signal<CommunityNotificationPreferences | null>(null);
  readonly preferencesLoading = signal(true);
  readonly preferencesSaving = signal(false);
  readonly preferencesError = signal('');
  readonly preferencesMessage = signal('');

  ngOnInit(): void {
    this.uid = this.auth.currentUser?.uid ?? '';
    if (!this.uid) {
      this.error.set('Sign in to view notifications.');
      this.loading.set(false);
      return;
    }
    this.startWatch();
    void this.loadEngagementPreferences();
  }

  ngOnDestroy(): void {
    this.unsubscribeNotifications?.();
    this.unsubscribeCount?.();
  }

  retry(): void {
    this.unsubscribeNotifications?.();
    this.unsubscribeCount?.();
    this.itemLimit = 20;
    this.items.set([]);
    this.cursor.set(null);
    this.hasOlder.set(false);
    this.startWatch();
  }

  async loadOlder(): Promise<void> {
    if (!this.cursor() || this.loadingOlder() || !this.hasOlder()) return;
    this.loadingOlder.set(true);
    this.actionError.set('');
    this.itemLimit += 20;
    this.watchNotifications();
  }

  async open(notification: StayNotification): Promise<void> {
    this.actionError.set('');
    this.updatingId.set(notification.notificationId);
    try {
      await this.service.markRead(notification.notificationId);
      this.items.update((items) => items.filter((item) =>
        item.notificationId !== notification.notificationId));
    } catch (error) {
      this.actionError.set(this.service.errorMessage(error));
      this.updatingId.set('');
      return;
    }
    this.updatingId.set('');
    if (notification.type === 'community_appeal_assigned') {
      await this.router.navigateByUrl('/staff/trust/appeals');
    } else if (notification.type === 'community_content_moderated'
        || notification.type === 'community_appeal_submitted'
        || notification.type === 'community_appeal_decided') {
      await this.router.navigateByUrl('/account/appeals');
    } else if (notification.type === 'community_new_follower') {
      this.success.set('Notification marked as read.');
    } else if (notification.communityPostId && /^[a-f0-9]{64}$/.test(notification.communityPostId)) {
      await this.router.navigateByUrl(`/community/posts/${notification.communityPostId}`);
    } else if (notification.type === 'new_message' && notification.conversationId
        && /^[a-f0-9]{64}$/.test(notification.conversationId)) {
      await this.router.navigateByUrl(`/messages/${notification.conversationId}`);
    } else if (typeof notification.requestId === 'string'
        && /^[a-f0-9]{64}$/.test(notification.requestId)) {
      await this.router.navigateByUrl(`/requests/${notification.requestId}`);
    } else {
      this.actionError.set('This notification has an invalid destination.');
    }
  }

  updateEngagementPreference(
    key: keyof CommunityNotificationPreferences,
    event: Event,
  ): void {
    if (!(event.target instanceof HTMLInputElement)) return;
    const checked = event.target.checked;
    this.engagementPreferences.update((preferences) => preferences
      ? { ...preferences, [key]: checked }
      : preferences);
    this.preferencesMessage.set('');
  }

  async loadEngagementPreferences(): Promise<void> {
    this.preferencesLoading.set(true);
    this.preferencesError.set('');
    try {
      this.engagementPreferences.set(await this.community.notificationPreferences());
    } catch (error) {
      this.preferencesError.set(this.community.errorMessage(error));
    } finally {
      this.preferencesLoading.set(false);
    }
  }

  async saveEngagementPreferences(): Promise<void> {
    const preferences = this.engagementPreferences();
    if (!preferences || this.preferencesSaving()) return;
    this.preferencesSaving.set(true);
    this.preferencesError.set('');
    this.preferencesMessage.set('');
    try {
      this.engagementPreferences.set(await this.community.updateNotificationPreferences(preferences));
      this.preferencesMessage.set('Community notification preferences saved.');
    } catch (error) {
      this.preferencesError.set(this.community.errorMessage(error));
    } finally {
      this.preferencesSaving.set(false);
    }
  }

  async markOne(notification: StayNotification): Promise<void> {
    if (notification.read || this.updatingId()) return;
    this.updatingId.set(notification.notificationId);
    this.actionError.set('');
    try {
      await this.service.markRead(notification.notificationId);
      this.items.update((items) => items.filter((item) =>
        item.notificationId !== notification.notificationId));
    } catch (error) {
      this.actionError.set(this.service.errorMessage(error));
    } finally {
      this.updatingId.set('');
    }
  }

  async markAllRead(): Promise<void> {
    if (this.markingAll()) return;
    this.markingAll.set(true);
    this.actionError.set('');
    this.success.set('');
    try {
      const markedRead = await this.service.markAllRead();
      this.success.set(markedRead === 0 ? 'There are no unread notifications.' : 'Notifications marked as read and removed.');
    } catch (error) {
      this.actionError.set(this.service.errorMessage(error));
    } finally {
      this.markingAll.set(false);
    }
  }

  private startWatch(): void {
    this.loading.set(true);
    this.error.set('');
    this.watchNotifications();
    this.unsubscribeCount = this.service.watchUnreadCount(
      this.uid,
      (count) => this.unreadCount.set(count),
      (error) => this.error.set(this.service.errorMessage(error)),
    );
  }

  private watchNotifications(): void {
    this.unsubscribeNotifications?.();
    this.unsubscribeNotifications = this.service.watch(
      this.uid,
      (page) => this.receivePage(page),
      (error) => {
        this.error.set(this.service.errorMessage(error));
        this.loading.set(false);
        this.loadingOlder.set(false);
      },
      this.itemLimit,
    );
  }

  private receivePage(page: NotificationPage): void {
    this.items.set(page.items);
    this.cursor.set(page.cursor);
    this.hasOlder.set(page.hasOlder);
    this.loading.set(false);
    this.loadingOlder.set(false);
  }
}
