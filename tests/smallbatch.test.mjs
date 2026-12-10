import test from 'node:test';
import assert from 'node:assert/strict';
import { projectKind, startersFor } from '../ui/js/starters.js';
import { explainError, isTransient } from '../ui/js/errors.js';

test('recognises the kind of project', () => {
  assert.equal(projectKind([]), 'empty');
  assert.equal(projectKind(['Cargo.toml', 'src/main.rs']), 'rust');
  assert.equal(projectKind(['package.json', 'vite.config.ts', 'src/App.tsx']), 'web');
  assert.equal(projectKind(['package.json', 'index.js']), 'node');
  assert.equal(projectKind(['pyproject.toml']), 'python');
  assert.equal(projectKind(['Game.uproject', 'Source/Game.cpp']), 'unreal');
  assert.equal(projectKind(['ProjectSettings/ProjectVersion.txt', 'Assets/Player.cs']), 'unity');
  assert.equal(projectKind(['index.html', 'style.css']), 'site');
  assert.equal(startersFor([]).length, 4);
  assert.match(startersFor(['Cargo.toml'])[1][0], /clippy/);
});

test('errors in plain words', () => {
  assert.equal(explainError('401 {"error":{"type":"authentication_error","message":"invalid x-api-key"}}', 'anthropic').kind, 'auth');
  assert.match(explainError('401 Unauthorized', 'openai').title, /OpenAI/);
  assert.equal(explainError('429 rate_limit_error: usage limit reached').kind, 'limit');
  assert.equal(explainError('insufficient_quota: You exceeded your current quota').kind, 'credit');
  assert.equal(explainError("This model's maximum context length is 32768 tokens").kind, 'context');
  assert.equal(explainError('fetch failed: ECONNRESET').kind, 'network');
  assert.equal(explainError('529 overloaded_error').kind, 'overloaded');
  assert.equal(explainError('model_not_found').kind, 'model');
  assert.equal(explainError('weird').kind, 'other');
  assert.ok(isTransient('socket hang up'));
  assert.ok(!isTransient('401 Unauthorized'));
});

test('reads the guard question into reason and command', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../ui/js/ui.js', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('export function parseGuardTitle'), src.indexOf('export function guardDialog'));
  const { parseGuardTitle } = await import('data:text/javascript,' + encodeURIComponent(fn));
  assert.deepEqual(parseGuardTitle('The agent wants to run something that deletes files and folders for good (rm -rf).\n\nrm -rf build'),
    { why: 'deletes files and folders for good (rm -rf)', command: 'rm -rf build' });
  assert.deepEqual(parseGuardTitle('The agent wants to run something that changes a file outside this project (C:\\x.txt).'),
    { why: 'changes a file outside this project (C:\\x.txt)', command: '' });
  assert.equal(parseGuardTitle('Pick a model'), null);
});

test("a guard Block isn't treated as a tool error to fix", async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../ui/js/localbrain.js', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('export function isUserBlock'), src.indexOf("/** Sway's instant checks:"));
  const { isUserBlock } = await import('data:text/javascript,' + encodeURIComponent(fn));
  assert.ok(isUserBlock("The user blocked this: it deletes files and folders for good (rm -rf). Don't try it again"));
  assert.ok(isUserBlock("Not approved (no answer): it deletes files"));
  assert.ok(isUserBlock("Blocked by Sway's guard: this deletes files"));
  assert.ok(isUserBlock(`This command is blocked by your organisation's policy ("curl"). Don't run it`));
  assert.ok(!isUserBlock('error: could not compile `runtime`'));
});
