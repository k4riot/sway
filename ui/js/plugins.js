// Plugins & Connections: Claude's skills, plugins and MCP servers, brought into pi (and so Sway).
// Skills → pi skills, plugin commands → pi prompt templates, MCP servers → pi's mcp.json.

import { invoke } from './bridge.js';
import { h, ICONS, toast, confirmDialog } from './ui.js';

export const PUZZLE_ICON = '<svg viewBox="0 0 24 24"><path d="M10 3.5a2 2 0 0 1 4 0V5h3a1 1 0 0 1 1 1v3h-1.5a2 2 0 0 0 0 4H18v3a1 1 0 0 1-1 1h-3v-1.5a2 2 0 0 0-4 0V17H7a1 1 0 0 1-1-1v-3h1.5a2 2 0 0 0 0-4H6V6a1 1 0 0 1 1-1h3z"/></svg>';
export const PLUG_ICON = '<svg viewBox="0 0 24 24"><path d="M9 3v5M15 3v5"/><path d="M6 8h12v3a6 6 0 0 1-12 0z"/><path d="M12 17v4"/></svg>';

const WIN = navigator.userAgent.includes('Windows');
/** npx/uvx are .cmd shims on Windows, so stdio servers start through cmd /c there. */
const cmdOf = (cmd, args) => (WIN && (cmd === 'npx' || cmd === 'uvx') ? { command: 'cmd', args: ['/c', cmd, ...args] } : { command: cmd, args });

const POPULAR = [
  { name: 'playwright', title: 'Playwright', sub: 'Drive a real browser: click, type, screenshot', cfg: () => cmdOf('npx', ['-y', '@playwright/mcp@latest']) },
  { name: 'context7', title: 'Context7', sub: 'Up-to-date library docs for the model', cfg: () => cmdOf('npx', ['-y', '@upstash/context7-mcp']) },
  { name: 'filesystem', title: 'Filesystem', sub: 'Read and write files in the current folder', cfg: (app) => cmdOf('npx', ['-y', '@modelcontextprotocol/server-filesystem', app.state.cwd || '.']) },
  { name: 'memory', title: 'Memory', sub: 'A small knowledge-graph memory', cfg: () => cmdOf('npx', ['-y', '@modelcontextprotocol/server-memory']) },
  { name: 'sequential-thinking', title: 'Sequential thinking', sub: 'Step-by-step problem solving', cfg: () => cmdOf('npx', ['-y', '@modelcontextprotocol/server-sequential-thinking']) },
  { name: 'fetch', title: 'Fetch', sub: 'Read web pages as markdown (needs uv)', cfg: () => cmdOf('uvx', ['mcp-server-fetch']) },
];

/** Shared frame for both full-page views. */
class Page {
  constructor(app) { this.app = app; this.el = null; this.dirty = false; }
  get open() { return !!this.el?.isConnected; }
  frame(icon, title, sub, ...sections) {
    this.app.brain?.close();
    this.app.launcher?.close();
    for (const v of [this.app.connect, this.app.pluginsView, this.app.connectionsView]) if (v && v !== this && v.open) v.close();
    this.el = h('section.connect-view.plug-view', { tabindex: '-1' },
      h('div.cx-inner',
        h('div.cx-hero', h('div.cx-logo.plug-logo', { html: icon }), h('div', h('h1', title), h('p', sub))),
        ...sections,
        h('div.cx-foot', h('span.cx-note', this.app.isPrivate ? 'Private mode keeps its own plugins and connections.' : 'Changes apply to pi in the GUI and in Terminal mode.'), h('span.spacer'),
          h('button.btn.primary.cx-go', { on: { click: () => this.close() } }, 'Done'))));
    this.el.addEventListener('keydown', (e) => { if (e.key === 'Escape') this.close(); });
    document.getElementById('main').append(this.el);
    this.el.focus();
  }
  section(title, help, body, extra) {
    return h('div.cx-sec', h('div.cx-sec-head.row', h('div', h('h2', title), help ? h('p', help) : null), h('span.spacer'), extra || null), body);
  }
  async close() {
    this.el?.remove();
    this.el = null;
    if (this.dirty) {
      this.dirty = false;
      await this.app.reload({ quiet: true });
      toast('pi reloaded with your new plugins and connections.', 'success', { timeout: 2500 });
    }
  }
}

