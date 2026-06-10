import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { SnapshotNode } from '../snapshot.ts';
import { composeVoiceOverUtterance, voiceOverRoleWords } from '../voiceover-utterance.ts';

const TRAIT_BUTTON = 0x1;
const TRAIT_LINK = 0x2;
const TRAIT_IMAGE = 0x4;
const TRAIT_SELECTED = 0x8;
const TRAIT_NOT_ENABLED = 0x100;
const TRAIT_HEADER = 0x10000;

function node(overrides: Partial<SnapshotNode> & { ref: string }): SnapshotNode {
  return {
    index: 0,
    type: 'Button',
    rect: { x: 0, y: 0, width: 100, height: 44 },
    ...overrides,
  };
}

test('composes label then role word for a plain button', () => {
  assert.equal(
    composeVoiceOverUtterance(node({ ref: 'e1', label: 'Save', traits: TRAIT_BUTTON })),
    'Save, button',
  );
});

test('announces value between label and role word', () => {
  assert.equal(
    composeVoiceOverUtterance(
      node({ ref: 'e1', type: 'Slider', label: 'Volume', value: '50%', traits: 0x1000 }),
    ),
    'Volume, 50%, adjustable',
  );
});

test('prefixes Selected and announces header trait as heading', () => {
  assert.equal(
    composeVoiceOverUtterance(
      node({ ref: 'e1', type: 'StaticText', label: 'Inbox', traits: TRAIT_HEADER | TRAIT_SELECTED }),
    ),
    'Selected, Inbox, heading',
  );
});

test('announces dimmed for the notEnabled trait and for enabled=false', () => {
  assert.equal(
    composeVoiceOverUtterance(
      node({ ref: 'e1', label: 'Submit', traits: TRAIT_BUTTON | TRAIT_NOT_ENABLED }),
    ),
    'Submit, button, dimmed',
  );
  assert.equal(
    composeVoiceOverUtterance(node({ ref: 'e1', label: 'Submit', enabled: false })),
    'Submit, button, dimmed',
  );
});

test('appends the hint after a sentence break', () => {
  assert.equal(
    composeVoiceOverUtterance(
      node({ ref: 'e1', label: 'Delete', traits: TRAIT_BUTTON, hint: 'Removes the item.' }),
    ),
    'Delete, button. Removes the item.',
  );
});

test('image button announces both role words', () => {
  assert.equal(
    composeVoiceOverUtterance(
      node({ ref: 'e1', label: 'Share', traits: TRAIT_BUTTON | TRAIT_IMAGE }),
    ),
    'Share, button, image',
  );
});

test('falls back to the element role when no traits are present', () => {
  assert.equal(
    composeVoiceOverUtterance(node({ ref: 'e1', type: 'XCUIElementTypeLink', label: 'Docs' })),
    'Docs, link',
  );
  assert.deepEqual(voiceOverRoleWords(node({ ref: 'e1', type: 'TextField' })), ['text field']);
});

test('trait role words win over the element type fallback', () => {
  assert.deepEqual(voiceOverRoleWords(node({ ref: 'e1', type: 'Cell', traits: TRAIT_LINK })), [
    'link',
  ]);
});

test('returns empty string when there is nothing to announce', () => {
  assert.equal(composeVoiceOverUtterance(node({ ref: 'e1', type: 'Other' })), '');
  assert.equal(
    composeVoiceOverUtterance(node({ ref: 'e1', type: 'Other', selected: true })),
    '',
  );
});

test('an unlabeled control still announces its role word', () => {
  assert.equal(composeVoiceOverUtterance(node({ ref: 'e1', traits: TRAIT_BUTTON })), 'button');
});
