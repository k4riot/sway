import test from 'node:test';
import assert from 'node:assert/strict';
import { stripAnsi, detectLimit, handoffPrompt } from '../ui/js/handoff.js';

test('strips colour and cursor codes', () => {
  assert.equal(stripAnsi('\x1b[31mred\x1b[0m \x1b]0;title\x07ok\r'), 'red ok');
});

test('spots the usage-limit messages of common CLIs', () => {
  const claude = '\x1b[2m> fix it\x1b[0m\n  ⎿  Claude usage limit reached. Your limit will reset at 3pm (Europe/London).\n';
  const hit = detectLimit(claude);
  assert.ok(hit);
  assert.match(hit.reset, /3pm/);
  assert.ok(detectLimit("■ You've hit your usage limit. Upgrade to Pro or try again in 2 hours 13 minutes."));
  assert.ok(detectLimit('5-hour limit reached ∙ resets 4am'));
  assert.ok(detectLimit('Error: Quota exceeded for quota metric gemini-2.5-pro'));
  assert.match(detectLimit("You've hit your usage limit. Try again in 2 hours 13 minutes.").reset, /2 hours 13 minutes/);
});

test('ignores ordinary output and long lines of code', () => {
  assert.equal(detectLimit('Running tests...\n12 passed\nDone.'), null);
  assert.equal(detectLimit(`const msg = "usage limit reached"; ${'x'.repeat(500)}`), null);
});

test('only looks at the newest lines', () => {
  const old = 'usage limit reached\n' + Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');
  assert.equal(detectLimit(old), null);
});

test('the hand-off prompt carries the task, the conversation and the screen', () => {
  const p = handoffPrompt({ toolName: 'Claude Code', reason: 'hit its usage limit', transcript: 'User: add dark mode', screen: '$ npm test' });
  assert.match(p, /taking over a coding task from Claude Code, which hit its usage limit/);
  assert.match(p, /git status/);
  assert.match(p, /User: add dark mode/);
  assert.match(p, /\$ npm test/);
  const empty = handoffPrompt({ toolName: 'Aider', transcript: '', screen: '' });
  assert.match(empty, /left no conversation/);
});

test('a hand-off chat is titled after the task it carries on', async () => {
  const { handoffTitle } = await import('../ui/js/handoff.js');
  const p = handoffPrompt({ toolName: 'Codex CLI', reason: 'hit its usage limit', transcript: 'User: fix the login bug\n\nAgent: ok', screen: '' });
  assert.equal(handoffTitle(p), '↪ fix the login bug');
  assert.equal(handoffTitle('hello'), '');
});
