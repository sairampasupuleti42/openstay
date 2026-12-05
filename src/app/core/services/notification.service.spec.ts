import { TestBed } from '@angular/core/testing';
import { FirebaseApp } from '@angular/fire/app';
import { Firestore, Timestamp } from '@angular/fire/firestore';
import { vi } from 'vitest';
import { NotificationService } from './notification.service';

const mocks = vi.hoisted(() => ({
  Firestore: class Firestore {},
  Timestamp: class Timestamp {
    constructor(private readonly milliseconds = Date.now()) {}
    static now() { return new mocks.Timestamp(); }
    toMillis() { return this.milliseconds; }
  },
  collection: vi.fn(),
  doc: vi.fn(),
  getDoc: vi.fn(),
  where: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
  query: vi.fn(),
  onSnapshot: vi.fn(),
}));
vi.mock('@angular/fire/firestore', () => mocks);

describe('NotificationService new notifications', () => {
  it('accepts private trust-and-safety notices without a community post destination', () => {
    const notificationId = 'a'.repeat(64);
    const saved = {
      notificationId,
      recipientUid: 'member',
      type: 'community_appeal_submitted',
      title: 'Appeal received',
      message: 'Your appeal was received. Review its status in Appeals.',
      createdAt: Timestamp.now(),
      read: false,
    };
    mocks.onSnapshot.mockImplementation((_query, next) => {
      next({
        docs: [{ id: notificationId, data: () => saved }],
      });
      return () => undefined;
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: FirebaseApp, useValue: {} },
        { provide: Firestore, useValue: {} },
      ],
    });
    const next = vi.fn();
    const error = vi.fn();
    TestBed.inject(NotificationService).watch('member', next, error);
    expect(next.mock.calls[0][0].items[0]).toMatchObject({
      notificationId,
      type: 'community_appeal_submitted',
      recipientUid: 'member',
    });
    expect(error).not.toHaveBeenCalled();
  });

  it('ignores the initial snapshot and emits each subsequently added notification once', () => {
    let receive: (snapshot: {
      metadata: { fromCache: boolean };
      docs: Array<{ id: string }>;
      docChanges: () => Array<{ type: string; doc: { id: string; data: () => object } }>;
    }) => void = () => { throw new Error('Listener was not initialized.'); };
    mocks.onSnapshot.mockImplementation((_query, _options, next) => {
      receive = next;
      return () => undefined;
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: FirebaseApp, useValue: {} },
        { provide: Firestore, useValue: {} },
      ],
    });
    const next = vi.fn();
    const error = vi.fn();
    TestBed.inject(NotificationService).watchNew('member', next, error);
    const initial = { id: 'a'.repeat(64), data: () => ({}) };
    receive({
      metadata: { fromCache: true },
      docs: [initial],
      docChanges: () => [{ type: 'added', doc: initial }],
    });
    receive({
      metadata: { fromCache: false },
      docs: [initial],
      docChanges: () => [{ type: 'added', doc: initial }],
    });
    expect(next).not.toHaveBeenCalled();
    const added = {
      id: 'b'.repeat(64),
      data: () => ({
        notificationId: 'b'.repeat(64),
        recipientUid: 'member',
        type: 'host_request_received',
        requestId: 'c'.repeat(64),
        title: 'New hosting request',
        message: 'A traveller sent you a hosting request.',
        createdAt: Timestamp.now(),
        read: false,
      }),
    };
    const snapshot = {
      metadata: { fromCache: false },
      docs: [initial, added],
      docChanges: () => [{ type: 'added', doc: added }],
    };
    receive(snapshot);
    receive(snapshot);
    expect(next).toHaveBeenCalledOnce();
    expect(next.mock.calls[0][0].notificationId).toBe(added.id);
    expect(error).not.toHaveBeenCalled();
  });
});
