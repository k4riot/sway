// Plugins: a directory like Claude's. Connectors (MCP servers), skills and plugins from Anthropic's
// official Claude marketplace, your own Claude Code plugins/skills, and anything from GitHub.
// Everything is installed into pi (skills/, prompts/, mcp.json), so it works with every model.

import { invoke } from './bridge.js';
import { h, ICONS, toast, confirmDialog, inputDialog, modal, contextMenu } from './ui.js';
import { GRAPH_ICON } from './graphify.js';
import { WORKFLOWS, workflowStatus, installWorkflow, wfSettings } from './workflows.js';

export const PUZZLE_ICON = '<svg viewBox="0 0 24 24"><path d="M10 3.5a2 2 0 0 1 4 0V5h3a1 1 0 0 1 1 1v3h-1.5a2 2 0 0 0 0 4H18v3a1 1 0 0 1-1 1h-3v-1.5a2 2 0 0 0-4 0V17H7a1 1 0 0 1-1-1v-3h1.5a2 2 0 0 0 0-4H6V6a1 1 0 0 1 1-1h3z"/></svg>';
const VERIFIED = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.6-5"/></svg>';
const SEARCH = '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>';

const WIN = navigator.userAgent.includes('Windows');
const cmdOf = (cmd, args) => (WIN && (cmd === 'npx' || cmd === 'uvx') ? { command: 'cmd', args: ['/c', cmd, ...args] } : { command: cmd, args });

/** Official hosted MCP servers (streamable HTTP; sign-in opens in your browser on first use) and local ones. */
const CONNECTORS = [
  { id: 'notion', name: 'Notion', by: 'Notion', domain: 'notion.so', desc: 'Search, read and update your Notion pages and databases', url: 'https://mcp.notion.com/mcp' },
  { id: 'github', name: 'GitHub', by: 'GitHub', domain: 'github.com', desc: 'Issues, pull requests, code search and repositories', url: 'https://api.githubcopilot.com/mcp/' },
  { id: 'linear', name: 'Linear', by: 'Linear', domain: 'linear.app', desc: 'Create and update issues, projects and cycles', url: 'https://mcp.linear.app/mcp' },
  { id: 'figma', name: 'Figma', by: 'Figma', domain: 'figma.com', desc: 'Design context from your Figma files for better code', url: 'https://mcp.figma.com/mcp' },
  { id: 'canva', name: 'Canva', by: 'Canva', domain: 'canva.com', desc: 'Search, create, autofill and export Canva designs', url: 'https://mcp.canva.com/mcp' },
  { id: 'stripe', name: 'Stripe', by: 'Stripe', domain: 'stripe.com', desc: 'Payments, customers, invoices and the Stripe docs', url: 'https://mcp.stripe.com' },
  { id: 'supabase', name: 'Supabase', by: 'Supabase', domain: 'supabase.com', desc: 'Query your database, explore schemas, manage projects', url: 'https://mcp.supabase.com/mcp' },
  { id: 'sentry', name: 'Sentry', by: 'Sentry', domain: 'sentry.io', desc: 'Look up errors, issues and performance data', url: 'https://mcp.sentry.dev/mcp' },
  { id: 'vercel', name: 'Vercel', by: 'Vercel', domain: 'vercel.com', desc: 'Deployments, projects, logs and docs', url: 'https://mcp.vercel.com' },
  { id: 'cloudflare-docs', name: 'Cloudflare Docs', by: 'Cloudflare', domain: 'cloudflare.com', desc: 'Up-to-date Cloudflare developer documentation', url: 'https://docs.mcp.cloudflare.com/mcp' },
  { id: 'huggingface', name: 'Hugging Face', by: 'Hugging Face', domain: 'huggingface.co', desc: 'Search models, datasets, papers and Spaces', url: 'https://huggingface.co/mcp' },
  { id: 'intercom', name: 'Intercom', by: 'Intercom', domain: 'intercom.com', desc: 'Customer conversations, contacts and help articles', url: 'https://mcp.intercom.com/mcp' },
  { id: 'attio', name: 'Attio', by: 'Attio', domain: 'attio.com', desc: 'Your CRM records, lists and notes', url: 'https://mcp.attio.com/mcp' },
  { id: 'amplitude', name: 'Amplitude', by: 'Amplitude', domain: 'amplitude.com', desc: 'Product analytics, charts and experiments', url: 'https://mcp.amplitude.com/mcp' },
  { id: 'buildkite', name: 'Buildkite', by: 'Buildkite', domain: 'buildkite.com', desc: 'Pipelines, builds and test results', url: 'https://mcp.buildkite.com/mcp' },
  { id: 'context7', name: 'Context7', by: 'Upstash', domain: 'context7.com', desc: 'Current docs for thousands of libraries, no sign-in', url: 'https://mcp.context7.com/mcp' },
  { id: 'deepwiki', name: 'DeepWiki', by: 'Cognition', domain: 'deepwiki.com', desc: 'Ask questions about any public GitHub repository', url: 'https://mcp.deepwiki.com/mcp' },
  { id: 'playwright', name: 'Playwright', by: 'Microsoft', domain: 'playwright.dev', local: true, desc: 'Drive a real browser: click, type, screenshot', cfg: () => cmdOf('npx', ['-y', '@playwright/mcp@latest']) },
  { id: 'filesystem', name: 'Filesystem', by: 'MCP', domain: 'modelcontextprotocol.io', local: true, desc: 'Read and write files in the current folder', cfg: (app) => cmdOf('npx', ['-y', '@modelcontextprotocol/server-filesystem', app.state.cwd || '.']) },
  { id: 'memory', name: 'Memory', by: 'MCP', domain: 'modelcontextprotocol.io', local: true, desc: 'A small knowledge-graph memory', cfg: () => cmdOf('npx', ['-y', '@modelcontextprotocol/server-memory']) },
  { id: 'sequential-thinking', name: 'Sequential thinking', by: 'MCP', domain: 'modelcontextprotocol.io', local: true, desc: 'Structured step-by-step problem solving', cfg: () => cmdOf('npx', ['-y', '@modelcontextprotocol/server-sequential-thinking']) },
];

