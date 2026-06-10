// Compose the approximate phrase VoiceOver announces for a snapshot node, in VoiceOver's real
// ordering: "Selected" state prefix, label, value, role/trait word ("button", "heading"), "dimmed"
// for disabled controls, then — after a pause — the hint.
//
// Honesty note (mirrored in command output and docs): this is a faithful *approximation* composed
// from the captured accessibility attributes, not the literal string from Apple's speech engine.
// It is good enough to catch missing/garbled/duplicated announcements; it is not a substitute for
// listening with real VoiceOver.

import { decodeAccessibilityTraits } from './accessibility-traits.ts';
import { formatRole } from './snapshot-lines.ts';
import type { SnapshotNode } from './snapshot.ts';

// Trait → spoken role word, in the precedence order VoiceOver tends to announce them. A node can
// carry several role-ish traits (an image button announces both "button" and "image").
const TRAIT_ROLE_WORDS: ReadonlyArray<readonly [trait: string, word: string]> = [
  ['header', 'heading'],
  ['button', 'button'],
  ['link', 'link'],
  ['searchField', 'search field'],
  ['image', 'image'],
  ['adjustable', 'adjustable'],
  ['keyboardKey', 'key'],
];

// Fallback when no role-ish trait is present (Android, older iOS, or trait-less elements):
// normalized role (formatRole output) → spoken role word.
const ROLE_FALLBACK_WORDS: Record<string, string> = {
  button: 'button',
  link: 'link',
  image: 'image',
  search: 'search field',
  'text-field': 'text field',
  'text-view': 'text field',
  switch: 'switch button',
  slider: 'adjustable',
  checkbox: 'checkbox',
  radio: 'radio button',
  'tab-bar': 'tab bar',
  'navigation-bar': 'navigation bar',
};

/** Spoken role words for a node, trait-derived when possible, role-derived otherwise. */
export function voiceOverRoleWords(node: SnapshotNode): string[] {
  const traits = decodeAccessibilityTraits(node.traits);
  const words = TRAIT_ROLE_WORDS.filter(([trait]) => traits.includes(trait)).map(
    ([, word]) => word,
  );
  if (words.length > 0) return words;
  const fallback = ROLE_FALLBACK_WORDS[formatRole(node.type ?? 'Element')];
  return fallback ? [fallback] : [];
}

/**
 * The approximate VoiceOver utterance for one node, or `''` when the node would announce nothing
 * (no name, no value, no role word) — callers should skip those.
 */
export function composeVoiceOverUtterance(node: SnapshotNode): string {
  const traits = decodeAccessibilityTraits(node.traits);
  const name = node.label?.trim() ?? '';
  const value = node.value?.trim() ?? '';
  const parts: string[] = [];
  if (traits.includes('selected') || node.selected === true) {
    parts.push('Selected');
  }
  if (name) parts.push(name);
  if (value && value !== name) parts.push(value);
  parts.push(...voiceOverRoleWords(node));
  if (traits.includes('notEnabled') || node.enabled === false) {
    parts.push('dimmed');
  }
  if (parts.length === 0 || (parts.length === 1 && parts[0] === 'Selected')) {
    return '';
  }
  const main = parts.join(', ');
  const hint = node.hint?.trim();
  // VoiceOver pauses before the hint; render the pause as a sentence break.
  return hint ? `${main}. ${hint}` : main;
}
