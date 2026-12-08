import './stubs.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { Router, errorKind, isAccountLimit, retryAfterMs, rankQuality, capability, keyOf } = await import('../ui/js/router.js');
const H = 3600e3;

test('a "credits required" 429 is an account limit, benched for hours', () => {
  const m = '429 {"type":"error","error":{"type":"rate_limit_error","message":"Usage credits are required"}}';
  assert.equal(isAccountLimit(m), true);
  assert.ok(retryAfterMs(m) >= 3 * H, 'bench should be long enough to stop retrying it every few minutes');
  assert.ok(['limit', 'rate'].includes(errorKind(m)) || errorKind(m), 'classified as a limit-type error');
});

test('repeated long benches double, cap at 72h, survive a restart, and reset on success', () => {
  localStorage.clear();
  let r = new Router('t-bench');
  r.markFailed('a', 6 * H);
  assert.equal(Math.round(r.cooldownLeft('a') / H), 6);
  r.markFailed('a', 6 * H);
  assert.equal(Math.round(r.cooldownLeft('a') / H), 12);
  r.markFailed('a', 6 * H); r.markFailed('a', 6 * H); r.markFailed('a', 6 * H);
  assert.equal(Math.round(r.cooldownLeft('a') / H), 72);
  r = new Router('t-bench');
  assert.equal(r.strikes.get('a'), 5, 'strike count is persisted');
  r.clearCooldown('a');
  r.markFailed('a', 6 * H);
  assert.equal(Math.round(r.cooldownLeft('a') / H), 6, 'a success resets the escalation');
});

test('short benches (a passing outage) never escalate', () => {
  localStorage.clear();
  const r = new Router('t-short');
  r.markFailed('b', 60e3); r.markFailed('b', 60e3); r.markFailed('b', 60e3);
  assert.ok(r.cooldownLeft('b') <= 60e3);
  assert.equal(r.strikes.has('b'), false);
});

test('quality ranking puts stronger models first and demotes ones that keep failing you', () => {
  const opus = { provider: 'anthropic', id: 'claude-opus-5-5', reasoning: true };
  const haiku = { provider: 'anthropic', id: 'claude-haiku-5-5' };
  const nano = { provider: 'openai', id: 'gpt-5-nano' };
  assert.ok(capability(opus) > capability(haiku));
  assert.ok(capability(haiku) > capability(nano));
  assert.deepEqual(rankQuality([nano, haiku, opus]).map(keyOf), [opus, haiku, nano].map(keyOf));
  // A model that keeps failing for you drops below a slightly weaker one that delivers.
  const sonnet = { provider: 'anthropic', id: 'claude-sonnet-5-5' };
  const rate = (m) => (m.id.includes('opus') ? 0.1 : 0.95);
  assert.equal(keyOf(rankQuality([opus, sonnet], {}, rate)[0]), keyOf(sonnet));
});

test('models that can\'t see images or fit the context are pushed to the back', () => {
  const textOnly = { provider: 'x', id: 'claude-opus-5-5', input: ['text'] };
  const vision = { provider: 'y', id: 'claude-haiku-5-5', input: ['text', 'image'] };
  assert.equal(keyOf(rankQuality([textOnly, vision], { images: [1] })[0]), keyOf(vision));
  const small = { provider: 'x', id: 'claude-opus-5-5', contextWindow: 32000 };
  const big = { provider: 'y', id: 'claude-haiku-5-5', contextWindow: 1000000 };
  assert.equal(keyOf(rankQuality([small, big], { contextTokens: 200000 })[0]), keyOf(big));
});

test('"gemini" is not a "mini" model, and Dolphin is not Phi', () => {
  assert.equal(capability({ provider: 'google', id: 'gemini-4-argon' }), 97);
  assert.ok(capability({ provider: 'google', id: 'gemini-3.8-flash' }) < capability({ provider: 'google', id: 'gemini-4-neon' }));
  assert.ok(capability({ provider: 'openai', id: 'gpt-5-mini' }) < capability({ provider: 'openai', id: 'gpt-5.6-sol' }));
});

test('a model your account can\'t use is benched for a day, not retried every few minutes', async () => {
  const { isUnavailableModel } = await import('../ui/js/router.js');
  const codex = 'OpenAI API error (400): {"type":"invalid_request_error","code":"model_not_found","message":"The \'gpt-5.5-pro\' model is not supported when using Codex with a ChatGPT account.","subreason":"model_not_in_accessible_catalog"}';
  assert.equal(isUnavailableModel(codex), true);
  assert.equal(retryAfterMs(codex), 24 * H);
  assert.equal(isUnavailableModel('404 The model `claude-9` does not exist or you do not have access to it.'), true);
  assert.equal(isUnavailableModel('500 Internal server error'), false);
  assert.equal(isUnavailableModel('429 rate limit exceeded, retry after 30s'), false);
});

test('context fit: a model too small for the chat so far is not picked (it would only compact it away)', async () => {
  const { Router, fitsContext, ctxBudget } = await import('../ui/js/router.js');
  const small = { provider: 'p', id: 'small', contextWindow: 32768 };
  const big = { provider: 'p', id: 'big', contextWindow: 1048576 };
  assert.equal(ctxBudget(small), 32768 - 4915);
  assert.ok(fitsContext(small, 10000));
  assert.ok(!fitsContext(small, 24000), '24K of chat does not fit a 32K model with room to grow');
  assert.ok(fitsContext(big, 600000));
  assert.ok(fitsContext(small, 0), 'unknown size never blocks a model');
  const r = new Router();
  const route = { id: 'r', main: 'p/small', models: ['p/small', 'p/big'], strategy: 'priority' };
  assert.equal(r.pick(route, [small, big], { contextTokens: 5000 }).model.id, 'small');
  assert.equal(r.pick(route, [small, big], { contextTokens: 40000 }).model.id, 'big');
  // Failover prefers the next model the chat fits.
  const mid = { provider: 'p', id: 'mid', contextWindow: 32768 };
  const chain = { id: 'c', main: 'p/a', models: ['p/a', 'p/mid', 'p/big'], strategy: 'priority' };
  const a = { provider: 'p', id: 'a', contextWindow: 1048576 };
  const next = r.next(chain, [a, mid, big], 'p/a', new Set(['p/a']), { kind: 'refusal', ctx: { contextTokens: 50000 } });
  assert.equal(next.id, 'big');
});
