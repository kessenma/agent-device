// Approximate the VoiceOver reading / navigation order — what swipe-right traverses — over an
// (enriched) snapshot, and flag where that order diverges from the visual top-to-bottom order.
//
// The snapshot node array is already in accessibility-container (tree) order, which is what
// VoiceOver honors, so the reading order *is* document order filtered to nodes VoiceOver would
// stop on. The divergence check then compares that order against geometry: whenever the next
// focused element sits entirely above the previous one, reading jumps visually backwards — a
// common, high-value accessibility bug (and occasionally intentional, e.g. multi-column layouts).
//
// Limitation (label in all output): XCUITest cannot drive the real VoiceOver cursor, so this is
// computed from the captured tree, not observed from the screen reader.

import { isSystemScrollIndicatorLabel } from './scroll-indicator.ts';
import type { SnapshotNode } from './snapshot.ts';
import { composeVoiceOverUtterance } from './voiceover-utterance.ts';

export type VoiceOverUtteranceEntry = {
  ref: string;
  utterance: string;
};

export type ReadingOrderDivergence = {
  /** The element the reading order jumps to. */
  ref: string;
  /** The element read immediately before the jump. */
  previousRef: string;
  message: string;
};

export type VoiceOverReadingResult = {
  entries: VoiceOverUtteranceEntry[];
  divergences: ReadingOrderDivergence[];
};

/** Ordered utterances for the screen plus reading-order/visual-order divergences. */
export function buildVoiceOverReading(nodes: readonly SnapshotNode[]): VoiceOverReadingResult {
  const spoken: { node: SnapshotNode; utterance: string }[] = [];
  for (const node of nodes) {
    if (node.isAccessibilityElement === false) continue;
    if (node.label?.trim() && isSystemScrollIndicatorLabel(node.label.trim())) continue;
    const utterance = composeVoiceOverUtterance(node);
    if (utterance === '') continue;
    spoken.push({ node, utterance });
  }
  return {
    entries: spoken.map(({ node, utterance }) => ({ ref: node.ref, utterance })),
    divergences: findDivergences(spoken.map(({ node }) => node)),
  };
}

function findDivergences(ordered: readonly SnapshotNode[]): ReadingOrderDivergence[] {
  const divergences: ReadingOrderDivergence[] = [];
  for (let i = 1; i < ordered.length; i += 1) {
    const previous = ordered[i - 1]!;
    const next = ordered[i]!;
    if (!hasUsableRect(previous) || !hasUsableRect(next)) continue;
    const previousTop = previous.rect!.y;
    const nextCenterY = next.rect!.y + next.rect!.height / 2;
    if (nextCenterY < previousTop) {
      divergences.push({
        ref: next.ref,
        previousRef: previous.ref,
        message: `Reading order jumps from ${previous.ref} up to ${next.ref}, which is visually above it.`,
      });
    }
  }
  return divergences;
}

function hasUsableRect(node: SnapshotNode): boolean {
  return node.rect != null && node.rect.width > 0 && node.rect.height > 0;
}
