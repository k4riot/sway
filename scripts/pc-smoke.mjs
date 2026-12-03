// CI smoke test for the PC-control helper: compiles the C# through PowerShell and runs real actions.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const mod = await import('../extension/pi-pc.ts');
const dir = mkdtempSync(join(tmpdir(), 'swaypc-'));
writeFileSync(join(dir, 'SwayPc.cs'), mod.CSHARP);
writeFileSync(join(dir, 'host.ps1'), mod.PS_HOST);
const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-File', join(dir, 'host.ps1')], { stdio: ['pipe', 'pipe', 'inherit'] });
const rl = createInterface({ input: p.stdout });
const lines = [];
let wake = null;
rl.on('line', (l) => { lines.push(l); wake?.(); });
const next = async () => { while (!lines.length) await new Promise((r) => (wake = r)); return lines.shift(); };
const first = await next();
if (first !== 'READY') { console.error('Helper failed:', first.startsWith('FATAL ') ? Buffer.from(first.slice(6), 'base64').toString() : first); process.exit(1); }
const call = async (cmd) => { p.stdin.write(Buffer.from(JSON.stringify(cmd)).toString('base64') + '\n'); return JSON.parse(Buffer.from(await next(), 'base64').toString()); };
let failed = 0;
for (const [cmd, must] of [[{ action: 'ping' }, true], [{ action: 'screens' }, true], [{ action: 'windows' }, true], [{ action: 'cursor' }, true], [{ action: 'clipboard_set', text: 'sway' }, false], [{ action: 'clipboard_get' }, false], [{ action: 'screenshot', max: 800 }, false], [{ action: 'open', target: 'notepad' }, false], [{ action: 'wait', ms: 1500 }, true], [{ action: 'elements', window: 'notepad', max: 30 }, false], [{ action: 'type', text: 'hello from sway' }, false], [{ action: 'key', keys: 'ctrl+a' }, false], [{ action: 'window', window: 'notepad', state: 'close' }, false], [{ action: 'nope' }, null]]) {
  const r = await call(cmd);
  const show = typeof r.r === 'string' ? r.r.slice(0, 160) : JSON.stringify(r.r)?.slice(0, 160);
  console.log(`${r.ok ? 'ok  ' : 'ERR '} ${cmd.action}: ${r.ok ? show : r.error}`);
  if (must === true && !r.ok) failed++;
  if (must === null && r.ok) failed++; // unknown actions must error
}
p.stdin.end();
process.exit(failed ? 1 : 0);
