import assert from 'node:assert/strict';
import { test } from 'vitest';
import { decodeAccessibilityTraits, traitsIncludeRole } from '../accessibility-traits.ts';

test('decodes a single trait bit', () => {
  assert.deepEqual(decodeAccessibilityTraits(0x1), ['button']);
  assert.deepEqual(decodeAccessibilityTraits(0x2), ['link']);
  assert.deepEqual(decodeAccessibilityTraits(0x1000), ['adjustable']);
  assert.deepEqual(decodeAccessibilityTraits(0x10000), ['header']);
});

test('decodes multiple bits in stable salience order', () => {
  // button (0x1) + selected (0x8): button is listed before selected.
  assert.deepEqual(decodeAccessibilityTraits(0x9), ['button', 'selected']);
  // button (0x1) + header (0x10000): button before header regardless of bit value.
  assert.deepEqual(decodeAccessibilityTraits(0x10001), ['button', 'header']);
  // image (0x4) + notEnabled (0x100): order follows the trait table, not the bitmask.
  assert.deepEqual(decodeAccessibilityTraits(0x104), ['image', 'notEnabled']);
});

test('returns empty for none/invalid input', () => {
  assert.deepEqual(decodeAccessibilityTraits(0), []);
  assert.deepEqual(decodeAccessibilityTraits(undefined), []);
  assert.deepEqual(decodeAccessibilityTraits(Number.NaN), []);
  assert.deepEqual(decodeAccessibilityTraits(-1), []);
});

test('ignores unknown/undocumented bits', () => {
  // 1 << 42 is not a known trait; the known button bit still decodes.
  const raw = 0x1 + 2 ** 42;
  assert.deepEqual(decodeAccessibilityTraits(raw), ['button']);
});

test('traitsIncludeRole checks a decoded role', () => {
  assert.equal(traitsIncludeRole(0x1, 'button'), true);
  assert.equal(traitsIncludeRole(0x2, 'button'), false);
  assert.equal(traitsIncludeRole(undefined, 'button'), false);
});
