// "Connect providers": the first-run screen (and Settings → Providers). Sign in with a subscription,
// paste API keys for common providers, add local models (Ollama, LM Studio, ...) or any custom
// OpenAI-compatible endpoint. Keys go to pi's auth.json; custom/local providers to models.json.

import { invoke } from './bridge.js';
import { h, ICONS, toast, confirmDialog } from './ui.js';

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
        this.section('Local models', 'Free and private: models running on your own machine.', this.localBox),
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
    this.renderSubs();
    this.renderKeys();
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
          h('button.btn.sm', { on: { click: () => this.recheck() } }, 'Refresh')));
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
          e?.kind === 'api_key' ? h('button.icon-btn.cx-del', { title: 'Remove this key', html: ICONS.trash, on: { click: () => this.removeKey(p) } }) : null));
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
  }
}
