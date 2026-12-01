import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import {
  ChatMessage,
  ChatRoleId,
  MAX_CHAT_MESSAGE_LENGTH,
} from '../../../core/chat/chat-logic';
import {
  ALLOWED_REACTION_EMOJIS,
  ReactionEmoji,
  ReactionSummary,
  buildReplyPreview,
  summarizeReactions,
} from '../../../core/chat/message-interactions';
import { ChatService } from '../../../core/services/chat.service';

@Component({
  selector: 'app-chatbot-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    MatButtonModule,
    MatIconModule,
    ReactiveFormsModule,
    RouterLink,
  ],
  templateUrl: './chatbot-panel.component.html',
  styleUrl: './chatbot-panel.component.scss',
})
export class ChatbotPanelComponent implements OnDestroy {
  readonly chat = inject(ChatService);
  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly compact = input(false);
  readonly showExpandLink = input(false);
  readonly closeRequested = output<void>();

  private readonly threadRef = viewChild<ElementRef<HTMLElement>>('threadScroll');
  private readonly promptInputRef = viewChild<ElementRef<HTMLTextAreaElement>>('promptInput');
  private highlightTimer?: ReturnType<typeof setTimeout>;
  private lastMessageCount = 0;

  readonly allowedEmojis = ALLOWED_REACTION_EMOJIS;
  readonly maxLength = MAX_CHAT_MESSAGE_LENGTH;
  readonly replyingTo = signal<ChatMessage | null>(null);
  readonly reactionPickerMessageId = signal<string | null>(null);
  readonly confirmDeleteMessageId = signal<string | null>(null);
  readonly highlightedMessageId = signal<string | null>(null);

  readonly promptControl = new FormControl('', {
    nonNullable: true,
    validators: [
      Validators.required,
      Validators.pattern(/\S/),
      Validators.maxLength(MAX_CHAT_MESSAGE_LENGTH),
    ],
  });
  readonly chatForm = new FormGroup({
    prompt: this.promptControl,
  });

  constructor() {
    effect(() => {
      const messages = this.chat.messages();
      const isSending = this.chat.isSending();
      const shouldScroll = messages.length > this.lastMessageCount || isSending;
      this.lastMessageCount = messages.length;
      if (shouldScroll) {
        queueMicrotask(() => {
          const el = this.threadRef()?.nativeElement;
          if (el) {
            el.scrollTop = el.scrollHeight;
          }
        });
      }
    });
  }

  ngOnDestroy(): void {
    if (this.highlightTimer !== undefined) {
      clearTimeout(this.highlightTimer);
    }
  }

  selectRole(roleId: ChatRoleId): void {
    this.chat.selectRole(roleId);
    this.resetInteractionState();
  }

  reactionSummaries(msg: ChatMessage): ReactionSummary[] {
    return summarizeReactions(msg.reactions, 'local-user');
  }

  previewSnippet(text: string): string {
    return buildReplyPreview(text, 120);
  }

  toggleReactionPicker(messageId: string): void {
    this.confirmDeleteMessageId.set(null);
    this.reactionPickerMessageId.update((current) =>
      current === messageId ? null : messageId,
    );
  }

  reactToMessage(messageId: string, emoji: ReactionEmoji): void {
    this.chat.toggleReaction(messageId, emoji);
    this.reactionPickerMessageId.set(null);
  }

  startReply(msg: ChatMessage): void {
    this.replyingTo.set(msg);
    this.reactionPickerMessageId.set(null);
    this.confirmDeleteMessageId.set(null);
    queueMicrotask(() => {
      this.promptInputRef()?.nativeElement.focus();
    });
  }

  cancelReply(): void {
    this.replyingTo.set(null);
  }

  requestDelete(messageId: string): void {
    this.reactionPickerMessageId.set(null);
    this.confirmDeleteMessageId.update((current) =>
      current === messageId ? null : messageId,
    );
  }

  cancelDelete(): void {
    this.confirmDeleteMessageId.set(null);
  }

  confirmDelete(messageId: string): void {
    if (this.replyingTo()?.id === messageId) {
      this.replyingTo.set(null);
    }
    if (this.reactionPickerMessageId() === messageId) {
      this.reactionPickerMessageId.set(null);
    }
    this.confirmDeleteMessageId.set(null);
    this.chat.deleteMessage(messageId);
  }

  scrollToMessage(messageId: string): void {
    const nodes = this.hostRef.nativeElement.querySelectorAll<HTMLElement>('[data-chat-message-id]');
    for (const node of nodes) {
      if (node.dataset['chatMessageId'] === messageId) {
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

  async submitMessage(): Promise<void> {
    if (this.promptControl.invalid || this.chat.isSending()) {
      this.promptControl.markAsTouched();
      return;
    }

    const text = this.promptControl.value;
    const replyTarget = this.replyingTo();
    this.promptControl.reset('');
    this.replyingTo.set(null);
    const ok = await this.chat.sendMessage(text, replyTarget?.id);
    if (!ok) {
      this.promptControl.setValue(text);
      this.replyingTo.set(replyTarget);
    }
  }

  async useStarterPrompt(prompt: string): Promise<void> {
    if (this.chat.isSending()) return;
    this.resetInteractionState();
    await this.chat.sendMessage(prompt);
  }

  handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void this.submitMessage();
    }
  }

  clearChat(): void {
    this.resetInteractionState();
    this.chat.clearActiveConversation();
  }

  private resetInteractionState(): void {
    this.replyingTo.set(null);
    this.reactionPickerMessageId.set(null);
    this.confirmDeleteMessageId.set(null);
  }
}
