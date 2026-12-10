// Phone remote (the app side): turn it on, show the link as a QR code, publish what Sway is doing every couple of
// seconds, and act on what the phone sends (a task, add to queue, stop, sign-off yes/no).

import { invoke, listen } from './bridge.js';
import { h, modal, toast, baseName } from './ui.js';

/** What the phone sees: status, the last messages, the queue, and anything waiting for you. */
export function snapshot(app) {
  const msgs = [...document.querySelectorAll('#transcript .msg')].slice(-12).map((el) => {
    const user = el.classList.contains('msg-user');
    const text = (user ? el.querySelector('.bubble')?.textContent : el.querySelector('.a-body')?.innerText) || '';
    return { role: user ? 'user' : 'assistant', model: user ? '' : el.querySelector('.a-model')?.textContent || '', text: text.trim().slice(0, 1200) };
  }).filter((m) => m.text);
  const so = document.querySelector('#transcript .signoff:last-of-type');
  const wl = app.worklight;
  const state = wl?.state === 'needs' ? 'needs' : wl?.state === 'working' ? 'working' : wl?.state === 'done' ? 'done' : 'idle';
  return {
    title: app.state.sessionName || app.firstUserText || 'New chat',
    folder: baseName(app.state.cwd || ''),
    model: app.state.model?.name || '',
    state,
    stateLabel: { working: 'Working', needs: 'Waiting for you', done: 'Done', idle: 'Ready' }[state],
    now: wl?.now || '',
    signoff: so && !so.classList.contains('answered') && document.contains(so) ? (so.querySelector('.so-q')?.textContent || 'Is this done?') : '',
    question: document.querySelector('.modal .q-question, .modal .qd-question')?.textContent || '',
    messages: msgs,
    queue: (app.queue?.items || []).filter((i) => i.status !== 'done').slice(0, 8).map((i) => ({ text: i.text.slice(0, 120), status: i.status })),
    at: Date.now(),
  };
}

export class Remote {
  constructor(app) {
    this.app = app;
    this.timer = null;
    listen('remote-command', (c) => this.onCommand(c));
    invoke('remote_status').then((info) => { if (info) { this.info = info; this.loop(); } }).catch(() => {});
  }

  loop() {
    clearInterval(this.timer);
    const push = () => invoke('remote_publish', { json: JSON.stringify(snapshot(this.app)) }).catch(() => {});
    push();
    this.timer = setInterval(push, 2000);
  }

  async onCommand(c) {
    const app = this.app;
    const text = String(c?.text || '').trim().slice(0, 8000);
    switch (c?.type) {
      case 'prompt':
        if (!text) return;
        toast(`From your ${c.via === 'telegram' ? 'Telegram' : 'phone'}: ${text.slice(0, 80)}`, 'info', { timeout: 4000 });
        if (c.via === 'telegram') app.telegram?.reply(app.state.isStreaming ? 'Busy right now, so it\'s in the queue.' : 'On it.');
        if (app.state.isStreaming) app.queue.add(text, { quiet: true }); else app.sendPrompt(text, []).catch(() => {});
        break;
      case 'queue':
        if (text) { app.queue.add(text, { quiet: true }); if (!app.queue.running) app.queue.start(); if (c.via === 'telegram') app.telegram?.reply('Added to the queue.'); }
        break;
      case 'stop':
        app.abort?.();
        if (c.via === 'telegram') app.telegram?.reply('Stopped.');
        break;
      case 'status':
        app.telegram?.reply(app.telegram.statusText());
        break;
      case 'approve':
      case 'reject': {
        const so = document.querySelector('#transcript .signoff:last-of-type');
        so?.querySelector(c.type === 'approve' ? '.so-yes, .btn:not(.so-no)' : '.so-no')?.click();
        break;
      }
    }
  }

  /** `/mcp`: lets other AI tools (Claude Code, Cursor, Codex…) give Sway tasks through an MCP server. */
  async showMcp() {
    if (!this.info) { try { this.info = await invoke('remote_start'); this.loop(); } catch (e) { toast(String(e), 'error'); return; } }
    let path = '';
    try { path = await invoke('mcp_script'); } catch (e) { toast(String(e), 'error'); return; }
    const local = this.info.urls.find((u) => u.includes('127.0.0.1')) || this.info.urls[0];
    const json = JSON.stringify({ mcpServers: { sway: { command: 'node', args: [path], env: { SWAY_URL: local } } } }, null, 2);
    const cli = `claude mcp add sway --env SWAY_URL="${local}" -- node "${path}"`;
    const block = (label, text) => h('div.mcp-block', h('div.mcp-h', label, h('button.btn.sm', { on: { click: () => navigator.clipboard?.writeText(text).then(() => toast('Copied.', 'success', { timeout: 1200 })) } }, 'Copy')), h('pre.mcp-code', text));
    modal({ title: 'Use Sway from other AI tools', subtitle: 'An MCP server: Claude Code, Cursor, Codex or Claude Desktop can hand Sway tasks and check on them', wide: true,
      body: h('div.modal-body.mcp-body',
        h('p', 'Add this to the other tool\'s MCP settings. It gives it four tools: sway_status, sway_run_task, sway_queue_task and sway_stop. Sway has to be open, with the phone remote on (it is now). The key changes each time you turn the remote on, so update it then.'),
        block('Claude Code (terminal)', cli),
        block('Cursor, Claude Desktop and others (JSON)', json),
        h('small.pp-tip', 'Needs Node.js (Sway installs it with pi).')) });
  }

  async show() {
    const info = this.info || await invoke('remote_status').catch(() => null);
    const body = h('div.modal-body.rm-body');
    const draw = (inf) => {
      if (!inf) {
        body.replaceChildren(
          h('p', 'See what Sway is doing from your phone, send it a task, answer a sign-off or stop a run, from anywhere in your home.'),
          h('ul.rm-list', h('li', 'Your phone and this PC need to be on the same Wi-Fi.'), h('li', 'The link has a secret key: only devices with the link can connect. Turn it off when you\'re done.'), h('li', 'Windows may ask to allow Sway on private networks: choose Allow.')),
          h('button.btn.primary', { on: { click: async () => { try { this.info = await invoke('remote_start'); this.loop(); draw(this.info); } catch (e) { toast(String(e), 'error'); } } } }, 'Turn on the phone remote'));
        return;
      }
      const url = inf.urls[0];
      const qrEl = h('div.rm-qr');
      import('./qrcode.js').then(({ default: qrcode }) => {
        const q = qrcode(0, 'M');
        q.addData(url);
        q.make();
        qrEl.innerHTML = q.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
      }).catch(() => {});
      body.replaceChildren(
        h('div.rm-wrap', qrEl, h('div.rm-side',
          h('b', 'Scan this with your phone\'s camera'),
          h('p', 'Or open this link on your phone:'),
          h('code.rm-url', url),
          h('div.row', h('button.btn.sm', { on: { click: () => navigator.clipboard?.writeText(url).then(() => toast('Link copied.', 'success', { timeout: 1500 })) } }, 'Copy link')),
          inf.urls.length < 2 ? h('p.rm-warn', 'Couldn\'t find this PC\'s Wi-Fi address; the link may only work on this PC.') : null)),
        h('div.row', h('span.spacer'), h('button.btn', { on: { click: async () => { await invoke('remote_stop').catch(() => {}); clearInterval(this.timer); this.info = null; draw(null); toast('Phone remote is off.', 'info', { timeout: 1800 }); } } }, 'Turn it off')));
    };
    draw(info);
    modal({ title: 'Phone remote', subtitle: 'Control Sway from your phone', body, wide: true });
  }
}
