import { DatePipe } from '@angular/common';
import { Component, ElementRef, OnDestroy, OnInit, inject, signal, viewChild } from '@angular/core';
import { Timestamp } from '@angular/fire/firestore';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import { AuthService } from '../../core/auth/auth.service';
import {
  ALLOWED_REACTION_EMOJIS,
  ReactionEmoji,
  ReactionSummary,
  buildReplyPreview,
  summarizeReactions,
  toggleReactionMap,
} from '../../core/chat/message-interactions';
import { ConversationMessage } from '../../core/models/conversation.model';
import { BlockService } from '../../core/services/block.service';
import { ConversationService } from '../../core/services/conversation.service';

@Component({
  selector: 'app-conversation-detail-page',
  imports: [DatePipe, MatButtonModule, MatIconModule, RouterLink],
  templateUrl: './conversation-detail-page.component.html',
  styleUrl: './conversation-detail-page.component.scss',
})
export class ConversationDetailPageComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly service = inject(ConversationService);
  private readonly blocks = inject(BlockService);
  private readonly auth = inject(AuthService);
  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly composerRef = viewChild<ElementRef<HTMLTextAreaElement>>('composer');
  private unsubscribeMessages?: () => void;
  private highlightTimer?: ReturnType<typeof setTimeout>;
  private olderHistoryLoaded = false;
  requestId = '';
  private submissionKey: string | null = null;
  private submittedText = '';
  private submittedReplyToId: string | null = null;

  readonly allowedEmojis = ALLOWED_REACTION_EMOJIS;
  readonly conversationId = signal('');
  readonly otherParticipantName = signal('Openstay member');
  readonly viewerHasBlockedOther = signal(false);
  readonly status = signal('');
  readonly messages = signal<ConversationMessage[]>([]);
  readonly text = signal('');
  readonly loading = signal(true);
  readonly loadingOlder = signal(false);
  readonly sending = signal(false);
  readonly blocking = signal(false);
  readonly hasOlder = signal(false);
  readonly cursor = signal<QueryDocumentSnapshot<DocumentData> | null>(null);
  readonly error = signal('');
  readonly sendError = signal('');
  readonly success = signal('');

  readonly replyingTo = signal<ConversationMessage | null>(null);
  readonly reactionPickerMessageId = signal<string | null>(null);
  readonly confirmDeleteMessageId = signal<string | null>(null);
  readonly reactingMessageId = signal<string | null>(null);
  readonly deletingMessageId = signal<string | null>(null);
  readonly highlightedMessageId = signal<string | null>(null);

  ngOnInit(): void {
    this.requestId = this.route.snapshot.paramMap.get('conversationId') ?? '';
    void this.open();
  }

  ngOnDestroy(): void {
    this.unsubscribeMessages?.();
    if (this.highlightTimer !== undefined) {
      clearTimeout(this.highlightTimer);
    }
  }

  async open(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    this.unsubscribeMessages?.();
    try {
      const conversation = await this.service.open(this.requestId);
      this.conversationId.set(conversation.conversationId);
      this.otherParticipantName.set(conversation.otherParticipantName);
      this.viewerHasBlockedOther.set(conversation.viewerHasBlockedOther);
      this.status.set(conversation.status);
      this.unsubscribeMessages = this.service.watchMessages(
        this.requestId,
        (page) => {
          this.merge(page.items);
          if (!this.olderHistoryLoaded) {
            this.cursor.set(page.cursor);
            this.hasOlder.set(page.hasOlder);
          }
          this.loading.set(false);
          void this.service.markRead(this.requestId).catch((error) => {
            this.error.set(this.service.errorMessage(error));
          });
        },
        (error) => {
          this.error.set(this.service.errorMessage(error));
          this.loading.set(false);
        },
      );
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
      this.loading.set(false);
    }
  }

  async loadOlder(): Promise<void> {
    const cursor = this.cursor();
    if (!cursor || this.loadingOlder() || !this.hasOlder()) return;
    this.loadingOlder.set(true);
    this.olderHistoryLoaded = true;
    this.error.set('');
    try {
      const page = await this.service.loadOlder(this.requestId, cursor);
      this.merge(page.items);
      this.cursor.set(page.cursor);
      this.hasOlder.set(page.hasOlder);
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.loadingOlder.set(false);
    }
  }

  updateText(value: string): void {
    this.text.set(value);
    if (this.submissionKey && value !== this.submittedText && !this.sending()) {
      this.submissionKey = null;
      this.submittedText = '';
      this.submittedReplyToId = null;
    }
    this.sendError.set('');
  }

  canInteract(): boolean {
    return this.status() === 'accepted' && !this.viewerHasBlockedOther();
  }

  startReply(message: ConversationMessage): void {
    if (this.isDeleted(message) || !this.canInteract()) return;
    this.replyingTo.set(message);
    this.reactionPickerMessageId.set(null);
    this.confirmDeleteMessageId.set(null);
    this.sendError.set('');
    queueMicrotask(() => {
      this.composerRef()?.nativeElement.focus();
    });
  }

  cancelReply(): void {
    this.replyingTo.set(null);
  }

  toggleReactionPicker(messageId: string): void {
    if (!this.canInteract()) return;
    this.confirmDeleteMessageId.set(null);
    this.reactionPickerMessageId.update((current) =>
      current === messageId ? null : messageId,
    );
  }

  async toggleReaction(message: ConversationMessage, emoji: ReactionEmoji): Promise<void> {
    if (this.isDeleted(message) || !this.canInteract() || this.reactingMessageId()) return;
    const uid = this.auth.currentUser?.uid;
    if (!uid) {
      this.sendError.set('Sign in again before reacting to a message.');
      return;
    }
    this.reactingMessageId.set(message.id);
    this.reactionPickerMessageId.set(null);
    this.sendError.set('');
    const previousReactions = message.reactions;
    const optimistic = toggleReactionMap(previousReactions, emoji, uid);
    this.patchMessage(message.id, {
      reactions: Object.keys(optimistic).length > 0 ? optimistic : undefined,
    });
    try {
      const result = await this.service.toggleReaction(this.requestId, message.id, emoji);
      this.patchMessage(message.id, {
        reactions: Object.keys(result.reactions).length > 0 ? result.reactions : undefined,
      });
    } catch (error) {
      this.patchMessage(message.id, { reactions: previousReactions });
      this.sendError.set(this.service.errorMessage(error));
    } finally {
      this.reactingMessageId.set(null);
    }
  }

  requestDelete(message: ConversationMessage): void {
    if (!this.isOwn(message) || this.isDeleted(message) || this.deletingMessageId()) return;
    this.reactionPickerMessageId.set(null);
    this.confirmDeleteMessageId.update((current) =>
      current === message.id ? null : message.id,
    );
  }

  cancelDelete(): void {
    this.confirmDeleteMessageId.set(null);
  }

  async confirmDelete(message: ConversationMessage): Promise<void> {
    if (!this.isOwn(message) || this.isDeleted(message) || this.deletingMessageId()) return;
    if (!this.auth.currentUser) {
      this.sendError.set('Sign in again before deleting a message.');
      return;
    }
    this.deletingMessageId.set(message.id);
    this.sendError.set('');
    this.success.set('');
    try {
      await this.service.deleteMessage(this.requestId, message.id);
      this.patchMessage(message.id, {
        text: '',
        reactions: undefined,
        deletedAt: Timestamp.now(),
        deletedByUid: this.auth.currentUser.uid,
      });
      if (this.replyingTo()?.id === message.id) {
        this.replyingTo.set(null);
      }
      this.confirmDeleteMessageId.set(null);
      this.success.set('Message deleted.');
    } catch (error) {
      this.sendError.set(this.service.errorMessage(error));
    } finally {
      this.deletingMessageId.set(null);
    }
  }

  scrollToMessage(messageId: string): void {
    const nodes = this.hostRef.nativeElement.querySelectorAll<HTMLElement>('[data-message-id]');
    for (const node of nodes) {
      if (node.dataset['messageId'] === messageId) {
        node.scrollIntoView({ behavior: 'smooth', block: 'center' });
        this.highlightedMessageId.set(messageId);
        if (this.highlightTimer !== undefined) {
          clearTimeout(this.highlightTimer);
        }
        this.highlightTimer = setTimeout(() => {
          this.highlightedMessageId.set(null);
        }, 1600);
        break;
      }
    }
  }

  async send(): Promise<void> {
    const text = this.text().normalize('NFKC').replace(/\r\n?/g, '\n').trim();
    if (this.sending() || !this.canInteract()) return;
    if (!text || text.length > 2000) {
      this.sendError.set('Enter a message of up to 2,000 characters.');
      return;
    }
    if (!this.auth.currentUser) {
      this.sendError.set('Sign in again before sending a message.');
      return;
    }
    const replyTarget = this.replyingTo();
    const replyToId = replyTarget && !this.isDeleted(replyTarget) ? replyTarget.id : null;
    if (!this.submissionKey || this.submittedText !== text || this.submittedReplyToId !== replyToId) {
      this.submissionKey = globalThis.crypto.randomUUID();
      this.submittedText = text;
      this.submittedReplyToId = replyToId;
    }
    this.sending.set(true);
    this.sendError.set('');
    this.success.set('');
    try {
      await (replyToId
        ? this.service.send(this.requestId, text, this.submissionKey, replyToId)
        : this.service.send(this.requestId, text, this.submissionKey));
      this.text.set('');
      this.replyingTo.set(null);
      this.submissionKey = null;
      this.submittedText = '';
      this.submittedReplyToId = null;
      this.success.set('Message sent.');
    } catch (error) {
      this.sendError.set(this.service.errorMessage(error));
    } finally {
      this.sending.set(false);
    }
  }

  async blockParticipant(): Promise<void> {
    if (!this.requestId || this.blocking() || this.viewerHasBlockedOther()) return;
    if (!window.confirm(
      `Block ${this.otherParticipantName()}? New requests, acceptance, conversations, messages, and reviews will be prevented. Existing history remains available, and an accepted stay will not be cancelled.`,
    )) return;
    this.blocking.set(true);
    this.sendError.set('');
    this.success.set('');
    try {
      await this.blocks.blockRequest(this.requestId);
      this.viewerHasBlockedOther.set(true);
      this.replyingTo.set(null);
      this.reactionPickerMessageId.set(null);
      this.success.set('This participant is blocked from future interactions. Existing history remains available.');
    } catch (error) {
      this.sendError.set(this.blocks.errorMessage(error));
    } finally {
      this.blocking.set(false);
    }
  }

  isOwn(message: ConversationMessage): boolean {
    return message.senderUid === this.auth.currentUser?.uid;
  }

  isDeleted(message: ConversationMessage): boolean {
    return Boolean(message.deletedAt);
  }

  senderLabel(senderUid: string): string {
    return senderUid === this.auth.currentUser?.uid ? 'You' : this.otherParticipantName();
  }

  previewSnippet(text: string): string {
    return buildReplyPreview(text, 120);
  }

  reactionSummaries(message: ConversationMessage): ReactionSummary[] {
    return summarizeReactions(message.reactions, this.auth.currentUser?.uid);
  }

  private patchMessage(messageId: string, patch: Partial<ConversationMessage>): void {
    this.messages.update((current) =>
      current.map((item) => (item.id === messageId ? { ...item, ...patch } : item)),
    );
  }

  private merge(messages: ConversationMessage[]): void {
    const merged = new Map(this.messages().map((message) => [message.id, message]));
    for (const message of messages) merged.set(message.id, message);
    if (this.replyingTo()) {
      const latestReply = merged.get(this.replyingTo()!.id);
      if (!latestReply || latestReply.deletedAt) {
        this.replyingTo.set(null);
      }
    }
    this.messages.set([...merged.values()].sort((first, second) =>
      first.createdAt.toMillis() - second.createdAt.toMillis()));
  }
}
