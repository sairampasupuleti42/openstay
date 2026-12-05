import { Timestamp } from '@angular/fire/firestore';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';

export type NotificationType =
  | 'host_request_received'
  | 'host_request_cancelled'
  | 'host_stay_cancelled'
  | 'traveller_request_accepted'
  | 'traveller_request_declined'
  | 'traveller_stay_cancelled'
  | 'new_message'
  | 'stay_completion_requested'
  | 'stay_completion_disputed'
  | 'stay_completion_window_expired'
  | 'stay_completed'
  | 'stay_review_received'
  | 'community_new_follower'
  | 'community_post_liked'
  | 'community_post_commented'
  | 'community_content_moderated'
  | 'community_appeal_submitted'
  | 'community_appeal_assigned'
  | 'community_appeal_decided';

export interface StayNotification {
  notificationId: string;
  recipientUid: string;
  type: NotificationType;
  requestId?: string;
  conversationId?: string;
  communityPostId?: string;
  title: string;
  message: string;
  createdAt: Timestamp;
  read: boolean;
  readAt?: Timestamp;
}

export interface NotificationPage {
  items: StayNotification[];
  cursor: QueryDocumentSnapshot<DocumentData> | null;
  hasOlder: boolean;
}
