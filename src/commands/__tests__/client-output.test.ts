import { describe, expect, test } from 'vitest';
import {
  a11yLintCliOutput,
  openCliOutput,
  recordCliOutput,
  voiceOverCliOutput,
} from '../client-output.ts';

describe('voiceOverCliOutput', () => {
  test('reports when nothing is focusable', () => {
    const output = voiceOverCliOutput({ utterances: [], divergences: [] });
    expect(output.text).toBe('No VoiceOver-focusable elements found.');
  });

  test('lists numbered utterances and divergences', () => {
    const output = voiceOverCliOutput({
      utterances: [
        { ref: 'e1', utterance: 'Save, button' },
        { ref: 'e2', utterance: 'Inbox, heading' },
      ],
      divergences: [
        {
          ref: 'e2',
          previousRef: 'e1',
          message: 'Reading order jumps from e1 up to e2, which is visually above it.',
        },
      ],
    });
    expect(output.text).toContain('2 utterance(s)');
    expect(output.text).toContain('1. @e1 "Save, button"');
    expect(output.text).toContain('2. @e2 "Inbox, heading"');
    expect(output.text).toContain('Reading order diverges from visual order:');
    expect(output.text).toContain('jumps from e1 up to e2');
  });
});

describe('a11yLintCliOutput', () => {
  test('reports a clean result when there are no findings', () => {
    const output = a11yLintCliOutput({
      findings: [],
      summary: { errors: 0, warnings: 0, info: 0, total: 0 },
    });
    expect(output.text).toBe('No accessibility issues found.');
  });

  test('summarizes findings with a per-issue line', () => {
    const output = a11yLintCliOutput({
      findings: [
        {
          ref: 'e5',
          rule: 'unlabeled-control',
          severity: 'error',
          message: 'button has no accessible name.',
          suggestion: 'Add an accessibilityLabel.',
          role: 'button',
        },
      ],
      summary: { errors: 1, warnings: 0, info: 0, total: 1 },
    });
    expect(output.text).toContain('1 accessibility issue(s): 1 error, 0 warning, 0 info');
    expect(output.text).toContain('[error] unlabeled-control @e5 button');
    expect(output.text).toContain('Add an accessibilityLabel.');
  });
});

describe('openCliOutput', () => {
  test('prints session state directory on a second line', () => {
    const output = openCliOutput({
      session: 'default',
      sessionStateDir: '/tmp/agent-device/sessions/cwd_123_default',
      identifiers: { session: 'default' },
    });

    expect(output.text).toBe(
      ['Opened: default', 'Session state: /tmp/agent-device/sessions/cwd_123_default'].join('\n'),
    );
    expect(output.data).toMatchObject({
      session: 'default',
      sessionStateDir: '/tmp/agent-device/sessions/cwd_123_default',
    });
  });
});

describe('recordCliOutput', () => {
  test('prints session state directory for record-created sessions', () => {
    const output = recordCliOutput({
      recording: 'started',
      outPath: '/tmp/recording.mp4',
      sessionStateDir: '/tmp/agent-device/sessions/cwd_123_default',
    });

    expect(output.text).toBe(
      ['/tmp/recording.mp4', 'Session state: /tmp/agent-device/sessions/cwd_123_default'].join(
        '\n',
      ),
    );
  });

  test('prints chunked Android recording paths clearly for human stdout', () => {
    const output = recordCliOutput({
      recording: 'stopped',
      outPath: '/tmp/recording.mp4',
      telemetryPath: '/tmp/recording.gesture-telemetry.json',
      warning:
        'Android adb screenrecord is capped at 180s, so this recording was split into multiple MP4 chunks.',
      overlayWarning:
        'touch overlay burn-in is skipped for chunked Android recordings; returning raw chunks plus gesture telemetry',
      chunks: [
        { index: 1, path: '/tmp/recording.mp4' },
        { index: 2, path: '/tmp/recording.part-002.mp4' },
      ],
    });

    expect(output.text).toBe(
      [
        'Recording chunks:',
        '  1: /tmp/recording.mp4',
        '  2: /tmp/recording.part-002.mp4',
        'Telemetry: /tmp/recording.gesture-telemetry.json',
        'Warning: Android adb screenrecord is capped at 180s, so this recording was split into multiple MP4 chunks.',
        'Overlay warning: touch overlay burn-in is skipped for chunked Android recordings; returning raw chunks plus gesture telemetry',
      ].join('\n'),
    );
    expect(output.data).toMatchObject({
      chunks: [
        { index: 1, path: '/tmp/recording.mp4' },
        { index: 2, path: '/tmp/recording.part-002.mp4' },
      ],
    });
  });
});
