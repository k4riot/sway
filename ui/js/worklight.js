// What Sway is doing, everywhere you might look: a "now: editing app.ts · 1m 12s" line in the status bar, the
// window title and the tray tooltip (Working / Done / Needs you), a soft chime when a long task finishes while
// you're in another window, and a nudge when a model has gone quiet for too long.

// (bridge.js is loaded lazily so the pure helpers below can be unit-tested without a window)
const invoke = (cmd, args) => import('./bridge.js').then((m) => m.invoke(cmd, args));

const QUIET_MS = 90_000;

/** Short description of a tool call for the "now" line. */
export function nowText(name, args = {}) {
  const file = (p) => String(p || '').split(/[\\/]/).pop();
  switch (name) {
    case 'read': return `reading ${file(args.path)}`;
    case 'edit': return `editing ${file(args.path)}`;
    case 'write': return `writing ${file(args.path)}`;
    case 'bash': return `running ${String(args.command || '').split('\n')[0].slice(0, 48)}`;
    case 'grep': return `searching for ${String(args.pattern || '').slice(0, 30)}`;
    case 'find': case 'ls': return 'looking through files';
    case 'web_search': return `searching the web for ${String(args.query || '').slice(0, 30)}`;
    case 'web_fetch': return 'reading a web page';
    default: return `using ${name}`;
  }
}

/** "plenty of room", "filling up", "nearly full" for the context meter. */
export function roomWords(pct) {
  if (pct == null) return '';
  if (pct < 50) return 'plenty of room';
  if (pct < 80) return 'filling up';
  return 'nearly full';
}

export function elapsed(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

export class WorkLight {
  constructor(app) {
    this.app = app;
    this.state = 'idle';
    this.now = '';
    this.started = 0;
    this.lastEvent = 0;
    this.toolRunning = false;
    this.warned = false;
    this.el = document.getElementById('st-now');
    setInterval(() => this.tick(), 1000);
  }

  onEvent(ev) {
    this.lastEvent = Date.now();
    switch (ev.type) {
      case 'agent_start':
        this.started = Date.now();
        this.warned = false;
        this.now = 'thinking';
        this.set('working');
        break;
      case 'tool_execution_start':
        this.toolRunning = true;
        this.now = nowText(ev.toolName, ev.args);
        break;
      case 'tool_execution_end':
        this.toolRunning = false;
        this.now = 'thinking';
        break;
      case 'message_update':
        if (ev.assistantMessageEvent?.type === 'text_delta') this.now = 'writing the answer';
        break;
      case 'agent_settled': {
        const long = this.started && Date.now() - this.started > 20_000;
        this.toolRunning = false;
        this.now = '';
        this.set(ev.aborted ? 'idle' : 'done');
        if (!ev.aborted) this.app.sidebar?.mark?.(this.app.state.sessionFile, this.app.routeErr ? 'failed' : 'done');
        if (long && !ev.aborted && !document.hasFocus()) this.chime();
        break;
      }
    }
    this.render();
  }

  /** The app is waiting on you (a question, a sign-off). */
  needsYou(on = true) {
    this.set(on ? 'needs' : this.state === 'needs' ? 'idle' : this.state);
    this.app.sidebar?.mark?.(this.app.state.sessionFile, on ? 'review' : 'done');
    if (on) this.app.telegram?.notify('needs', `Sway needs you: ${(this.app.firstUserText || 'your task').slice(0, 120)}`);
  }

  set(state) {
    if (this.state === state) return;
    this.state = state;
    const task = (this.app.firstUserText || '').slice(0, 60);
    const label = state === 'working' ? `Working${task ? `: ${task}` : ''}` : state === 'done' ? 'Done' : state === 'needs' ? 'Needs you' : 'Ready';
    invoke('set_tray_state', { text: label }).catch(() => {});
    this.app.titleMark = state === 'working' ? '◐ ' : state === 'needs' ? '❓ ' : state === 'done' && !document.hasFocus() ? '✓ ' : '';
    this.app.updateTitle?.();
    if (state === 'done') {
      const clear = () => { window.removeEventListener('focus', clear); if (this.state === 'done') this.set('idle'); };
      if (document.hasFocus()) setTimeout(() => this.state === 'done' && this.set('idle'), 4000);
      else window.addEventListener('focus', clear);
    }
  }

  tick() {
    this.render();
    // A model that has gone silent (no tokens, no tool running) for a long time is probably stuck.
    if (this.state === 'working' && !this.toolRunning && !this.warned && this.lastEvent && Date.now() - this.lastEvent > QUIET_MS) {
      this.warned = true;
      const name = this.app.state.model?.name || 'The model';
      this.app.transcript?.notice?.('warn', `<b>${name.replace(/[<>&]/g, '')} hasn't answered for over a minute and a half.</b> It may be stuck or overloaded.`, [
        { label: 'Switch model and retry', run: () => { this.app.abort?.(); setTimeout(() => import('./chatplus.js').then((m) => m.retryWithMenu(this.app, document.getElementById('btn-send'))), 600); } },
        { label: 'Keep waiting', run: () => { this.warned = false; this.lastEvent = Date.now(); } },
      ]);
    }
  }

  render() {
    if (!this.el) return;
    if (this.state !== 'working') { this.el.hidden = true; return; }
    this.el.hidden = false;
    this.el.textContent = `${this.now || 'working'} · ${elapsed(Date.now() - this.started)}`;
  }

  chime() {
    if (this.app.settings.finishSound === false) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const t = ctx.currentTime;
      [[660, 0], [880, 0.12]].forEach(([f, d]) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + d);
        g.gain.exponentialRampToValueAtTime(0.12, t + d + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.35);
        o.connect(g).connect(ctx.destination);
        o.start(t + d);
        o.stop(t + d + 0.4);
      });
      setTimeout(() => ctx.close(), 1000);
    } catch { /* no audio */ }
  }
}
