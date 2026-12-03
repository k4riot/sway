// "Connect providers": the first-run screen (and Settings → Providers). Sign in with a subscription,
// paste API keys for common providers, add local models (Ollama, LM Studio, ...) or any custom
// OpenAI-compatible endpoint. Keys go to pi's auth.json; custom/local providers to models.json.

import { invoke } from './bridge.js';
import { h, ICONS, toast, confirmDialog, inputDialog, modal } from './ui.js';

/** API-key providers: pi provider id, display name, where to get a key, key prefix hint. */
const KEY_PROVIDERS = [
  { id: 'anthropic', name: 'Anthropic', sub: 'Claude models', url: 'https://console.anthropic.com/settings/keys', ph: 'sk-ant-…' },
  { id: 'openai', name: 'OpenAI', sub: 'GPT models', url: 'https://platform.openai.com/api-keys', ph: 'sk-…' },
  { id: 'google', name: 'Google Gemini', sub: 'Gemini models', url: 'https://aistudio.google.com/apikey', ph: 'AIza…' },
  { id: 'openrouter', name: 'OpenRouter', sub: 'Hundreds of models, one key', url: 'https://openrouter.ai/keys', ph: 'sk-or-…' },
  { id: 'xai', name: 'xAI', sub: 'Grok models', url: 'https://console.x.ai', ph: 'xai-…' },
  { id: 'groq', name: 'Groq', sub: 'Very fast open models', url: 'https://console.groq.com/keys', ph: 'gsk_…' },
  { id: 'mistral', name: 'Mistral', sub: 'Mistral and Codestral', url: 'https://console.mistral.ai/api-keys', ph: '' },
  { id: 'deepseek', name: 'DeepSeek', sub: 'DeepSeek models', url: 'https://platform.deepseek.com/api_keys', ph: 'sk-…' },
  { id: 'cerebras', name: 'Cerebras', sub: 'Fast inference', url: 'https://cloud.cerebras.ai', ph: 'csk-…' },
  { id: 'zai', name: 'Z.AI', sub: 'GLM coding plan', url: 'https://z.ai/manage-apikey/apikey-list', ph: '' },
  { id: 'huggingface', name: 'Hugging Face', sub: 'Inference providers', url: 'https://huggingface.co/settings/tokens', ph: 'hf_…' },
  { id: 'fireworks', name: 'Fireworks', sub: 'Open models', url: 'https://fireworks.ai/account/api-keys', ph: 'fw_…' },
  { id: 'opencode', name: 'OpenCode Zen', sub: 'Curated coding models', url: 'https://opencode.ai/auth', ph: '' },
  { id: 'vercel-ai-gateway', name: 'Vercel AI Gateway', sub: 'Many providers, one key', url: 'https://vercel.com/ai-gateway', ph: '' },
];

/** Subscription sign-ins handled by pi's own login flow. */
const SUBSCRIPTIONS = [
  { id: 'anthropic', name: 'Claude Pro / Max', sub: 'Use your Claude subscription' },
  { id: 'openai-codex', alt: ['openai'], name: 'ChatGPT Plus / Pro', sub: 'Use your ChatGPT subscription' },
  { id: 'github-copilot', name: 'GitHub Copilot', sub: 'Use your Copilot plan' },
];

/** OpenAI-compatible gateways: connecting loads their live model list with your key. */
const GATEWAYS = [
  { id: 'unleashedapi', name: 'UnleashedAPI', sub: 'Uncensored DeepSeek V4.1 Flash · free tier, no card (≈1,000 requests a day)', base: 'https://api.unleashedapi.com/v1', url: 'https://unleashedapi.com/get-started.html' },
  { id: 'magmarouter', name: 'MagmaRouter', sub: 'Uncensored & abliterated open models · pay as you go', base: 'https://api.magmarouter.com/v1', url: 'https://docs.magmarouter.com/keys/' },
  { id: 'outrun', name: 'Outrun', sub: 'Claude, GPT, Gemini, Grok and open models · prepaid', base: 'https://api.outrun.to/v1', url: 'https://outrun.to/api-keys' },
];

/**
 * The best uncensored local model for a PC, by video memory (then RAM). Mixture-of-experts picks
 * only run a few billion parameters per token, so they're fast and light for how smart they are.
 */
