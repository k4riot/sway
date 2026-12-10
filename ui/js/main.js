// Sway: app controller. Owns state, the pi process lifecycle and event routing.

import { invoke } from './bridge.js';
import { PiClient } from './rpc.js';
import { h, ICONS, toast, picker, confirmDialog, inputDialog, questionDialog, guardDialog, parseGuardTitle, modal, fmtTokens, fmtCost, baseName, esc, topModal } from './ui.js';
import { renderCtx } from './render.js';
import { Transcript } from './transcript.js';
import { Composer } from './composer.js';
import { Sidebar } from './sidebar.js';
import { ProgressPanel } from './progress.js';
import { pickModel, pickThinking, pickSession, openSettings, showTree } from './commands.js';
import { BrainView } from './brain.js';
import { isListed, setSubscriptionProviders, isSubscription } from './modelui.js';
import { PrivateMode, SWITCH_KEY } from './private.js';
import { openRouting, routingSummary } from './routing.js';
import { Activity } from './activity.js';
import { ensureWorkflows } from './workflows.js';
import { PopoutHost, startPopout } from './popout.js';
import { Notifier } from './notify.js';
import { TaskQueue } from './queue.js';
import { openSetup } from './setup.js';

const one = (s, n = 140) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
import { handoffTitle } from './handoff.js';
import { showReel } from './reelui.js';
import { Compare } from './compare.js';
import { Scheduler } from './schedule.js';
import { FindBar, Pins, SelectionAsk } from './chatplus.js';
import { WorkLight, roomWords } from './worklight.js';
import { showPalette, showShortcuts, applyProjectPrefs } from './prefs.js';
import { captureErrors } from './report.js';
import { estimate, fmtRange, budgetState, monthOf } from './money.js';
import { policyAllows } from './policy.js';
import { Preview } from './preview.js';
import { Review } from './review.js';
import { Modes, speakable } from './modes.js';
import { Remote } from './remote.js';
import { Telegram } from './telegram.js';
captureErrors();
import { TermView, terminalAvailable, warnNoXterm } from './termview.js';
import { TerminalLauncher } from './termlauncher.js';
import { ConnectView, tuneLocal, LOCAL_FALLBACK } from './connect.js';
import { QuickStart } from './quickstart.js';
import { refreshGuardBadge } from './guardmode.js';
import { brainPick, brainFollowUp, brainReview, brainAnswer, BRAIN_DEFAULT, hardChecks, isUserBlock } from './localbrain.js';
import { Swarm } from './swarm.js';
import { Rewind } from './rewind.js';
import { Insights } from './insights.js';
import { PluginsView } from './plugins.js';
import { GraphView } from './graphify.js';
import { LiveView } from './live.js';
import { Autopilot } from './autopilot.js';
import { Router, keyOf, isFailoverError, STRATEGIES, errorKind, isRefusal, isAccountLimit, rankBest, rankQuality, retryAfterMs, isFree, tierOrder, UNCENSORED_NAME, isUnavailableModel, fitsContext } from './router.js';
// Sway's own follow-up prompts (retries, hand-offs, advisor) carry this tag so the chat shows them as a compact
// line instead of as if you'd typed them.
const SWAY_NOTE = '[Sway] ';

class App {
  constructor() {
    this.pi = new PiClient();
    this.settings = {};
    this.launch = {};
    this.state = {
      cwd: '', sessionFile: null, sessionId: null, sessionName: null,
      model: null, thinkingLevel: 'off', isStreaming: false, isCompacting: false,
      steeringMode: 'one-at-a-time', followUpMode: 'one-at-a-time', autoCompaction: true, autoRetry: true,
      commands: [], queue: { steering: [], followUp: [] }, running: false, handedOff: false,
    };
    this.statuses = new Map();
    this.widgets = new Map();
    this.extTitle = null;
    this.stderr = [];
    this.expectExit = false;
    this.lastPrompt = null;
    this.router = new Router();
    this.modelsCache = null;
    this.routeRun = null;
    this.routeErr = null;
  }

