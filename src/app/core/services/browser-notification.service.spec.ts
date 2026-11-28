import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ReplaySubject } from 'rxjs';
import { vi } from 'vitest';
import { User } from '@angular/fire/auth';
import { Timestamp } from '@angular/fire/firestore';
import { AuthService } from '../auth/auth.service';
import { StayNotification } from '../models/notification.model';
import { BrowserNotificationService } from './browser-notification.service';
import { NotificationService } from './notification.service';

describe('BrowserNotificationService', () => {
  it('requests permission, shows new notifications, and stops watching on sign-out', async () => {
    const user$ = new ReplaySubject<User | null>(1);
    const unsubscribe = vi.fn();
    let onNew: (notification: StayNotification) => void = () => {
      throw new Error('Notification listener was not initialized.');
    };
    const watchNew = vi.fn((_uid, next) => {
      onNew = next;
      return unsubscribe;
    });
    const created: Array<{ title: string; options: NotificationOptions }> = [];
    class FakeNotification {
      static permission: NotificationPermission = 'default';
      static requestPermission = vi.fn().mockResolvedValue('granted');
      onclick: (() => void) | null = null;
      constructor(title: string, options: NotificationOptions) {
        created.push({ title, options });
      }
      close() {}
    }
    vi.stubGlobal('Notification', FakeNotification);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { user$ } },
        { provide: NotificationService, useValue: { watchNew } },
      ],
    });
    try {
      user$.next({ uid: 'member' } as User);
      const service = TestBed.inject(BrowserNotificationService);
      expect(watchNew).not.toHaveBeenCalled();
      await service.enable();
      expect(FakeNotification.requestPermission).toHaveBeenCalledOnce();
      expect(watchNew).toHaveBeenCalledWith('member', expect.any(Function), expect.any(Function));
      onNew({
        notificationId: 'a'.repeat(64),
        recipientUid: 'member',
        type: 'new_message',
        requestId: 'b'.repeat(64),
        title: 'New message',
        message: 'You received a new message about your stay.',
        createdAt: Timestamp.now(),
        read: false,
      });
      expect(created).toEqual([{
        title: 'New message',
        options: {
          body: 'You received a new message about your stay.',
          tag: 'a'.repeat(64),
        },
      }]);
      user$.next(null);
      expect(unsubscribe).toHaveBeenCalledOnce();
    } finally {
      TestBed.resetTestingModule();
      vi.unstubAllGlobals();
    }
  });

  it('does not watch when browser permission is denied', async () => {
    class FakeNotification {
      static permission: NotificationPermission = 'default';
      static requestPermission = vi.fn().mockResolvedValue('denied');
    }
    vi.stubGlobal('Notification', FakeNotification);
    const user$ = new ReplaySubject<User | null>(1);
    const watchNew = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { user$ } },
        { provide: NotificationService, useValue: { watchNew } },
      ],
    });
    try {
      user$.next({ uid: 'member' } as User);
      const service = TestBed.inject(BrowserNotificationService);
      await service.enable();
      expect(watchNew).not.toHaveBeenCalled();
      expect(service.error()).toContain('blocked');
    } finally {
      TestBed.resetTestingModule();
      vi.unstubAllGlobals();
    }
  });
});
