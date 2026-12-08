// Quick start: the first screen after install. The goal is a first win in about a minute: sign in once with an
// account most people already have (GitHub's free Copilot plan, Claude or ChatGPT), then run a ready-made task
// that builds something visible. The full provider screen (API keys, gateways, local models) stays one click away.

import { invoke } from './bridge.js';
import { h, ICONS, toast } from './ui.js';
import { keyOf, isFree, rankQuality } from './router.js';

/** One-click sign-ins, handled by pi's own login flow in a small terminal window. */
export const WAYS = [
  { id: 'github-copilot', name: 'GitHub', badge: 'Free', sub: 'Any GitHub account works: Copilot has a free plan. Sign in with a short code in your browser.' },
  { id: 'anthropic', name: 'Claude Pro / Max', badge: 'Subscription', sub: 'Use the Claude subscription you already pay for. No API key.' },
  { id: 'openai-codex', alt: ['openai'], name: 'ChatGPT Plus / Pro', badge: 'Subscription', sub: 'Use the ChatGPT subscription you already pay for. No API key.' },
];

/** Starter tasks: small, fast, and you can see the result straight away. */
export const STARTERS = [
  {
    id: 'game', icon: '🎮', title: 'Build a mini game', sub: 'A polished Snake game in one file, opened in your browser.', folder: 'sway-snake',
    prompt: 'Build a polished, good-looking Snake game in a single index.html in this folder (no build step, no libraries): smooth movement, score and best score, speed that rises as you eat, pause with Space, and a clean modern look. Then open it in my browser so I can play.',
  },
  {
    id: 'site', icon: '🌐', title: 'Make a personal website', sub: 'A one-page site with a modern design, ready to share.', folder: 'my-website',
    prompt: 'Create a modern, responsive one-page personal website in this folder (index.html and style.css, no build step) with a hero, an about section, a projects grid with three placeholder projects and a contact section. Use tasteful colours and smooth hover effects. Then open it in my browser.',
  },
  {
    id: 'tool', icon: '🧮', title: 'Make a handy tool', sub: 'A tip & bill splitter app that works offline.', folder: 'bill-splitter',
    prompt: 'Build a small, nice-looking bill splitter web app in a single index.html in this folder (no build step): enter the bill, tip percentage and number of people, see each share update live, and remember the last values. Then open it in my browser.',
  },
];

/** The model to start with after signing in: the strongest one from that provider, free ones first on GitHub. */
export function pickStarterModel(models, providerIds) {
  const mine = models.filter((m) => providerIds.includes(m.provider));
  if (!mine.length) return null;
  const free = mine.filter(isFree);
  return rankQuality(free.length && providerIds.includes('github-copilot') ? free : mine)[0] || null;
}

const signedIn = (auth, way) => [way.id, ...(way.alt || [])].some((id) => auth.some((a) => a.provider === id));

export class QuickStart {
  constructor(app) {
    this.app = app;
    this.el = null;
    this.poll = null;
  }

  get open() { return !!this.el?.isConnected; }

  async show() {
    if (this.open) return;
    this.el = h('section.connect-view.qs-view', { tabindex: '-1' }, this.body = h('div.cx-inner.qs-inner'));
    document.getElementById('main').append(this.el);
    this.el.focus();
    let auth = [];
    try { auth = await invoke('auth_status'); } catch { /* nothing yet */ }
    const ready = WAYS.filter((w) => signedIn(auth, w));
    // Reinstalled, or already signed in from terminal pi: straight to the first task.
    if (ready.length) return this.chooseTask(ready[0]);
    let models = [];
    try { models = await this.app.getModels(true, { all: true }); } catch { /* pi not running yet */ }
    if (models.length && auth.length) return this.chooseTask(null);
    this.chooseWay();
  }

  hero(title, sub) {
    return h('div.cx-hero.qs-hero', h('div.cx-logo', { html: ICONS.sway }), h('div', h('h1', title), h('p', sub)));
  }

  // ---------------------------------------------------------------- step 1: one sign-in
  chooseWay(waitingFor = null) {
    const cards = WAYS.map((w) => {
      const waiting = waitingFor?.id === w.id;
      return h('button.qs-way' + (waiting ? '.waiting' : ''), { on: { click: () => this.signIn(w) }, disabled: !!waitingFor && !waiting },
        h('div.qs-way-top', h('b', w.name), h('span.pill' + (w.badge === 'Free' ? '.ok' : '.neutral'), w.badge)),
        h('span.qs-way-sub', waiting ? 'Finish signing in in the window that opened. Sway carries on by itself.' : w.sub),
        waiting ? h('span.qs-wait', h('span.act-spin'), 'Waiting for the sign-in…') : h('span.qs-go', 'Sign in →'));
    });
    this.body.replaceChildren(
      this.hero('Welcome to Sway', 'One sign-in and you\'re coding. Pick whichever account you have; you can add more (and API keys or local models) later.'),
      h('div.qs-ways', ...cards),
      h('div.qs-more',
        h('button.cx-link', { on: { click: () => this.more() } }, 'More ways: API keys, gateways, local models →'),
        waitingFor ? h('button.cx-link', { on: { click: () => { this.stopPoll(); this.chooseWay(); } } }, 'Cancel') : null,
        h('span.spacer'),
        h('button.cx-link.qs-skip', { on: { click: () => this.finish() } }, 'Skip for now')));
  }

