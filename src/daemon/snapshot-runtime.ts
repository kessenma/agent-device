import type { AgentDeviceBackend, BackendSnapshotResult } from '../backend.ts';
import type { CommandSessionRecord } from '../runtime.ts';
import { createAgentDevice } from '../runtime.ts';
import { isCommandSupportedOnDevice } from '../core/capabilities.ts';
import { AppError } from '../utils/errors.ts';
import fs from 'node:fs';
import path from 'node:path';
import { lintAccessibility, type A11yLintSummary } from '../utils/accessibility-lint.ts';
import {
  composeAccessibilityReport,
  renderAccessibilityReportText,
  type A11yReport,
  type A11yReportAudit,
} from '../utils/accessibility-report.ts';
import { buildVoiceOverReading } from '../utils/voiceover-order.ts';
import { runIosRunnerCommand } from '../platforms/ios/runner-client.ts';
import type { SnapshotDiffSummary } from '../utils/snapshot-diff.ts';
import type { DaemonRequest, DaemonResponse, DaemonResponseData, SessionState } from './types.ts';
import { SessionStore } from './session-store.ts';
import { errorResponse } from './handlers/response.ts';
import { captureSnapshot, resolveSnapshotScope } from './handlers/snapshot-capture.ts';
import {
  buildSnapshotSession,
  resolveSessionDevice,
  withSessionlessRunnerCleanup,
} from './handlers/snapshot-session.ts';
import { createDaemonRuntimePolicy } from './runtime-policy.ts';
import { createDaemonRuntimeSessionStore } from './runtime-session.ts';
import { maybeBuildAndroidSnapshotTimeoutFailure } from './android-snapshot-timeout-evidence.ts';

export async function dispatchSnapshotViaRuntime(params: {
  req: DaemonRequest;
  sessionName: string;
  logPath: string;
  sessionStore: SessionStore;
}): Promise<DaemonResponse> {
  return await dispatchSnapshotRuntimeCommand({
    ...params,
    command: 'snapshot',
    unsupportedMessage: 'snapshot is not supported on this device',
    execute: async ({ runtime, sessionName, req, snapshotScope }) => {
      const result = await runtime.capture.snapshot({
        session: sessionName,
        interactiveOnly: req.flags?.snapshotInteractiveOnly,
        compact: req.flags?.snapshotCompact,
        depth: req.flags?.snapshotDepth,
        scope: snapshotScope,
        raw: req.flags?.snapshotRaw,
        forceFull: req.flags?.snapshotForceFull,
      });
      return {
        data: result,
        record: {
          kind: 'snapshot',
          nodes: result.nodes.length,
          truncated: result.truncated,
        },
      };
    },
  });
}

export async function dispatchSnapshotDiffViaRuntime(params: {
  req: DaemonRequest;
  sessionName: string;
  logPath: string;
  sessionStore: SessionStore;
}): Promise<DaemonResponse> {
  return await dispatchSnapshotRuntimeCommand({
    ...params,
    command: 'diff',
    unsupportedMessage: 'diff is not supported on this device',
    execute: async ({ runtime, sessionName, req, snapshotScope }) => {
      const result = await runtime.capture.diffSnapshot({
        session: sessionName,
        interactiveOnly: req.flags?.snapshotInteractiveOnly,
        compact: req.flags?.snapshotCompact,
        depth: req.flags?.snapshotDepth,
        scope: snapshotScope,
        raw: req.flags?.snapshotRaw,
      });
      return {
        data: result,
        record: {
          kind: 'diff',
          mode: 'snapshot',
          baselineInitialized: result.baselineInitialized,
          summary: result.summary,
        },
      };
    },
  });
}

export async function dispatchAccessibilityLintViaRuntime(params: {
  req: DaemonRequest;
  sessionName: string;
  logPath: string;
  sessionStore: SessionStore;
}): Promise<DaemonResponse> {
  return await dispatchSnapshotRuntimeCommand({
    ...params,
    command: 'a11y-lint',
    unsupportedMessage: 'a11y-lint is not supported on this device',
    execute: async ({ runtime, sessionName, req, snapshotScope }) => {
      // Reuse the existing snapshot capture, then lint its (enriched) nodes purely in TS.
      const snapshot = await runtime.capture.snapshot({
        session: sessionName,
        interactiveOnly: req.flags?.snapshotInteractiveOnly,
        depth: req.flags?.snapshotDepth,
        scope: snapshotScope,
      });
      const { findings, summary } = lintAccessibility(snapshot.nodes);
      return {
        data: {
          findings,
          summary,
          ...(snapshot.appName ? { appName: snapshot.appName } : {}),
          ...(snapshot.appBundleId ? { appBundleId: snapshot.appBundleId } : {}),
        },
        record: { kind: 'a11y-lint', findings: summary.total, summary },
      };
    },
  });
}

