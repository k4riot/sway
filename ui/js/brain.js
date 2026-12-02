// Brain view: live, Obsidian-style graph of the Pi Brain vault with a note panel to read, edit,
// promote, rate, retire or delete lessons.

import { invoke } from './bridge.js';
import { h, ICONS, toast, confirmDialog, relTime } from './ui.js';
import { renderMarkdown } from './render.js';

const COLORS = {
  lesson: '#a3e635', historical: '#4d5b2e', index: '#f5f5f5', brain: '#e07a4f', procedural: '#e07a4f', team: '#e07a4f',
  project: '#60a5fa', domain: '#facc15', agent: '#c084fc', episode: '#8a8a8a', archive: '#555', other: '#9ca3af',
};
const KIND_FILTERS = [['lesson', 'Lessons'], ['project', 'Projects'], ['domain', 'Domains'], ['agent', 'Agents'], ['episode', 'Episodes'], ['brain', 'Brain']];

function kindOf(n) {
  if (n.kind === 'lesson') return n.status && n.status !== 'active' ? 'historical' : 'lesson';
  if (n.folder === 'Archive') return 'archive';
  if (['procedural', 'team'].includes(n.kind) || n.folder === 'Brain') return 'brain';
  if (n.id === 'VAULT-INDEX' || n.kind === 'index') return 'index';
  return COLORS[n.kind] ? n.kind : (n.folder || '').toLowerCase().replace(/s$/, '') in COLORS ? (n.folder || '').toLowerCase().replace(/s$/, '') : 'other';
}
const filterKey = (k) => (k === 'historical' || k === 'archive' ? 'lesson' : k === 'index' ? 'brain' : k);

// ------------------------------------------------------------------ front matter helpers
function splitFm(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  return m ? { fm: m[1], body: m[2] } : { fm: '', body: text };
}
function fmGet(fm, key) {
  const m = new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(fm);
  return m ? m[1].trim().replace(/^"(.*)"$/, '$1') : '';
}
function fmSet(fm, key, value) {
  const line = `${key}: ${value}`;
  const re = new RegExp(`^${key}:.*$`, 'm');
  return re.test(fm) ? fm.replace(re, line) : `${fm}\n${line}`;
}

export class BrainView {
  constructor(app) {
    this.app = app;
    this.el = null;
    this.nodes = [];
    this.links = [];
    this.byId = new Map();
    this.sel = null;
    this.hover = null;
    this.view = { x: 0, y: 0, k: 1 };
    this.hidden = new Set(['episode']);
    this.showHistorical = false;
    this.query = '';
    this.alpha = 0;
    /** Private mode: viewing normal mode's vault (read-only). */
    this.shared = false;
  }

  get open() { return !!this.el?.isConnected; }

  async show() {
    if (this.open) { this.close(); return; }
    this.build();
    document.getElementById('main').append(this.el);
    this.resize();
    await this.refresh(true);
    this.loop();
  }

  close() {
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    this.el?.remove();
    document.getElementById('btn-brain')?.classList.remove('on');
  }