/** Popular skill collections outside the official marketplace. */
const EXTRA_SKILLS = [
  { name: 'Superpowers', description: 'Core skills library: TDD, debugging, planning and collaboration', repo: 'obra/superpowers', path: '', kind: 'Skills' },
];

/** Anthropic's starter repos: a head start you clone and open, not a plugin you install. */
const STARTERS = [
  { repo: 'anthropics/launch-your-agent', name: 'Launch your agent', desc: 'Interviews you about your idea, launches your own Claude agent and puts it on a schedule', claude: '/launch-your-agent' },
  { repo: 'anthropics/claude-code-playground', name: 'Claude Code playground', desc: 'Setups, CLAUDE.md files, hooks and skills Anthropic\'s own team works with', claude: '' },
  { repo: 'anthropics/claude-quickstarts', name: 'Claude quickstarts', desc: 'Working apps to copy and ship: a support bot, a financial data analyst and more' },
  { repo: 'anthropics/prompt-eng-interactive-tutorial', name: 'Prompt engineering tutorial', desc: 'Anthropic\'s own interactive course on writing prompts that work' },
];

const favicon = (domain) => `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`;
const avatar = (repo) => `https://github.com/${repo.split('/')[0]}.png?size=64`;

export class PluginsView {
  constructor(app) {
    this.app = app;
    this.el = null;
    this.filter = 'all';
    this.query = '';
    this.dirty = false;
    this.showAll = false;
    this.catalog = null;
    this.inv = {};
    this.mcp = {};
  }

  get open() { return !!this.el?.isConnected; }

