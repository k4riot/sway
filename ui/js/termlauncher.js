// Terminal mode launcher: every coding CLI found on this PC as a big tile. Clicking one runs it in
// the embedded terminal, in the current folder (pi takes over the current session, as before).

import { invoke } from './bridge.js';
import { h, ICONS, toast, inputDialog, confirmDialog, baseName } from './ui.js';

/** Monogram badges (not the vendors' logos): a glyph and two gradient colors per tool. */
const STYLE = {
  pi: { glyph: 'π', a: '#3a3a40', b: '#0c0c0f', serif: true },
  codex: { glyph: 'cx', a: '#1fb889', b: '#0b6b52' },
  claude: { glyph: 'cc', a: '#e58a68', b: '#b4532c' },
  opencode: { glyph: 'oc', a: '#4a4a52', b: '#141417' },
  gemini: { glyph: 'gm', a: '#5b8def', b: '#8e5bd9' },
  copilot: { glyph: 'co', a: '#8957e5', b: '#2b2f3a' },
  qwen: { glyph: 'qw', a: '#7a6bff', b: '#3b2fc9' },
  cursor: { glyph: 'cu', a: '#5a5a63', b: '#1a1a1e' },
  crush: { glyph: 'cr', a: '#ff6fae', b: '#7b3ff2' },
  amp: { glyph: 'amp', a: '#ff7a45', b: '#c2301e' },
  droid: { glyph: 'dr', a: '#f5a524', b: '#a35a00' },
  kimi: { glyph: 'ki', a: '#3d7bff', b: '#1b2f7a' },
  kilo: { glyph: 'kc', a: '#f0c419', b: '#9a7400' },
  cline: { glyph: 'cl', a: '#2fb5d2', b: '#13607a' },
  auggie: { glyph: 'au', a: '#36c37a', b: '#16683d' },
  goose: { glyph: 'gs', a: '#9aa4b2', b: '#3b4250' },
  aider: { glyph: 'ai', a: '#4cc552', b: '#1f6e24' },
};

const PALETTE = [['#6d7cff', '#3340b8'], ['#ff8a5b', '#b8431c'], ['#2fc4a8', '#147563'], ['#c56bff', '#6a24a8'], ['#ffb547', '#a86a06']];

function styleFor(t) {
  if (STYLE[t.id]) return STYLE[t.id];
  const words = t.name.trim().split(/[\s\-_]+/).filter(Boolean);
  const glyph = (words.length > 1 ? words[0][0] + words[1][0] : t.name.slice(0, 2)).toLowerCase();
  const [a, b] = PALETTE[[...t.name].reduce((n, c) => n + c.charCodeAt(0), 0) % PALETTE.length];
  return { glyph, a, b };
}

export function toolBadge(t, size = 96) {
  const s = styleFor(t);
  const el = h('div.tl-badge' + (s.serif ? '.serif' : '') + (s.glyph.length > 2 ? '.long' : ''), { 'aria-hidden': 'true' }, h('span', s.glyph));
  // Custom properties need setProperty (plain style assignment ignores them).
  el.style.setProperty('--a', s.a);
  el.style.setProperty('--b', s.b);
  el.style.setProperty('--size', size + 'px');
  return el;
}

export class TerminalLauncher {
  constructor(app) {
    this.app = app;
    this.el = null;
    this.tools = [];
  }

  get open() { return !!this.el?.isConnected; }

