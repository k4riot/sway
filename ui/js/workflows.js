// Built-in workflows: Superpowers (brainstorm → plan → TDD → review → verify) and CLI-Anything
// (agent-native CLIs for any software, plus CLI-Hub). Sway installs them on first run, keeps them
// updated weekly, and shows their status in Plugins → Built into Sway.
import { invoke } from './bridge.js';
import { toast, modeKey } from './ui.js';

export const WORKFLOWS = [
  {
    id: 'superpowers', name: 'Superpowers', repo: 'obra/superpowers', key: 'superpowers',
    desc: 'A complete way of working: brainstorms what you want with you, writes a plan, builds it test-first, reviews it and verifies before calling it done.',
    meta: 'Skills',
  },
  {
    id: 'cli-anything', name: 'CLI-Anything', repo: 'HKUDS/CLI-Anything', key: 'cliAnything',
    desc: 'Turns any software into a command-line tool the AI can drive reliably: /cli-anything <app or repo> builds one, /cli-anything:refine improves it.',
    meta: '/cli-anything',
  },
  {
    id: 'cli-hub', name: 'CLI-Hub', repo: 'HKUDS/CLI-Anything', key: 'cliHub',
    desc: 'Ready-made agent CLIs for GIMP, Blender, LibreOffice, Audacity, OBS, Godot, Zotero and more. The AI finds and installs the right one instead of clicking through the app.',
    meta: 'cli-hub',
  },
];

// Per mode: private mode has its own pi folder, so it installs and updates its own copy.
const LAST = () => modeKey('sway.workflows.last.v1');

export function wfSettings(app) {
  const w = app.settings.workflows && typeof app.settings.workflows === 'object' ? app.settings.workflows : {};
  return { auto: w.auto !== false, superpowers: w.superpowers !== false, cliAnything: w.cliAnything !== false, cliHub: w.cliHub !== false };
}

export async function workflowStatus() {
  try { return await invoke('workflow_status'); } catch { return null; }
}

/** Install or update one workflow; reload pi afterwards so it's active right away. */
export async function installWorkflow(app, id, { quiet = false } = {}) {
  const wf = WORKFLOWS.find((w) => w.id === id);
  if (!quiet) toast(`Installing ${wf?.name || id}…`, 'info', { timeout: 2500 });
  app.activity?.log('info', `Installing ${wf?.name || id}`);
  try {
    await invoke('workflow_install', { which: id });
    app.activity?.log('ok', `${wf?.name || id} installed`);
    return true;
  } catch (e) {
    // Never fail silently: say what broke and how to fix it.
    app.activity?.log('err', `${wf?.name || id} didn't install`, String(e));
    toast(`${wf?.name || id} didn't install: ${String(e).split('\n').slice(-3).join(' ')}`, 'error', { timeout: 12000, actions: [{ label: 'Retry', run: () => installWorkflow(app, id).then((ok) => ok && reloadWhenIdle(app)) }] });
    return false;
  }
}

/** New workflows load when pi restarts. Only restart by itself in an empty chat, never mid-conversation
 *  (a restart redraws the chat and would drop your sign-off cards); otherwise offer it. */
function reloadWhenIdle(app) {
  const busy = () => app.state.isStreaming || app.queue?.running || document.querySelector('.signoff:not(.done)');
  const empty = () => !document.querySelector('#transcript .msg');
  if (!busy() && empty()) { app.reload({ quiet: true }).then(() => toast('Superpowers and CLI-Anything are ready.', 'success', { timeout: 4000 })); return; }
  toast('Superpowers and CLI-Anything are installed. They switch on in your next chat.', 'success', { timeout: 12000, actions: [{ label: 'Reload now', run: () => app.reload() }] });
}

/** On startup: install what's missing (once), and update everything about once a week. */
export async function ensureWorkflows(app) {
  const cfg = wfSettings(app);
  if (!cfg.auto) return;
  const st = await workflowStatus();
  if (!st) return;
  let last = {};
  try { last = JSON.parse(localStorage.getItem(LAST()) || '{}'); } catch {}
  const week = 7 * 864e5;
  const want = [
    cfg.superpowers && (!st.superpowers || Date.now() - (last.superpowers || 0) > week) && 'superpowers',
    cfg.cliAnything && (!st.cliAnything || Date.now() - (last['cli-anything'] || 0) > week) && 'cli-anything',
    cfg.cliHub && (!st.cliHub || Date.now() - (last['cli-hub'] || 0) > week) && 'cli-hub',
  ].filter(Boolean);
  // Don't retry a failed install every launch: once a day is enough (the error was already shown).
  const todo = want.filter((id) => Date.now() - (last[`fail:${id}`] || 0) > 864e5);
  if (!todo.length) return;
  const missing = todo.filter((id) => !st[WORKFLOWS.find((w) => w.id === id).key]);
  if (missing.length) toast(`Setting up ${missing.map((id) => WORKFLOWS.find((w) => w.id === id).name).join(', ')} in the background…`, 'info', { timeout: 4000 });
  let changed = false;
  for (const id of todo) {
    const ok = await installWorkflow(app, id, { quiet: true });
    last[ok ? id : `fail:${id}`] = Date.now();
    changed ||= ok && missing.includes(id);
  }
  try { localStorage.setItem(LAST(), JSON.stringify(last)); } catch {}
  if (changed) reloadWhenIdle(app);
}
