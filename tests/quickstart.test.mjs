import './stubs.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { pickStarterModel, WAYS, STARTERS } = await import('../ui/js/quickstart.js');

const m = (provider, id, cost = 0, extra = {}) => ({ provider, id, name: id, cost: { input: cost, output: cost * 4 }, contextWindow: 200000, ...extra });

test('first model after a GitHub sign-in is the strongest free Copilot model', () => {
  const models = [m('github-copilot', 'gpt-5-mini'), m('github-copilot', 'claude-sonnet-5', 0, { reasoning: true }), m('anthropic', 'claude-opus-5-5', 5)];
  assert.equal(pickStarterModel(models, ['github-copilot']).id, 'claude-sonnet-5');
});

test('a subscription sign-in starts on that provider\'s strongest model', () => {
  const models = [m('anthropic', 'claude-haiku-5-5', 1), m('anthropic', 'claude-opus-5-5', 5), m('openrouter', 'x:free')];
  assert.equal(pickStarterModel(models, ['anthropic']).id, 'claude-opus-5-5');
  assert.equal(pickStarterModel(models, ['openai-codex', 'openai']), null, 'no models from that provider yet');
});

test('every sign-in and starter is complete and the folder names are safe', () => {
  for (const w of WAYS) assert.ok(w.id && w.name && w.sub);
  for (const s of STARTERS) {
    assert.ok(s.title && s.prompt.length > 80);
    assert.match(s.folder, /^[a-z0-9][a-z0-9-]*$/);
  }
});
