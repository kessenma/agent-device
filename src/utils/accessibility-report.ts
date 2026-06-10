// One-stop accessibility report: static lint + VoiceOver utterance preview composed from a single
// snapshot, plus the result of Apple's audit when the platform provides it (iOS 17+). Pure module
// so the composition and the human-readable rendering are unit-testable without a device; the
// daemon handler supplies the snapshot nodes and the audit result.

import { lintAccessibility, type A11yLintResult } from './accessibility-lint.ts';
import type { SnapshotNode } from './snapshot.ts';
import { buildVoiceOverReading, type VoiceOverReadingResult } from './voiceover-order.ts';

export type A11yReportAudit = {
  supported: boolean;
  issues?: {
    auditType: string;
    compactDescription: string;
    detailedDescription?: string;
    elementType?: string;
    elementLabel?: string;
  }[];
  message?: string;
};

export type A11yReport = {
  generatedAt: string;
  appName?: string;
  appBundleId?: string;
  lint: A11yLintResult;
  voiceover: VoiceOverReadingResult & { approximation: true };
  audit: A11yReportAudit;
};

export function composeAccessibilityReport(params: {
  nodes: readonly SnapshotNode[];
  audit: A11yReportAudit;
  generatedAt: string;
  appName?: string;
  appBundleId?: string;
}): A11yReport {
  return {
    generatedAt: params.generatedAt,
    ...(params.appName ? { appName: params.appName } : {}),
    ...(params.appBundleId ? { appBundleId: params.appBundleId } : {}),
    lint: lintAccessibility(params.nodes),
    voiceover: { ...buildVoiceOverReading(params.nodes), approximation: true },
    audit: params.audit,
  };
}

export function renderAccessibilityReportText(report: A11yReport): string {
  const lines: string[] = [
    `Accessibility report — ${report.appName ?? report.appBundleId ?? 'current screen'} (${report.generatedAt})`,
    '',
    renderAuditSection(report.audit),
    '',
    renderLintSection(report.lint),
    '',
    renderVoiceOverSection(report.voiceover),
  ];
  return lines.join('\n');
}

function renderAuditSection(audit: A11yReportAudit): string {
  if (!audit.supported) {
    return `## Apple accessibility audit\nSkipped: ${audit.message ?? 'unavailable on this platform'}`;
  }
  const issues = audit.issues ?? [];
  if (issues.length === 0) {
    return '## Apple accessibility audit\nPassed: no issues found.';
  }
  const lines = issues.map((issue) => {
    const target = [issue.elementType, issue.elementLabel && `"${issue.elementLabel}"`]
      .filter(Boolean)
      .join(' ');
    return `- [${issue.auditType}] ${issue.compactDescription}${target ? ` (${target})` : ''}`;
  });
  return [`## Apple accessibility audit — ${issues.length} issue(s)`, ...lines].join('\n');
}

function renderLintSection(lint: A11yLintResult): string {
  if (lint.findings.length === 0) {
    return '## Static lint\nNo accessibility issues found.';
  }
  const { errors, warnings, info } = lint.summary;
  const lines = lint.findings.map((finding) => {
    const label = finding.label ? ` "${finding.label}"` : '';
    return `- [${finding.severity}] ${finding.rule} @${finding.ref} ${finding.role}${label}: ${finding.message}`;
  });
  return [
    `## Static lint — ${lint.summary.total} issue(s): ${errors} error, ${warnings} warning, ${info} info`,
    ...lines,
  ].join('\n');
}

function renderVoiceOverSection(voiceover: A11yReport['voiceover']): string {
  if (voiceover.entries.length === 0) {
    return '## VoiceOver reading order (computed approximation)\nNo VoiceOver-focusable elements found.';
  }
  const lines = voiceover.entries.map(
    (entry, index) => `${index + 1}. @${entry.ref} "${entry.utterance}"`,
  );
  if (voiceover.divergences.length > 0) {
    lines.push('Diverges from visual order:');
    for (const divergence of voiceover.divergences) {
      lines.push(`- ${divergence.message}`);
    }
  }
  return [
    `## VoiceOver reading order (computed approximation) — ${voiceover.entries.length} utterance(s)`,
    ...lines,
  ].join('\n');
}
