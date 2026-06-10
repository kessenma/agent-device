import XCTest

// MARK: - Accessibility audit (public XCUIApplication.performAccessibilityAudit, iOS 17+)
//
// Unlike the snapshot enrichment (which reads private attributes via KVC), this wraps a fully
// public API. Below iOS 17 the command still succeeds and reports `auditSupported: false` so the
// TS layer can fall back to the static lint.

/// One issue from `XCUIAccessibilityAuditIssue`, flattened for the wire. Element attributes are
/// best-effort: the audit element may no longer resolve by the time we read it.
struct AccessibilityAuditIssuePayload: Codable {
  let auditType: String
  let compactDescription: String
  let detailedDescription: String?
  let elementType: String?
  let elementLabel: String?
  let elementIdentifier: String?
  let elementFrame: SnapshotRect?
}

extension RunnerTests {
  func executeAccessibilityAudit(app: XCUIApplication, command: Command) -> Response {
    #if os(iOS)
      guard #available(iOS 17.0, *) else {
        return Response(
          ok: true,
          data: DataPayload(
            message: "accessibility audit requires iOS 17 or later",
            auditSupported: false
          )
        )
      }
      let auditTypes: XCUIAccessibilityAuditType
      switch resolveAuditTypes(command.auditTypes) {
      case .resolved(let resolved):
        auditTypes = resolved
      case .invalid(let message):
        return Response(ok: false, error: ErrorPayload(message: message))
      }
      var issues: [AccessibilityAuditIssuePayload] = []
      do {
        // Returning true marks every issue as "handled" so collecting them does not record an
        // XCTest failure against the runner itself.
        try app.performAccessibilityAudit(for: auditTypes) { issue in
          issues.append(self.makeAuditIssuePayload(issue))
          return true
        }
      } catch {
        return Response(
          ok: false,
          error: ErrorPayload(
            message: "accessibility audit failed: \(error.localizedDescription)",
            hint: "The audit needs the target app frontmost; relaunch the app and retry."
          )
        )
      }
      return Response(ok: true, data: DataPayload(auditSupported: true, auditIssues: issues))
    #else
      return Response(
        ok: true,
        data: DataPayload(
          message: "accessibility audit is only available on iOS",
          auditSupported: false
        )
      )
    #endif
  }
}

#if os(iOS)
  @available(iOS 17.0, *)
  enum AuditTypeResolution {
    case resolved(XCUIAccessibilityAuditType)
    case invalid(String)
  }

  @available(iOS 17.0, *)
  extension RunnerTests {
    /// Wire names accepted in `Command.auditTypes`. Kept in sync with the TS `AUDIT_TYPE_NAMES`.
    private static let auditTypesByName: [(name: String, type: XCUIAccessibilityAuditType)] = [
      ("contrast", .contrast),
      ("element-detection", .elementDetection),
      ("hit-region", .hitRegion),
      ("sufficient-element-description", .sufficientElementDescription),
      ("dynamic-type", .dynamicType),
      ("text-clipped", .textClipped),
      ("trait", .trait),
    ]

    fileprivate func resolveAuditTypes(_ names: [String]?) -> AuditTypeResolution {
      guard let names, !names.isEmpty else { return .resolved(.all) }
      var resolved: XCUIAccessibilityAuditType = []
      for name in names {
        let normalized = name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if normalized == "all" {
          resolved.formUnion(.all)
          continue
        }
        guard let match = Self.auditTypesByName.first(where: { $0.name == normalized }) else {
          let valid = (Self.auditTypesByName.map { $0.name } + ["all"]).joined(separator: ", ")
          return .invalid("unknown audit type '\(name)' — valid types: \(valid)")
        }
        resolved.formUnion(match.type)
      }
      return .resolved(resolved)
    }

    fileprivate func makeAuditIssuePayload(
      _ issue: XCUIAccessibilityAuditIssue
    ) -> AccessibilityAuditIssuePayload {
      var elementType: String? = nil
      var elementLabel: String? = nil
      var elementIdentifier: String? = nil
      var elementFrame: SnapshotRect? = nil
      if let element = issue.element {
        // Attribute reads can raise if the audited element no longer resolves; degrade to nil.
        _ = RunnerObjCExceptionCatcher.catchException({
          elementType = self.elementTypeName(element.elementType)
          elementLabel = element.label.isEmpty ? nil : element.label
          elementIdentifier = element.identifier.isEmpty ? nil : element.identifier
          let frame = element.frame
          if frame.width > 0 || frame.height > 0 {
            elementFrame = SnapshotRect(
              x: frame.origin.x,
              y: frame.origin.y,
              width: frame.width,
              height: frame.height
            )
          }
        })
      }
      return AccessibilityAuditIssuePayload(
        auditType: Self.auditTypeName(issue.auditType),
        compactDescription: issue.compactDescription,
        detailedDescription: issue.detailedDescription.isEmpty ? nil : issue.detailedDescription,
        elementType: elementType,
        elementLabel: elementLabel,
        elementIdentifier: elementIdentifier,
        elementFrame: elementFrame
      )
    }

    private static func auditTypeName(_ type: XCUIAccessibilityAuditType) -> String {
      let matches = auditTypesByName.filter { type.contains($0.type) }.map { $0.name }
      if matches.isEmpty { return "unknown" }
      return matches.joined(separator: "+")
    }
  }
#endif
