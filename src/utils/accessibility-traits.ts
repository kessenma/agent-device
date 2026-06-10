// Decode a raw `UIAccessibilityTraits` bitmask (as emitted by the iOS runner) into stable,
// human-readable trait names. The decode lives here — rather than in the Swift runner — so it is
// unit-testable without a device or an XCUITest build.
//
// The bit positions below are the long-standing, stable `UIAccessibilityTraits` values from UIKit.
// They are declared as extern constants in the SDK (not public literals), so this mirror is the
// pragmatic source of truth; unknown bits are ignored rather than guessed at.

type TraitDefinition = {
  readonly bit: number;
  readonly name: string;
};

// Ordered by rough VoiceOver salience (role-ish traits first) so decoded output reads naturally.
const ACCESSIBILITY_TRAITS: readonly TraitDefinition[] = [
  { bit: 0x0000000000000001, name: 'button' },
  { bit: 0x0000000000000002, name: 'link' },
  { bit: 0x0000000000010000, name: 'header' },
  { bit: 0x0000000000001000, name: 'adjustable' },
  { bit: 0x0000000000000004, name: 'image' },
  { bit: 0x0000000000000400, name: 'searchField' },
  { bit: 0x0000000000000008, name: 'selected' },
  { bit: 0x0000000000000100, name: 'notEnabled' },
  { bit: 0x0000000000000040, name: 'staticText' },
  { bit: 0x0000000000000080, name: 'summaryElement' },
  { bit: 0x0000000000100000, name: 'tabBar' },
  { bit: 0x0000000000000020, name: 'keyboardKey' },
  { bit: 0x0000000000000010, name: 'playsSound' },
  { bit: 0x0000000000000200, name: 'updatesFrequently' },
  { bit: 0x0000000000000800, name: 'startsMediaSession' },
  { bit: 0x0000000000002000, name: 'allowsDirectInteraction' },
  { bit: 0x0000000000004000, name: 'causesPageTurn' },
];

/**
 * Decode a raw `UIAccessibilityTraits` bitmask into trait names. Returns `[]` for `0`, `undefined`,
 * `NaN`, or negative input. Unknown/undocumented bits are silently ignored.
 */
export function decodeAccessibilityTraits(raw: number | undefined): string[] {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return [];
  }
  // Use BigInt for the bit test so high bits never hit float-precision limits.
  const mask = BigInt(Math.trunc(raw));
  const names: string[] = [];
  for (const trait of ACCESSIBILITY_TRAITS) {
    if ((mask & BigInt(trait.bit)) !== 0n) {
      names.push(trait.name);
    }
  }
  return names;
}

/** True when the decoded traits include a role that VoiceOver announces (button/link/header/…). */
export function traitsIncludeRole(raw: number | undefined, role: string): boolean {
  return decodeAccessibilityTraits(raw).includes(role);
}
