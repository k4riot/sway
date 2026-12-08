import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../ui/js/review.js', import.meta.url), 'utf8');
const mod = await import('data:text/javascript,' + encodeURIComponent(src.slice(src.indexOf('/** Splits a unified diff'), src.indexOf('export class Review'))));

test('parses a diff into numbered rows per file', () => {
  const files = mod.parseDiff('diff --git a/a.rs b/a.rs\n--- a/a.rs\n+++ b/a.rs\n@@ -10,3 +10,3 @@ fn x\n keep\n-old\n+new\n keep2\ndiff --git a/b.png b/b.png\nBinary files a/b.png and b/b.png differ\n');
  assert.equal(files.length, 2);
  const rows = files[0].rows;
  assert.deepEqual(rows.map((r) => r.kind), ['hunk', 'ctx', 'del', 'add', 'ctx']);
  assert.deepEqual([rows[1].old, rows[1].new], [10, 10]);
  assert.deepEqual([rows[2].old, rows[2].new], [11, null]);
  assert.deepEqual([rows[3].old, rows[3].new], [null, 11]);
  assert.equal(files[0].add, 1);
  assert.ok(files[1].binary);
});

test('review comments become one clear request', () => {
  const p = mod.commentsPrompt([{ path: 'a.rs', line: 11, code: 'let x = 72;', text: 'name this constant' }]);
  assert.match(p, /- a\.rs:11 \(`let x = 72;`\): name this constant/);
});
