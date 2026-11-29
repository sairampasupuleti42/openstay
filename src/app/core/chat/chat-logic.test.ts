import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAT_ROLES,
  MAX_CHAT_MESSAGE_LENGTH,
  getChatRoleConfig,
  sanitizeChatHistory,
  toGeminiHistory,
  validateChatRequestBody,
} from './chat-logic';

test('getChatRoleConfig selects role-specific models and system instructions', () => {
  const guide = getChatRoleConfig('travel-guide');
  assert.equal(guide.model, 'gemini-4-hydrogen');
  assert.ok(guide.systemInstruction.includes('Local Travel Guide'));

  const coach = getChatRoleConfig('host-coach');
  assert.equal(coach.model, 'gemini-4-hydrogen');
  assert.ok(coach.systemInstruction.includes('Hosting Coach'));

  const quick = getChatRoleConfig('quick-helper');
  assert.equal(quick.model, 'gemini-3.1-flash-lite');
  assert.ok(quick.systemInstruction.includes('Quick Stay Helper'));

  const fallback = getChatRoleConfig('unknown-role');
  assert.equal(fallback.id, CHAT_ROLES[0].id);
});

test('sanitizeChatHistory filters invalid entries and enforces maxTurns', () => {
  const raw = [
    null,
    { role: 'system', text: 'ignore' },
    { role: 'user', text: '   ' },
    { role: 'user', text: '  Hello  ' },
    { role: 'model', text: 'Hi there!' },
    { role: 'user', text: 'Tell me about Lisbon' },
  ];

  const allValid = sanitizeChatHistory(raw);
  assert.equal(allValid.length, 3);
  assert.deepEqual(allValid[0], { role: 'user', text: 'Hello' });

  const capped = sanitizeChatHistory(raw, 2);
  assert.equal(capped.length, 2);
  assert.deepEqual(capped[0], { role: 'model', text: 'Hi there!' });
  assert.deepEqual(capped[1], { role: 'user', text: 'Tell me about Lisbon' });
});

test('validateChatRequestBody rejects empty, oversized, or invalid role payloads', () => {
  assert.equal(validateChatRequestBody(null).ok, false);
  assert.equal(validateChatRequestBody({ message: '   ' }).ok, false);
  assert.equal(
    validateChatRequestBody({ message: 'x'.repeat(MAX_CHAT_MESSAGE_LENGTH + 1) }).ok,
    false,
  );
  assert.equal(
    validateChatRequestBody({ roleId: 'bad-role', message: 'Hello' }).ok,
    false,
  );
});

test('validateChatRequestBody accepts valid multi-turn payload and converts to Gemini history', () => {
  const result = validateChatRequestBody({
    roleId: 'quick-helper',
    message: '  What should I pack?  ',
    history: [
      { role: 'user', text: 'Hi' },
      { role: 'model', text: 'Hello! How can I help?' },
    ],
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.equal(result.value.roleId, 'quick-helper');
  assert.equal(result.value.message, 'What should I pack?');
  assert.equal(result.value.history.length, 2);

  const geminiHistory = toGeminiHistory(result.value.history);
  assert.deepEqual(geminiHistory, [
    { role: 'user', parts: [{ text: 'Hi' }] },
    { role: 'model', parts: [{ text: 'Hello! How can I help?' }] },
  ]);
});
