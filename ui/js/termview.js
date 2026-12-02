// Embedded terminal: classic pi (TUI) or any other coding CLI running in a pseudo-terminal, rendered
// with xterm.js right inside the app window. Exiting pi (or /gui) returns to the GUI on the same session.

import { invoke, listen } from './bridge.js';
import { h, toast } from './ui.js';
import { toolBadge } from './termlauncher.js';

const views = new Map();
let listening = null;

export function terminalAvailable() {
  return typeof window.Terminal === 'function';
}

function ensureListeners() {
  if (!listening) {
    listening = Promise.all([
      listen('pty-data', (p) => views.get(p.id)?.term.write(p.data)),
      listen('pty-exit', (p) => views.get(p.id)?.exited(p.code)),
    ]);
  }
  return listening;
}

const THEMES = {
  dark: { background: '#111111', foreground: '#e6e6e6', cursor: '#e6e6e6', selectionBackground: '#3a4a66', black: '#1e1e1e', brightBlack: '#6b6b6b' },
  light: { background: '#fbfbfb', foreground: '#1b1b1b', cursor: '#1b1b1b', selectionBackground: '#cfe0ff', black: '#1b1b1b', brightBlack: '#777777' },
};

export class TermView {
  constructor(app, { hint, onExit, onExternal, tool = null }) {
    this.app = app;
    this.tool = tool && tool.id !== 'pi' ? tool : null;
    this.hint = hint;
    this.onExit = onExit;
    this.onExternal = onExternal;
    this.id = 0;
    this.done = false;
  }

  async open({ cwd, session }) {
    const host = h('div.term-host');
    this.el = h('section.term-view',
      h('div.term-bar',
        h('span.term-title', toolBadge(this.tool || { id: 'pi', name: 'pi' }, 22), this.tool ? this.tool.name : 'pi',
          h('small', this.tool ? ` · ${this.tool.maker} · in ${cwd.split(/[\\/]/).pop()}` : ' · TUI on this session')),
        this.hint ? h('span.term-hint', this.hint) : null,
        h('span.spacer'),
        h('span.term-tip', this.tool ? `Exit ${this.tool.name} or click Back to return` : 'Type /gui or exit pi to come back'),
        this.tool ? null : h('button.btn.sm', { title: 'Open the same session in a separate terminal window instead', on: { click: () => this.external() } }, 'Pop out'),
        h('button.btn.sm.primary', { on: { click: () => this.back() } }, 'Back to GUI')),
      host);
    document.getElementById('main').append(this.el);
    const theme = document.documentElement.dataset.theme === 'light' ? THEMES.light : THEMES.dark;
    this.term = new window.Terminal({
      fontFamily: '"Cascadia Code", "Cascadia Mono", Consolas, "JetBrains Mono", monospace',
      fontSize: Math.max(12, (this.app.settings.fontSize || 14) - 1),
      cursorBlink: true,
      scrollback: 10000,
      allowProposedApi: true,
      macOptionIsMeta: true,
      theme,
    });
    if (window.FitAddon?.FitAddon) {
      this.fit = new window.FitAddon.FitAddon();
      this.term.loadAddon(this.fit);
    }
    this.term.open(host);
    this.doFit();
    await ensureListeners();
    try {
      this.id = await invoke('pty_start', { cwd, session: this.tool ? null : session || null, cols: this.term.cols, rows: this.term.rows, tool: this.tool?.id || null });
    } catch (e) {
      this.el.remove();
      throw e;
    }
    views.set(this.id, this);
    this.term.onData((d) => invoke('pty_write', { id: this.id, data: d }).catch(() => {}));
    this.term.onResize(({ cols, rows }) => invoke('pty_resize', { id: this.id, cols, rows }).catch(() => {}));
    this.ro = new ResizeObserver(() => this.doFit());
    this.ro.observe(host);
    this.term.focus();
  }

  doFit() {
    try { this.fit?.fit(); } catch { /* not visible yet */ }
  }

  exited() {
    if (this.done) return;
    this.done = true;
    views.delete(this.id);
    this.ro?.disconnect();
    try { this.term?.dispose(); } catch { /* ignore */ }
    this.el?.remove();
    this.onExit?.();
  }

  back() {
    if (this.done) return;
    invoke('pty_kill', { id: this.id }).catch(() => {});
    // Normally pty-exit arrives right away; don't leave the user stuck if it doesn't.
    setTimeout(() => this.exited(), 1500);
  }

  external() {
    if (this.done) return;
    const after = this.onExit;
    this.onExit = () => this.onExternal?.();
    invoke('pty_kill', { id: this.id }).catch(() => {});
    setTimeout(() => this.exited(), 1500);
    void after;
  }
}

export function warnNoXterm() {
  toast('The in-app terminal component is missing (xterm.js was not downloaded during install), so a separate terminal window was used. Re-run install.ps1 with internet access to enable it.', 'warning', { timeout: 9000 });
}
