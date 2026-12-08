// Live preview: your app running right inside Sway, next to the chat. Click "Pick" and then any element to tell
// the agent what to change about it. Build errors and page errors show up as a red badge with a "Fix it" button
// that hands the error to the agent; static sites reload by themselves after the agent edits files.

import { invoke, listen } from './bridge.js';
import { h, toast } from './ui.js';

const SIZES = [['full', 'Desktop', null, '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="12" rx="1.5"/><path d="M9 20h6"/></svg>'], ['tablet', 'Tablet (820px)', 820, '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="18" rx="2"/></svg>'], ['phone', 'Phone (390px)', 390, '<svg viewBox="0 0 24 24"><rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/></svg>']];

/** The prompt for a picked element and what you want changed. */
export function pickPrompt(el, ask) {
  return `In the live preview (page ${el.page || '/'}), change this element: ${ask}

Element: <${el.tag}> at ${el.selector}
${el.text ? `Its text: "${el.text}"\n` : ''}Size on screen: ${el.rect?.w}×${el.rect?.h}px · style: ${el.style?.font || ''}, colour ${el.style?.color || ''}, background ${el.style?.background || ''}
HTML: ${el.html}

Find where this element comes from in the code (search for its text, classes or component), make the change there, and keep the rest of the page as it is.`;
}

/** Whether a dev-server log line looks like a build error worth fixing. */
export function isBuildError(line) {
  const s = String(line || '');
  if (/\b0 errors?\b|no errors|without errors/i.test(s)) return false;
  return /\b(error|failed to compile|failed to resolve|cannot find module|module not found|syntaxerror|typeerror|referenceerror|unexpected token|\[plugin:[^\]]+\])\b/i.test(s);
}

export class Preview {
  constructor(app) {
    this.app = app;
    this.el = null;
    this.logs = [];
    this.errors = [];
    this.size = 'full';
    listen('preview-ready', (url) => this.ready(url));
    listen('preview-log', (line) => this.log(line));
    window.addEventListener('message', (e) => this.onMessage(e));
  }

  get open() { return !!this.el?.isConnected; }

  async toggle() { if (this.open) this.close(); else await this.start(); }

  async start(command = null) {
    const cwd = this.app.state.cwd;
    if (!cwd) { toast('Open a project folder first.', 'info'); return; }
    this.mount();
    this.setStatus('Starting…');
    this.logs = [];
    this.errors = [];
    this.renderErrors();
    try {
      this.info = await invoke('preview_start', { cwd, command });
      this.cmdEl.textContent = this.info.kind === 'static' ? 'static site' : this.info.command;
      this.setStatus(this.info.kind === 'static' ? 'Ready' : `Running ${this.info.command}…`);
      if (this.info.kind === 'static') this.ready(this.info.url);
    } catch (e) {
      this.setStatus('');
      this.frameWrap.replaceChildren(h('div.pv-empty',
        h('b', 'Nothing to preview yet'),
        h('p', String(e).includes('No dev server') ? 'There\'s no dev server script (package.json "dev" or "start") or index.html in this folder.' : String(e)),
        h('div.row', h('button.btn.sm.primary', { on: { click: () => this.app.sendPrompt('Set this project up so it can be previewed: add a dev server script (or an index.html for a simple site), then tell me how to run it.', []) } }, 'Ask Sway to set it up'),
          h('button.btn.sm', { on: { click: () => this.askCommand() } }, 'Use my own command…'))));
    }
  }

  async askCommand() {
    const { inputDialog } = await import('./ui.js');
    const c = await inputDialog({ title: 'Command that starts your app', placeholder: 'e.g. npm run dev, python -m http.server 8000', okLabel: 'Start' });
    if (c?.trim()) this.start(c.trim());
  }

