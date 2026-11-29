import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  effect,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import {
  ChatRoleId,
  MAX_CHAT_MESSAGE_LENGTH,
} from '../../../core/chat/chat-logic';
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
export class ChatbotPanelComponent {
  readonly chat = inject(ChatService);
  readonly compact = input(false);
  readonly showExpandLink = input(false);
  readonly closeRequested = output<void>();

  private readonly threadRef = viewChild<ElementRef<HTMLElement>>('threadScroll');

  readonly maxLength = MAX_CHAT_MESSAGE_LENGTH;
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
      this.chat.messages();
      this.chat.isSending();
      queueMicrotask(() => {
        const el = this.threadRef()?.nativeElement;
        if (el) {
          el.scrollTop = el.scrollHeight;
        }
      });
    });
  }

  selectRole(roleId: ChatRoleId): void {
    this.chat.selectRole(roleId);
  }

  async submitMessage(): Promise<void> {
    if (this.promptControl.invalid || this.chat.isSending()) {
      this.promptControl.markAsTouched();
      return;
    }

    const text = this.promptControl.value;
    this.promptControl.reset('');
    const ok = await this.chat.sendMessage(text);
    if (!ok) {
      this.promptControl.setValue(text);
    }
  }

  async useStarterPrompt(prompt: string): Promise<void> {
    if (this.chat.isSending()) return;
    await this.chat.sendMessage(prompt);
  }

  handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void this.submitMessage();
    }
  }

  clearChat(): void {
    this.chat.clearActiveConversation();
  }
}