// ======================================================================== plugins & skills
export class PluginsView extends Page {
  async show() {
    if (this.open) return;
    this.mine = h('div');
    this.plugins = h('div.cx-grid');
    this.skills = h('div.cx-grid');
    const spec = h('input', { type: 'text', placeholder: 'npm:package-name   or   git:github.com/user/repo', spellcheck: 'false' });
    const install = async () => {
      if (!spec.value.trim()) { spec.focus(); return; }
      try { await invoke('pi_install_package', { spec: spec.value.trim() }); this.dirty = true; toast('Installing in a console window. Close it when it says Done; pi reloads when you leave this screen.', 'info', { timeout: 8000 }); } catch (e) { toast(String(e), 'error'); }
    };
    spec.addEventListener('keydown', (e) => { if (e.key === 'Enter') install(); });
    this.importAllBtn = h('button.btn.sm', { on: { click: () => this.importAll() } }, 'Add everything from Claude');
    this.frame(PUZZLE_ICON, 'Plugins & skills',
      'Bring your Claude Code skills and plugins into Sway, or install pi packages. Imported skills, slash commands and MCP servers work with every model.',
      this.section('In Sway', 'What pi can use right now.', this.mine),
      this.section('Claude Code plugins', 'Found on this PC. Adding one brings in its skills, slash commands and MCP servers.', this.plugins, this.importAllBtn),
      this.section('Claude Code skills', 'Your personal skills from ~/.claude/skills.', this.skills),
      this.section('pi packages', 'Extensions, skills and prompts published for pi.', h('div.cx-custom',
        h('div.cx-row', spec, h('button.btn.sm.primary', { on: { click: install } }, 'Install'),
          h('button.btn.sm', { on: { click: () => invoke('open_url', { url: 'https://pi.dev/packages' }) } }, 'Browse packages ↗')),
        h('div.cx-muted', { style: { marginTop: '8px' } }, 'Packages can run code on your PC. Only install ones you trust.'))));
    await this.refresh();
  }

  async refresh() {
    let inv;
    try { inv = await invoke('plugins_inventory'); } catch (e) { toast(String(e), 'error'); return; }
    this.inv = inv;
    const skills = inv.piSkills || [];
    const prompts = inv.piPrompts || [];
    this.mine.replaceChildren(h('div.cx-custom',
      h('div.plug-sub', `${skills.length} skill${skills.length === 1 ? '' : 's'}`),
      skills.length ? h('div.plug-chips', skills.map((s) => h('span.plug-chip', { title: s.description || s.path }, s.name,
        h('button', { title: `Remove ${s.name} from Sway`, html: ICONS.x, on: { click: () => this.removeSkill(s) } })))) : h('div.cx-muted', 'No skills yet. Add some from Claude below.'),
      h('div.plug-sub', { style: { marginTop: '12px' } }, `${prompts.length} prompt template${prompts.length === 1 ? '' : 's'} (type / in the composer)`),
      prompts.length ? h('div.plug-chips', prompts.map((p) => h('span.plug-chip.ro', '/' + p))) : null));

    const plugins = inv.claudePlugins || [];
    this.plugins.replaceChildren(...(plugins.length ? plugins.map((p) => {
      const parts = [p.skills.length && `${p.skills.length} skill${p.skills.length === 1 ? '' : 's'}`, p.commands.length && `${p.commands.length} command${p.commands.length === 1 ? '' : 's'}`, p.mcpServers.length && `${p.mcpServers.length} MCP`, p.agents && `${p.agents} agent${p.agents === 1 ? '' : 's'} (Claude only)`].filter(Boolean);
      const added = p.skills.length && p.skills.every((n) => skills.some((s) => s.name.toLowerCase() === n.toLowerCase()));
      return h('div.cx-card' + (added ? '.on' : ''),
        h('div.cx-card-head', h('div', h('div.cx-name', p.name), h('div.cx-sub', p.description || p.marketplace || '')), p.enabledInClaude ? h('span.pill.ok', 'In Claude') : null),
        h('div.cx-muted', parts.join(' · ') || 'Nothing pi can use'),
        h('div.cx-actions', h('button.btn.sm' + (added ? '' : '.primary'), { disabled: !parts.length, on: { click: () => this.importPlugin(p) } }, added ? 'Update in Sway' : 'Add to Sway')));
    }) : [h('div.cx-empty', h('div', h('b', 'No Claude Code plugins found.'), ' Install plugins in Claude Code (/plugin) and they show up here.'))]));

    const cs = inv.claudeSkills || [];
    this.skills.replaceChildren(...(cs.length ? cs.map((s) => h('div.cx-card' + (s.installed ? '.on' : ''),
      h('div.cx-card-head', h('div', h('div.cx-name', s.name), h('div.cx-sub', (s.description || '').slice(0, 140))), s.installed ? h('span.pill.ok', 'Added') : null),
      h('div.cx-actions', h('button.btn.sm' + (s.installed ? '' : '.primary'), { on: { click: () => this.importSkill(s) } }, s.installed ? 'Update' : 'Add to Sway')))) : [h('div.cx-empty', h('div', h('b', 'No personal Claude skills found'), ' in ~/.claude/skills.'))]));
    this.importAllBtn.disabled = !plugins.length && !cs.length;
  }

