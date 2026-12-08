import test from 'node:test';
import assert from 'node:assert/strict';
import { storyFrom, reelWorthy, caption, fmtDuration, fmtMoney, pickMime, cleanTask } from '../ui/js/reel.js';

const PATCH = '--- a/src/app.js\n+++ b/src/app.js\n@@ -1,2 +1,3 @@\n-old\n+new\n+newer\n same';
const chat = [
  { role: 'user', content: 'Make a snake game in the browser', timestamp: 1_000 },
  { role: 'assistant', model: 'claude-sonnet-5', provider: 'github-copilot', usage: { cost: { total: 0 } }, timestamp: 2_000, content: [
    { type: 'toolCall', id: 'a', name: 'read', arguments: { path: 'index.html' } },
    { type: 'toolCall', id: 'b', name: 'write', arguments: { path: 'C:\\p\\snake\\game.js', content: 'a\nb\nc' } },
    { type: 'toolCall', id: 'c', name: 'edit', arguments: { path: 'src/app.js', edits: [{ oldText: 'x', newText: 'y' }] } },
    { type: 'toolCall', id: 'd', name: 'bash', arguments: { command: 'npm test' } },
  ] },
  { role: 'toolResult', toolCallId: 'a', toolName: 'read', content: [{ type: 'text', text: '<html>' }] },
  { role: 'toolResult', toolCallId: 'b', toolName: 'write', content: [{ type: 'text', text: 'ok' }] },
  { role: 'toolResult', toolCallId: 'c', toolName: 'edit', content: [{ type: 'text', text: 'ok' }], details: { patch: PATCH } },
  { role: 'toolResult', toolCallId: 'd', toolName: 'bash', content: [{ type: 'text', text: '# pass 12\n# fail 0' }], timestamp: 250_000 },
  { role: 'toolResult', toolCallId: 'z', toolName: 'screenshot', content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }] },
  { role: 'assistant', model: 'claude-sonnet-5', provider: 'github-copilot', usage: { cost: { total: 0 } }, timestamp: 260_000, content: [{ type: 'text', text: 'Done! The **snake game** works and all tests pass. Open index.html to play.' }] },
];

test('reads the story of a task from the chat', () => {
  const s = storyFrom(chat, { nameOf: (id) => (id === 'claude-sonnet-5' ? 'Claude Sonnet 5' : id) });
  assert.equal(s.task, 'Make a snake game in the browser');
  assert.equal(s.files, 2);
  assert.equal(s.looks, 1);
  assert.deepEqual(s.steps.map((x) => x.kind), ['new', 'edit', 'test']);
  assert.equal(s.steps[0].text, 'snake/game.js');
  assert.equal(s.add, 5); // 3 new lines + 2 added in the patch
  assert.equal(s.del, 1);
  assert.equal(s.tests, 12);
  assert.deepEqual(s.models, ['Claude Sonnet 5']);
  assert.equal(s.cost, 0);
  assert.equal(s.durationMs, 259_000);
  assert.match(s.image, /^data:image\/png;base64,AAAA/);
  assert.equal(s.summary, 'Done! The snake game works and all tests pass.');
  assert.ok(reelWorthy(s));
});

test('a chat with no building is not reel-worthy', () => {
  assert.equal(reelWorthy(storyFrom([{ role: 'user', content: 'hi' }, { role: 'assistant', content: [{ type: 'text', text: 'Hello!' }] }])), false);
});

test('failed edits are left out and failing tests are not bragged about', () => {
  const s = storyFrom([
    { role: 'user', content: 'x' },
    { role: 'assistant', content: [{ type: 'toolCall', id: 'e', name: 'edit', arguments: { path: 'a.js', oldText: 'q', newText: 'w' } }, { type: 'toolCall', id: 't', name: 'bash', arguments: { command: 'cargo test' } }] },
    { role: 'toolResult', toolCallId: 'e', isError: true, content: [] },
    { role: 'toolResult', toolCallId: 't', isError: true, content: [{ type: 'text', text: 'test result: FAILED. 3 passed; 1 failed' }] },
  ]);
  assert.equal(s.files, 0);
  assert.equal(s.tests, 0);
  assert.equal(s.steps[0].kind, 'fail');
});

test('formats time, money and the caption', () => {
  assert.equal(fmtDuration(42_000), '42s');
  assert.equal(fmtDuration(252_000), '4m 12s');
  assert.equal(fmtDuration(3_900_000), '1h 05m');
  assert.equal(fmtMoney(0), '$0');
  assert.equal(fmtMoney(0.004), '$0');
  assert.equal(fmtMoney(1.234), '$1.23');
  const c = caption(storyFrom(chat));
  assert.match(c, /Make a snake game in the browser/);
  assert.match(c, /\$0 spent/);
  assert.match(c, /github\.com\/k4riot\/sway/);
});

test('prefers MP4, falls back to WebM', () => {
  assert.equal(pickMime((m) => m.startsWith('video/webm')), 'video/webm;codecs=vp9');
  assert.equal(pickMime((m) => m === 'video/mp4'), 'video/mp4');
  assert.equal(pickMime(() => false), '');
});

test('the task drops Sway wrappers', () => {
  assert.equal(cleanTask('[Sway Autopilot] build it\n"""\nA todo app\n"""'), 'A todo app');
  assert.equal(cleanTask('You are taking over a coding task from Codex CLI, which stopped.\n\nUser: fix login'), 'fix login');
});
