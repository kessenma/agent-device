import assert from 'node:assert/strict';
import { test } from 'vitest';
import { formatSnapshotLine } from '../snapshot-lines.ts';
import type { SnapshotNode } from '../snapshot.ts';

const enrichedButton: SnapshotNode = {
  ref: 'e1',
  index: 0,
  depth: 0,
  type: 'Button',
  label: 'Save',
  enabled: true,
  traits: 0x1 | 0x8, // button + selected
  hint: 'Saves your changes',
  isAccessibilityElement: false,
};

test('renders traits, hint, and not-a11y under the presentation flag', () => {
  const line = formatSnapshotLine(enrichedButton, 0, false, undefined, {
    summarizeTextSurfaces: true,
  });
  assert.match(line, /\[traits: button,selected\]/);
  assert.match(line, /\[hint: "Saves your changes"\]/);
  assert.match(line, /\[not-a11y\]/);
});

test('omits accessibility metadata in the default (compact) presentation', () => {
  const line = formatSnapshotLine(enrichedButton, 0, false, undefined, {});
  assert.doesNotMatch(line, /traits:/);
  assert.doesNotMatch(line, /hint:/);
  assert.doesNotMatch(line, /not-a11y/);
});

test('omits trait metadata when no traits are set', () => {
  const line = formatSnapshotLine(
    { ref: 'e2', index: 0, depth: 0, type: 'Button', label: 'Plain', enabled: true },
    0,
    false,
    undefined,
    { summarizeTextSurfaces: true },
  );
  assert.doesNotMatch(line, /traits:/);
  assert.doesNotMatch(line, /not-a11y/);
});
