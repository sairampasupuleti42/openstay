import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LOGO_EXTRACTED_COLORS,
  OPENSTAY_DARK_PALETTE,
  OPENSTAY_LIGHT_PALETTE,
  contrastRatio,
} from './logo-palette';

test('retains exact colors sampled from public/logo-primary-COQDrkLb.png', () => {
  assert.equal(LOGO_EXTRACTED_COLORS.wordmarkLime, '#91c10b');
  assert.equal(LOGO_EXTRACTED_COLORS.softPistachio, '#b7d97a');
  assert.equal(LOGO_EXTRACTED_COLORS.oliveLeaf, '#7b942e');
  assert.equal(LOGO_EXTRACTED_COLORS.paleMeadow, '#e3f2ca');
  assert.equal(LOGO_EXTRACTED_COLORS.deepHouseInk, '#233004');

  assert.equal(OPENSTAY_LIGHT_PALETTE.accent, LOGO_EXTRACTED_COLORS.wordmarkLime);
  assert.equal(OPENSTAY_LIGHT_PALETTE.sage, LOGO_EXTRACTED_COLORS.paleMeadow);
  assert.equal(OPENSTAY_LIGHT_PALETTE.forestDark, LOGO_EXTRACTED_COLORS.deepHouseInk);
});

test('light mode text, buttons, and carousel controls meet WCAG AA contrast (>= 4.5:1)', () => {
  const p = OPENSTAY_LIGHT_PALETTE;
  assert.ok(contrastRatio(p.charcoal, p.warmWhite) >= 4.5);
  assert.ok(contrastRatio(p.charcoal, p.surface) >= 4.5);
  assert.ok(contrastRatio(p.muted, p.warmWhite) >= 4.5);
  assert.ok(contrastRatio(p.muted, p.cream) >= 4.5);
  assert.ok(contrastRatio(p.textAccent, p.surface) >= 4.5);
  assert.ok(contrastRatio(p.textAccent, p.cream) >= 4.5);
  assert.ok(contrastRatio('#ffffff', p.forest) >= 4.5);
  assert.ok(contrastRatio(p.inkOnAccent, p.accent) >= 4.5);
  assert.ok(contrastRatio(p.inkOnAccent, p.accentHover) >= 4.5);
  assert.ok(contrastRatio(p.forestDark, p.sage) >= 4.5);
  assert.ok(contrastRatio(p.textAccent, p.sage) >= 4.5);
});

test('dark mode text, buttons, and carousel controls meet WCAG AA contrast (>= 4.5:1)', () => {
  const p = OPENSTAY_DARK_PALETTE;
  assert.ok(contrastRatio(p.charcoal, p.warmWhite) >= 4.5);
  assert.ok(contrastRatio(p.charcoal, p.surface) >= 4.5);
  assert.ok(contrastRatio(p.muted, p.surface) >= 4.5);
  assert.ok(contrastRatio(p.muted, p.cream) >= 4.5);
  assert.ok(contrastRatio(p.textAccent, p.surface) >= 4.5);
  assert.ok(contrastRatio(p.textAccent, p.cream) >= 4.5);
  assert.ok(contrastRatio('#ffffff', p.forest) >= 4.5);
  assert.ok(contrastRatio(p.inkOnAccent, p.accent) >= 4.5);
  assert.ok(contrastRatio(p.inkOnAccent, p.accentHover) >= 4.5);
  assert.ok(contrastRatio(p.charcoal, p.sage) >= 4.5);
  assert.ok(contrastRatio(p.textAccent, p.sage) >= 4.5);
});