  async show() {
    if (this.open) { this.close(); return; }
    this.app.brain?.close();
    this.app.graph?.close();
    this.grid = h('div.tl-grid', h('div.tl-loading', 'Looking for coding CLIs…'));
    const folder = this.app.state.cwd || '';
    this.el = h('section.term-launch', { tabindex: '-1' },
      h('div.tl-head',
        h('div',
          h('h1', 'Terminal mode'),
          h('p', 'Pick a coding agent. It opens right here, in ', h('b', { title: folder }, baseName(folder) || 'this folder'), '.')),
        h('span.spacer'),
        h('button.btn.sm', { title: 'Look for newly installed CLIs', on: { click: () => this.refresh() } }, 'Rescan'),
        h('button.icon-btn', { title: 'Close (Esc)', html: ICONS.x, on: { click: () => this.close() } })),
      this.grid,
      h('label.tl-handoff', { title: 'When Claude Code, Codex or another CLI says it hit its usage limit, Sway closes it and carries on with the same task in the chat, handing over its conversation' },
        h('input', { type: 'checkbox', checked: this.app.settings.autoHandoff !== false, on: { change: (e) => this.app.updateSettings({ autoHandoff: e.target.checked }) } }),
        h('span', h('b', 'Auto hand-off'), ': when a CLI hits its usage limit, Sway takes the task over in the chat')),
      h('div.tl-foot', this.app.isPrivate
        ? 'Private mode: tools marked "private" keep their own history here; the others share theirs with normal mode.'
        : 'Shortcut: press 1–9 to open a tool. pi takes over the current chat; it comes back when you type /gui or exit.'));
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); this.close(); }
      const n = Number(e.key);
      if (n >= 1 && n <= 9 && !e.ctrlKey && !e.altKey && !e.metaKey && this.tools[n - 1]) { e.preventDefault(); this.launch(this.tools[n - 1]); }
    });
    document.getElementById('main').append(this.el);
    document.getElementById('btn-terminal')?.classList.add('on');
    this.el.focus();
    await this.refresh();
  }

  close() {
    this.el?.remove();
    this.el = null;
    document.getElementById('btn-terminal')?.classList.remove('on');
  }

  async refresh() {
    try { this.tools = await invoke('list_tools'); } catch (e) { toast(`Couldn't list tools: ${e}`, 'error'); this.tools = []; }
    this.render();
  }

  render() {
    if (!this.grid) return;
    const tiles = this.tools.map((t, i) => {
      const tile = h('button.tl-tile', {
        type: 'button', title: `${t.name} · ${t.path}`,
        on: { click: () => this.launch(t), contextmenu: (e) => { if (t.custom) { e.preventDefault(); this.removeCustom(t); } } },
      },
      i < 9 ? h('span.tl-key', String(i + 1)) : null,
      toolBadge(t),
      h('span.tl-name', t.name),
      h('span.tl-maker', t.maker),
      this.app.isPrivate ? h('span.tl-priv' + (t.privateIsolated ? '.on' : ''), t.privateIsolated ? 'private' : 'shared') : null);
      return tile;
    });
    tiles.push(h('button.tl-tile.add', { type: 'button', title: 'Add any other command-line tool', on: { click: () => this.addCustom() } },
      h('div.tl-badge.plus', h('span', '+')),
      h('span.tl-name', 'Add a tool'),
      h('span.tl-maker', 'Any CLI on your PC')));
    this.grid.replaceChildren(...tiles);
    if (!this.tools.length) this.grid.prepend(h('div.tl-loading', 'No coding CLIs found. Install one (e.g. npm i -g @openai/codex) and click Rescan, or add a tool.'));
  }

  async launch(t) {
    this.close();
    await this.app.openTool(t);
  }

  async addCustom() {
    const command = await inputDialog({ title: 'Add a terminal tool', placeholder: 'Command or full path, e.g. aichat or C:\\tools\\agent.exe', okLabel: 'Next', help: 'Any command-line program. It runs in the embedded terminal in the current folder.' });
    if (!command?.trim()) return;
    const name = await inputDialog({ title: 'Name it', value: command.trim().split(/[\\/]/).pop().replace(/\.(exe|cmd|bat)$/i, ''), okLabel: 'Add' });
    if (name == null) return;
    const list = [...(this.app.settings.customTools || []), { name: name.trim() || command.trim(), command: command.trim() }];
    await this.app.updateSettings({ customTools: list });
    await this.refresh();
    if (!this.tools.some((t) => t.custom && t.name === (name.trim() || command.trim()))) toast(`Couldn't find “${command.trim()}”. Check the command or use the full path.`, 'warning');
  }

  async removeCustom(t) {
    if (!(await confirmDialog({ title: `Remove ${t.name}?`, message: 'It is only removed from this launcher; nothing is uninstalled.', okLabel: 'Remove', danger: true }))) return;
    const i = Number(t.id.split(':')[1]);
    const list = (this.app.settings.customTools || []).filter((_, j) => j !== i);
    await this.app.updateSettings({ customTools: list });
    await this.refresh();
  }
}
