// `a11y-audit` — Apple's built-in accessibility audit, via the iOS runner's
// `performAccessibilityAudit` wrapper (public API, iOS 17+). Unlike `a11y-lint` (pure TS over the
// snapshot), this needs the runner, so it dispatches directly like `alert` does. Below iOS 17 the
// runner reports `auditSupported: false` and we surface that with a pointer at the lint fallback.

import { isCommandSupportedOnDevice } from '../../core/capabilities.ts';
import { runIosRunnerCommand } from '../../platforms/ios/runner-client.ts';
import type { DaemonRequest, DaemonResponse, SessionState } from '../types.ts';
import { SessionStore } from '../session-store.ts';
import { recordIfSession } from './snapshot-session.ts';
import { errorResponse } from './response.ts';

export type AccessibilityAuditIssue = {
  auditType: string;
  compactDescription: string;
  detailedDescription?: string;
  elementType?: string;
  elementLabel?: string;
  elementIdentifier?: string;
  elementFrame?: { x: number; y: number; width: number; height: number };
};

/** Wire names accepted as positionals; kept in sync with the Swift `auditTypesByName` table. */
export const AUDIT_TYPE_NAMES = [
  'contrast',
  'element-detection',
  'hit-region',
  'sufficient-element-description',
  'dynamic-type',
  'text-clipped',
  'trait',
  'all',
] as const;

type HandleAuditCommandParams = {
  req: DaemonRequest;
  logPath: string;
  sessionStore: SessionStore;
  session: SessionState | undefined;
  device: SessionState['device'];
};

export async function handleAccessibilityAuditCommand(
  params: HandleAuditCommandParams,
): Promise<DaemonResponse> {
  const { req, logPath, session, device } = params;
  if (!isCommandSupportedOnDevice('a11y-audit', device)) {
    return errorResponse(
      'UNSUPPORTED_OPERATION',
      'a11y-audit uses Apple’s XCUITest audit API and is only available on iOS. Use a11y-lint for the platform-independent static checks.',
    );
  }
  if (!session?.appBundleId) {
    return errorResponse(
      'SESSION_NOT_FOUND',
      `iOS a11y-audit requires an active app session on the target device. Run open first (for example: open --session ${session?.name ?? 'sim'} --platform ios --device "<name>" <app>).`,
    );
  }
  const auditTypes = (req.positionals ?? []).map((value) => value.trim()).filter(Boolean);
  const unknown = auditTypes.filter(
    (value) => !AUDIT_TYPE_NAMES.includes(value as (typeof AUDIT_TYPE_NAMES)[number]),
  );
  if (unknown.length > 0) {
    return errorResponse(
      'INVALID_ARGS',
      `unknown audit type(s): ${unknown.join(', ')} — valid types: ${AUDIT_TYPE_NAMES.join(', ')}`,
    );
  }
  const result = (await runIosRunnerCommand(
    device,
    {
      command: 'accessibilityAudit',
      appBundleId: session.appBundleId,
      ...(auditTypes.length > 0 ? { auditTypes } : {}),
    },
    {
      verbose: req.flags?.verbose,
      logPath,
      traceLogPath: session?.trace?.outPath,
      requestId: req.meta?.requestId,
    },
  )) as { auditSupported?: boolean; auditIssues?: AccessibilityAuditIssue[]; message?: string };

  const issues = result.auditIssues ?? [];
  const data: Record<string, unknown> = {
    supported: result.auditSupported === true,
    issues,
    issueCount: issues.length,
    ...(auditTypes.length > 0 ? { auditTypes } : {}),
    ...(result.auditSupported !== true
      ? {
          message: result.message ?? 'accessibility audit requires iOS 17 or later',
          hint: 'Run a11y-lint for static checks that work on any iOS version.',
        }
      : {}),
    appBundleId: session.appBundleId,
  };
  recordIfSession(params.sessionStore, session, req, {
    supported: data.supported,
    issueCount: issues.length,
  });
  return { ok: true, data };
}
