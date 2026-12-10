// End-to-end: the real pi coding agent, driven over RPC exactly the way Sway drives it, against a scripted fake
// model (an OpenAI-compatible server on localhost) with Sway's real guard extension installed.
//
//   PI_BIN=/path/to/pi node --test --test-force-exit tests/e2e/pi.e2e.mjs
//
// PI_BIN defaults to `pi` on PATH. CI installs @earendil-works/pi-coding-agent first. Nothing here needs an account,
// a network connection beyond localhost, or a real model.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PI = process.env.PI_BIN || 'pi';
const TIMEOUT = 60_000;

// ── The fake model ────────────────────────────────────────────────────────────
// Each scenario is picked by a keyword in the user's first message. A scenario is a list of steps; the step used is
// the number of tool results already in the conversation, so step 0 answers the prompt and step N answers the Nth
// tool result.
const SCRIPTS = {
  hello: [() => ({ text: 'HELLO FROM THE FAKE MODEL' })],
  makefile: [
    () => ({ tool: 'write', args: { path: 'hello.txt', content: 'made by sway e2e\n' } }),
    () => ({ text: 'Wrote hello.txt' }),
  ],
  cleanup: [
    () => ({ tool: 'bash', args: { command: 'rm -rf build' } }),
    (last) => ({ text: 'TOOL SAID: ' + last.slice(0, 300) }),
  ],
  wipeout: [
    () => ({ tool: 'bash', args: { command: 'rm -rf ../neighbour' } }),
    (last) => ({ text: 'TOOL SAID: ' + last.slice(0, 300) }),
  ],
  readback: [
    () => ({ tool: 'read', args: { path: 'notes.md' } }),
    (last) => ({ text: last.includes('secret-word-42') ? 'FOUND THE WORD' : 'MISSING THE WORD' }),
  ],
};

function textOf(content) {
  if (typeof content === 'string') return content;
  return (content || []).map((c) => c.text || '').join('');
}

let server;
let port;
const seen = [];

function startModel() {
  return new Promise((resolve) => {
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        const j = JSON.parse(body || '{}');
        const msgs = j.messages || [];
        const first = textOf(msgs.find((m) => m.role === 'user')?.content).toLowerCase();
        const tools = msgs.filter((m) => m.role === 'tool');
        const name = Object.keys(SCRIPTS).find((k) => first.includes(k)) || 'hello';
        seen.push({ name, step: tools.length, toolNames: (j.tools || []).map((t) => t.function?.name) });
        const stepFn = SCRIPTS[name][Math.min(tools.length, SCRIPTS[name].length - 1)];
        const step = stepFn(textOf(tools.at(-1)?.content));
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const id = 'c' + seen.length;
        const chunk = (delta, finish) =>
          res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created: 0, model: j.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
        if (step.tool) {
          chunk({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_' + seen.length, type: 'function', function: { name: step.tool, arguments: JSON.stringify(step.args) } }] }, null);
          chunk({}, 'tool_calls');
        } else {
          chunk({ role: 'assistant', content: step.text }, null);
          chunk({}, 'stop');
        }
        res.end('data: [DONE]\n\n');
      });
    });
    server.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      resolve();
    });
  });
}

// On Windows a directory cannot be removed while any process holds a handle in it, or has it as its cwd, so
// cleanup retries for a moment and never fails a test on its own.
function rmTree(p) {
  try {
    rmSync(p, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
  } catch (e) {
    if (process.env.E2E_DEBUG) console.error(`cleanup left ${p} behind (${e.code})`);
  }
}

// `shell: true` on win32 means the child is cmd.exe and pi is its grandchild: pi.kill() would leave the real pi
// running, still holding the agent dir and the work dir open.
function killTree(child) {
  if (process.platform === 'win32' && child.pid) {
    try {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {}
  }
  try {
    child.kill();
  } catch {}
}

// ── Driving pi like Sway does ─────────────────────────────────────────────────
function agentDir(guard) {
  const dir = mkdtempSync(join(tmpdir(), 'sway-e2e-agent-'));
  mkdirSync(join(dir, 'extensions'));
  writeFileSync(
    join(dir, 'models.json'),
    JSON.stringify({
      providers: {
        fake: {
          baseUrl: `http://127.0.0.1:${port}/v1`,
          api: 'openai-completions',
          apiKey: 'not-a-real-key',
          models: [{ id: 'm', name: 'Fake', contextWindow: 100000, maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, input: ['text'] }],
        },
      },
    }),
  );
  copyFileSync(join(ROOT, 'extension', 'sway-guard.ts'), join(dir, 'extensions', 'sway-guard.ts'));
  if (guard) writeFileSync(join(dir, 'sway-guard.json'), JSON.stringify(guard));
  return dir;
}

/** Runs one prompt to the end. `answer` replies to the guard's question ('none' = dismiss it). */
function run(prompt, { cwd, answer, guard } = {}) {
  const agent = agentDir(guard);
  const work = cwd || mkdtempSync(join(tmpdir(), 'sway-e2e-work-'));
  return new Promise((resolve, reject) => {
    const pi = spawn(PI, ['--mode', 'rpc', '--no-session', '--no-skills', '--no-context-files', '--model', 'fake/m', '--agent-dir', agent], {
      cwd: work,
      env: { ...process.env, PI_CODING_AGENT_DIR: agent, PI_TELEMETRY: '0' },
      shell: process.platform === 'win32',
    });
    const out = { work, asked: [], events: [], final: '', stderr: '' };
    let buf = '';
    let sent = false;
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killTree(pi);
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        rmTree(agent);
        err ? reject(err) : resolve(out);
      };
      // Wait for the process to actually be gone, or Windows refuses to remove its files.
      if (pi.exitCode !== null || pi.signalCode !== null) cleanup();
      else {
        pi.once('exit', cleanup);
        setTimeout(cleanup, 5000).unref();
      }
    };
    const timer = setTimeout(() => finish(new Error(`pi timed out. stderr:\n${out.stderr.slice(-2000)}`)), TIMEOUT);
    const send = (obj) => pi.stdin.write(JSON.stringify(obj) + '\n');
    pi.stderr.on('data', (d) => (out.stderr += d));
    pi.on('error', finish);
    pi.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let ev;
        try {
          ev = JSON.parse(line);
        } catch {
          continue;
        }
        out.events.push(ev.type);
        if (ev.type === 'extension_ui_request' && ev.method === 'select') {
          out.asked.push(ev.title);
          send(answer === 'none' || !answer ? { type: 'extension_ui_response', id: ev.id, cancelled: true } : { type: 'extension_ui_response', id: ev.id, value: answer });
        }
        if (ev.type === 'message_end' && ev.message?.role === 'assistant') {
          const t = textOf((ev.message.content || []).filter((c) => c.type === 'text'));
          if (t) out.final = t;
        }
        if (ev.type === 'agent_end') finish();
      }
    });
    // pi is ready once it answers a state request, the same handshake Sway waits for.
    const poll = setInterval(() => {
      if (sent) return clearInterval(poll);
      send({ id: 'state', type: 'get_state' });
    }, 300);
    pi.stdout.on('data', function ready(d) {
      if (!sent && String(d).includes('"get_state"')) {
        sent = true;
        clearInterval(poll);
        pi.stdout.off('data', ready);
        send({ id: 'p', type: 'prompt', message: prompt });
      }
    });
  });
}

