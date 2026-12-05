import { Injectable, inject } from '@angular/core';
import { FirebaseApp } from '@angular/fire/app';
import { Auth } from '@angular/fire/auth';
import { backendErrorMessage } from '../errors/backend-error-message';
import {
  OperationType,
  handleFirestoreError,
  isFirestorePermissionError,
  rethrowFirestoreError,
} from '../errors/firestore-error';
import {
  DocumentData,
  Firestore,
  QueryDocumentSnapshot,
  Timestamp,
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from '@angular/fire/firestore';
import { environment } from '../../../environments/environment';
import {
  NotificationPage,
  NotificationType,
  StayNotification,
} from '../models/notification.model';

const pageSize = 20;
const notificationTypes: NotificationType[] = [
  'host_request_received',
  'host_request_cancelled',
  'host_stay_cancelled',
  'traveller_request_accepted',
  'traveller_request_declined',
  'traveller_stay_cancelled',
  'new_message',
  'stay_completion_requested',
  'stay_completion_disputed',
  'stay_completion_window_expired',
  'stay_completed',
  'stay_review_received',
  'community_new_follower',
  'community_post_liked',
  'community_post_commented',
  'community_content_moderated',
  'community_appeal_submitted',
  'community_appeal_assigned',
  'community_appeal_decided',
];
const communityTrustNotificationTypes: NotificationType[] = [
  'community_content_moderated',
  'community_appeal_submitted',
  'community_appeal_assigned',
  'community_appeal_decided',
];

function isNotificationType(value: unknown): value is NotificationType {
  return typeof value === 'string' && notificationTypes.includes(value as NotificationType);
}

@Injectable({ providedIn: 'root' })
export class NotificationService {
  private readonly app = inject(FirebaseApp);
  private readonly auth = inject(Auth, { optional: true });
  private readonly firestore = inject(Firestore);
  private functions?: ReturnType<typeof import('firebase/functions').getFunctions>;

  watch(
    uid: string,
    next: (page: NotificationPage) => void,
    error: (error: unknown) => void,
    itemLimit = pageSize,
  ): () => void {
    const notificationQuery = query(
      collection(this.firestore, 'notifications'),
      where('recipientUid', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(itemLimit),
    );
    return onSnapshot(
      notificationQuery,
      (snapshot) => {
        try {
          next({
            items: snapshot.docs.map((item) => this.notification(item, uid)),
            cursor: snapshot.docs.at(-1) ?? null,
            hasOlder: snapshot.docs.length === itemLimit,
          });
        } catch (validationError) {
          error(validationError);
        }
      },
      (snapshotError) => {
        if (isFirestorePermissionError(snapshotError)) {
          try {
            handleFirestoreError(this.auth, snapshotError, OperationType.LIST, 'notifications');
          } catch (formattedError) {
            error(formattedError);
          }
          return;
        }
        error(snapshotError);
      },
    );
  }

  watchNew(
    uid: string,
    next: (notification: StayNotification) => void,
    error: (error: unknown) => void,
  ): () => void {
    const notificationQuery = query(
      collection(this.firestore, 'notifications'),
      where('recipientUid', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(100),
    );
    let initialized = false;
    let oldestInitial: Timestamp | null = null;
    const seen = new Set<string>();
    return onSnapshot(
      notificationQuery,
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!initialized && snapshot.metadata.fromCache) return;
        try {
          if (!initialized) {
            snapshot.docs.forEach((item) => seen.add(item.id));
            if (snapshot.docs.length === 100) {
              const oldest = snapshot.docs.at(-1)?.data()['createdAt'];
              if (!(oldest instanceof Timestamp)) throw new Error('A saved notification is invalid.');
              oldestInitial = oldest;
            }
            initialized = true;
            return;
          }
          for (const change of snapshot.docChanges()) {
            if (change.type !== 'added' || seen.has(change.doc.id)) continue;
            seen.add(change.doc.id);
            const item = this.notification(change.doc, uid);
            if (!item.type.startsWith('community_')
                && (!oldestInitial || item.createdAt.toMillis() > oldestInitial.toMillis())) {
              next(item);
            }
          }
        } catch (validationError) {
          error(validationError);
        }
      },
      (snapshotError) => {
        if (isFirestorePermissionError(snapshotError)) {
          try {
            handleFirestoreError(this.auth, snapshotError, OperationType.LIST, 'notifications');
          } catch (formattedError) {
            error(formattedError);
          }
          return;
        }
        error(snapshotError);
      },
    );
  }

  watchUnreadCount(
    uid: string,
    next: (count: number) => void,
    error: (error: unknown) => void,
  ): () => void {
    return onSnapshot(
      doc(this.firestore, 'notificationCounts', uid),
      (snapshot) => {
        if (!snapshot.exists()) {
          next(0);
          return;
        }
        const data = snapshot.data();
        if (data['recipientUid'] !== uid
            || !Number.isInteger(data['unreadCount'])
            || data['unreadCount'] < 0) {
          error(new Error('The saved notification count is invalid.'));
          return;
        }
        next(data['unreadCount']);
      },
      (snapshotError) => {
        if (isFirestorePermissionError(snapshotError)) {
          try {
            handleFirestoreError(
              this.auth,
              snapshotError,
              OperationType.GET,
              `notificationCounts/${uid}`,
            );
          } catch (formattedError) {
            error(formattedError);
          }
          return;
        }
        error(snapshotError);
      },
    );
  }

  async unreadCount(uid: string): Promise<number> {
    let snapshot;
    try {
      snapshot = await getDoc(doc(this.firestore, 'notificationCounts', uid));
    } catch (err) {
      rethrowFirestoreError(this.auth, err, OperationType.GET, `notificationCounts/${uid}`);
    }
    if (!snapshot.exists()) return 0;
    const data = snapshot.data();
    if (data['recipientUid'] !== uid
        || !Number.isInteger(data['unreadCount'])
        || data['unreadCount'] < 0) {
      throw new Error('The saved notification count is invalid.');
    }
    return data['unreadCount'];
  }

  async markRead(notificationId: string): Promise<void> {
    const { sdk, functions } = await this.getFunctions();
    await sdk.httpsCallable<{ notificationId: string }, { read: true }>(
      functions, 'markNotificationRead',
    )({ notificationId });
  }

  async markAllRead(): Promise<number> {
    const { sdk, functions } = await this.getFunctions();
    return (await sdk.httpsCallable<Record<string, never>, { markedRead: number }>(
      functions, 'markAllNotificationsRead',
    )({})).data.markedRead;
  }

  errorMessage(error: unknown): string {
    return backendErrorMessage(error);
  }

  private notification(
    snapshot: QueryDocumentSnapshot<DocumentData>,
    uid: string,
  ): StayNotification {
    const data = snapshot.data();
    if (data['notificationId'] !== snapshot.id
        || data['recipientUid'] !== uid
        || !isNotificationType(data['type'])
        || (data['requestId'] !== undefined
          && (typeof data['requestId'] !== 'string'
            || !/^[a-f0-9]{64}$/.test(data['requestId'])))
        || (data['communityPostId'] !== undefined
          && (typeof data['communityPostId'] !== 'string'
            || !/^[a-f0-9]{64}$/.test(data['communityPostId'])))
        || (data['type'] === 'community_new_follower'
          || communityTrustNotificationTypes.includes(data['type'])
          ? data['communityPostId'] !== undefined || data['requestId'] !== undefined
          : data['type'].startsWith('community_')
            ? typeof data['communityPostId'] !== 'string' || data['requestId'] !== undefined
            : typeof data['requestId'] !== 'string')
        || typeof data['title'] !== 'string'
        || data['title'].length > 100
        || typeof data['message'] !== 'string'
        || data['message'].length > 200
        || !(data['createdAt'] instanceof Timestamp)
        || typeof data['read'] !== 'boolean'
        || (data['type'] === 'new_message'
          && (typeof data['conversationId'] !== 'string'
            || !/^[a-f0-9]{64}$/.test(data['conversationId'])))) {
      throw new Error('A saved notification is invalid. Please try again.');
    }
    return {
      notificationId: data['notificationId'],
      recipientUid: data['recipientUid'],
      type: data['type'],
      ...(typeof data['requestId'] === 'string' ? { requestId: data['requestId'] } : {}),
      ...(typeof data['conversationId'] === 'string' ? { conversationId: data['conversationId'] } : {}),
      ...(typeof data['communityPostId'] === 'string'
        ? { communityPostId: data['communityPostId'] } : {}),
      title: data['title'],
      message: data['message'],
      createdAt: data['createdAt'],
      read: data['read'],
      ...(data['readAt'] instanceof Timestamp ? { readAt: data['readAt'] } : {}),
    };
  }

  private async getFunctions() {
    const sdk = await import('firebase/functions');
    if (!this.functions) {
      this.functions = sdk.getFunctions(this.app, 'us-central1');
      if (environment.useEmulators) sdk.connectFunctionsEmulator(this.functions, '127.0.0.1', 5001);
    }
    return { sdk, functions: this.functions };
  }
}
