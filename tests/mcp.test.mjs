import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';

test('the MCP server lists tools and forwards tasks to Sway', async () => {
  const got = [];
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.searchParams.get('k') !== 'K') { res.writeHead(403); res.end(); return; }
    if (u.pathname === '/api/state') { res.end(JSON.stringify({ state: 'working', stateLabel: 'Working', now: 'editing a.ts', title: 'T', messages: [] })); return; }
    let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { got.push(JSON.parse(b)); res.end('{"ok":true}'); });
  });
  await new Promise((r) => srv.listen(0, r));
  const port = srv.address().port;
  const p = spawn(process.execPath, [new URL('../scripts/sway-mcp.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')], { env: { ...process.env, SWAY_URL: `http://127.0.0.1:${port}/?k=K` } });
  const lines = [];
  p.stdout.on('data', (d) => lines.push(...String(d).split('\n').filter(Boolean)));
  const ask = (o) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
  ask({ id: 1, method: 'initialize', params: {} });
  ask({ id: 2, method: 'tools/list' });
  ask({ id: 3, method: 'tools/call', params: { name: 'sway_status', arguments: {} } });
  ask({ id: 4, method: 'tools/call', params: { name: 'sway_run_task', arguments: { task: 'fix it' } } });
  for (let i = 0; i < 50 && lines.length < 4; i++) await new Promise((r) => setTimeout(r, 100));
  p.kill();
  srv.close();
  const byId = Object.fromEntries(lines.map((l) => JSON.parse(l)).map((m) => [m.id, m]));
  assert.equal(byId[2].result.tools.length, 4);
  assert.match(byId[3].result.content[0].text, /Working \(editing a\.ts\)/);
  assert.deepEqual(got, [{ type: 'prompt', text: 'fix it' }]);
});
