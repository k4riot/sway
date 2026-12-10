// Find-anything command palette (Ctrl+K), the keyboard shortcut sheet (Ctrl+/), per-project settings (a default
// model and AGENTS.md instructions for this folder), and settings export / import.

import { invoke } from './bridge.js';
import { h, modal, picker, toast, baseName } from './ui.js';
import { allCommands, findBuiltin } from './commands.js';

const isMac = /Mac/.test(navigator.platform || '');
const MOD = isMac ? '⌘' : 'Ctrl';

export const SHORTCUTS = [
  ['Getting around', [
    [`${MOD}+K`, 'Find any command or action'],
    [`${MOD}+/`, 'This list of shortcuts'],
    [`${MOD}+N`, 'New chat'],
    [`${MOD}+R`, 'Open a past chat'],
    [`${MOD}+Shift+O`, 'Open a folder'],
    [`${MOD}+B`, 'Show or hide the sidebar'],
    [`${MOD}+,`, 'Settings'],
    [`${MOD}+F`, 'Find in this chat'],
    ['Esc', 'Close the open panel, or stop the run'],
  ]],
  ['Writing', [
    ['Enter', 'Send'],
    ['Shift+Enter', 'New line'],
    ['Alt+Enter', 'Send as a follow-up (after the current run)'],
    [`${MOD}+Alt+Enter`, 'Add to the queue'],
    ['↑ / ↓', 'Your earlier messages'],
    ['/', 'Commands'],
    ['@', 'Attach a file from this project'],
    ['!', 'Run a shell command'],
    [`${MOD}+Shift+Space`, 'Talk instead of typing'],
  ]],
  ['Models & view', [
    [`${MOD}+L`, 'Pick a model'],
    [`${MOD}+P`, 'Next model'],
    ['Shift+Tab', 'Change thinking level'],
    [`${MOD}+T`, 'Show or hide thinking'],
    [`${MOD}+O`, 'Expand or collapse tool output'],
    [`${MOD}+J`, 'Progress panel'],
    [`${MOD}+G`, 'Pi Brain'],
    [`${MOD}+Shift+G`, 'Knowledge graph'],
  ]],
];

export function showShortcuts() {
  const body = h('div.modal-body.kb-body', ...SHORTCUTS.map(([group, rows]) => h('div.kb-group',
    h('div.kb-h', group),
    ...rows.map(([keys, what]) => h('div.kb-row', h('span', what), h('span.kb-keys', ...keys.split(/\s*\+\s*(?=\S)/).flatMap((k, i) => (i ? [h('i', '+'), h('kbd', k)] : [h('kbd', k)]))))))));
  modal({ title: 'Keyboard shortcuts', body, wide: true });
}

/** Actions that aren't slash commands, for the palette. */
function actions(app) {
  return [
    { title: 'New chat', group: 'Actions', run: () => app.newSession() },
    { title: 'Review changes / open a pull request', group: 'Actions', keywords: 'diff pr github commit', run: () => app.review.show() },
    { title: 'Phone remote (control Sway from your phone)', group: 'Actions', keywords: 'mobile qr wifi', run: () => app.remote.show() },
    { title: 'Live preview of this app', group: 'Actions', keywords: 'run dev server see page browser click edit', run: () => app.preview.toggle() },
    { title: 'Open a folder…', group: 'Actions', run: () => app.openFolder() },
    { title: 'Compare models on a task', group: 'Actions', keywords: 'versus side by side', run: () => app.compare.open() },
    { title: 'Scheduled tasks', group: 'Actions', keywords: 'cron recurring', run: () => app.scheduler.show() },
    { title: 'Project settings for this folder', group: 'Actions', keywords: 'agents.md instructions default model', run: () => showProjectSettings(app) },
    { title: 'Keyboard shortcuts', group: 'Actions', run: () => showShortcuts() },
    { title: 'Find in this chat', group: 'Actions', run: () => app.find?.open() },
    { title: 'Terminal mode', group: 'Actions', keywords: 'codex claude code cli', run: () => app.launcher?.show() },
    { title: 'Make a highlight reel of this task', group: 'Actions', keywords: 'video tiktok share', run: () => import('./reelui.js').then((m) => m.showReel(app)) },
    { title: 'Report a problem…', group: 'Actions', keywords: 'bug issue feedback', run: () => import('./report.js').then((r) => r.showReport(app)) },
    { title: 'Export settings to a file…', group: 'Actions', keywords: 'backup move pc', run: () => exportSettings(app) },
    { title: 'Import settings from a file…', group: 'Actions', keywords: 'restore move pc', run: () => importSettings(app) },
  ];
}

/** Ctrl+K: every action and command in one searchable list. */
export async function showPalette(app) {
  const cmds = allCommands(app).map((c) => ({ title: `/${c.name}${c.args ? ` ${c.args}` : ''}`, sub: c.desc || '', group: c.source === 'builtin' ? 'Commands' : 'From your extensions, skills and prompts', keywords: `${c.keywords || ''} ${c.name}`, cmd: c }));
  const items = [...actions(app), ...cmds];
  const it = await picker({ title: 'Find anything', placeholder: 'Type what you want to do…', items, wide: true, emptyText: 'Nothing matches. Try other words.' });
  if (!it) return;
  if (it.run) { it.run(); return; }
  const c = it.cmd;
  const b = findBuiltin(c.name);
  // Commands that need something after them go into the box so you can finish typing.
  if (!b || (c.args && c.args.startsWith('<'))) { app.composer.setText(`/${c.name} `, true); app.composer.focus(); return; }
  try { await b.run(app, ''); } catch (e) { toast(e.message || String(e), 'error'); }
}

// ---- per-project settings ----------------------------------------------------------------------------------

