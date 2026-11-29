import { Injectable, computed, signal } from '@angular/core';
import {
  CHAT_ROLES,
  ChatMessage,
  ChatRoleConfig,
  ChatRoleId,
  ChatTurn,
  getChatRoleConfig,
} from '../chat/chat-logic';
import { getOfflineActionNotice } from './network-status-logic';

type MessagesByRole = Record<ChatRoleId, ChatMessage[]>;

function createEmptyMessagesByRole(): MessagesByRole {
  return {
    'travel-guide': [],
    'host-coach': [],
    'quick-helper': [],
  };
}

function createMessageId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

@Injectable({ providedIn: 'root' })
export class ChatService {
  readonly roles: readonly ChatRoleConfig[] = CHAT_ROLES;
  readonly activeRoleId = signal<ChatRoleId>('travel-guide');
  readonly messagesByRole = signal<MessagesByRole>(createEmptyMessagesByRole());
  readonly isSending = signal(false);
  readonly errorMessage = signal('');

  readonly activeRole = computed(() => getChatRoleConfig(this.activeRoleId()));
  readonly messages = computed(() => this.messagesByRole()[this.activeRoleId()]);

  selectRole(roleId: ChatRoleId): void {
    this.activeRoleId.set(roleId);
    this.errorMessage.set('');
  }

  clearActiveConversation(): void {
    const roleId = this.activeRoleId();
    this.messagesByRole.update((current) => ({
      ...current,
      [roleId]: [],
    }));
    this.errorMessage.set('');
  }

  async sendMessage(rawText: string): Promise<boolean> {
    const message = rawText.trim();
    if (!message || this.isSending()) return false;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.errorMessage.set(getOfflineActionNotice('Openstay Guide'));
      return false;
    }

    const roleId = this.activeRoleId();
    const priorMessages = this.messagesByRole()[roleId];
    const history: ChatTurn[] = priorMessages.map((item) => ({
      role: item.role,
      text: item.text,
    }));

    const userMessage: ChatMessage = {
      id: createMessageId(),
      role: 'user',
      text: message,
      createdAt: new Date().toISOString(),
      roleId,
    };

    this.errorMessage.set('');
    this.isSending.set(true);
    this.messagesByRole.update((current) => ({
      ...current,
      [roleId]: [...current[roleId], userMessage],
    }));

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roleId, message, history }),
      });

      let data: { reply?: string; model?: string; error?: string } = {};
      try {
        data = (await response.json()) as typeof data;
      } catch {
        data = {};
      }

      if (!response.ok || !data.reply) {
        throw new Error(
          data.error?.trim() ||
            'Unable to reach Openstay Guide right now. Please try again.',
        );
      }

      const assistantMessage: ChatMessage = {
        id: createMessageId(),
        role: 'model',
        text: data.reply,
        createdAt: new Date().toISOString(),
        model: getChatRoleConfig(roleId).model,
        roleId,
      };

      this.messagesByRole.update((current) => ({
        ...current,
        [roleId]: [...current[roleId], assistantMessage],
      }));
      return true;
    } catch (error) {
      const isOffline =
        typeof navigator !== 'undefined' && navigator.onLine === false;
      const msg = isOffline
        ? getOfflineActionNotice('Openstay Guide')
        : error instanceof Error && error.message.trim()
          ? error.message
          : 'Unable to reach Openstay Guide right now. Please try again.';
      this.errorMessage.set(msg);
      return false;
    } finally {
      this.isSending.set(false);
    }
  }
}