export function recommendLocal(hw) {
  const v = hw?.vramGb || 0;
  const ram = hw?.ramGb || 0;
  // pi's own instructions and tools take ~20-25K tokens, so every pick gets at least 32K of context
  // (with Ollama's lighter q8 memory cache) or it would run out of room before it can answer.
  if (v >= 22) return { tag: 'huihui_ai/Qwen3.6-abliterated:35b', name: 'Qwen 3.6 35B-A3B Abliterated', size: '24 GB', ctx: 65536, why: 'The smartest uncensored model that fits: strong coding, tools and reasoning, and only 3B parameters active per token, so it stays fast.' };
  if (v >= 15) return { tag: 'huihui_ai/gemma-4-abliterated:26b-qat', name: 'Gemma 4 26B-A4B Abliterated (QAT)', size: '18 GB', ctx: 49152, why: 'Mixture-of-experts with 4B active per token: near-30B quality at small-model speed, quantization-aware so it loses little at 4-bit.' };
  if (v >= 10) return { tag: 'huihui_ai/gemma-4-abliterated:latest', name: 'Gemma 4 12B Abliterated', size: '9.6 GB', ctx: 49152, why: 'Fits fully in your video memory for full speed, with a 128K-capable context and image input.' };
  // 9B models are 6.4-6.6 GB, so they only run fully on the GPU from 8 GB of video memory up.
  if (v >= 8) return { tag: 'huihui_ai/qwen3.5-abliterated:9b-OmniCoder', name: 'Qwen 3.5 9B OmniCoder Abliterated', size: '6.4 GB', ctx: 32768, why: 'A coding-tuned 9B that runs entirely on your GPU, with tool calling for agent work.' };
  if (v >= 5) return { tag: 'huihui_ai/qwen3.5-abliterated:4b-Claude', name: 'Qwen 3.5 4B Claude-Opus Abliterated', size: '3.4 GB', ctx: 40960, why: 'Fits entirely in your video memory with room for a long context, so it is the fastest and lightest option, and its Claude Opus distillation makes it reason well above a plain 4B. (A 9B would not fit in your GPU and would run much slower.)' };
  if (ram >= 16) return { tag: 'huihui_ai/qwen3.5-abliterated:4b', name: 'Qwen 3.5 4B Abliterated', size: '≈3 GB', ctx: 32768, why: 'Runs on the processor without a big GPU and stays responsive.' };
  return { tag: 'huihui_ai/qwen3.5-abliterated:2b', name: 'Qwen 3.5 2B Abliterated', size: '≈2 GB', ctx: 32768, why: 'Small enough to run on this PC without slowing it down.' };
}

/** The context window Sway now gives a local model it set up (older setups got less). */
export function localCtxFor(tag) {
  const tiers = [[22, 32], [15, 32], [10, 32], [8, 32], [5, 16], [0, 16], [0, 0]].map(([vramGb, ramGb]) => recommendLocal({ vramGb, ramGb }));
  return tiers.find((r) => r.tag === tag)?.ctx || 32768;
}

/**
 * Older local setups had too small a context window: pi's instructions filled it and answers
 * stopped after a few hundred tokens ("hit the output token limit"). Re-create sway-local with
 * the bigger window (no download) and tell pi.
 */