  async show(filter) {
    if (filter) this.filter = filter;
    if (this.open) { this.render(); return; }
    this.app.brain?.close();
    this.app.graph?.close();
    this.app.launcher?.close();
    if (this.app.connect?.open) this.app.connect.finish();
    const search = h('input', { type: 'search', placeholder: 'Search', spellcheck: 'false' });
    search.addEventListener('input', () => { this.query = search.value.trim().toLowerCase(); this.render(); });
    this.seg = h('div.pd-seg');
    const add = h('button.btn.sm.pd-add', { on: { click: (e) => this.addMenu(e.currentTarget) } }, 'Add', h('span', { html: ICONS.chevron }));
    this.list = h('div.pd-list');
    this.el = h('section.pd-view', { tabindex: '-1' },
      h('div.pd-head',
        h('div.pd-title', h('h1', 'Plugins'), h('button.icon-btn', { title: 'Close (Esc)', html: ICONS.x, on: { click: () => this.close() } })),
        h('div.pd-toolbar', h('label.pd-search', h('span', { html: SEARCH }), search), this.seg, add)),
      this.list);
    this.el.addEventListener('keydown', (e) => { if (e.key === 'Escape') this.close(); });
    document.getElementById('main').append(this.el);
    document.getElementById('btn-plugins')?.classList.add('on');
    search.focus();
    this.render();
    await this.refresh();
    this.loadCatalog();
  }

  async close() {
    this.el?.remove();
    this.el = null;
    document.getElementById('btn-plugins')?.classList.remove('on');
    if (this.dirty) {
      this.dirty = false;
      await this.app.reload({ quiet: true });
      toast('pi reloaded with your plugins.', 'success', { timeout: 2200 });
    }
  }

  async refresh() {
    const [inv, mcp, gfy, wf] = await Promise.all([invoke('plugins_inventory').catch(() => ({})), invoke('mcp_inventory').catch(() => ({})), invoke('graphify_status', { cwd: this.app.state.cwd || '' }).catch(() => null), workflowStatus()]);
    this.graphify = gfy;
    this.wf = wf;
    this.inv = inv || {};
    this.mcp = mcp || {};
    this.render();
  }

  async loadCatalog(force = false) {
    try { this.catalog = await invoke('plugin_catalog', { force }); this.catalogError = null; } catch (e) { this.catalogError = String(e); }
    this.render();
  }

  // ---------------------------------------------------------------- render
  matches(...fields) { return !this.query || fields.join(' ').toLowerCase().includes(this.query); }

