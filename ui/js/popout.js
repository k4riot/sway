// Pop-out windows: Progress, Knowledge graph, Live view and Activity can each move into their own
// window that you drag anywhere, onto any display. They stay live: the main window streams each panel's
// state to its window. Positions and sizes are remembered, and a pin keeps a window on top.
import { h, toast } from './ui.js';

const T = window.__TAURI__;
const POS = (name) => `sway.popout.${name}.v1`;
export const POPOUTS = {
  progress: { title: 'Sway · Progress', w: 380, h: 620 },
  graph: { title: 'Sway · Knowledge graph', w: 1100, h: 760 },
  live: { title: 'Sway · Live', w: 520, h: 760 },
  activity: { title: 'Sway · Activity', w: 460, h: 820 },
};

// ---------------------------------------------------------------- message bus (Tauri events, or BroadcastChannel in a browser)
const listeners = new Set();
let chan = null;
if (T?.event?.listen) T.event.listen('sway-pop', (e) => listeners.forEach((f) => f(e.payload)));
else if (typeof BroadcastChannel === 'function') { chan = new BroadcastChannel('sway-pop'); chan.onmessage = (e) => listeners.forEach((f) => f(e.data)); }
function send(msg) { if (T?.event?.emit) T.event.emit('sway-pop', msg).catch(() => {}); else chan?.postMessage(msg); }
function on(f) { listeners.add(f); return () => listeners.delete(f); }

// ---------------------------------------------------------------- snapshots of a panel's own state
const SKIP = new Set(['open', 'follow', 'filter', 'query', 'userClosed', 'app', 'el', 'raf', 'tick', 'btn', 'badge', 'list', 'stats', 'search', 'chips', 'stopBtn', 'canvas', 'ctx', 'panel', 'stage', 'overlay', 'ro', 'calls']);
export function snapshot(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SKIP.has(k) || typeof v === 'function' || v instanceof Node) continue;
    try { out[k] = JSON.parse(JSON.stringify(v instanceof Map ? { __map: [...v] } : v instanceof Set ? { __set: [...v] } : v, (key, x) => (x instanceof Node ? undefined : x))); } catch { /* not serializable: skip */ }
  }
  return out;
}
function restore(obj, snap) {
  for (const [k, v] of Object.entries(snap || {})) obj[k] = v && v.__map ? new Map(v.__map) : v && v.__set ? new Set(v.__set) : v;
}

// ---------------------------------------------------------------- main window side
export class PopoutHost {
  constructor(app) {
    this.app = app;
    this.open = new Set();
    this.panels = { progress: () => app.progress, live: () => app.live, activity: () => app.activity };
    this.timers = {};
    on((m) => {
      if (m.to !== 'main') return;
      if (m.type === 'ready') { this.open.add(m.name); this.push(m.name, true); }
      if (m.type === 'closed') {
        this.open.delete(m.name); this.mark(m.name);
        if (m.dock) { if (m.name === 'graph') app.graph?.show(); else app[m.name]?.toggle?.(true); }
      }
      if (m.type === 'prompt') app.composer?.setText(m.text, true);
      if (m.type === 'send') app.sendPrompt?.(m.text, []);
      if (m.type === 'abort') app.pi.send({ type: 'abort' }).catch(() => {});
      if (m.type === 'openFolder') app.openFolder?.();
    });
    // Stream each panel's state to its window whenever it changes (render or a scheduled render),
    // and while a panel is popped out, its in-app copy stays closed: opening it focuses the window.
    for (const [name, get] of Object.entries(this.panels)) {
      const p = get();
      if (!p) continue;
      for (const fn of ['render', 'soon']) {
        if (typeof p[fn] !== 'function') continue;
        const orig = p[fn].bind(p);
        p[fn] = (...a) => { const r = orig(...a); this.push(name); return r; };
      }
      if (typeof p.toggle === 'function') {
        const origToggle = p.toggle.bind(p);
        p.toggle = (force) => {
          if (this.open.has(name) && force !== false) { if (force === undefined) this.pop(name); return; }
          return origToggle(force);
        };
      }
    }
    if (app.graph?.show) {
      const origShow = app.graph.show.bind(app.graph);
      app.graph.show = () => (this.open.has('graph') ? this.pop('graph') : origShow());
    }
    window.addEventListener('beforeunload', () => send({ to: 'all', type: 'main-closing' }));
  }

