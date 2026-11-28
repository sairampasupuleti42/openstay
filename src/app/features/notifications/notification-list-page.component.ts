import { DatePipe } from '@angular/common';
import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Router } from '@angular/router';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import { AuthService } from '../../core/auth/auth.service';
import { NotificationPage, StayNotification } from '../../core/models/notification.model';
import { NotificationService } from '../../core/services/notification.service';
import { BrowserNotificationService } from '../../core/services/browser-notification.service';

@Component({
  selector: 'app-notification-list-page',
  imports: [DatePipe, MatButtonModule],
  templateUrl: './notification-list-page.component.html',
  styleUrl: './notification-list-page.component.scss',
})
export class NotificationListPageComponent implements OnInit, OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly service = inject(NotificationService);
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

  ngOnInit(): void {
    this.uid = this.auth.currentUser?.uid ?? '';
    if (!this.uid) {
      this.error.set('Sign in to view notifications.');
      this.loading.set(false);
      return;
    }
    this.startWatch();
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
    if (notification.type === 'new_message' && notification.conversationId
        && /^[a-f0-9]{64}$/.test(notification.conversationId)) {
      await this.router.navigateByUrl(`/messages/${notification.conversationId}`);
    } else if (/^[a-f0-9]{64}$/.test(notification.requestId)) {
      await this.router.navigateByUrl(`/requests/${notification.requestId}`);
    } else {
      this.actionError.set('This notification has an invalid destination.');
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
