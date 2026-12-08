import './stubs.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { TaskQueue, nightReport } = await import('../ui/js/queue.js');

function fakeApp({ nightShift = true, backIn = 3600e3 } = {}) {
  const sent = [];
  const app = {
    settings: { queue: { nightShift, keepAwake: false } },
    state: { isStreaming: false, sessionFile: null },
    sent,
    sendPrompt: async (msg) => { sent.push(msg); },
    newSession: async () => {},
    modelsBackIn: () => backIn,
    modelsCache: { all: [] },
    router: { cooldownLeft: () => 0, clearCooldown: () => {} },
    pi: { send: async () => ({ cost: 0 }) },
    updateSettings: async (p) => Object.assign(app.settings, p),
  };
  return app;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

test('night shift: a task that runs out of every model sleeps until the reset instead of failing', async () => {
  localStorage.clear();
  const app = fakeApp();
  const q = new TaskQueue(app);
  q.add('build the login page');
  q.add('write the tests');
  q.start();
  await tick();
  assert.equal(app.sent.length, 1);
  assert.equal(q.current.text, 'build the login page');

  const before = Date.now();
  q.event('nomodel', 3600e3);
  const it = q.items[0];
  assert.equal(it.status, 'sleeping');
  assert.ok(it.wakeAt >= before + 3600e3 && it.wakeAt <= Date.now() + 3600e3 + 31e3);
  assert.equal(q.current, null);

  // The next task must not start while everything is out of quota.
  await q.next();
  assert.equal(app.sent.length, 1);
  assert.equal(q.items[1].status, 'waiting');

  // Reset comes round: it carries on with the same task, telling the model to pick up where it stopped.
  await q.wake(it);
  assert.equal(it.status, 'running');
  assert.equal(app.sent.length, 2);
  assert.match(app.sent[1], /Continue this task from where you stopped/);
  assert.match(app.sent[1], /build the login page/);
  q.pause();
});

test('night shift: a quota error with every model benched also means sleep, not failure', async () => {
  localStorage.clear();
  const app = fakeApp({ backIn: 20 * 60e3 });
  const q = new TaskQueue(app);
  q.add('task');
  q.start();
  await tick();
  q.event('error', '429: You have used today\'s 100 free requests');
  assert.equal(q.items[0].status, 'sleeping');
  q.pause();
});

test('without night shift, running out of models fails the task as before', async () => {
  localStorage.clear();
  const app = fakeApp({ nightShift: false });
  const q = new TaskQueue(app);
  q.add('task');
  q.start();
  await tick();
  q.event('nomodel', 3600e3);
  assert.equal(q.items[0].status, 'failed');
  q.pause();
});

test('night report: free models and subscriptions cost nothing extra; pay-as-you-go keys do', () => {
  const shift = { started: Date.now() - 3 * 3600e3, sleeps: 2, sleptMs: 90 * 60e3 };
  const free = [{ text: 'a', status: 'done', cost: 0.4, models: [{ key: 'gh/x', name: 'X', free: true, provider: 'github-copilot' }, { key: 'anthropic/o', name: 'Opus', free: false, provider: 'anthropic' }] }];
  const r1 = nightReport(free, shift, new Set(['anthropic']));
  assert.equal(r1.extra, 0);
  assert.match(r1.costLine, /\$0 extra/);
  assert.equal(r1.done, 1);
  assert.equal(r1.sleeps, 2);
  const r2 = nightReport([{ ...free[0], models: [{ key: 'openai/g', name: 'G', free: false, provider: 'openai' }] }], shift, new Set());
  assert.equal(r2.extra, 0.4);
  assert.match(r2.costLine, /\$0\.40/);
});