  async importSkill(s) {
    try { const n = await invoke('import_claude_skill', { path: s.path }); this.dirty = true; toast(`Skill “${n}” added.`, 'success', { timeout: 2200 }); await this.refresh(); } catch (e) { toast(String(e), 'error'); }
  }

  async importPlugin(p) {
    try {
      const r = await invoke('import_claude_plugin', { path: p.path });
      this.dirty = true;
      const bits = [r.skills.length && `${r.skills.length} skill${r.skills.length === 1 ? '' : 's'}`, r.prompts.length && `${r.prompts.length} command${r.prompts.length === 1 ? '' : 's'}`, r.mcpServers.length && `${r.mcpServers.length} MCP server${r.mcpServers.length === 1 ? '' : 's'}`].filter(Boolean);
      toast(`${p.name}: added ${bits.join(', ') || 'nothing new'}.`, 'success');
      await this.refresh();
    } catch (e) { toast(String(e), 'error'); }
  }

  async importAll() {
    const inv = this.inv || {};
    let n = 0;
    for (const p of inv.claudePlugins || []) { if (p.skills.length || p.commands.length || p.mcpServers.length) { try { await invoke('import_claude_plugin', { path: p.path }); n++; } catch { /* keep going */ } } }
    for (const s of inv.claudeSkills || []) { try { await invoke('import_claude_skill', { path: s.path }); n++; } catch { /* keep going */ } }
    this.dirty = true;
    toast(`Added ${n} plugin${n === 1 ? '' : 's'} and skill${n === 1 ? '' : 's'} from Claude.`, 'success');
    await this.refresh();
  }

  async removeSkill(s) {
    if (!(await confirmDialog({ title: `Remove ${s.name}?`, message: 'It is removed from Sway (moved to pi\'s skills-trash folder). Claude keeps its own copy.', okLabel: 'Remove', danger: true }))) return;
    try { await invoke('remove_pi_skill', { name: s.path.split(/[\\/]/).pop() }); this.dirty = true; await this.refresh(); } catch (e) { toast(String(e), 'error'); }
  }
}

// ======================================================================== connections (MCP)
export class ConnectionsView extends Page {
  async show() {
    if (this.open) return;
    this.mine = h('div');
    this.fromClaude = h('div.cx-grid');
    this.popular = h('div.cx-grid');
    this.addAllBtn = h('button.btn.sm', { on: { click: () => this.addAllClaude() } }, 'Add all from Claude');
    this.frame(PLUG_ICON, 'Connections',
      'MCP servers give the model tools: browsers, databases, docs, your apps. Bring over the ones you set up in Claude, add popular ones in a click, or connect any server.',
      this.section('Your connections', null, this.mine),
      this.section('From Claude', 'Servers configured in Claude Desktop and Claude Code on this PC.', this.fromClaude, this.addAllBtn),
      this.section('Popular', 'One click to add. They start on demand (Node.js needed for npx).', this.popular),
      this.section('Add a connection', 'Any MCP server: a local command (stdio) or a URL (streamable HTTP).', this.form()),
      h('div.cx-muted', { style: { marginTop: '14px' } }, 'Connectors you added on claude.ai (Gmail, Google Drive, …) live in your Claude account and can\'t be copied. If a service gives you an MCP URL, add it above.'));
    await this.refresh();
  }

  async refresh() {
    let inv;
    try { inv = await invoke('mcp_inventory'); } catch (e) { toast(String(e), 'error'); return; }
    this.inv = inv;
    const mine = inv.servers || [];
    this.mine.replaceChildren(mine.length
      ? h('div.cx-custom.plug-list', mine.map((s) => h('div.plug-row',
        h('span.dot.ok'), h('b', s.name), h('span.pill.neutral', s.kind === 'http' ? 'URL' : 'command'), h('code', s.summary), h('span.spacer'),
        h('button.btn.sm', { on: { click: () => this.remove(s) } }, 'Remove'))))
      : h('div.cx-custom', h('div.cx-muted', 'No connections yet.')));
    const have = new Set(mine.map((s) => s.name));
    const claude = inv.claude || [];
    this.fromClaude.replaceChildren(...(claude.length ? claude.map((s) => this.card(s.name, s.source, s.summary, have.has(s.name), () => this.add(s.name, s.config))) : [h('div.cx-empty', h('div', h('b', 'No MCP servers found in Claude Desktop or Claude Code.')))]));
    this.addAllBtn.disabled = !claude.some((s) => !have.has(s.name));
    this.popular.replaceChildren(...POPULAR.map((p) => this.card(p.title, p.sub, null, have.has(p.name), () => this.add(p.name, p.cfg(this.app)))));
  }

