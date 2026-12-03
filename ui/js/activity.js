// Activity: every event of a task in one color-coded timeline. You can filter it, search it, jump to the
// matching spot in the chat, copy or export it, and stop the run from it. Open with the header button,
// Ctrl+Shift+A or /activity.
import { h, toast, copyText } from './ui.js';
import { popButton } from './popout.js';

/** Color family for a tool, shared by tool cards and the activity log. */
export function toolCat(name) {
  const n = String(name || '').toLowerCase();
  if (/^(web_search|web_fetch|browser|websearch|webfetch)$/.test(n)) return 'web';
  if (n === 'computer') return 'pc';
  if (n === 'ask_user') return 'ask';
  if (/^(edit|write|multiedit|apply_patch)$/.test(n)) return 'edit';
  if (/^(bash|shell|exec)$/.test(n)) return 'shell';
  if (/^(read|view|cat|grep|rg|find|ls|glob|list|tree|search)$/.test(n)) return 'read';
  if (n.startsWith('brain_')) return 'brain';
  if (n === 'progress' || n === 'display') return 'ui';
  return 'tool';
}

const KINDS = {
  start: { label: 'Started', dot: 'var(--c-start)' },
  think: { label: 'Thinking', dot: 'var(--c-think)' },
  text: { label: 'Answer', dot: 'var(--c-text)' },
  tool: { label: 'Tool', dot: 'var(--c-tool)' },
  ok: { label: 'Done', dot: 'var(--c-ok)' },
  err: { label: 'Error', dot: 'var(--c-err)' },
  warn: { label: 'Warning', dot: 'var(--c-warn)' },
  route: { label: 'Routing', dot: 'var(--c-route)' },
  stop: { label: 'Stopped', dot: 'var(--c-stop)' },
  info: { label: 'Info', dot: 'var(--c-info)' },
};
const FILTERS = [
  ['all', 'All'], ['think', 'Thinking'], ['tool', 'Tools'], ['text', 'Answers'], ['err', 'Errors'], ['route', 'Routing'], ['life', 'Start/stop'],
];

