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
