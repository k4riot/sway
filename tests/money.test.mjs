import test from 'node:test';
import assert from 'node:assert/strict';
import { estimate, fmtRange, budgetState, weekRecap, monthOf } from '../ui/js/money.js';
import { policyAllows } from '../ui/js/policy.js';

test('cost estimate for pay-per-token models only', () => {
  assert.equal(estimate({ cost: { input: 0, output: 0 } }), null);
  assert.equal(estimate({}), null);
  const r = estimate({ cost: { input: 3, output: 15 } }, 20000);
  assert.ok(r.low > 0.05 && r.low < 0.1, `low ${r.low}`);
  assert.ok(r.high > r.low * 5);
  assert.match(fmtRange(r), /^\$0\.\d\d–\$\d/);
});

test('budget and weekly recap', () => {
  const mo = monthOf();
  assert.equal(budgetState({ [mo]: 5 }, 0), null);
  assert.equal(Math.round(budgetState({ [mo]: 8 }, 10).pct), 80);
  const today = new Date().toISOString().slice(0, 10);
  const w = weekRecap({ [today]: { a: { input: 1e6, output: 0, cost: 0, n: 3, free: true }, b: { input: 0, output: 0, cost: 1.5, n: 2, free: false } }, '2000-01-01': { c: { input: 9e9, n: 9 } } }, {});
  assert.equal(w.calls, 5);
  assert.equal(w.spent, 1.5);
  assert.equal(w.saved, 5);
});

test('organisation policy', () => {
  const p = { allowedProviders: ['github-copilot', 'anthropic'], blockedModels: ['anthropic/claude-opus-5-5'] };
  assert.ok(policyAllows(p, 'github-copilot/gpt-5'));
  assert.ok(!policyAllows(p, 'openai/gpt-5'));
  assert.ok(!policyAllows(p, 'anthropic/claude-opus-5-5'));
  assert.ok(policyAllows(null, 'x/y'));
});
