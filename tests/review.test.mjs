import './stubs.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

// The brain's model call is stubbed to approve, so these tests see only Sway's hard rules.
window.__TAURI__.core.invoke = async () => '{"ok":true}';
const { brainReview } = await import('../ui/js/localbrain.js');
const brain = { id: 'sway-local', provider: 'ollama' };
const review = (o) => brainReview(brain, { task: '', answer: 'Done.', toolErrors: 0, edits: 1, modelName: 'm', tools: [{ name: 'bash', cmd: 'npm test' }], ...o });

test('claiming to be in a sandbox is sent back', async () => {
  assert.equal((await review({ answer: "I'm in a sandboxed environment, so I couldn't run the Windows build." })).ok, false);
  assert.equal((await review({ answer: 'I verified it with a stand-in build instead.' })).ok, false);
});

test('talking about containers or CSS isn\'t mistaken for a sandbox claim', async () => {
  assert.equal((await review({ answer: 'Added a Docker container healthcheck and a CSS container query for the sidebar.' })).ok, true);
  assert.equal((await review({ answer: 'The image is cross-compiled in CI for ARM.' })).ok, true);
});

test('skipping something because it is not installed is sent back, unless it was installed', async () => {
  const skipped = "Python isn't installed, so I couldn't run the tests.";
  assert.equal((await review({ answer: skipped })).ok, false);
  assert.equal((await review({ answer: skipped, tools: [{ name: 'bash', cmd: 'winget install Python.Python.3.13' }] })).ok, true);
});

test('a feature that mentions "not installed" is not a skipped install', async () => {
  assert.equal((await review({ answer: 'The app now shows a clear warning when Python is not installed.' })).ok, true);
});

test('unexplained tool errors are sent back; explained ones pass', async () => {
  assert.equal((await review({ toolErrors: 2, answer: 'All done.' })).ok, false);
  assert.equal((await review({ toolErrors: 2, answer: 'Two edits failed because the file moved; fixed by re-reading it.' })).ok, true);
});

test('visual work nobody looked at is sent back', async () => {
  const r = await review({ task: 'Build a physics engine with an interactive demo', edits: 5 });
  assert.equal(r.ok, false);
  assert.match(r.why, /screenshot/i);
});

test('visual work that was looked at passes (computer tool, browser tool or Playwright)', async () => {
  const task = 'Build a 2D game with a start menu';
  assert.equal((await review({ task, tools: [{ name: 'computer' }] })).ok, true);
  assert.equal((await review({ task, tools: [{ name: 'browser' }] })).ok, true);
  assert.equal((await review({ task, tools: [{ name: 'bash', cmd: 'npx playwright screenshot http://localhost:5173 s.png' }] })).ok, true);
});

test('non-visual work never needs a screenshot', async () => {
  for (const task of ['Fix the lint style errors in the parser', 'Improve the API design of the auth module', 'Speed up the dependency graph build', 'Fix the CLI argument parsing']) {
    assert.equal((await review({ task, edits: 3 })).ok, true, task);
  }
});

test('a broad word like "app" only needs a look when a visual file changed', async () => {
  const task = 'Fix the login bug in the app';
  assert.equal((await review({ task, tools: [{ name: 'edit', cmd: 'src/auth/session.rs' }] })).ok, true);
  assert.equal((await review({ task, tools: [{ name: 'edit', cmd: 'src/components/Login.tsx' }] })).ok, false);
});

test('the instant checks run without any local brain (no model call)', async () => {
  const { hardChecks } = await import('../ui/js/localbrain.js');
  assert.equal(hardChecks({ task: 'Build a snake game', answer: 'Done.', edits: 4, tools: [{ name: 'bash', cmd: 'npm test' }] })?.ok, false);
  assert.equal(hardChecks({ task: 'Build a snake game', answer: 'Done.', edits: 4, tools: [{ name: 'computer' }] }), null);
  assert.equal(hardChecks({ task: 'What does this function do?', answer: 'It parses dates.', edits: 0, tools: [] }), null);
});