  async init() {
    const info = await invoke('get_launch');
    this.launch = { ...info, ...info.launch };
    this.settings = info.settings || {};
    renderCtx.home = info.home;
    // Private mode decides the theme, storage keys and model list before anything renders.
    this.private = new PrivateMode(this, info.private);
    this.isPrivate = this.private.active;
    this.private.init();
    // Benched models are remembered across restarts, separately per mode.
    this.router = new Router(this.isPrivate ? 'pi-app.cooldowns.private' : 'pi-app.cooldowns');
    // An organisation's policy.json (allowed providers, blocked models, required sign-off…).
    this.policy = await invoke('policy_get').catch(() => null);
    if (this.policy?.requireSignoff) this.settings.signoff = true;
    if (this.policy?.disablePlugins) document.getElementById('btn-plugins')?.setAttribute('hidden', '');
    let switched = null;
    try { switched = JSON.parse(sessionStorage.getItem(SWITCH_KEY) || 'null'); sessionStorage.removeItem(SWITCH_KEY); } catch { /* ignore */ }
    this.transcript = new Transcript(document.getElementById('transcript'), this);
    this.composer = new Composer(this);
    this.sidebar = new Sidebar(this);
    this.progress = new ProgressPanel(this);
    this.brain = new BrainView(this);
    this.graph = new GraphView(this);
    this.live = new LiveView(this);
    this.advisor = { phase: null, reason: '', calls: 0, signoffs: 0, lastAdvice: '', leadKey: '', run: { edits: 0, errs: new Map(), repeat: null, reviewed: false } };
    this.lb = { picks: 0, reviews: 0, redos: 0, last: '', busy: '' };
    this.insights = new Insights(this);
    this.rewind = new Rewind(this);
    this.swarm = new Swarm(this);
    this.compare = new Compare(this);
    this.launcher = new TerminalLauncher(this);
    this.connect = new ConnectView(this);
    this.quickstart = new QuickStart(this);
    this.pluginsView = new PluginsView(this);
    this.applySettings(this.settings);
    this.renderRoutingButton();
    this.#bindChrome();
    this.#bindKeys();

    this.pi.stderrHandler = (line) => { this.stderr.push(line); if (this.stderr.length > 200) this.stderr.shift(); };
    this.pi.exitHandler = (p) => this.#onExit(p);
    this.pi.uiHandler = (req) => this.#onUiRequest(req);
    this.activity = new Activity(this);
    // Private mode is a hard boundary: no code path may switch pi to a model you didn't pick.
    const send = this.pi.send.bind(this.pi);
    this.pi.send = (cmd, ...rest) => {
      if (cmd?.type === 'set_model' && !this.allowedModel(`${cmd.provider}/${cmd.modelId}`)) {
        this.activity?.log('warn', `Blocked ${cmd.provider}/${cmd.modelId}: not one of your private-mode models`);
        return Promise.reject(new Error(`${cmd.modelId} isn't one of your private-mode models`));
      }
      return send(cmd, ...rest);
    };
    this.popouts = new PopoutHost(this);
    this.notify = new Notifier(this);
    this.queue = new TaskQueue(this);
    this.scheduler = new Scheduler(this);
    this.find = new FindBar(this);
    this.pins = new Pins(this);
    this.selAsk = new SelectionAsk(this);
    this.worklight = new WorkLight(this);
    this.preview = new Preview(this);
    this.review = new Review(this);
    this.modes = new Modes(this);
    this.remote = new Remote(this);
    this.telegram = new Telegram(this);
    this.modes.render();
    this.autopilot = new Autopilot(this);
    this.autopilot.mount();
    this.pi.onEvent((rec) => this.#onEvent(rec));
    // Show the window's content right away; pi connects in the background.
    if (!this.transcript.el.children.length) this.transcript.showEmpty(this.launch.cwd);
    this.setStatus('Starting…', 'busy');
    this.sidebar.refresh();
    await this.pi.attach();

    this.sidebar.refresh();
    this.refreshAccounts();
    if (switched) await this.start({ cwd: switched.cwd || this.launch.cwd, session: null, resumeLatest: false });
    else await this.start({ cwd: this.launch.cwd, session: this.launch.session, resumeLatest: this.launch.resumeLatest });
    if (this.isPrivate) await this.#enforcePrivateModel();
    this.scheduler.start();
    // `sway --task "…"` (or `sway run "…"`): start the task (or queue it with --queue) once everything is ready.
    if (this.launch.task && this.settings.setupDone) {
      const t = this.launch.task;
      setTimeout(() => { if (this.launch.queue) { this.queue.add(t, { quiet: true }); if (!this.queue.running) this.queue.start(); } else this.sendPrompt(t, []).catch(() => {}); }, 1500);
    }
    import('./whatsnew.js').then((w) => w.maybeShowWhatsNew(this)).catch(() => {});
    setTimeout(() => this.insights?.maybeWeekly?.(), 8000);
    // First launch after install: one sign-in, then a ready-made first task (Quick start).
    if (!this.settings.setupDone && !this.isPrivate) { this.quickstart.show(); return; }
    if (switched?.welcome) toast('Private mode is ready. Chats, Pi Brain memory and settings here are kept apart from normal mode.', 'success', { timeout: 7000 });
    else if (switched) toast(this.isPrivate ? 'Private mode' : 'Back in normal mode', 'info', { timeout: 1800 });
    this.composer.focus();
    tuneLocal(this).catch(() => {});
    setTimeout(() => this.checkUpdate(false), 8000);
    // Both modes get Superpowers and CLI-Anything; private mode installs them into its own pi folder.
    setTimeout(() => ensureWorkflows(this).catch(() => {}), 5000);
    // Sway starts Ollama as it opens; once it answers, the local brain and local model are usable.
    window.__TAURI__?.event?.listen('ollama-status', async ({ payload }) => {
      const st = String(payload || '');
      const wantsLocal = this.brainCfg().on || this.settings.localFallback;
      if (st === 'started') {
        this.activity?.log('ok', 'Ollama started');
        await this.getModels(true).catch(() => {});
        this.renderModelChip?.();
      } else if (st.startsWith('error') && wantsLocal) {
        toast(`Ollama didn't start: ${st.replace(/^error:\s*/, '')}`, 'error', { timeout: 12000, actions: [{ label: 'Try again', run: () => invoke('ollama_ensure').then((r) => toast(`Ollama ${r}.`, 'success')).catch((e) => toast(String(e), 'error')) }] });
      } else if (st === 'not-installed' && wantsLocal) {
        toast('Ollama isn\'t installed, so the local brain is off. Settings → Providers → Local model sets it up.', 'warning', { timeout: 12000 });
      }
    }).catch(() => {});
    if (!this.settings.onboarded && !this.isPrivate) setTimeout(() => openSetup(this).catch((e) => console.error(e)), 2500);
  }

  /** Tells you when a newer Sway is published on GitHub. */
  /** Sway's own browser: the AI uses it (with your accounts), you sign in or import into it. */
  showBrowser() {
    const open = async (url) => {
      try { const b = await invoke('browser_open', { url }); toast(`${b} opened with Sway's profile`, 'success'); m.close(); }
      catch (e) { toast(String(e), 'error'); }
    };
    const urlIn = h('input', { type: 'text', placeholder: 'Site to sign in to, e.g. github.com', spellcheck: 'false' });
    urlIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(/^[a-z]+:/i.test(urlIn.value) ? urlIn.value : `https://${urlIn.value.trim()}`); });
    const card = (icon, title, desc, btn, run) => h('div.br-card', h('div.br-ico', icon), h('div.br-txt', h('b', title), h('span', desc)), h('button.btn' + (btn.primary ? '.primary' : ''), { on: { click: run } }, btn.label));
    const body = h('div.modal-body.br-body',
      h('p.br-lead', 'The AI has its own real browser for research and for sites that need your accounts. Sign in once here and it stays signed in. When a site needs you, Sway opens this window and waits for you.'),
      card('🔑', 'Sign in to a site', 'Opens the browser so you can sign in yourself. Sway never sees or types your passwords.', { label: 'Open', primary: true }, () => open(urlIn.value.trim() ? (/^[a-z]+:/i.test(urlIn.value) ? urlIn.value : `https://${urlIn.value.trim()}`) : '')),
      h('div.field', { style: { margin: '-4px 0 10px 44px' } }, urlIn),
      card('⇪', 'Import from Chrome or Edge', "Uses the browser's own import screen to bring in your sign-ins, bookmarks and passwords from the browser you use now.", { label: 'Import…' }, () => open('import')),
      h('div.help', { style: { marginTop: '8px', fontSize: '12px', color: 'var(--text-2)' } }, 'It\'s a separate profile, so your normal browser is untouched. The AI pauses and asks you whenever a sign-in is needed.'));
    const m = modal({ title: 'Browser & accounts', body, footer: [h('button.btn', { on: { click: () => m.close() } }, 'Close')] });
  }

  async checkUpdate(manual = true) {
    const info = await invoke('update_check').catch(() => null);
    if (!info) { if (manual) toast('Couldn\'t reach GitHub to check for updates. Check your connection.', 'warning'); return; }
    if (!info.tag) { if (manual) toast(`You're on ${info.current}. No releases are published yet, so there's nothing to update to.`, 'info'); return; }
    const v = (x) => String(x).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
    const [a, b] = [v(info.tag), v(info.current)];
    const newer = a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])));
    if (newer) {
      const install = async () => {
        if (this.state.isStreaming && !(await confirmDialog({ title: 'Update now?', message: 'Sway is working on a task. Updating closes Sway and stops it.', okLabel: 'Update' }))) return;
        toast(`Downloading Sway ${info.tag}${info.assetSize ? ` (${Math.round(info.assetSize / 1048576)} MB)` : ''}… Sway restarts by itself when it's installed.`, 'info', { timeout: 60000 });
        try { await invoke('update_install', { url: info.asset }); }
        catch (e) { toast(`Update failed: ${e}`, 'error', { timeout: 12000, actions: [{ label: 'Open download page', run: () => invoke('open_url', { url: info.url }).catch(() => {}) }] }); }
      };
      toast(`Sway ${info.tag} is out (you have ${info.current}).`, 'info', { timeout: 20000, actions: info.asset ? [{ label: 'Update now', run: install }, { label: "What's new", run: () => invoke('open_url', { url: info.url }).catch(() => {}) }] : [{ label: 'Download', run: () => invoke('open_url', { url: info.url }).catch(() => {}) }] });
      if (!manual) this.notify?.send('done', `Sway ${info.tag} is available`, 'Open Sway and click Update now.');
    }
    else if (manual) toast(`You're on the latest Sway (${info.current}).`, 'success');
  }

  /** Talk instead of typing: Windows voice typing into the message box. */
  async voice() {
    this.composer.focus();
    try { await invoke('voice_type'); } catch (e) { toast(String(e), 'info'); }
  }

  recordOutcome(model, o) { this.insights.record(model, o); }

  /** In private mode, start on one of the chosen models. */
  async #enforcePrivateModel() {
    const keys = this.settings.privateModels || [];
    if (!keys.length || !this.state.running) return;
    // Uncensored first: start on the strongest uncensored model, not just the first one ticked (which
    // needs the model list, so load it first).
    if (this.uncensoredFirst && !this.modelsCache?.all?.length) { try { await this.getModels(); } catch { /* falls back to your first pick */ } }
    const first = this.uncensoredFirst ? (this.pickerModels().map(keyOf)[0] || keys[0]) : keys[0];
    if (this.state.model && keys.includes(keyOf(this.state.model)) && (!this.uncensoredFirst || keyOf(this.state.model) === first)) return;
    const [provider, ...rest] = first.split('/');
    try {
      const r = await this.pi.send({ type: 'set_model', provider, modelId: rest.join('/') });
      this.homeKey = first;
      if (r) this.setModelState(r);
      else await this.refreshState();
    } catch (e) { toast(`Couldn't switch to ${first}: ${e.message}`, 'warning'); }
  }

  // ================================================================ process lifecycle
  async start({ cwd, session = null, resumeLatest = false } = {}) {
    this.expectExit = true;
    this.state.running = false;
    this.state.isStreaming = false;
    this.stderr = [];
    this.statuses.clear();
    this.widgets.clear();
    this.#renderExt();
    this.setStatus('Starting pi…', 'busy');
    let info;
    try {
      info = await invoke('pi_start', { opts: { cwd: cwd || this.state.cwd || this.launch.cwd, session, resumeLatest } });
    } catch (e) {
      this.expectExit = false;
      this.#showStartupError(String(e));
      return false;
    }
    this.pi.setGeneration(info.gen);
    this.expectExit = false;
    this.state.cwd = info.cwd;
    this.state.handedOff = false;
    renderCtx.cwd = info.cwd;
    this.launch.piPath = info.piPath;
    this.#renderCwd();
    if (this.graph?.open) this.graph.refresh();
    if (info.note) toast(info.note, 'info');
    try {
      const st = await this.pi.send({ type: 'get_state' }, { timeout: 60_000 });
      this.state.running = true;
      this.applyState(st);
    } catch (e) {
      if (!this.state.running) this.#showStartupError(`pi didn't respond: ${e.message}`);
      return false;
    }
    await this.afterSessionChange({ skipState: true });
    this.setStatus('Ready', 'idle');
    this.composer.refresh();
    return true;
  }

  async restart(opts) {
    this.expectExit = true;
    return this.start(opts);
  }

  async reload({ quiet = false } = {}) {
    if (this.state.isStreaming && !(await confirmDialog({ title: 'Reload while pi is working?', message: 'The current run will be stopped.', okLabel: 'Reload' }))) return;
    const ok = await this.restart({ cwd: this.state.cwd, session: this.state.sessionFile, resumeLatest: !this.state.sessionFile });
    if (ok && !quiet) toast('Reloaded extensions, skills, prompt templates and context files.', 'success');
  }

  #onExit(p) {
    if (this.expectExit || p.gen !== this.pi.gen || this.state.handedOff) return;
    this.state.running = false;
    this.state.isStreaming = false;
    this.transcript.setWorking(false);
    this.composer.refresh();
    this.setStatus('pi stopped', 'down');
    const tail = (p.stderrTail || this.stderr).slice(-12).join('\n');
    this.transcript.notice('err',
      `<b>pi exited${p.code != null ? ` (code ${p.code})` : ''}.</b>${tail ? `<pre style="margin:8px 0 0;white-space:pre-wrap;font:11.5px var(--font-mono)">${esc(tail)}</pre>` : ''}`,
      [{ label: 'Restart', run: () => this.restart({ cwd: this.state.cwd, session: this.state.sessionFile }) }]);
  }

  #showStartupError(message) {
    this.setStatus('pi not running', 'down');
    const tail = this.stderr.slice(-15).join('\n');
    const notFound = /find pi/i.test(message);
    const card = h('div.handoff.startup-error',
      h('span', { html: ICONS.warning }),
      h('h2', notFound ? 'pi is not installed (or not on PATH)' : "pi couldn't start"),
      h('p', message),
      notFound ? h('p', 'Sway runs on the free, open-source pi coding agent. Sway is setting it up for you now (one time, about a minute, no admin rights needed): a small window shows the progress, and Sway starts by itself when it\'s done.') : null,
      tail && !notFound ? h('pre', tail) : null,
      h('div.row',
        h('button.btn', { on: { click: () => openSettings(this) } }, 'Settings'),
        notFound ? h('button.btn', { on: { click: () => this.#setupPi(true) } }, 'Run setup again') : null,
        h('button.btn.primary', { on: { click: () => this.start({ cwd: this.state.cwd || this.launch.cwd, session: this.state.sessionFile || this.launch.session }) } }, 'Try again')));
    this.transcript.clear();
    this.transcript.el.append(card);
    if (notFound) this.#setupPi(false);
  }

  /** First run without pi: run the one-time setup (Node.js if missing, then pi) and start as soon as pi exists. */
  #setupPi(force) {
    let ran = false;
    try { ran = sessionStorage.getItem('sway-setup-ran') === '1'; } catch {}
    if (ran && !force) return;
    try { sessionStorage.setItem('sway-setup-ran', '1'); } catch {}
    this.setStatus('Setting up pi…', 'busy');
    invoke('install_pi').catch((e) => toast(String(e), 'error'));
    clearInterval(this.setupPoll);
    const started = Date.now();
    // A moving bar and a clock, so it's clear something is happening (the details are in the small window).
    const prog = h('div.setup-prog', h('div.setup-bar', h('i')), h('span.setup-time', 'Starting…'));
    this.transcript.el.querySelector('.startup-error')?.append(prog);
    const tick = setInterval(() => {
      if (!prog.isConnected) { clearInterval(tick); return; }
      const s = Math.round((Date.now() - started) / 1000);
      prog.querySelector('.setup-time').textContent = `${s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`} · usually about a minute${s > 150 ? ' (a slow connection can take longer)' : ''}`;
      prog.querySelector('i').style.width = `${Math.min(95, 100 * (1 - Math.exp(-s / 45)))}%`;
    }, 1000);
    this.setupPoll = setInterval(async () => {
      if (Date.now() - started > 10 * 60_000) { clearInterval(this.setupPoll); this.setStatus('pi not running', 'down'); return; }
      let info = null;
      try { info = await invoke('get_launch'); } catch { return; }
      if (!info?.piPath) return;
      clearInterval(this.setupPoll);
      toast('pi is installed. Starting Sway…', 'info');
      this.start({ cwd: this.state.cwd || this.launch.cwd, session: this.state.sessionFile || this.launch.session });
    }, 3000);
  }

  // ================================================================ state
  applyState(st) {
    if (!st) return;
    const s = this.state;
    this.setModelState(st.model || null);
    this.setThinkingState(st.thinkingLevel || 'off');
    s.isStreaming = !!st.isStreaming;
    s.isCompacting = !!st.isCompacting;
    s.steeringMode = st.steeringMode || s.steeringMode;
    s.followUpMode = st.followUpMode || s.followUpMode;
    s.autoCompaction = st.autoCompactionEnabled ?? s.autoCompaction;
    if (!this.homeKey && st.model && !this.activeRoute()) this.homeKey = keyOf(st.model);
    const fileChanged = s.sessionFile !== (st.sessionFile || null);
    s.sessionFile = st.sessionFile || null;
    s.sessionId = st.sessionId || null;
    s.sessionName = st.sessionName || null;
    this.updateTitle();
    if (fileChanged) this.sidebar.render();
  }

  async refreshState() {
    try { this.applyState(await this.pi.send({ type: 'get_state' })); } catch { /* ignore */ }
  }

  async afterSessionChange({ skipState = false } = {}) {
    try {
      if (!skipState) this.applyState(await this.pi.send({ type: 'get_state' }));
      const { messages } = (await this.pi.send({ type: 'get_messages' })) || {};
      this.transcript.renderAll(messages || []);
      this.progress.replay(messages || []);
      this.firstUserText = firstUserText(messages);
      this.updateTitle();
      this.pins?.render();
    } catch (e) { toast(`Couldn't load the session: ${e.message}`, 'error'); }
    this.loadCommands();
    this.refreshStats();
    this.sidebar.refreshSoon(150);
  }

  async loadCommands() {
    try { this.state.commands = (await this.pi.send({ type: 'get_commands' }))?.commands || []; } catch { this.state.commands = []; }
  }

  setModelState(model) {
    this.state.model = model;
    this.queue?.noteModel?.(model);
    this.renderModelChip();
    this.renderCostHint();
  }

  /** How long until the first model Sway may use is out of its quota bench: 0 when one is usable now. */
  modelsBackIn() {
    const models = this.modelsCache?.all || [];
    const route = this.effectiveRoute();
    const pool = [...(route ? this.router.members(route, models) : []), ...this.overflowModels({})];
    if (!pool.length) return 0;
    const left = pool.map((m) => this.router.cooldownLeft(keyOf(m)) || 0);
    return left.some((ms) => ms <= 0) ? 0 : Math.min(...left);
  }

  renderRoutingButton() {
    const chip = document.getElementById('routing-chip');
    if (!chip) return;
    const s = routingSummary(this);
    document.getElementById('routing-name').textContent = s.text;
    chip.classList.toggle('routing', s.on);
  }

  activeRoute() {
    const id = this.settings.activeRoute;
    return id ? (this.settings.routes || []).find((r) => r.id === id) || null : null;
  }

  renderModelChip() {
    const model = this.state.model;
    const route = this.activeRoute();
    const chip = document.getElementById('model-chip');
    const el = document.getElementById('model-name');
    chip.classList.toggle('routing', !!route);
    if (route) {
      el.replaceChildren(h('span.route-ico', { html: ICONS.route }), route.name, h('span.chip-sub', model ? ` · ${model.name || model.id}` : ''));
      chip.title = `Auto route “${route.name}” (${STRATEGIES[route.strategy]?.label || route.strategy}) — now on ${model ? model.provider + '/' + model.id : 'no model'}. Click to change.`;
    } else if (model && this.brainCfg().on && this.brainModel()) {
      el.replaceChildren(h('span.route-ico', { html: ICONS.route }), model.name || model.id, h('span.chip-sub', ' · brain pick'));
      chip.classList.add('routing');
      chip.title = `The local brain picks the model for each task — now on ${model.provider}/${model.id}.`;
    } else if (model && this.homeKey && keyOf(model) !== this.homeKey && this.failoverCfg().enabled) {
      const home = this.modelsCache?.models.find((m) => keyOf(m) === this.homeKey);
      el.replaceChildren(h('span.route-ico', { html: ICONS.route }), model.name || model.id, h('span.chip-sub', ` · fallback for ${home?.name || this.homeKey.split('/').pop()}`));
      chip.classList.add('routing');
      chip.title = `Auto failover moved you to ${model.provider}/${model.id}. It switches back when your model is available again.`;
    } else {
      el.textContent = model ? (model.name || model.id) : 'No model';
      chip.title = model ? `${model.provider}/${model.id} — click to change (Ctrl+L), Ctrl+P to cycle` : 'Select a model (Ctrl+L)';
    }
  }

  /** Models for pickers: free + subscription providers unless "Show all" is on. `{ all: true }` skips the filter. */
  async getModels(force = false, { all = false } = {}) {
    if (force || !this.modelsCache || Date.now() - this.modelsCache.at > 60_000) {
      const list = (await this.pi.send({ type: 'get_available_models' }))?.models || [];
      this.modelsCache = { at: Date.now(), all: list };
    }
    const list = this.modelsCache.all;
    this.modelsCache.models = list;
    if (all) return list;
    return this.pickerModels(list);
  }

  /** In private mode only the models you picked may be used (plus the local brain, which runs on your PC). */
  allowedModel(m) {
    if (m && this.policy && !policyAllows(this.policy, typeof m === 'string' ? m : keyOf(m))) return false;
    if (!m || !this.isPrivate) return true;
    const keys = this.settings.privateModels || [];
    if (!keys.length) return true;
    const k = typeof m === 'string' ? m : keyOf(m);
    if (keys.includes(k)) return true;
    const b = this.brainCfg?.();
    return !!b?.on && b.model === k;
  }

  /** Private mode: abliterated/uncensored models get every chance first; normal models only after they've
   *  all failed or fallen short. On unless you switch it off in Settings → Private mode. */
  get uncensoredFirst() {
    return this.isPrivate && (this.settings.privateRouting || {}).uncensoredFirst !== false;
  }

  /** Is this an abliterated/uncensored model? Your own setting for a model wins over the name check. */
  isUncensored(m, routing = this.settings.privateRouting) {
    if (!m) return false;
    const k = typeof m === 'string' ? m : keyOf(m);
    const o = ((routing || {}).tiers || {})[k];
    if (o === 'uncensored' || o === 'normal') return o === 'uncensored';
    return UNCENSORED_NAME.test(typeof m === 'string' ? m : `${m.provider}/${m.id} ${m.name || ''}`);
  }

  /** Uncensored models first (strongest first), then normal ones (smartest first). */
  privateTiers(list, ctx = {}) {
    return tierOrder(list, (m) => this.isUncensored(m), ctx, (m) => this.insights.rate(m));
  }

  /** The picker's list (sync): private models, or free + subscription unless "Show all" is on. */
  pickerModels(list = this.modelsCache?.all || []) {
    if (this.isPrivate) {
      const keys = this.settings.privateModels || [];
      if (keys.length) {
        const rank = new Map(keys.map((k, i) => [k, i]));
        const mine = list.filter((m) => rank.has(keyOf(m))).sort((a, b) => rank.get(keyOf(a)) - rank.get(keyOf(b)));
        return this.uncensoredFirst ? this.privateTiers(mine) : mine;
      }
    }
    if (this.policy) list = list.filter((m) => policyAllows(this.policy, keyOf(m)));
    if (this.settings.showAllModels) return list;
    return list.filter(isListed);
  }

  /** Monthly budget for pay-per-token models: warn at 80%, switch to a free or subscription model at 100%. */
  checkBudget() {
    const b = budgetState(this.insights?.months, Number(this.settings.budget?.monthly) || 0);
    if (!b) return false;
    const mo = monthOf();
    const m = this.state.model;
    const paid = m && !isListed(m) && (m.cost?.input || m.cost?.output);
    if (b.pct >= 100) {
      if (paid) {
        const alt = this.pickerModels().find((x) => isListed(x) && !this.router.coolingDown(keyOf(x)));
        if (alt && this.budgetSwitched !== `${mo}:${keyOf(m)}`) {
          this.budgetSwitched = `${mo}:${keyOf(m)}`;
          this.chooseModel(alt);
          this.transcript.notice('warn', `<b>Monthly budget reached</b> ($${b.spent.toFixed(2)} of $${b.limit}). Switched to ${esc(alt.name || alt.id)}, which doesn't cost per token. Change the budget in Settings.`);
        }
        return true;
      }
    } else if (b.pct >= 80 && this.budgetWarned !== mo) {
      this.budgetWarned = mo;
      toast(`You've used ${Math.round(b.pct)}% of this month's $${b.limit} budget for pay-per-token models.`, 'warning', { timeout: 8000 });
    }
    return false;
  }

  /** "est. $0.02–0.30 per task" next to the send button, for pay-per-token models. */
  renderCostHint() {
    const el = document.getElementById('cost-hint');
    if (!el) return;
    const r = estimate(this.state.model, this.ctxTokens || 0);
    el.hidden = !r;
    if (r) { el.textContent = `≈ ${fmtRange(r)} a task`; el.title = `Rough cost of one task on ${this.state.model?.name || 'this model'} with this chat's size: one call at the low end, a typical multi-step task at the high end. Free and subscription models cost nothing per task.`; }
  }

  /** Explicit single-model choice: leaves auto-route mode. */
  async chooseModel(m) {
    try {
      const r = await this.pi.send({ type: 'set_model', provider: m.provider, modelId: m.id });
      this.homeKey = keyOf(m);
      if (this.settings.activeRoute) await this.activateRoute('', { silent: true });
      this.setModelState(r || m);
      toast(`Model: ${m.name || m.id}`, 'success', { timeout: 1800 });
    } catch (e) { toast(e.message, 'error'); }
  }

  async activateRoute(id, { silent = false } = {}) {
    await this.updateSettings({ activeRoute: id || '' });
    const route = this.activeRoute();
    if (route && this.state.running) {
      try {
        const models = await this.getModels(false, { all: true });
        const first = this.router.members(route, models).find((m) => !this.router.coolingDown(keyOf(m)));
        if (first && keyOf(first) !== keyOf(this.state.model)) {
          const r = await this.pi.send({ type: 'set_model', provider: first.provider, modelId: first.id });
          this.state.model = r || first;
        }
      } catch (e) { toast(`Route: ${e.message}`, 'warning'); }
    }
    this.renderModelChip();
    this.renderRoutingButton();
    if (!silent) toast(route ? `Auto route on: ${route.name}` : 'Auto route off', 'info', { timeout: 2000 });
  }

  failoverCfg() {
    const f = this.settings.failover && typeof this.settings.failover === 'object' ? this.settings.failover : {};
    return {
      enabled: f.enabled !== false,
      onErrors: f.onErrors !== false,
      onLimits: f.onLimits !== false,
      onRefusals: f.onRefusals !== false,
      switchBack: f.switchBack !== false,
      overflow: f.overflow !== false,
      accounts: f.accounts !== false,
      order: f.order === 'list' ? 'list' : 'best',
      models: Array.isArray(f.models) ? f.models : [],
    };
  }

  /** The active route, or (outside routes) the implicit failover chain: your model + backups.
   *  With no backups chosen, every model in the picker list is a backup (best suited first). */
  effectiveRoute() {
    const route = this.activeRoute();
    if (route) {
      if (!this.isPrivate) return route;
      const models = (route.models || []).filter((k) => this.allowedModel(k));
      return { ...route, main: this.allowedModel(route.main) ? route.main : models[0], models };
    }
    const cfg = this.failoverCfg();
    if (this.uncensoredFirst && (this.settings.privateRouting || {}).failover !== false) {
      const models = this.pickerModels().map(keyOf).filter((k) => k !== LOCAL_FALLBACK);
      if (models.length) return { id: '__private', implicit: true, auto: true, name: 'Private: uncensored first', strategy: 'priority', main: models[0], models };
    }
    if (!cfg.enabled || !this.homeKey) return null;
    // The unlimited local model is never an ordinary backup: it is the last stop (see overflowModels).
    const backups = (cfg.models.length ? cfg.models : this.pickerModels().map(keyOf)).filter((k) => (!this.settings.localFallback || k !== 'ollama/sway-local') && this.allowedModel(k));
    const models = [this.homeKey, ...backups.filter((k) => k !== this.homeKey)].filter((k) => this.allowedModel(k));
    if (models.length < 2 && !cfg.overflow) return null; // with overflow, your other connected models are the backups
    return { id: '__failover', implicit: true, auto: !cfg.models.length, name: 'Auto failover', strategy: 'priority', main: this.homeKey, models };
  }

  // ---------------------------------------------------------------- accounts (several per provider)
  async refreshAccounts() {
    try { this.accounts = await invoke('accounts_list'); } catch { this.accounts = []; }
    return this.accounts;
  }

  accountsFor(provider) { return (this.accounts || []).find((p) => p.provider === provider)?.accounts || []; }

  /** Models of a provider benched by a quota that the previous account had used up. */
  clearProviderCooldowns(provider) {
    for (const m of this.modelsCache?.all || []) if (m.provider === provider) this.router.clearCooldown(keyOf(m));
  }

  /** Another saved account for the provider that isn't benched (and not tried in this run). */
  #spareAccount(provider, tried = new Set()) {
    if (!this.failoverCfg().accounts) return null;
    const accts = this.accountsFor(provider);
    if (accts.length < 2) return null;
    const active = accts.find((a) => a.active);
    const start = Math.max(0, accts.indexOf(active));
    for (let i = 1; i < accts.length; i++) {
      const a = accts[(start + i) % accts.length];
      if (!a.active && !tried.has(a.id) && !this.router.coolingDown(`acct:${provider}:${a.id}`)) return a;
    }
    return null;
  }

  /** Puts another account of the provider in use. Returns its label, or null. */
  async #switchAccount(provider, to) {
    try {
      const label = await invoke('accounts_activate', { provider, id: to.id });
      this.clearProviderCooldowns(provider);
      await this.refreshAccounts();
      return label;
    } catch (e) { toast(`Couldn't switch account: ${e}`, 'error'); return null; }
  }

  // ---------------------------------------------------------------- advisor (reviews at checkpoints)
  advisorCfg() {
    const a = this.settings.advisor && typeof this.settings.advisor === 'object' ? this.settings.advisor : {};
    return { model: a.model || '', onDone: a.onDone !== false, onRepeat: a.onRepeat !== false };
  }

  advisorModel() {
    const k = this.advisorCfg().model;
    return k ? (this.modelsCache?.all || []).find((m) => keyOf(m) === k) || null : null;
  }

  /** Counts edits and repeated tool errors for the current request. */
  #advisorObserve(ev) {
    if (ev.type !== 'tool_execution_end' || this.advisor.phase === 'advisor') return;
    const run = this.advisor.run;
    const name = String(ev.toolName || '').toLowerCase();
    if (!ev.isError && /^(edit|write|multiedit|apply_patch)$/.test(name)) run.edits++;
    if (ev.isError) {
      const r = ev.result;
      const text = (typeof r === 'string' ? r : (r?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join(' ')).replace(/\s+/g, ' ').trim();
      // You said no (Sway's guard): that's your decision, not a failure to fix or work around.
      if (isUserBlock(text)) { run.blocked = (run.blocked || 0) + 1; return; }
      const key = name + ':' + text.replace(/\d+/g, '#').slice(0, 120);
      const n = (run.errs.get(key) || 0) + 1;
      run.errs.set(key, n);
      if (n >= 2 && !run.repeat) run.repeat = `${ev.toolName}: ${text.slice(0, 300)}`;
    }
  }

  /** After a run: hand the work to the advisor (before done / same error twice), then back to the lead. */
  async #advisorCheckpoint() {
    const a = this.advisor;
    const cfg = this.advisorCfg();
    const advModel = this.advisorModel();
    if (a.phase === 'advisor') {
      const text = (this.lastAssistant?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
      a.calls++;
      a.lastAdvice = text.replace(/\s+/g, ' ').slice(0, 300);
      await this.#advisorRestoreLead();
      if (/\bSIGN[- ]?OFF\b/i.test(text)) {
        a.signoffs++;
        a.phase = null;
        this.transcript.routeNote(`${advModel?.name || 'Advisor'} signed off`, text.replace(/\bSIGN[- ]?OFF\b[:.\s-]*/i, '').slice(0, 140), 'info');
        this.live.onAdvisor('signed off');
        return false;
      }
      a.phase = 'apply';
      this.live.onAdvisor('advice sent, back to lead');
      this.transcript.routeNote(`Back to ${this.state.model?.name || 'the lead'}`, 'applying the advisor\'s advice', 'info');
      try { await this.pi.send({ type: 'prompt', message: SWAY_NOTE + `Apply the advisor's advice above (from ${advModel?.name || 'the advisor'}). Make the fixes, then verify them (run the relevant tests or checks). Don't ask me first.` }); } catch (e) { toast(e.message, 'error'); a.phase = null; return false; }
      return true;
    }
    if (a.phase === 'apply') { a.phase = null; this.live.render(); return false; }
    if (!advModel || !cfg.model || a.run.reviewed || keyOf(this.state.model) === cfg.model) return false;
    const reason = a.run.repeat && cfg.onRepeat ? 'repeat' : a.run.edits > 0 && cfg.onDone ? 'done' : null;
    if (!reason) return false;
    a.run.reviewed = true;
    a.phase = 'advisor';
    a.reason = reason;
    a.leadKey = keyOf(this.state.model);
    try {
      const r = await this.pi.send({ type: 'set_model', provider: advModel.provider, modelId: advModel.id });
      this.setModelState(r || advModel);
    } catch (e) { a.phase = null; toast(`Advisor: ${e.message}`, 'warning'); return false; }
    this.transcript.routeNote(`${advModel.name || advModel.id} reviewing as advisor`, reason === 'done' ? 'before calling it done' : 'the same error happened twice', 'info');
    this.live.onAdvisor(reason === 'done' ? 'before done · reading the session' : 'same error ×2 · diagnosing');
    const message = reason === 'done'
      ? 'ADVISOR REVIEW. You are now the advisor for this session; another model (the lead) did the work above. Review the changes made for my last request: read the relevant files and run read-only checks such as `git diff` or the tests if useful. Do NOT edit files or run commands that change anything. If the work is correct and complete, reply with "SIGN-OFF" and one line saying why. Otherwise reply with a short numbered list of the concrete fixes the lead must make.'
      : `ADVISOR. You are now the advisor for this session; the lead model hit the same error twice:\n\n${a.run.repeat}\n\nDiagnose the root cause from the conversation and the code (read-only: do NOT edit files). Reply with precise advice the lead can apply: what is wrong and exactly what to change.`;
    try { await this.pi.send({ type: 'prompt', message: SWAY_NOTE + message }); } catch (e) { toast(e.message, 'error'); await this.#advisorRestoreLead(); a.phase = null; return false; }
    return true;
  }

  /** A small model stuck calling the same tool over and over: stop it and hand the task on. */
  #loopGuard(ev) {
    if (ev.type === 'agent_start' && !this.loop) this.loop = { sig: '', n: 0 };
    if (ev.type !== 'tool_execution_start' || !this.state.isStreaming || this.retryAborted) return;
    const name = String(ev.toolName || '');
    // Showing a card is never worth repeating; for other tools only identical calls count.
    const sig = name === 'display' ? 'display' : `${name}:${JSON.stringify(ev.args || {})}`.slice(0, 4000);
    const g = this.loop || (this.loop = { sig: '', n: 0 });
    if (sig === g.sig) g.n++;
    else { g.sig = sig; g.n = 1; }
    if (g.n < 3) return;
    g.n = 0;
    const why = `stuck repeating the same ${name} call`;
    this.live.onRoute(`${this.state.model?.name || 'Model'} is looping`, why);
    if (this.routeRun) {
      this.retryAborted = true;
      this.routeErr = why;
      this.setStatus('Switching model…', 'warn');
    } else {
      this.transcript.notice('warn', `<b>Stopped:</b> ${esc(this.state.model?.name || 'the model')} kept repeating the same ${esc(name)} call.`);
    }
    this.pi.send({ type: 'abort' }).catch(() => {});
  }

  /** The model ran out of room and nothing else can take over: compact the context once and go on. */
  async #compactAndContinue() {
    if (this.lengthCompacted) { this.transcript.notice('warn', '<b>The model keeps running out of room.</b> Its context window is too small for this task. Add another model, or start a new chat.', [{ label: 'Add a provider', run: () => this.connect.show() }]); return; }
    this.lengthCompacted = true;
    try { await this.pi.send({ type: 'compact' }); } catch { /* still try to continue */ }
    try { await this.pi.send({ type: 'prompt', message: SWAY_NOTE + 'Continue with my previous request from where you stopped.' }); } catch (e) { toast(e.message, 'error'); }
  }

  async #advisorRestoreLead() {
    const k = this.advisor.leadKey;
    if (!k || keyOf(this.state.model) === k) return;
    const m = (this.modelsCache?.all || []).find((x) => keyOf(x) === k);
    if (!m) return;
    try { const r = await this.pi.send({ type: 'set_model', provider: m.provider, modelId: m.id }); this.setModelState(r || m); } catch { /* keep going */ }
  }

  async #advisorAbandon(why) {
    if (!this.advisor.phase) return;
    const was = this.advisor.phase;
    this.advisor.phase = null;
    if (was === 'advisor') {
      await this.#advisorRestoreLead();
      this.transcript.routeNote('Advisor skipped', why, 'warn');
      this.live.onAdvisor('skipped · ' + why);
    }
  }

  // ---------------------------------------------------------------- local brain (routes the work)
  brainCfg() {
    const b = this.settings.localBrain && typeof this.settings.localBrain === 'object' ? this.settings.localBrain : {};
    return {
      on: b.on === true, model: b.model || BRAIN_DEFAULT, review: b.review !== false,
      // quality: always the most capable model that's available; balanced: the brain weighs cost; save: free first
      priority: ['quality', 'balanced', 'save'].includes(b.priority) ? b.priority : 'quality',
      allowPaid: b.allowPaid === true, strict: b.strict !== false && b.strict !== 'false',
      retries: Number.isFinite(b.retries) ? Math.max(0, Math.min(3, b.retries)) : 1,
      maxLoops: Number.isFinite(b.maxLoops) ? Math.max(1, Math.min(10, b.maxLoops)) : 6,
    };
  }

  /** The brain model when the brain is on and its model is installed. */
  brainModel() {
    const cfg = this.brainCfg();
    if (!cfg.on) return null;
    return (this.modelsCache?.all || []).find((m) => keyOf(m) === cfg.model) || null;
  }

  /** Models the brain can hand work to: your list (or active route), then your other connected ones. */
  brainCandidates(ctx = {}) {
    const brain = this.brainModel();
    const all = this.modelsCache?.all || [];
    const route = this.activeRoute();
    const cfg = this.brainCfg();
    // Best quality looks at every connected model you can use without paying per token
    // (subscriptions and free), plus paid ones if you allow them.
    // Only models you've selected count: your private-mode list, or the picker list (free + subscription,
    // or everything with "Show all"). Quality mode adds paid ones from that list only if you allow it.
    const mine = this.pickerModels(all);
    const base = route ? this.router.members(route, all)
      : cfg.priority === 'quality' ? (this.isPrivate ? mine : mine.filter((m) => isSubscription(m) || isFree(m) || cfg.allowPaid))
      : mine;
    const seen = new Set();
    const out = [];
    for (const m of [...base, ...(cfg.priority === 'quality' && !cfg.allowPaid ? [] : this.overflowModels(ctx))]) {
      const k = keyOf(m);
      if (seen.has(k) || k === keyOf(brain) || k === LOCAL_FALLBACK || this.router.coolingDown(k) || !this.allowedModel(m)) continue;
      seen.add(k);
      out.push(m);
    }
    return out;
  }

  /** The brain picks the model for this prompt and ranks the backups. Returns true when it routed. */
  async #brainRoute(message, images, ctx) {
    const brain = this.brainModel();
    const cands = this.brainCandidates(ctx);
    if (!brain) return false;
    const brainWorks = keyOf(brain) === LOCAL_FALLBACK || (this.modelsCache?.all || []).some((m) => keyOf(m) === keyOf(brain));
    if (!cands.length && !brainWorks) return false;
    this.lb.busy = 'picking';
    this.setStatus('Brain is picking a model…', 'busy');
    this.live.onBrain('reading the task, picking a model');
    // Nothing else can take the work (all out, or none connected): the brain does it itself.
    const res = cands.length ? await brainPick(brain, cands, { ...ctx, current: keyOf(this.state.model), allowSelf: true, track: this.insights.summaryFor(cands) }) : { order: [brain], why: 'no other model is available, so the brain does it itself' };
    this.lb.busy = '';
    const cfgB = this.brainCfg();
    const rate = (m) => this.insights.rate(m);
    let order;
    if (cfgB.priority === 'quality' && !(res?.order?.length && keyOf(res.order[0]) === keyOf(brain))) {
      // Most capable first, adjusted by each model's real track record with you.
      order = rankQuality(cands, ctx, rate);
    } else if (cfgB.priority === 'save') {
      order = [...rankQuality(cands.filter((m) => isFree(m)), ctx, rate), ...rankQuality(cands.filter((m) => !isFree(m)), ctx, rate)];
    } else {
      order = res?.order?.length ? res.order : rankBest(cands, ctx).slice(0, 1);
    }
    if (this.uncensoredFirst && cands.some((m) => keyOf(m) !== keyOf(brain))) {
      // Private mode: every uncensored model gets its chance before any normal one, whatever the brain picked.
      const self = order.filter((m) => keyOf(m) === keyOf(brain));
      order = [...this.privateTiers(cands.filter((m) => keyOf(m) !== keyOf(brain)), ctx), ...self];
    }
    // You told the brain which model to use (e.g. when sending work back): that's the pick.
    const forced = this.#takeForced();
    if (forced) order = [forced.model];
    let self = keyOf(order[0]) === keyOf(brain) && !forced;
    // Super simple: the brain answers right here, in about a second (no pi, no tools).
    if (self && cands.length && !images?.length) {
      this.lb.busy = 'answering'; this.live.onBrain('answering this one itself');
      const history = [...this.transcript.el.querySelectorAll('.msg-user .bubble, .msg-assistant .a-body')].slice(-6).map((el) => ({ role: el.classList.contains('bubble') ? 'user' : 'assistant', text: el.textContent }));
      const t0 = Date.now();
      const text = await brainAnswer(brain, message, history).catch(() => '');
      this.lb.busy = '';
      if (text) {
        this.lb.picks++;
        this.transcript.addUser({ role: 'user', content: message });
        const el = this.transcript.addMessage({ role: 'assistant', content: [{ type: 'text', text }], model: `${(brain.name || 'Local brain').replace(/\s*\(local, unlimited\)/, '')} · local` });
        el?.querySelector?.('.a-foot')?.append(h('span.a-note', 'answered on your PC · not added to the agent\'s context'));
        this.insights.record(brain, { ok: true, ms: Date.now() - t0, kind: 'question' });
        this.setStatus('Ready', 'idle');
        return 'answered';
      }
      order.shift(); self = false;
      if (!order.length) order.push(...rankBest(cands, ctx).slice(0, 1));
    }
    const why = forced ? 'your choice' : cfgB.priority === 'quality' && !self ? `most capable available${res?.kind ? ` for ${res.kind}` : ''}${this.insights.rate(order[0]) !== null ? ` · ${Math.round(this.insights.rate(order[0]) * 100)}% success for you` : ''}` : res ? res.why || (self ? 'simple enough to answer here' : 'best fit for the task') : 'brain unavailable · best suited by size and price';
    const rest = (cfgB.priority === 'balanced' ? rankBest : (a, c) => rankQuality(a, c, rate))(cands.filter((m) => !order.includes(m)), ctx);
    // The brain itself (and the unlimited local model) are always the last stop.
    const tail = [brain, (this.modelsCache?.all || []).find((m) => keyOf(m) === LOCAL_FALLBACK)].filter(Boolean);
    let chain = [];
    for (const m of [...order, ...rest, ...tail]) if (!chain.some((c) => keyOf(c) === keyOf(m))) chain.push(m);
    // A model too small for the chat so far would compact it away first thing: models it fits go first
    // (in the same order), unless you picked the model yourself.
    if (!forced && ctx.contextTokens) {
      const fitFirst = (list) => [...list.filter((m) => fitsContext(m, ctx.contextTokens)), ...list.filter((m) => !fitsContext(m, ctx.contextTokens))];
      // Private mode keeps its tiers (every uncensored model before any normal one); the reorder is within each.
      chain = this.uncensoredFirst
        ? [...fitFirst(chain.filter((m) => this.isUncensored(m))), ...fitFirst(chain.filter((m) => !this.isUncensored(m)))]
        : fitFirst(chain);
    }
    const pick = chain[0];
    const route = { id: '__brain', brain: true, name: 'Local brain', strategy: 'priority', main: keyOf(pick), models: chain.map(keyOf) };
    this.routeRun = { route, tried: new Set([keyOf(pick)]), triedAccounts: new Set(), accountSwitches: 0, attempts: 0, ctx, redos: 0, brain: true, kind: res?.kind || 'code', startedAt: Date.now() };
    this.lb.picks++;
    this.lb.last = `${pick.name || pick.id}${why ? ' · ' + why : ''}`;
    if (keyOf(pick) !== keyOf(this.state.model)) {
      try {
        const r = await this.pi.send({ type: 'set_model', provider: pick.provider, modelId: pick.id });
        this.setModelState(r || pick);
        this.transcript.routeNote(self ? 'Brain is answering this one itself' : `Brain → ${pick.name || pick.id}`, why);
      } catch (e) { toast(`Brain: ${e.message}`, 'warning'); }
    } else {
      this.live.onBrain(`kept ${pick.name || pick.id} · ${why}`);
    }
    this.setStatus('Working…', 'busy');
    return true;
  }

  /** After a run the brain picked: is the work good enough? If not, hand it to the next model. */
  /**
   * The work loop: after each turn the brain checks the result against the standard. Poor work goes
   * back to the same model with the reviewer's notes (up to `retries` times); if it's still poor, the
   * next most capable model takes over. It keeps going until the work passes or `maxLoops` is hit.
   */
  /**
   * The work loop. After every task the brain checks the result against what you asked for. Poor or half-done
   * work goes back to the same model with notes; if it keeps falling short, the next best model takes over with
   * a handoff (what's done, what's left); if nothing is left, the brain does it itself. When it passes, you get
   * the final say: "Done to your standard?" Yes finishes; No asks why and goes round again.
   */
  async #brainCheck() {
    const run = this.routeRun;
    const cfg = this.brainCfg();
    const brain = this.brainModel();
    const tokens = (this.lastAssistant?.usage?.input || 0) + (this.lastAssistant?.usage?.output || 0);
    const rec = (ok) => run?.brain && this.insights.record(this.state.model, { ok, kind: run.kind, tokens, ms: Date.now() - (run.startedAt || Date.now()) });
    const answer = (this.lastAssistant?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
    if (!run?.brain || !brain || !cfg.review || this.advisor.phase) {
      if (this.advisor.phase) return;
      // No local brain to review it, but Sway's instant checks still run (they need no model): work that
      // claims a sandbox, skipped an install, hid tool errors or was never looked at goes back, twice at most.
      const ar0 = this.advisor.run;
      const hard = hardChecks({ task: run?.ctx?.message || this.lastPrompt?.message, answer, toolErrors: [...ar0.errs.values()].reduce((x, y) => x + y, 0), edits: ar0.edits, tools: this.runTools || [], strict: cfg.strict });
      if (hard && (this.hardRedos || 0) < 2 && !this.state.isStreaming) {
        this.hardRedos = (this.hardRedos || 0) + 1;
        this.transcript.routeNote('Not done yet → keeps going', hard.why, 'warn');
        const task = String(run?.ctx?.message || this.lastPrompt?.message || '').slice(0, 1500);
        try { await this.pi.send({ type: 'prompt', message: SWAY_NOTE + `A check of your work found a problem: ${hard.why}\nMy original request (the goal): "${task}"\nFix it properly, verify for real, and tell me exactly what you verified.` }); } catch (e) { toast(e.message, 'error'); this.#askSignoff(answer); }
        return;
      }
      if (run?.brain) rec(!hard);
      this.#askSignoff(answer, !!hard);
      return;
    }
    const ar = this.advisor.run;
    const toolErrors = [...ar.errs.values()].reduce((a, b) => a + b, 0);
    this.lb.busy = 'checking';
    this.live.onBrain('checking the work against what you asked');
    const verdict = await brainReview(brain, { task: run.ctx?.message, answer, toolErrors, edits: ar.edits, modelName: this.state.model?.name || keyOf(this.state.model), tools: this.runTools || [], strict: cfg.strict, attempt: (run.loops || 0) + 1 });
    this.lb.busy = '';
    this.lb.reviews++;
    if (this.state.isStreaming || this.routeRun !== run) return;
    if (verdict.unchecked) {
      // Never pass work silently: say the check didn't happen and why, then let you judge it.
      this.transcript.routeNote("Brain couldn't check this work", verdict.err || 'no verdict', 'warn');
      this.#askSignoff(answer);
      return;
    }
    rec(verdict.ok);
    if (verdict.waiting) {
      if (this.autopilot?.unattended && this.autopilot.next()) return; // nobody to wait for: carry on by the spec
      // Paused on purpose for your approval or answers (e.g. a Superpowers design or plan): not done, not failed.
      this.live.onBrain('waiting for your go-ahead');
      this.notify?.send('question', 'Sway · Waiting for your go-ahead', answer);
      this.queue?.event('waiting');
      return;
    }
    if (verdict.ok) {
      this.live.onBrain(run.loops ? `passed after ${run.loops + 1} attempts` : 'work meets the standard');
      if (run.loops) this.transcript.routeNote(`Brain: passed after ${run.loops + 1} attempts`, '', 'info');
      this.#askSignoff(answer);
      return;
    }
    const cur = keyOf(this.state.model);
    const curName = this.state.model?.name || cur;
    run.loops = (run.loops || 0) + 1;
    const task = String(run.ctx?.message || '').slice(0, 1500);
    // Private, uncensored first: enough turns for every model in the chain to get its chance.
    const maxLoops = this.uncensoredFirst ? Math.min(40, Math.max(cfg.maxLoops, (run.route?.models?.length || 0) * (cfg.retries + 1) + 1)) : cfg.maxLoops;
    if (run.loops >= maxLoops) {
      this.transcript.notice('warn', `<b>Still not up to standard after ${run.loops} attempts.</b> ${esc(verdict.why)}${verdict.todo ? `<br><b>Left to do:</b> ${esc(verdict.todo)}` : ''}`,
        [{ label: 'Keep going', run: () => this.sendPrompt(`Keep going on my request until it's fully done: ${verdict.why}${verdict.todo ? `\nLeft to do: ${verdict.todo}` : ''}\nMy original request: "${task}"`, []) }]);
      this.#askSignoff(answer, true);
      return;
    }
    run.same ||= {};
    const sameTries = run.same[cur] || 0;
    const handoff = this.#handoff(verdict);
    // 1) Same model, with the reviewer's notes.
    if (sameTries < cfg.retries) {
      run.same[cur] = sameTries + 1;
      this.lb.redos++;
      this.transcript.routeNote(`Brain: not done yet → ${curName} keeps going`, verdict.why, 'warn');
      try { await this.pi.send({ type: 'prompt', message: SWAY_NOTE + `A reviewer checked your work against my request and it isn't finished or up to standard yet: ${verdict.why}\n${handoff}\nMy original request (this is the goal, not just the last step): "${task}"\nFinish all of it properly (no partial or placeholder work), then verify it for real (build, run the tests or check the output) and tell me exactly what you verified.` }); } catch (e) { toast(e.message, 'error'); }
      return;
    }
    // 2) Persistently poor: the next most capable model takes over, with a handoff of what's done and what's left.
    const all = this.modelsCache?.all || [];
    const byKey = new Map(all.map((m) => [keyOf(m), m]));
    let next = run.route.models.map((k) => byKey.get(k)).find((m) => m && keyOf(m) !== cur && !run.tried.has(keyOf(m)) && !this.router.coolingDown(keyOf(m)) && keyOf(m) !== LOCAL_FALLBACK && keyOf(m) !== keyOf(brain));
    let self = false;
    // 3) Nothing left: the brain takes over the work itself.
    if (!next && !run.tried.has(keyOf(brain)) && cur !== keyOf(brain)) { next = brain; self = true; }
    if (!next) {
      this.transcript.notice('warn', `<b>Every model has tried and it still falls short.</b> ${esc(verdict.why)}${verdict.todo ? `<br><b>Left to do:</b> ${esc(verdict.todo)}` : ''}`);
      this.#askSignoff(answer, true);
      return;
    }
    run.tried.add(keyOf(next));
    this.lb.redos++;
    try {
      const r = await this.pi.send({ type: 'set_model', provider: next.provider, modelId: next.id });
      this.setModelState(r || next);
    } catch (e) { this.transcript.notice('err', `<b>Couldn't switch to ${esc(next.name || next.id)}:</b> ${esc(e.message)}`); return; }
    const tierSwitch = this.uncensoredFirst && !self && this.isUncensored(cur) && !this.isUncensored(next);
    this.transcript.routeNote(self ? `Brain: taking over the work itself`
      : tierSwitch ? `Private: every uncensored model has tried → ${next.name || next.id} (smartest normal model) takes over`
      : `Brain: ${curName} keeps falling short → ${next.name || next.id} takes over`, verdict.why, 'warn');
    try { await this.pi.send({ type: 'prompt', message: SWAY_NOTE + `You are taking over my request from another model whose work a reviewer found isn't finished or up to standard: ${verdict.why}\n${handoff}\nMy original request (this is the goal): "${task}"\nCheck the current state of the files first, keep what is good, then finish everything that's left properly. Verify it for real (build, run the tests or check the output) and tell me exactly what you verified.` }); } catch (e) { toast(e.message, 'error'); }
  }

  /** What's done and what's left, for a retry or for the next model. */
  #handoff(verdict) {
    const tools = this.runTools || [];
    const edited = [...new Set(tools.filter((t) => /^(edit|write|multiedit|apply_patch)$/i.test(t.name) && t.cmd).map((t) => t.cmd))].slice(0, 15);
    const ran = tools.filter((t) => /^(bash|shell)$/i.test(t.name) && t.cmd).map((t) => t.cmd).slice(-6);
    return [
      verdict.done ? `Done so far: ${verdict.done}` : edited.length ? `Done so far: changed ${edited.join(', ')}` : '',
      edited.length && verdict.done ? `Files changed so far: ${edited.join(', ')}` : '',
      ran.length ? `Commands already run: ${ran.join(' | ')}` : '',
      verdict.todo ? `Still to do: ${verdict.todo}` : '',
    ].filter(Boolean).join('\n');
  }

  /**
   * Your final say before a task counts as finished. Shown after work that used tools or gave a substantial
   * answer. No asks why (and a follow-up if needed), then sends it back for another round.
   */
  #askSignoff(answer, warn = false) {
    // Autopilot doesn't stop for a sign-off: it starts the next round (or the final pass).
    if (!this.state.isStreaming && this.autopilot?.next()) return;
    const run = this.routeRun;
    if (this.settings.signoff === false || this.state.isStreaming) return;
    const did = (this.runTools || []).filter((t) => !/^(progress|display|ask_user)$/.test(t.name)).length;
    if (!did && String(answer || '').length < 700 && !warn) { this.notify?.send('done', 'Sway · Done', answer); this.queue?.event('done'); return; } // a quick answer doesn't need a sign-off
    // A queued task's sign-off stays until you answer it; any other open one is replaced by the newest.
    if (this.signoffEl && !this.signoffEl.dataset.q) this.signoffEl.remove();
    const task = String(run?.ctx?.message || this.lastPrompt?.message || '').slice(0, 1500);
    const model = this.state.model;
    const yes = h('button.btn.sm.so-yes', { on: { click: () => {
      card.classList.add('done'); card.replaceChildren(h('span.so-ico', '✓'), h('span', 'You marked this done'));
      if (model) this.insights.record(model, { ok: true, kind: run?.kind || 'code' });
      this.activity?.log('ok', 'You approved the result');
      if (card.dataset.q) { if (this.queue?.current?.id === card.dataset.q) this.queue.event('approved'); else this.queue?.approveLater(card.dataset.q); }
      this.#remember('Approved', `${new Date().toISOString().slice(0, 10)} · ${model?.name || model?.id || 'model'} · ${one(task, 160)}`);
    } } }, 'Yes, done');
    const no = h('button.btn.sm.so-no', { on: { click: () => this.#rejectWork(card, task, answer, model, run) } }, 'No');
    const card = h('div.signoff' + (warn ? '.warn' : ''),
      h('span.so-q', warn ? 'This may not be finished. Is it good enough?' : 'Is this done to your standard?'),
      h('span.so-sub', 'Your answer finishes the task or sends it back.'), h('span.so-actions', yes, no));
    card.dataset.q = this.queue?.current?.id || '';
    card.addEventListener('click', (e) => { if (e.target.closest('button')) this.worklight?.needsYou(false); });
    this.signoffEl = this.transcript.add(card);
    this.worklight?.needsYou(true);
    this.queue?.event(warn ? 'gaveup' : 'signoff', warn ? 'still not up to standard after every attempt' : '');
    this.notify?.send(warn ? 'error' : 'signoff', warn ? 'Sway · May not be finished' : 'Sway · Ready for your review', task);
    this.transcript.scrollToEnd?.();
  }

  /** Adds a line to this project's memory (what you approved or sent back), unless memory is off. */
  #remember(section, line) {
    const m = this.settings.memory && typeof this.settings.memory === 'object' ? this.settings.memory : {};
    if (m.on === false || !this.state.cwd) return;
    invoke('memory_add', { cwd: this.state.cwd, section, line }).catch((e) => this.activity?.log('err', "Couldn't save to project memory", String(e)));
  }

  /** View and edit what Sway remembers about this project. */
  async showMemory() {
    const cwd = this.state.cwd;
    if (!cwd) { toast('Open a project folder first.', 'warning'); return; }
    const text = await invoke('memory_get', { cwd }).catch(() => '');
    const ta = h('textarea.mem-text', { spellcheck: 'false', placeholder: 'Nothing remembered yet. Sway adds what you approve or send back, and models save conventions, decisions and lessons with the remember tool. You can also write here: one "- line" per fact, under a "## Section".' });
    ta.value = text;
    const on = !(this.settings.memory && this.settings.memory.on === false);
    const tog = h('label.pd-muted', { style: { display: 'inline-flex', gap: '6px', alignItems: 'center', marginRight: 'auto' } },
      h('input', { type: 'checkbox', checked: on, on: { change: (e) => this.updateSettings({ memory: { on: e.target.checked } }) } }), 'Remember sign-offs for this and other projects');
    const m = modal({
      title: `Project memory · ${cwd.split(/[\\/]/).filter(Boolean).pop()}`,
      body: h('div.modal-body', h('p.pd-muted', { style: { marginTop: 0 } }, 'Every model Sway routes to reads this before working on this project.'), ta),
      footer: [tog,
        h('button.btn', { on: { click: async () => { if (await confirmDialog({ title: 'Forget this project?', message: 'Clears everything Sway remembers about this project.', okLabel: 'Forget', danger: true })) { await invoke('memory_set', { cwd, text: '' }); m.close(); toast('Forgotten.', 'success'); } } } }, 'Forget all'),
        h('button.btn.primary', { on: { click: async () => { try { await invoke('memory_set', { cwd, text: ta.value }); m.close(); toast('Project memory saved. New messages use it.', 'success'); } catch (e) { toast(String(e), 'error'); } } } }, 'Save')],
    });
    m.box.style.width = 'min(760px, 94vw)';
    m.box.style.maxWidth = 'min(760px, 94vw)';
  }

  /** A model you asked for by name ("use opus", "have gemini flash do it", "the local brain"). */
  #matchModel(text) {
    const t = ` ${String(text || '').toLowerCase()} `;
    const brain = this.brainModel();
    if (brain && /\b(local brain|the brain|brain do it|brain itself|local model)\b/.test(t)) return brain;
    const pool = [...this.pickerModels().filter((m) => this.allowedModel(m)), ...(brain ? [brain] : [])];
    const generic = /^(pro|max|mini|nano|flash|lite|preview|latest|chat|model|thinking|instruct|turbo|fast|high|low|medium|beta|exp|and|the|for)$/;
    let best = null, top = 0;
    for (const m of pool) {
      const name = String(m.name || m.id).toLowerCase();
      const words = name.split(/[^a-z0-9.]+/).filter((w) => w.length >= 3 && !generic.test(w) && !/^\d+(\.\d+)?$/.test(w));
      let sc = words.filter((w) => new RegExp(`\\b${w.replace(/\./g, '\\.')}\\b`).test(t)).length;
      if (!sc) continue;
      if (t.includes(name) || t.includes(String(m.id).toLowerCase())) sc += 5;
      for (const v of ['mini', 'flash', 'pro', 'max', 'lite', 'nano', 'turbo']) if (name.includes(v) === t.includes(v)) sc += 0.3;
      const ver = name.match(/\d+(\.\d+)?/)?.[0];
      if (ver && t.includes(ver)) sc += 1;
      if (sc > top) { top = sc; best = m; }
    }
    return best;
  }

  #takeForced() {
    const f = this.forcedModel;
    this.forcedModel = null;
    if (!f) return null;
    const m = (this.modelsCache?.all || []).find((x) => keyOf(x) === f.key) || (keyOf(this.brainModel()) === f.key ? this.brainModel() : null);
    return m && this.allowedModel(m) ? { model: m, why: f.why } : null;
  }

  /**
   * You said No. Your reasons go to the local brain first, not straight back through routing: it asks a
   * follow-up if needed, and you can say which model should fix it (pick one, or just name it in your answer).
   */
  async #rejectWork(card, task, answer, model, run) {
    const reason = await questionDialog({
      title: "What's not right?",
      question: 'What needs to be better? Pick what fits and add details. If you want a specific model to fix it, say so (e.g. "use Opus").',
      options: [
        { label: "It isn't finished", description: 'Parts of what I asked for are missing or half done' },
        { label: "It doesn't work", description: 'Errors, crashes, a broken build or wrong behaviour' },
        { label: 'Not the quality I want', description: 'It works but it looks, reads or performs below standard' },
        { label: 'Not what I asked for', description: 'It misunderstood the task or took the wrong approach' },
      ],
      multi: true,
    });
    if (!reason) return;
    if (model) this.insights.record(model, { ok: false, kind: run?.kind || 'code' });
    card.classList.add('done', 'rejected');
    card.replaceChildren(h('span.so-ico', '↻'), h('span', `Sent back: ${reason}`));
    this.activity?.log('warn', `You sent it back: ${reason}`);
    if (card.dataset.q && this.queue?.current?.id === card.dataset.q) this.queue.event('rejected');
    const brain = this.brainModel();
    let details = '';
    if (brain) {
      this.live.onBrain('reading why it fell short');
      const q = await brainFollowUp(brain, { task, answer, reason });
      if (q) details = (await questionDialog({ title: 'One more thing', question: q, options: [] })) || '';
    } else if (reason.length < 40) {
      details = (await questionDialog({ title: 'Details', question: 'What exactly should change? Examples help (a file, an error message, what you expected).', options: [] })) || '';
    }
    // Who fixes it: a model you named, or your pick, or the brain decides.
    let pick = this.#matchModel(`${reason} ${details}`);
    if (!pick) {
      const cur = this.state.model;
      const others = (brain ? this.brainCandidates({ message: task }) : this.pickerModels()).filter((m) => this.allowedModel(m) && keyOf(m) !== keyOf(cur));
      const top = rankQuality(others, { message: task }, (m) => this.insights.rate(m)).slice(0, 3);
      const opts = [
        { label: brain ? 'Let the brain decide' : 'Keep the normal routing', description: brain ? 'It picks the best model for the fix (recommended)' : 'Same as any other message' },
        ...(cur ? [{ label: `Same model · ${cur.name || cur.id}`, description: 'Give it another go with your notes' }] : []),
        ...top.map((m) => ({ label: m.name || m.id, description: this.insights.rate(m) !== null ? `${Math.round(this.insights.rate(m) * 100)}% success for you` : 'Another of your models' })),
      ];
      const who = await questionDialog({ title: 'Who should fix it?', question: 'Pick a model for this fix, or type one.', options: opts });
      if (who == null) return;
      if (who.startsWith('Same model')) pick = cur;
      else if (!/^(let the brain decide|keep the normal routing)$/i.test(who)) pick = top.find((m) => (m.name || m.id) === who) || this.#matchModel(who);
      if (!pick && !/^(let the brain decide|keep the normal routing)$/i.test(who)) toast(`No model matches "${who}"; the brain will choose.`, 'warning');
    }
    if (pick) {
      this.forcedModel = { key: keyOf(pick), why: 'your choice' };
      this.transcript.routeNote(`Brain: sending it back to ${pick.name || pick.id}`, 'your choice');
    } else if (brain) {
      this.transcript.routeNote('Brain: sending it back', 'it picks the model for the fix');
    }
    this.#remember('Sent back (and why)', `${new Date().toISOString().slice(0, 10)} · ${model?.name || model?.id || 'model'} · ${one(task, 120)} → ${one(reason + (details ? ` (${details})` : ''), 200)}`);
    const msg = `I reviewed your result and it's not up to my standard yet.\nWhat's wrong: ${reason}${details ? `\nDetails: ${details}` : ''}\nMy original request (this is the goal): "${task}"\nFix this properly and completely. Check the current state first, don't redo what's already good, verify the result for real, and tell me exactly what you changed and verified.`;
    await this.sendPrompt(msg, []);
  }


  /**
   * Where failover goes once the whole chain is out (quota, credit): your other connected models.
   * Free and subscription ones first, then paid; best suited to the task within each group.
   */
  overflowModels(ctx = {}) {
    const f = this.settings.failover && typeof this.settings.failover === 'object' ? this.settings.failover : {};
    if (f.overflow === false) return [];
    const all = this.modelsCache?.all || [];
    // The unlimited local model is always the very last stop, after every cloud option.
    const local = this.settings.localFallback ? all.find((m) => keyOf(m) === 'ollama/sway-local') : null;
    const cloud = all.filter((m) => m !== local);
    const listed = cloud.filter(isListed);
    if (this.isPrivate && (this.settings.privateModels || []).length) {
      // Private mode never overflows past the models you picked.
      const mine = this.pickerModels(cloud);
      return [...(this.uncensoredFirst ? this.privateTiers(mine, ctx) : rankBest(mine, ctx)), ...(local && this.allowedModel(local) ? [local] : [])];
    }
    const rest = this.settings.showAllModels ? cloud.filter((m) => !isListed(m)) : [];
    return [...rankBest(listed, ctx), ...rankBest(rest, ctx), ...(local ? [local] : [])];
  }

  /** Human time until a benched model is back ("in ~4m", "at 7:00 PM"). */
  #whenBack(ms) {
    return ms > 90 * 60e3 ? `at ${new Date(Date.now() + ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : `in ~${Math.max(1, Math.round(ms / 60000))}m`;
  }

  /** Picks the model for this prompt (route strategy, or switch back to your model) and switches pi to it.
   *  Returns false when every model is out of quota, so the prompt isn't sent just to fail. */
  async #routeFor(message, images) {
    this.routeRun = null;
    this.routeErr = null;
    this.retryAborted = false;
    this.lastAssistant = null;
    let models;
    try { models = await this.getModels(false, { all: true }); } catch { return; }
    // Route on the chat's real size right now, so a model too small for it isn't picked (that is what
    // used to compact the history away on every turn).
    await this.refreshStats();
    const ctx = { message, images, contextTokens: this.ctxTokens };
    const brainOn = !!this.brainModel() && !String(message).startsWith('/');
    if (!brainOn && this.forcedModel) {
      const f = this.#takeForced();
      if (f && keyOf(f.model) !== keyOf(this.state.model)) {
        try { const r = await this.pi.send({ type: 'set_model', provider: f.model.provider, modelId: f.model.id }); this.setModelState(r || f.model); this.transcript.routeNote(`→ ${f.model.name || f.model.id}`, 'your choice'); } catch (e) { toast(e.message, 'error'); }
      }
      return;
    }
    const route = this.effectiveRoute();
    if (!route && !brainOn) return;
    // Auto-cycle: providers set to take turns move to their next usable account for each new prompt.
    const prov = this.state.model?.provider;
    if (prov && (this.settings.accountRotation || {})[prov] === 'cycle' && this.failoverCfg().accounts) {
      const next = this.#spareAccount(prov);
      if (next) await this.#switchAccount(prov, next);
    }
    // A provider whose account in use is still out of quota but that has a fresh one: switch now.
    for (const p of this.accounts || []) {
      const active = p.accounts.find((a) => a.active);
      if (active && this.router.coolingDown(`acct:${p.provider}:${active.id}`)) {
        const spare = this.#spareAccount(p.provider);
        if (spare) {
          const label = await this.#switchAccount(p.provider, spare);
          if (label) this.transcript.routeNote(`Using ${label} for ${p.provider}`, `${active.label} is still at its limit`);
        }
      }
    }
    if (brainOn) { const r = await this.#brainRoute(message, images, ctx); if (r === 'answered') return 'answered'; if (r) return; }
    if (!route) return;
    let pick;
    if (route.implicit) {
      const cur = this.state.model;
      const curKey = keyOf(cur);
      const outgrown = !!cur && !fitsContext(cur, ctx.contextTokens);
      if (this.failoverCfg().switchBack || this.router.coolingDown(curKey) || outgrown) pick = this.router.pick(route, models, ctx);
      else pick = { model: cur, reason: '' };
      if (outgrown && pick?.model && keyOf(pick.model) !== curKey) pick.reason = `the chat has outgrown ${cur.name || cur.id}'s context window`;
      if (pick?.model && keyOf(pick.model) === route.main && curKey !== route.main) pick.reason = 'your model is available again';
      else if (pick) pick.reason = pick.reason === 'main model' ? '' : pick.reason;
    } else {
      pick = this.router.pick(route, models, ctx);
    }
    if (!pick?.model) {
      // Every model in the chain is benched for a while: use another connected model, or say so once.
      const members = this.router.members(route, models);
      const alt = this.router.overflow(this.overflowModels(ctx), new Set(), ctx, members);
      if (alt) {
        pick = { model: alt, reason: `everything in ${route.implicit ? 'your list' : `“${route.name}”`} is out of quota` };
      } else {
        const soonest = Math.min(...members.map((m) => this.router.cooldownLeft(keyOf(m)) || Infinity));
        const when = Number.isFinite(soonest) ? ` The first one is back ${this.#whenBack(soonest)}.` : '';
        if (this.queue?.current && this.queue.cfg().nightShift) { this.queue.event('nomodel', Number.isFinite(soonest) ? soonest : 30 * 60e3); return false; }
        this.transcript.notice('err', `<b>No model available right now.</b> Every model ${route.implicit ? 'you use' : `in “${esc(route.name)}”`} is out of quota or credit, and no other connected model is free to take over.${when}`,
          [{ label: 'Add a provider', run: () => this.connect.show() }, { label: 'Try anyway', run: () => { for (const m of members) this.router.clearCooldown(keyOf(m)); this.sendPrompt(message, images); } }]);
        this.queue?.event('nomodel', soonest);
        return false;
      }
    }
    const key = keyOf(pick.model);
    this.routeRun = { route, tried: new Set([key]), triedAccounts: new Set(), accountSwitches: 0, attempts: 0, ctx };
    if (key !== keyOf(this.state.model)) {
      try {
        const r = await this.pi.send({ type: 'set_model', provider: pick.model.provider, modelId: pick.model.id });
        this.setModelState(r || pick.model);
        this.transcript.routeNote(route.implicit ? `Back on ${pick.model.name || pick.model.id}` : `Routed to ${pick.model.name || pick.model.id}`, pick.reason);
      } catch (e) { toast(`Route: ${e.message}`, 'warning'); }
    }
  }

  /** Another model in the current chain that isn't benched or already tried. */
  #hasFallback() {
    const run = this.routeRun;
    const route = run && (run.route.brain ? run.route : run.route.implicit ? this.effectiveRoute() : this.activeRoute());
    if (!route) return false;
    const cur = keyOf(this.state.model);
    if (this.#spareAccount(this.state.model?.provider, run.triedAccounts)) return true;
    const usable = (m) => keyOf(m) !== cur && !run.tried.has(keyOf(m)) && !this.router.coolingDown(keyOf(m));
    return this.router.members(route, this.modelsCache?.all || []).some(usable) || this.overflowModels(run.ctx).some(usable);
  }

  /** After a failed or refused run: reroute to the next best model and continue (OmniRoute-style). */
  async #routeFallback(kind, detail) {
    const run = this.routeRun;
    this.routeErr = null;
    const cfg = this.failoverCfg();
    if (!run) return;
    if (!run.route.brain && ((kind === 'limit' && !cfg.onLimits) || (kind === 'error' && !cfg.onErrors) || (kind === 'refusal' && !cfg.onRefusals))) return;
    if (kind !== 'refusal' && kind !== 'length' && !isFailoverError(detail)) return;
    const route = run.route.brain ? run.route : run.route.implicit ? this.effectiveRoute() : this.activeRoute();
    if (!route || route.id !== run.route.id) return;
    const models = await this.getModels(false, { all: true }).catch(() => []);
    const failed = keyOf(this.state.model);
    const failedName = this.state.model?.name || failed;
    if (run.brain && kind !== 'refusal') this.insights.record(this.state.model, { ok: false, kind: run.kind, ms: Date.now() - (run.startedAt || Date.now()) });
    // Account failover: the same model on another account of the same provider, before any model switch.
    const provider = this.state.model?.provider;
    const accountTrouble = kind === 'limit' || /\b(401|402|403)\b|unauthori[sz]ed|invalid (api )?key|spend cap|insufficient|credit|balance/i.test(String(detail));
    if (kind !== 'refusal' && accountTrouble && provider && run.accountSwitches < 6) {
      const accts = this.accountsFor(provider);
      const active = accts.find((a) => a.active);
      const spare = this.#spareAccount(provider, run.triedAccounts);
      if (active && spare) {
        this.router.markFailed(`acct:${provider}:${active.id}`, retryAfterMs(detail) ?? 5 * 60e3);
        run.triedAccounts.add(active.id);
        const label = await this.#switchAccount(provider, spare);
        if (label) {
          run.accountSwitches++;
          run.triedAccounts.add(spare.id);
          const back = this.router.cooldownLeft(`acct:${provider}:${active.id}`);
          this.transcript.routeNote(`${active.label} hit a limit → switched to ${label}`, `same model (${failedName}) · ${active.label} back ${this.#whenBack(back)}`, 'warn');
          try { await this.pi.send({ type: 'prompt', message: SWAY_NOTE + 'Continue with my previous request. (The request failed on a provider limit and has been retried on another account; pick up exactly where you stopped.)' }); } catch (e) { toast(e.message, 'error'); }
          return;
        }
      } else if (active) {
        // Every account is out: remember when this one comes back too.
        this.router.markFailed(`acct:${provider}:${active.id}`, retryAfterMs(detail) ?? 5 * 60e3);
      }
    }
    const chainLen = this.router.members(route, models).length;
    const order = route.brain ? 'list' : route.implicit ? cfg.order : route.strategy === 'smart' ? 'best' : 'list';
    // The chat grew during the run: pick the next model on its size now, not at the start.
    await this.refreshStats();
    if (run.ctx && this.ctxTokens) run.ctx.contextTokens = this.ctxTokens;
    const extra = this.overflowModels(run.ctx);
    const next = run.attempts < chainLen + Math.min(extra.length, 4) ? this.router.next(route, models, failed, run.tried, { kind: kind === 'length' ? 'refusal' : kind, errorText: detail, order, ctx: run.ctx, extra }) : null;
    if (!next && kind === 'length') { this.#compactAndContinue(); return; }
    if (!next) {
      const what = kind === 'refusal' ? 'declined' : 'failed';
      const soonest = Math.min(...this.router.members(route, models).map((m) => this.router.cooldownLeft(keyOf(m)) || Infinity));
      const hint = Number.isFinite(soonest) ? ` The first one is available again ${this.#whenBack(soonest)}.` : '';
      this.transcript.notice('err', `<b>Stopped: every model in “${esc(route.name)}” ${what}</b> (${run.tried.size} tried).${hint} Last: ${esc(String(detail).slice(0, 300))}`, [{ label: 'Retry', run: () => this.retryLast() }]);
      return;
    }
    run.attempts++;
    run.tried.add(keyOf(next));
    try {
      const r = await this.pi.send({ type: 'set_model', provider: next.provider, modelId: next.id });
      this.setModelState(r || next);
    } catch (e) { toast(`Route: ${e.message}`, 'error'); return; }
    const nextName = next.name || next.id;
    const back = this.router.cooldownLeft(failed);
    const mins = back ? Math.max(1, Math.round(back / 60000)) : 0;
    const when = back > 90 * 60e3 ? `at ${new Date(Date.now() + back).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : `in ~${mins}m`;
    if (kind === 'length') this.transcript.routeNote(`${failedName} ran out of room → continuing with ${nextName}`, 'its context window is full', 'warn');
    else if (kind === 'refusal') this.transcript.routeNote(`${failedName} declined → trying ${nextName}`, `the next task goes back to ${failedName}`, 'warn');
    else if (kind === 'limit') this.transcript.routeNote(`${failedName} hit a limit → switched to ${nextName}`, `back to ${failedName} ${when}${this.router.members(route, models).some((m) => keyOf(m) === keyOf(next)) ? '' : ' · your list is out, so using another connected model'}`, 'warn');
    else if (isUnavailableModel(detail)) this.transcript.routeNote(`${failedName} isn't available on your account → continuing with ${nextName}`, `skipped for a day (${failedName} won't be tried again before then)`, 'warn');
    else this.transcript.routeNote(`${failedName} failed → continuing with ${nextName}`, String(detail).slice(0, 140), 'warn');
    // Only say "continue" if the failed model actually did something; otherwise this is a clean start, and
    // continuation wording sends the new model hunting for work that doesn't exist.
    const didWork = (this.runTools || []).length > 0 || String((this.lastAssistant?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('')).trim().length > 40;
    const task = String(run.ctx?.message || '').slice(0, 4000);
    const message = kind === 'refusal'
      ? 'Another model declined this request. Please handle my original request above as fully as you appropriately can.'
      : didWork
        ? `Continue with my request. The previous model hit a provider error partway through, so you're taking over: check what's already been done (files, tool results above), keep what's good, and finish the rest.${task ? `\nMy request: "${task}"` : ''}`
        : `The previous model failed before doing any work (provider error), so nothing has been done yet. Start my request from the beginning:${task ? `\n\n${task}` : ' it is the last message I sent above.'}`;
    try { await this.pi.send({ type: 'prompt', message: SWAY_NOTE + message }); } catch (e) { toast(e.message, 'error'); }
  }

  setThinkingState(level) {
    this.state.thinkingLevel = level;
    document.getElementById('thinking-name').textContent = level || 'off';
    document.getElementById('thinking-chip').style.display = this.state.model && this.state.model.reasoning === false ? 'none' : '';
  }

  updateTitle() {
    const s = this.state;
    const title = s.sessionName || this.firstUserText || 'New chat';
    document.getElementById('session-title').textContent = title;
    const win = (this.titleMark || '') + (this.extTitle || `${title} · ${baseName(s.cwd)} — Sway`);
    if (win !== this.lastWinTitle) {
      this.lastWinTitle = win;
      document.title = win;
      invoke('set_window_title', { title: win }).catch(() => {});
    }
  }

  #renderCwd() {
    const chip = document.getElementById('cwd-chip');
    chip.textContent = this.state.cwd.replace(this.launch.home, '~');
    chip.title = `${this.state.cwd}\nClick to open another folder`;
    this.refreshBranch();
  }

  /** The git branch badge next to the folder (with how many files have uncommitted changes). */
  async refreshBranch() {
    refreshGuardBadge(this).catch(() => {});
    const el = document.getElementById('branch-chip');
    if (!el || !this.state.cwd) return;
    let r = null;
    try { r = await invoke('repo_info', { cwd: this.state.cwd }); } catch { r = null; }
    if (!r?.isRepo || !r.branch) { el.hidden = true; return; }
    el.hidden = false;
    el.textContent = r.dirty ? `⎇ ${r.branch} · ${r.dirty} changed` : `⎇ ${r.branch}`;
    el.title = r.dirty ? `Git branch ${r.branch}. ${r.dirty} file${r.dirty === 1 ? ' has' : 's have'} uncommitted changes.` : `Git branch ${r.branch}. Nothing uncommitted.`;
    el.classList.toggle('dirty', r.dirty > 0);
  }

  /** "4 files changed +20 −3" and Undo on a finished turn. */
  async #turnChanges(line, prompt) {
    if (!prompt || !this.rewind?.enabled()) return;
    const id = await this.rewind.idFor(prompt).catch(() => null);
    if (!id) return;
    let d = null;
    try { d = await invoke('checkpoint_patch', { cwd: this.state.cwd, id }); } catch { return; }
    this.refreshBranch();
    if (!d?.files?.length || !line?.isConnected) return;
    const n = d.files.length;
    line.append(
      h('button.life-chip', { title: 'See what changed in this task', on: { click: () => this.#showTurnDiff(d) } }, `${n} file${n === 1 ? '' : 's'} changed `, h('span.add', `+${d.add}`), ' ', h('span.del', `−${d.del}`)),
      h('button.life-chip.undo', { title: 'Put every file back the way it was before this task', on: { click: () => this.rewind.toHere(prompt) } }, 'Undo'));
  }

  #showTurnDiff(d) {
    import('./render.js').then(({ diffEl }) => {
      const list = h('div.turn-files', ...d.files.map((f) => h('div', h('span', f.path), f.binary ? h('small', 'binary') : h('small', h('span.add', `+${f.add}`), ' ', h('span.del', `−${f.del}`)))));
      modal({ title: 'Changed in this task', subtitle: `${d.files.length} file${d.files.length === 1 ? '' : 's'} · +${d.add} −${d.del}${d.truncated ? ' · long diff, cut off' : ''}`, body: h('div.modal-body.turn-diff', list, diffEl(d.patch)), wide: true });
    });
  }

  setStatus(text, s) {
    const el = document.getElementById('st-state');
    el.dataset.s = s;
    el.querySelector('span').textContent = text;
  }

  async refreshStats() {
    let st;
    try { st = await this.pi.send({ type: 'get_session_stats' }); } catch { return; }
    const t = st?.tokens || {};
    document.getElementById('st-tokens').textContent = t.total ? `↑${fmtTokens(t.input + (t.cacheRead || 0))} ↓${fmtTokens(t.output)}` : '';
    document.getElementById('st-cost').textContent = st?.cost ? fmtCost(st.cost) : '';
    const ctx = st?.contextUsage;
    this.ctxTokens = ctx?.tokens || 0;
    this.renderCostHint();
    const ctxEl = document.getElementById('st-ctx');
    if (ctx && ctx.contextWindow) {
      const pct = ctx.percent ?? (ctx.tokens != null ? (ctx.tokens / ctx.contextWindow) * 100 : null);
      ctxEl.hidden = false;
      ctxEl.querySelector('.ctx-fill').style.width = `${Math.min(100, pct || 0)}%`;
      ctxEl.querySelector('.ctx-label').textContent = pct != null ? `${Math.round(pct)}% of ${fmtTokens(ctx.contextWindow)} · ${roomWords(pct)}` : `– / ${fmtTokens(ctx.contextWindow)}`;
      ctxEl.title = pct != null && pct >= 80 ? 'The chat is nearly full. Sway will compact older messages automatically, so you can keep going.' : 'How much of the model\'s memory this chat is using';
      ctxEl.classList.toggle('hot', pct >= 70 && pct < 90);
      ctxEl.classList.toggle('full', pct >= 90);
      ctxEl.title = `Context: ${ctx.tokens != null ? ctx.tokens.toLocaleString() : '?'} of ${ctx.contextWindow.toLocaleString()} tokens`;
    } else ctxEl.hidden = true;
  }

  // ================================================================ events from pi
  #onEvent(ev) {
    const t = this.transcript;
    this.worklight?.onEvent(ev);
    this.live.onEvent(ev);
    this.activity?.onEvent(ev);
    this.#advisorObserve(ev);
    this.#loopGuard(ev);
    if (ev.type === 'tool_execution_start' && this.settings.audit !== false) {
      const a = ev.args || {};
      invoke('audit_append', { month: monthOf(), line: JSON.stringify({ t: new Date().toISOString(), tool: ev.toolName, what: String(a.command || a.path || a.file_path || a.pattern || a.url || '').slice(0, 400), cwd: this.state.cwd, model: this.state.model ? keyOf(this.state.model) : '', private: this.isPrivate || undefined }) }).catch(() => {});
    }
    if (ev.type === 'tool_execution_start') (this.runTools ||= []).push({ name: ev.toolName, cmd: ev.args?.command ? String(ev.args.command).slice(0, 120) : ev.args?.path ? String(ev.args.path).slice(0, 120) : '' });
    switch (ev.type) {
      case 'agent_start':
        this.runStart = Date.now();
        this.runToolCount = 0;
        this.runErrCount = 0;
        this.runBlocked = 0;
        this.runBuilt = 0;
        if (this.settings.showLifecycle !== false) t.lifecycle('start', `Started${this.state.model ? ` · ${this.state.model.name || this.state.model.id}` : ''}`);
        this.state.isStreaming = true;
        this.composer.refresh();
        this.setStatus('Working…', 'busy');
        t.setWorking(true);
        break;
      case 'agent_settled': {
        const secs = this.runStart ? Math.round((Date.now() - this.runStart) / 1000) : 0;
        const sum = `${secs}s · ${this.runToolCount || 0} tool${this.runToolCount === 1 ? '' : 's'}${this.runErrCount ? ` · ${this.runErrCount} error${this.runErrCount === 1 ? '' : 's'}` : ''}`;
        if (this.settings.showLifecycle !== false) {
          if (ev.aborted) { t.lifecycle('stop', 'Stopped', sum); if (!this.retryAborted) { this.queue?.event('aborted'); this.autopilot?.aborted(); } }
          else if (this.routeErr) { t.lifecycle('err', 'Ended with an error', one(this.routeErr)); this.notify?.send('error', 'Sway · Task stopped with an error', this.routeErr); this.queue?.event('error', this.routeErr); if (!this.#hasFallback()) this.autopilot?.failed(); }
          else {
            const blocked = this.runBlocked ? ` · you blocked ${this.runBlocked === 1 ? 'a command' : this.runBlocked + ' commands'}` : '';
            const line = t.lifecycle(this.runErrCount ? 'warn' : 'ok', (this.runErrCount ? 'Finished · some tools failed' : 'Finished') + blocked, sum);
            // Something got built: offer the one-click highlight reel right on the "Finished" line.
            if (this.runBuilt) { this.#turnChanges(line, this.lastPrompt?.message); this.preview?.afterEdits(); }
            if (this.runBuilt && line?.append && this.settings.reelOffer !== false) line.append(h('button.life-reel', { title: 'Turn this task into a short video for TikTok, Shorts, Reels or X', on: { click: () => showReel(this) } }, '🎬 Make a reel'));
          }
        }
      }
        this.state.isStreaming = false;
        t.setWorking(false);
        this.composer.refresh();
        this.setStatus(ev.aborted ? 'Stopped' : 'Ready', 'idle');
        this.refreshStats();
        this.refreshState();
        this.sidebar.refreshSoon();
        this.progress.render();
        if (!document.hasFocus() && !ev.aborted) this.#flash();
        if (this.advisor.phase === 'advisor' && (this.routeErr || ev.aborted)) { this.#advisorAbandon(ev.aborted ? 'stopped' : 'unavailable'); this.routeErr = null; break; }
        if (!ev.aborted && this.lengthHit && !this.routeErr) { const why = this.lengthHit; this.lengthHit = null; if (this.routeRun) this.#routeFallback('length', why); else this.#compactAndContinue(); }
        else if ((!ev.aborted || this.retryAborted) && this.routeErr) { this.retryAborted = false; this.#routeFallback(errorKind(this.routeErr), this.routeErr); }
        else if (!ev.aborted && this.routeRun && isRefusal(this.lastAssistant)) this.#routeFallback('refusal', 'refused the task');
        else {
          this.routeErr = null;
          // A model that just worked is healthy again: lift any bench on it.
          if (!ev.aborted && this.state.model) this.router.clearCooldown(keyOf(this.state.model));
          const apAnswer = (this.lastAssistant?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
          if (!ev.aborted) this.modes?.speak(apAnswer);
          if (!ev.aborted && this.runToolCount) this.telegram?.notify(this.routeErr ? 'failed' : 'done', `${this.routeErr ? 'Stopped with a problem' : 'Done'}: ${(this.firstUserText || 'your task').slice(0, 120)}\n\n${speakable(apAnswer, 600)}`);
          if (!ev.aborted && this.autopilot?.settled(apAnswer)) { /* Autopilot interview: no review, no sign-off */ }
          else if (!ev.aborted) this.#advisorCheckpoint().then((busy) => { if (!busy) this.#brainCheck(); });
        }
        this.live.render();
        break;
      case 'message_start': {
        const m = ev.message || {};
        if (m.role === 'user') { t.addUser(m); if (!this.firstUserText) { this.firstUserText = firstUserText([m]); this.updateTitle(); } }
        else if (m.role === 'assistant') t.startAssistant(m);
        else if (m.role === 'custom' || m.role === 'bashExecution' && !this.runningBash) t.addMessage(m);
        break;
      }
      case 'message_update':
        if (ev.assistantMessageEvent) t.assistantEvent(ev.assistantMessageEvent);
        break;
      case 'message_end':
        if (ev.message?.role === 'assistant') {
          t.endAssistant(ev.message);
          this.lastAssistant = ev.message;
          this.insights.usage(ev.message, this.state.model);
          if (ev.message.stopReason === 'error') this.routeErr = ev.message.errorMessage || 'provider error';
          else if (ev.message.stopReason !== 'aborted') this.routeErr = null;
          // Cut off after a few hundred tokens: the context window is full (often a small local model).
          const out = ev.message.usage?.output ?? 0;
          this.lengthHit = ev.message.stopReason === 'length' && out < 2048 ? `context window full (stopped after ${out} tokens)` : null;
        }
        else if (ev.message?.role === 'toolResult') t.addMessage(ev.message);
        break;
      case 'tool_execution_start':
        this.runToolCount = (this.runToolCount || 0) + 1;
        if (ev.toolName === 'edit' || ev.toolName === 'write') this.runBuilt = (this.runBuilt || 0) + 1;
        t.toolStart(ev);
        this.progress.observeToolCall({ name: ev.toolName, arguments: ev.args });
        break;
      case 'tool_execution_update': t.toolUpdate(ev); break;
      case 'tool_execution_end':
        if (ev.isError) {
          const r = ev.result;
          const txt = typeof r === 'string' ? r : (r?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join(' ');
          if (isUserBlock(txt)) this.runBlocked = (this.runBlocked || 0) + 1;
          else this.runErrCount = (this.runErrCount || 0) + 1;
        }
        t.toolEnd(ev);
        if (String(ev.toolName).startsWith('brain_') && this.brain.open) setTimeout(() => this.brain.refresh(), 300);
        break;
      case 'queue_update':
        this.state.queue = { steering: ev.steering || [], followUp: ev.followUp || [] };
        this.#renderQueue();
        break;
      case 'entry_appended':
        // Sway's context extension condenses older messages between turns (before the window overflows).
        if (ev.entry?.type === 'compaction') {
          t.addMessage({ role: 'compactionSummary', summary: ev.entry.summary, tokensBefore: ev.entry.tokensBefore });
          this.refreshStats();
        }
        break;
      case 'compaction_start':
        this.state.isCompacting = true;
        // Automatic checks are often cancelled straight away (the window isn't really full yet), so
        // only say something if it's actually condensing.
        clearTimeout(this.compactTimer);
        this.compactTimer = setTimeout(() => {
          if (!this.state.isCompacting) return;
          this.setStatus(ev.reason === 'manual' ? 'Compacting…' : 'Condensing older messages…', 'busy');
          this.compactNotice = t.notice('info', ev.reason === 'manual' ? '<b>Compacting context…</b>' : '<b>Condensing older messages</b> to make room. The full history stays searchable.');
        }, ev.reason === 'manual' ? 0 : 900);
        break;
      case 'compaction_end':
        this.state.isCompacting = false;
        clearTimeout(this.compactTimer);
        this.compactNotice?.remove();
        this.compactNotice = null;
        if (ev.result) t.addMessage({ role: 'compactionSummary', summary: ev.result.summary, tokensBefore: ev.result.tokensBefore });
        else if (ev.errorMessage) t.notice('err', `<b>Compaction failed.</b> ${esc(ev.errorMessage)}`);
        else if (ev.aborted && ev.reason === 'manual') toast('Compaction cancelled.', 'info');
        this.setStatus(this.state.isStreaming ? 'Working…' : 'Ready', this.state.isStreaming ? 'busy' : 'idle');
        this.refreshStats();
        break;
      case 'auto_retry_start': {
        // A quota or rate limit won't clear in a few seconds: switch models now instead of retrying.
        // A daily quota or empty balance won't clear by retrying, with or without a fallback.
        if (this.routeRun && !this.retryAborted && errorKind(ev.errorMessage) === 'limit' && this.failoverCfg().onLimits && (this.#hasFallback() || isAccountLimit(ev.errorMessage))) {
          this.retryAborted = true;
          this.routeErr = ev.errorMessage;
          this.pi.send({ type: 'abort_retry' }).catch(() => {});
          this.setStatus('Switching model…', 'warn');
          break;
        }
        this.retryNotice?.remove();
        const secs = Math.round((ev.delayMs || 0) / 1000);
        this.retryNotice = t.notice('warn', `<b>${esc(ev.errorMessage || 'Request failed')}</b> — retrying (attempt ${ev.attempt}/${ev.maxAttempts}) in ${secs}s…`,
          [{ label: 'Cancel retry', run: () => this.pi.send({ type: 'abort_retry' }).catch(() => {}) }]);
        this.setStatus('Retrying…', 'warn');
        break;
      }
      case 'auto_retry_end':
        if (this.retryAborted) break; // we cancelled it to fail over
        if (ev.success) this.routeErr = null;
        else if (ev.finalError) this.routeErr = ev.finalError;
        this.retryNotice?.remove();
        this.retryNotice = null;
        if (!ev.success && ev.finalError) t.notice('err', `<b>Gave up after retries.</b> ${esc(ev.finalError)}`, [{ label: 'Retry', run: () => this.retryLast() }]);
        break;
      case 'summarization_retry_scheduled': this.setStatus(`Summary failed, retrying (${ev.attempt}/${ev.maxAttempts})…`, 'warn'); break;
      case 'session_info_changed':
        this.state.sessionName = ev.name || null;
        this.updateTitle();
        this.sidebar.refreshSoon();
        break;
      case 'thinking_level_changed': this.setThinkingState(ev.level); break;
      case 'bash_execution_update': t.bashDelta(ev.id, ev.delta || ''); break;
      case 'extension_error':
        toast(`Extension error in ${baseName(ev.extensionPath)} (${ev.event}): ${ev.error}`, 'error');
        break;
      default: break;
    }
  }

  onToolCall(call) { this.progress.observeToolCall(call); }

  #flash() {
    const prev = document.title;
    document.title = '● ' + prev;
    const restore = () => { document.title = prev; window.removeEventListener('focus', restore); };
    window.addEventListener('focus', restore);
  }

  // ================================================================ extension UI
  async #onUiRequest(req) {
    const started = Date.now();
    const expired = () => req.timeout && Date.now() - started >= req.timeout - 50;
    const reply = (payload) => { if (!expired()) this.pi.respondUI(req.id, payload).catch(() => {}); };
    switch (req.method) {
      case 'select': {
        // The agent's ask_user tool: a question card with clickable answers and a free-text box.
        if (String(req.title || '').startsWith('[sway-ask]')) {
          let q = {};
          try { q = JSON.parse(String(req.title).slice(10)); } catch {}
          this.live?.onBrain?.('waiting for your answer');
          this.notify?.send('question', `Sway · ${q.header || 'Question'}`, q.question);
          this.worklight?.needsYou(true);
          const v = await questionDialog({ title: q.header || 'Sway needs your input', question: q.question, context: q.context, options: q.options || [], multi: !!q.multi, autoPick: this.autopilot?.unattended && this.autopilot.autoPickMs ? { ms: this.autopilot.autoPickMs } : undefined });
          this.worklight?.set(this.state.isStreaming ? 'working' : 'idle');
          reply(v == null ? { cancelled: true } : { value: v });
          break;
        }
        // Sway's guard: a proper "check this first" card, not a filterable list.
        if (parseGuardTitle(req.title) && (req.options || []).some((o) => /^Block/i.test(o))) {
          this.notify?.send('question', 'Sway · Check this first', parseGuardTitle(req.title).why);
          this.worklight?.needsYou(true);
          const v = await guardDialog({ title: req.title, options: req.options, timeout: req.timeout });
          this.worklight?.set(this.state.isStreaming ? 'working' : 'idle');
          reply(v ? { value: v } : { cancelled: true });
          break;
        }
        const it = await picker({
          title: req.title || 'Choose', items: (req.options || []).map((o) => ({ id: o, title: o })),
          placeholder: 'Filter…', timeout: req.timeout,
        });
        reply(it ? { value: it.id } : { cancelled: true });
        break;
      }
      case 'confirm': {
        const ok = await confirmDialog({ title: req.title || 'Confirm', message: req.message, okLabel: 'Yes', cancelLabel: 'No', timeout: req.timeout });
        reply({ confirmed: ok });
        break;
      }
      case 'input': {
        const v = await inputDialog({ title: req.title || 'Input', placeholder: req.placeholder || '', timeout: req.timeout });
        reply(v == null ? { cancelled: true } : { value: v });
        break;
      }
      case 'editor': {
        const v = await inputDialog({ title: req.title || 'Edit', value: req.prefill || '', multiline: true, okLabel: 'Save', help: 'Ctrl+Enter to save', timeout: req.timeout });
        reply(v == null ? { cancelled: true } : { value: v });
        break;
      }
      case 'notify': toast(req.message, req.notifyType || 'info'); break;
      case 'setStatus':
        if (req.statusText == null || req.statusText === '') this.statuses.delete(req.statusKey); else this.statuses.set(req.statusKey, req.statusText);
        this.#renderExt();
        break;
      case 'setWidget':
        if (!req.widgetLines) this.widgets.delete(req.widgetKey);
        else this.widgets.set(req.widgetKey, { lines: req.widgetLines, placement: req.widgetPlacement || 'aboveEditor' });
        this.#renderExt();
        break;
      case 'setTitle': this.extTitle = req.title || null; this.lastWinTitle = null; this.updateTitle(); break;
      case 'set_editor_text': this.composer.setText(req.text || ''); break;
      default: if (req.id && ['select', 'confirm', 'input', 'editor'].includes(req.method)) reply({ cancelled: true });
    }
  }

  #renderExt() {
    const st = document.getElementById('st-ext');
    st.replaceChildren(...[...this.statuses.values()].map((v) => h('span', { title: v }, v)));
    const above = document.getElementById('widgets-above');
    const below = document.getElementById('widgets-below');
    above.replaceChildren();
    below.replaceChildren();
    for (const [, w] of this.widgets) (w.placement === 'belowEditor' ? below : above).append(h('div.widget', w.lines.join('\n')));
  }

  #renderQueue() {
    const bar = document.getElementById('queue-bar');
    const { steering, followUp } = this.state.queue;
    const n = steering.length + followUp.length;
    bar.hidden = n === 0;
    const sq = document.getElementById('st-queue');
    sq.hidden = n === 0;
    sq.textContent = `${n} queued`;
    if (!n) { bar.replaceChildren(); return; }
    bar.replaceChildren(
      ...steering.map((m) => h('span.q-item', { title: m }, h('b', 'steer'), h('span', m))),
      ...followUp.map((m) => h('span.q-item', { title: m }, h('b', 'follow-up'), h('span', m))),
      h('button.q-restore', { title: 'Alt+Up', on: { click: () => this.restoreQueue() } }, 'Edit queued'));
  }

  // ================================================================ actions
  async sendPrompt(message, images, mode = 'auto') {
    if (!this.state.running) {
      toast('pi is not running.', 'error', { actions: [{ label: 'Restart', run: () => this.restart({ cwd: this.state.cwd, session: this.state.sessionFile }) }] });
      throw new Error('not running');
    }
    if (!this.state.isStreaming) this.checkBudget();
    if (this.autopilot) message = this.autopilot.wrap(message);
    if (this.modes && !this.autopilot?.on) message = this.modes.wrap(message);
    if (!this.state.isStreaming && !String(message).startsWith('/')) {
      if (this.advisor.phase) await this.#advisorAbandon('you sent a new message');
      this.advisor.run = { edits: 0, errs: new Map(), repeat: null, reviewed: false };
      this.lengthCompacted = false;
      this.loop = { sig: '', n: 0 };
      this.runTools = [];
    }
    if (!this.state.isStreaming && !String(message).startsWith('/')) await this.rewind.before(message);
    const routed = this.state.isStreaming ? undefined : await this.#routeFor(message, images);
    if (routed === 'answered') return;
    if (routed === false && !String(message).startsWith('/')) return;
    const cmd = { type: 'prompt', message };
    if (images?.length) cmd.images = images;
    if (this.state.isStreaming) cmd.streamingBehavior = mode === 'followUp' ? 'followUp' : 'steer';
    this.lastPrompt = { message, images };
    this.hardRedos = 0;
    try {
      const r = await this.pi.send(cmd);
      if (r?.disposition === 'handled') { this.loadCommands(); this.refreshState(); }
    } catch (e) {
      toast(e.message, 'error');
      throw e;
    }
  }

  retryLast() {
    if (!this.lastPrompt) {
      const msgs = [...this.transcript.el.querySelectorAll('.msg-user .bubble')];
      const last = msgs[msgs.length - 1]?.textContent;
      if (last) return this.sendPrompt(last, []);
      toast('Nothing to retry yet.', 'info');
      return;
    }
    return this.sendPrompt(this.lastPrompt.message, this.lastPrompt.images);
  }

  async runBash(command, excludeFromContext) {
    if (!this.state.running) return toast('pi is not running.', 'error');
    const id = `bash-${Date.now()}`;
    this.runningBash = true;
    this.transcript.startBash(id, command);
    try {
      const r = await this.pi.send({ id, type: 'bash', command, excludeFromContext });
      this.transcript.endBash(id, r);
    } catch (e) {
      this.transcript.endBash(id, { output: e.message, exitCode: 1 });
    } finally {
      this.runningBash = false;
      this.refreshStats();
    }
  }

  async abort() {
    if (this.transcript.bash.size) this.pi.send({ type: 'abort_bash' }).catch(() => {});
    if (!this.state.isStreaming && !this.state.isCompacting) return;
    this.setStatus('Stopping…', 'warn');
    try {
      const q = await this.pi.send({ type: 'clear_queue' });
      const restored = [...(q?.steering || []), ...(q?.followUp || [])];
      if (restored.length && !this.composer.input.value.trim()) this.composer.setText(restored.join('\n\n'));
    } catch { /* ignore */ }
    this.pi.send({ type: 'abort' }).catch((e) => toast(e.message, 'error'));
  }

  async restoreQueue() {
    try {
      const q = await this.pi.send({ type: 'clear_queue' });
      const restored = [...(q?.steering || []), ...(q?.followUp || [])];
      if (!restored.length) return;
      const cur = this.composer.input.value.trim();
      this.composer.setText([...restored, cur].filter(Boolean).join('\n\n'));
    } catch (e) { toast(e.message, 'error'); }
  }

  async compact(instructions) {
    if (this.state.isStreaming) { toast('Wait for pi to finish (or press Esc) before compacting.', 'info'); return; }
    try {
      await this.pi.send({ type: 'compact', ...(instructions ? { customInstructions: instructions } : {}) });
      toast('Context compacted.', 'success', { timeout: 2500 });
    } catch (e) { toast(`Compaction failed: ${e.message}`, 'error'); }
    this.refreshStats();
  }

  async newSession() {
    if (!this.state.running) return this.start({ cwd: this.state.cwd });
    if (this.state.isStreaming && !(await confirmDialog({ title: 'Start a new chat?', message: 'pi is still working; the current run will be stopped.', okLabel: 'New chat' }))) return;
    if (this.state.isStreaming) await this.pi.send({ type: 'abort' }).catch(() => {});
    try {
      const r = await this.pi.send({ type: 'new_session' });
      if (r?.cancelled) { toast('An extension cancelled starting a new session.', 'info'); return; }
      this.firstUserText = null;
      this.autopilot?.reset();
      this.lastPrompt = null;
      await this.afterSessionChange();
      this.composer.focus();
    } catch (e) { toast(e.message, 'error'); }
  }

  async openSession(path, cwd) {
    if (!path || path === this.state.sessionFile) return;
    if (this.state.isStreaming && !(await confirmDialog({ title: 'Switch chats?', message: 'pi is still working; the current run will be stopped.', okLabel: 'Switch' }))) return;
    const sameFolder = cwd && this.state.running && cwd.toLowerCase() === this.state.cwd.toLowerCase();
    this.firstUserText = null;
    this.autopilot?.reset();
    this.lastPrompt = null;
    if (sameFolder) {
      try {
        if (this.state.isStreaming) await this.pi.send({ type: 'abort' }).catch(() => {});
        const r = await this.pi.send({ type: 'switch_session', sessionPath: path });
        if (r?.cancelled) { toast('An extension cancelled the switch.', 'info'); return; }
        await this.afterSessionChange();
        return;
      } catch (e) { toast(`Switch failed (${e.message}); restarting pi for that session.`, 'warning'); }
    }
    await this.restart({ cwd: cwd || this.state.cwd, session: path });
  }

  async openFolder(path) {
    if (!path) path = await invoke('pick_folder', { start: this.state.cwd || null }).catch(() => null);
    if (!path) return;
    this.firstUserText = null;
    this.progress.reset();
    await this.restart({ cwd: path });
    applyProjectPrefs(this).catch(() => {});
  }

  /** Opens a tool from the terminal-mode launcher. pi takes over the session; others run alongside. */
  async openTool(t) {
    if (t.id === 'pi') return this.handoff();
    if (!terminalAvailable()) { warnNoXterm(); return; }
    if (this.term) { toast('A terminal is already open. Close it first.', 'info'); this.term.term?.focus(); return; }
    this.brain.close();
    this.term = new TermView(this, { tool: t, onExit: () => { this.term = null; this.composer.focus(); } });
    try {
      await this.term.open({ cwd: this.state.cwd || this.launch.cwd, tool: t });
    } catch (e) {
      this.term = null;
      toast(`Couldn't start ${t.name}: ${e}`, 'error');
    }
  }

  /** Terminal mode: classic pi (TUI) inside the app, on the same session. */
  async handoff(hint, { external = false } = {}) {
    if (!external && !terminalAvailable()) { warnNoXterm(); external = true; }
    if (external) return this.#handoffExternal(hint);
    if (this.term) { this.term.term?.focus(); return; }
    const file = this.state.sessionFile;
    const cwd = this.state.cwd;
    if (this.state.isStreaming && !(await confirmDialog({ title: 'Switch to terminal mode?', message: 'pi is still working; the current run will be stopped first.', okLabel: 'Switch' }))) return;
    this.brain.close();
    this.expectExit = true;
    this.state.handedOff = true;
    await invoke('pi_stop').catch(() => {});
    this.state.running = false;
    this.state.isStreaming = false;
    this.setStatus('Terminal mode', 'busy');
    this.composer.refresh();
    const back = async () => {
      this.term = null;
      this.state.handedOff = false;
      await this.start({ cwd, session: file, resumeLatest: !file });
      this.composer.focus();
    };
    this.term = new TermView(this, {
      hint,
      onExit: back,
      onExternal: () => { this.term = null; this.#handoffExternal(hint, { file, cwd, alreadyStopped: true }); },
    });
    try {
      await this.term.open({ cwd, session: file });
    } catch (e) {
      toast(`Couldn't start the in-app terminal: ${e}. Using a separate window.`, 'warning');
      this.term = null;
      return this.#handoffExternal(hint, { file, cwd, alreadyStopped: true });
    }
  }

  /** Separate terminal window running classic pi (TUI). */
  async #handoffExternal(hint, { file: fileArg, cwd: cwdArg, alreadyStopped = false } = {}) {
    if (!alreadyStopped) return this.#handoffExternalOld(hint);
    const file = fileArg ?? this.state.sessionFile;
    this.expectExit = true;
    this.state.handedOff = true;
    try { await invoke('open_terminal', { cwd: cwdArg || this.state.cwd, args: file ? ['--session', file] : [] }); } catch (e) { toast(String(e), 'error'); }
    this.setStatus('In terminal', 'down');
    this.composer.refresh();
    const back = () => this.start({ cwd: cwdArg || this.state.cwd, session: file, resumeLatest: !file });
    this.transcript.clear();
    this.transcript.el.append(h('div.handoff',
      h('span', { html: ICONS.terminal }),
      h('h2', 'This session is open in a terminal window'),
      h('p', hint ? `${hint} Type /gui there to bring it back, or use the button below once you've closed it.` : "Keep going in the terminal. Type /gui there to come back, or click below once you've closed it."),
      h('div.row', h('button.btn.primary', { on: { click: back } }, 'Bring it back here'))));
  }

  async #handoffExternalOld(hint) {
    const file = this.state.sessionFile;
    if (this.state.isStreaming && !(await confirmDialog({ title: 'Move to the terminal?', message: 'pi is still working; the current run will be stopped first.', okLabel: 'Move' }))) return;
    this.expectExit = true;
    this.state.handedOff = true;
    await invoke('pi_stop').catch(() => {});
    this.state.running = false;
    this.state.isStreaming = false;
    try {
      await invoke('open_terminal', { cwd: this.state.cwd, args: file ? ['--session', file] : [] });
    } catch (e) {
      toast(`Couldn't open a terminal: ${e}`, 'error');
      this.state.handedOff = false;
      await this.start({ cwd: this.state.cwd, session: file });
      return;
    }
    this.setStatus('In terminal', 'down');
    this.composer.refresh();
    const back = () => this.start({ cwd: this.state.cwd, session: file });
    this.transcript.clear();
    this.transcript.el.append(h('div.handoff',
      h('span', { html: ICONS.terminal }),
      h('h2', 'This session is open in the terminal'),
      h('p', hint ? `${hint} Type /gui in the terminal to bring it back, or use the button below once you've closed it.` : "Keep going in the terminal. Type /gui there to come back, or click below once you've closed it."),
      h('div.row',
        h('button.btn', { on: { click: () => invoke('open_terminal', { cwd: this.state.cwd, args: file ? ['--session', file] : [] }).catch((e) => toast(String(e), 'error')) } }, 'Open terminal again'),
        h('button.btn.primary', { on: { click: back } }, 'Bring it back here'))));
  }

  openTerminal(args, { handoff = false } = {}) {
    if (handoff) return this.handoff();
    return invoke('open_terminal', { cwd: this.state.cwd, args }).catch((e) => toast(String(e), 'error'));
  }

  async cycleModel() {
    try {
      const r = await this.pi.send({ type: 'cycle_model' });
      if (!r) { toast('Only one model available. Configure more with /scoped-models.', 'info'); return; }
      if (this.settings.activeRoute) await this.activateRoute('', { silent: true });
      this.homeKey = keyOf(r.model);
      this.setModelState(r.model);
      if (r.thinkingLevel) this.setThinkingState(r.thinkingLevel);
      toast(`Model: ${r.model?.name || r.model?.id}`, 'info', { timeout: 1500 });
    } catch (e) { toast(e.message, 'error'); }
  }

  async cycleThinking() {
    try {
      const r = await this.pi.send({ type: 'cycle_thinking_level' });
      if (!r) { toast("This model doesn't support thinking levels.", 'info', { timeout: 2000 }); return; }
      this.setThinkingState(r.level);
    } catch (e) { toast(e.message, 'error'); }
  }

  // ================================================================ settings
  applySettings(s) {
    setSubscriptionProviders(s.subscriptionProviders || ['anthropic', 'openai', 'openai-codex']);
    const theme = s.theme === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : (s.theme || 'dark');
    // High contrast builds on the dark theme with stronger text and borders.
    document.documentElement.dataset.theme = s.theme === 'contrast' ? 'dark' : theme;
    document.documentElement.classList.toggle('hc', s.theme === 'contrast');
    document.documentElement.style.setProperty('--fs', `${(s.fontSize || 14) - (s.density === 'compact' ? 1 : 0)}px`);
    const fonts = { system: '', serif: 'Georgia, "Iowan Old Style", "Palatino Linotype", serif', mono: '"Cascadia Code", "JetBrains Mono", Consolas, monospace', rounded: '"Nunito", "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif' };
    if (fonts[s.uiFont]) document.documentElement.style.setProperty('--font-ui', fonts[s.uiFont]); else document.documentElement.style.removeProperty('--font-ui');
    document.body.classList.toggle('compact', s.density === 'compact');
    document.body.classList.toggle('hide-thinking', s.showThinking === false);
    // In a narrow window the sidebar starts hidden (it slides over the chat when opened); that isn't saved.
    document.body.classList.toggle('sb-hidden', s.sidebarOpen === false || !!(this.narrow?.matches && !this.sbPeek));
    this.transcript?.setExpandAll(!!s.expandTools);
  }

  async updateSettings(partial) {
    const merged = { ...this.settings, ...partial };
    try {
      const piPath = await invoke('save_settings', { settings: merged });
      this.launch.piPath = piPath;
    } catch (e) { toast(`Couldn't save settings: ${e}`, 'error'); }
    this.settings = merged;
    this.applySettings(merged);
    this.renderRoutingButton?.();
  }

  // ================================================================ chrome & keys
  #bindChrome() {
    const on = (id, fn) => document.getElementById(id).addEventListener('click', fn);
    on('btn-new', () => this.newSession());
    on('btn-folder', () => this.openFolder());
    on('cwd-chip', () => this.openFolder());
    on('btn-settings', () => openSettings(this));
    on('btn-terminal', () => (this.term ? this.term.term?.focus() : this.launcher.show()));
    on('btn-brain', () => { this.graph.close(); this.brain.show(); });
    on('btn-graph', () => this.graph.show());
    on('btn-live', () => this.live.toggle());
    on('btn-preview', () => this.preview.toggle());
    on('branch-chip', () => this.review.show());
    on('btn-activity', () => this.activity.toggle());
    on('btn-graph-sb', () => this.graph.show());
    on('btn-private', () => this.private.toggle());
    on('btn-plugins', () => (this.pluginsView.open ? this.pluginsView.close() : this.pluginsView.show()));
    // No browser menu (Back / Refresh / Save as / Print): Sway shows its own menus. Text boxes and
    // selected text keep the native one so copy and paste still work.
    document.addEventListener('contextmenu', (e) => {
      if (e.defaultPrevented) return;
      const t = e.target;
      const editable = t?.closest?.('input, textarea, [contenteditable=""], [contenteditable="true"], .xterm');
      const selected = String(window.getSelection?.() || '').trim().length > 0;
      if (!editable && !selected) e.preventDefault();
    });
    on('btn-lock', () => this.private.lock());
    on('routing-chip', () => openRouting(this));
    on('btn-tree', () => showTree(this));
    on('btn-palette', () => showPalette(this));
    on('model-chip', () => pickModel(this));
    on('thinking-chip', () => pickThinking(this));
    on('session-title', () => this.#rename());
    // Narrow window: the sidebar opens over the chat just for now (sbPeek) and closes again after a pick.
    this.narrow = matchMedia('(max-width: 760px)');
    this.narrow.addEventListener('change', () => { this.sbPeek = false; this.applySettings(this.settings); });
    const peek = (v) => { this.sbPeek = v; this.applySettings(this.settings); };
    on('sb-collapse', () => (this.narrow.matches ? peek(false) : this.updateSettings({ sidebarOpen: false })));
    on('sb-open', () => (this.narrow.matches ? peek(true) : this.updateSettings({ sidebarOpen: true })));
    document.getElementById('sidebar')?.addEventListener('click', (e) => {
      if (this.narrow.matches && this.sbPeek && e.target.closest('.sl-item, #btn-new, #btn-folder, .sb-bottom button')) setTimeout(() => peek(false), 0);
    });
    document.addEventListener('pointerdown', (e) => {
      if (this.narrow.matches && this.sbPeek && !e.target.closest('#sidebar, #sb-open')) peek(false);
    });
    matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { if (this.settings.theme === 'system') this.applySettings(this.settings); });
  }

  async #rename() {
    const name = await inputDialog({ title: 'Rename session', value: this.state.sessionName || '', placeholder: 'Session name', okLabel: 'Rename' });
    if (name == null) return;
    try {
      await this.pi.send({ type: 'set_session_name', name: name.trim() });
      this.state.sessionName = name.trim() || null;
      this.updateTitle();
      this.sidebar.refreshSoon(200);
    } catch (e) { toast(e.message, 'error'); }
  }

  #bindKeys() {
    document.addEventListener('keydown', (e) => {
      if (topModal()) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const run = (fn) => { e.preventDefault(); fn(); };
      if (mod && !e.shiftKey && k === 'k') return run(() => showPalette(this));
      if (mod && (e.key === '/' || e.key === '?')) return run(() => showShortcuts());
      if (mod && !e.shiftKey && k === 'n') return run(() => this.newSession());
      if (mod && !e.shiftKey && k === 'r') return run(() => pickSession(this));
      if (mod && !e.shiftKey && k === 'l') return run(() => pickModel(this));
      if (mod && !e.shiftKey && k === 'p') return run(() => this.cycleModel());
      if (mod && !e.shiftKey && k === 't') return run(() => this.updateSettings({ showThinking: this.settings.showThinking === false }));
      if (mod && !e.shiftKey && k === 'o') return run(() => this.updateSettings({ expandTools: !this.settings.expandTools }));
      if (mod && !e.shiftKey && k === 'j') return run(() => this.progress.toggle());
      if (mod && !e.shiftKey && k === 'g') return run(() => { this.graph.close(); this.brain.show(); });
      if (mod && e.shiftKey && k === 'g') return run(() => this.graph.show());
      if (mod && !e.shiftKey && k === 'b') return run(() => this.updateSettings({ sidebarOpen: this.settings.sidebarOpen === false }));
      if (mod && e.shiftKey && k === 'o') return run(() => this.openFolder());
      if (mod && e.shiftKey && k === 'l' && this.isPrivate) return run(() => this.private.lock());
      if (mod && e.key === ',') return run(() => openSettings(this));
      if (mod && e.key === 'End') return run(() => this.transcript.scrollToEnd(true));
      if (e.key === 'Escape') {
        // A drawer (Activity, Queue) already used this Esc: don't also stop the run.
        if (e.defaultPrevented || e.target.closest?.('textarea, input, select')) return;
        // Close the floating panel first; Esc only stops a run when there's nothing left to close.
        if (document.querySelector('.find-bar')) return run(() => this.find?.close());
        if (this.compare?.view?.isConnected) return run(() => this.compare.hide());
        if (this.review?.open) return run(() => this.review.close());
        if (this.launcher?.open) return run(() => this.launcher.close());
        if (this.live?.open) return run(() => this.live.toggle(false));
        if (this.progress?.isOpen) return run(() => this.progress.toggle());
        if (this.state.isStreaming) return run(() => this.abort());
        return;
      }
      // Type anywhere to focus the composer.
      if (!mod && !e.altKey && e.key.length === 1 && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) {
        this.composer.focus();
      }
    });
  }
}

