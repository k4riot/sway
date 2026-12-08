import test from 'node:test';
import assert from 'node:assert/strict';
import { judgePrompt, parseVerdict, defaultContenders } from '../ui/js/compare-core.js';

test('the default line-up spreads across providers', () => {
  const ms = [
    { provider: 'anthropic', id: 'opus' }, { provider: 'anthropic', id: 'sonnet' },
    { provider: 'openai-codex', id: 'gpt' }, { provider: 'github-copilot', id: 'x' }, { provider: 'radius', id: 'flint' },
  ];
  assert.deepEqual(defaultContenders(ms, (x) => x, 3).map((m) => m.id), ['opus', 'gpt', 'x']);
  assert.deepEqual(defaultContenders(ms.slice(0, 2), (x) => x, 3).map((m) => m.id), ['opus', 'sonnet']);
});

test('the judge sees anonymous versions with their diffs', () => {
  const p = judgePrompt('Add dark mode', [
    { summary: 'Added a toggle', files: [{ path: 'a.css', add: 3, del: 1 }], patch: '+dark' },
    { summary: '', files: [], patch: '', failed: true },
  ]);
  assert.match(p, /Task: Add dark mode/);
  assert.match(p, /### Version 1\nFiles: a\.css \(\+3 −1\)/);
  assert.match(p, /### Version 2 \(did not finish\)/);
  assert.doesNotMatch(p, /opus|claude|gpt/i);
  assert.match(judgePrompt('t', [{ patch: 'x'.repeat(20000) }], 100), /diff cut off/);
});

test('reads the verdict and rejects nonsense', () => {
  assert.deepEqual(parseVerdict('Sure! {"pick": 2, "why": "tests", "scores": [5, 9, 12]}', 3), { pick: 1, why: 'tests', scores: [5, 9, 10] });
  assert.equal(parseVerdict('{"pick": 4}', 3), null);
  assert.equal(parseVerdict('no json', 3), null);
  assert.equal(parseVerdict('{"pick": "two"}', 3), null);
});