  card(title, sub, code, added, onAdd) {
    return h('div.cx-card' + (added ? '.on' : ''),
      h('div.cx-card-head', h('div', h('div.cx-name', title), h('div.cx-sub', sub)), added ? h('span.pill.ok', 'Connected') : null),
      code ? h('code.plug-code', code) : null,
      h('div.cx-actions', h('button.btn.sm' + (added ? '' : '.primary'), { on: { click: onAdd } }, added ? 'Replace' : 'Add')));
  }

  async add(name, config) {
    try { await invoke('mcp_add', { name, config }); this.dirty = true; toast(`Connected ${name}. It's ready after pi reloads (when you leave this screen).`, 'success', { timeout: 3000 }); await this.refresh(); } catch (e) { toast(String(e), 'error'); }
  }

  async addAllClaude() {
    const have = new Set((this.inv.servers || []).map((s) => s.name));
    let n = 0;
    for (const s of this.inv.claude || []) { if (!have.has(s.name)) { try { await invoke('mcp_add', { name: s.name, config: s.config }); n++; } catch { /* skip */ } } }
    this.dirty = true;
    toast(`Added ${n} connection${n === 1 ? '' : 's'} from Claude.`, 'success');
    await this.refresh();
  }

  async remove(s) {
    if (!(await confirmDialog({ title: `Remove ${s.name}?`, message: 'pi stops using this MCP server. You can add it again any time.', okLabel: 'Remove', danger: true }))) return;
    try { await invoke('mcp_remove', { name: s.name }); this.dirty = true; await this.refresh(); } catch (e) { toast(String(e), 'error'); }
  }

  form() {
    const f = (label, el, help) => h('div.field', h('label', label), el, help ? h('div.help', help) : null);
    const name = h('input', { type: 'text', placeholder: 'e.g. github', spellcheck: 'false' });
    const kind = h('select', h('option', { value: 'stdio' }, 'Command (stdio)'), h('option', { value: 'http' }, 'URL (streamable HTTP)'));
    const target = h('input', { type: 'text', placeholder: 'npx -y @scope/server --flag', spellcheck: 'false' });
    const extra = h('textarea', { rows: '3', placeholder: 'KEY=value (one per line)', spellcheck: 'false' });
    const extraLabel = h('label', 'Environment variables');
    kind.addEventListener('change', () => {
      const http = kind.value === 'http';
      target.placeholder = http ? 'https://example.com/mcp' : 'npx -y @scope/server --flag';
      extraLabel.textContent = http ? 'Headers' : 'Environment variables';
      extra.placeholder = http ? 'Authorization: Bearer …  (one per line)' : 'KEY=value (one per line)';
    });
    const add = async () => {
      const n = name.value.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
      const t = target.value.trim();
      if (!n || !t) { toast('Give it a name and a command or URL.', 'warning'); return; }
      const lines = extra.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      let cfg;
      if (kind.value === 'http') {
        if (!/^https?:\/\//i.test(t)) { toast('The URL must start with http:// or https://', 'warning'); return; }
        cfg = { url: t };
        const headers = Object.fromEntries(lines.map((l) => l.split(/:\s*(.*)/s).slice(0, 2)).filter(([k, v]) => k && v));
        if (Object.keys(headers).length) cfg.headers = headers;
      } else {
        const parts = t.match(/(?:[^\s"]+|"[^"]*")+/g).map((x) => x.replace(/^"|"$/g, ''));
        cfg = cmdOf(parts[0], parts.slice(1));
        const env = Object.fromEntries(lines.map((l) => l.split(/=(.*)/s).slice(0, 2)).filter(([k, v]) => k && v != null));
        if (Object.keys(env).length) cfg.env = env;
      }
      await this.add(n, cfg);
      for (const el of [name, target, extra]) el.value = '';
    };
    return h('div.cx-custom', h('div.cx-form', f('Name', name), f('Type', kind), f('Command or URL', target), h('div.field', extraLabel, extra)),
      h('div.cx-actions', h('button.btn.sm.primary', { on: { click: add } }, 'Add connection')));
  }
}