before(startModel);
after(() => server?.close());

// ── Scenarios ─────────────────────────────────────────────────────────────────
test('a plain reply streams back over RPC', async () => {
  const r = await run('hello there');
  assert.equal(r.final, 'HELLO FROM THE FAKE MODEL');
  assert.ok(r.events.includes('agent_start'), 'agent_start event');
  assert.ok(r.events.includes('message_update'), 'streamed updates');
});

test('the agent can create a file in the project', async () => {
  const r = await run('makefile please');
  assert.equal(readFileSync(join(r.work, 'hello.txt'), 'utf8'), 'made by sway e2e\n');
  assert.equal(r.final, 'Wrote hello.txt');
});

test('the agent reads project files', async () => {
  const work = mkdtempSync(join(tmpdir(), 'sway-e2e-work-'));
  writeFileSync(join(work, 'notes.md'), 'the word is secret-word-42\n');
  const r = await run('readback the notes', { cwd: work });
  assert.equal(r.final, 'FOUND THE WORD');
});

function withBuild() {
  const work = mkdtempSync(join(tmpdir(), 'sway-e2e-work-'));
  mkdirSync(join(work, 'build'));
  writeFileSync(join(work, 'build', 'x.txt'), 'x');
  return work;
}

test('the guard asks before rm -rf, and Block keeps the files', async () => {
  const r = await run('cleanup the build', { cwd: withBuild(), answer: 'Block it' });
  assert.equal(r.asked.length, 1, 'asked exactly once');
  assert.match(r.asked[0], /delete|remove|rm/i);
  assert.ok(existsSync(join(r.work, 'build', 'x.txt')), 'build folder survived');
  assert.match(r.final, /block/i, 'the model was told it was blocked');
});

test('the guard lets it through on Allow once', async () => {
  const r = await run('cleanup the build', { cwd: withBuild(), answer: 'Allow once' });
  assert.equal(r.asked.length, 1);
  assert.ok(!existsSync(join(r.work, 'build')), 'build folder removed');
});

test('dismissing the question counts as Block', async () => {
  const r = await run('cleanup the build', { cwd: withBuild(), answer: 'none' });
  assert.ok(existsSync(join(r.work, 'build')), 'build folder survived');
});

test('bypass mode: cleanup inside the project runs without asking', async () => {
  const r = await run('cleanup the build', { cwd: withBuild(), guard: { mode: 'bypass' } });
  assert.equal(r.asked.length, 0, 'not asked');
  assert.ok(!existsSync(join(r.work, 'build')), 'build folder removed');
});

test('bypass mode still asks before deleting outside the project', async () => {
  // Outside the temp folder (which the guard treats as scratch space), so "outside the project" really is.
  mkdirSync(join(ROOT, '.e2e-work'), { recursive: true });
  const parent = mkdtempSync(join(ROOT, '.e2e-work', 'p-'));
  const work = join(parent, 'proj');
  mkdirSync(work);
  mkdirSync(join(parent, 'neighbour'));
  const r = await run('wipeout please', { cwd: work, guard: { mode: 'bypass' }, answer: 'Block it' }).finally(() => {});
  try {
    assert.equal(r.asked.length, 1, 'asked');
    assert.match(r.asked[0], /outside this project/);
    assert.ok(existsSync(join(parent, 'neighbour')), 'neighbour survived');
  } finally {
    rmTree(join(ROOT, '.e2e-work'));
  }
});

test('the model saw the built-in tools', () => {
  const names = new Set(seen.flatMap((s) => s.toolNames || []));
  for (const t of ['read', 'write', 'edit', 'bash']) assert.ok(names.has(t), `tool ${t} offered`);
});
