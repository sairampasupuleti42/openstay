import { Timestamp } from '@angular/fire/firestore';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';

export type ConversationCursor = string;

export interface ConversationSummary {
  conversationId: string;
  requestId: string;
  listingId: string;
  otherParticipantName: string;
  lastMessageAt: string | null;
  unreadCount: number;
}

export interface ConversationPage {
  items: ConversationSummary[];
  nextCursor: ConversationCursor | null;
}

import { ReactionMap } from '../chat/message-interactions';

export interface MessageReplyReference {
  messageId: string;
  senderUid: string;
  text: string;
}

export interface ConversationMessage {
  id: string;
  conversationId: string;
  senderUid: string;
  text: string;
  createdAt: Timestamp;
  replyTo?: MessageReplyReference;
  reactions?: ReactionMap;
  deletedAt?: Timestamp;
  deletedByUid?: string;
}

export interface RealtimeMessagePage {
  items: ConversationMessage[];
  cursor: QueryDocumentSnapshot<DocumentData> | null;
  hasOlder: boolean;
}
