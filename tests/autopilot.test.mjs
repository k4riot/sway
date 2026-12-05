import './stubs.mjs';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const { Autopilot } = await import('../ui/js/autopilot.js');

function fakeApp() {
  const sent = [], notices = [];
  const app = {
    state: { isStreaming: false },
    sent, notices,
    transcript: { notice: (kind, html) => notices.push(html) },
    notify: { send() {} },
    activity: { log() {} },
    live: { onBrain() {} },
    sendPrompt: async (m) => { sent.push(m); },
  };
  return app;
}
const tag = (m) => m.startsWith('[Sway Autopilot] ');

test('off: prompts pass through untouched and runs end normally', () => {
  const ap = new Autopilot(fakeApp());
  assert.equal(ap.wrap('fix the bug'), 'fix the bug');
  assert.equal(ap.settled('done'), false);
  assert.equal(ap.next(), false);
});

test('on: the first prompt becomes an interview that carries the request', () => {
  const ap = new Autopilot(fakeApp());
  ap.toggle();
  assert.equal(ap.phase, 'armed');
  const w = ap.wrap('Build a physics engine');
  assert.ok(tag(w));
  assert.match(w, /"""\nBuild a physics engine\n"""/);
  assert.match(w, /ask_user/);
  assert.equal(ap.phase, 'interview');
  assert.equal(ap.wrap('/model x'), '/model x', 'slash commands are never wrapped');
});

test('the interview keeps going until the spec marker, then the build starts and you can leave', () => {
  const app = fakeApp();
  const ap = new Autopilot(app);
  ap.toggle(); ap.wrap('Build a physics engine');
  assert.equal(ap.settled('Which renderer?'), true, 'no review or sign-off mid-interview');
  assert.equal(ap.phase, 'interview');
  assert.equal(app.sent.length, 0);
  assert.equal(ap.settled('Spec written.\n\nAUTOPILOT-SPEC-READY'), true);
  assert.equal(ap.phase, 'building');
  assert.equal(app.sent.length, 1);
  assert.ok(tag(app.sent[0]) && /interview is done/.test(app.sent[0]));
  assert.ok(app.notices.some((n) => /You can leave now/.test(n)));
  assert.equal(ap.unattended, true, 'questions now answer themselves');
});

test('each finished run starts another improvement round instead of the sign-off', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const app = fakeApp();
    const ap = new Autopilot(app);
    ap.toggle(); ap.wrap('x'); ap.settled('AUTOPILOT-SPEC-READY');
    assert.equal(ap.next(), true, 'no sign-off');
    mock.timers.tick(10e3);
    assert.equal(ap.round, 1);
    assert.match(app.sent.at(-1), /Autopilot round 1\./);
    assert.equal(ap.next(), true);
    mock.timers.tick(10e3);
    assert.match(app.sent.at(-1), /Autopilot round 2\./);
  } finally { mock.timers.reset(); }
});

test('turning it off while idle sends the final pass, then the result gets your sign-off', () => {
  const app = fakeApp();
  const ap = new Autopilot(app);
  ap.toggle(); ap.wrap('x'); ap.settled('AUTOPILOT-SPEC-READY');
  ap.toggle();
  assert.equal(ap.phase, 'finishing');
  assert.match(app.sent.at(-1), /turned off/);
  assert.equal(ap.next(), false, 'the final result is signed off normally');
  assert.equal(ap.phase, 'off');
});

test('turning it off mid-run waits for the run to end before the final pass', () => {
  const app = fakeApp();
  const ap = new Autopilot(app);
  ap.toggle(); ap.wrap('x'); ap.settled('AUTOPILOT-SPEC-READY');
  app.state.isStreaming = true;
  const before = app.sent.length;
  ap.toggle();
  assert.equal(app.sent.length, before, 'nothing sent while a run is going');
  app.state.isStreaming = false;
  assert.equal(ap.next(), true);
  assert.match(app.sent.at(-1), /turned off/);
});

test('pressing Stop pauses it until you send a message', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const app = fakeApp();
    const ap = new Autopilot(app);
    ap.toggle(); ap.wrap('x'); ap.settled('AUTOPILOT-SPEC-READY');
    ap.aborted();
    assert.equal(ap.paused, true);
    assert.equal(ap.next(), true);
    mock.timers.tick(60e3);
    assert.equal(ap.round, 0, 'no rounds while paused');
    ap.wrap('go on');
    assert.equal(ap.paused, false);
  } finally { mock.timers.reset(); }
});

test('provider errors retry with backoff, then pause after four in a row', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const app = fakeApp();
    const ap = new Autopilot(app);
    ap.toggle(); ap.wrap('x'); ap.settled('AUTOPILOT-SPEC-READY');
    ap.failed(); mock.timers.tick(100e3);
    assert.equal(ap.round, 1, 'retried once');
    ap.failed(); ap.failed(); ap.failed();
    assert.equal(ap.paused, true);
    assert.ok(app.notices.some((n) => /paused/i.test(n)));
  } finally { mock.timers.reset(); }
});

test('a new chat starts Autopilot over', () => {
  const ap = new Autopilot(fakeApp());
  ap.toggle(); ap.wrap('x'); ap.settled('AUTOPILOT-SPEC-READY'); ap.round = 3;
  ap.reset();
  assert.equal(ap.phase, 'armed');
  assert.equal(ap.round, 0);
});

test('a round limit you set wraps it up exactly like turning it off', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const app = fakeApp();
    app.settings = { autopilot: { maxRounds: 2, autoPickSec: 30 } };
    const ap = new Autopilot(app);
    assert.equal(ap.autoPickMs, 30000);
    ap.toggle(); ap.wrap('x'); ap.settled('AUTOPILOT-SPEC-READY');
    ap.next(); mock.timers.tick(10e3);
    ap.next(); mock.timers.tick(10e3);
    assert.equal(ap.round, 2);
    ap.next(); mock.timers.tick(10e3);
    assert.equal(ap.phase, 'finishing');
    assert.match(app.sent.at(-1), /turned off/);
    assert.equal(ap.next(), false, 'then your normal sign-off');
  } finally { mock.timers.reset(); }
});

test('"wait for me" means unattended questions never auto-answer', () => {
  const app = fakeApp();
  app.settings = { autopilot: { autoPickSec: 0 } };
  assert.equal(new Autopilot(app).autoPickMs, 0);
});