function firstUserText(messages) {
  for (const m of messages || []) {
    if (m.role !== 'user') continue;
    const t = typeof m.content === 'string' ? m.content : (m.content || []).find((b) => b.type === 'text')?.text;
    if (t && /^\[Sway mode: [^\]]+\] /.test(t)) { const rest = t.replace(/^\[Sway mode: [^\]]+\] [\s\S]*?\n\n/, ''); return firstUserText([{ role: 'user', content: rest }]); }
    if (t) { const s = (handoffTitle(t) || /^\[Sway Autopilot\] [\s\S]*?"{3}\n([\s\S]*?)\n"{3}/.exec(t)?.[1] || t).replace(/\s+/g, ' ').trim(); return s.length > 70 ? s.slice(0, 67) + '…' : s; }
  }
  return null;
}

const popoutName = new URLSearchParams(location.search).get('popout');
if (popoutName) {
  // This window is a popped-out panel (Progress, Knowledge graph, Live, Activity), not the app.
  if (popoutName !== 'doctor') startPopout(popoutName, { ProgressPanel, LiveView, Activity, GraphView }).catch((e) => console.error(e));
} else {
  const app = new App();
  window.piApp = app;
  app.init().catch((e) => {
    console.error(e);
    document.getElementById('transcript').append(h('div.handoff', h('h2', 'Pi failed to start'), h('p', String(e?.message || e))));
  });
}
