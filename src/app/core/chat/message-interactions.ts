export const ALLOWED_REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

export type ReactionEmoji = (typeof ALLOWED_REACTION_EMOJIS)[number];

export type ReactionMap = Record<string, string[]>;

export interface ReactionSummary {
  emoji: ReactionEmoji;
  count: number;
  reactedByMe: boolean;
}

const ALLOWED_SET = new Set<string>(ALLOWED_REACTION_EMOJIS);

export function isValidReactionEmoji(value: unknown): value is ReactionEmoji {
  return typeof value === 'string' && ALLOWED_SET.has(value);
}

export function normalizeReactions(raw: unknown): ReactionMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const normalized: ReactionMap = {};
  for (const emoji of ALLOWED_REACTION_EMOJIS) {
    const entries = (raw as Record<string, unknown>)[emoji];
    if (!Array.isArray(entries)) continue;
    const uniqueActors = [...new Set(
      entries.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0),
    )];
    if (uniqueActors.length > 0) {
      normalized[emoji] = uniqueActors;
    }
  }
  return normalized;
}

export function toggleReactionMap(
  current: ReactionMap | undefined,
  emoji: ReactionEmoji,
  actorId: string,
): ReactionMap {
  const actor = actorId.trim();
  if (!actor || !isValidReactionEmoji(emoji)) {
    return normalizeReactions(current);
  }
  const next = normalizeReactions(current);
  const existing = next[emoji] ?? [];
  if (existing.includes(actor)) {
    const updated = existing.filter((id) => id !== actor);
    if (updated.length > 0) {
      next[emoji] = updated;
    } else {
      delete next[emoji];
    }
  } else {
    next[emoji] = [...existing, actor];
  }
  return next;
}

export function summarizeReactions(
  reactions: ReactionMap | undefined,
  currentActorId: string | null | undefined,
): ReactionSummary[] {
  const normalized = normalizeReactions(reactions);
  const summaries: ReactionSummary[] = [];
  for (const emoji of ALLOWED_REACTION_EMOJIS) {
    const actors = normalized[emoji];
    if (!actors || actors.length === 0) continue;
    summaries.push({
      emoji,
      count: actors.length,
      reactedByMe: Boolean(currentActorId && actors.includes(currentActorId)),
    });
  }
  return summaries;
}

export function buildReplyPreview(text: string, maxLength = 120): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  if (collapsed.length <= maxLength) return collapsed;
  const limit = Math.max(1, maxLength - 1);
  return `${collapsed.slice(0, limit).trimEnd()}…`;
}
