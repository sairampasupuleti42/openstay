import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../auth/auth.service';
import { NotificationService } from './notification.service';

@Injectable({ providedIn: 'root' })
export class BrowserNotificationService {
  private readonly auth = inject(AuthService);
  private readonly notifications = inject(NotificationService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private uid = '';
  private unsubscribe?: () => void;

  readonly permission = signal<NotificationPermission | 'unsupported'>(
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  );
  readonly error = signal('');

  constructor() {
    const subscription = this.auth.user$.subscribe((user) => {
      this.uid = user?.uid ?? '';
      this.startWatching();
    });
    this.destroyRef.onDestroy(() => {
      subscription.unsubscribe();
      this.unsubscribe?.();
    });
  }

  async enable(): Promise<void> {
    if (typeof Notification === 'undefined') return;
    this.error.set('');
    try {
      const permission = await Notification.requestPermission();
      this.permission.set(permission);
      if (permission === 'granted') this.startWatching();
      else if (permission === 'denied') {
        this.error.set('Browser notifications are blocked. Change your browser settings to enable them.');
      }
    } catch (error) {
      console.error('Unable to enable browser notifications.', error);
      this.error.set('Could not enable browser notifications.');
    }
  }

  private startWatching(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    if (!this.uid || this.permission() !== 'granted') return;
    this.unsubscribe = this.notifications.watchNew(
      this.uid,
      (item) => {
        try {
          const notification = new Notification(item.title, { body: item.message, tag: item.notificationId });
          notification.onclick = () => {
            window.focus();
            void this.router.navigateByUrl('/notifications');
            notification.close();
          };
        } catch (error) {
          console.error('Unable to show a browser notification.', error);
          this.error.set('Your browser could not display a notification.');
        }
      },
      (error) => {
        console.error('Unable to watch browser notifications.', error);
        this.error.set('Could not watch for browser notifications.');
      },
    );
  }
}
