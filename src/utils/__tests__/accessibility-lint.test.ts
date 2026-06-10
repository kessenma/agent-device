import assert from 'node:assert/strict';
import { test } from 'vitest';
import { lintAccessibility, type A11yRule } from '../accessibility-lint.ts';
import type { SnapshotNode } from '../snapshot.ts';

function node(overrides: Partial<SnapshotNode> & { ref: string }): SnapshotNode {
  return {
    index: 0,
    type: 'Button',
    rect: { x: 0, y: 0, width: 60, height: 60 },
    hittable: true,
    ...overrides,
  };
}

function rules(nodes: SnapshotNode[]): A11yRule[] {
  return lintAccessibility(nodes).findings.map((finding) => finding.rule);
}

test('flags an unlabeled interactive control', () => {
  const findings = lintAccessibility([node({ ref: 'e1' })]).findings;
  assert.equal(findings.length, 1);
  assert.equal(findings[0]!.rule, 'unlabeled-control');
  assert.equal(findings[0]!.severity, 'error');
  assert.equal(findings[0]!.ref, 'e1');
});

test('does not flag a control that has an identifier', () => {
  assert.deepEqual(rules([node({ ref: 'e1', identifier: 'save-btn' })]), []);
});

test('flags a tap target smaller than 44pt', () => {
  const findings = lintAccessibility([
    node({ ref: 'e1', label: 'Tap', rect: { x: 0, y: 0, width: 30, height: 30 } }),
  ]).findings;
  assert.deepEqual(
    findings.map((f) => f.rule),
    ['small-touch-target'],
  );
  assert.match(findings[0]!.message, /30×30pt/);
});

test('flags a label that repeats the role', () => {
  const findings = lintAccessibility([node({ ref: 'e1', label: 'Save button' })]).findings;
  assert.deepEqual(
    findings.map((f) => f.rule),
    ['role-in-label'],
  );
});

test('flags an unlabeled image only when it is exposed to VoiceOver', () => {
  const exposed = node({ ref: 'e1', type: 'Image', hittable: false });
  assert.deepEqual(rules([exposed]), ['unlabeled-image']);

  const decorative = node({
    ref: 'e2',
    type: 'Image',
    hittable: false,
    isAccessibilityElement: false,
  });
  assert.deepEqual(rules([decorative]), []);
});

test('flags a hittable control that is not an accessibility element', () => {
  const findings = lintAccessibility([
    node({ ref: 'e1', label: 'Menu', isAccessibilityElement: false }),
  ]).findings;
  assert.deepEqual(
    findings.map((f) => f.rule),
    ['hittable-not-accessible'],
  );
  assert.equal(findings[0]!.severity, 'error');
});

test('decodes traits to treat custom role elements as controls', () => {
  // A generic element exposed with the button trait is still an unlabeled control.
  const findings = lintAccessibility([node({ ref: 'e1', type: 'Other', traits: 0x1 })]).findings;
  assert.ok(findings.some((f) => f.rule === 'unlabeled-control'));
});

test('flags ambiguous duplicate labels among controls', () => {
  const findings = lintAccessibility([
    node({ ref: 'e1', label: 'Open' }),
    node({ ref: 'e2', label: 'Open' }),
  ]).findings;
  const ambiguous = findings.filter((f) => f.rule === 'ambiguous-label');
  assert.equal(ambiguous.length, 2);
  assert.equal(ambiguous[0]!.severity, 'info');
});

test('returns no findings for a well-formed control', () => {
  const result = lintAccessibility([node({ ref: 'e1', label: 'Save' })]);
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.summary, { errors: 0, warnings: 0, info: 0, total: 0 });
});

test('summary counts findings by severity', () => {
  const result = lintAccessibility([
    node({ ref: 'e1' }), // unlabeled-control → error
    node({ ref: 'e2', label: 'Tap', rect: { x: 0, y: 0, width: 20, height: 20 } }), // small target → warning
  ]);
  assert.equal(result.summary.errors, 1);
  assert.equal(result.summary.warnings, 1);
  assert.equal(result.summary.total, 2);
});