  popped(name) { return this.open.has(name); }

  push(name, now = false) {
    if (!this.open.has(name)) return;
    clearTimeout(this.timers[name]);
    const go = () => {
      const p = this.panels[name]?.();
      const a = this.app;
      let ctx = {};
      try {
        ctx = JSON.parse(JSON.stringify({
          thinkingLevel: a.state.thinkingLevel, advisorModel: a.advisorModel?.() || null, brainModel: a.brainModel?.() || null,
          advisor: { phase: a.advisor?.phase || null }, lb: a.lb || {}, swarm: a.swarm?.view?.() || null,
        }));
      } catch {}
      send({ to: name, type: 'state', state: p ? snapshot(p) : null, theme: document.documentElement.dataset.theme, cwd: a.state.cwd, model: a.state.model, ctx });
    };
    if (now) go(); else this.timers[name] = setTimeout(go, 120);
  }

  mark(name) {
    const id = { progress: 'btn-progress', graph: 'btn-graph', live: 'btn-live', activity: 'btn-activity' }[name];
    document.getElementById(id)?.classList.toggle('popped', this.open.has(name));
  }

  /** Opens (or focuses) the panel's own window; the in-app copy closes. */
  async pop(name) {
    const spec = POPOUTS[name];
    if (!spec) return;
    if (name === 'progress') this.app.progress?.toggle(false);
    if (name === 'live') this.app.live?.toggle(false);
    if (name === 'activity') this.app.activity?.toggle(false);
    if (name === 'graph' && this.app.graph?.open) this.app.graph.close();
    let pos = {};
    try { pos = JSON.parse(localStorage.getItem(POS(name)) || '{}'); } catch {}
    const url = `index.html?popout=${name}${location.search.includes('mock') ? '&mock' : ''}`;
    const label = `pop-${name}`;
    if (T?.webviewWindow?.WebviewWindow) {
      const existing = await T.webviewWindow.WebviewWindow.getByLabel(label).catch(() => null);
      if (existing) { await existing.unminimize().catch(() => {}); await existing.setFocus().catch(() => {}); return; }
      const w = new T.webviewWindow.WebviewWindow(label, {
        url, title: spec.title, width: pos.w || spec.w, height: pos.h || spec.h, minWidth: 280, minHeight: 240,
        ...(pos.x != null && pos.y != null ? { x: pos.x, y: pos.y } : { center: true }),
        alwaysOnTop: !!pos.pin, decorations: true, resizable: true, focus: true,
      });
      w.once('tauri://error', (e) => toast(`Couldn't open the ${name} window: ${e.payload || e}`, 'error'));
    } else {
      const feat = `popup,width=${pos.w || spec.w},height=${pos.h || spec.h}${pos.x != null ? `,left=${pos.x},top=${pos.y}` : ''}`;
      if (!window.open(url, label, feat)) toast('Your browser blocked the pop-out window.', 'warning');
    }
    this.open.add(name);
    this.mark(name);
  }
}


