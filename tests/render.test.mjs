import './stubs.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { collapseProgress } = await import('../ui/js/render.js');

test('a line-per-step download bar becomes one line with the latest state', () => {
  const bar = (n) => `|${'■'.repeat(n * 6)}${' '.repeat(60 - n * 6)}|  ${String(n * 10).padStart(3)}% of 207.3 MiB`;
  const out = collapseProgress(['Downloading Chrome', ...[0, 1, 2, 3, 8].map(bar), 'Done'].join('\n')).split('\n');
  assert.equal(out.length, 3);
  assert.match(out[1], /80% of 207\.3 MiB/);
});

test('pip-style bars and carriage-return redraws collapse too', () => {
  assert.equal(collapseProgress('a\n ━━━━ 1.2/15.0 MB 3.1 MB/s\n ━━━━━━━━ 7.4/15.0 MB 4.0 MB/s\nb').split('\n').length, 3);
  assert.equal(collapseProgress('progress 10%\rprogress 55%\rprogress 100%\ndone'), 'progress 100%\ndone');
});

test('ordinary output that only looks similar is left alone', () => {
  const tests = ' ✓ a.test.ts (12 tests) 5ms\n ✓ b.test.ts (9 tests) 3ms\nCoverage 85% statements\nCoverage 90% branches';
  assert.equal(collapseProgress(tests), tests);
  const table = 'file.ts | 85.7 | 90\nother.ts | 60.1 | 70';
  assert.equal(collapseProgress(table), table);
});
