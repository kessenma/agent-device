import assert from 'node:assert/strict';
import { test } from 'vitest';
import { buildSnapshotDiff } from '../snapshot-diff.ts';
import type { SnapshotNode } from '../snapshot.ts';

function button(overrides: Partial<SnapshotNode>): SnapshotNode {
  return {
    ref: 'e1',
    index: 0,
    depth: 0,
    type: 'Button',
    label: 'Save',
    enabled: true,
    hittable: true,
    rect: { x: 0, y: 0, width: 80, height: 44 },
    ...overrides,
  };
}

test('an accessibility-only regression surfaces in the diff', () => {
  // Identical except the control stops being an accessibility element.
  const previous = [button({ isAccessibilityElement: true })];
  const current = [button({ isAccessibilityElement: false })];
  const diff = buildSnapshotDiff(previous, current);
  assert.equal(diff.summary.additions, 1);
  assert.equal(diff.summary.removals, 1);
  assert.equal(diff.summary.unchanged, 0);
});

test('a trait change surfaces in the diff', () => {
  const previous = [button({ traits: 0x1 })];
  const current = [button({ traits: 0x1 | 0x8 })]; // gained the selected trait
  const diff = buildSnapshotDiff(previous, current);
  assert.equal(diff.summary.additions, 1);
  assert.equal(diff.summary.removals, 1);
});

test('identical accessibility data diffs clean', () => {
  const previous = [button({ traits: 0x1, isAccessibilityElement: true })];
  const current = [button({ traits: 0x1, isAccessibilityElement: true })];
  const diff = buildSnapshotDiff(previous, current);
  assert.equal(diff.summary.additions, 0);
  assert.equal(diff.summary.removals, 0);
  assert.equal(diff.summary.unchanged, 1);
});

test('nodes without accessibility data are unaffected', () => {
  const previous = [button({})];
  const current = [button({})];
  const diff = buildSnapshotDiff(previous, current);
  assert.equal(diff.summary.unchanged, 1);
  assert.equal(diff.summary.additions, 0);
});
