import { keyOf, capability } from './router.js';
import { openSetup } from './setup.js';
import { runDoctor } from './doctor.js';
// Slash commands. pi's built-in TUI commands aren't available over RPC, so each one is
// implemented here on top of RPC calls; TUI-only flows (/login, /mcp, …) hand the session to
// a real terminal. Extension commands, prompt templates and skills come from `get_commands`.

import { invoke } from './bridge.js';
import { showGuardMode, setGuardMode } from './guardmode.js';
import { h, ICONS, picker, modal, confirmDialog, inputDialog, toast, copyText, relTime, fmtTokens, fmtCost, baseName, esc } from './ui.js';

/** @type {{name:string,args?:string,desc:string,run:(app:any,arg:string)=>any,terminal?:boolean,keywords?:string}[]} */
export const BUILTINS = [
  // models & settings
  { name: 'model', args: '[provider/model]', desc: 'Select a model', run: (app, a) => (a ? setModelByName(app, a) : pickModel(app)) },
  { name: 'route', args: '[name|off|new]', desc: 'Auto-route between models (like OmniRoute)', keywords: 'omniroute combo auto fallback', run: (app, a) => routeCommand(app, a) },
  { name: 'brain', args: '[obsidian|dream]', desc: 'Pi Brain memory graph (manage lessons)', keywords: 'memory obsidian vault lessons graph', run: (app, a) => (a === 'obsidian' ? invoke('open_in_obsidian', { id: null }).catch((e) => toast(String(e), 'error')) : a === 'dream' ? app.brain.dream() : app.brain.show()) },
  { name: 'routing', desc: 'Routing & models: failover, auto routes, model order, custom models', keywords: 'failover route models providers order', run: (app) => import('./routing.js').then((m) => m.openRouting(app)) },
  { name: 'failover', args: '[on|off]', desc: 'Auto failover: backup models for limits, errors and refusals', keywords: 'fallback reroute limit refusal backup', run: (app, a) => (a === 'on' || a === 'off' ? app.updateSettings({ failover: { ...app.failoverCfg(), enabled: a === 'on' } }).then(() => toast(`Auto failover ${a}`, 'info')) : editFailover(app)) },
  { name: 'thinking', args: '[level]', desc: 'Set the thinking level', run: (app, a) => (a ? setThinking(app, a) : pickThinking(app)) },
  { name: 'settings', desc: 'Open settings', run: (app) => openSettings(app) },
  { name: 'scoped-models', desc: 'Configure models used for cycling (terminal)', terminal: true, run: (app) => app.handoff('Run /scoped-models there.') },
  { name: 'swarm', args: '<task>', desc: 'Parallel agents: split a task across several models at once', keywords: 'parallel agents swarm multi worktree', run: (app, a) => app.swarm.run(a) },
  { name: 'swarm-stop', desc: 'Stop the parallel agents (your project is left unchanged)', run: (app) => app.swarm.stop() },
  { name: 'rewind', desc: 'Rewind your files to before any message', keywords: 'undo checkpoint restore snapshot revert', run: (app) => app.rewind.showList() },
  { name: 'stats', desc: 'Brain stats: what each model did for you and what free models saved', keywords: 'insights savings success models', run: (app) => app.insights.showStats() },
  { name: 'usage', desc: 'Usage meter: tokens today, limits hit, resets and accounts', keywords: 'quota limits meter tokens cost accounts', run: (app) => app.insights.showUsage() },
  { name: 'voice', desc: 'Talk instead of typing (Windows voice typing)', keywords: 'mic dictate speech talk', run: (app) => app.voice() },
  { name: 'update', desc: 'Check for a newer Sway', run: (app) => app.checkUpdate(true) },
  { name: 'setup', desc: 'Guided setup: your PC, self-test, models, browser, workflows, notifications', keywords: 'onboarding wizard start configure', run: (app) => openSetup(app) },
  { name: 'doctor', desc: 'Self-test: check every part of Sway on this PC and fix problems', keywords: 'health check diagnose test broken', run: (app) => runDoctor(app) },
  { name: 'nightshift', args: '[task]', desc: 'Night shift: queue tasks that keep going through quota limits while you sleep (/nightshift <task> adds one)', keywords: 'night overnight sleep quota reset unattended queue', run: async (app, a) => { if (!(app.settings.queue || {}).nightShift) await app.updateSettings({ queue: { ...(app.settings.queue || {}), nightShift: true } }); if (a && a.trim()) app.queue.add(a); app.queue.toggle(true); } },
  { name: 'compare', args: '[task]', desc: 'Compare models: run one task on 2-4 models side by side, then keep the best version', keywords: 'versus vs side by side battle arena best model pick judge', run: (app, a) => app.compare.open((a || '').trim()) },
  { name: 'schedule', args: '[when: task]', desc: 'Scheduled tasks: e.g. /schedule every weekday at 9am: run the tests and fix anything that fails', keywords: 'cron recurring every daily weekly morning night timer automation repeat', run: (app, a) => app.scheduler.command(a) },
  { name: 'queue', args: '[task]', desc: 'Line up tasks to run one after another (/queue <task> adds one)', keywords: 'queue batch overnight later list', run: (app, a) => { if (a && a.trim()) app.queue.add(a); app.queue.toggle(true); } },
  { name: 'memory', desc: 'What Sway remembers about this project (conventions, decisions, what you approved or sent back)', keywords: 'remember project notes conventions', run: (app) => app.showMemory() },
  { name: 'activity', desc: 'Everything that happened in this task, color-coded and searchable', run: (app) => app.activity.toggle(true) },
  { name: 'browser', desc: 'Sway browser & accounts: sign in once so the AI can use your accounts', run: (app) => app.showBrowser() },
  { name: 'accounts', desc: 'Same as /browser', run: (app) => app.showBrowser() },
  { name: 'live', desc: 'Live view: lead, router, tools and advisor at work', keywords: 'live dashboard advisor tree swarm', run: (app) => app.live.toggle() },
  { name: 'graph', args: '[update]', desc: 'Knowledge graph of this project (Graphify)', keywords: 'graphify knowledge graph code map architecture', run: async (app, a) => { if (!app.graph.open) await app.graph.show(); if (a === 'update') app.graph.build_(false); } },
  { name: 'plugins', desc: 'Connectors, skills and plugins (like Claude\'s)', run: (app) => app.pluginsView.show('all') },
  { name: 'connectors', desc: 'MCP connectors: Notion, GitHub, Figma, Stripe… and your Claude ones', run: (app) => app.pluginsView.show('connectors') },
  { name: 'skills', desc: 'Skills and plugins from Claude\'s marketplace or GitHub', run: (app) => app.pluginsView.show('skills') },
  { name: 'providers', desc: 'Connect providers: API keys, subscriptions, local and custom models', run: (app) => app.connect.show() },
  { name: 'login', args: '[provider]', desc: 'Add provider authentication (opens terminal)', terminal: true, run: (app, a) => app.openTerminal(['auth', 'login', ...(a ? [a] : [])], { handoff: false }) },
  { name: 'logout', desc: 'Remove provider authentication (terminal)', terminal: true, run: (app) => app.handoff('Run /logout there.') },
  { name: 'llama', desc: 'Manage llama.cpp router models (terminal)', terminal: true, run: (app) => app.handoff('Run /llama there.') },
  // sessions
  { name: 'new', desc: 'Start a new session', run: (app) => app.newSession() },
  { name: 'resume', desc: 'Resume another session', run: (app) => pickSession(app) },
  { name: 'name', args: '[name]', desc: 'Set the session name', run: (app, a) => renameSession(app, a) },
  { name: 'session', desc: 'Session info and statistics', run: (app) => showSessionInfo(app) },
  { name: 'tree', desc: 'Browse the session tree', run: (app) => showTree(app) },
  { name: 'fork', desc: 'New session from an earlier message', run: (app) => pickFork(app) },
  { name: 'clone', desc: 'Duplicate the session at this point', run: (app) => cloneSession(app) },
  { name: 'compact', args: '[instructions]', desc: 'Compact the context', run: (app, a) => app.compact(a) },
  { name: 'import', args: '[path]', desc: 'Open a session .jsonl file', run: (app, a) => importSession(app, a) },
  // export & share
  { name: 'copy', desc: 'Copy the last assistant message', run: (app) => copyLast(app) },
  { name: 'reel', args: '[wide]', desc: 'Highlight reel: turn this task into a ~25-second video for TikTok, Shorts, Reels or X', keywords: 'video share tiktok shorts reels clip highlight record', run: (app, a) => import('./reelui.js').then((m) => m.showReel(app, { format: /wide|16/i.test(a || '') ? 'wide' : /vert|9/i.test(a || '') ? 'vertical' : undefined })) },
  { name: 'export', args: '[path]', desc: 'Export the session as HTML or JSONL', run: (app, a) => exportSession(app, a) },
  { name: 'share', desc: 'Upload and get a viewer link (terminal)', terminal: true, run: (app) => app.handoff('Run /share there.') },
  { name: 'bug', args: '[description]', desc: 'Prepare a bug report (terminal)', terminal: true, run: (app) => app.handoff('Run /bug there.') },
  // runtime & project
  { name: 'trust', desc: 'Save a project trust decision (terminal)', terminal: true, run: (app) => app.handoff('Run /trust there.') },
  { name: 'mcp', desc: 'Manage MCP servers (terminal)', terminal: true, run: (app) => app.handoff('Run /mcp there.') },
  { name: 'reload', desc: 'Reload extensions, skills, templates, context files', run: (app) => app.reload() },
  { name: 'hotkeys', desc: 'Keyboard shortcuts', run: () => showHotkeys() },
  { name: 'changelog', desc: 'Show changelog (terminal)', terminal: true, run: (app) => app.handoff('Run /changelog there.') },
  { name: 'quit', desc: 'Quit Pi', run: () => invoke('quit_app') },
  // app-only
  { name: 'terminal', desc: 'Continue this session in the terminal', keywords: 'tui console cli', run: (app) => app.handoff() },
  { name: 'gui', desc: 'You are in the GUI (use /gui from terminal pi to come here)', run: () => toast("You're already in the desktop app. Type /gui in terminal pi to move a session here.", 'info') },
  { name: 'folder', args: '[path]', desc: 'Open a project folder', keywords: 'cd project open', run: (app, a) => app.openFolder(a) },
  { name: 'progress', desc: 'Show progress & files used', keywords: 'plan steps files', run: (app) => app.progress.toggle(true) },
  { name: 'theme', args: '[dark|light|system|contrast]', desc: 'Switch theme', run: (app, a) => app.updateSettings({ theme: ['dark', 'light', 'system', 'contrast'].includes(a) ? a : (app.settings.theme === 'dark' ? 'light' : 'dark') }) },
  { name: 'project', desc: 'Project settings: a default model and instructions (AGENTS.md) for this folder', keywords: 'agents.md rules instructions folder default model', run: (app) => import('./prefs.js').then((p) => p.showProjectSettings(app)) },
  { name: 'preview', args: '[command]', desc: 'Live preview: run your app next to the chat and click any element to change it', keywords: 'run app dev server browser see page localhost click edit', run: (app, a) => (a ? app.preview.start(a) : app.preview.toggle()) },
  { name: 'review', desc: 'Review every change since the last commit: comment on lines, commit, or open a pull request', keywords: 'diff changes pr pull request commit git code review', run: (app) => app.review.show() },
  { name: 'pr', desc: 'Open a GitHub pull request with the current changes', keywords: 'pull request github push branch', run: async (app) => { await app.review.show(); app.review.pr(); } },
  { name: 'issue', args: '<number or link>', desc: 'Fix a GitHub issue: the agent reproduces and fixes it; the pull request then closes it', keywords: 'github bug ticket fix', run: (app, a) => app.review.fromIssue(a) },
  { name: 'mode', args: '[builder|learn|bugs|data|docs|normal]', desc: 'Work mode: App builder (no code talk), Learning, Bug hunter, Data, Docs', keywords: 'beginner non-developer explain teach bug data csv docs documentation', run: async (app, a) => { const k = String(a || '').trim().toLowerCase(); const map = { builder: 'builder', app: 'builder', learn: 'learn', learning: 'learn', bugs: 'bugs', bug: 'bugs', data: 'data', docs: 'docs', normal: 'normal', off: 'normal' }; if (map[k]) { await app.updateSettings({ mode: map[k] }); app.modes.render(); toast(`Mode: ${map[k]}`, 'success', { timeout: 1500 }); } else app.modes.choose(); } },
  { name: 'readaloud', desc: 'Read replies aloud (on/off)', keywords: 'voice speak speech tts hands-free', run: async (app) => { const on = !app.settings.readAloud; await app.updateSettings({ readAloud: on }); if (!on) try { speechSynthesis.cancel(); } catch {} toast(on ? 'Replies will be read aloud.' : 'Read aloud is off.', 'success', { timeout: 1800 }); } },
  { name: 'deploy', args: '[vercel|netlify|cloudflare|github pages]', desc: 'Deploy this project and get a public link', keywords: 'publish host live website vercel netlify pages share url', run: async (app, a) => { const { deployPrompt } = await import('./modes.js'); const found = await invoke('which_tools', { names: ['vercel', 'netlify', 'wrangler', 'gh', 'firebase', 'flyctl', 'railway'] }).catch(() => ({})); app.sendPrompt(deployPrompt(found, (a || '').trim()), []); } },
  { name: 'mcp', desc: 'Use Sway from other AI tools (Claude Code, Cursor, Codex…) as an MCP server', keywords: 'mcp server claude code cursor integrate api automation', run: (app) => app.remote.showMcp() },
  { name: 'replay', desc: 'Save this chat as a shareable replay (one HTML file that plays it back step by step)', keywords: 'share export html video playback demo recording', run: async (app) => {
    const { replaySteps, replayHtml } = await import('./replay.js');
    const { scrub } = await import('./report.js');
    const { messages } = (await app.pi.send({ type: 'get_messages' }).catch(() => null)) || {};
    const steps = replaySteps(messages, (t) => scrub(t, app.launch?.home || ''));
    if (!steps.length) { toast('Nothing to replay yet.', 'info'); return; }
    const title = (app.state.sessionName || app.firstUserText || 'A Sway session').slice(0, 90);
    const path = await invoke('save_file_dialog', { defaultName: `${title.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-').slice(0, 50) || 'sway-replay'}.html`, extension: 'html' }).catch(() => null);
    if (!path) return;
    try { await invoke('settings_file_write', { path, text: replayHtml(steps, { title }) }); toast('Replay saved. Keys, emails and your user name were removed.', 'success', { timeout: 8000, actions: [{ label: 'Open it', run: () => invoke('open_path', { path }) }] }); } catch (e) { toast(String(e), 'error'); }
  } },
  { name: 'telegram', desc: 'Control Sway from anywhere with your own Telegram bot, and get a message when tasks finish', keywords: 'chat bot remote notify phone message away anywhere', run: (app) => app.telegram.show() },
  { name: 'guard', desc: 'Safety guard: Careful (asks before anything risky) or Bypass (asks only when truly needed). /guard bypass, /guard careful', keywords: 'safety bypass yolo permissions ask approve careful auto allow', run: (app, args) => {
    const a = String(args || '').trim().toLowerCase();
    if (a === 'bypass' || a === 'careful') return setGuardMode(app, a, 'all');
    return showGuardMode(app);
  } },
  { name: 'phone', desc: 'Phone remote: watch Sway, send tasks and answer sign-offs from your phone (same Wi-Fi)', keywords: 'mobile remote control qr wifi away', run: (app) => app.remote.show() },
  { name: 'leaderboard', desc: 'Which models do best on your own work, ranked', keywords: 'stats best model ranking scores', run: (app) => app.insights.showStats() },
  { name: 'audit', desc: 'Open the audit log: every file touched and command run, per month', keywords: 'log history security compliance', run: async () => { const d = await invoke('audit_folder'); invoke('open_path', { path: d }).catch(() => {}); } },
  { name: 'report', desc: 'Report a problem: copies a scrubbed report (no keys or personal info) and opens GitHub', keywords: 'bug issue feedback crash broken help', run: (app) => import('./report.js').then((r) => r.showReport(app)) },
  { name: 'shortcuts', desc: 'Keyboard shortcuts (Ctrl+/)', keywords: 'keys hotkeys keyboard', run: () => import('./prefs.js').then((p) => p.showShortcuts()) },
  { name: 'stop', desc: 'Stop the current run (Esc)', run: (app) => app.abort() },
  { name: 'retry', desc: 'Resend your last message', run: (app) => app.retryLast() },
];

