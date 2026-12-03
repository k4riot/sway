// Knowledge graph: Graphify (github.com/Graphify-Labs/graphify) built into Sway.
// Install it, build a graph of the open project (code is parsed locally, no LLM needed),
// explore it, read its report, ask it questions, and let the agent use it instead of grepping.

import { popButton } from './popout.js';
import { invoke } from './bridge.js';
import { h, ICONS, toast, contextMenu } from './ui.js';
import { renderMarkdown } from './render.js';

export const GRAPH_ICON = '<svg viewBox="0 0 24 24"><circle cx="6" cy="6" r="2.2"/><circle cx="18" cy="7" r="2.2"/><circle cx="12" cy="17.5" r="2.6"/><circle cx="4.5" cy="16" r="1.6"/><path d="M8 6.6 15.8 7M7.2 7.9l3.6 7.4M16.9 9l-3.8 6.4M6 16.3l3.4.8"/></svg>';

// Distinct, readable on dark and light (Tableau-like, slightly lifted).
const PALETTE = ['#60a5fa', '#f59e0b', '#34d399', '#f472b6', '#a78bfa', '#f87171', '#2dd4bf', '#facc15', '#fb923c', '#818cf8', '#4ade80', '#e879f9', '#38bdf8', '#fca5a5', '#a3e635', '#c4b5fd'];
const OTHER = '#8b8b93';
const MAX_NODES = 1600;
const TYPE_LABEL = { code: 'Code', document: 'Docs', paper: 'Papers', image: 'Images', video: 'Media', audio: 'Media', rationale: 'Rationale' };