  signIn(way) {
    this.app.openTerminal(['auth', 'login', way.id], { handoff: false });
    this.chooseWay(way);
    this.stopPoll();
    const started = Date.now();
    this.poll = setInterval(async () => {
      if (!this.open || Date.now() - started > 15 * 60_000) { this.stopPoll(); return; }
      let auth = [];
      try { auth = await invoke('auth_status'); } catch { return; }
      if (!signedIn(auth, way)) return;
      this.stopPoll();
      this.body.replaceChildren(this.hero('Signed in', `Connected to ${way.name}. Loading its models…`), h('div.dr-wait', h('span.act-spin'), 'One moment…'));
      // pi reads credentials when it starts, so restart it to pick up the new account.
      try { await this.app.connect.reloadPi(); } catch { /* falls back to whatever is loaded */ }
      this.chooseTask(way);
    }, 2500);
  }

  stopPoll() { clearInterval(this.poll); this.poll = null; }

  // ---------------------------------------------------------------- step 2: the first task
  async chooseTask(way) {
    let models = [];
    try { models = await this.app.getModels(true, { all: true }); } catch { /* shown below */ }
    const ids = way ? [way.id, ...(way.alt || [])] : [...new Set(models.map((m) => m.provider))];
    const model = pickStarterModel(models, ids);
    if (model && keyOf(model) !== keyOf(this.app.state.model)) {
      try {
        const r = await this.app.pi.send({ type: 'set_model', provider: model.provider, modelId: model.id });
        this.app.homeKey = keyOf(model);
        this.app.setModelState(r || model);
      } catch { /* keep the current model */ }
    }
    const using = this.app.state.model || model;
    this.body.replaceChildren(...[
      this.hero(way ? `You're in with ${way.name}` : 'You\'re ready', 'Pick a first task and watch Sway build it. It takes about a minute, and you\'ll see every step.'),
      using ? h('div.qs-model', 'Model: ', h('b', using.name || using.id), isFree(using) ? h('span.pill.ok', 'Free') : null,
        h('span.qs-model-note', 'If it hits a limit, Sway switches to your next model by itself.')) : null,
      h('div.qs-tasks', ...STARTERS.map((s) => h('button.qs-task', { on: { click: () => this.runStarter(s) } },
        h('span.qs-task-ico', s.icon), h('b', s.title), h('span', s.sub)))),
      h('div.qs-more',
        h('button.cx-link', { on: { click: () => this.finish({ openFolder: true }) } }, 'Use my own project folder instead →'),
        h('span.spacer'),
        h('button.cx-link.qs-skip', { on: { click: () => this.finish() } }, 'Skip for now'))].filter(Boolean));
  }

  async runStarter(s) {
    let dir;
    try { dir = await invoke('quickstart_folder', { name: s.folder }); }
    catch (e) { toast(`Couldn't create a project folder: ${e}`, 'error'); return; }
    await this.finish({ quiet: true });
    try { await this.app.openFolder(dir); } catch (e) { toast(String(e), 'error'); return; }
    try { await this.app.sendPrompt(s.prompt); }
    catch (e) { toast(`Couldn't start the task: ${e.message || e}`, 'error'); this.app.composer?.setText?.(s.prompt); }
  }

  more() {
    this.stopPoll();
    this.el?.remove();
    this.el = null;
    this.app.connect.show({ firstRun: true });
  }

  async finish({ openFolder = false, quiet = false } = {}) {
    this.stopPoll();
    const patch = {};
    if (!this.app.settings.setupDone) patch.setupDone = true;
    // The full setup tour stays available with /setup; it no longer blocks the first run.
    if (!this.app.settings.onboarded) patch.onboarded = true;
    if (Object.keys(patch).length) await this.app.updateSettings(patch);
    this.el?.remove();
    this.el = null;
    this.app.modelsCache = null;
    this.app.renderModelChip?.();
    if (openFolder) return this.app.openFolder();
    if (!quiet) {
      this.app.composer?.focus();
      toast('Tip: /setup tours the rest of Sway (local brain, browser sign-ins, workflows) whenever you like.', 'info', { timeout: 7000 });
    }
  }
}