export async function dispatchVoiceOverPreviewViaRuntime(params: {
  req: DaemonRequest;
  sessionName: string;
  logPath: string;
  sessionStore: SessionStore;
}): Promise<DaemonResponse> {
  return await dispatchSnapshotRuntimeCommand({
    ...params,
    command: 'voiceover',
    unsupportedMessage: 'voiceover is not supported on this device',
    execute: async ({ runtime, sessionName, req, snapshotScope }) => {
      // Reuse the existing snapshot capture, then compose utterances/order purely in TS.
      const snapshot = await runtime.capture.snapshot({
        session: sessionName,
        interactiveOnly: req.flags?.snapshotInteractiveOnly,
        depth: req.flags?.snapshotDepth,
        scope: snapshotScope,
      });
      const { entries, divergences } = buildVoiceOverReading(snapshot.nodes);
      return {
        data: {
          utterances: entries,
          divergences,
          approximation: true,
          ...(snapshot.appName ? { appName: snapshot.appName } : {}),
          ...(snapshot.appBundleId ? { appBundleId: snapshot.appBundleId } : {}),
        },
        record: {
          kind: 'voiceover',
          utterances: entries.length,
          divergences: divergences.length,
        },
      };
    },
  });
}

export async function dispatchAccessibilityReportViaRuntime(params: {
  req: DaemonRequest;
  sessionName: string;
  logPath: string;
  sessionStore: SessionStore;
}): Promise<DaemonResponse> {
  return await dispatchSnapshotRuntimeCommand({
    ...params,
    command: 'a11y-report',
    unsupportedMessage: 'a11y-report is not supported on this device',
    execute: async ({ runtime, sessionName, req, snapshotScope, session, device }) => {
      const snapshot = await runtime.capture.snapshot({
        session: sessionName,
        scope: snapshotScope,
      });
      const report = composeAccessibilityReport({
        nodes: snapshot.nodes,
        audit: await runReportAudit({ req, logPath: params.logPath, session, device }),
        generatedAt: new Date().toISOString(),
        appName: snapshot.appName,
        appBundleId: snapshot.appBundleId,
      });
      const outPath = writeReportArtifacts(report, req);
      return {
        data: { ...report, ...(outPath ? { outPath } : {}) },
        record: {
          kind: 'a11y-report',
          lintFindings: report.lint.summary.total,
          auditSupported: report.audit.supported,
          auditIssues: report.audit.issues?.length ?? 0,
        },
      };
    },
  });
}

// The audit half of the report is best-effort: off-iOS or below iOS 17 the report still carries
// the lint + utterance sections, with the audit marked unsupported instead of failing the command.
async function runReportAudit(params: {
  req: DaemonRequest;
  logPath: string;
  session: SessionState | undefined;
  device: SessionState['device'];
}): Promise<A11yReportAudit> {
  const { req, logPath, session, device } = params;
  if (device.platform !== 'ios' || !session?.appBundleId) {
    return {
      supported: false,
      message: "Apple's accessibility audit is iOS-only (XCUITest API).",
    };
  }
  try {
    const result = (await runIosRunnerCommand(
      device,
      { command: 'accessibilityAudit', appBundleId: session.appBundleId },
      {
        verbose: req.flags?.verbose,
        logPath,
        traceLogPath: session?.trace?.outPath,
        requestId: req.meta?.requestId,
      },
    )) as { auditSupported?: boolean; auditIssues?: A11yReportAudit['issues']; message?: string };
    if (result.auditSupported !== true) {
      return {
        supported: false,
        message: result.message ?? 'accessibility audit requires iOS 17 or later',
      };
    }
    return { supported: true, issues: result.auditIssues ?? [] };
  } catch (error) {
    return {
      supported: false,
      message: `accessibility audit failed: ${String((error as { message?: unknown })?.message ?? error)}`,
    };
  }
}

function writeReportArtifacts(report: A11yReport, req: DaemonRequest): string | undefined {
  const out = req.flags?.out?.trim();
  if (!out) return undefined;
  const resolved = SessionStore.expandHome(out, req.meta?.cwd);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(
    `${resolved.replace(/\.json$/i, '')}.txt`,
    `${renderAccessibilityReportText(report)}\n`,
  );
  return resolved;
}

