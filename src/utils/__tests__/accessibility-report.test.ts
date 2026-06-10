import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { SnapshotNode } from '../snapshot.ts';
import {
  composeAccessibilityReport,
  renderAccessibilityReportText,
} from '../accessibility-report.ts';

const TRAIT_BUTTON = 0x1;

function node(overrides: Partial<SnapshotNode> & { ref: string }): SnapshotNode {
  return {
    index: 0,
    type: 'Button',
    rect: { x: 0, y: 0, width: 100, height: 44 },
    hittable: true,
    traits: TRAIT_BUTTON,
    ...overrides,
  };
}

test('composes lint, voiceover, and audit sections from one node list', () => {
  const report = composeAccessibilityReport({
    nodes: [
      node({ ref: 'e1', label: 'Save' }),
      node({ ref: 'e2' }), // unlabeled control → lint error
    ],
    audit: { supported: true, issues: [] },
    generatedAt: '2026-06-10T00:00:00.000Z',
    appBundleId: 'com.example.app',
  });
  assert.equal(report.appBundleId, 'com.example.app');
  assert.equal(report.lint.summary.errors, 1);
  assert.deepEqual(
    report.voiceover.entries.map((entry) => entry.ref),
    ['e1', 'e2'],
  );
  assert.equal(report.voiceover.approximation, true);
  assert.equal(report.audit.supported, true);
});

test('renders all three sections with a passing audit', () => {
  const text = renderAccessibilityReportText(
    composeAccessibilityReport({
      nodes: [node({ ref: 'e1', label: 'Save' })],
      audit: { supported: true, issues: [] },
      generatedAt: '2026-06-10T00:00:00.000Z',
      appName: 'TestApp',
    }),
  );
  assert.match(text, /Accessibility report — TestApp/);
  assert.match(text, /Apple accessibility audit\nPassed: no issues found./);
  assert.match(text, /Static lint\nNo accessibility issues found./);
  assert.match(text, /1\. @e1 "Save, button"/);
});

test('renders skipped audit and issue lists', () => {
  const text = renderAccessibilityReportText(
    composeAccessibilityReport({
      nodes: [node({ ref: 'e1' })],
      audit: { supported: false, message: 'accessibility audit requires iOS 17 or later' },
      generatedAt: '2026-06-10T00:00:00.000Z',
    }),
  );
  assert.match(text, /Skipped: accessibility audit requires iOS 17 or later/);
  assert.match(text, /\[error\] unlabeled-control @e1 button/);
});

test('renders audit issues with element context', () => {
  const text = renderAccessibilityReportText(
    composeAccessibilityReport({
      nodes: [],
      audit: {
        supported: true,
        issues: [
          {
            auditType: 'contrast',
            compactDescription: 'Text contrast is too low',
            elementType: 'staticText',
            elementLabel: 'Subtitle',
          },
        ],
      },
      generatedAt: '2026-06-10T00:00:00.000Z',
    }),
  );
  assert.match(text, /audit — 1 issue\(s\)/);
  assert.match(text, /\[contrast\] Text contrast is too low \(staticText "Subtitle"\)/);
});