export function findBuiltin(name) {
  return BUILTINS.find((c) => c.name === name);
}

/** All commands for the palette: built-ins + discovered (extensions, templates, skills). */
export function allCommands(app) {
  const builtinNames = new Set(BUILTINS.map((b) => b.name));
  const discovered = (app.state.commands || [])
    .filter((c) => !builtinNames.has(c.name))
    .map((c) => ({
      name: c.name,
      desc: c.description || '',
      source: c.source,
      scope: c.sourceInfo?.scope,
    }));
  return [...BUILTINS.map((b) => ({ ...b, source: 'builtin' })), ...discovered];
}

// ------------------------------------------------------------------ models
export { pickModel } from './models.js';
import { pickModel, editRoute, editFailover } from './models.js';

async function setModel(app, provider, modelId) {
  const models = await app.getModels();
  const m = models.find((x) => x.provider === provider && x.id === modelId);
  if (m) return app.chooseModel(m);
  try {
    const r = await app.pi.send({ type: 'set_model', provider, modelId });
    await app.activateRoute('', { silent: true });
    app.setModelState(r);
  } catch (e) { toast(e.message, 'error'); }
}

async function routeCommand(app, arg) {
  const a = (arg || '').trim();
  const routes = app.settings.routes || [];
  if (!a) return pickModel(app);
  if (a === 'off') return app.activateRoute('');
  if (a === 'new') return editRoute(app, null);
  const r = routes.find((x) => x.name.toLowerCase() === a.toLowerCase()) || routes.find((x) => x.name.toLowerCase().includes(a.toLowerCase()));
  if (r) return app.activateRoute(r.id);
  toast(`No route named "${a}".`, 'warning');
}