type SnapshotRuntimeCommandParams = {
  req: DaemonRequest;
  sessionName: string;
  logPath: string;
  sessionStore: SessionStore;
  command: 'snapshot' | 'diff' | 'a11y-lint' | 'voiceover' | 'a11y-report';
  unsupportedMessage: string;
  execute(params: {
    runtime: ReturnType<typeof createSnapshotRuntime>;
    sessionName: string;
    req: DaemonRequest;
    snapshotScope: string | undefined;
    session: SessionState | undefined;
    device: SessionState['device'];
  }): Promise<{ data: DaemonResponseData; record: SnapshotRuntimeRecord }>;
};

type SnapshotRuntimeRecord =
  | { kind: 'snapshot'; nodes: number; truncated: boolean | undefined }
  | {
      kind: 'diff';
      mode: 'snapshot';
      baselineInitialized: boolean;
      summary: SnapshotDiffSummary;
    }
  | { kind: 'a11y-lint'; findings: number; summary: A11yLintSummary }
  | { kind: 'voiceover'; utterances: number; divergences: number }
  | {
      kind: 'a11y-report';
      lintFindings: number;
      auditSupported: boolean;
      auditIssues: number;
    };

async function dispatchSnapshotRuntimeCommand(
  params: SnapshotRuntimeCommandParams,
): Promise<DaemonResponse> {
  const { req, sessionName, logPath, sessionStore } = params;
  const { session, device } = await resolveSessionDevice(sessionStore, sessionName, req.flags);
  if (!isCommandSupportedOnDevice(params.command, device)) {
    return errorResponse('UNSUPPORTED_OPERATION', params.unsupportedMessage);
  }
  const resolvedScope = resolveSnapshotScope(req.flags?.snapshotScope, session);
  if (!resolvedScope.ok) return resolvedScope;
  const iosAppSessionGuard = requireIosAppSessionForSnapshot(params.command, session, device);
  if (iosAppSessionGuard) return iosAppSessionGuard;

  return await withSessionlessRunnerCleanup(session, device, async () => {
    const runtime = createSnapshotRuntime({
      req,
      sessionName,
      logPath,
      sessionStore,
      session,
      device,
      snapshotScope: resolvedScope.scope,
    });
    let result: Awaited<ReturnType<SnapshotRuntimeCommandParams['execute']>>;
    try {
      result = await params.execute({
        runtime,
        sessionName,
        req,
        snapshotScope: resolvedScope.scope,
        session,
        device,
      });
    } catch (error) {
      const timeoutResponse = await maybeBuildAndroidSnapshotTimeoutFailure({
        error,
        command: params.command,
        logPath,
        session,
        device,
      });
      if (!timeoutResponse) throw error;
      return timeoutResponse;
    }
    recordSnapshotRuntimeAction({
      req,
      sessionName,
      sessionStore,
      result: result.record,
    });
    return {
      ok: true,
      data: result.data,
    };
  });
}

function requireIosAppSessionForSnapshot(
  command: 'snapshot' | 'diff' | 'a11y-lint' | 'voiceover' | 'a11y-report',
  session: SessionState | undefined,
  device: SessionState['device'],
): DaemonResponse | null {
  if (device.platform !== 'ios' || session?.appBundleId) {
    return null;
  }
  return errorResponse(
    'SESSION_NOT_FOUND',
    `iOS ${command} requires an active app session on the target device. Run open first (for example: open --session ${session?.name ?? 'sim'} --platform ios --device "<name>" <app>).`,
  );
}

function createSnapshotRuntime(params: {
  req: DaemonRequest;
  sessionName: string;
  logPath: string;
  sessionStore: SessionStore;
  session: SessionState | undefined;
  device: SessionState['device'];
  snapshotScope: string | undefined;
}) {
  const { req, sessionName, logPath, sessionStore, session, device, snapshotScope } = params;
  return createAgentDevice({
    backend: createDaemonSnapshotBackend({
      req,
      logPath,
      session,
      device,
      snapshotScope,
    }),
    ...createDaemonRuntimePolicy('snapshot'),
    sessions: createDaemonRuntimeSessionStore({
      sessionName,
      getSession: () => sessionStore.get(sessionName),
      recordOptions: { includeSnapshot: true },
      setRecord: (record) => {
        const snapshotRecord = assertSnapshotSessionRecord(record);
        const current = sessionStore.get(sessionName);
        sessionStore.set(
          sessionName,
          buildNextSnapshotSession({
            current,
            sessionName,
            device,
            record: snapshotRecord,
            refScopedSnapshot: isRefScopedSnapshot(req),
          }),
        );
      },
    }),
  });
}

