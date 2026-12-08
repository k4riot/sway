import test from 'node:test';
import assert from 'node:assert/strict';
import { nowText, roomWords, elapsed } from '../ui/js/worklight.js';

test('the now line says what the agent is doing', () => {
  assert.equal(nowText('edit', { path: 'C:\\p\\src\\app.ts' }), 'editing app.ts');
  assert.equal(nowText('bash', { command: 'npm test\necho done' }), 'running npm test');
  assert.equal(nowText('mystery'), 'using mystery');
});

test('context meter words and elapsed time', () => {
  assert.equal(roomWords(12), 'plenty of room');
  assert.equal(roomWords(65), 'filling up');
  assert.equal(roomWords(91), 'nearly full');
  assert.equal(elapsed(42_000), '42s');
  assert.equal(elapsed(72_000), '1m 12s');
});