const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const one = (s, n = 160) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export class Activity {
  constructor(app) {
    this.app = app;
    this.items = [];
    this.filter = 'all';
    this.query = '';
    this.open = false;
    this.calls = new Map();
    this.run = null;
    this.follow = true;
    this.#build();
  }

  #build() {
    this.list = h('div.act-list');
    this.list.addEventListener('scroll', () => { this.follow = this.list.scrollTop + this.list.clientHeight >= this.list.scrollHeight - 30; });
    this.stats = h('div.act-stats');
    this.search = h('input.act-search', { type: 'search', placeholder: 'Search everything that happened…', spellcheck: 'false' });
    this.search.addEventListener('input', () => { this.query = this.search.value.toLowerCase(); this.render(); });
    this.chips = h('div.act-filters', FILTERS.map(([id, label]) => h('button.act-chip' + (id === 'all' ? '.on' : ''), { 'data-f': id, on: { click: () => { this.filter = id; for (const c of this.chips.children) c.classList.toggle('on', c.dataset.f === id); this.render(); } } }, label, h('span.act-count'))));
    this.stopBtn = h('button.btn.sm.danger', { on: { click: () => this.app.pi.send({ type: 'abort' }).catch(() => {}) } }, 'Stop');
    this.el = h('aside.activity', { hidden: true },
      h('div.act-head',
        h('div.act-title', h('span.act-live'), 'Activity'),
        h('div.act-tools',
          this.stopBtn, popButton(this.app, 'activity'),
          h('button.btn.sm', { title: 'Copy the log', on: { click: () => copyText(this.text()).then(() => toast('Activity copied.', 'success', { timeout: 1500 })) } }, 'Copy'),
          h('button.btn.sm', { title: 'Save the log as a file', on: { click: () => this.export() } }, 'Export'),
          h('button.btn.sm', { title: 'Clear the log', on: { click: () => { this.items = []; this.render(); } } }, 'Clear'),
          h('button.icon-btn.act-x', { title: 'Close (Ctrl+Shift+A)', 'aria-label': 'Close', on: { click: () => this.toggle(false) } }, '✕'))),
      this.stats, this.chips, this.search, this.list,
      h('button.act-jump', { on: { click: () => { this.follow = true; this.list.scrollTop = this.list.scrollHeight; } } }, 'Jump to latest ↓'));
    document.body.append(this.el);
    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey && e.shiftKey && (e.key === 'A' || e.key === 'a')) { e.preventDefault(); this.toggle(); return; }
      // Esc closes the side drawer when nothing else (a dialog, a menu, a text field) is taking it.
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('#modal-root > *') && !e.target.closest?.('textarea, input')) {
        if (this.app.queue?.open) { this.app.queue.toggle(false); e.preventDefault(); }
        else if (this.open) { this.toggle(false); e.preventDefault(); }
      }
    });
  }

  toggle(force) {
    const want = force ?? !this.open;
    if (want && this.app.queue?.open) this.app.queue.toggle(false);
    this.open = want;
    this.el.hidden = !this.open;
    document.body.classList.toggle('activity-open', this.open || !!this.app.queue?.open);
    document.getElementById('btn-activity')?.classList.toggle('on', this.open);
    if (this.open) { this.render(); this.list.scrollTop = this.list.scrollHeight; }
  }

  /** Add one entry. `el` is the matching element in the chat, so the entry can jump to it. */
  log(kind, title, detail = '', el = null, extra = {}) {
    const it = { t: Date.now(), kind, title: one(title, 200), detail: String(detail || ''), el, ...extra };
    this.items.push(it);
    if (this.items.length > 3000) this.items.splice(0, this.items.length - 3000);
    if (this.run) { if (kind === 'err') this.run.errors++; if (kind === 'tool') this.run.tools++; }
    this.soon();
    return it;
  }

  soon() { if (this.open && !this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.render(); }); }

  onEvent(ev) {
    switch (ev.type) {
      case 'agent_start':
        this.run = { start: Date.now(), tools: 0, errors: 0, model: this.app.state.model?.name || this.app.state.model?.id || '' };
        this.log('start', `Started${this.run.model ? ` · ${this.run.model}` : ''}`);
        break;
      case 'agent_settled': {
        const r = this.run;
        const secs = r ? Math.round((Date.now() - r.start) / 1000) : 0;
        const sum = r ? `${secs}s · ${r.tools} tool${r.tools === 1 ? '' : 's'}${r.errors ? ` · ${r.errors} error${r.errors === 1 ? '' : 's'}` : ''}` : '';
        if (ev.aborted) this.log('stop', 'Stopped', sum);
        else this.log(r?.errors ? 'warn' : 'ok', r?.errors ? 'Finished with errors' : 'Finished', sum);
        this.run = null;
        break;
      }
      case 'message_update': {
        const a = ev.assistantMessageEvent;
        if (a?.type === 'thinking_end') this.log('think', one(a.content, 140) || 'Thought', a.content);
        if (a?.type === 'text_end' && String(a.content || '').trim()) this.log('text', one(a.content, 140), a.content);
        break;
      }
      case 'message_end': {
        const m = ev.message;
        if (m?.role === 'assistant' && m.stopReason === 'error') this.log('err', one(m.errorMessage || 'Provider error', 200), m.errorMessage);
        break;
      }
      case 'tool_execution_start': {
        const it = this.log('tool', `${ev.toolName}${summarize(ev.toolName, ev.args) ? ' · ' + summarize(ev.toolName, ev.args) : ''}`, JSON.stringify(ev.args ?? {}, null, 2), null, { cat: toolCat(ev.toolName), status: 'running', started: Date.now() });
        this.calls.set(ev.toolCallId, it);
        break;
      }
      case 'tool_execution_end': {
        const it = this.calls.get(ev.toolCallId);
        this.calls.delete(ev.toolCallId);
        const out = (ev.result?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
        if (it) {
          it.status = ev.isError ? 'error' : 'ok';
          it.ms = Date.now() - it.started;
          it.detail += `\n\n── result ──\n${out.slice(0, 20000)}`;
          it.el = document.querySelector(`.tool[data-call="${CSS.escape(ev.toolCallId)}"]`) || it.el;
        }
        if (ev.isError) this.log('err', `${ev.toolName} failed: ${one(out, 160)}`, out);
        this.soon();
        break;
      }
      case 'auto_retry_start': this.log('warn', `Retrying (${ev.attempt}/${ev.maxAttempts}): ${one(ev.errorMessage, 140)}`, ev.errorMessage); break;
      case 'compaction_start': this.log('info', 'Compacting context'); break;
    }
  }

  render() {
    if (!this.open) return;
    const counts = { all: this.items.length, think: 0, tool: 0, text: 0, err: 0, route: 0, life: 0 };
    for (const it of this.items) {
      if (counts[it.kind] != null) counts[it.kind]++;
      if (['start', 'ok', 'stop'].includes(it.kind)) counts.life++;
    }
    for (const c of this.chips.children) c.querySelector('.act-count').textContent = counts[c.dataset.f] ? String(counts[c.dataset.f]) : '';
    const shown = this.items.filter((it) => {
      if (this.filter === 'life' ? !['start', 'ok', 'stop', 'warn'].includes(it.kind) : this.filter !== 'all' && it.kind !== this.filter && !(this.filter === 'err' && it.status === 'error')) return false;
      return !this.query || (it.title + ' ' + it.detail).toLowerCase().includes(this.query);
    }).slice(-800);
    const r = this.run;
    this.el.classList.toggle('running', !!r);
    this.stopBtn.hidden = !r;
    this.stats.replaceChildren(
      stat(r ? 'Running' : 'Idle', r ? `${Math.round((Date.now() - r.start) / 1000)}s` : '—', r ? 'run' : ''),
      stat('Tools', r ? r.tools : this.items.filter((i) => i.kind === 'tool').length),
      stat('Errors', r ? r.errors : counts.err, (r ? r.errors : counts.err) ? 'bad' : ''),
      stat('Model', one(this.app.state.model?.name || this.app.state.model?.id || '—', 26)));
    this.list.replaceChildren(...(shown.length ? shown.map((it) => this.#row(it)) : [h('div.act-empty', this.items.length ? 'Nothing matches.' : 'Everything the AI does shows up here as it happens: thinking, tools, answers, errors and routing.')]));
    if (this.follow) this.list.scrollTop = this.list.scrollHeight;
    if (r && !this.tick) this.tick = setInterval(() => { if (!this.run) { clearInterval(this.tick); this.tick = 0; } this.soon(); }, 1000);
  }

  #row(it) {
    const k = KINDS[it.kind] || KINDS.info;
    const body = h('pre.act-detail', it.detail);
    const row = h('div.act-row.k-' + it.kind + (it.cat ? '.cat-' + it.cat : '') + (it.status ? '.s-' + it.status : ''),
      h('div.act-line', { on: { click: () => { row.classList.toggle('open'); } } },
        h('span.act-time', clock(it.t)),
        h('span.act-dot'),
        h('span.act-kind', it.kind === 'tool' ? (it.cat || 'tool') : k.label),
        h('span.act-text', it.title),
        it.ms != null ? h('span.act-ms', it.ms >= 1000 ? `${(it.ms / 1000).toFixed(1)}s` : `${it.ms}ms`) : it.status === 'running' ? h('span.act-spin') : null,
        it.el?.isConnected ? h('button.act-go', { title: 'Show in chat', on: { click: (e) => { e.stopPropagation(); it.el.scrollIntoView({ behavior: 'smooth', block: 'center' }); it.el.classList.add('flash'); setTimeout(() => it.el.classList.remove('flash'), 1200); } } }, '↗') : null),
      it.detail ? body : null);
    return row;
  }

  text() {
    return this.items.map((it) => `[${clock(it.t)}] ${(KINDS[it.kind] || KINDS.info).label.toUpperCase()}${it.cat ? `/${it.cat}` : ''}${it.status ? ` (${it.status}${it.ms != null ? `, ${it.ms}ms` : ''})` : ''}: ${it.title}${it.detail && it.detail !== it.title ? `\n    ${it.detail.replace(/\n/g, '\n    ')}` : ''}`).join('\n');
  }

  export() {
    const blob = new Blob([this.text()], { type: 'text/plain' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `sway-activity-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.txt` });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
}

function stat(label, value, cls = '') { return h('div.act-stat' + (cls ? '.' + cls : ''), h('span', label), h('b', String(value))); }

function summarize(name, a = {}) {
  if (!a || typeof a !== 'object') return '';
  return one(a.command || a.path || a.file_path || a.query || a.url || a.pattern || a.action && `${a.action}${a.target ? ' ' + a.target : a.url ? ' ' + a.url : a.keys ? ' ' + a.keys : a.text ? ' "' + one(a.text, 30) + '"' : ''}` || a.question || '', 90);
}