function buildNextSnapshotSession(params: {
  current: SessionState | undefined;
  sessionName: string;
  device: SessionState['device'];
  record: CommandSessionRecord & { snapshot: NonNullable<CommandSessionRecord['snapshot']> };
  refScopedSnapshot: boolean;
}): SessionState {
  const { current, sessionName, device, record, refScopedSnapshot } = params;
  const keepCurrentSnapshot = shouldKeepCurrentSnapshot(current, record, refScopedSnapshot);
  const snapshot = keepCurrentSnapshot ? current.snapshot : record.snapshot;
  const nextSession = buildSnapshotSession({
    session: current,
    sessionName,
    device,
    snapshot,
    appBundleId: record.appBundleId,
  });
  nextSession.snapshotScopeSource = resolveNextSnapshotScopeSource({
    current,
    keepCurrentSnapshot,
    refScopedSnapshot,
  });
  if (record.appName) nextSession.appName = record.appName;
  return nextSession;
}

function isRefScopedSnapshot(req: DaemonRequest): boolean {
  return req.flags?.snapshotScope?.trim().startsWith('@') === true;
}

function shouldKeepCurrentSnapshot(
  current: SessionState | undefined,
  record: CommandSessionRecord,
  refScopedSnapshot: boolean,
): current is SessionState & { snapshot: NonNullable<SessionState['snapshot']> } {
  return (
    refScopedSnapshot && record.snapshot?.nodes.length === 0 && current?.snapshot !== undefined
  );
}

function resolveNextSnapshotScopeSource(params: {
  current: SessionState | undefined;
  keepCurrentSnapshot: boolean;
  refScopedSnapshot: boolean;
}): SessionState['snapshotScopeSource'] {
  const { current, keepCurrentSnapshot, refScopedSnapshot } = params;
  if (!refScopedSnapshot) return undefined;
  if (keepCurrentSnapshot) return current?.snapshotScopeSource;
  return current?.snapshotScopeSource ?? current?.snapshot;
}

function createDaemonSnapshotBackend(params: {
  req: DaemonRequest;
  logPath: string;
  session: SessionState | undefined;
  device: SessionState['device'];
  snapshotScope: string | undefined;
}): AgentDeviceBackend {
  const { req, logPath, session, device, snapshotScope } = params;
  return {
    platform: device.platform,
    captureSnapshot: async (_context, options): Promise<BackendSnapshotResult> => {
      const capture = await captureSnapshot({
        device,
        session,
        flags: req.flags,
        outPath: options?.outPath ?? req.flags?.out,
        logPath,
        snapshotScope,
      });
      return {
        snapshot: capture.snapshot,
        analysis: capture.analysis,
        androidSnapshot: capture.androidSnapshot,
        freshness: capture.freshness,
        appName: session?.appBundleId ? (session.appName ?? session.appBundleId) : undefined,
        appBundleId: session?.appBundleId,
      };
    },
  };
}

function recordSnapshotRuntimeAction(params: {
  req: DaemonRequest;
  sessionName: string;
  sessionStore: SessionStore;
  result: SnapshotRuntimeRecord;
}): void {
  const session = params.sessionStore.get(params.sessionName);
  if (!session) return;
  params.sessionStore.recordAction(session, {
    command: params.req.command,
    positionals: params.req.positionals ?? [],
    flags: params.req.flags ?? {},
    result: toRecordedSnapshotRuntimeResult(params.result),
  });
}

function assertSnapshotSessionRecord(
  record: CommandSessionRecord,
): CommandSessionRecord & { snapshot: NonNullable<CommandSessionRecord['snapshot']> } {
  if (!record.snapshot) {
    throw new AppError('UNKNOWN', 'snapshot runtime did not produce session state');
  }
  return record as CommandSessionRecord & {
    snapshot: NonNullable<CommandSessionRecord['snapshot']>;
  };
}

function toRecordedSnapshotRuntimeResult(record: SnapshotRuntimeRecord): Record<string, unknown> {
  if (record.kind === 'snapshot') {
    return { nodes: record.nodes, truncated: record.truncated };
  }
  if (record.kind === 'a11y-lint') {
    return { findings: record.findings, summary: record.summary };
  }
  if (record.kind === 'voiceover') {
    return { utterances: record.utterances, divergences: record.divergences };
  }
  if (record.kind === 'a11y-report') {
    return {
      lintFindings: record.lintFindings,
      auditSupported: record.auditSupported,
      auditIssues: record.auditIssues,
    };
  }
  return {
    mode: record.mode,
    baselineInitialized: record.baselineInitialized,
    summary: record.summary,
  };
}