  mount() {
    if (this.open) return;
    this.cmdEl = h('span.pv-cmd');
    this.statusEl = h('span.pv-status');
    this.pickBtn = h('button.btn.sm', { title: 'Click an element in the preview to tell the agent what to change', on: { click: () => this.setPick(!this.picking) } }, '◎ Pick');
    this.errBtn = h('button.btn.sm.pv-err', { hidden: true, on: { click: () => this.showErrors() } }, '');
    this.frameWrap = h('div.pv-frame-wrap', h('div.pv-empty', 'Starting the preview…'));
    this.logEl = h('pre.pv-log', { hidden: true });
    const sizes = h('div.seg.pv-sizes', ...SIZES.map(([id, label, , icon]) => h('button' + (id === this.size ? '.on' : ''), { title: label, 'aria-label': label, html: icon, on: { click: () => { this.size = id; this.applySize(); sizes.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', SIZES[i][0] === id)); } } })));
    this.el = h('section.pv-pane',
      h('div.pv-bar',
        h('b', 'Preview'), this.cmdEl, this.statusEl, h('span.spacer'),
        this.errBtn, this.pickBtn, sizes,
        h('button.icon-btn', { title: 'Reload', on: { click: () => this.reload() } }, '↻'),
        h('button.icon-btn', { title: 'Open in your browser', on: { click: () => this.url && invoke('open_path', { path: this.url }).catch(() => {}) } }, '↗'),
        h('button.icon-btn', { title: 'Show the dev server output', on: { click: () => { this.logEl.hidden = !this.logEl.hidden; } } }, '≡'),
        h('button.icon-btn', { title: 'Close the preview (stops the dev server)', on: { click: () => this.close() } }, '✕')),
      this.frameWrap, this.logEl);
    document.getElementById('main').append(this.el);
    document.body.classList.add('pv-open');
  }

  close() {
    invoke('preview_stop').catch(() => {});
    this.el?.remove();
    this.el = null;
    this.frame = null;
    this.url = null;
    document.body.classList.remove('pv-open');
    this.closePop();
  }

  setStatus(t) { if (this.statusEl) this.statusEl.textContent = t ? ` · ${t}` : ''; }

  ready(url) {
    if (!this.open) return;
    this.url = url;
    this.frame = h('iframe.pv-frame', { src: url, title: 'Live preview', sandbox: 'allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads' });
    this.frameWrap.replaceChildren(this.frame);
    this.applySize();
    this.setStatus('Live');
  }

  applySize() {
    if (!this.frame) return;
    const w = SIZES.find(([id]) => id === this.size)?.[2];
    this.frame.style.width = w ? `${w}px` : '100%';
    this.frameWrap.classList.toggle('device', !!w);
  }

  reload() {
    if (!this.frame) return;
    try { this.frame.contentWindow.location.reload(); } catch { this.frame.src = this.url; }
  }

  /** After the agent changed files: static sites don't hot-reload, so reload them. */
  afterEdits() {
    if (this.open && this.info?.kind === 'static') setTimeout(() => this.reload(), 300);
  }

  log(line) {
    if (!this.open) return;
    this.logs.push(line);
    if (this.logs.length > 400) this.logs.shift();
    this.logEl.textContent = this.logs.slice(-200).join('\n');
    this.logEl.scrollTop = this.logEl.scrollHeight;
    if (isBuildError(line)) this.addError({ kind: 'build', message: line });
  }

  addError(err) {
    if (this.errors.some((e) => e.message === err.message)) return;
    this.errors.push({ ...err, at: Date.now() });
    if (this.errors.length > 20) this.errors.shift();
    this.renderErrors();
  }

  renderErrors() {
    if (!this.errBtn) return;
    this.errBtn.hidden = !this.errors.length;
    this.errBtn.textContent = `⚠ ${this.errors.length} error${this.errors.length === 1 ? '' : 's'} · Fix it`;
  }

  showErrors() {
    const errs = this.errors.slice(-8);
    const logTail = this.logs.slice(-40).join('\n');
    const prompt = `The live preview shows ${errs.length === 1 ? 'an error' : 'errors'}. Find the cause and fix it, then make sure the page loads cleanly.\n\n${errs.map((e) => `- ${e.kind === 'build' ? 'Build' : 'Page'} error${e.source ? ` (${e.source})` : ''}: ${e.message}`).join('\n')}${logTail ? `\n\nLast dev server output:\n\`\`\`\n${logTail}\n\`\`\`` : ''}`;
    this.errors = [];
    this.renderErrors();
    this.app.sendPrompt(prompt, []);
  }

  setPick(on) {
    this.picking = on;
    this.pickBtn?.classList.toggle('primary', on);
    try { this.frame?.contentWindow?.postMessage({ swayPick: on ? 'on' : 'off' }, '*'); } catch { /* not ready */ }
  }

  onMessage(e) {
    const d = e.data;
    if (!d || d.sway !== true || !this.frame || e.source !== this.frame.contentWindow) return;
    if (d.type === 'picked') this.ask(d);
    else if (d.type === 'pick-mode') { this.picking = d.on; this.pickBtn?.classList.toggle('primary', d.on); }
    else if (d.type === 'error') this.addError({ kind: 'page', message: d.message, source: d.source });
    else if (d.type === 'loaded') this.setStatus(`Live · ${d.page}`);
  }

  /** Little box over the preview: "What should change about this button?" */
  ask(el) {
    this.closePop();
    const input = h('textarea.pv-ask-input', { rows: 2, placeholder: `What should change about this ${el.tag === 'a' ? 'link' : el.tag === 'img' ? 'image' : el.tag === 'button' ? 'button' : el.tag}? e.g. make it bigger and blue` });
    const send = () => {
      const t = input.value.trim();
      if (!t) { input.focus(); return; }
      this.closePop();
      this.app.sendPrompt(pickPrompt(el, t), []);
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } if (e.key === 'Escape') this.closePop(); });
    this.pop = h('div.pv-ask',
      h('div.pv-ask-head', h('code', `<${el.tag}>`), el.text ? h('span', ` “${el.text.slice(0, 60)}${el.text.length > 60 ? '…' : ''}”`) : null),
      input,
      h('div.row', h('span.spacer'), h('button.btn.sm', { on: { click: () => this.closePop() } }, 'Cancel'), h('button.btn.sm.primary', { on: { click: send } }, 'Change it')));
    const fr = this.frame.getBoundingClientRect();
    const x = Math.min(fr.right - 340, Math.max(fr.left + 8, fr.left + (el.rect?.x || 0)));
    const y = Math.min(fr.bottom - 150, Math.max(fr.top + 8, fr.top + (el.rect?.y || 0) + (el.rect?.h || 0) + 8));
    Object.assign(this.pop.style, { left: `${x}px`, top: `${y}px` });
    document.body.append(this.pop);
    setTimeout(() => input.focus(), 30);
  }

  closePop() { this.pop?.remove(); this.pop = null; }
}
