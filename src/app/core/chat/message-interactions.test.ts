import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_REACTION_EMOJIS,
  buildReplyPreview,
  isValidReactionEmoji,
  normalizeReactions,
  summarizeReactions,
  toggleReactionMap,
} from './message-interactions';

test('isValidReactionEmoji validates against allowed emoji set', () => {
  for (const emoji of ALLOWED_REACTION_EMOJIS) {
    assert.equal(isValidReactionEmoji(emoji), true);
  }
  assert.equal(isValidReactionEmoji('🚀'), false);
  assert.equal(isValidReactionEmoji(''), false);
  assert.equal(isValidReactionEmoji(null), false);
});

test('toggleReactionMap adds, toggles off, and prunes empty reaction buckets', () => {
  const first = toggleReactionMap(undefined, '👍', 'user-1');
  assert.deepEqual(first, { '👍': ['user-1'] });

  const second = toggleReactionMap(first, '👍', 'user-2');
  assert.deepEqual(second, { '👍': ['user-1', 'user-2'] });

  const third = toggleReactionMap(second, '❤️', 'user-1');
  assert.deepEqual(third, { '👍': ['user-1', 'user-2'], '❤️': ['user-1'] });

  const removedOne = toggleReactionMap(third, '👍', 'user-1');
  assert.deepEqual(removedOne, { '👍': ['user-2'], '❤️': ['user-1'] });

  const removedLast = toggleReactionMap(removedOne, '❤️', 'user-1');
  assert.deepEqual(removedLast, { '👍': ['user-2'] });
});

test('normalizeReactions filters unknown keys and deduplicates actors', () => {
  const normalized = normalizeReactions({
    '👍': ['u1', 'u1', '', 42],
    '🔥': ['u2'],
    '🙏': [],
  });
  assert.deepEqual(normalized, { '👍': ['u1'] });
});

test('summarizeReactions preserves consistent ordering and actor state', () => {
  const summaries = summarizeReactions(
    { '🙏': ['u2'], '👍': ['u1', 'u2'] },
    'u1',
  );
  assert.deepEqual(summaries, [
    { emoji: '👍', count: 2, reactedByMe: true },
    { emoji: '🙏', count: 1, reactedByMe: false },
  ]);
});

test('buildReplyPreview collapses whitespace and truncates cleanly', () => {
  assert.equal(buildReplyPreview('  Hello \n\n world  '), 'Hello world');
  assert.equal(buildReplyPreview('   '), '');
  const long = 'a'.repeat(150);
  const preview = buildReplyPreview(long, 40);
  assert.equal(preview.length, 40);
  assert.ok(preview.endsWith('…'));
});