const keyOfDir = (cwd) => String(cwd || '').replace(/[\\/]+$/, '').toLowerCase();

export function projectPrefs(app, cwd = app.state.cwd) {
  const all = app.settings.projects && typeof app.settings.projects === 'object' ? app.settings.projects : {};
  return all[keyOfDir(cwd)] || {};
}

async function saveProjectPrefs(app, patch, cwd = app.state.cwd) {
  const all = { ...(app.settings.projects || {}) };
  const k = keyOfDir(cwd);
  all[k] = { ...(all[k] || {}), ...patch };
  await app.updateSettings({ projects: all });
}

/** Called after a folder opens: switch to that project's default model, if it has one. */
export async function applyProjectPrefs(app) {
  const p = projectPrefs(app);
  if (!p.model) return;
  const cur = app.state.model;
  if (cur && `${cur.provider}/${cur.id}` === p.model) return;
  const models = await app.getModels(false, { all: true }).catch(() => []);
  const m = models.find((x) => `${x.provider}/${x.id}` === p.model);
  if (m) { await app.chooseModel(m); }
}

export async function showProjectSettings(app) {
  const cwd = app.state.cwd;
  if (!cwd) { toast('Open a folder first.', 'info'); return; }
  const p = projectPrefs(app);
  const models = await app.getModels(false, { all: true }).catch(() => []);
  let note = '';
  try { note = await invoke('project_note_read', { cwd }); } catch { note = ''; }
  const sel = h('select.pp-model', h('option', { value: '' }, 'Same as everywhere else'), ...models.map((m) => h('option', { value: `${m.provider}/${m.id}`, selected: p.model === `${m.provider}/${m.id}` }, `${m.name || m.id} (${m.provider})`)));
  const area = h('textarea.pp-note', { rows: 12, spellcheck: false, placeholder: 'Rules every model should follow in this project, for example:\n- Use TypeScript strict mode\n- Run `npm test` after changes\n- Never touch the /legacy folder' }, note);
  let links = Array.isArray(p.linked) ? [...p.linked] : [];
  const linkList = h('div.pp-links');
  const drawLinks = () => linkList.replaceChildren(...links.map((f) => h('div.pp-link', h('code', f), h('button.icon-btn.sm', { title: 'Remove', on: { click: () => { links = links.filter((x) => x !== f); drawLinks(); } } }, '✕'))),
    h('button.btn.sm', { on: { click: async () => { const f = await invoke('pick_folder', { start: cwd }).catch(() => null); if (f && f !== cwd && !links.includes(f)) { links.push(f); drawLinks(); } } } }, '+ Link a folder'));
  drawLinks();
  const save = h('button.btn.primary', { on: { click: async () => {
    try {
      await saveProjectPrefs(app, { model: sel.value || null, linked: links });
      await invoke('guard_link', { cwd, folders: links }).catch(() => {});
      if (area.value !== note) await invoke('project_note_write', { cwd, text: area.value });
      m.close();
      toast('Project settings saved.', 'success', { timeout: 1800 });
      if (sel.value) applyProjectPrefs(app);
    } catch (e) { toast(String(e.message || e), 'error'); }
  } } }, 'Save');
  const body = h('div.modal-body.pp-body',
    h('div.pp-h', 'Default model for this folder'), sel,
    h('small.pp-tip', 'Sway switches to it whenever you open this folder.'),
    h('div.pp-h', 'Linked folders ', h('small', '(other projects a task here may also change, e.g. the backend for this frontend)')), linkList,
    h('div.pp-h', 'Project instructions ', h('small', '(saved as AGENTS.md in the folder)')), area,
    h('small.pp-tip', 'Every model reads these at the start of each chat in this folder, so you don\'t have to repeat yourself. Leave it empty to remove the file.'));
  const m = modal({ title: `Project settings · ${baseName(cwd)}`, subtitle: cwd, body, footer: [h('span.spacer'), h('button.btn', { on: { click: () => m.close() } }, 'Cancel'), save], wide: true });
}

// ---- settings export / import ------------------------------------------------------------------------------

// Things that only make sense on this PC, or that are secrets, never leave it.
const LOCAL_ONLY = ['piPath', 'piArgs', 'apiKeys', 'accounts', 'privatePin', 'pinHash', 'lastFolder', 'recentFolders', 'setupDone'];

export function exportable(settings) {
  const out = {};
  for (const [k, v] of Object.entries(settings || {})) if (!LOCAL_ONLY.includes(k) && !/key|token|secret|password|pin/i.test(k)) out[k] = v;
  return { sway: 'settings', version: 1, exported: new Date().toISOString(), settings: out };
}

export async function exportSettings(app) {
  const path = await invoke('save_file_dialog', { defaultName: 'sway-settings.json', extension: 'json' }).catch(() => null);
  if (!path) return;
  try {
    await invoke('settings_file_write', { path, text: JSON.stringify(exportable(app.settings), null, 2) });
    toast('Settings exported. API keys and passwords are never included.', 'success', { timeout: 5000 });
  } catch (e) { toast(String(e), 'error'); }
}

export async function importSettings(app) {
  const paths = await invoke('pick_files').catch(() => []);
  const path = paths?.[0];
  if (!path) return;
  try {
    const data = JSON.parse(await invoke('settings_file_read', { path }));
    if (data?.sway !== 'settings' || typeof data.settings !== 'object') throw new Error('That isn\'t a Sway settings file.');
    const clean = exportable(data.settings).settings;
    await app.updateSettings(clean);
    app.applySettings(app.settings);
    toast(`Imported ${Object.keys(clean).length} settings.`, 'success');
  } catch (e) { toast(String(e.message || e), 'error'); }
}
