import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../ui/js/modes.js', import.meta.url), 'utf8').replace(/^import .*$/m, '');
const mod = await import('data:text/javascript,' + encodeURIComponent(src.slice(0, src.indexOf('export class Modes')) + src.slice(src.indexOf('/** The prompt for a one-click deploy'))));

test('modes put their instructions in front, once', () => {
  assert.equal(mod.applyMode('normal', 'hi'), 'hi');
  const m = mod.applyMode('bugs', 'login fails');
  assert.match(m, /^\[Sway mode: Bug hunter\] .*failing test[\s\S]*\n\nlogin fails$/);
  assert.equal(mod.applyMode('bugs', '/compact'), '/compact');
});

test('replies are trimmed for reading aloud', () => {
  assert.equal(mod.speakable('**Done!** I fixed `login()`.\n\n```js\nx()\n```\nMore text here.'), 'Done! I fixed login(). (code) More text here.');
});

test('deploy prompt mentions what is installed', () => {
  assert.match(mod.deployPrompt({ vercel: true, netlify: false }), /installed here: vercel\./);
  assert.match(mod.deployPrompt({}, 'GitHub Pages'), /to GitHub Pages/);
});

test('tables are left out of spoken and chat summaries', () => {
  assert.equal(mod.speakable('Here are the numbers.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nAll good.'), 'Here are the numbers. All good.');
});
