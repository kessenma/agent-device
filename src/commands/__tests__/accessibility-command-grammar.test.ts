import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { CliFlags } from '../../utils/cli-flags.ts';
import type { IsOptions } from '../../client-types.ts';
import { readInputFromCli } from '../cli-grammar/registry.ts';
import { prepareDaemonCommandRequest } from '../command-projection.ts';

const noFlags = {} as CliFlags;

test('parses `is accessible <selector>` as a state predicate', () => {
  const input = readInputFromCli('is', ['accessible', 'id=save'], noFlags) as IsOptions;
  assert.equal(input.predicate, 'accessible');
  assert.equal(input.selector, 'id=save');
  assert.equal(input.value, undefined);
});

test('parses `is labeled <selector> <value>` with a trailing expected value', () => {
  const input = readInputFromCli('is', ['labeled', 'id=save', 'Save'], noFlags) as IsOptions;
  assert.equal(input.predicate, 'labeled');
  assert.equal(input.selector, 'id=save');
  assert.equal(input.value, 'Save');
});

test('is labeled round-trips back to daemon positionals including the value', () => {
  const request = prepareDaemonCommandRequest('is', {
    predicate: 'labeled',
    selector: 'id=save',
    value: 'Save',
  } as IsOptions);
  assert.equal(request.command, 'is');
  assert.deepEqual(request.positionals, ['labeled', 'id=save', 'Save']);
});

test('a11y-lint reader accepts snapshot scoping flags', () => {
  const input = readInputFromCli('a11y-lint', [], {
    snapshotInteractiveOnly: true,
    snapshotDepth: 3,
  } as CliFlags);
  assert.equal(input.interactiveOnly, true);
  assert.equal(input.depth, 3);
});

test('a11y-lint round-trips to its daemon command with no positionals', () => {
  const request = prepareDaemonCommandRequest('a11y-lint', {});
  assert.equal(request.command, 'a11y-lint');
  assert.deepEqual(request.positionals, []);
});

test('voiceover reader accepts snapshot scoping flags', () => {
  const input = readInputFromCli('voiceover', [], {
    snapshotDepth: 2,
    snapshotScope: '@e5',
  } as CliFlags);
  assert.equal(input.depth, 2);
  assert.equal(input.scope, '@e5');
});

test('voiceover round-trips to its daemon command with no positionals', () => {
  const request = prepareDaemonCommandRequest('voiceover', {});
  assert.equal(request.command, 'voiceover');
  assert.deepEqual(request.positionals, []);
});

test('a11y-audit reader takes audit types from positionals', () => {
  const input = readInputFromCli('a11y-audit', ['contrast', 'hit-region'], noFlags) as {
    types?: string[];
  };
  assert.deepEqual(input.types, ['contrast', 'hit-region']);
  const empty = readInputFromCli('a11y-audit', [], noFlags) as { types?: string[] };
  assert.equal(empty.types, undefined);
});

test('a11y-audit round-trips audit types back to daemon positionals', () => {
  const request = prepareDaemonCommandRequest('a11y-audit', { types: ['contrast'] });
  assert.equal(request.command, 'a11y-audit');
  assert.deepEqual(request.positionals, ['contrast']);
  const all = prepareDaemonCommandRequest('a11y-audit', {});
  assert.deepEqual(all.positionals, []);
});

test('settings parses the accessibility condition switches', () => {
  for (const setting of [
    'increase-contrast',
    'reduce-motion',
    'reduce-transparency',
    'bold-text',
  ]) {
    const input = readInputFromCli('settings', [setting, 'on'], noFlags) as {
      setting: string;
      state: string;
    };
    assert.equal(input.setting, setting);
    assert.equal(input.state, 'on');
  }
});

test('settings parses content-size categories and rejects unknown sizes', () => {
  const input = readInputFromCli('settings', ['content-size', 'accessibility-large'], noFlags) as {
    setting: string;
    state: string;
  };
  assert.equal(input.setting, 'content-size');
  assert.equal(input.state, 'accessibility-large');
  assert.throws(() => readInputFromCli('settings', ['content-size', 'gigantic'], noFlags));
});

test('open reader carries --language/--locale through to the open options', () => {
  const input = readInputFromCli('open', ['MyApp'], {
    language: 'es',
    locale: 'es_ES',
  } as CliFlags) as { app?: string; language?: string; locale?: string };
  assert.equal(input.app, 'MyApp');
  assert.equal(input.language, 'es');
  assert.equal(input.locale, 'es_ES');
});

test('settings language captures the optional locale and round-trips it', () => {
  const input = readInputFromCli('settings', ['language', 'es', 'es_ES'], noFlags) as {
    setting: string;
    state: string;
    locale?: string;
  };
  assert.equal(input.setting, 'language');
  assert.equal(input.state, 'es');
  assert.equal(input.locale, 'es_ES');
  const request = prepareDaemonCommandRequest('settings', {
    setting: 'language',
    state: 'es',
    locale: 'es_ES',
  });
  assert.deepEqual(request.positionals, ['language', 'es', 'es_ES']);
  const noLocale = prepareDaemonCommandRequest('settings', { setting: 'language', state: 'es' });
  assert.deepEqual(noLocale.positionals, ['language', 'es']);
});