async function setModelByName(app, arg) {
  const [p, ...rest] = arg.split('/');
  if (rest.length) return setModel(app, p, rest.join('/'));
  const models = await app.getModels();
  const q = arg.toLowerCase();
  const hit = models.find((m) => m.id.toLowerCase() === q) || models.find((m) => m.id.toLowerCase().includes(q) || (m.name || '').toLowerCase().includes(q));
  if (hit) return setModel(app, hit.provider, hit.id);
  toast(`No model matches "${arg}"`, 'warning');
  return pickModel(app);
}

export async function pickThinking(app) {
  let levels = ['off'];
  try { levels = (await app.pi.send({ type: 'get_available_thinking_levels' }))?.levels || levels; } catch { /* keep */ }
  const desc = { off: 'No extended reasoning', minimal: 'Fastest reasoning', low: 'Light reasoning', medium: 'Balanced', high: 'Deep reasoning', xhigh: 'Very deep', max: 'Maximum effort' };
  await picker({
    title: 'Thinking level', subtitle: levels.length === 1 ? 'This model has no reasoning levels' : 'Shift+Tab cycles levels',
    items: levels.map((l) => ({ id: l, title: l, sub: desc[l] || '', current: l === app.state.thinkingLevel })),
    onPick: (it) => setThinking(app, it.id),
  });
}

