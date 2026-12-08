// Small chat upgrades that add up: find in chat (Ctrl+F), pinned messages, "Explain / Ask about this" on any
// selected text, one-click prompts after pasting a screenshot, retry with another model, and a pure fuzzy matcher
// used by @file mentions.

import { h, toast } from './ui.js';

export { fileScore, rankFiles } from './fuzzy.js';

// ---- Find in chat ---------------------------------------------------------------------------------------

export class FindBar {
  constructor(app) {
    this.app = app;
    this.hits = [];
    this.at = -1;
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f' && !document.querySelector('.backdrop')) {
        e.preventDefault();
        this.open();
      }
    });
  }

  open() {
    if (this.el?.isConnected) { this.input.select(); return; }
    this.input = h('input.find-input', { placeholder: 'Find in this chat', spellcheck: false });
    this.count = h('span.find-count');
    this.el = h('div.find-bar', { role: 'search' },
      this.input, this.count,
      h('button.icon-btn.sm', { title: 'Previous (Shift+Enter)', on: { click: () => this.step(-1) } }, '↑'),
      h('button.icon-btn.sm', { title: 'Next (Enter)', on: { click: () => this.step(1) } }, '↓'),
      h('button.icon-btn.sm', { title: 'Close (Esc)', on: { click: () => this.close() } }, '✕'));
    this.input.addEventListener('input', () => this.search());
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this.step(e.shiftKey ? -1 : 1); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.close(); }
    });
    document.getElementById('main').append(this.el);
    const sel = String(window.getSelection?.() || '').trim();
    if (sel && sel.length < 80 && !sel.includes('\n')) { this.input.value = sel; this.search(); }
    this.input.focus();
  }

  close() {
    this.clear();
    this.el?.remove();
    this.el = null;
    this.app.composer?.focus?.();
  }

  clear() {
    try { CSS.highlights?.delete('sway-find'); CSS.highlights?.delete('sway-find-now'); } catch { /* not supported */ }
    this.hits = [];
    this.at = -1;
  }

  search() {
    this.clear();
    const q = this.input.value.trim().toLowerCase();
    if (q.length < 2) { this.count.textContent = ''; return; }
    const root = document.getElementById('transcript');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement?.closest('[hidden], .find-bar') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    for (let n = walker.nextNode(); n && this.hits.length < 2000; n = walker.nextNode()) {
      const t = n.nodeValue.toLowerCase();
      for (let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + q.length)) {
        const r = new Range();
        r.setStart(n, i);
        r.setEnd(n, i + q.length);
        this.hits.push(r);
      }
    }
    try { if (window.Highlight && CSS.highlights) CSS.highlights.set('sway-find', new window.Highlight(...this.hits)); } catch { /* not supported */ }
    // Start from the newest match: that's usually what you're looking for.
    this.at = this.hits.length ? this.hits.length : -1;
    this.step(-1);
  }

  step(d) {
    if (!this.hits.length) { this.count.textContent = this.input.value.trim().length >= 2 ? 'No matches' : ''; return; }
    this.at = (this.at + d + this.hits.length) % this.hits.length;
    const r = this.hits[this.at];
    try { if (window.Highlight && CSS.highlights) CSS.highlights.set('sway-find-now', new window.Highlight(r)); } catch { /* not supported */ }
    // Open anything collapsed around the match.
    for (let el = r.startContainer.parentElement; el && el.id !== 'transcript'; el = el.parentElement) {
      if (el.tagName === 'DETAILS' && !el.open) el.open = true;
      el.classList?.remove('clamped');
    }
    r.startContainer.parentElement?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    this.count.textContent = `${this.at + 1} of ${this.hits.length}`;
  }
}

// ---- Pins -------------------------------------------------------------------------------------------------

const pinKey = (app) => `sway.pins.${app.state.sessionFile || app.state.cwd || 'chat'}`;

export class Pins {
  constructor(app) {
    this.app = app;
  }

  load() {
    try { return JSON.parse(localStorage.getItem(pinKey(this.app)) || '[]'); } catch { return []; }
  }

  save(list) {
    try { localStorage.setItem(pinKey(this.app), JSON.stringify(list.slice(-20))); } catch { /* storage unavailable */ }
    this.render();
  }

  toggle(text, who) {
    const t = String(text || '').trim().slice(0, 600);
    if (!t) return;
    const list = this.load();
    const i = list.findIndex((p) => p.text === t);
    if (i >= 0) list.splice(i, 1); else list.push({ text: t, who, at: Date.now() });
    this.save(list);
    toast(i >= 0 ? 'Unpinned.' : 'Pinned to the top of this chat.', 'success', { timeout: 1500 });
  }

