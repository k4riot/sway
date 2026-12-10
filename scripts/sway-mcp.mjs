#!/usr/bin/env node
// Sway as an MCP server: lets another AI tool (Claude Code, Cursor, Codex, Claude Desktop…) hand tasks to Sway and
// check on them. It talks to the Sway app through its local remote link, so Sway must be open with the phone
// remote turned on (/phone). Set SWAY_URL to the link Sway shows (the 127.0.0.1 one), e.g.
//   SWAY_URL="http://127.0.0.1:7861/?k=..." node sway-mcp.mjs
// Speaks MCP over stdio (JSON-RPC 2.0, one message per line). No dependencies.

import readline from 'node:readline';

const RAW = process.env.SWAY_URL || '';
let base = null;
let key = '';
try { const u = new URL(RAW); base = `${u.protocol}//${u.host}`; key = u.searchParams.get('k') || ''; } catch { /* reported on use */ }

const TOOLS = [
  { name: 'sway_status', description: 'What Sway is doing now: state, current task, model, the last messages and the queue.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'sway_run_task', description: 'Give Sway a coding task to do now in its open project (it routes to the best available model and checks the result). If Sway is busy, the task is queued.', inputSchema: { type: 'object', properties: { task: { type: 'string', description: 'What Sway should do, in plain words.' } }, required: ['task'], additionalProperties: false } },
  { name: 'sway_queue_task', description: 'Add a task to Sway\'s queue (runs after the current work, unattended).', inputSchema: { type: 'object', properties: { task: { type: 'string' } }, required: ['task'], additionalProperties: false } },
  { name: 'sway_stop', description: 'Stop what Sway is doing right now.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
];

async function api(path, body) {
  if (!base || !key) throw new Error('Set SWAY_URL to the link Sway shows under /phone (turn the phone remote on first).');
  const url = `${base}${path}?k=${encodeURIComponent(key)}`;
  const r = await fetch(url, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  if (r.status === 403) throw new Error('Sway rejected the key: open /phone in Sway again and copy the new link into SWAY_URL.');
  if (!r.ok) throw new Error(`Sway answered ${r.status}`);
  return r.json();
}

function describe(s) {
  if (!s || !s.state) return 'Sway is open but has nothing to report yet.';
  const lines = [`State: ${s.stateLabel || s.state}${s.now ? ` (${s.now})` : ''}`, `Chat: ${s.title || '-'} · folder ${s.folder || '-'} · model ${s.model || '-'}`];
  if (s.signoff) lines.push(`Waiting for the user to sign off: ${s.signoff}`);
  for (const m of (s.messages || []).slice(-4)) lines.push(`${m.role === 'user' ? 'User' : 'Sway'}: ${String(m.text).slice(0, 600)}`);
  if (s.queue?.length) lines.push(`Queue: ${s.queue.map((q) => `${q.text} [${q.status}]`).join('; ')}`);
  return lines.join('\n');
}

async function call(name, args = {}) {
  switch (name) {
    case 'sway_status': return describe(await api('/api/state'));
    case 'sway_run_task': await api('/api/cmd', { type: 'prompt', text: String(args.task || '') }); return 'Sway got the task. Use sway_status to follow it.';
    case 'sway_queue_task': await api('/api/cmd', { type: 'queue', text: String(args.task || '') }); return 'Added to Sway\'s queue.';
    case 'sway_stop': await api('/api/cmd', { type: 'stop' }); return 'Asked Sway to stop.';
    default: throw new Error(`Unknown tool ${name}`);
  }
}

const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  let req;
  try { req = JSON.parse(line); } catch { return; }
  const { id, method, params } = req;
  if (id === undefined) return; // notifications (initialized, cancelled…)
  try {
    if (method === 'initialize') send({ id, result: { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'sway', version: '1.0.0' } } });
    else if (method === 'tools/list') send({ id, result: { tools: TOOLS } });
    else if (method === 'tools/call') {
      try { send({ id, result: { content: [{ type: 'text', text: await call(params?.name, params?.arguments) }] } }); }
      catch (e) { send({ id, result: { content: [{ type: 'text', text: String(e.message || e) }], isError: true } }); }
    } else if (method === 'ping') send({ id, result: {} });
    else send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
  } catch (e) { send({ id, error: { code: -32603, message: String(e.message || e) } }); }
});