async function setThinking(app, level) {
  try {
    await app.pi.send({ type: 'set_thinking_level', level });
    app.setThinkingState(level);
  } catch (e) { toast(e.message, 'error'); }
}

// ------------------------------------------------------------------ sessions
export async function pickSession(app) {
  let sessions = [];
  try { sessions = await invoke('list_sessions'); } catch (e) { toast(String(e), 'error'); return; }
  const cwd = (app.state.cwd || '').toLowerCase();
  const items = sessions.map((s) => ({
    id: s.path,
    title: s.name || s.title || '(empty session)',
    sub: s.cwd,
    side: `${relTime(s.modifiedMs)} · ${s.messageCount} msg`,
    group: s.cwd.toLowerCase() === cwd ? 'This folder' : 'Other folders',
    current: s.path === app.state.sessionFile,
    keywords: s.id,
    data: s,
  }));
  items.sort((a, b) => (a.group === b.group ? 0 : a.group === 'This folder' ? -1 : 1));
  await picker({
    title: 'Resume session', wide: true, items, placeholder: 'Search sessions by name, message or folder…',
    emptyText: 'No saved sessions yet',
    onPick: (it) => app.openSession(it.data.path, it.data.cwd),
  });
}

async function renameSession(app, name) {
  if (!name) {
    name = await inputDialog({ title: 'Rename session', value: app.state.sessionName || '', placeholder: 'Session name', okLabel: 'Rename' });
    if (name == null) return;
  }
  try {
    await app.pi.send({ type: 'set_session_name', name: name.trim() });
    app.state.sessionName = name.trim();
    app.updateTitle();
    app.sidebar.refreshSoon();
  } catch (e) { toast(e.message, 'error'); }
}

export async function showSessionInfo(app) {
  let st, stats;
  try {
    [st, stats] = await Promise.all([app.pi.send({ type: 'get_state' }), app.pi.send({ type: 'get_session_stats' })]);
  } catch (e) { toast(e.message, 'error'); return; }
  const t = stats?.tokens || {};
  const ctx = stats?.contextUsage;
  const rows = [
    ['Name', st?.sessionName || '—'],
    ['Session ID', stats?.sessionId || st?.sessionId || '—'],
    ['File', stats?.sessionFile || st?.sessionFile || 'not saved'],
    ['Folder', app.state.cwd],
    ['Model', st?.model ? `${st.model.provider}/${st.model.id}` : '—'],
    ['Thinking', st?.thinkingLevel || 'off'],
    ['Messages', `${stats?.userMessages ?? 0} user · ${stats?.assistantMessages ?? 0} assistant · ${stats?.toolCalls ?? 0} tool calls`],
    ['Context', ctx ? `${ctx.tokens != null ? fmtTokens(ctx.tokens) : '?'} / ${fmtTokens(ctx.contextWindow)}${ctx.percent != null ? ` (${Math.round(ctx.percent)}%)` : ''}` : '—'],
    ['Auto-compaction', st?.autoCompactionEnabled ? 'on' : 'off'],
    ['Steering / follow-up', `${st?.steeringMode} / ${st?.followUpMode}`],
  ];
  const usage = h('table.rt',
    h('thead', h('tr', h('th', 'Tokens'), h('th.r', 'Input'), h('th.r', 'Output'), h('th.r', 'Cache read'), h('th.r', 'Cache write'), h('th.r', 'Cost'))),
    h('tbody', h('tr', h('td', 'Session total'), h('td.r', fmtTokens(t.input)), h('td.r', fmtTokens(t.output)), h('td.r', fmtTokens(t.cacheRead)), h('td.r', fmtTokens(t.cacheWrite)), h('td.r', fmtCost(stats?.cost ?? 0)))));
  const body = h('div.modal-body',
    h('dl.kv', rows.flatMap(([k, v]) => [h('dt', k), h('dd', String(v))])),
    h('div', { style: { marginTop: '18px' } }, h('div.table-wrap', usage)));
  const file = stats?.sessionFile || st?.sessionFile;
  modal({
    title: 'Session', body, wide: true,
    footer: [
      file ? h('button.btn', { on: { click: () => invoke('reveal_path', { path: file }) } }, 'Show file') : null,
      h('button.btn.primary', { on: { click: (e) => e.target.closest('.backdrop').querySelector('.modal-head .icon-btn').click() } }, 'Close'),
    ],
  });
}