export async function tuneLocal(app) {
  const cur = app.settings.localFallback;
  if (!cur?.tag) return;
  const want = localCtxFor(cur.tag);
  if ((cur.ctx || 0) >= want) return;
  try { await invoke('local_model_tune', { model: cur.tag, ctx: want }); } catch { return; }
  let baseUrl = 'http://localhost:11434/v1';
  try { baseUrl = (await invoke('probe_local_models')).find((s) => s.id === 'ollama')?.baseUrl || baseUrl; } catch { /* default */ }
  try {
    await invoke('models_config_add', {
      provider: { id: 'ollama', name: 'Ollama', baseUrl, api: 'openai-completions', apiKey: 'ollama' },
      model: { id: 'sway-local', name: `${cur.name} (local, unlimited)`, input: ['text'], contextWindow: want, maxTokens: 8192, reasoning: false, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
    });
  } catch { return; }
  await app.updateSettings({ localFallback: { ...cur, ctx: want } });
  if (!app.state.isStreaming) await app.connect.reloadPi();
  toast(`Your local model now has a ${Math.round(want / 1024)}K context window, so long tasks no longer get cut off.`, 'success', { timeout: 6000 });
}

export const LOCAL_FALLBACK = 'ollama/sway-local';

const API_TYPES = [
  ['openai-completions', 'OpenAI-compatible (chat completions)'],
  ['openai-responses', 'OpenAI Responses API'],
  ['anthropic-messages', 'Anthropic Messages API'],
  ['google-generative-ai', 'Google Generative AI'],
];

export class ConnectView {
  constructor(app) {
    this.app = app;
    this.el = null;
    this.auth = [];
    this.changed = false;
  }

  get open() { return !!this.el?.isConnected; }

  /** firstRun: shown automatically after install, with "Continue" instead of "Done". */
  async show({ firstRun = false } = {}) {
    if (this.open) return;
    this.firstRun = firstRun;
    this.app.brain?.close();
    this.app.graph?.close();
    this.app.launcher?.close();
    this.subGrid = h('div.cx-grid.subs');
    this.keyGrid = h('div.cx-grid');
    this.gwGrid = h('div.cx-grid');
    this.localBox = h('div.cx-local');
    this.el = h('section.connect-view', { tabindex: '-1' },
      h('div.cx-inner',
        h('div.cx-hero',
          h('div.cx-logo', { html: ICONS.sway }),
          h('div',
            h('h1', firstRun ? 'Welcome to Sway' : 'Providers & API keys'),
            h('p', 'Connect the AI providers you use. Add as many as you like: Sway picks the right model and fails over between them automatically. Keys stay on this PC.'))),
        this.section('Sign in with a subscription', 'No API key needed. Opens a short sign-in in a terminal window.', this.subGrid),
        this.section('API keys', 'Paste a key and press Save. Get one from the provider with the ↗ link.', this.keyGrid),
        this.section('Gateways', 'One key, a whole catalogue. Sway loads every model the gateway offers for your key.', this.gwGrid),
        this.section('Local models', 'Free and private: models running on your own machine.', h('div', this.recBox = h('div.cx-rec'), this.localBox)),
        this.section('Custom provider', 'Any OpenAI-compatible endpoint: a company proxy, a self-hosted server, or a provider not listed above.', this.customForm()),
        h('div.cx-foot',
          h('span.cx-note', h('span', { html: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>' }), 'Keys are saved in pi\'s auth.json in your user folder and only sent to that provider.'),
          h('span.spacer'),
          firstRun ? h('button.btn', { on: { click: () => this.finish() } }, 'Skip for now') : null,
          h('button.btn.primary.cx-go', { on: { click: () => this.finish() } }, firstRun ? 'Continue to Sway' : 'Done'))));
    this.el.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !this.firstRun) this.finish(); });
    document.getElementById('main').append(this.el);
    this.el.focus();
    await this.refresh();
    this.scanLocal();
    this.renderRec();
  }

  // ---------------------------------------------------------------- unlimited local fallback
  async renderRec(waiting = false) {
    const box = this.recBox;
    if (!box) return;
    if (!this.hw) {
      box.replaceChildren(h('div.cx-muted', 'Checking this PC\'s graphics card and memory…'));
      try { this.hw = await invoke('hardware_info'); } catch { this.hw = {}; }
    }
    const hw = this.hw;
    const rec = recommendLocal(hw);
    const cur = this.app.settings.localFallback;
    const active = cur && (this.app.modelsCache?.all || []).some((m) => `${m.provider}/${m.id}` === LOCAL_FALLBACK);
    const specs = [hw.gpu ? `${hw.gpu}${hw.vramGb ? ` · ${hw.vramGb} GB video memory` : ''}` : 'No dedicated graphics card found', hw.ramGb ? `${hw.ramGb} GB RAM` : ''].filter(Boolean).join(' · ');
    const head = h('div.cx-rec-head',
      h('div.cx-rec-ico', { html: '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h4v4H7zM15 10h2M15 14h2"/></svg>' }),
      h('div', h('div.cx-rec-title', active ? (this.app.brainCfg().on ? 'Local brain is on' : 'Unlimited fallback is on') : 'Never run out: an unlimited model on your PC'), h('div.cx-sub', specs)),
      active ? h('span.pill.ok', this.app.brainCfg().on ? 'Brain' : 'Active') : null);
    const model = h('div.cx-rec-model',
      h('div', h('b', active ? cur.name : rec.name), h('span.cx-muted', ` · ${active ? 'running locally' : rec.size + ' download'} · uncensored · free forever`)),
      h('div.cx-sub', active ? (this.app.brainCfg().on
        ? 'It reads each task, hands it to the best of your models (subscriptions first), switches on errors and limits, and checks the result. If everything else is out, it does the work itself.'
        : 'When every account and model is out of quota or credit, Sway finishes the task on this model. Or make it the brain: it picks the best of your models for each task and checks the work.') : rec.why));
    let actions;
    if (active) {
      const brainOn = this.app.brainCfg().on;
      actions = h('div.cx-actions',
        h('button.btn.sm' + (brainOn ? '' : '.primary'), { title: 'The local model picks the best of your models for each task, hands the work over and checks the result', on: { click: async () => { await this.app.updateSettings({ localBrain: { ...this.app.brainCfg(), on: !brainOn, model: LOCAL_FALLBACK } }); this.app.renderRoutingButton(); this.app.renderModelChip(); this.app.live?.render(); this.renderRec(); toast(brainOn ? 'Local brain off' : 'Local brain on: it now picks the model for every task', 'success', { timeout: 3500 }); } } }, brainOn ? 'Turn off the brain' : 'Make it the brain'),
        h('button.btn.sm', { on: { click: () => this.setupLocal(rec) } }, rec.tag === cur.tag ? 'Reinstall' : `Switch to ${rec.name}`));
    } else if (waiting) {
      actions = h('div.cx-actions',
        h('span.cx-muted', 'Downloading in the console window. When it says Done: '),
        h('button.btn.sm.primary', { on: { click: () => this.finishLocal(rec) } }, 'Check again'));
    } else {
      actions = h('div.cx-actions', h('button.btn.sm.primary', { on: { click: () => this.setupLocal(rec) } }, hw.ollama ? `Download ${rec.name}` : 'Install Ollama and the model'));
    }
    box.replaceChildren(h('div.cx-card.cx-rec-card' + (active ? '.on' : ''), head, model, actions));
  }

  async setupLocal(rec) {
    try {
      await invoke('local_model_setup', { model: rec.tag, ctx: rec.ctx });
      toast('Setting up your local model in a console window. It can take a few minutes to download.', 'info', { timeout: 8000 });
      this.renderRec(true);
    } catch (e) { toast(String(e), 'error'); }
  }

  /** After the download: register sway-local with pi and make it the last stop of failover. */
  async finishLocal(rec) {
    let servers = [];
    try { servers = await invoke('probe_local_models'); } catch { /* ignore */ }
    const ollama = servers.find((s) => s.id === 'ollama' && s.running);
    if (!ollama) { toast('Ollama isn\'t running yet. Start Ollama (or wait for the console to finish), then Check again.', 'warning', { timeout: 7000 }); return; }
    if (!ollama.models.some((m) => m === 'sway-local' || m.startsWith('sway-local:'))) { toast('The model isn\'t ready yet. Wait for "Done" in the console window.', 'warning'); return; }
    try {
      await invoke('models_config_add', {
        provider: { id: 'ollama', name: 'Ollama', baseUrl: ollama.baseUrl, api: 'openai-completions', apiKey: 'ollama' },
        model: { id: 'sway-local', name: `${rec.name} (local, unlimited)`, input: ['text'], contextWindow: rec.ctx, maxTokens: 8192, reasoning: false, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
      });
      await this.app.updateSettings({ localFallback: { tag: rec.tag, name: rec.name, ctx: rec.ctx } });
      this.changed = true;
      await this.reloadPi();
      await this.refresh();
      this.renderRec();
      toast(`${rec.name} is your unlimited fallback. Sway uses it whenever everything else is out.`, 'success', { timeout: 6000 });
    } catch (e) { toast(`Couldn't add the model: ${e}`, 'error'); }
  }

  section(title, help, body) {
    return h('div.cx-sec', h('div.cx-sec-head', h('h2', title), h('p', help)), body);
  }

  async refresh() {
    try { this.auth = await invoke('auth_status'); } catch { this.auth = []; }
    let models = [];
    try { models = await this.app.getModels(true, { all: true }); } catch { /* pi not running */ }
    this.counts = new Map();
    for (const m of models) this.counts.set(m.provider, (this.counts.get(m.provider) || 0) + 1);
    await this.app.refreshAccounts();
    this.renderSubs();
    this.renderKeys();
    this.renderGateways();
  }

  /** "2 accounts" button that opens the account manager (shown once a provider is set up). */
  accountsBtn(provider, name, kind) {
    const n = this.app.accountsFor(provider).length;
    if (!this.entry(provider) && !n) return null;
    return h('button.btn.sm.cx-acct', { title: 'Several accounts: Sway switches to the next one when one hits a limit', on: { click: () => manageAccounts(this.app, { provider, name, kind }).then(() => this.refresh()) } },
      h('span', { html: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.2"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><path d="M16 5.2a3 3 0 0 1 0 5.6M17.5 19a5.5 5.5 0 0 0-2.4-4.5"/></svg>' }),
      n > 1 ? `${n} accounts` : 'Accounts');
  }

  /** Built-in gateways plus the ones you added (any OpenAI-compatible address). */
  gateways() {
    const mine = (this.app.settings.customGateways || []).filter((g) => g && g.id && g.base && !GATEWAYS.some((b) => b.id === g.id));
    return [...GATEWAYS, ...mine.map((g) => ({ ...g, sub: g.base.replace(/^https:\/\//, ''), custom: true }))];
  }

  renderGateways() {
    this.gwGrid.replaceChildren(...this.gateways().map((g) => {
      const e = this.entry(g.id);
      const n = this.counts?.get(g.id) || 0;
      const input = h('input', { type: 'password', placeholder: e?.hint ? `Saved key ${e.hint} · paste to replace` : 'Paste API key', spellcheck: 'false', autocomplete: 'off' });
      const go = h('button.btn.sm.primary', { on: { click: () => this.connectGateway(g, input, go) } }, e ? 'Update' : 'Connect');
      input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go.click(); });
      return h('div.cx-card' + (e || n ? '.on' : ''),
        h('div.cx-card-head',
          h('div', h('div.cx-name', g.name, h('button.cx-link', { title: `Get a ${g.name} API key`, on: { click: () => invoke('open_url', { url: g.url }).catch(() => {}) } }, '↗')), h('div.cx-sub', g.sub)),
          e || n ? h('span.pill.ok', n ? `${n} models` : 'Key saved') : h('span.pill.neutral', 'Not connected')),
        h('div.cx-row', input, go),
        e ? h('div.cx-actions.cx-mini',
          h('button.btn.sm', { on: { click: (ev) => this.refreshGateway(g, ev.currentTarget) } }, 'Refresh models'),
          this.accountsBtn(g.id, g.name, 'api_key')) : null,
        g.custom && !e ? h('div.cx-actions.cx-mini', h('button.cx-link.inline', { on: { click: () => this.removeGateway(g) } }, 'Remove')) : null);
    }), this.addGatewayCard());
  }

  /** "Any gateway": name + OpenAI-compatible address + key; models are loaded live like the others. */
  addGatewayCard() {
    this.gwName = h('input', { type: 'text', placeholder: 'Name, e.g. Routeva', spellcheck: 'false' });
    this.gwUrl = h('input', { type: 'text', placeholder: 'https://api.example.com/v1', spellcheck: 'false' });
    this.gwKey = h('input', { type: 'password', placeholder: 'Paste API key', spellcheck: 'false', autocomplete: 'off' });
    const go = h('button.btn.sm.primary', { on: { click: async () => {
      const name = this.gwName.value.trim();
      let base = this.gwUrl.value.trim().replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/, '');
      const id = name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
      if (!name || !id) { this.gwName.focus(); return; }
      if (!/^https:\/\//i.test(base)) { toast('The address must start with https://', 'warning'); this.gwUrl.focus(); return; }
      if (!this.gwKey.value.trim()) { this.gwKey.focus(); return; }
      const g = { id, name, base };
      const ok = await this.connectGateway(g, this.gwKey, go);
      if (ok) {
        const list = (this.app.settings.customGateways || []).filter((x) => x.id !== id);
        await this.app.updateSettings({ customGateways: [...list, g] });
        this.renderGateways();
      }
    } } }, 'Connect');
    this.gwKey.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go.click(); });
    return h('div.cx-card.cx-add-gw',
      h('div.cx-card-head', h('div', h('div.cx-name', 'Add any gateway'), h('div.cx-sub', 'Any OpenAI-compatible service: Sway loads its model list with your key'))),
      h('div.cx-row', this.gwName, this.gwUrl),
      h('div.cx-row', this.gwKey, go));
  }

  /** Opens the Add-any-gateway card with name and address filled, ready for the key. */
  async prefillGateway(name, base) {
    if (!this.open) await this.show();
    if (!this.gwName) return;
    this.gwName.value = name;
    this.gwUrl.value = base;
    this.gwKey.closest('.cx-card').scrollIntoView({ block: 'center' });
    this.gwKey.focus();
  }

  async removeGateway(g) {
    await this.app.updateSettings({ customGateways: (this.app.settings.customGateways || []).filter((x) => x.id !== g.id) });
    this.renderGateways();
  }

  async connectGateway(g, input, btn) {
    const key = input.value.trim();
    if (!key) { input.focus(); return; }
    btn.disabled = true;
    btn.textContent = 'Loading models…';
    try {
      const r = await invoke('gateway_connect', { id: g.id, name: g.name, baseUrl: g.base, key });
      input.value = '';
      this.changed = true;
      await this.reloadPi();
      await this.refresh();
      toast(`${g.name} connected: ${r.models} models.`, 'success');
      return true;
    } catch (e) {
      toast(String(e), 'error');
      return false;
    } finally {
      btn.disabled = false;
      if (btn.isConnected) btn.textContent = this.entry(g.id) ? 'Update' : 'Connect';
    }
  }

  async refreshGateway(g, btn) {
    btn.disabled = true;
    btn.textContent = 'Refreshing…';
    try {
      const r = await invoke('gateway_refresh', { id: g.id, name: g.name, baseUrl: g.base });
      await this.reloadPi();
      await this.refresh();
      toast(`${g.name}: ${r.models} models.`, 'success');
    } catch (e) { toast(String(e), 'error'); btn.disabled = false; btn.textContent = 'Refresh models'; }
  }

  entry(id) { return this.auth.find((a) => a.provider === id); }

  pill(id) {
    const e = this.entry(id);
    const n = this.counts?.get(id) || 0;
    if (e || n) return h('span.pill.ok', e?.kind === 'oauth' ? 'Signed in' : n ? `Connected · ${n} model${n === 1 ? '' : 's'}` : 'Key saved');
    return h('span.pill.neutral', 'Not connected');
  }

  renderSubs() {
    this.subGrid.replaceChildren(...SUBSCRIPTIONS.map((s) => {
      const on = [s.id, ...(s.alt || [])].some((id) => this.entry(id)?.kind === 'oauth');
      return h('div.cx-card' + (on ? '.on' : ''),
        h('div.cx-card-head', h('div', h('div.cx-name', s.name), h('div.cx-sub', s.sub)), on ? h('span.pill.ok', 'Signed in') : null),
        h('div.cx-actions',
          h('button.btn.sm' + (on ? '' : '.primary'), {
            on: {
              click: () => {
                this.changed = true;
                this.app.openTerminal(['auth', 'login', s.id], { handoff: false });
                toast('Finish signing in in the terminal window, then click Refresh here.', 'info', { timeout: 7000 });
              },
            },
          }, on ? 'Sign in again' : 'Sign in'),
          h('button.btn.sm', { on: { click: () => this.recheck() } }, 'Refresh'),
          on ? this.accountsBtn([s.id, ...(s.alt || [])].find((id) => this.entry(id)?.kind === 'oauth'), s.name, 'oauth') : null));
    }));
  }

  renderKeys() {
    this.keyGrid.replaceChildren(...KEY_PROVIDERS.map((p) => {
      const e = this.entry(p.id);
      const input = h('input', { type: 'password', placeholder: e?.hint ? `Saved key ${e.hint}` : (p.ph || 'Paste API key'), spellcheck: 'false', autocomplete: 'off' });
      const save = h('button.btn.sm.primary', { on: { click: () => this.saveKey(p, input, save) } }, 'Save');
      input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') save.click(); });
      return h('div.cx-card' + (e || this.counts?.get(p.id) ? '.on' : ''),
        h('div.cx-card-head',
          h('div', h('div.cx-name', p.name, h('button.cx-link', { title: `Get a ${p.name} API key`, on: { click: () => invoke('open_url', { url: p.url }).catch(() => {}) } }, '↗')), h('div.cx-sub', p.sub)),
          this.pill(p.id)),
        h('div.cx-row', input, save,
          e?.kind === 'api_key' ? h('button.icon-btn.cx-del', { title: 'Remove this key', html: ICONS.trash, on: { click: () => this.removeKey(p) } }) : null),
        e?.kind === 'api_key' ? h('div.cx-actions.cx-mini', this.accountsBtn(p.id, p.name, 'api_key')) : null);
    }));
  }

  async saveKey(p, input, btn) {
    const key = input.value.trim();
    if (!key) { input.focus(); return; }
    btn.disabled = true;
    btn.textContent = 'Saving…';
    try {
      await invoke('auth_set_key', { provider: p.id, key });
      input.value = '';
      this.changed = true;
      await this.reloadPi();
      await this.refresh();
      const n = this.counts.get(p.id) || 0;
      if (n) toast(`${p.name} connected: ${n} model${n === 1 ? '' : 's'} available.`, 'success');
      else toast(`${p.name} key saved, but pi didn't list any ${p.name} models yet. Double-check the key.`, 'warning', { timeout: 8000 });
    } catch (e) {
      toast(String(e), 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save';
    }
  }

  async removeKey(p) {
    if (!(await confirmDialog({ title: `Remove the ${p.name} key?`, message: 'pi will stop using this provider until you add a key again.', okLabel: 'Remove', danger: true }))) return;
    try { await invoke('auth_remove', { provider: p.id }); this.changed = true; await this.reloadPi(); await this.refresh(); } catch (e) { toast(String(e), 'error'); }
  }

  async recheck() {
    await this.reloadPi();
    await this.refresh();
  }

  /** Restart pi so it picks up new credentials and models. */
  async reloadPi() {
    if (this.app.state.isStreaming) return;
    await this.app.restart({ cwd: this.app.state.cwd, session: this.app.state.sessionFile, resumeLatest: !this.app.state.sessionFile });
    this.app.modelsCache = null;
  }

  // ---------------------------------------------------------------- local models
  async scanLocal() {
    this.localBox.replaceChildren(h('div.cx-muted', 'Looking for Ollama, LM Studio, llama.cpp, vLLM and Jan on this PC…'));
    let servers = [];
    try { servers = await invoke('probe_local_models'); } catch { /* ignore */ }
    const running = servers.filter((s) => s.running);
    const rescan = h('button.btn.sm', { on: { click: () => this.scanLocal() } }, 'Scan again');
    if (!running.length) {
      this.localBox.replaceChildren(h('div.cx-empty',
        h('div', h('b', 'No local model server found.'), ' Install ', h('button.cx-link.inline', { on: { click: () => invoke('open_url', { url: 'https://ollama.com/download' }) } }, 'Ollama'),
          ' or ', h('button.cx-link.inline', { on: { click: () => invoke('open_url', { url: 'https://lmstudio.ai' }) } }, 'LM Studio'),
          ', start it, then scan again. Ollama listens on port 11434, LM Studio on 1234.'),
        rescan));
      return;
    }
    const picks = new Map();
    const blocks = running.map((s) => {
      const list = s.models.length
        ? h('div.cx-models', s.models.map((id) => {
          const cb = h('input', { type: 'checkbox' });
          cb.addEventListener('change', () => { const k = `${s.id}\u0000${id}`; if (cb.checked) picks.set(k, { s, id }); else picks.delete(k); add.disabled = !picks.size; });
          return h('label.cx-model', cb, h('span', id));
        }))
        : h('div.cx-muted', 'Running, but no models downloaded yet (for Ollama: ollama pull qwen2.5-coder).');
      return h('div.cx-server', h('div.cx-server-head', h('span.dot.ok'), h('b', s.name), h('code', s.baseUrl)), list);
    });
    const add = h('button.btn.sm.primary', { disabled: true, on: { click: () => this.addLocal([...picks.values()]) } }, 'Add selected models');
    this.localBox.replaceChildren(...blocks, h('div.cx-actions', add, rescan));
  }

  async addLocal(items) {
    try {
      for (const { s, id } of items) {
        await invoke('models_config_add', {
          provider: { id: s.id, name: s.name, baseUrl: s.baseUrl, api: 'openai-completions', apiKey: s.id },
          model: { id, name: `${id} (${s.name})`, input: ['text'], contextWindow: 32768, maxTokens: 8192, reasoning: false, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
        });
      }
      this.changed = true;
      await this.reloadPi();
      await this.refresh();
      toast(`Added ${items.length} local model${items.length === 1 ? '' : 's'}. They're free, so they show up in every picker.`, 'success');
    } catch (e) { toast(`Couldn't add: ${e}`, 'error'); }
  }

  // ---------------------------------------------------------------- custom provider
  customForm() {
    const f = (label, el, help) => h('div.field', h('label', label), el, help ? h('div.help', help) : null);
    const name = h('input', { type: 'text', placeholder: 'e.g. my-proxy', spellcheck: 'false' });
    const url = h('input', { type: 'text', placeholder: 'https://api.example.com/v1', spellcheck: 'false' });
    const api = h('select', API_TYPES.map(([v, l]) => h('option', { value: v }, l)));
    const key = h('input', { type: 'password', placeholder: 'API key (leave empty if not needed)', autocomplete: 'off' });
    const models = h('input', { type: 'text', placeholder: 'model-a, model-b', spellcheck: 'false' });
    const ctx = h('input', { type: 'number', value: '128000', min: '1024' });
    const add = h('button.btn.sm.primary', {
      on: {
        click: async () => {
          const id = name.value.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
          const ids = models.value.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
          if (!id) { toast('Give the provider a name.', 'warning'); name.focus(); return; }
          if (!/^https?:\/\//i.test(url.value.trim())) { toast('The base URL must start with http:// or https://', 'warning'); url.focus(); return; }
          if (!ids.length) { toast('Add at least one model id.', 'warning'); models.focus(); return; }
          try {
            for (const mid of ids) {
              await invoke('models_config_add', {
                provider: { id, name: name.value.trim(), baseUrl: url.value.trim(), api: api.value, apiKey: key.value.trim() || 'none' },
                model: { id: mid, name: mid, input: ['text'], contextWindow: Math.max(1024, parseInt(ctx.value, 10) || 128000), maxTokens: 16384 },
              });
            }
            this.changed = true;
            for (const el of [name, url, key, models]) el.value = '';
            await this.reloadPi();
            await this.refresh();
            toast(`Added ${id} with ${ids.length} model${ids.length === 1 ? '' : 's'}.`, 'success');
          } catch (e) { toast(`Couldn't add: ${e}`, 'error'); }
        },
      },
    }, 'Add provider');
    return h('div.cx-custom',
      h('div.cx-form',
        f('Name', name), f('Base URL', url), f('API type', api), f('API key', key, 'Stored in pi\'s models.json.'),
        f('Model ids', models, 'Comma-separated, exactly as the endpoint names them.'), f('Context window', ctx)),
      h('div.cx-actions', add));
  }

  async finish() {
    if (!this.app.settings.setupDone) await this.app.updateSettings({ setupDone: true });
    this.el?.remove();
    this.el = null;
    if (this.changed) this.app.modelsCache = null;
    this.app.renderModelChip?.();
    this.app.composer?.focus();
    // Straight on to the guided setup the first time.
    if (!this.app.settings.onboarded && !this.app.isPrivate) import('./setup.js').then((m) => m.openSetup(this.app)).catch(() => {});
  }
}

// ------------------------------------------------------------------ accounts manager

const ago = (ms) => {
  if (!ms) return '';
  const d = Math.round((Date.now() - ms) / 86400000);
  return d < 1 ? 'added today' : `added ${d} day${d === 1 ? '' : 's'} ago`;
};

/**
 * Several accounts for one provider. The one in use is what pi has in auth.json; when it hits a
 * rate limit, a daily quota or runs out of credit, Sway switches to the next account and carries on.
 * kind: 'oauth' (subscription sign-in) or 'api_key'.
 */
export function manageAccounts(app, { provider, name, kind }) {
  return new Promise((resolve) => {
    const list = h('div.ac-list');
    const addBox = h('div.ac-add');
    const modeBox = h('div.ac-mode');
    const renderMode = () => {
      const rot = { ...(app.settings.accountRotation || {}) };
      const cur = rot[provider] === 'cycle' ? 'cycle' : 'failover';
      const opt = (id, title, sub) => h('button.ac-opt' + (cur === id ? '.on' : ''), { type: 'button', on: { click: async () => {
        rot[provider] = id;
        await app.updateSettings({ accountRotation: rot });
        renderMode();
      } } }, h('b', title), h('span', sub));
      modeBox.replaceChildren(
        opt('failover', 'Switch on limits', 'Stay on one account; move to the next when it hits a limit or runs out'),
        opt('cycle', 'Auto-cycle', 'Take turns: each new prompt uses the next account, spreading usage evenly'));
    };
    let waiting = false;
    const render = async () => {
      await app.refreshAccounts();
      const accts = app.accountsFor(provider);
      list.replaceChildren(...(accts.length ? accts : [{ id: '', label: 'Current account', hint: '', active: true, kind }]).map((a) => {
        const benched = a.id ? app.router.cooldownLeft(`acct:${provider}:${a.id}`) : 0;
        const status = a.active ? h('span.pill.ok', 'In use') : benched ? h('span.pill.warn', `Limit · back ${benched > 90 * 60e3 ? 'at ' + new Date(Date.now() + benched).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'in ~' + Math.max(1, Math.round(benched / 60000)) + 'm'}`) : h('span.pill.neutral', 'Standby');
        return h('div.ac-row' + (a.active ? '.on' : ''),
          h('div.ac-ico', { html: a.kind === 'oauth' ? '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>' : '<svg viewBox="0 0 24 24"><circle cx="8" cy="15" r="4"/><path d="m11 12 8-8M16 7l2 2M14 9l2 2"/></svg>' }),
          h('div.ac-main', h('div.ac-label', a.label), h('div.ac-sub', [a.hint, a.kind === 'oauth' ? 'subscription' : 'API key', ago(a.addedMs)].filter(Boolean).join(' · '))),
          status,
          a.id && !a.active ? h('button.btn.sm', { on: { click: async () => {
            try { const label = await invoke('accounts_activate', { provider, id: a.id }); app.router.clearCooldown(`acct:${provider}:${a.id}`); app.clearProviderCooldowns(provider); toast(`${name}: now using ${label}.`, 'success'); render(); } catch (e) { toast(String(e), 'error'); }
          } } }, 'Use') : null,
          a.id ? h('button.icon-btn', { title: 'Rename', html: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>', on: { click: async () => {
            const v = await inputDialog({ title: 'Rename account', value: a.label, placeholder: 'Work, Personal, Team…', okLabel: 'Rename' });
            if (v?.trim()) { await invoke('accounts_rename', { provider, id: a.id, label: v.trim() }).catch((e) => toast(String(e), 'error')); render(); }
          } } }) : null,
          a.id && accts.length > 1 ? h('button.icon-btn', { title: 'Remove this account', html: ICONS.trash, on: { click: async () => {
            if (!(await confirmDialog({ title: `Remove ${a.label}?`, message: a.active ? 'Sway switches to another saved account.' : 'Its saved sign-in or key is deleted from Sway.', okLabel: 'Remove', danger: true }))) return;
            await invoke('accounts_remove', { provider, id: a.id }).catch((e) => toast(String(e), 'error'));
            render();
          } } }) : null);
      }));
      renderAdd();
      renderMode();
    };
    const keyAdder = (title) => {
      const label = h('input', { type: 'text', placeholder: 'Name (optional)', spellcheck: 'false', style: { maxWidth: '150px' } });
      const key = h('input', { type: 'password', placeholder: 'Paste another API key', spellcheck: 'false', autocomplete: 'off' });
      const add = h('button.btn.sm.primary', { on: { click: async () => {
        if (!key.value.trim()) { key.focus(); return; }
        try { await invoke('accounts_add_key', { provider, label: label.value, key: key.value }); toast('API key added as an account.', 'success'); render(); } catch (e) { toast(String(e), 'error'); }
      } } }, 'Add key');
      key.addEventListener('keydown', (e) => { if (e.key === 'Enter') add.click(); });
      return [h('div.ac-add-title', title), h('div.cx-row', label, key, add)];
    };
    const renderAdd = () => {
      if (kind === 'api_key') {
        addBox.replaceChildren(...keyAdder('Add another API key'));
        return;
      }
      if (false) {
        const label = h('input', { type: 'text', placeholder: 'Name (optional)', spellcheck: 'false', style: { maxWidth: '150px' } });
        const key = h('input', { type: 'password', placeholder: 'Paste another API key', spellcheck: 'false', autocomplete: 'off' });
        const add = h('button.btn.sm.primary', { on: { click: async () => {
          if (!key.value.trim()) { key.focus(); return; }
          try { await invoke('accounts_add_key', { provider, label: label.value, key: key.value }); toast('Account added.', 'success'); render(); } catch (e) { toast(String(e), 'error'); }
        } } }, 'Add account');
        key.addEventListener('keydown', (e) => { if (e.key === 'Enter') add.click(); });
        addBox.replaceChildren(h('div.ac-add-title', 'Add another account'), h('div.cx-row', label, key, add));
      } else if (!waiting) {
        addBox.replaceChildren(h('div.ac-add-title', 'Add another account'),
          h('p.ac-help', 'Sign in with a different account in the terminal window that opens. Your current account stays saved here.'),
          h('button.btn.sm.primary', { on: { click: async () => {
            try { await invoke('accounts_begin_add', { provider }); } catch (e) { toast(String(e), 'error'); return; }
            waiting = true;
            app.openTerminal(['auth', 'login', provider], { handoff: false });
            renderAdd();
          } } }, `Sign in with another ${name} account`),
          h('div.ac-or', 'or'),
          ...keyAdder('Add an API key for this provider'));
      } else {
        addBox.replaceChildren(h('div.ac-add-title', 'Waiting for the sign-in…'),
          h('p.ac-help', 'Finish signing in with the other account in the terminal window (use a private browser window if it signs you in automatically), then press Done.'),
          h('div.cx-actions',
            h('button.btn.sm.primary', { on: { click: async () => {
              const added = await invoke('accounts_end_add', { provider }).catch((e) => { toast(String(e), 'error'); return false; });
              waiting = false;
              toast(added ? 'Account added and now in use.' : 'That was an account Sway already had. Try a private browser window.', added ? 'success' : 'warning', { timeout: 6000 });
              render();
            } } }, "Done, I've signed in"),
            h('button.btn.sm', { on: { click: async () => { await invoke('accounts_end_add', { provider }).catch(() => {}); waiting = false; render(); } } }, 'Cancel')));
      }
    };
    const m = modal({
      title: `${name} accounts`,
      subtitle: 'Accounts and API keys for this provider. If the one in use hits a rate limit, a daily quota or runs out of credit, Sway switches to the next and continues the same task.',
      body: h('div.modal-body.ac-body', modeBox, list, addBox),
      footer: [h('button.btn.primary', { on: { click: () => m.close() } }, 'Done')],
      onClose: async () => { if (waiting) await invoke('accounts_end_add', { provider }).catch(() => {}); resolve(); },
    });
    render();
  });
}