  build() {
    document.getElementById('btn-brain')?.classList.add('on');
    this.canvas = h('canvas.bg-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.panel = h('aside.bg-panel');
    this.stats = h('span.bg-stats');
    const search = h('input', { type: 'search', placeholder: 'Search notes…', spellcheck: 'false' });
    search.addEventListener('input', () => { this.query = search.value.trim().toLowerCase(); this.draw(); });
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const hit = this.visibleNodes().find((n) => n.title.toLowerCase().includes(this.query) || n.id.toLowerCase().includes(this.query));
        if (hit) { this.select(hit); this.centerOn(hit); }
      }
    });
    const chips = h('div.bg-chips', KIND_FILTERS.map(([k, label]) => {
      const b = h('button.bg-chip' + (this.hidden.has(k) ? '' : '.on'), { type: 'button', style: { '--c': COLORS[k] || COLORS.brain } }, h('i'), label);
      b.addEventListener('click', () => { if (this.hidden.has(k)) this.hidden.delete(k); else this.hidden.add(k); b.classList.toggle('on'); this.reheat(); });
      return b;
    }));
    const hist = h('button.bg-chip', { type: 'button', style: { '--c': COLORS.historical } }, h('i'), 'Historical');
    hist.addEventListener('click', () => { this.showHistorical = !this.showHistorical; hist.classList.toggle('on', this.showHistorical); this.reheat(); });
    chips.append(hist);
    let source = null;
    if (this.app.isPrivate) {
      const mk = (label, shared) => h('button' + (this.shared === shared ? '.on' : ''), {
        type: 'button', title: shared ? "Normal mode's memory (read-only)" : "Private mode's own memory",
        on: { click: () => { if (this.shared === shared) return; this.shared = shared; source.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', (i === 1) === shared)); this.sel = null; this.syncShared(); this.refresh(true); } },
      }, label);
      source = h('div.bg-source', mk('Private', false), mk('Normal', true));
    }
    this.writeBtns = [
      h('button.btn.sm', { title: 'Run the maintenance pass now (decay, prune, promote)', on: { click: () => this.dream() } }, 'Dream now'),
      h('button.btn.sm', { on: { click: () => invoke('open_in_obsidian', { id: this.sel?.id || null }).catch((e) => toast(String(e), 'error')) } }, 'Open in Obsidian'),
    ];
    this.el = h('section.brain-view',
      h('div.bg-bar',
        h('span.bg-title', h('span', { html: '<svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="2"/><circle cx="5" cy="17" r="2"/><circle cx="19" cy="17" r="2"/><circle cx="12" cy="12" r="2.5"/><path d="M12 7v2.5M10.2 13.3 6.6 15.8M13.8 13.3l3.6 2.5"/></svg>' }), 'Pi Brain'),
        source, search, chips, h('span.spacer'), this.stats,
        ...this.writeBtns,
        h('button.icon-btn', { title: 'Refresh', html: ICONS.retry, on: { click: () => this.refresh() } }),
        h('button.icon-btn', { title: 'Close (Esc)', html: ICONS.x, on: { click: () => this.close() } })),
      h('div.bg-main', h('div.bg-stage', this.canvas), this.panel));
    this.el.addEventListener('keydown', (e) => { if (e.key === 'Escape') this.close(); });
    this.el.tabIndex = -1;
    this.ro = new ResizeObserver(() => this.resize());
    requestAnimationFrame(() => this.ro.observe(this.canvas.parentElement));
    this.bindPointer();
    this.syncShared();
    this.renderPanel();
  }

  syncShared() {
    for (const b of this.writeBtns || []) b.hidden = this.shared;
  }

  resize() {
    const r = this.canvas.parentElement?.getBoundingClientRect();
    if (!r) return;
    const dpr = window.devicePixelRatio || 1;
    this.w = r.width;
    this.hgt = r.height;
    this.canvas.width = r.width * dpr;
    this.canvas.height = r.height * dpr;
    this.canvas.style.width = r.width + 'px';
    this.canvas.style.height = r.height + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw();
  }

  async refresh(first = false) {
    let g;
    try { g = await invoke('brain_graph', { shared: this.shared }); } catch (e) { toast(`Brain: ${e}`, 'error'); return; }
    this.vault = g.vault;
    const old = this.byId;
    this.byId = new Map();
    this.nodes = g.nodes.map((n) => {
      const prev = old.get(n.id);
      const node = { ...n, k: kindOf(n), x: prev?.x ?? (Math.random() - 0.5) * 400, y: prev?.y ?? (Math.random() - 0.5) * 400, vx: 0, vy: 0, deg: 0 };
      this.byId.set(n.id, node);
      return node;
    });
    this.links = g.links.map((l) => ({ s: this.byId.get(l.s), t: this.byId.get(l.t) })).filter((l) => l.s && l.t);
    for (const l of this.links) { l.s.deg++; l.t.deg++; }
    const lessons = this.nodes.filter((n) => n.kind === 'lesson');
    const active = lessons.filter((n) => !n.status || n.status === 'active');
    this.stats.textContent = g.exists ? `${active.length} active lessons · ${active.filter((n) => n.scope === 'collective').length} collective · ${this.nodes.length} notes` : 'Vault not created yet';
    if (this.sel) this.sel = this.byId.get(this.sel.id) || null;
    if (!g.exists || !this.nodes.length) {
      this.panel.replaceChildren(h('div.bg-empty', h('h3', 'Your brain is empty'), h('p', `The vault is created at ${g.vault} on the first pi session. Lessons appear here when you tell pi something looks bad or is wrong and it fixes it.`)));
    } else if (!this.sel) this.renderPanel();
    if (first) { this.needsFit = true; this.ticks = 0; }
    this.reheat(first ? 1 : 0.5);
  }

  visibleNodes() {
    return this.nodes.filter((n) => {
      if ((n.k === 'historical' || n.k === 'archive') && !this.showHistorical) return false;
      return !this.hidden.has(filterKey(n.k));
    });
  }

  reheat(a = 0.6) { this.alpha = Math.max(this.alpha, a); }

  // ---------------------------------------------------------------- simulation
  tick() {
    const nodes = this.visibleNodes();
    const vis = new Set(nodes);
    const links = this.links.filter((l) => vis.has(l.s) && vis.has(l.t));
    const a = this.alpha;
    const n = nodes.length;
    for (let i = 0; i < n; i++) {
      const p = nodes[i];
      for (let j = i + 1; j < n; j++) {
        const q = nodes[j];
        let dx = q.x - p.x, dy = q.y - p.y;
        let d2 = dx * dx + dy * dy || 0.01;
        if (d2 > 360000) continue;
        const f = (2600 * a) / d2;
        const d = Math.sqrt(d2);
        dx /= d; dy /= d;
        p.vx -= dx * f; p.vy -= dy * f; q.vx += dx * f; q.vy += dy * f;
      }
    }
    for (const l of links) {
      const dx = l.t.x - l.s.x, dy = l.t.y - l.s.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const target = 70 + Math.min(l.s.deg, l.t.deg) * 4;
      const f = ((d - target) / d) * 0.06 * a;
      l.s.vx += dx * f; l.s.vy += dy * f; l.t.vx -= dx * f; l.t.vy -= dy * f;
    }
    for (const p of nodes) {
      p.vx -= p.x * 0.0025 * a; p.vy -= p.y * 0.0025 * a;
      if (p === this.drag) { p.vx = p.vy = 0; continue; }
      p.vx *= 0.82; p.vy *= 0.82;
      p.x += p.vx; p.y += p.vy;
    }
    this.alpha *= 0.985;
    if (this.alpha < 0.005) {
      this.alpha = 0;
      if (this.needsFit) { this.needsFit = false; this.fitView(); }
    }
    if (this.needsFit && this.ticks++ > 140) { this.needsFit = false; this.fitView(); }
  }

  loop() {
    const step = () => {
      if (!this.open) return;
      if (this.alpha > 0) { this.tick(); this.draw(); }
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  // ---------------------------------------------------------------- drawing
  toScreen(p) { return [p.x * this.view.k + this.view.x + this.w / 2, p.y * this.view.k + this.view.y + this.hgt / 2]; }
  toWorld(sx, sy) { return [(sx - this.w / 2 - this.view.x) / this.view.k, (sy - this.hgt / 2 - this.view.y) / this.view.k]; }
  radius(n) { return (n.k === 'index' ? 9 : 3.2 + Math.sqrt(n.deg) * 1.5 + (n.kind === 'lesson' ? Math.max(0, n.score) * 0.6 : 0)); }

  draw() {
    const c = this.ctx;
    if (!c || !this.w) return;
    const light = document.documentElement.dataset.theme === 'light';
    c.clearRect(0, 0, this.w, this.hgt);
    const nodes = this.visibleNodes();
    const vis = new Set(nodes);
    const focus = this.hover || this.sel;
    const nbrs = new Set();
    if (focus) for (const l of this.links) { if (l.s === focus) nbrs.add(l.t); if (l.t === focus) nbrs.add(l.s); }
    const q = this.query;
    const match = (n) => !q || n.title.toLowerCase().includes(q) || n.id.toLowerCase().includes(q);
    c.lineWidth = 1;
    for (const l of this.links) {
      if (!vis.has(l.s) || !vis.has(l.t)) continue;
      const hot = focus && (l.s === focus || l.t === focus);
      c.strokeStyle = hot ? (light ? 'rgba(0,0,0,.55)' : 'rgba(255,255,255,.55)') : (light ? 'rgba(0,0,0,.12)' : 'rgba(255,255,255,.13)');
      const [x1, y1] = this.toScreen(l.s);
      const [x2, y2] = this.toScreen(l.t);
      c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
    }
    c.font = '12px "Segoe UI", system-ui, sans-serif';
    c.textAlign = 'center';
    for (const n of nodes) {
      const [x, y] = this.toScreen(n);
      if (x < -40 || y < -40 || x > this.w + 40 || y > this.hgt + 40) continue;
      const r = this.radius(n) * Math.max(0.6, Math.min(1.6, this.view.k));
      const dim = (focus && n !== focus && !nbrs.has(n)) || !match(n);
      c.globalAlpha = dim ? 0.25 : 1;
      c.fillStyle = COLORS[n.k] || COLORS.other;
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
      if (n === this.sel) { c.strokeStyle = light ? '#111' : '#fff'; c.lineWidth = 2; c.stroke(); c.lineWidth = 1; }
      if (n.scope === 'collective') { c.strokeStyle = '#e07a4f'; c.lineWidth = 1.5; c.beginPath(); c.arc(x, y, r + 3, 0, Math.PI * 2); c.stroke(); c.lineWidth = 1; }
      const label = n === focus || nbrs.has(n) || (q && match(n)) || this.view.k > 1.3 || (n.deg >= 6 && this.view.k > 0.7) || n.k === 'index';
      if (label && !dim) {
        c.fillStyle = light ? '#333' : '#d4d4d4';
        const t = n.title.length > 34 ? n.title.slice(0, 32) + '…' : n.title;
        c.fillText(t, x, y + r + 13);
      }
    }
    c.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- interaction
  hit(sx, sy) {
    let best = null, bd = 1e9;
    for (const n of this.visibleNodes()) {
      const [x, y] = this.toScreen(n);
      const d = Math.hypot(x - sx, y - sy);
      const r = this.radius(n) * Math.max(0.6, Math.min(1.6, this.view.k)) + 5;
      if (d < r && d < bd) { best = n; bd = d; }
    }
    return best;
  }

  bindPointer() {
    const cv = this.canvas;
    let down = null;
    cv.addEventListener('pointerdown', (e) => {
      const r = cv.getBoundingClientRect();
      const sx = e.clientX - r.left, sy = e.clientY - r.top;
      const n = this.hit(sx, sy);
      down = { sx, sy, vx: this.view.x, vy: this.view.y, node: n, moved: false };
      if (n) { this.drag = n; this.reheat(0.3); }
      cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener('pointermove', (e) => {
      const r = cv.getBoundingClientRect();
      const sx = e.clientX - r.left, sy = e.clientY - r.top;
      if (down) {
        if (Math.hypot(sx - down.sx, sy - down.sy) > 3) down.moved = true;
        if (down.node) { const [wx, wy] = this.toWorld(sx, sy); down.node.x = wx; down.node.y = wy; this.reheat(0.3); }
        else { this.view.x = down.vx + (sx - down.sx); this.view.y = down.vy + (sy - down.sy); }
        this.draw();
      } else {
        const n = this.hit(sx, sy);
        if (n !== this.hover) { this.hover = n; cv.style.cursor = n ? 'pointer' : 'grab'; this.draw(); }
      }
    });
    cv.addEventListener('pointerup', () => {
      if (down && !down.moved) { if (down.node) this.select(down.node); else { this.sel = null; this.renderPanel(); this.draw(); } }
      down = null;
      this.drag = null;
    });
    cv.addEventListener('pointerleave', () => { if (!down && this.hover) { this.hover = null; this.draw(); } });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = cv.getBoundingClientRect();
      const sx = e.clientX - r.left, sy = e.clientY - r.top;
      const [wx, wy] = this.toWorld(sx, sy);
      const k = Math.min(4, Math.max(0.2, this.view.k * Math.exp(-e.deltaY * 0.0015)));
      this.view.k = k;
      this.view.x = sx - this.w / 2 - wx * k;
      this.view.y = sy - this.hgt / 2 - wy * k;
      this.draw();
    }, { passive: false });
    cv.addEventListener('dblclick', () => this.fitView());
  }

  /** Zooms and pans so every visible note fits the stage. */
  fitView() {
    const ns = this.visibleNodes();
    if (!ns.length || !this.w) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of ns) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y); }
    const k = Math.min(2.2, Math.max(0.25, Math.min((this.w - 120) / Math.max(1, x1 - x0), (this.hgt - 100) / Math.max(1, y1 - y0))));
    this.view = { k, x: -((x0 + x1) / 2) * k, y: -((y0 + y1) / 2) * k };
    this.draw();
  }

  centerOn(n) { this.view.x = -n.x * this.view.k; this.view.y = -n.y * this.view.k; this.draw(); }

  async select(n) {
    this.sel = n;
    this.draw();
    let text = '';
    try { text = await invoke('brain_read', { id: n.id, shared: this.shared }); } catch (e) { toast(String(e), 'error'); return; }
    if (this.sel !== n) return;
    this.renderPanel(text);
  }

  // ---------------------------------------------------------------- note panel
  renderPanel(text) {
    const p = this.panel;
    if (!this.sel || text == null) {
      const lessons = this.nodes.filter((n) => n.kind === 'lesson' && (!n.status || n.status === 'active')).sort((a, b) => b.modifiedMs - a.modifiedMs).slice(0, 12);
      p.replaceChildren(h('div.bg-section',
        h('h3', 'Recent lessons'),
        lessons.length ? h('div.bg-list', lessons.map((n) => h('button.bg-item', { on: { click: () => { this.select(n); this.centerOn(n); } } },
          h('i', { style: { background: COLORS.lesson } }), h('span', n.title), h('small', `${n.score >= 0 ? '+' : ''}${n.score}`)))) : h('p.muted', 'No lessons yet. When you tell pi a result looks bad or is wrong, it fixes it and saves a lesson here.'),
        h('h3', { style: { marginTop: '18px' } }, 'How to use'),
        h('p.muted', 'Click a note to read and manage it. Drag to move, scroll to zoom, double-click to reset. Orange rings mark lessons promoted to Collective Wisdom.')));
      return;
    }
    const n = this.sel;
    const { fm, body } = splitFm(text);
    const isLesson = fmGet(fm, 'type') === 'lesson';
    const md = h('div.md.bg-md');
    const linked = body.replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, t, alias) => `[${alias || t.split('/').pop()}](#note=${encodeURIComponent(t.trim())})`);
    renderMarkdown(md, linked);
    md.querySelectorAll('a[href^="#note="]').forEach((a) => {
      const id = decodeURIComponent(a.getAttribute('href').slice(6));
      const fresh = a.cloneNode(true);
      fresh.classList.add('wikilink');
      fresh.addEventListener('click', (e) => {
        e.preventDefault();
        const target = this.byId.get(id) || this.nodes.find((x) => x.id.split('/').pop().toLowerCase() === id.split('/').pop().toLowerCase());
        if (target) { this.select(target); this.centerOn(target); } else toast(`No note “${id}”`, 'info');
      });
      a.replaceWith(fresh);
    });
    const meta = [];
    for (const k of ['type', 'status', 'scope', 'score', 'helpful', 'unhelpful', 'uses', 'project', 'agent', 'version']) {
      const v = fmGet(fm, k);
      if (v !== '') meta.push(h('dt', k), h('dd', v));
    }
    const actions = h('div.bg-actions');
    const act = (label, fn, cls = '') => actions.append(h('button.btn.sm' + cls, { on: { click: fn } }, label));
    if (this.shared) {
      actions.append(h('div.bg-ro-note', "Normal mode's memory: read-only here. Private mode can use these lessons but never changes them."));
    } else if (isLesson) {
      const status = fmGet(fm, 'status') || 'active';
      act('👍 Helpful', () => this.updateLesson(n, text, (f) => { f = fmSet(f, 'score', Number(fmGet(f, 'score') || 0) + 1); return fmSet(f, 'helpful', Number(fmGet(f, 'helpful') || 0) + 1); }, 'rated helpful'));
      act('👎 Unhelpful', () => this.updateLesson(n, text, (f) => { f = fmSet(f, 'score', Number(fmGet(f, 'score') || 0) - 1); return fmSet(f, 'unhelpful', Number(fmGet(f, 'unhelpful') || 0) + 1); }, 'rated unhelpful'));
      if (fmGet(fm, 'scope') !== 'collective') act('Promote', () => this.updateLesson(n, text, (f) => { f = fmSet(f, 'scope', 'collective'); return fmSet(f, 'score', Math.max(3, Number(fmGet(f, 'score') || 0))); }, 'promoted to Collective Wisdom'));
      if (status === 'active') act('Retire', () => this.updateLesson(n, text, (f) => fmSet(f, 'status', 'historical'), 'retired'));
      else act('Restore', () => this.updateLesson(n, text, (f) => fmSet(f, 'status', 'active'), 'restored'));
    }
    if (!this.shared) {
      act('Edit', () => this.editNote(n, text));
      act('Delete', () => this.deleteNote(n), '.danger');
    }
    p.replaceChildren(h('div.bg-section',
      h('div.bg-note-head', h('i', { style: { background: COLORS[n.k] || COLORS.other } }), h('h3', n.title)),
      h('div.bg-path', n.id, n.modifiedMs ? ` · ${relTime(n.modifiedMs)}` : ''),
      actions,
      meta.length ? h('dl.kv.bg-kv', meta) : null,
      md));
  }

  async updateLesson(n, text, mutate, what) {
    const { fm, body } = splitFm(text);
    let f = mutate(fm);
    f = fmSet(f, 'version', Number(fmGet(f, 'version') || 1) + 1);
    f = fmSet(f, 'updated', new Date().toISOString());
    const out = `---\n${f.replace(/^\n+/, '')}\n---\n${body.replace(/\s*$/, '\n')}- ${new Date().toISOString().slice(0, 10)} ${what} (you, in Pi)\n`;
    try { await invoke('brain_write', { id: n.id, text: out }); } catch (e) { toast(String(e), 'error'); return; }
    toast(`Lesson ${what}.`, 'success', { timeout: 1800 });
    await this.refresh();
    const again = this.byId.get(n.id);
    if (again) this.select(again);
  }

  editNote(n, text) {
    const ta = h('textarea.bg-editor', { spellcheck: 'false' });
    ta.value = text;
    this.panel.replaceChildren(h('div.bg-section',
      h('div.bg-note-head', h('h3', `Edit ${n.title}`)),
      ta,
      h('div.row', { style: { marginTop: '8px', justifyContent: 'flex-end' } },
        h('button.btn.sm', { on: { click: () => this.select(n) } }, 'Cancel'),
        h('button.btn.sm.primary', { on: { click: async () => {
          try { await invoke('brain_write', { id: n.id, text: ta.value }); } catch (e) { toast(String(e), 'error'); return; }
          toast('Saved.', 'success', { timeout: 1500 });
          await this.refresh();
          this.select(this.byId.get(n.id) || n);
        } } }, 'Save'))));
    ta.focus();
  }

  async deleteNote(n) {
    if (!(await confirmDialog({ title: 'Delete note?', message: `“${n.title}” moves to the vault's .trash folder (restorable).`, okLabel: 'Delete', danger: true }))) return;
    try { await invoke('brain_trash', { id: n.id }); } catch (e) { toast(String(e), 'error'); return; }
    this.sel = null;
    await this.refresh();
    this.renderPanel();
  }

  async dream() {
    if (!this.app.state.running) { toast('pi is not running.', 'warning'); return; }
    try { await this.app.pi.send({ type: 'prompt', message: '/brain dream' }); } catch (e) { toast(e.message, 'error'); return; }
    setTimeout(() => this.refresh(), 800);
  }
}
