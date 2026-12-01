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
  limit,
  onSnapshot,
  orderBy,
  query,
  startAfter,
} from '@angular/fire/firestore';
import { environment } from '../../../environments/environment';
import {
  ConversationCursor,
  ConversationMessage,
  ConversationPage,
  ConversationSummary,
  MessageReplyReference,
  RealtimeMessagePage,
} from '../models/conversation.model';
import { ReactionEmoji, ReactionMap, normalizeReactions } from '../chat/message-interactions';

const messagePageSize = 50;

@Injectable({ providedIn: 'root' })
export class ConversationService {
  private readonly app = inject(FirebaseApp);
  private readonly auth = inject(Auth, { optional: true });
  private readonly firestore = inject(Firestore);
  private functions?: ReturnType<typeof import('firebase/functions').getFunctions>;

  async list(cursor: ConversationCursor | null): Promise<ConversationPage> {
    const { sdk, functions } = await this.getFunctions();
    return (await sdk.httpsCallable<{ cursor: ConversationCursor | null }, ConversationPage>(
      functions, 'listConversations',
    )({ cursor })).data;
  }

  async open(requestId: string): Promise<{
    conversationId: string;
    requestId: string;
    listingId: string;
    status: string;
    otherParticipantName: string;
    viewerHasBlockedOther: boolean;
  }> {
    const { sdk, functions } = await this.getFunctions();
    return (await sdk.httpsCallable<
      { requestId: string },
      {
        conversationId: string;
        requestId: string;
        listingId: string;
        status: string;
        otherParticipantName: string;
        viewerHasBlockedOther: boolean;
      }
    >(functions, 'openConversation')({ requestId })).data;
  }

  async send(
    requestId: string,
    text: string,
    idempotencyKey: string,
    replyToMessageId?: string,
  ): Promise<{ messageId: string }> {
    const { sdk, functions } = await this.getFunctions();
    const payload: {
      requestId: string;
      text: string;
      idempotencyKey: string;
      replyToMessageId?: string;
    } = { requestId, text, idempotencyKey };
    if (replyToMessageId) {
      payload.replyToMessageId = replyToMessageId;
    }
    return (await sdk.httpsCallable<
      typeof payload,
      { messageId: string; conversationId: string }
    >(functions, 'sendConversationMessage')(payload)).data;
  }

  async toggleReaction(
    requestId: string,
    messageId: string,
    emoji: ReactionEmoji,
  ): Promise<{ conversationId: string; messageId: string; reactions: ReactionMap }> {
    const { sdk, functions } = await this.getFunctions();
    return (await sdk.httpsCallable<
      { requestId: string; messageId: string; emoji: ReactionEmoji },
      { conversationId: string; messageId: string; reactions: ReactionMap }
    >(functions, 'reactToConversationMessage')({ requestId, messageId, emoji })).data;
  }

  async deleteMessage(
    requestId: string,
    messageId: string,
  ): Promise<{ deleted: boolean; conversationId: string; messageId: string }> {
    const { sdk, functions } = await this.getFunctions();
    return (await sdk.httpsCallable<
      { requestId: string; messageId: string },
      { deleted: boolean; conversationId: string; messageId: string }
    >(functions, 'deleteConversationMessage')({ requestId, messageId })).data;
  }

  async markRead(requestId: string): Promise<void> {
    const { sdk, functions } = await this.getFunctions();
    await sdk.httpsCallable<{ requestId: string }, { read: true }>(functions, 'markConversationRead')({ requestId });
  }

  watchMessages(
    requestId: string,
    next: (page: RealtimeMessagePage) => void,
    error: (error: unknown) => void,
  ): () => void {
    const messageQuery = query(
      collection(this.firestore, 'conversations', requestId, 'messages'),
      orderBy('createdAt', 'desc'),
      limit(messagePageSize + 1),
    );
    return onSnapshot(
      messageQuery,
      (snapshot) => {
        try {
          const page = snapshot.docs.slice(0, messagePageSize);
          next({
            items: page.map((item) => this.message(item, requestId)).reverse(),
            cursor: page.at(-1) ?? null,
            hasOlder: snapshot.docs.length > messagePageSize,
          });
        } catch (validationError) {
          error(validationError);
        }
      },
      (snapshotError) => {
        if (isFirestorePermissionError(snapshotError)) {
          try {
            handleFirestoreError(
              this.auth,
              snapshotError,
              OperationType.LIST,
              `conversations/${requestId}/messages`,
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

  async loadOlder(
    requestId: string,
    cursor: QueryDocumentSnapshot<DocumentData>,
  ): Promise<RealtimeMessagePage> {
    const olderQuery = query(
      collection(this.firestore, 'conversations', requestId, 'messages'),
      orderBy('createdAt', 'desc'),
      startAfter(cursor),
      limit(messagePageSize + 1),
    );
    const { getDocs } = await import('@angular/fire/firestore');
    let snapshot;
    try {
      snapshot = await getDocs(olderQuery);
    } catch (err) {
      rethrowFirestoreError(
        this.auth,
        err,
        OperationType.LIST,
        `conversations/${requestId}/messages`,
      );
    }
    const page = snapshot.docs.slice(0, messagePageSize);
    return {
      items: page.map((item) => this.message(item, requestId)).reverse(),
      cursor: page.at(-1) ?? null,
      hasOlder: snapshot.docs.length > messagePageSize,
    };
  }

  errorMessage(error: unknown): string {
    return backendErrorMessage(error);
  }

  private message(
    snapshot: QueryDocumentSnapshot<DocumentData>,
    requestId: string,
  ): ConversationMessage {
    const data = snapshot.data();
    const isDeleted = data['deletedAt'] instanceof Timestamp;
    if (data['conversationId'] !== requestId
        || typeof data['senderUid'] !== 'string'
        || typeof data['text'] !== 'string'
        || (!isDeleted && data['text'].trim().length === 0)
        || data['text'].length > 2000
        || !(data['createdAt'] instanceof Timestamp)) {
      throw new Error('A saved message is invalid. Please try again.');
    }
    const rawReply = data['replyTo'];
    let replyTo: MessageReplyReference | undefined;
    if (rawReply && typeof rawReply === 'object' && !Array.isArray(rawReply)) {
      const candidate = rawReply as Record<string, unknown>;
      if (typeof candidate['messageId'] === 'string'
          && typeof candidate['senderUid'] === 'string'
          && typeof candidate['text'] === 'string') {
        replyTo = {
          messageId: candidate['messageId'],
          senderUid: candidate['senderUid'],
          text: candidate['text'],
        };
      }
    }
    const reactions = normalizeReactions(data['reactions']);
    return {
      id: snapshot.id,
      conversationId: data['conversationId'],
      senderUid: data['senderUid'],
      text: data['text'],
      createdAt: data['createdAt'],
      ...(replyTo ? { replyTo } : {}),
      ...(Object.keys(reactions).length > 0 ? { reactions } : {}),
      ...(isDeleted ? { deletedAt: data['deletedAt'] as Timestamp } : {}),
      ...(typeof data['deletedByUid'] === 'string' ? { deletedByUid: data['deletedByUid'] } : {}),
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
