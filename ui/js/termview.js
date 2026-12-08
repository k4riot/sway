// Embedded terminal: classic pi (TUI) or any other coding CLI running in a pseudo-terminal, rendered
// with xterm.js right inside the app window. Exiting pi (or /gui) returns to the GUI on the same session.

import { invoke, listen } from './bridge.js';
import { h, toast } from './ui.js';
import { toolBadge } from './termlauncher.js';
import { stripAnsi, detectLimit, handoffPrompt } from './handoff.js';

const views = new Map();
let listening = null;

export function terminalAvailable() {
  return typeof window.Terminal === 'function';
}

function ensureListeners() {
  if (!listening) {
    listening = Promise.all([
      listen('pty-data', (p) => views.get(p.id)?.data(p.data)),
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
    this.recent = '';
    this.handing = null;
  }

  async open({ cwd, session }) {
    this.cwd = cwd;
    this.started = Date.now();
    const host = h('div.term-host');
    this.el = h('section.term-view',
      h('div.term-bar',
        h('span.term-title', toolBadge(this.tool || { id: 'pi', name: 'pi' }, 22), this.tool ? this.tool.name : 'pi',
          h('small', this.tool ? ` · ${this.tool.maker} · in ${cwd.split(/[\\/]/).pop()}` : ' · TUI on this session')),
        this.hint ? h('span.term-hint', this.hint) : null,
        h('span.spacer'),
        h('span.term-tip', this.tool ? `Exit ${this.tool.name} or click Back to return` : 'Type /gui or exit pi to come back'),
        this.tool ? h('button.btn.sm', { title: `Stop ${this.tool.name} and let Sway carry on with the same task in the chat, using any model you have`, on: { click: () => this.handOff('was stopped so another model could take over') } }, 'Hand off') : null,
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

  /** Output from the CLI: shown in xterm, and watched for a usage-limit message (other CLIs only). */
  data(chunk) {
    this.term?.write(chunk);
    if (!this.tool || this.handing || this.declined || this.app.settings.autoHandoff === false) return;
    this.recent = (this.recent + stripAnsi(chunk)).slice(-4000);
    clearTimeout(this.scan);
    // Wait for the output to settle (and ignore the first seconds, when CLIs print banners and tips).
    this.scan = setTimeout(() => {
      if (Date.now() - this.started < 5000 || this.handing) return;
      const hit = detectLimit(this.recent);
      if (hit) this.offer(hit);
    }, 600);
  }

  /** The CLI ran out: count down, then hand the task to the chat (Cancel keeps the terminal). */
  offer(hit) {
    const name = this.tool.name;
    let left = 8;
    const count = h('b', String(left));
    const banner = h('div.handoff-banner', { role: 'alert' },
      h('div', h('strong', `${name} hit its usage limit`), h('small', hit.reset ? ` · resets ${hit.reset}` : '')),
      h('div.handoff-msg', 'Sway will carry on with the same task in the chat, using another model, in ', count, 's.'),
      h('div.handoff-actions',
        h('button.btn.sm.primary', { on: { click: () => go() } }, 'Hand off now'),
        h('button.btn.sm', { on: { click: () => cancel() } }, 'Stay here')));
    this.el.append(banner);
    this.handing = 'offer';
    const timer = setInterval(() => { left -= 1; count.textContent = String(left); if (left <= 0) go(); }, 1000);
    const cancel = () => { clearInterval(timer); banner.remove(); this.handing = null; this.declined = true; this.term?.focus(); };
    const go = () => { clearInterval(timer); banner.remove(); this.handing = null; this.handOff(`hit its usage limit${hit.reset ? ` (it resets ${hit.reset})` : ''}`); };
  }

  /** The last screen of the terminal as plain text. */
  screen(lines = 150) {
    try {
      const b = this.term.buffer.active;
      const out = [];
      for (let i = Math.max(0, b.length - lines); i < b.length; i++) out.push(b.getLine(i)?.translateToString(true) ?? '');
      return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    } catch {
      return this.recent;
    }
  }

  /** Closes the CLI and sends its task, conversation and last screen to the chat. */
  async handOff(reason) {
    if (this.done || this.handing === 'go') return;
    this.handing = 'go';
    const tool = this.tool;
    const screen = this.screen();
    const transcript = await invoke('agent_transcript', { tool: tool.id, cwd: this.cwd }).catch(() => '');
    const prompt = handoffPrompt({ toolName: tool.name, reason, transcript, screen });
    const app = this.app;
    const after = this.onExit;
    this.onExit = () => {
      after?.();
      toast(`${tool.name} handed the task to Sway${transcript ? ' with its conversation' : ''}.`, 'info');
      app.sendPrompt(prompt, []);
    };
    this.back();
  }

  doFit() {
    try { this.fit?.fit(); } catch { /* not visible yet */ }
  }

  exited() {
    if (this.done) return;
    clearTimeout(this.scan);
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
