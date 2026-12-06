import './stubs.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { UNCENSORED_NAME, tierOrder, keyOf } = await import('../ui/js/router.js');
const isUnc = (m) => UNCENSORED_NAME.test(`${m.provider}/${m.id} ${m.name || ''}`);

test('abliterated and uncensored models are recognised by name', () => {
  for (const id of ['huihui_ai/qwen3-abliterated:32b', 'llama3.1-uncensored', 'dolphin-mixtral', 'mannix/llama3-8b-lexi-uncensored', 'goekdenizguelmez/JOSIEFIED-Qwen3', 'gemma3-12b-it-abliterated', 'mistral-heretic', 'qwen2.5-unfiltered']) {
    assert.ok(isUnc({ provider: 'ollama', id }), id);
  }
  for (const id of ['claude-opus-5-5', 'gpt-5.6-sol', 'qwen3:32b', 'llama3.3:70b', 'gemini-4-pro', 'lexicon-embed']) {
    assert.ok(!isUnc({ provider: 'x', id }), id);
  }
});

test('private order: every uncensored model first, then the smartest normal models', () => {
  const opus = { provider: 'anthropic', id: 'claude-opus-5-5', reasoning: true };
  const gpt = { provider: 'openai', id: 'gpt-5-nano' };
  const abl70 = { provider: 'ollama', id: 'llama3.3-abliterated:70b' };
  const abl8 = { provider: 'ollama', id: 'dolphin3:8b' };
  const order = tierOrder([gpt, opus, abl8, abl70], isUnc).map(keyOf);
  assert.deepEqual(order.slice(0, 2).sort(), [keyOf(abl70), keyOf(abl8)].sort(), 'uncensored tier first');
  assert.deepEqual(order.slice(2), [keyOf(opus), keyOf(gpt)], 'then normal models, smartest first');
});

test('a model you move between tiers is respected', () => {
  const tiers = { 'ollama/qwen3:32b': 'uncensored', 'ollama/dolphin3:8b': 'normal' };
  const pick = (m) => { const o = tiers[keyOf(m)]; return o ? o === 'uncensored' : isUnc(m); };
  const order = tierOrder([{ provider: 'ollama', id: 'dolphin3:8b' }, { provider: 'ollama', id: 'qwen3:32b' }], pick).map(keyOf);
  assert.deepEqual(order, ['ollama/qwen3:32b', 'ollama/dolphin3:8b']);
});

test('with no uncensored models, it is simply the smartest-first order', () => {
  const a = { provider: 'anthropic', id: 'claude-opus-5-5' }, b = { provider: 'openai', id: 'gpt-5-nano' };
  assert.deepEqual(tierOrder([b, a], isUnc).map(keyOf), [keyOf(a), keyOf(b)]);
});

test('a bigger uncensored model goes before a smaller one', async () => {
  const { capability } = await import('../ui/js/router.js');
  const big = { provider: 'ollama', id: 'huihui_ai/qwen3-abliterated:32b', name: 'Qwen3 32B Abliterated' };
  const small = { provider: 'ollama', id: 'dolphin3:8b', name: 'Dolphin 3 8B' };
  assert.ok(capability(big) > capability(small));
  assert.deepEqual(tierOrder([small, big], isUnc).map(keyOf), [keyOf(big), keyOf(small)]);
  assert.ok(capability({ provider: 'ollama', id: 'deepseek-r1:7b' }) < capability({ provider: 'ollama', id: 'deepseek-r1:70b' }));
});
