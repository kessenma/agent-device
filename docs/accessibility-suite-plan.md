# Accessibility Suite — Implementation Plan (iOS / VoiceOver)

> Status: **Phases 0–4b implemented** (see §12, §12a–§12c); **Phase 5 deliberately deferred**
> (see §12d). Scope: **iOS + Xcode only** for now (Android is a deliberate follow-up, not addressed
> here). Goal: turn `agent-device` from a tool that *reads the accessibility tree* into one that
> *develops and tests VoiceOver accessibility*.
>
> Live on-simulator verification is **deferred to one batched run at the end** — see the
> **Simulator testing plan (§13)**, now extended with Phase 2–4 checks.

## 0. Premise & what already exists

The iOS runner is an **XCUITest target** (`ios-runner/AgentDeviceRunner/…UITests/`) running in-process
against the app under test. Its snapshot already extracts accessibility data per element and ships
it up to the TS layer:

- Swift node model: `SnapshotNode` — [RunnerTests+Models.swift:287](../ios-runner/AgentDeviceRunner/AgentDeviceRunnerUITests/RunnerTests+Models.swift#L287)
  (`label, identifier, value, rect, enabled, focused, selected, hittable, …`)
- Node construction: `evaluateSnapshot` / `makeSnapshotNode` — [RunnerTests+Snapshot.swift:728](../ios-runner/AgentDeviceRunner/AgentDeviceRunnerUITests/RunnerTests+Snapshot.swift#L728)
- TS mirror: `RawSnapshotNode` — [src/utils/snapshot.ts:28](../src/utils/snapshot.ts#L28)
- Text rendering: `buildSnapshotDisplayLines` / `formatSnapshotLine` / `buildLineMetadata` — [src/utils/snapshot-lines.ts](../src/utils/snapshot-lines.ts)
- Diff: `snapshotNodeToComparableLine` — [src/utils/snapshot-diff.ts:34](../src/utils/snapshot-diff.ts#L34)
- Assertions (`is` command) predicates — [src/utils/selector-is-predicates.ts:12](../src/utils/selector-is-predicates.ts#L12)
  (`visible | hidden | exists | editable | selected | text`)
- Replay `.ad` parsing — [src/replay/script.ts:187](../src/replay/script.ts#L187)

**Precedent that de-risks the hard part:** the runner already reaches *private* accessibility
attributes via KVC where the public `XCUIElementSnapshot` API falls short — it reads `hasFocus`
with `(snapshot as! NSObject).value(forKey: "hasFocus")` at
[RunnerTests+Snapshot.swift:1072](../ios-runner/AgentDeviceRunner/AgentDeviceRunnerUITests/RunnerTests+Snapshot.swift#L1072).
The same mechanism is how we get `accessibilityHint` and traits.

### What's missing today (the gap this suite closes)
1. No `accessibilityHint`, no **traits** (button/header/link/adjustable/selected/dimmed…), no
   `isAccessibilityElement` flag → we can't reconstruct what VoiceOver *says*.
2. No composed **spoken utterance** (label + value + trait + state + hint, in VoiceOver order).
3. No **reading/navigation order** view (what swipe-right traverses).
4. No **audit** (missing labels, contrast, hit-target size, clipped text).
5. No **a11y assertions** for CI / `.ad` replay.
6. No way to exercise the app under **Dynamic Type / contrast / reduce-motion** conditions.

---

## 1. Foundation — node data enrichment

Everything else builds on this. Add accessibility fields to the captured node.

### Swift (runner)
- Extend `SnapshotEvaluation` (struct at [RunnerTests+Snapshot.swift:38](../ios-runner/AgentDeviceRunner/AgentDeviceRunnerUITests/RunnerTests+Snapshot.swift#L38))
  and `SnapshotNode` ([RunnerTests+Models.swift:287](../ios-runner/AgentDeviceRunner/AgentDeviceRunnerUITests/RunnerTests+Models.swift#L287)) with:
  - `hint: String?` — `accessibilityHint`
  - `traits: [String]?` — decoded `UIAccessibilityTraits` bitmask → names
  - `isAccessibilityElement: Bool?`
  - `spokenDescription: String?` — composed utterance (see §2)
- Populate in `evaluateSnapshot` ([:728](../ios-runner/AgentDeviceRunner/AgentDeviceRunnerUITests/RunnerTests+Snapshot.swift#L728)).
  Source values from `XCUIElementSnapshot` via the **existing KVC pattern** (`value(forKey: "traits")`,
  `value(forKey: "accessibilityHint")`); feature-detect each key and fall back to `nil`.
- Trait decoding: map `UIAccessibilityTraits` bits → `["button","header","link","selected",
  "notEnabled","adjustable","image","staticText","searchField","summaryElement",…]`. New small
  Swift helper file `RunnerTests+Accessibility.swift`.

### TypeScript (mirror + display)
- Add the same optional fields to `RawSnapshotNode` — [src/utils/snapshot.ts:28](../src/utils/snapshot.ts#L28).
- Render them: extend `buildLineMetadata` — [src/utils/snapshot-lines.ts:191](../src/utils/snapshot-lines.ts#L191)
  (e.g. `[traits: button,selected]`, `[hint: "Activates…"]`, `[not-a11y]`), gated behind a
  presentation flag so default snapshots stay compact.
- Include the new fields in diff comparison — [src/utils/snapshot-diff.ts:34](../src/utils/snapshot-diff.ts#L34)
  so a11y regressions (a label that disappears, a trait that changes) show up in `diff`.

**Risk:** traits/hint via KVC are undocumented and can shift across iOS versions. Mitigation:
feature-detect per key, never crash on absence, unit-test the trait decoder, and prefer the
**public audit API** (§4) wherever it can answer the same question.

---

## 2. VoiceOver utterance preview

Compose the approximate phrase VoiceOver announces, in its real ordering:
`label`, then `value`, then trait/role word ("button", "heading"), then state ("selected",
"dimmed" when disabled), then (after a pause) `hint`.

- Composition helper in Swift (preferred — has all raw inputs) writing `spokenDescription`, OR in TS
  from the enriched fields. Recommend **TS** so the rules are unit-testable without a device:
  new `src/utils/voiceover-utterance.ts`, consumed by presentation.
- New read command **`voiceover`** (alias `speech`): outputs the ordered list of utterances for the
  current screen — "what you'd hear swiping through." Reuses the snapshot capture path.

**Honesty note to bake into docs/output:** this is a faithful *approximation*, not the literal TTS
string from Apple's speech engine. Good enough to catch missing/garbled/duplicated announcements;
not a substitute for listening with real VoiceOver.

---

## 3. Reading / navigation order

What VoiceOver focuses as you swipe right. Approximate by honoring accessibility-container order
where present, else geometric order (top→bottom, then leading→trailing; mirror for RTL).

- TS helper `src/utils/voiceover-order.ts` computing an ordering over enriched nodes.
- Surface either as an `--order` mode of `voiceover`, or a dedicated `voiceover-order` view.
- Flag **divergence** between reading order and visual order (a common, high-value bug class).

**Limitation:** XCUITest can't drive the real VoiceOver cursor, so this is computed, not observed.
Label it as such.

---

## 4. Accessibility audit (Apple's built-in checks)

Wrap `XCUIApplication.performAccessibilityAudit(for:_:)` — **iOS 17+**, fully public API.
Covers: contrast, dynamic-type support, element detection, hit-region size (<44pt),
sufficient element description (missing labels), clipped text, trait misuse.

- New runner command `accessibility-audit`. Returns issues: `{ auditType, compactDescription,
  detailedDescription, element ref + frame }` from `XCUIAccessibilityAuditIssue`.
- Deployment target is **iOS 15.6** ([project.pbxproj:258](../ios-runner/AgentDeviceRunner/AgentDeviceRunner.xcodeproj/project.pbxproj#L258)),
  so guard with `if #available(iOS 17, *)`; below 17 return a structured
  "unavailable — requires iOS 17" and fall back to the §5 lint.
- Options: select audit types, supply an ignore-list of known/accepted issues.

This is the **most robust** feature (no private APIs) and the highest signal for "is my app
accessible" — recommend prioritizing it alongside the lint.

---

## 5. Static a11y lint (no device round-trip beyond the snapshot)

Pure-TS heuristics over the (enriched) snapshot — works even on iOS <17 and in CI without the audit:

- Interactive/hittable element with **no label/value/identifier** → unlabeled control.
- **Tap target < 44×44pt** (from `rect`).
- Label that **embeds the role** ("Save button" → VoiceOver double-speaks "Save button, button").
- **Image** with no label; **duplicate/ambiguous** adjacent labels.
- Hittable element that is **not an accessibility element** (interactive but invisible to VoiceOver).

- New module `src/commands/accessibility-lint.ts`; output structured findings (`ref`, severity,
  rule, suggested fix). Surface via an `a11y-lint` command and fold into the §8 report.

---

## 6. Assertions for CI / `.ad` replay

Make a11y gate-able in replay scripts and automated checks. Extend the existing `is` predicate set
([selector-is-predicates.ts:12](../src/utils/selector-is-predicates.ts#L12)):

- `is accessible <selector>` — element is an accessibility element **with** a non-empty label.
- `is labeled <selector> "<expected>"` — label/utterance matches.
- New replay verb (e.g. `audit`) that **fails the run** if audit/lint finds issues, so
  `.ad` scripts double as a11y regression gates — parse in [src/replay/script.ts:187](../src/replay/script.ts#L187).

Touch points to add a predicate: enum + `isSupportedPredicate` + `evaluateIsPredicate`
([selector-is-predicates.ts](../src/utils/selector-is-predicates.ts)),
CLI grammar ([src/commands/cli-grammar/selectors.ts](../src/commands/cli-grammar/selectors.ts)),
daemon dispatch (`dispatchIsViaRuntime`, [src/daemon/selector-runtime.ts](../src/daemon/selector-runtime.ts)).

---

## 7. Accessibility conditions matrix

Exercise the app the way real users configure it. The argent rules permit `xcrun simctl` for
device options the MCP tools don't cover.

- New command `accessibility-setting <name> <value>`: Dynamic Type size, bold text, increase
  contrast, reduce motion, reduce transparency (via `simctl`/defaults on the booted sim).
- Batch helper: capture snapshot/screenshot across a **Dynamic Type matrix** (e.g. default → AX5)
  to catch layout that breaks at the largest sizes. Pairs with the existing diff.

---

## 7a. Localization & language switching (VoiceOver in another language)

VoiceOver narrates in the language set by `AppleLanguages`, so switching language is part of the
accessibility surface, not separate from it: it lets us verify Spanish/RTL/etc. announcements,
catch untranslated labels, and exercise mirrored RTL layout. Two complementary approaches — ship
both.

### Approach A — per-app locale override (the real "hot swap", recommended)
iOS apps read `-AppleLanguages` and `-AppleLocale` from the launch-argument domain. The iOS launch
path **already forwards launch args** to `simctl launch <udid> <bundleId> …`
([src/platforms/ios/apps.ts:251](../src/platforms/ios/apps.ts#L251); options accepted at
[:177](../src/platforms/ios/apps.ts#L177), simulator launch-arg build at
[:1110](../src/platforms/ios/apps.ts#L1110)), and `--launch-args` is already a public flag. So this
works **today**:

```
agent-device launch <app> --launch-args -AppleLanguages "(es)" -AppleLocale "es_ES"
```

- **Behavior:** instant, scoped to the app under test, survives relaunch, no reboot, system
  untouched. This is the canonical localization-testing technique (fastlane snapshot uses it).
- **The enhancement (ergonomics):** add a `--language <code>` / `--locale <id>` convenience flag on
  `launch`/`open` (and `restart-app`) that **synthesizes** the `-AppleLanguages "(<code>)"
  -AppleLocale "<id>"` args, so users don't hand-write the plist-array literal. Lets you flip
  languages mid-session by relaunching = the "hot swap" UX.
- **Insertion points:** CLI grammar for the launch/open command
  ([src/commands/cli-grammar/](../src/commands/cli-grammar/)); synthesize args into `launchArgs` in
  the launch options ([apps.ts:177](../src/platforms/ios/apps.ts#L177)); client-types option for the
  flag; thread through `restart-app`. No runner/Swift change.
- **Note:** the macOS path explicitly rejects launch args
  ([apps.ts:185](../src/platforms/ios/apps.ts#L185)) and `simctl openurl` ignores them
  ([apps.ts:76](../src/platforms/ios/apps.ts#L76)) — keep the flag iOS-simulator-scoped and emit a
  clear error elsewhere.

### Approach B — system-wide language (whole simulator UI, Settings, system dialogs)
When the *system* must be localized (system permission prompts, share sheets, Settings app,
keyboard), override the device globals and reboot.

- **Mechanism:** write `AppleLanguages`/`AppleLocale` to the device's `.GlobalPreferences.plist`
  (via `simctl spawn <udid> defaults write …`), then **reboot** the simulator (`simctl shutdown` +
  boot). **Not truly "hot"** — the reboot drops the runner/Metro connection, so the command must
  re-establish the session after.
- **Where it fits:** the existing `settings` command family — add `setting: 'language'` to
  `SettingsUpdateOptions` ([src/client-types.ts](../src/client-types.ts)), handled in
  [src/daemon/handlers/snapshot-settings.ts](../src/daemon/handlers/snapshot-settings.ts). Mirrors
  how `appearance`/`location` already work, plus a reboot-and-reconnect step.

### Accessibility tie-in
Pairs with §7 (conditions matrix): language is just another axis of the same regression sweep.
Combined with the utterance preview (§2): relaunch in `es` → capture VoiceOver utterances → assert
Spanish labels read correctly and no English strings leak through. RTL (`-AppleLanguages "(ar)"`)
additionally exercises mirrored layout — a classic a11y break.

### Caveats
- Per-app override only helps if the app **bundles that localization**; otherwise it falls back
  (expected).
- `AppleLanguages` takes a plist-array literal: `(es)` or `(es, en)` — quoting matters.
- System-wide route requires a reboot and session re-establishment; warn the user.

---

## 8. Reporting / evidence

Fits the existing "capture evidence" model.

- `a11y-report` command combining audit (§4) + lint (§5) + utterance dump (§2) into one artifact
  (JSON + human-readable), written through the existing artifacts path.
- Because §1 adds the fields to diff, regressions are visible in ordinary `snapshot diff` too.

---

## 9. Plumbing checklist (per new command)

Every new command threads these layers (validated against the `snapshot` command):

1. **Swift runner** — add `CommandType` case + `traits` classification + handler in
   `executeOnMain` ([RunnerTests+CommandExecution.swift](../ios-runner/AgentDeviceRunner/AgentDeviceRunnerUITests/RunnerTests+CommandExecution.swift));
   response payload in [RunnerTests+Models.swift](../ios-runner/AgentDeviceRunner/AgentDeviceRunnerUITests/RunnerTests+Models.swift).
2. **Runner contract** — add to `RunnerCommand` union + `isReadOnlyRunnerCommand` —
   [src/platforms/ios/runner-contract.ts:14](../src/platforms/ios/runner-contract.ts#L14).
3. **Command catalog** — `PUBLIC_COMMANDS` (+ `BATCH_COMMAND_NAMES` if batchable) — `src/command-catalog.ts`.
4. **Description** — `src/commands/command-descriptions.ts`.
5. **CLI grammar** — reader + daemon writer in `src/commands/cli-grammar/*` (+ registry).
6. **Client types** — options/result types + client interface methods — `src/client-types.ts`.
7. **Daemon registry** — descriptor + route — `src/daemon/daemon-command-registry.ts`.
8. **Handler** — implement under `src/daemon/handlers/*` (snapshot route fits read commands).
9. **MCP exposure** — ensure the command registers as an MCP tool (check
   `scripts/sync-mcp-metadata.mjs` / tool-provider) so agents can call it.
10. **Tests** — the repo is test-heavy; add `__tests__` coverage at each TS layer and Swift unit
    tests for the trait decoder / utterance composer.

---

## 10. Suggested phasing

| Phase | Deliverable | Native build? | Status |
|------|-------------|---------------|-------|
| **0** | Node enrichment: `hint`, `traits`, `isAccessibilityElement` (§1) | Yes | ✅ delivered (§12) |
| **1** | Static lint (§5) + `is accessible` / assertions (§6) | No (uses §0) | ✅ delivered (§12) |
| **2** | VoiceOver utterance preview (§2) + reading order (§3) | No (uses §0) | ✅ delivered (§12a) — `voiceover` |
| **3** | `accessibility-audit` via `performAccessibilityAudit` (§4) | Yes | ✅ delivered (§12b) — `a11y-audit` |
| **4** | Conditions matrix (§7) + `a11y-report` (§8) | Partial | ✅ delivered (§12c) |
| **4a** | Per-app language flag `--language`/`--locale` (§7a-A) | No | ✅ delivered (§12c) |
| **4b** | System-wide `settings language` w/ reboot (§7a-B) | No | ✅ delivered (§12c) |
| **5** | VoiceOver-style navigation gestures (optional) | Yes | ⏸ deferred (§12d) |

> Localization note: Phase **4a** is a small, high-value standalone win (no Swift build, no iOS 17
> dependency) and can be pulled forward independently of the rest — the per-app launch-args path
> already exists, this just adds the friendly flag.

Recommended start: **Phase 0 → Phase 1** (immediate CI value, no OS-version gating), then **Phase 3**
(public-API audit, highest signal), then the utterance/order work.

## 11. Key risks (carry forward)
- **Private KVC** for traits/hint: feature-detect, fall back, unit-test, prefer the public audit.
- **Spoken string is an approximation**, not Apple TTS — document in output and README.
- **`performAccessibilityAudit` is iOS 17+** vs runner's iOS 15.6 floor — `@available` guard + fallback.
- **Simulator VoiceOver toggling** is limited; the conditions matrix targets Dynamic Type/contrast/
  motion (reliably settable) rather than turning on the live screen reader.
- **Language switching**: per-app override only applies if the app bundles the localization;
  system-wide change needs a simulator reboot + session re-establishment (not truly "hot").

---

## 12. Implementation status — Phase 0 + Phase 1 (delivered)

Implemented on branch `feat/accessibility-suite-phase0-1`. CI-ready, no iOS-17 dependency, **no new
Swift `CommandType`** (Phase 0 enriches the existing snapshot; Phase 1's lint reuses the snapshot
capture path and the assertions extend the existing `is` predicate set).

### Phase 0 — node enrichment ✅
- **Swift runner** emits `hint`, `traits` (raw `UIAccessibilityTraits` bitmask), `isAccessibilityElement`
  on `SnapshotNode`, read via feature-detected KVC helpers (`snapshotHint` / `snapshotTraitsRaw` /
  `snapshotIsAccessibilityElement`) that mirror the existing `snapshotHasFocus` precedent and wrap
  every read in `RunnerObjCExceptionCatcher` (unknown key → `nil`, never crashes).
- Threaded through **all 8 `SnapshotNode` construction sites** — notably `applyHiddenContentHints`,
  which rebuilds the whole node list and would otherwise have wiped the enrichment. Element-based /
  synthetic / fixture sites pass `nil` (best-effort).
- **TS**: optional fields on `RawSnapshotNode`; a pure, unit-tested **decoder** in
  `src/utils/accessibility-traits.ts` (decode happens in TS, *not* Swift — there is no Swift unit-test
  target, and a raw-bitmask wire format is trivially testable). Rendering (`[traits: …]`,
  `[hint: "…"]`, `[not-a11y]`) is gated behind the existing `summarizeTextSurfaces` presentation flag;
  a deterministic a11y signature is folded into `snapshotNodeToComparableLine` so a11y regressions show
  up in `diff`.

### Phase 1a — `a11y-lint` command ✅
- Pure-TS rules in `src/utils/accessibility-lint.ts`: `unlabeled-control` (error),
  `small-touch-target` (<44pt, warn), `role-in-label` (double-speak, warn), `unlabeled-image` (warn,
  only when exposed), `hittable-not-accessible` (error), `ambiguous-label` (info). Findings carry
  `{ ref, rule, severity, message, suggestion?, role, label? }` + a severity `summary`.
- Wired through every layer modeled on `diff`: catalog, capability matrix (`ALL_DEVICE`, degrades off
  iOS), CLI grammar reader/writer, client method `capture.a11yLint`, client metadata + executable
  contract, CLI output formatter, daemon snapshot route + handler, and
  `dispatchAccessibilityLintViaRuntime` (reuses `runtime.capture.snapshot`, then lints).

### Phase 1b — `is accessible` / `is labeled` ✅
- Added to the single `evaluateIsPredicate` source of truth (covers both the runtime and direct-iOS
  paths). `accessible` = non-empty accessibility label **and** `isAccessibilityElement !== false`;
  `labeled "<expected>"` = value-bearing match against the accessibility label (label→value fallback).
- Grammar (`readIsOptionsFromPositionals`, `isPositionals`, `splitIsSelectorArgs`), daemon dispatch
  (`dispatchIsViaRuntime`, both error messages, `isValuePredicate` helper), client `IsOptions` union,
  and the `isFields` metadata enum all updated.

### Verified (automated, no device)
`pnpm typecheck` ✅ · `pnpm lint` ✅ · `pnpm test:unit` ✅ (2197 pass, incl. 42 new across 6 files) ·
`pnpm check:mcp-metadata` ✅ · `pnpm build` ✅ · **`pnpm build:xcuitest:ios` ✅ (native runner compiles
under Xcode 26).**

### Deliberate deviations / limitations
- Trait decode lives in **TS**, not Swift (testability — see above).
- The lightweight **direct-iOS selector query node is not enriched**, so `is accessible` / `is labeled`
  intentionally route through the full enriched snapshot rather than the direct fast-path.
- `a11y-lint` capability is `ALL_DEVICE` (matches `snapshot`/`is`); off-iOS it runs but the
  iOS-only fields (traits / `isAccessibilityElement`) are absent, so those rules simply don't fire.

### Not yet verified
**On-simulator runtime behavior** — specifically whether the KVC keys (`traits`,
`accessibilityHint`, `isAccessibilityElement`) resolve to real values against a running app. Mitigated
by reusing the proven `hasFocus` mechanism + graceful `nil` fallback, but confirm via §13.

---

## 12a. Implementation status — Phase 2 (delivered)

### `voiceover` command (utterance preview §2 + reading order §3) ✅
- **Pure-TS utils** (no Swift change): `src/utils/voiceover-utterance.ts` composes the approximate
  utterance in VoiceOver's real ordering — `Selected` prefix, label, value (when distinct), trait
  role word(s) (an image button announces both `button, image`; `header` → "heading",
  `searchField` → "search field"), `dimmed` for `notEnabled`/disabled, and the hint after a
  sentence-break "pause". Falls back to element-type role words (`text field`, `switch button`,
  `adjustable`, …) when no role-ish traits are present (Android / older iOS).
- `src/utils/voiceover-order.ts` computes the reading order: the snapshot node array is already in
  accessibility-container (tree) order, so reading order = document order filtered to "speakable"
  nodes (`isAccessibilityElement !== false`, non-empty utterance, system scroll indicators
  skipped). **Divergence detection**: flags adjacent pairs where the next focused element sits
  entirely *above* the previous one — reading jumps visually backwards (the multi-column /
  misordered-container bug class).
- **Wiring** mirrors `a11y-lint` exactly (catalog `voiceover`, ALL_DEVICE capability, grammar
  reader/writer, `client.capture.voiceOver`, contract + metadata, CLI formatter with numbered
  utterances + divergence section, daemon snapshot route via
  `dispatchVoiceOverPreviewViaRuntime` reusing `runtime.capture.snapshot`).

### Deliberate deviations (Phase 2)
- **No `speech` alias** — the command registry has no alias mechanism; one canonical name keeps
  catalog/MCP metadata one-to-one.
- **No `--order` flag** — the default output *is* the reading order, and divergences are always
  computed and appended when present; a separate mode added no information.
- Capability is **ALL_DEVICE** (matches `a11y-lint`): off-iOS the trait role words simply don't
  appear; label/value/role fallback still produces a useful TalkBack-ish preview.
- Output and docs label the result a **computed approximation**, per §2/§3 honesty notes.

---

## 12b. Implementation status — Phase 3 (delivered)

### `a11y-audit` command (Apple `performAccessibilityAudit`, iOS 17+) ✅
- **Swift runner**: new `CommandType.accessibilityAudit` (classified read-only / non-interaction,
  journal skips response retention like `snapshot`), handler in new
  `RunnerTests+Accessibility.swift`. Wraps the **public**
  `XCUIApplication.performAccessibilityAudit(for:_:)` behind `#available(iOS 17, *)`; the issue
  handler collects every `XCUIAccessibilityAuditIssue` and returns `true` so the audit never fails
  the runner's own XCTest. Issues flatten to `{ auditType, compactDescription,
  detailedDescription, elementType, elementLabel, elementIdentifier, elementFrame }`; element
  attribute reads are wrapped in `RunnerObjCExceptionCatcher` (stale elements degrade to nil).
  Below iOS 17 / off-iOS the command **succeeds** with `auditSupported: false` + message, so the
  TS layer can fall back to the §5 lint.
- Audit-type selection: positionals (`a11y-audit contrast hit-region`), validated against
  `contrast | element-detection | hit-region | sufficient-element-description | dynamic-type |
  text-clipped | trait | all` on **both** sides (TS pre-validates, Swift re-validates).
- **TS**: `accessibilityAudit` added to the runner contract (+ read-only auto-retry), dispatched
  **directly to the runner like `alert`** (new `src/daemon/handlers/snapshot-audit.ts`) — no
  backend/runtime plumbing needed since no snapshot is captured. Capability is **iOS-only**
  (excludes macOS/tvOS) with an `unsupportedHint` pointing at `a11y-lint`.

### Deliberate deviations (Phase 3)
- **Ignore-list option deferred** — `.ad` gating isn't implemented yet (Phase 6 §6 replay verb
  remains roadmap), so accept/suppress lists have no consumer; add alongside the replay verb.
- **No snapshot `@ref` on audit issues** — the audit returns live `XCUIElement`s, not snapshot
  indices; issues carry element type/label/identifier/frame instead. Cross-reference manually via
  `snapshot -i -c`.

---

## 12c. Implementation status — Phase 4 + 4a + 4b (delivered)

### Conditions matrix (§7) — folded into the existing `settings` family ✅
- `settings content-size <category|increment|decrement>` — public `simctl ui … content_size`
  (Dynamic Type), categories validated in the CLI grammar.
- `settings increase-contrast on|off` — public `simctl ui … increase_contrast`.
- `settings reduce-motion|reduce-transparency|bold-text on|off` — **best-effort**
  `simctl spawn … defaults write com.apple.Accessibility <key>` (`ReduceMotionEnabled`,
  `EnhancedBackgroundContrastEnabled`, `EnhancedTextLegibilityEnabled`); these keys are
  undocumented, and apps read them at launch → the result notes that the app under test needs a
  relaunch. Verify live in §13.
- All six are **iOS-simulator-only**; Android returns a structured
  `UNSUPPORTED_OPERATION` ("supported on iOS simulators only"), macOS keeps its existing
  appearance/permission-only guard.

### `a11y-report` (§8) ✅
- New pure util `src/utils/accessibility-report.ts`: `composeAccessibilityReport` (lint §5 +
  VoiceOver preview §2/§3 from **one** snapshot capture + audit §4 result) and
  `renderAccessibilityReportText` (human-readable three-section rendering) — both unit-tested.
- Daemon dispatch (`dispatchAccessibilityReportViaRuntime`) captures the snapshot via the runtime,
  then calls the runner audit **best-effort**: off-iOS / below iOS 17 / audit error → the report
  still ships lint + utterances with `audit.supported: false` + reason.
- `--out <path.json>` writes the JSON artifact **plus a sibling `.txt`** (human-readable) through
  the same `~`/cwd path expansion screenshots use; the CLI prints the rendered report either way.

### Phase 4a — per-app language launch flags ✅
- `open <app> --language <code> [--locale <id>]` synthesizes
  `-AppleLanguages "(<code>)" -AppleLocale <id>` into the existing `launchArgs` path
  (`resolveOpenLaunchArgs` in `src/core/dispatch.ts`). When only `--language` is given the locale
  defaults to the language code. Composable with explicit `--launch-args`.
- **iOS-only**: other platforms get a clear `UNSUPPORTED_OPERATION`; the no-app-target and
  URL-open edge cases error/strip the flags explicitly (the session runtime's secondary
  launch-URL open deletes them, mirroring `launchArgs`).
- `open --relaunch` (this CLI's restart path) inherits the flags for free — the "hot swap" UX.

### Phase 4b — system-wide `settings language` ✅
- `settings language <code> [locale]` writes `AppleLanguages` (plist array) + `AppleLocale` to the
  simulator's `.GlobalPreferences` via `simctl spawn … defaults write`, then **shuts down and
  re-boots** the simulator (not a hot swap, per plan). The response carries
  `{ language, locale?, rebooted: true }` and a message telling the user to re-open the app
  session (runner/Metro connections drop with the reboot).

### Deliberate deviations (Phase 4)
- **No separate `accessibility-setting` command** — the conditions are new cases of the existing
  `settings` family (mirrors how `appearance`/`location` already work; one grammar, one handler).
- **Dynamic Type batch-matrix helper deferred** — the loop is already expressible
  (`settings content-size X` → `snapshot`/`diff`/`screenshot` per size; see §13 check 4c); a
  dedicated batch command can come later if the loop proves common.
- **Session re-establishment after the language reboot is manual** (the command tells you);
  automatic re-open of the previous app session is follow-up work.

---

## 12d. Phase 5 — deliberately deferred

VoiceOver-style navigation gestures (automation sugar over §3) are **not implemented**:
XCUITest cannot drive the real VoiceOver cursor, so "swipe-right to next element" can only be
simulated by tapping computed reading-order targets — which the `voiceover` command already
surfaces with `@ref`s that `press @ref` can drive directly. The native-build cost buys no new
signal beyond Phase 2's computed order. Revisit if Apple exposes screen-reader automation APIs.

---

## 12e. Verified (automated, no device) — Phases 2–4b

`pnpm typecheck` ✅ · `pnpm lint` ✅ · `pnpm test:unit` ✅ (**2226 pass**, +29 new across
`voiceover-utterance`, `voiceover-order`, `accessibility-report`, grammar/output/registry suites) ·
`pnpm check:mcp-metadata` ✅ · `pnpm build` ✅ · `pnpm build:xcuitest:ios` ✅ (Swift audit command
compiles + links under Xcode 26.3).

> ⚠️ **Environment gotcha discovered during verification:** a shell that inherits Xcode
> *build-phase* environment variables (e.g. launched from an Xcode Run Script of another app —
> `PRODUCT_NAME`, `SDKROOT`, iPhoneOS `PLATFORM_*`/search paths) breaks `xcodebuild` and the
> `swiftc`-typecheck unit tests with misleading link errors ("building for iOS-simulator, but
> linking in dylib built for iOS"). Run builds/tests from a clean terminal, or prefix with
> `env -i HOME="$HOME" PATH=…`. This also applies to the §13 simulator run.

### Not yet verified (Phases 2–4b) — confirm via §13
- `voiceover` utterances against a real screen (trait role words depend on the Phase 0 KVC reads).
- `a11y-audit` end-to-end on an **iOS 17+** simulator: audit runs, issues deserialize, and the
  below-17 `auditSupported: false` path degrades as designed.
- The three `com.apple.Accessibility` defaults keys actually flip reduce-motion /
  reduce-transparency / bold-text on current simulators (undocumented keys; `content-size` and
  `increase-contrast` use public simctl and are lower-risk).
- `settings language` reboot cycle + manual session re-open; `open --language` produces a
  localized app launch.
- `a11y-report --out` artifact pair (JSON + .txt) lands where expected.

---

## 13. Simulator testing plan (run at the end, one batched session)

Goal: confirm the enrichment populates at runtime and the new command/assertions behave end-to-end.
Use any iOS app with a non-trivial UI (`examples/test-app`, or any installed app). Run pnpm with the
Node-22 toolchain on PATH (repo requires Node ≥ 22.19).

### Setup
1. `pnpm build:xcuitest:ios` — build the enriched runner (already passing).
2. Boot a simulator and launch the app under test (argent MCP `boot-device` + `launch-app`, or
   `pnpm ad open --platform ios --device "<name>" <app/bundleId>` to create the session).

### Checks

| # | Command | Expect (pass criteria) |
|---|---------|------------------------|
| 0a | `pnpm ad snapshot -i -c` on a screen with buttons/headers/images | Lines show `[traits: …]` (e.g. `button`, `header`, `selected`), `[hint: "…"]` where the app sets hints, and `[not-a11y]` on decorative/container nodes. **At least some `traits` are non-empty** — proves the KVC read works. |
| 0b | Same, on a control known to be disabled / a tab that is selected | Traits include `notEnabled` / `selected` consistent with on-screen state. |
| 0c | `pnpm ad snapshot` (default, no `-i -c`) | Compact default stays clean — **no** `[traits…]`/`[hint…]` noise (flag-gated). |
| 1a | `pnpm ad a11y-lint` on a healthy screen | `No accessibility issues found.` or only low-severity findings. |
| 1b | `pnpm ad a11y-lint` on a screen with a known unlabeled icon-button or a <44pt target | Reports `unlabeled-control` / `small-touch-target` with the right `@ref`, role, and message; summary counts match. |
| 1c | `pnpm ad a11y-lint` JSON output (if `--json`/structured) | `findings[]` + `summary{errors,warnings,info,total}` shape; refs line up with `snapshot` refs. |
| 2a | `pnpm ad is accessible <selector>` on a properly-labeled control | Passes. |
| 2b | `pnpm ad is accessible <selector>` on a control with no label / `isAccessibilityElement=false` | Fails with a clear predicate-failed message. |
| 2c | `pnpm ad is labeled <selector> "<expected>"` matching the real label | Passes; mismatch fails with `expected="…" actual="…"`. |
| 3 | Capture a snapshot, change a11y state (toggle a control's selected/label), `pnpm ad diff snapshot` | The a11y change surfaces as an add/remove pair (validates the diff signature). |

### Phase 2–4 checks (same session)

| # | Command | Expect (pass criteria) |
|---|---------|------------------------|
| 4a | `pnpm ad voiceover` on a screen with buttons/headers | Numbered utterances in reading order, e.g. `1. @e3 "Back, button"`, `2. @e4 "Settings, heading"`; selected tab reads `Selected, …`; disabled control reads `…, dimmed`; hint appears after `". "`. Output carries the "computed approximation" label. |
| 4b | `pnpm ad voiceover` on a screen with a known multi-column / visually-reordered layout (if available) | A "Reading order diverges from visual order" section naming the jump; absent on simple vertical screens. |
| 5a | `pnpm ad a11y-audit` on an **iOS 17+** simulator with an imperfect screen | `Accessibility audit found N issue(s):` with `[auditType] description (element)` lines; types like `contrast`, `hit-region`, `sufficient-element-description`. |
| 5b | `pnpm ad a11y-audit contrast` | Only contrast-type issues are reported (type filter round-trips). |
| 5c | `pnpm ad a11y-audit` on an iOS 16 simulator (optional) | `Accessibility audit skipped: … requires iOS 17 …` with the a11y-lint hint — no crash, exit ok. |
| 5d | `pnpm ad a11y-audit bogus-type` | `INVALID_ARGS` listing the valid type names. |
| 6 | `pnpm ad a11y-report --out /tmp/a11y-report.json` | Three sections render (audit / static lint / VoiceOver reading order); `/tmp/a11y-report.json` + `/tmp/a11y-report.txt` written; JSON has `lint.summary`, `voiceover.entries`, `audit.supported`. |
| 7a | `pnpm ad settings content-size accessibility-extra-extra-extra-large` then `snapshot` or `screenshot` | Text visibly grows / layout reflows; revert with `settings content-size medium`. |
| 7b | `pnpm ad settings increase-contrast on` | Succeeds; UI contrast changes (visual check); `off` restores. |
| 7c | `pnpm ad settings reduce-motion on` / `reduce-transparency on` / `bold-text on`, **relaunch the app** | Settings app (Accessibility) reflects the toggles, or the app's `UIAccessibility.is…Enabled` behavior changes. **These use undocumented defaults keys — if a toggle does not stick, note it; it degrades harmlessly.** |
| 8a | `pnpm ad open <app> --language es` (app must bundle Spanish) | App launches in Spanish without reboot; relaunch with `--language en` flips back (hot swap). |
| 8b | `pnpm ad open <app> --language ar` (optional) | RTL mirrored layout; pairs with `voiceover` to check Arabic announcements. |
| 8c | `pnpm ad settings language es es_ES` | Simulator reboots; system UI (Settings app, keyboard) is Spanish; response message tells you to re-open the session — confirm `open` re-establishes it. Revert with `settings language en en_US`. |
| 8d | `pnpm ad voiceover` after 8a | Utterances show the localized labels (catches untranslated strings). |

> Reminder: run everything from a **clean shell** (see §12e environment gotcha) with the Node-22
> toolchain on PATH.

### Cross-checks / edge cases
- **iOS-version resilience:** if `traits`/`hint` come back empty on this OS, confirm it degrades
  silently (no crash, no error) — that is the intended KVC fallback, just note it.
- **Interactive vs full:** `a11y-lint` defaults to the full tree; spot-check `a11y-lint` still finds
  non-interactive issues (unlabeled images) that `-i` would hide.
- **Non-iOS sanity (optional):** on Android, `a11y-lint` runs and reports label/size issues but no
  trait/`not-a11y` findings (expected — iOS-only fields).

### Definition of done
Checks 0a, 1b, 2a/2b, and 3 pass on a real screen. 0a is the keystone: it is the only thing the
automated suite cannot prove. For the Phase 2–4 work, additionally: **4a** (utterances real),
**5a** (audit runs on iOS 17+), **6** (report artifact pair), **7a** (Dynamic Type), and **8a**
(per-app language) pass; 7c is best-effort (note outcome either way). Capture one
`snapshot -i -c` excerpt, one `a11y-lint` run, one `voiceover` run, and the `a11y-report` artifact
as evidence.

### Cleanup
`stop-all-simulator-servers` (and `stop-metro` if Metro was started for the app).
