// Telegram: control Sway from anywhere through your own bot, and get a message when a task finishes or Sway needs
// you. Setup: make a bot with @BotFather, paste its token, tap the pairing link. Only the paired chat is obeyed.

import { invoke, listen } from './bridge.js';
import { h, modal, toast } from './ui.js';
import { snapshot } from './remote.js';
import { speakable } from './modes.js';

const code = () => String(Math.floor(100000 + Math.random() * 900000));

export class Telegram {
  constructor(app) {
    this.app = app;
    this.on = false;
    listen('telegram-paired', (chat) => this.paired(chat));
    const t = app.settings.telegram;
    if (t?.token && t.enabled !== false) this.start(t.token, t.chat).catch(() => {});
  }

  get cfg() { return this.app.settings.telegram || {}; }

  async start(token, chat = null) {
    this.code = code();
    this.name = await invoke('telegram_start', { token, chat: chat ?? null, code: this.code });
    this.on = true;
    return this.name;
  }

  async paired(chat) {
    await this.app.updateSettings({ telegram: { ...this.cfg, chat, enabled: true } });
    toast('Telegram connected. Send your bot a task from anywhere.', 'success', { timeout: 6000 });
    this.draw?.();
  }

  /** Messages for things you'd want to know when away: finished, failed, waiting for you. */
  notify(kind, text) {
    if (!this.on || !this.cfg.chat || this.cfg.notify === false) return;
    const icon = { done: '✅', failed: '⚠️', needs: '🙋', info: 'ℹ️' }[kind] || '';
    invoke('telegram_send', { text: `${icon} ${text}`.trim() }).catch(() => {});
  }

  reply(text) { if (this.on && this.cfg.chat) invoke('telegram_send', { text }).catch(() => {}); }

  statusText() {
    const s = snapshot(this.app);
    const last = [...(s.messages || [])].reverse().find((m) => m.role === 'assistant');
    return [`${s.stateLabel}${s.now ? ` · ${s.now}` : ''}`, `${s.title} · ${s.folder}${s.model ? ` · ${s.model}` : ''}`, s.signoff ? `Waiting for you: ${s.signoff}` : '', last ? `\nLast reply: ${speakable(last.text, 500)}` : '', s.queue?.length ? `\nQueue: ${s.queue.map((q) => `${q.text} [${q.status}]`).join('; ')}` : ''].filter(Boolean).join('\n');
  }

  async show() {
    const body = h('div.modal-body.tg-body');
    const draw = () => {
      const c = this.cfg;
      if (this.on && c.chat) {
        const notify = h('input', { type: 'checkbox', checked: c.notify !== false, on: { change: (e) => this.app.updateSettings({ telegram: { ...this.cfg, notify: e.target.checked } }) } });
        body.replaceChildren(
          h('p', h('b', `Connected to @${this.name || 'your bot'}.`), ' Send it a task from anywhere. It also understands /status, /stop and /queue <task>.'),
          h('label.qu-opt', notify, h('span', 'Message me when a task finishes, fails or needs me')),
          h('div.row', h('button.btn.sm', { on: { click: () => { this.reply(this.statusText()); toast('Sent your status to Telegram.', 'success', { timeout: 1500 }); } } }, 'Send a test message'), h('span.spacer'),
            h('button.btn.sm', { on: { click: async () => { await invoke('telegram_stop'); this.on = false; await this.app.updateSettings({ telegram: null }); draw(); } } }, 'Disconnect')));
        return;
      }
      if (this.on && !c.chat) {
        const link = `https://t.me/${this.name}?start=${this.code}`;
        body.replaceChildren(
          h('p', 'Last step: open your bot in Telegram and press ', h('b', 'Start'), '. That sends the pairing code, so only you can control Sway.'),
          h('div.row', h('button.btn.primary', { on: { click: () => invoke('open_path', { path: link }) } }, `Open @${this.name} in Telegram`)),
          h('p.tg-small', `Or send this message to @${this.name}: /start ${this.code}`));
        return;
      }
      const input = h('input.tg-token', { placeholder: '123456789:AAH…', spellcheck: false, autocomplete: 'off' });
      body.replaceChildren(
        h('p', 'Control Sway from anywhere with your own Telegram bot (free, takes a minute):'),
        h('ol.tg-steps', h('li', 'In Telegram, open ', h('b', '@BotFather'), ' and send ', h('code', '/newbot'), '. Pick any name.'), h('li', 'Copy the token it gives you and paste it here.')),
        input,
        h('div.row', h('span.spacer'), h('button.btn.primary', { on: { click: async () => {
          const token = input.value.trim();
          try { await this.start(token); await this.app.updateSettings({ telegram: { token, chat: null, enabled: true } }); draw(); } catch (e) { toast(String(e), 'error', { timeout: 7000 }); }
        } } }, 'Connect')),
        h('p.tg-small', 'The token is kept on this PC (never in exported settings). Messages go between your PC and Telegram directly.'));
    };
    this.draw = draw;
    draw();
    modal({ title: 'Telegram', subtitle: 'Control Sway and get updates from anywhere', body, wide: true, onClose: () => { this.draw = null; } });
  }
}
