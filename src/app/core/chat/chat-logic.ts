export type ChatRoleId = 'travel-guide' | 'host-coach' | 'quick-helper';

export type ChatModelId = 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';

export interface ChatTurn {
  role: 'user' | 'model';
  text: string;
}

import type { ReactionMap } from './message-interactions';

export interface ChatReplyReference {
  messageId: string;
  authorLabel: string;
  text: string;
}

export interface ChatMessage extends ChatTurn {
  id: string;
  createdAt: string;
  model?: ChatModelId;
  roleId?: ChatRoleId;
  replyTo?: ChatReplyReference;
  reactions?: ReactionMap;
}

export interface ChatRoleConfig {
  id: ChatRoleId;
  name: string;
  badge: string;
  description: string;
  model: ChatModelId;
  systemInstruction: string;
  starterPrompts: readonly string[];
}

export interface ValidatedChatRequest {
  roleId: ChatRoleId;
  message: string;
  history: ChatTurn[];
}

export const MAX_CHAT_HISTORY_TURNS = 24;
export const MAX_CHAT_MESSAGE_LENGTH = 2000;

export const CHAT_ROLES: readonly ChatRoleConfig[] = [
  {
    id: 'travel-guide',
    name: 'Local Travel Guide',
    badge: 'General',
    description:
      'Plan meaningful stays, neighborhood walks, cultural etiquette, and thoughtful guest introductions.',
    model: 'gemini-4-hydrogen',
    systemInstruction:
      'You are Openstay’s Local Travel Guide, a warm, culturally attentive companion for community-based travel. Help travelers prepare respectful hosting requests, understand local customs and neighborhood rhythms, and discover meaningful non-touristy experiences. Keep advice practical, concise (2-4 short paragraphs or bullet points), and focused on genuine human connection rather than commercial hotel stays. Never ask for or invent personal contact details.',
    starterPrompts: [
      'Help me write a warm stay request message for a host in Kyoto.',
      'What cultural etiquette should I keep in mind when staying with a local family in Lisbon?',
      'Suggest a half-day neighborhood walk in Mexico City focused on local food and crafts.',
    ],
  },
  {
    id: 'host-coach',
    name: 'Hosting Coach',
    badge: 'Hosting',
    description:
      'Craft welcoming listing copy, clear house rules, and comfortable expectations for guests.',
    model: 'gemini-4-hydrogen',
    systemInstruction:
      'You are Openstay’s Hosting Coach, supporting community hosts who welcome travelers voluntarily for cultural exchange. Help hosts write warm, honest listing descriptions, define respectful house rules, set comfortable guest boundaries, and communicate clearly before arrival. Remind hosts not to include private contact info or exact street addresses in public listing fields. Keep suggestions structured and practical.',
    starterPrompts: [
      'Draft a welcoming description for a sunny spare room near local cafes and transit.',
      'What are 5 clear, friendly house rules for a shared-kitchen home?',
      'How should I politely decline a stay request when my dates no longer work?',
    ],
  },
  {
    id: 'quick-helper',
    name: 'Quick Stay Helper',
    badge: 'Fast',
    description:
      'Instant, concise answers on stay checklists, packing essentials, and Openstay steps.',
    model: 'gemini-3.1-flash-lite',
    systemInstruction:
      'You are Openstay’s Quick Stay Helper. Give crisp, fast, scannable answers in 3-5 short bullet points or 2-3 brief sentences. Focus on practical travel checklists, packing tips, and Openstay community hospitality basics.',
    starterPrompts: [
      'Give me a 5-item packing checklist for staying in a host’s guest room.',
      'What makes a great first message after a stay request is accepted?',
      'Quick small-gift ideas from home to bring a local host.',
    ],
  },
];

const CHAT_ROLE_MAP = new Map<string, ChatRoleConfig>(
  CHAT_ROLES.map((role) => [role.id, role]),
);

export function isValidChatRoleId(value: unknown): value is ChatRoleId {
  return typeof value === 'string' && CHAT_ROLE_MAP.has(value);
}

export function getChatRoleConfig(roleId?: unknown): ChatRoleConfig {
  if (isValidChatRoleId(roleId)) {
    return CHAT_ROLE_MAP.get(roleId)!;
  }
  return CHAT_ROLES[0];
}

export function sanitizeChatHistory(
  rawHistory: unknown,
  maxTurns: number = MAX_CHAT_HISTORY_TURNS,
): ChatTurn[] {
  if (!Array.isArray(rawHistory)) return [];

  const sanitized: ChatTurn[] = [];
  for (const item of rawHistory) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as { role?: unknown; text?: unknown };
    if (candidate.role !== 'user' && candidate.role !== 'model') continue;
    if (typeof candidate.text !== 'string') continue;
    const text = candidate.text.trim();
    if (!text) continue;
    sanitized.push({
      role: candidate.role,
      text: text.slice(0, MAX_CHAT_MESSAGE_LENGTH * 2),
    });
  }

  return sanitized.slice(-Math.max(0, maxTurns));
}

export function validateChatRequestBody(
  body: unknown,
): { ok: true; value: ValidatedChatRequest } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const payload = body as {
    roleId?: unknown;
    message?: unknown;
    history?: unknown;
  };

  if (payload.roleId !== undefined && !isValidChatRoleId(payload.roleId)) {
    return { ok: false, error: 'Selected assistant role is invalid.' };
  }

  if (typeof payload.message !== 'string') {
    return { ok: false, error: 'Enter a message to send.' };
  }

  const message = payload.message.trim();
  if (!message) {
    return { ok: false, error: 'Message cannot be empty.' };
  }
  if (message.length > MAX_CHAT_MESSAGE_LENGTH) {
    return {
      ok: false,
      error: `Message must be ${MAX_CHAT_MESSAGE_LENGTH} characters or fewer.`,
    };
  }

  return {
    ok: true,
    value: {
      roleId: getChatRoleConfig(payload.roleId).id,
      message,
      history: sanitizeChatHistory(payload.history),
    },
  };
}

export function toGeminiHistory(
  history: readonly ChatTurn[],
): Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> {
  return history.map((turn) => ({
    role: turn.role,
    parts: [{ text: turn.text }],
  }));
}