export async function showTree(app) {
  let data;
  try { data = await app.pi.send({ type: 'get_tree' }); } catch (e) { toast(e.message, 'error'); return; }
  const roots = data?.tree || [];
  const leaf = data?.leafId;
  const onPath = new Set();
  (function mark(nodes) {
    for (const n of nodes) {
      if (n.entry?.id === leaf || mark(n.children || [])) { onPath.add(n.entry?.id); return true; }
    }
    return false;
  })(roots);

  const describe = (e) => {
    if (e.type === 'message') {
      const m = e.message || {};
      const text = typeof m.content === 'string' ? m.content
        : (m.content || []).map((c) => c.type === 'text' ? c.text : c.type === 'toolCall' ? `⚙ ${c.name}` : c.type === 'thinking' ? '' : `[${c.type}]`).filter(Boolean).join(' ');
      // A one-line preview: no markdown syntax (tables, headings, emphasis, code fences).
      const plain = String(text).replace(/```[\s\S]*?```/g, ' [code] ').replace(/^\s*\|?[-:| ]{3,}\|?\s*$/gm, ' ').replace(/[|#*_`>]+/g, ' ').replace(/\s+/g, ' ').trim();
      return { role: m.role === 'toolResult' ? 'tool' : m.role, text: m.role === 'toolResult' ? `${m.toolName} result` : plain };
    }
    if (e.type === 'compaction') return { role: 'compact', text: 'Context compacted' };
    if (e.type === 'branch_summary') return { role: 'branch', text: 'Branch summary' };
    if (e.type === 'session_info') return { role: 'name', text: e.name || '(cleared)' };
    if (e.type === 'model_change') return { role: 'model', text: `${e.provider}/${e.modelId}` };
    if (e.type === 'thinking_level_change') return { role: 'think', text: e.thinkingLevel };
    return { role: e.type, text: e.label || '' };
  };
  const hideRoles = new Set(['tool']);
  function nodeEl(n) {
    const e = n.entry || {};
    const d = describe(e);
    const kids = (n.children || []).map(nodeEl).filter(Boolean);
    if (hideRoles.has(d.role) && kids.length <= 1) return kids[0] || null;
    const row = h('div.tree-node' + (onPath.has(e.id) ? '.on-path' : '') + (e.id === leaf ? '.leaf' : ''),
      h('span.tn-role.' + d.role, d.role), h('span.tn-text', { title: d.text }, (d.text || '').replace(/\s+/g, ' ').slice(0, 200) || '—'),
      n.label ? h('span.cap', n.label) : null,
      d.role === 'user' ? h('span.tn-actions', h('button.btn.sm', { on: { click: () => { m.close(); forkFrom(app, e.id); } } }, 'Fork here')) : null);
    if (kids.length > 1) return h('div', row, h('div.tree-children', kids));
    return h('div', row, kids);
  }
  const body = h('div.modal-body.tree', roots.length ? roots.map(nodeEl) : h('div.pal-empty', 'This session is empty.'));
  const m = modal({ title: 'Session tree', subtitle: 'Bold = current position. Fork from any of your messages to branch off.', body, wide: true });
}

export async function pickFork(app) {
  let msgs;
  try { msgs = (await app.pi.send({ type: 'get_fork_messages' }))?.messages || []; } catch (e) { toast(e.message, 'error'); return; }
  if (!msgs.length) { toast('No earlier messages to fork from.', 'info'); return; }
  await picker({
    title: 'Fork from message', subtitle: 'Starts a new session from the chosen message; its text goes back into the editor.', wide: true,
    items: msgs.slice().reverse().map((m) => ({ id: m.entryId, title: (m.text || '').replace(/\s+/g, ' ').slice(0, 200) })),
    onPick: (it) => forkFrom(app, it.id),
  });
}

async function forkFrom(app, entryId) {
  try {
    const r = await app.pi.send({ type: 'fork', entryId });
    if (r?.cancelled) { toast('Fork was cancelled by an extension.', 'info'); return; }
    await app.afterSessionChange();
    if (r?.text) app.composer.setText(r.text, false);
    toast('Forked into a new session.', 'success');
  } catch (e) { toast(e.message, 'error'); }
}

async function cloneSession(app) {
  try {
    const r = await app.pi.send({ type: 'clone' });
    if (r?.cancelled) { toast('Clone was cancelled by an extension.', 'info'); return; }
    await app.afterSessionChange();
    toast('Session cloned.', 'success');
  } catch (e) { toast(e.message, 'error'); }
}

async function importSession(app, path) {
  if (!path) path = await invoke('pick_session_file', { start: app.launch?.sessionsDir || null });
  if (!path) return;
  app.openSession(path, null);
}

// ------------------------------------------------------------------ export
async function copyLast(app) {
  try {
    const r = await app.pi.send({ type: 'get_last_assistant_text' });
    if (!r?.text) { toast('No assistant message yet.', 'info'); return; }
    await copyText(r.text);
    toast('Copied the last response.', 'success', { timeout: 2000 });
  } catch (e) { toast(e.message, 'error'); }
}

export async function exportSession(app, path, { format = null } = {}) {
  const file = app.state.sessionFile;
  let target = path?.trim();
  if (!target && format) {
    const base = (app.state.sessionName || app.firstUserText || 'pi-session').slice(0, 60).replace(/[^\w.-]+/g, '-');
    target = await invoke('save_file_dialog', { defaultName: `${base}.${format}`, extension: format });
    if (!target) return;
  }
  if (!target) {
    const choice = await picker({
      title: 'Export session',
      items: [
        { id: 'html', title: 'HTML page', sub: 'A self-contained, shareable transcript' },
        { id: 'jsonl', title: 'JSONL session file', sub: 'Exact copy that pi can import', data: null },
      ],
    });
    if (!choice) return;
    const base = (app.state.sessionName || 'pi-session').replace(/[^\w.-]+/g, '-');
    target = await invoke('save_file_dialog', { defaultName: `${base}.${choice.id}`, extension: choice.id });
    if (!target) return;
  }
  try {
    if (/\.jsonl$/i.test(target)) {
      if (!file) { toast('This session is not saved to disk yet.', 'warning'); return; }
      await invoke('copy_file', { from: file, to: target });
    } else {
      const r = await app.pi.send({ type: 'export_html', outputPath: target });
      target = r?.path || target;
    }
    toast(`Exported to ${target}`, 'success', { timeout: 9000, actions: [{ label: 'Open', run: () => invoke('open_path', { path: target }) }, { label: 'Show in folder', run: () => invoke('reveal_path', { path: target }) }, { label: 'Copy path', run: () => copyText(target).then(() => toast('Path copied.', 'success', { timeout: 1500 })) }] });
  } catch (e) { toast(`Export failed: ${e.message || e}`, 'error'); }
}

// ------------------------------------------------------------------ settings
export function openSettings(app) {
  const s = { ...app.settings };
  const st = app.state;
  const sw = (checked, onChange) => {
    const input = h('input', { type: 'checkbox' });
    input.checked = !!checked;
    input.addEventListener('change', () => onChange(input.checked));
    return h('label.switch', input, h('span'));
  };
  const seg = (options, value, onChange) => {
    const box = h('div.seg');
    for (const [v, label] of options) {
      const b = h('button' + (v === value ? '.on' : ''), { on: { click: () => { box.querySelectorAll('button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); onChange(v); } } }, label);
      box.append(b);
    }
    return box;
  };
  const row = (label, help, control) => h('div.toggle-row', h('div', h('div.t-label', label), help ? h('div.t-help', help) : null), control);

  const piPath = h('input', { type: 'text', placeholder: app.launch?.piPath || 'auto-detect', spellcheck: 'false' });
  piPath.value = s.piPath || '';
  const piArgs = h('input', { type: 'text', placeholder: 'e.g. --provider anthropic --model claude-sonnet-4-5', spellcheck: 'false' });
  piArgs.value = (s.piArgs || []).join(' ');
  const frames = h('input', { type: 'number', min: '0', max: '24' });
  frames.value = s.videoFrames ?? 6;
  const fontSize = h('input', { type: 'number', min: '11', max: '20' });
  fontSize.value = s.fontSize ?? 14;

  const runtime = h('div',
    h('div.settings-sec', 'Agent (this session)'),
    row('Steering mode', 'How messages typed while pi works are delivered', seg([['one-at-a-time', 'One at a time'], ['all', 'All']], st.steeringMode, (v) => app.pi.send({ type: 'set_steering_mode', mode: v }).then(() => { st.steeringMode = v; }))),
    row('Follow-up mode', 'Messages queued with Alt+Enter', seg([['one-at-a-time', 'One at a time'], ['all', 'All']], st.followUpMode, (v) => app.pi.send({ type: 'set_follow_up_mode', mode: v }).then(() => { st.followUpMode = v; }))),
    row('Auto-compaction', 'Summarize old context when the window fills up', sw(st.autoCompaction, (v) => app.pi.send({ type: 'set_auto_compaction', enabled: v }).then(() => { st.autoCompaction = v; }))),
    row('Auto-retry', 'Retry on overloaded / rate-limit / 5xx errors', sw(st.autoRetry !== false, (v) => app.pi.send({ type: 'set_auto_retry', enabled: v }).then(() => { st.autoRetry = v; }))),
    row('Auto failover', (() => { const f = app.failoverCfg(); return f.enabled ? (f.models.length ? `On · ${f.models.length} backups · ${f.order === 'best' ? 'best suited' : 'your order'}` : 'On · automatic (next best listed model)') : 'Off'; })(),
      h('button.btn.sm', { on: { click: () => { m.close(); editFailover(app); } } }, 'Configure…')),
    row('Model & thinking', `${st.model ? st.model.provider + '/' + st.model.id : 'none'} · ${st.thinkingLevel}`,
      h('div.row', h('button.btn.sm', { on: { click: () => pickModel(app) } }, 'Model…'), h('button.btn.sm', { on: { click: () => pickThinking(app) } }, 'Thinking…'))),
  );

  const priv = app.private;
  const modelChips = () => h('div.pm-chips', (s.privateModels || []).map((k) => h('span.cap', k.split('/').slice(1).join('/') || k)));
  let chipsBox = null;
  let tiersBox = null;
  const prRouting = () => (s.privateRouting && typeof s.privateRouting === 'object' ? s.privateRouting : {});
  // Your private models in two tiers. Click one to move it: the name check can't know every model.
  const tierView = () => {
    const keys = s.privateModels || [];
    if (!keys.length) return h('div.help', 'Pick your private models first.');
    const on = prRouting().uncensoredFirst !== false;
    const flip = (k) => {
      const tiers = { ...(prRouting().tiers || {}) };
      tiers[k] = app.isUncensored(k, prRouting()) ? 'normal' : 'uncensored';
      s.privateRouting = { ...prRouting(), tiers };
      tiersBox.replaceChildren(tierView());
    };
    const chip = (k) => h('button.cap.pm-tier', { type: 'button', title: 'Click to move it to the other tier', on: { click: () => flip(k) } }, k.split('/').slice(1).join('/') || k);
    // In the order they'll be tried (strongest first within each tier).
    const byModel = new Map((app.modelsCache?.all || []).map((x) => [keyOf(x), x]));
    const ordered = [...keys].sort((a, b) => (byModel.has(b) ? capability(byModel.get(b)) : 0) - (byModel.has(a) ? capability(byModel.get(a)) : 0));
    const unc = ordered.filter((k) => app.isUncensored(k, prRouting()));
    const normal = ordered.filter((k) => !app.isUncensored(k, prRouting()));
    return h('div.pm-tier-rows' + (on ? '' : '.off'),
      h('div.pm-tier-row', h('span.pm-tier-label', on ? '1 · Uncensored (tried first)' : 'Uncensored'), h('div.pm-chips', unc.length ? unc.map(chip) : h('span.help', 'None yet: add an abliterated/uncensored model with Change…, or click a model below to move it here.'))),
      h('div.pm-tier-row', h('span.pm-tier-label', on ? '2 · Normal (fallback)' : 'Normal'), h('div.pm-chips', normal.length ? normal.map(chip) : h('span.help', 'None yet: add a few of your smartest models (e.g. Claude, GPT) with Change… so there is something to fall back to.'))));
  };
  const privSec = app.isPrivate
    ? h('div',
      h('div.settings-sec', 'Private mode'),
      row('Models', 'Only these are used in private mode. Their order is set below (uncensored first), not by the order you ticked them.',
        h('div.row', (chipsBox = h('div', modelChips())), h('button.btn.sm', {
          on: {
            click: async () => {
              const keys = await priv.pickModels({ initial: s.privateModels || [] });
              if (!keys) return;
              s.privateModels = keys;
              await app.updateSettings({ privateModels: keys });
              app.modelsCache = null;
              chipsBox.replaceChildren(modelChips());
              tiersBox?.replaceChildren(tierView());
            },
          },
        }, 'Change…'))),
      row('Uncensored models first', 'Abliterated and uncensored models get every chance first. Your smartest normal models take over only once all of them have failed, refused or had their work sent back.',
        sw(prRouting().uncensoredFirst !== false, (v) => { s.privateRouting = { ...prRouting(), uncensoredFirst: v }; tiersBox.replaceChildren(tierView()); })),
      (tiersBox = h('div.pm-tiers', tierView())),
      row('Auto-lock', 'Ask for the PIN again after this long without activity',
        seg([[0, 'Never'], [5, '5 min'], [15, '15 min'], [30, '30 min'], [60, '1 h']], Number(s.autoLockMinutes ?? 15), (v) => { s.autoLockMinutes = v; })),
      row('PIN', 'Change the PIN that opens private mode',
        h('div.row', h('button.btn.sm', { on: { click: () => priv.changePin() } }, 'Change PIN…'), h('button.btn.sm', { on: { click: () => { m.close(); priv.lock(); } } }, 'Lock now'))),
      h('div.help', { style: { fontSize: '12px', color: 'var(--muted)' } }, `Private data lives in ${priv.status.root || '~/.pi/private'}: its own chats, Pi Brain vault and settings. Normal mode never reads it.`))
    : h('div',
      h('div.settings-sec', 'Private mode'),
      row('Private mode', 'A separate, PIN-locked workspace with its own chats, memory and models',
        h('button.btn.sm', { on: { click: () => { m.close(); priv.open(); } } }, priv.status.configured ? 'Open…' : 'Set up…')));

  const nset = s.notifications && typeof s.notifications === 'object' ? s.notifications : {};
  const qset = s.queue && typeof s.queue === 'object' ? s.queue : {};
  const mset = s.memory && typeof s.memory === 'object' ? s.memory : {};
  const swaySec = h('div',
    h('div.settings-sec', 'Sway'),
    row('Local brain & routing', (() => { const b = app.brainCfg(); return b.on ? `On · ${b.priority === 'quality' ? 'best quality' : b.priority} · ${b.strict ? 'strict' : 'lenient'} checks` : 'Off'; })(),
      h('button.btn.sm', { on: { click: () => { m.close(); import('./routing.js').then((r) => r.openRouting(app)); } } }, 'Configure…')),
    row('Notifications', 'When you\'re in another app: task done, sign-off, questions, sign-ins, errors, queue',
      sw(nset.on !== false, (v) => { s.notifications = { ...nset, on: v }; })),
    row('Ask me before a task counts as done', 'The Yes / No sign-off after work passes the check',
      sw(s.signoff !== false, (v) => { s.signoff = v; })),
    row('Project memory', 'Remember conventions, decisions and what you approved or sent back, per project',
      h('div.row', sw(mset.on !== false, (v) => { s.memory = { ...mset, on: v }; }), h('button.btn.sm', { on: { click: () => { m.close(); app.showMemory(); } } }, 'Open…'))),
    row('Queue: fresh chat per task', null, sw(qset.fresh !== false, (v) => { s.queue = { ...(s.queue || qset), fresh: v }; })),
    row("Queue: don't wait for my sign-off", 'Move on when the brain passes the work; review later', sw(qset.unattended === true, (v) => { s.queue = { ...(s.queue || qset), unattended: v }; })),
    row('Autopilot: answer its own questions after', 'While Autopilot works alone, a question it asks picks the recommended answer after this long',
      seg([[30, '30 s'], [60, '1 min'], [180, '3 min'], [0, 'Wait for me']], Number((s.autopilot || {}).autoPickSec ?? 60), (v) => { s.autopilot = { ...(s.autopilot || {}), autoPickSec: v }; })),
    row('Autopilot: stop after', 'Improvement rounds before it wraps up on its own (it never stops by itself unless you set a limit)',
      seg([[0, 'Never'], [5, '5 rounds'], [10, '10'], [25, '25']], Number((s.autopilot || {}).maxRounds ?? 0), (v) => { s.autopilot = { ...(s.autopilot || {}), maxRounds: v }; })),
    row('Self-test & setup', 'Check every part of Sway on this PC, or walk through setup again',
      h('div.row', h('button.btn.sm', { on: { click: () => { m.close(); runDoctor(app); } } }, 'Run self-test'), h('button.btn.sm', { on: { click: () => { m.close(); openSetup(app); } } }, 'Setup…'), h('button.btn.sm', { on: { click: () => app.checkUpdate(true) } }, 'Check for updates'))),
  );

  const provSec = h('div',
    h('div.settings-sec', 'Providers'),
    row('Providers & API keys', 'Subscriptions, API keys for common providers, local models and custom endpoints',
      h('button.btn.sm', { on: { click: () => { m.close(); app.connect.show(); } } }, 'Manage…')),
    row('Monthly budget', 'For pay-per-token models only. At 80% you get a warning; at 100% Sway switches to a free or subscription model. Empty = no limit.',
      h('div.row', h('span', '$'), h('input.budget-input', { type: 'number', min: '0', step: '1', placeholder: 'no limit', value: s.budget?.monthly || '', on: { change: (e) => { const v = Math.max(0, Number(e.target.value) || 0); s.budget = { ...(s.budget || {}), monthly: v || null }; } } }),
        h('span.pd-muted', (() => { const mo = new Date().toISOString().slice(0, 7); const sp = app.insights?.months?.[mo] || 0; return ` spent this month: $${sp.toFixed(2)}`; })()))),
    row('Audit log', 'Every file an agent touched and every command it ran, saved per month on this PC', h('div.row', sw(s.audit !== false, (v) => { s.audit = v; }), h('button.btn.sm', { on: { click: async () => { const d = await invoke('audit_folder'); invoke('open_path', { path: d }).catch(() => {}); } } }, 'Open folder'))),
    app.policy ? row('Managed by your organisation', `${app.policy.message || 'Some providers, models or commands are limited by a policy file.'} (${app.policy._path || ''})`, h('span.pd-muted', 'policy.json')) : null);

  const appSec = h('div',
    h('div.settings-sec', 'Appearance'),
    row('Theme', null, seg([['dark', 'Dark'], ['light', 'Light'], ['system', 'System'], ['contrast', 'High contrast']], s.theme, (v) => { s.theme = v; app.applySettings(s); })),
    row('Show thinking', 'Display reasoning blocks (Ctrl+T)', sw(s.showThinking, (v) => { s.showThinking = v; app.applySettings(s); })),
    row('Expand tool output', 'Open tool cards by default (Ctrl+O)', sw(s.expandTools, (v) => { s.expandTools = v; app.applySettings(s); })),
    row('Font size', null, fontSize),
    row('Font', null, seg([['system', 'Default'], ['rounded', 'Rounded'], ['serif', 'Serif'], ['mono', 'Mono']], s.uiFont || 'system', (v) => { s.uiFont = v; app.applySettings(s); })),
    row('Density', 'Compact fits more of the chat on screen', seg([['comfortable', 'Comfortable'], ['compact', 'Compact']], s.density || 'comfortable', (v) => { s.density = v; app.applySettings(s); })),
    row('Your settings', 'Move them to another PC (API keys and passwords are never included)', h('div.row', h('button.btn.sm', { on: { click: () => import('./prefs.js').then((p) => p.exportSettings(app)) } }, 'Export…'), h('button.btn.sm', { on: { click: () => { m.close(); import('./prefs.js').then((p) => p.importSettings(app)); } } }, 'Import…'))),
    h('div.settings-sec', 'Terminal & files'),
    row('Use Windows Terminal', 'For /terminal hand-off, when wt.exe is installed', sw(s.preferWindowsTerminal, (v) => { s.preferWindowsTerminal = v; })),
    row('Video frames', 'Frames sampled from attached videos (needs ffmpeg). 0 = send the path only', frames),
    h('div.settings-sec', 'pi'),
    h('div.field', h('label', 'pi executable'), piPath, h('div.help', `Leave empty to auto-detect. Detected: ${app.launch?.piPath || 'not found'}`)),
    h('div.field', h('label', 'Extra pi arguments'), piArgs, h('div.help', 'Added to every pi process the app starts. Takes effect on the next restart (/reload).')),
    h('div.help', { style: { fontSize: '12px', color: 'var(--muted)' } }, `Sessions: ${app.launch?.sessionsDir || ''} · Sway ${app.launch?.version || ''}`),
  );

  const m = modal({
    title: 'Settings', wide: true,
    body: h('div.modal-body', swaySec, runtime, provSec, privSec, appSec),
    footer: [
      h('button.btn', { on: { click: () => m.close() } }, 'Cancel'),
      h('button.btn.primary', {
        on: {
          click: async () => {
            s.piPath = piPath.value.trim();
            s.piArgs = piArgs.value.trim() ? piArgs.value.trim().match(/(?:[^\s"]+|"[^"]*")+/g).map((x) => x.replace(/^"|"$/g, '')) : [];
            s.videoFrames = Math.max(0, Math.min(24, parseInt(frames.value, 10) || 0));
            s.fontSize = Math.max(11, Math.min(20, parseInt(fontSize.value, 10) || 14));
            await app.updateSettings(s);
            app.private.lastActivity = Date.now();
            m.close();
          },
        },
      }, 'Save'),
    ],
    onClose: () => app.applySettings(app.settings),
  });
}

export function showHotkeys() {
  const keys = [
    ['Send message', 'Enter'], ['New line', 'Shift+Enter'], ['Steer while pi works', 'Enter'], ['Queue follow-up', 'Alt+Enter / Ctrl+Q'],
    ['Restore queued messages', 'Alt+Up'], ['Stop / interrupt', 'Esc'], ['Run shell command', '!command  (!!command = keep out of context)'],
    ['Command palette', 'Ctrl+K or /'], ['New chat', 'Ctrl+N'], ['Resume session', 'Ctrl+R'], ['Select model', 'Ctrl+L'],
    ['Cycle model', 'Ctrl+P'], ['Cycle thinking level', 'Shift+Tab'], ['Toggle thinking blocks', 'Ctrl+T'], ['Toggle tool output', 'Ctrl+O'],
    ['Progress & files', 'Ctrl+J'], ['Toggle sidebar', 'Ctrl+B'], ['Open folder', 'Ctrl+Shift+O'], ['Settings', 'Ctrl+,'],
    ['Continue in terminal', '/terminal'], ['Previous prompt', 'Up (empty editor)'], ['Jump to latest', 'Ctrl+End'],
  ];
  modal({
    title: 'Keyboard shortcuts',
    body: h('div.modal-body', h('div.kbd-grid', keys.flatMap(([a, k]) => [h('span', a), h('span', k.split(' / ').map((x, i) => [i ? ' / ' : '', h('kbd', x)]))]))),
  });
}

export { esc, ICONS, confirmDialog, baseName };
