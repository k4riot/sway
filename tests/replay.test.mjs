import test from 'node:test';
import assert from 'node:assert/strict';
import { replaySteps, replayHtml } from '../ui/js/replay.js';

test('a chat becomes replay steps, and a self-contained page', () => {
  const msgs = [
    { role: 'user', content: '[Sway mode: Bug hunter] reproduce first\n\nlogin fails' },
    { role: 'assistant', model: 'm1', content: [{ type: 'text', text: 'Looking.' }, { type: 'toolCall', id: 'a', name: 'bash', arguments: { command: 'npm test' } }] },
    { role: 'toolResult', toolCallId: 'a', content: [{ type: 'text', text: '1 failed' }], isError: true },
  ];
  const s = replaySteps(msgs);
  assert.deepEqual(s.map((x) => x.kind), ['user', 'agent', 'tool']);
  assert.equal(s[0].text, 'login fails');
  assert.equal(s[2].text, 'bash npm test');
  assert.ok(s[2].error);
  const html = replayHtml([...s, { kind: 'agent', text: '</script><script>alert(1)</script>' }], { title: 'Fix <login>' });
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /Fix &lt;login&gt;/);
  assert.ok(!html.includes('</script><script>alert(1)'), 'step text cannot close the script tag');
});