/** A small "pop out" button for a panel header. */
export function popButton(app, name) {
  return h('button.icon-btn.pop-btn', { title: 'Open in its own window (drag it to any display)', 'aria-label': 'Pop out', on: { click: (e) => { e.stopPropagation(); app.popouts?.pop(name); } } },
    h('span', { html: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-8 8M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/></svg>' }));
}

// ---------------------------------------------------------------- pop-out window side
export async function startPopout(name, { ProgressPanel, LiveView, Activity, GraphView }) {
  const spec = POPOUTS[name] || { title: 'Sway' };
  document.title = spec.title;
  document.body.className = 'popout';
  document.body.replaceChildren();
  const win = T?.window?.getCurrentWindow?.();
  let pinned = false;
  try { pinned = !!JSON.parse(localStorage.getItem(POS(name)) || '{}').pin; } catch {}
  const save = async (patch) => {
    let cur = {};
    try { cur = JSON.parse(localStorage.getItem(POS(name)) || '{}'); } catch {}
    try { localStorage.setItem(POS(name), JSON.stringify({ ...cur, ...patch })); } catch {}
  };
  if (win) {
    const scale = await win.scaleFactor().catch(() => 1);
    win.onMoved(({ payload }) => save({ x: Math.round(payload.x / scale), y: Math.round(payload.y / scale) }));
    win.onResized(({ payload }) => save({ w: Math.round(payload.width / scale), h: Math.round(payload.height / scale) }));
  } else {
    addEventListener('beforeunload', () => save({ x: screenX, y: screenY, w: outerWidth, h: outerHeight }));
  }
  const pin = h('button.icon-btn.pop-pin' + (pinned ? '.on' : ''), { title: 'Keep this window on top', on: { click: async () => {
    pinned = !pinned; pin.classList.toggle('on', pinned); save({ pin: pinned });
    await win?.setAlwaysOnTop(pinned).catch((e) => toast(String(e), 'error'));
  } } }, h('span', { html: '<svg viewBox="0 0 24 24"><path d="M9 4h6l-1 6 4 3v2H6v-2l4-3zM12 15v6"/></svg>' }));
  const status = h('span.pop-status', 'Connecting to Sway…');
  const bar = h('header.pop-bar', h('span.pop-title', spec.title.replace('Sway · ', '')), status, h('span.spacer'), pin,
    h('button.icon-btn', { title: 'Back into the Sway window', on: { click: () => { send({ to: 'main', type: 'closed', name, dock: true }); win ? win.close() : window.close(); } } }, h('span', { html: '<svg viewBox="0 0 24 24"><path d="M10 20H4v-6M4 20l8-8M6 10V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-4"/></svg>' })));
  // The panel classes look for these, as in the main window.
  const host = h('div#main.pop-host', h('div#transcript-wrap.pop-wrap'), h('button#btn-progress', { hidden: true }, h('span.badge')), h('button#btn-live', { hidden: true }), h('button#btn-graph', { hidden: true }), h('button#btn-activity', { hidden: true }));
  document.body.append(bar, host, h('div#toasts', { 'aria-live': 'polite' }), h('div#modal-root'));
  addEventListener('beforeunload', () => send({ to: 'main', type: 'closed', name }));

  // A stand-in for the app: reads come from the main window's state, actions go back to it.
  const app = {
    state: { cwd: new URLSearchParams(location.search).get('cwd') || '', model: null },
    settings: {},
    composer: { setText: (text) => send({ to: 'main', type: 'prompt', text }) },
    sendPrompt: (text) => send({ to: 'main', type: 'send', text }),
    openFolder: () => send({ to: 'main', type: 'openFolder' }),
    pi: { send: (cmd) => { if (cmd?.type === 'abort') send({ to: 'main', type: 'abort' }); return Promise.resolve(); } },
    progress: null, brain: null, pluginsView: null, ctx: {},
    advisorModel: () => app.ctx.advisorModel, brainModel: () => app.ctx.brainModel,
    get advisor() { return app.ctx.advisor || {}; }, get lb() { return app.ctx.lb || {}; },
    swarm: { view: () => app.ctx.swarm, stop: () => send({ to: 'main', type: 'abort' }) },
  };
  let panel = null;
  if (name === 'progress') { panel = new ProgressPanel(app); panel.toggle(true); }
  if (name === 'live') { panel = new LiveView(app); panel.toggle(true); }
  if (name === 'activity') { panel = new Activity(app); panel.toggle(true); panel.el.classList.add('popped-in'); }
  let graph = null;
  on((m) => {
    if (m.type === 'main-closing') { status.textContent = 'Sway closed'; return; }
    if (m.to !== name || m.type !== 'state') return;
    if (m.theme) document.documentElement.dataset.theme = m.theme;
    status.textContent = '';
    app.state.model = m.model || app.state.model;
    app.state.cwd = m.cwd || app.state.cwd;
    app.state.thinkingLevel = m.ctx?.thinkingLevel;
    app.ctx = m.ctx || {};
    if (name === 'graph') {
      if (!graph) { graph = new GraphView(app); graph.show(); graph.lastCwd = app.state.cwd; }
      else if (graph.lastCwd !== app.state.cwd) { graph.lastCwd = app.state.cwd; if (graph.open) graph.refresh(); }
      return;
    }
    restore(panel, m.state);
    if (name === 'progress') panel.el.hidden = false;
    panel.render();
  });
  send({ to: 'main', type: 'ready', name });
  // Graph needs the folder; ask until the main window answers.
  const retry = setInterval(() => { if (status.textContent) send({ to: 'main', type: 'ready', name }); else clearInterval(retry); }, 1500);
}
