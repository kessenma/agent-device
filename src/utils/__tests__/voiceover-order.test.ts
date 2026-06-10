import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { Rect, SnapshotNode } from '../snapshot.ts';
import { buildVoiceOverReading } from '../voiceover-order.ts';

const TRAIT_BUTTON = 0x1;

function node(
  ref: string,
  rect: Rect,
  overrides: Partial<SnapshotNode> = {},
): SnapshotNode {
  return {
    index: 0,
    ref,
    type: 'Button',
    label: `Label ${ref}`,
    rect,
    traits: TRAIT_BUTTON,
    ...overrides,
  };
}

test('keeps document (container) order and emits one utterance per speakable node', () => {
  const result = buildVoiceOverReading([
    node('e1', { x: 0, y: 0, width: 100, height: 44 }),
    node('e2', { x: 0, y: 50, width: 100, height: 44 }),
    node('e3', { x: 0, y: 100, width: 100, height: 44 }),
  ]);
  assert.deepEqual(
    result.entries.map((entry) => entry.ref),
    ['e1', 'e2', 'e3'],
  );
  assert.equal(result.entries[0]!.utterance, 'Label e1, button');
  assert.deepEqual(result.divergences, []);
});

test('skips nodes hidden from VoiceOver and nodes with nothing to announce', () => {
  const result = buildVoiceOverReading([
    node('e1', { x: 0, y: 0, width: 100, height: 44 }),
    node('e2', { x: 0, y: 50, width: 100, height: 44 }, { isAccessibilityElement: false }),
    node('e3', { x: 0, y: 100, width: 100, height: 44 }, { type: 'Other', label: '', traits: 0 }),
    node('e4', { x: 0, y: 150, width: 100, height: 44 }),
  ]);
  assert.deepEqual(
    result.entries.map((entry) => entry.ref),
    ['e1', 'e4'],
  );
});

test('flags a divergence when reading order jumps to an element visually above', () => {
  const result = buildVoiceOverReading([
    node('e1', { x: 0, y: 300, width: 100, height: 44 }),
    node('e2', { x: 0, y: 10, width: 100, height: 44 }),
  ]);
  assert.equal(result.divergences.length, 1);
  assert.equal(result.divergences[0]!.ref, 'e2');
  assert.equal(result.divergences[0]!.previousRef, 'e1');
  assert.match(result.divergences[0]!.message, /visually above/);
});

test('same-row neighbours and downward progress do not diverge', () => {
  const result = buildVoiceOverReading([
    node('e1', { x: 0, y: 0, width: 100, height: 44 }),
    node('e2', { x: 120, y: 0, width: 100, height: 44 }),
    node('e3', { x: 0, y: 60, width: 100, height: 44 }),
  ]);
  assert.deepEqual(result.divergences, []);
});

test('nodes without usable rects are never flagged', () => {
  const result = buildVoiceOverReading([
    node('e1', { x: 0, y: 300, width: 100, height: 44 }),
    node('e2', { x: 0, y: 0, width: 0, height: 0 }),
  ]);
  assert.deepEqual(result.divergences, []);
});
