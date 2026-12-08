import test from 'node:test';
import assert from 'node:assert/strict';

// preview.js imports bridge/ui (window), so test its pure helpers by evaluating just them.
const src = (await import('node:fs')).readFileSync(new URL('../ui/js/preview.js', import.meta.url), 'utf8');
const pick = src.slice(src.indexOf('export function pickPrompt'), src.indexOf('export class Preview'));
const mod = await import('data:text/javascript,' + encodeURIComponent(pick));

test('build errors are spotted in dev server output', () => {
  assert.ok(mod.isBuildError('[plugin:vite:import-analysis] Failed to resolve import "./Cart"'));
  assert.ok(mod.isBuildError('Module not found: Error: Can\'t resolve \'react-dom\''));
  assert.ok(mod.isBuildError('SyntaxError: Unexpected token (12:4)'));
  assert.ok(!mod.isBuildError('  VITE v6.0.0  ready in 312 ms'));
  assert.ok(!mod.isBuildError('Found 0 errors. Watching for file changes.'));
});

test('a picked element becomes a precise request', () => {
  const p = mod.pickPrompt({ tag: 'button', selector: 'main > button.btn', text: 'Shop now', html: '<button class="btn">Shop now</button>', rect: { w: 100, h: 36 }, style: { font: '400 15px Arial', color: 'white', background: 'red' }, page: '/' }, 'make it green');
  assert.match(p, /change this element: make it green/);
  assert.match(p, /<button> at main > button\.btn/);
  assert.match(p, /"Shop now"/);
});