  /** The strip at the top of the chat. Click a pin to jump to it. */
  render() {
    const list = this.load();
    let strip = document.getElementById('pin-strip');
    if (!list.length) { strip?.remove(); return; }
    if (!strip) {
      strip = h('div#pin-strip');
      document.getElementById('transcript')?.before(strip);
    }
    strip.replaceChildren(h('span.pin-ico', '📌'), ...list.map((p) => h('button.pin', {
      title: `${p.text}\n\nClick to jump to it · right-click to unpin`,
      on: {
        click: () => this.jump(p.text),
        contextmenu: (e) => { e.preventDefault(); this.toggle(p.text); },
      },
    }, p.text.replace(/\s+/g, ' ').slice(0, 70) + (p.text.length > 70 ? '…' : ''))));
  }

  jump(text) {
    const probe = text.replace(/\s+/g, ' ').slice(0, 60);
    const msgs = [...document.querySelectorAll('#transcript .msg')];
    const m = msgs.reverse().find((el) => el.textContent.replace(/\s+/g, ' ').includes(probe));
    if (!m) { toast('That message isn\'t in view (it may be from before a compaction).', 'info'); return; }
    m.scrollIntoView({ block: 'center', behavior: 'smooth' });
    m.classList.add('flash');
    setTimeout(() => m.classList.remove('flash'), 1400);
  }
}

// ---- Explain / Ask about a selection ---------------------------------------------------------------------

export class SelectionAsk {
  constructor(app) {
    this.app = app;
    this.btn = null;
    document.addEventListener('mouseup', (e) => setTimeout(() => this.check(e), 0));
    document.addEventListener('mousedown', (e) => { if (!e.target.closest?.('.sel-ask')) this.hide(); });
  }

  check() {
    const sel = window.getSelection();
    const text = String(sel || '').trim();
    if (!text || text.length < 3 || text.length > 6000 || !sel.rangeCount) return;
    const node = sel.anchorNode?.parentElement;
    if (!node?.closest('#transcript') || node.closest('.find-bar')) return;
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    this.hide();
    const quote = text.length > 3000 ? text.slice(0, 3000) + '\n[…]' : text;
    this.btn = h('div.sel-ask', { style: { left: `${Math.max(8, rect.left + rect.width / 2 - 90)}px`, top: `${Math.max(8, rect.top - 40)}px` } },
      h('button', { on: { mousedown: (e) => { e.preventDefault(); this.hide(); this.app.sendPrompt(`Explain this in plain words (what it is, why it's here, anything worrying):\n\n"""\n${quote}\n"""`, []); } } }, 'Explain'),
      h('button', { on: { mousedown: (e) => { e.preventDefault(); this.hide(); this.app.composer.setText(`About this:\n> ${quote.split('\n').join('\n> ')}\n\n`, true); this.app.composer.focus(); } } }, 'Ask about this'),
      h('button', { on: { mousedown: (e) => { e.preventDefault(); this.hide(); this.app.pins.toggle(quote, 'selection'); } } }, 'Pin'));
    document.body.append(this.btn);
  }

  hide() {
    this.btn?.remove();
    this.btn = null;
  }
}

// ---- After pasting a screenshot ----------------------------------------------------------------------------

export const PASTE_PROMPTS = [
  ['Fix what\'s shown here', 'Look at the attached screenshot and fix what it shows (an error, a bug, or something that looks wrong). Find the cause in the code, fix it, and check the fix.'],
  ['Make it look like this', 'Make the app look like the attached screenshot. Match the layout, spacing, colours and text as closely as you can, then check it.'],
  ['What\'s wrong here?', 'Look at the attached screenshot and tell me what\'s wrong or worth improving, most important first. Don\'t change anything yet.'],
];

export function pasteSuggestions(app) {
  document.getElementById('paste-suggest')?.remove();
  const row = h('div#paste-suggest',
    h('span', 'Screenshot added:'),
    ...PASTE_PROMPTS.map(([label, prompt]) => h('button', { on: { click: () => { row.remove(); app.composer.setText(prompt, true); app.composer.submit('auto'); } } }, label)),
    h('button.ps-x', { title: 'Dismiss', on: { click: () => row.remove() } }, '✕'));
  document.getElementById('composer')?.prepend(row);
  setTimeout(() => row.remove(), 20000);
}

// ---- Retry with another model -------------------------------------------------------------------------------

export async function retryWithMenu(app, anchor) {
  const models = await app.getModels().catch(() => []);
  const cur = app.state.model;
  const menu = h('div.retry-menu', h('div.retry-h', 'Retry with…'),
    ...models.filter((m) => !(cur && m.provider === cur.provider && m.id === cur.id)).slice(0, 14).map((m) => h('button', {
      on: { click: async () => { menu.remove(); await app.chooseModel(m); app.retryLast(); } },
    }, h('b', m.name || m.id), h('small', ` ${m.provider}`))));
  const r = anchor.getBoundingClientRect();
  Object.assign(menu.style, { left: `${Math.min(window.innerWidth - 280, r.left)}px`, top: `${Math.max(8, r.top - 8)}px` });
  document.body.append(menu);
  requestAnimationFrame(() => {
    const mh = menu.getBoundingClientRect().height;
    menu.style.top = `${Math.max(8, r.top - mh - 6)}px`;
  });
  const off = (e) => { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('mousedown', off, true); } };
  document.addEventListener('mousedown', off, true);
}