const folderName = (p) => (p || '').split(/[\\/]/).filter(Boolean).pop() || p;
const ago = (ms) => {
  const s = Math.max(1, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};

export class GraphView {
  constructor(app) {
    this.app = app;
    this.el = null;
    this.nodes = [];
    this.links = [];
    this.byId = new Map();
    this.sel = null;
    this.hover = null;
    this.view = { x: 0, y: 0, k: 1 };
    this.query = '';
    this.hiddenComms = new Set();
    this.alpha = 0;
    this.status = null;
    this.busy = false;
    this.answer = null;
    this.mode = 'query';
  }

  get open() { return !!this.el?.isConnected; }
  get cwd() { return this.app.state.cwd || ''; }

  async show() {
    if (this.open) { this.close(); return; }
    this.app.brain?.close();
    if (this.app.pluginsView?.open) await this.app.pluginsView.close();
    this.build();
    document.getElementById('main').append(this.el);
    this.el.focus();
    this.resize();
    this.loop();
    await this.refresh();
  }

  close() {
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    this.el?.remove();
    this.el = null;
    document.getElementById('btn-graph')?.classList.remove('on');
  }

  // ---------------------------------------------------------------- layout
  build() {
    document.getElementById('btn-graph')?.classList.add('on');
    this.canvas = h('canvas.bg-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.panel = h('aside.bg-panel.gx-panel');
    this.stage = h('div.bg-stage', this.canvas);
    this.overlay = h('div.gx-overlay');
    this.stage.append(this.overlay);
    this.stats = h('span.bg-stats');
    this.where = h('span.gx-where');
    this.search = h('input', { type: 'search', placeholder: 'Find a node…', spellcheck: 'false' });
    this.search.addEventListener('input', () => { this.query = this.search.value.trim().toLowerCase(); this.draw(); });
    this.search.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const hit = this.matches()[0];
      if (hit) { this.select(hit); this.centerOn(hit, 1.6); }
    });
    this.chips = h('div.bg-chips.gx-chips');
    this.updateBtn = h('button.btn.sm', { title: 'Re-scan changed files (fast, no AI)', on: { click: () => this.build_(false) } }, 'Update');
    this.el = h('section.brain-view.gx-view', { tabindex: '-1' },
      h('div.bg-bar',
        h('span.bg-title.gx-title', h('span', { html: GRAPH_ICON }), 'Knowledge graph'),
        this.where, this.search, this.chips, h('span.spacer'), this.stats, this.updateBtn, popButton(this.app, 'graph'),
        h('button.icon-btn', { title: 'More', html: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/></svg>', on: { click: (e) => this.more(e.currentTarget) } }),
        h('button.icon-btn', { title: 'Close (Esc)', html: ICONS.x, on: { click: () => this.close() } })),
      h('div.bg-main', this.stage, this.panel));
    this.el.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.target.closest('input,textarea')) this.close(); });
    this.ro = new ResizeObserver(() => this.resize());
    requestAnimationFrame(() => this.ro.observe(this.stage));
    this.bindPointer();
  }

  resize() {
    const r = this.stage?.getBoundingClientRect();
    if (!r || !r.width) return;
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

  // ---------------------------------------------------------------- data
  async refresh() {
    const cwd = this.cwd;
    this.where.textContent = cwd ? folderName(cwd) : '';
    this.where.title = cwd;
    this.status = await invoke('graphify_status', { cwd }).catch(() => null);
    const st = this.status;
    if (!st?.installed) return this.emptyState('install');
    if (!cwd) return this.emptyState('folder');
    if (!st.graph.exists) return this.emptyState('build');
    this.updateBtn.hidden = false;
    this.stats.textContent = `${st.graph.nodes.toLocaleString()} nodes · ${st.graph.links.toLocaleString()} links · ${st.graph.communities} communities · built ${ago(st.graph.builtMs)}`;
    let g;
    try { g = await invoke('graphify_graph', { cwd }); } catch (e) { toast(String(e), 'error'); return; }
    this.load(g);
    this.report = await invoke('graphify_report', { cwd }).catch(() => '');
    this.overlay.replaceChildren();
    this.renderPanel();
  }

  load(g) {
    const deg = new Map();
    for (const l of g.links) { deg.set(l.s, (deg.get(l.s) || 0) + 1); deg.set(l.t, (deg.get(l.t) || 0) + 1); }
    let raw = g.nodes;
    this.truncated = 0;
    if (raw.length > MAX_NODES) {
      raw = [...raw].sort((a, b) => (deg.get(b.id) || 0) - (deg.get(a.id) || 0)).slice(0, MAX_NODES);
      this.truncated = g.nodes.length - MAX_NODES;
    }
    // Communities, largest first, get the palette in order.
    const size = new Map();
    for (const n of raw) size.set(String(n.community), (size.get(String(n.community)) || 0) + 1);
    const order = [...size.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
    this.commColor = new Map(order.map((c, i) => [c, c === 'null' ? OTHER : i < PALETTE.length ? PALETTE[i] : OTHER]));
    this.commOrder = order;
    this.commSize = size;
    // Seed positions: communities on a sunflower spiral, members around their centre, so the layout settles fast.
    const centre = new Map(order.map((c, i) => {
      const r = 60 * Math.sqrt(i) * 2.4, a = i * 2.39996;
      return [c, [Math.cos(a) * r, Math.sin(a) * r]];
    }));
    const old = this.byId;
    this.nodes = raw.map((n, i) => {
      const prev = old.get(n.id);
      const [cx, cy] = centre.get(String(n.community)) || [0, 0];
      const spread = 18 + Math.sqrt(size.get(String(n.community)) || 1) * 9;
      return {
        ...n, i, deg: deg.get(n.id) || 0, c: String(n.community),
        x: prev ? prev.x : cx + (Math.random() - 0.5) * spread, y: prev ? prev.y : cy + (Math.random() - 0.5) * spread, vx: 0, vy: 0,
      };
    });
    this.byId = new Map(this.nodes.map((n) => [n.id, n]));
    this.links = g.links.map((l) => ({ s: this.byId.get(l.s), t: this.byId.get(l.t), r: l.r, c: l.c })).filter((l) => l.s && l.t && l.s !== l.t);
    this.adj = new Map(this.nodes.map((n) => [n, []]));
    for (const l of this.links) { this.adj.get(l.s).push([l.t, l.r, 'out']); this.adj.get(l.t).push([l.s, l.r, 'in']); }
    if (this.sel) this.sel = this.byId.get(this.sel.id) || null;
    this.renderChips();
    this.needsFit = !old.size;
    this.ticks = 0;
    this.reheat(old.size ? 0.4 : 1);
  }

  renderChips() {
    const top = this.commOrder.filter((c) => c !== 'null').slice(0, 6);
    this.chips.replaceChildren(...top.map((c) => {
      const label = this.commLabel(c);
      const b = h('button.bg-chip' + (this.hiddenComms.has(c) ? '' : '.on'), { type: 'button', title: `${this.commSize.get(c)} nodes` }, h('i'), label);
      b.style.setProperty('--c', this.commColor.get(c));
      b.addEventListener('click', () => { if (this.hiddenComms.has(c)) this.hiddenComms.delete(c); else this.hiddenComms.add(c); b.classList.toggle('on'); this.reheat(0.3); });
      return b;
    }));
  }

  /** Names a community after its best-connected member. */
  commLabel(c) {
    let best = null;
    for (const n of this.nodes) if (n.c === c && (!best || n.deg > best.deg)) best = n;
    const name = best?.label || `Group ${c}`;
    return name.length > 18 ? name.slice(0, 17) + '…' : name;
  }

  visible() { return this.nodes.filter((n) => !this.hiddenComms.has(n.c)); }
  matches() {
    const q = this.query;
    if (!q) return [];
    return this.visible().filter((n) => n.label.toLowerCase().includes(q) || n.file.toLowerCase().includes(q)).sort((a, b) => b.deg - a.deg);
  }

  // ---------------------------------------------------------------- empty states
  emptyState(kind) {
    this.nodes = []; this.links = []; this.byId = new Map();
    this.chips.replaceChildren();
    this.stats.textContent = '';
    this.updateBtn.hidden = true;
    this.draw();
    const cwd = this.cwd;
    const card = (title, text, ...actions) => h('div.gx-hero',
      h('div.gx-hero-icon', { html: GRAPH_ICON }), h('h2', title), h('p', text), h('div.gx-hero-actions', actions));
    if (kind === 'install') {
      this.overlay.replaceChildren(card('Map your code as a knowledge graph',
        'Graphify reads a project (code, docs, PDFs, images) and builds a graph of its classes, functions and concepts and how they connect. pi then answers architecture questions from the graph instead of grepping every file: faster, and far fewer tokens.',
        h('button.btn.primary', { on: { click: () => this.install() } }, 'Install Graphify'),
        h('button.btn', { on: { click: () => this.refresh() } }, 'Check again')),
      h('div.gx-fine', 'Installs the free, open-source graphifyy package with uv, plus its pi skill and guard. Code is parsed on your PC; nothing is uploaded.'));
    } else if (kind === 'folder') {
      this.overlay.replaceChildren(card('Open a project folder', 'A knowledge graph is built per project. Open a folder first.',
        h('button.btn.primary', { on: { click: () => { this.close(); this.app.openFolder?.(); } } }, 'Open folder')));
    } else {
      this.overlay.replaceChildren(card(`Build the graph for ${folderName(cwd)}`,
        'Graphify parses the code here with tree-sitter and clusters it into communities. No AI or API key is used, and it usually takes a few seconds to a minute.',
        h('button.btn.primary', { on: { click: () => this.build_(false) } }, 'Build graph'),
        h('button.btn', { title: 'Also reads docs, PDFs and images, using your current model', on: { click: () => this.buildWithAgent() } }, 'Build with AI in chat')),
      h('div.gx-fine', h('code', cwd), ' · writes a graphify-out folder there'));
    }
    this.renderPanel();
  }

  // ---------------------------------------------------------------- actions
  async install() {
    try {
      await invoke('graphify_install');
      toast('Installing Graphify in a console window. When it says Done, press Check again.', 'info', { timeout: 9000 });
    } catch (e) { toast(String(e), 'error'); }
  }

  async build_(force) {
    if (this.busy) return;
    this.busy = true;
    this.updateBtn.disabled = true;
    this.updateBtn.textContent = 'Building…';
    const prog = h('div.gx-building', h('span.spinner'), h('span', force ? 'Rebuilding the whole graph…' : 'Building the graph…'));
    this.overlay.querySelector('.gx-hero')?.replaceWith(prog);
    if (!this.overlay.contains(prog)) this.overlay.append(prog);
    try {
      const out = await invoke('graphify_build', { cwd: this.cwd, force: !!force });
      const line = out.split('\n').filter((l) => /node|edge|communit|updated|built/i.test(l)).pop();
      toast(line || 'Graph updated.', 'success', { timeout: 3500 });
      this.overlay.replaceChildren();
      await this.refresh();
    } catch (e) {
      prog.remove();
      this.showLog('Graphify couldn\'t build the graph', String(e));
      if (!this.status?.graph?.exists) this.emptyState('build');
    } finally {
      this.busy = false;
      this.updateBtn.disabled = false;
      this.updateBtn.textContent = 'Update';
    }
  }

  showLog(title, text) {
    this.panel.replaceChildren(h('div.bg-section', h('h3', title), h('pre.gx-pre', text.slice(-6000))));
  }

  buildWithAgent() {
    this.close();
    this.app.composer?.setText('/skill:graphify .', true);
    toast('Press Enter to let pi build the full graph (code, docs, PDFs, images) with your current model.', 'info', { timeout: 6000 });
  }

  askAgent(text) {
    this.close();
    this.app.composer?.setText(text, true);
  }

  more(anchor) {
    const r = anchor.getBoundingClientRect();
    const st = this.status || {};
    const has = st.graph?.exists;
    contextMenu(r.left - 200, r.bottom + 6, [
      { label: 'Rebuild from scratch', icon: ICONS.retry, disabled: !has || !st.installed, run: () => this.build_(true) },
      { label: 'Build with AI in chat (docs, PDFs, images)', icon: '<svg viewBox="0 0 24 24"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/></svg>', disabled: !st.installed || !this.cwd, run: () => this.buildWithAgent() },
      { label: 'Open interactive graph in browser', icon: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>', disabled: !st.graph?.html, run: () => invoke('open_path', { path: `${st.graph.dir}\\graph.html` }).catch((e) => toast(String(e), 'error')) },
      { label: 'Show graphify-out folder', icon: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>', disabled: !has, run: () => invoke('reveal_path', { path: `${st.graph.dir}\\graph.json` }).catch((e) => toast(String(e), 'error')) },
      'sep',
      { label: st.hook ? 'Stop auto-update on commit' : 'Auto-update on every commit', icon: ICONS.check, disabled: !st.installed || !this.cwd, run: () => this.toggleHook(!st.hook) },
      { label: st.installed ? 'Update Graphify' : 'Install Graphify', icon: '<svg viewBox="0 0 24 24"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>', run: () => this.install() },
      { label: 'Refresh', icon: ICONS.retry, run: () => this.refresh() },
    ]);
  }

  async toggleHook(on) {
    try {
      await invoke('graphify_hook', { cwd: this.cwd, on });
      toast(on ? 'The graph now rebuilds itself after every commit and branch switch.' : 'Auto-update turned off.', 'success');
      await this.refresh();
    } catch (e) { toast(String(e), 'error'); }
  }

  async ask(kind, args) {
    this.mode = kind;
    this.answer = { kind, args, text: null };
    this.renderPanel();
    try { this.answer.text = await invoke('graphify_ask', { cwd: this.cwd, kind, args }); } catch (e) { this.answer.text = String(e); this.answer.error = true; }
    if (this.answer?.args === args) this.renderPanel();
    // Light up the nodes the answer mentions.
    const t = (this.answer.text || '').toLowerCase();
    this.lit = new Set(this.nodes.filter((n) => n.label.length > 2 && t.includes(n.label.toLowerCase())));
    this.draw();
  }

  // ---------------------------------------------------------------- side panel
  renderPanel() {
    const st = this.status;
    if (!st?.installed || !st.graph?.exists) {
      const steps = [
        ['Install', st?.installed ? `Graphify ${st.version || ''}`.trim() : 'Not installed', !!st?.installed],
        ['pi skill', st?.skill ? '/skill:graphify' : 'Added by the installer', !!st?.skill],
        ['pi guard', st?.guard ? 'Nudges pi to the graph' : 'Added by the installer', !!st?.guard],
        ['This project', st?.graph?.exists ? 'Graph built' : 'No graph yet', !!st?.graph?.exists],
      ];
      this.panel.replaceChildren(h('div.bg-section',
        h('h3', 'Setup'),
        h('div.gx-steps', steps.map(([k, v, ok]) => h('div.gx-step' + (ok ? '.ok' : ''), h('i', { html: ok ? ICONS.check : '' }), h('b', k), h('span', v)))),
        h('h3.gx-h', 'What you get'),
        h('ul.gx-list',
          h('li', h('b', 'Graph explorer'), ' of every class, function, doc and concept, clustered into communities.'),
          h('li', h('b', 'Ask the graph'), ': questions, shortest paths between two things, and plain-English explanations.'),
          h('li', h('b', 'A smarter agent'), ': pi reads the graph report and queries the graph before searching raw files.'),
          h('li', h('b', 'Always current'), ': update in seconds, or rebuild automatically on every commit.'))));
      return;
    }
    if (this.sel) return this.renderNode(this.sel);
    // Ask box
    const modes = [['query', 'Ask'], ['path', 'Path'], ['explain', 'Explain']];
    const seg = h('div.bg-source.gx-seg', modes.map(([k, l]) => h('button' + (this.mode === k ? '.on' : ''), { type: 'button', on: { click: () => { this.mode = k; this.renderPanel(); } } }, l)));
    const ph = { query: 'How does authentication work?', path: 'From…', explain: 'A class, function or concept' }[this.mode];
    const a = h('input', { type: 'text', placeholder: ph, spellcheck: 'false' });
    const b = this.mode === 'path' ? h('input', { type: 'text', placeholder: 'To…', spellcheck: 'false' }) : null;
    const go = () => {
      const args = [a.value.trim(), b?.value.trim()].filter((x) => x !== undefined);
      if (args.some((x) => !x)) return;
      this.ask(this.mode, args);
    };
    for (const inp of [a, b].filter(Boolean)) inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    if (this.answer?.kind === this.mode) { a.value = this.answer.args[0] || ''; if (b) b.value = this.answer.args[1] || ''; }
    const ans = this.answer && this.answer.kind === this.mode
      ? (this.answer.text == null ? h('div.gx-thinking', h('span.spinner'), 'Searching the graph…') : h('pre.gx-pre' + (this.answer.error ? '.err' : ''), this.answer.text))
      : null;
    const askSec = h('div.bg-section.gx-ask',
      h('div.gx-ask-head', h('h3', 'Ask the graph'), seg),
      h('div.gx-ask-row', a, b, h('button.btn.sm.primary', { on: { click: go } }, 'Go')),
      ans,
      ans && this.answer.text ? h('button.cx-link.gx-more', { on: { click: () => this.askAgent(this.mode === 'path' ? `Using the graphify knowledge graph, how does ${this.answer.args[0]} connect to ${this.answer.args[1]}?` : this.mode === 'explain' ? `Using the graphify knowledge graph, explain ${this.answer.args[0]} and how it fits into this codebase.` : `Using the graphify knowledge graph: ${this.answer.args[0]}`) } }, 'Ask pi for a full answer →') : null);
    const rep = h('div.bg-md.gx-report');
    if (this.report) renderMarkdown(rep, this.trimReport(this.report));
    this.panel.replaceChildren(...[askSec,
      this.truncated ? h('div.bg-ro-note.gx-note', `Showing the ${MAX_NODES.toLocaleString()} best-connected nodes of ${(this.nodes.length + this.truncated).toLocaleString()}. Search and Ask still use the whole graph.`) : null,
      h('div.bg-section', h('h3', 'Report'), this.report ? rep : h('div.bg-empty', 'No report yet.'))].filter(Boolean));
    // Report links to nodes: `Name` in code spans become clickable.
    rep.querySelectorAll('code').forEach((c) => {
      const n = this.nodes.find((x) => x.label === c.textContent);
      if (n) { c.classList.add('gx-ref'); c.addEventListener('click', () => { this.select(n); this.centerOn(n, 1.6); }); }
    });
  }

  /** The useful top of GRAPH_REPORT.md (summary, god nodes, surprises), without the long per-community dump. */
  trimReport(md) {
    const cut = md.search(/\n## (Communities|Community Hubs)\b/);
    return (cut > 0 ? md.slice(0, cut) : md).replace(/^# .*\n/, '');
  }

  renderNode(n) {
    const groups = new Map();
    for (const [m, rel, dir] of this.adj.get(n) || []) {
      const key = dir === 'out' ? rel || 'related' : `${rel || 'related'} (in)`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(m);
    }
    const file = n.file ? n.file + (n.loc ? `:${n.loc.replace(/^L/, '')}` : '') : '';
    const abs = n.file && !/^[a-z]:|^\//i.test(n.file) ? `${this.cwd}\\${n.file.replace(/\//g, '\\')}` : n.file;
    this.panel.replaceChildren(h('div.bg-section',
      h('div.bg-note-head', h('i', { style: { background: this.commColor.get(n.c) } }), h('h3', n.label),
        h('span.spacer'), h('button.icon-btn', { title: 'Back', html: ICONS.x, on: { click: () => { this.sel = null; this.renderPanel(); this.draw(); } } })),
      file ? h('div.bg-path', file) : null,
      h('div.bg-actions',
        h('button.btn.sm.primary', { on: { click: () => this.ask('explain', [n.label]).then(() => { this.sel = null; this.renderPanel(); }) } }, 'Explain'),
        h('button.btn.sm', { on: { click: () => this.askAgent(`Using the graphify knowledge graph, explain ${n.label}${n.file ? ` (${n.file})` : ''}: what it does, what depends on it, and what would break if it changed.`) } }, 'Ask pi'),
        abs ? h('button.btn.sm', { on: { click: () => invoke('open_path', { path: abs }).catch((e) => toast(String(e), 'error')) } }, 'Open file') : null),
      h('div.bg-kv.kv', h('span', 'Type'), h('span', TYPE_LABEL[n.type] || n.type || '—'), h('span', 'Community'), h('span', this.commLabel(n.c)), h('span', 'Connections'), h('span', String(n.deg))),
      ...[...groups.entries()].sort((a, b) => b[1].length - a[1].length).map(([rel, list]) => h('div.gx-group',
        h('div.gx-rel', rel.replace(/_/g, ' '), h('small', String(list.length))),
        h('div.bg-list', list.slice(0, 40).map((m) => h('button.bg-item', { on: { click: () => { this.select(m); this.centerOn(m); } } },
          h('i', { style: { background: this.commColor.get(m.c) } }), h('span', m.label), h('small', String(m.deg)))))))));
  }

  select(n) {
    this.sel = n;
    this.renderPanel();
    this.draw();
  }

  // ---------------------------------------------------------------- simulation (grid-accelerated)
  reheat(a = 0.6) { this.alpha = Math.max(this.alpha, a); }

  tick() {
    const nodes = this.visible();
    const vis = new Set(nodes);
    const a = this.alpha;
    const CELL = 110;
    const grid = new Map();
    for (const p of nodes) {
      const key = ((p.x / CELL) | 0) * 100003 + ((p.y / CELL) | 0);
      let b = grid.get(key);
      if (!b) grid.set(key, (b = []));
      b.push(p);
    }
    for (const p of nodes) {
      const gx = (p.x / CELL) | 0, gy = (p.y / CELL) | 0;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const b = grid.get((gx + dx) * 100003 + gy + dy);
        if (!b) continue;
        for (const q of b) {
          if (q.i <= p.i) continue;
          let ex = q.x - p.x, ey = q.y - p.y;
          if (!ex && !ey) { ex = Math.random() - 0.5; ey = Math.random() - 0.5; }
          const d2 = Math.max(36, ex * ex + ey * ey);
          if (d2 > CELL * CELL) continue;
          const d = Math.sqrt(d2);
          const f = (900 * a) / d2;
          ex /= d; ey /= d;
          p.vx -= ex * f; p.vy -= ey * f; q.vx += ex * f; q.vy += ey * f;
        }
      }
    }
    for (const l of this.links) {
      if (!vis.has(l.s) || !vis.has(l.t)) continue;
      const dx = l.t.x - l.s.x, dy = l.t.y - l.s.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const same = l.s.c === l.t.c;
      const target = same ? 34 : 90;
      const f = ((d - target) / d) * (same ? 0.05 : 0.012) * a;
      l.s.vx += dx * f; l.s.vy += dy * f; l.t.vx -= dx * f; l.t.vy -= dy * f;
    }
    for (const p of nodes) {
      p.vx -= p.x * 0.0012 * a; p.vy -= p.y * 0.0012 * a;
      if (p === this.drag) { p.vx = p.vy = 0; continue; }
      p.vx *= 0.8; p.vy *= 0.8;
      const sp = Math.hypot(p.vx, p.vy);
      if (sp > 25) { p.vx *= 25 / sp; p.vy *= 25 / sp; }
      p.x += p.vx; p.y += p.vy;
    }
    this.alpha *= 0.982;
    if (this.alpha < 0.004) this.alpha = 0;
    if (this.needsFit && (this.alpha === 0 || ++this.ticks > 120)) { this.needsFit = false; this.fitView(); }
  }

  loop() {
    const step = () => {
      if (!this.open) return;
      if (this.alpha > 0) { this.tick(); this.draw(); }
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  fitView() {
    const nodes = this.visible();
    if (!nodes.length || !this.w) return;
    const xs = nodes.map((n) => n.x).sort((a, b) => a - b), ys = nodes.map((n) => n.y).sort((a, b) => a - b);
    const cut = Math.floor(nodes.length * 0.02);
    const x0 = xs[cut], x1 = xs[xs.length - 1 - cut], y0 = ys[cut], y1 = ys[ys.length - 1 - cut];
    const k = Math.min(2, Math.max(0.08, Math.min((this.w - 80) / (x1 - x0 || 1), (this.hgt - 80) / (y1 - y0 || 1))));
    this.view = { k, x: -((x0 + x1) / 2) * k, y: -((y0 + y1) / 2) * k };
    this.draw();
  }

  centerOn(n, k) {
    if (k) this.view.k = Math.max(this.view.k, k);
    this.view.x = -n.x * this.view.k;
    this.view.y = -n.y * this.view.k;
    this.draw();
  }

  // ---------------------------------------------------------------- drawing
  toScreen(p) { return [p.x * this.view.k + this.view.x + this.w / 2, p.y * this.view.k + this.view.y + this.hgt / 2]; }
  radius(n) { return 2.4 + Math.sqrt(n.deg) * 1.35; }

  draw() {
    const c = this.ctx;
    if (!c || !this.w) return;
    const light = document.documentElement.dataset.theme === 'light';
    c.clearRect(0, 0, this.w, this.hgt);
    if (!this.nodes.length) return;
    const nodes = this.visible();
    const vis = new Set(nodes);
    const focus = this.hover || this.sel;
    const nbrs = new Set();
    if (focus) for (const [m] of this.adj.get(focus) || []) nbrs.add(m);
    const q = this.query;
    const match = (n) => !q || n.label.toLowerCase().includes(q) || n.file.toLowerCase().includes(q);
    const lit = this.lit && this.lit.size ? this.lit : null;
    const k = this.view.k;
    // Links
    c.lineWidth = 1;
    const base = light ? 'rgba(0,0,0,' : 'rgba(255,255,255,';
    c.strokeStyle = base + (nodes.length > 600 ? '.05)' : '.09)');
    c.beginPath();
    for (const l of this.links) {
      if (!vis.has(l.s) || !vis.has(l.t)) continue;
      if (focus && (l.s === focus || l.t === focus)) continue;
      const [x1, y1] = this.toScreen(l.s), [x2, y2] = this.toScreen(l.t);
      c.moveTo(x1, y1); c.lineTo(x2, y2);
    }
    c.stroke();
    if (focus) {
      c.lineWidth = 1.4;
      c.strokeStyle = base + '.6)';
      c.beginPath();
      for (const [m] of this.adj.get(focus) || []) {
        if (!vis.has(m)) continue;
        const [x1, y1] = this.toScreen(focus), [x2, y2] = this.toScreen(m);
        c.moveTo(x1, y1); c.lineTo(x2, y2);
      }
      c.stroke();
      c.lineWidth = 1;
    }
    // Nodes
    const scale = Math.max(0.55, Math.min(1.7, k));
    const labels = [];
    for (const n of nodes) {
      const [x, y] = this.toScreen(n);
      if (x < -30 || y < -30 || x > this.w + 30 || y > this.hgt + 30) continue;
      const r = this.radius(n) * scale;
      const dim = (focus && n !== focus && !nbrs.has(n)) || (q && !match(n)) || (lit && !lit.has(n) && !focus);
      c.globalAlpha = dim ? 0.16 : 1;
      c.fillStyle = this.commColor.get(n.c) || OTHER;
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
      if (n === this.sel || (lit && lit.has(n))) { c.strokeStyle = light ? '#111' : '#fff'; c.lineWidth = 2; c.stroke(); c.lineWidth = 1; }
      const show = !dim && (n === focus || nbrs.has(n) || (q && match(n)) || (lit && lit.has(n)) || n.deg * k >= 14 || k > 2.2);
      if (show) labels.push([n, x, y, r]);
    }
    c.globalAlpha = 1;
    // Labels on top, biggest first, skipping ones that would overlap.
    c.font = '12px "Segoe UI", system-ui, sans-serif';
    c.textAlign = 'center';
    const placed = [];
    labels.sort((a, b) => (b[0] === focus) - (a[0] === focus) || b[0].deg - a[0].deg);
    for (const [n, x, y, r] of labels.slice(0, 220)) {
      const t = n.label.length > 30 ? n.label.slice(0, 28) + '…' : n.label;
      const w = c.measureText(t).width;
      const box = [x - w / 2 - 3, y + r + 2, x + w / 2 + 3, y + r + 17];
      if (n !== focus && placed.some((p) => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1])) continue;
      placed.push(box);
      c.fillStyle = light ? 'rgba(255,255,255,.75)' : 'rgba(20,20,20,.65)';
      c.fillRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
      c.fillStyle = light ? '#222' : '#e5e5e5';
      c.fillText(t, x, y + r + 14);
    }
  }

  // ---------------------------------------------------------------- interaction
  hit(sx, sy) {
    let best = null, bd = 1e9;
    const scale = Math.max(0.55, Math.min(1.7, this.view.k));
    for (const n of this.visible()) {
      const [x, y] = this.toScreen(n);
      const d = Math.hypot(x - sx, y - sy);
      if (d < this.radius(n) * scale + 5 && d < bd) { best = n; bd = d; }
    }
    return best;
  }

  bindPointer() {
    const cv = this.canvas;
    let down = null;
    const pos = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    cv.addEventListener('pointerdown', (e) => {
      const [sx, sy] = pos(e);
      const n = this.hit(sx, sy);
      down = { sx, sy, vx: this.view.x, vy: this.view.y, node: n, moved: false };
      if (n) this.drag = n;
      cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener('pointermove', (e) => {
      const [sx, sy] = pos(e);
      if (down) {
        if (Math.hypot(sx - down.sx, sy - down.sy) > 3) down.moved = true;
        if (down.node && down.moved) {
          down.node.x = (sx - this.w / 2 - this.view.x) / this.view.k;
          down.node.y = (sy - this.hgt / 2 - this.view.y) / this.view.k;
          this.reheat(0.15);
        } else if (!down.node) {
          this.view.x = down.vx + sx - down.sx;
          this.view.y = down.vy + sy - down.sy;
        }
        this.draw();
      } else {
        const n = this.hit(sx, sy);
        if (n !== this.hover) { this.hover = n; cv.style.cursor = n ? 'pointer' : 'grab'; this.draw(); }
      }
    });
    cv.addEventListener('pointerup', () => {
      if (down && !down.moved) {
        if (down.node) this.select(down.node);
        else if (this.sel || this.lit) { this.sel = null; this.lit = null; this.renderPanel(); this.draw(); }
      }
      down = null;
      this.drag = null;
    });
    cv.addEventListener('pointerleave', () => { if (!down && this.hover) { this.hover = null; this.draw(); } });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const [sx, sy] = pos(e);
      const k0 = this.view.k;
      const k = Math.max(0.05, Math.min(6, k0 * Math.exp(-e.deltaY * 0.0015)));
      const wx = (sx - this.w / 2 - this.view.x) / k0, wy = (sy - this.hgt / 2 - this.view.y) / k0;
      this.view = { k, x: sx - this.w / 2 - wx * k, y: sy - this.hgt / 2 - wy * k };
      this.draw();
    }, { passive: false });
    cv.addEventListener('dblclick', () => this.fitView());
  }
}