  render() {
    if (!this.el) return;
    this.seg.replaceChildren(...[['all', 'All'], ['connectors', 'Connectors'], ['skills', 'Skills']].map(([id, label]) =>
      h('button' + (this.filter === id ? '.on' : ''), { type: 'button', on: { click: () => { this.filter = id; this.render(); } } }, label)));
    const showConn = this.filter !== 'skills';
    const showSkills = this.filter !== 'connectors';
    const servers = this.mcp.servers || [];
    const haveServer = new Set(servers.map((s) => s.name));
    const skills = this.inv.piSkills || [];
    const haveSkill = new Set(skills.map((s) => s.name.toLowerCase()));
    const installed = this.app.settings.installedPlugins || {};
    const out = [];

    // Installed
    const instRows = [];
    if (showConn) for (const s of servers) if (this.matches(s.name, s.summary)) instRows.push(this.row({ icon: this.iconFor(s), name: s.name, desc: s.summary, meta: [s.kind === 'http' ? 'Connector' : 'Local MCP server'], action: ['Remove', () => this.removeServer(s)], installed: true }));
    if (showSkills) for (const s of skills) if (this.matches(s.name, s.description)) instRows.push(this.row({ letter: s.name, name: s.name, desc: s.description || 'Skill', meta: ['Skill'], action: ['Remove', () => this.removeSkill(s)], installed: true }));
    if (instRows.length) out.push(this.section(`Installed · ${instRows.length}`, instRows));

    // Connectors
    if (showConn) {
      const rows = CONNECTORS.filter((c) => !haveServer.has(c.id) && this.matches(c.name, c.desc, c.by)).map((c) => this.row({
        img: favicon(c.domain), name: c.name, verified: true, desc: c.desc, meta: [c.local ? 'Local MCP server' : 'Connector', `By ${c.by}`],
        action: ['Connect', (btn) => this.addServer(c.id, c.url ? { url: c.url } : c.cfg(this.app), c.name, btn, !c.local)],
      }));
      if (rows.length) out.push(this.section('Connectors', rows, rows.length > 10));
    }

    // Your Claude
    const claudeRows = [];
    if (showConn) for (const s of this.mcp.claude || []) if (!haveServer.has(s.name) && this.matches(s.name, s.summary, s.source)) claudeRows.push(this.row({ letter: s.name, name: s.name, desc: s.summary, meta: ['MCP server', s.source], action: ['Add', (btn) => this.addServer(s.name, s.config, s.name, btn, s.kind === 'http')] }));
    if (showSkills) {
      for (const p of this.inv.claudePlugins || []) {
        const usable = p.skills.length + p.commands.length + p.mcpServers.length;
        if (!usable || !this.matches(p.name, p.description)) continue;
        const done = installed[p.name] || (p.skills.length && p.skills.every((n) => haveSkill.has(n.toLowerCase())));
        claudeRows.push(this.row({ letter: p.name, name: p.name, desc: p.description || p.marketplace, meta: [this.kindOf(p.skills.length, p.commands.length, p.mcpServers.length), p.enabledInClaude ? 'In your Claude' : p.marketplace || 'Claude Code'], action: [done ? 'Update' : 'Add', (btn) => this.importLocalPlugin(p, btn)], installed: !!done }));
      }
      for (const s of this.inv.claudeSkills || []) if (this.matches(s.name, s.description)) claudeRows.push(this.row({ letter: s.name, name: s.name, desc: s.description || 'Skill', meta: ['Skill', 'In your Claude'], action: [s.installed ? 'Update' : 'Add', (btn) => this.importLocalSkill(s, btn)], installed: s.installed }));
    }
    if (claudeRows.length) out.push(this.section('From your Claude', claudeRows, false, h('button.btn.sm', { on: { click: () => this.importAllClaude() } }, 'Add all')));

    // Built into Sway: installed and kept up to date automatically.
    if (showSkills) {
      const st = this.wf || {};
      const cfg = wfSettings(this.app);
      const rows = WORKFLOWS.filter((w) => this.matches(w.name, w.desc, w.meta, w.repo)).map((w) => {
        const on = !!st[w.key];
        const ver = w.id === 'superpowers' ? st.superpowersVersion : w.id === 'cli-hub' ? st.cliHubVersion : '';
        const need = w.id === 'cli-hub' && !st.python ? 'Needs Python 3' : w.id === 'cli-anything' && st.git === false ? 'Needs Git' : null;
        return this.row({
          img: avatar(w.repo), name: w.name, desc: w.desc, installed: on,
          meta: [w.meta, ver ? `v${String(ver).replace(/^v/i, '').replace(/^cli-hub,? ?(version )?/i, '')}` : null, need, h('span.pd-repo', w.repo)],
          action: [on ? 'Update' : 'Install', async (btn) => {
            btn.disabled = true; btn.textContent = on ? 'Updating…' : 'Installing…';
            const ok = await installWorkflow(this.app, w.id);
            if (ok) { this.dirty = true; toast(`${w.name} ${on ? 'updated' : 'installed'}. pi reloads when you close Plugins.`, 'success'); }
            await this.refresh();
          }],
        });
      });
      const auto = h('label.pd-muted', { style: { display: 'inline-flex', gap: '6px', alignItems: 'center', cursor: 'pointer' } },
        h('input', { type: 'checkbox', checked: cfg.auto, on: { change: (e) => this.app.updateSettings({ workflows: { ...(this.app.settings.workflows || {}), auto: e.target.checked } }) } }), 'Install & update automatically');
      if (rows.length) out.unshift(this.section('Built into Sway', rows, false, auto));
    }

    // Popular workflows (Anthropic's official marketplace + popular collections)
    if (showSkills) {
      const rows = [];
      if (this.matches('graphify knowledge graph codebase map', 'Graphify')) {
        const g = this.graphify;
        rows.push(this.row({
          icon: null, letter: 'G', name: 'Graphify', verified: false, installed: !!g?.installed,
          desc: 'Knowledge graph of your codebase: pi queries it instead of grepping files',
          meta: ['Skill & tool', 'Built into Sway'],
          action: [g?.installed ? 'Open' : 'Install', () => { if (!g?.installed) invoke('graphify_install').then(() => toast('Installing Graphify in a console window.', 'info')).catch((e) => toast(String(e), 'error')); this.close().then(() => this.app.graph.show()); }],
          graph: true,
        }));
      }
      for (const p of [...(this.catalog || []), ...EXTRA_SKILLS]) {
        if (!this.matches(p.name, p.description, p.category, p.repo)) continue;
        const done = !!installed[p.name];
        rows.push(this.row({
          img: avatar(p.repo), name: p.name, verified: p.repo.startsWith('anthropics/'), desc: p.description,
          meta: [p.kind || (p.category ? p.category[0].toUpperCase() + p.category.slice(1) : 'Plugin'), p.marketplace && p.marketplace !== 'Claude official' ? p.marketplace : null, h('span.pd-repo', h('span.pd-gh', { html: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.5-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.3-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-5a3.9 3.9 0 0 1 1-2.7 3.6 3.6 0 0 1 .1-2.7s.8-.3 2.8 1a9.5 9.5 0 0 1 5 0c1.9-1.3 2.7-1 2.7-1 .6 1.4.2 2.4.1 2.7a3.9 3.9 0 0 1 1 2.7c0 3.9-2.4 4.7-4.6 5 .4.3.7.9.7 1.9v2.8c0 .3.2.6.7.5A10 10 0 0 0 12 2z"/></svg>'  }), p.repo + (p.path && p.repo !== 'anthropics/claude-plugins-official' ? '/' + p.path : ''))],
          action: [done ? 'Update' : 'Install', (btn) => this.installGithub(p, btn)], installed: done,
        }));
      }
      const extra = !this.catalog && !this.catalogError ? h('span.pd-muted', 'Loading the catalog…') : this.catalogError ? h('span.pd-muted', 'Catalog offline · ', h('button.cx-link.inline', { on: { click: () => this.loadCatalog(true) } }, 'retry')) : null;
      out.push(this.section('Popular workflows', rows.length ? rows : [h('div.pd-muted.pd-pad', this.catalog ? 'Nothing matches.' : '')], rows.length > 10, extra));
      const starters = STARTERS.filter((st) => this.matches(st.name, st.desc, st.repo)).map((st) => this.row({
        img: avatar(st.repo), name: st.name, verified: true, desc: st.desc,
        meta: ['Starter', h('span.pd-repo', st.repo)],
        action: ['Clone & open', (btn) => this.openStarter(st, btn)],
      }));
      if (starters.length) out.push(this.section('Starter kits from Anthropic', starters, false, h('span.pd-muted', 'cloned into your Projects folder')));
    }

    if (!out.length) out.push(h('div.pd-empty', 'Nothing matches your search.'));
    out.push(h('div.pd-note', 'Connectors marked with a URL sign you in through your browser the first time pi uses them. Plugins can run code: only install ones you trust. Hooks and agents in Claude plugins only work inside Claude.'));
    this.list.replaceChildren(...out);
  }

  async openStarter(st, btn) {
    if (btn) { btn.disabled = true; btn.textContent = 'Cloning…'; }
    try {
      const dir = await invoke('clone_starter', { repo: st.repo });
      await this.close();
      await this.app.restart({ cwd: dir });
      toast(st.claude ? `Opened ${st.name}. It's built for Claude Code: open Terminal mode → Claude Code, then run ${st.claude}.` : `Opened ${st.name} in ${dir}.`, 'success', { timeout: 9000, actions: st.claude ? [{ label: 'Terminal mode', run: () => this.app.launcher.show() }] : [] });
    } catch (e) {
      toast(String(e), 'error');
      if (btn) { btn.disabled = false; btn.textContent = 'Clone & open'; }
    }
  }

  kindOf(skills, commands, mcp) {
    const k = [skills && 'skills', commands && 'commands', mcp && 'MCP'].filter(Boolean);
    return k.length ? k.join(', ').replace(/^./, (c) => c.toUpperCase()) : 'Plugin';
  }

  iconFor(s) {
    const known = CONNECTORS.find((c) => c.id === s.name);
    return known ? favicon(known.domain) : null;
  }

  section(title, rows, collapsible = false, extra = null) {
    const limit = collapsible && !this.showAll && !this.query ? 10 : Infinity;
    const shown = rows.slice(0, limit);
    return h('div.pd-sec',
      h('div.pd-sec-head', h('h2', title), h('span.spacer'), extra,
        rows.length > limit ? h('button.pd-showall', { on: { click: () => { this.showAll = true; this.render(); } } }, 'Show all', h('span', '→')) : null),
      h('div.pd-grid', shown));
  }

  row({ img, icon, letter, name, verified, desc, meta = [], action, installed, graph }) {
    const src = img || icon;
    const pic = graph ? h('div.pd-icon.letter.gx-tile', { html: GRAPH_ICON }) : this.letterIcon(letter || name);
    if (src) {
      const img = h('img', { src, alt: '', loading: 'lazy', on: { load: () => pic.classList.add('has-img'), error: () => img.remove() } });
      pic.append(img);
    }
    const btn = action ? h('button.btn.sm' + (installed ? '' : '.primary') + '.pd-act', { type: 'button' }, action[0]) : null;
    if (btn) btn.addEventListener('click', () => action[1](btn));
    const metaEls = [];
    meta.filter(Boolean).forEach((m, i) => { if (i) metaEls.push(h('span.pd-dot', '·')); metaEls.push(typeof m === 'string' ? h('span', m) : m); });
    return h('div.pd-item',
      pic,
      h('div.pd-body',
        h('div.pd-name', name, verified ? h('span.pd-ver', { html: VERIFIED, title: 'Official' }) : null, installed ? h('span.pd-ok', 'Installed') : null),
        h('div.pd-desc', desc || ''),
        h('div.pd-meta', metaEls)),
      btn);
  }

  letterIcon(name) {
    const n = String(name || '?');
    const hue = [...n].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
    return h('div.pd-icon.letter', { style: { background: `hsl(${hue} 45% 32%)` } }, n.replace(/[^a-z0-9]/gi, '').slice(0, 1).toUpperCase() || '?');
  }

  busy(btn, on, label) {
    if (!btn) return;
    btn.disabled = on;
    if (label) btn.textContent = label;
  }

  // ---------------------------------------------------------------- actions
  async addServer(name, config, title, btn, remote) {
    this.busy(btn, true, 'Adding…');
    try {
      await invoke('mcp_add', { name, config });
      this.dirty = true;
      toast(remote ? `${title} connected. pi asks you to sign in in your browser the first time it uses it.` : `${title} added.`, 'success', { timeout: 5000 });
      await this.refresh();
    } catch (e) { toast(String(e), 'error'); this.busy(btn, false, 'Connect'); }
  }

  async removeServer(s) {
    if (!(await confirmDialog({ title: `Remove ${s.name}?`, message: 'pi stops using this connection. You can add it again any time.', okLabel: 'Remove', danger: true }))) return;
    try { await invoke('mcp_remove', { name: s.name }); this.dirty = true; await this.refresh(); } catch (e) { toast(String(e), 'error'); }
  }

  async removeSkill(s) {
    if (!(await confirmDialog({ title: `Remove ${s.name}?`, message: 'It is removed from Sway (moved to pi\'s skills-trash folder).', okLabel: 'Remove', danger: true }))) return;
    try {
      await invoke('remove_pi_skill', { name: s.path.split(/[\\/]/).pop() });
      this.dirty = true;
      await this.refresh();
    } catch (e) { toast(String(e), 'error'); }
  }

  async remember(name, r) {
    const map = { ...(this.app.settings.installedPlugins || {}) };
    map[name] = { skills: r.skills || [], prompts: r.prompts || [], mcp: r.mcpServers || [], at: Date.now() };
    await this.app.updateSettings({ installedPlugins: map });
  }

  summary(r) {
    return [r.skills?.length && `${r.skills.length} skill${r.skills.length === 1 ? '' : 's'}`, r.prompts?.length && `${r.prompts.length} command${r.prompts.length === 1 ? '' : 's'}`, r.mcpServers?.length && `${r.mcpServers.length} connector${r.mcpServers.length === 1 ? '' : 's'}`].filter(Boolean).join(', ') || 'nothing new';
  }

  async installGithub(p, btn) {
    this.busy(btn, true, 'Installing…');
    try {
      const r = await invoke('install_github_plugin', { repo: p.repo, path: p.path || null });
      await this.remember(p.name, r);
      this.dirty = true;
      toast(`${p.name} installed: ${this.summary(r)}.`, 'success', { timeout: 4000 });
      await this.refresh();
    } catch (e) { toast(String(e), 'error'); this.busy(btn, false, 'Install'); }
  }

  async importLocalPlugin(p, btn) {
    this.busy(btn, true, 'Adding…');
    try { const r = await invoke('import_claude_plugin', { path: p.path }); await this.remember(p.name, r); this.dirty = true; toast(`${p.name}: ${this.summary(r)}.`, 'success'); await this.refresh(); } catch (e) { toast(String(e), 'error'); this.busy(btn, false, 'Add'); }
  }

  async importLocalSkill(s, btn) {
    this.busy(btn, true, 'Adding…');
    try { await invoke('import_claude_skill', { path: s.path }); this.dirty = true; await this.refresh(); } catch (e) { toast(String(e), 'error'); this.busy(btn, false, 'Add'); }
  }

  async importAllClaude() {
    let n = 0;
    for (const p of this.inv.claudePlugins || []) if (p.skills.length + p.commands.length + p.mcpServers.length) { try { await this.remember(p.name, await invoke('import_claude_plugin', { path: p.path })); n++; } catch { /* next */ } }
    for (const s of this.inv.claudeSkills || []) { try { await invoke('import_claude_skill', { path: s.path }); n++; } catch { /* next */ } }
    const have = new Set((this.mcp.servers || []).map((s) => s.name));
    for (const s of this.mcp.claude || []) if (!have.has(s.name)) { try { await invoke('mcp_add', { name: s.name, config: s.config }); n++; } catch { /* next */ } }
    this.dirty = true;
    toast(`Added ${n} item${n === 1 ? '' : 's'} from your Claude.`, 'success');
    await this.refresh();
  }

  // ---------------------------------------------------------------- Add menu
  addMenu(anchor) {
    const r = anchor.getBoundingClientRect();
    contextMenu(r.left - 150, r.bottom + 6, [
      { label: 'Custom connector…', icon: '<svg viewBox="0 0 24 24"><path d="M9 3v5M15 3v5"/><path d="M6 8h12v3a6 6 0 0 1-12 0z"/><path d="M12 17v4"/></svg>', run: () => this.customConnector() },
      { label: 'Skill or plugin from GitHub…', icon: '<svg viewBox="0 0 24 24"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>', run: () => this.fromGithub() },
      { label: 'pi package…', icon: PUZZLE_ICON, run: () => this.piPackage() },
      'sep',
      { label: 'Add everything from my Claude', icon: ICONS.check, run: () => this.importAllClaude() },
      { label: 'Refresh catalog', icon: ICONS.retry, run: () => this.loadCatalog(true) },
    ]);
  }

  async fromGithub() {
    const v = await inputDialog({ title: 'Install from GitHub', placeholder: 'owner/repo  or  owner/repo/path/to/plugin', okLabel: 'Install', help: 'A Claude plugin, a single skill (a folder with SKILL.md), or a collection of skills. Its skills, slash commands and MCP servers are added to pi.' });
    if (!v?.trim()) return;
    const parts = v.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/tree\/[^/]+/, '').split('/').filter(Boolean);
    if (parts.length < 2) { toast('Use owner/repo', 'warning'); return; }
    await this.installGithub({ name: parts.slice(1).join('/'), repo: `${parts[0]}/${parts[1]}`, path: parts.slice(2).join('/') }, null);
  }

  async piPackage() {
    const v = await inputDialog({ title: 'Install a pi package', placeholder: 'npm:package-name  or  git:github.com/user/repo', okLabel: 'Install', help: 'Opens a console window running pi install. Browse packages at pi.dev/packages.' });
    if (!v?.trim()) return;
    try { await invoke('pi_install_package', { spec: v.trim() }); this.dirty = true; toast('Installing in a console window. pi reloads when you close Plugins.', 'info', { timeout: 6000 }); } catch (e) { toast(String(e), 'error'); }
  }

  customConnector() {
    const f = (label, el, help) => h('div.field', h('label', label), el, help ? h('div.help', help) : null);
    const name = h('input', { type: 'text', placeholder: 'e.g. my-server', spellcheck: 'false' });
    const kind = h('select', h('option', { value: 'http' }, 'URL (remote connector)'), h('option', { value: 'stdio' }, 'Command (local server)'));
    const target = h('input', { type: 'text', placeholder: 'https://example.com/mcp', spellcheck: 'false' });
    const extra = h('textarea', { rows: '3', placeholder: 'Authorization: Bearer …  (optional, one per line)', spellcheck: 'false', style: { width: '100%', boxSizing: 'border-box', font: '12.5px var(--font-mono)' } });
    const extraLabel = h('label', 'Headers');
    kind.addEventListener('change', () => {
      const http = kind.value === 'http';
      target.placeholder = http ? 'https://example.com/mcp' : 'npx -y @scope/server --flag';
      extraLabel.textContent = http ? 'Headers' : 'Environment variables';
      extra.placeholder = http ? 'Authorization: Bearer …  (optional, one per line)' : 'KEY=value (optional, one per line)';
    });
    const m = modal({
      title: 'Custom connector', subtitle: 'Any MCP server: a remote URL (streamable HTTP) or a local command (stdio).',
      body: h('div.modal-body', f('Name', name), f('Type', kind), f('URL or command', target), h('div.field', extraLabel, extra)),
      footer: [h('button.btn', { on: { click: () => m.close() } }, 'Cancel'), h('button.btn.primary', {
        on: {
          click: async () => {
            const n = name.value.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
            const t = target.value.trim();
            if (!n || !t) { toast('Give it a name and a URL or command.', 'warning'); return; }
            const lines = extra.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
            let cfg;
            if (kind.value === 'http') {
              if (!/^https?:\/\//i.test(t)) { toast('The URL must start with https://', 'warning'); return; }
              cfg = { url: t };
              const hd = Object.fromEntries(lines.map((l) => l.split(/:\s*(.*)/s).slice(0, 2)).filter(([k, v]) => k && v));
              if (Object.keys(hd).length) cfg.headers = hd;
            } else {
              const parts = t.match(/(?:[^\s"]+|"[^"]*")+/g).map((x) => x.replace(/^"|"$/g, ''));
              cfg = cmdOf(parts[0], parts.slice(1));
              const env = Object.fromEntries(lines.map((l) => l.split(/=(.*)/s).slice(0, 2)).filter(([k, v]) => k && v != null));
              if (Object.keys(env).length) cfg.env = env;
            }
            m.close();
            await this.addServer(n, cfg, n, null, kind.value === 'http');
          },
        },
      }, 'Add connector')],
    });
  }
}
