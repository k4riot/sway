// Progress panel: the agent's step plan (from the `progress` tool) as a timeline with a bar,
// plus every file used in this session (uploads, reads, edits, created files).

import { h, ICONS, baseName } from './ui.js';
import { openLocal, resolvePath, mediaKind } from './render.js';
import { popButton } from './popout.js';

const FILE_KIND = {
  upload: { label: 'Uploads', icon: '<svg viewBox="0 0 24 24"><path d="m21 11-8.6 8.6a5 5 0 0 1-7-7l8.5-8.6a3.5 3.5 0 0 1 5 5L10.3 17.6a2 2 0 0 1-2.8-2.8l8-8"/></svg>' },
  created: { label: 'Created', icon: '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M12 12v6M9 15h6"/></svg>' },
  edited: { label: 'Edited', icon: '<svg viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4z"/></svg>' },
  read: { label: 'Read', icon: '<svg viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>' },
  shown: { label: 'Shown', icon: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-8 8"/></svg>' },
};
const RANK = { upload: 5, created: 4, edited: 3, shown: 2, read: 1 };

export class ProgressPanel {
  constructor(app) {
    this.app = app;
    this.steps = [];
    this.files = new Map();
    this.userClosed = false;
    this.btn = document.getElementById('btn-progress');
    this.badge = this.btn.querySelector('.badge');
    this.el = h('aside.progress-panel', { hidden: true, 'aria-label': 'Progress' });
    document.getElementById('transcript-wrap').append(this.el);
    this.btn.addEventListener('click', () => this.toggle());
    this.render();
  }

  toggle(force) {
    const open = force ?? this.el.hidden;
    // One right-side panel at a time: Progress and Live share the slot.
    if (open && this.app?.live?.open) this.app.live.toggle(false);
    this.el.hidden = !open;
    this.btn.classList.toggle('on', open);
    document.getElementById('transcript-wrap')?.classList.toggle('pp-on', open);
    if (!open && force === undefined) this.userClosed = true;
  }

  get isOpen() { return !this.el.hidden; }

  reset() {
    this.steps = [];
    this.files.clear();
    this.userClosed = false;
    this.render();
  }

  /** Steps from a `progress` tool call: [{ title, status: done|active|pending }] */
  setSteps(steps, { reveal = true } = {}) {
    if (!Array.isArray(steps)) return;
    this.steps = steps
      .map((s) => (typeof s === 'string' ? { title: s, status: 'pending' } : s))
      .filter((s) => s && s.title)
      .map((s) => ({ title: String(s.title), status: normStatus(s.status), detail: s.detail ? String(s.detail) : '' }));
    this.render();
    if (reveal && this.steps.length && !this.userClosed && !this.app?.live?.open) this.toggle(true);
  }

  addFile(path, kind) {
    if (!path || typeof path !== 'string') return;
    const abs = kind === 'upload' ? path : resolvePath(path);
    const key = abs.toLowerCase();
    const prev = this.files.get(key);
    if (prev && RANK[prev.kind] >= RANK[kind]) return;
    this.files.set(key, { path: abs, kind });
    this.render();
  }

  /** Learns from one tool call (live or replayed from history). */
  observeToolCall(call) {
    const a = call?.arguments || {};
    switch (call?.name) {
      case 'progress': this.setSteps(a.steps, { reveal: !this.replaying }); break;
      case 'read': this.addFile(a.path, 'read'); break;
      case 'edit': this.addFile(a.path, 'edited'); break;
      case 'write': this.addFile(a.path, this.files.has(resolvePath(a.path || '').toLowerCase()) ? 'edited' : 'created'); break;
      case 'display': (a.media || []).forEach((m) => this.addFile(typeof m === 'string' ? m : m?.path, 'shown')); break;
    }
  }

  replay(messages) {
    this.reset();
    this.replaying = true;
    for (const m of messages || []) {
      if (m.role === 'assistant' && Array.isArray(m.content)) {
        m.content.filter((c) => c.type === 'toolCall').forEach((c) => this.observeToolCall(c));
      }
    }
    this.replaying = false;
    this.render();
  }

  render() {
    const done = this.steps.filter((s) => s.status === 'done').length;
    const total = this.steps.length;
    this.badge.textContent = total ? `${done}/${total}` : this.files.size ? String(this.files.size) : '';
    this.badge.hidden = !this.badge.textContent;

    const head = h('div.pp-head', h('span', 'Progress'), h('span.spacer'), popButton(this.app, 'progress'),
      h('button.icon-btn', { html: ICONS.x, title: 'Close', 'aria-label': 'Close progress', on: { click: () => this.toggle(false) } }));
    const parts = [head];

    if (total) {
      const pct = Math.round((done / total) * 100);
      parts.push(h('div.pp-bar', { title: `${done} of ${total} steps done` },
        h('div.pp-track', h('span', { style: { width: pct + '%' } })), h('span.pp-count', `${done}/${total}`)));
      parts.push(h('ol.pp-steps', this.steps.map((s) => h('li.pp-step.' + s.status,
        h('span.pp-node'), h('div.pp-text', s.title, s.detail ? h('div.pp-detail', s.detail) : null)))));
    } else {
      parts.push(h('div.pp-empty', this.app.state?.isStreaming ? 'Working… steps appear here when pi plans a multi-step task.' : 'Steps appear here when pi plans a multi-step task.'));
    }

    if (this.files.size) {
      parts.push(h('div.pp-sep'), h('div.pp-sub', 'Used in this session'));
      const byKind = {};
      for (const f of this.files.values()) (byKind[f.kind] ||= []).push(f);
      for (const kind of Object.keys(FILE_KIND)) {
        const list = byKind[kind];
        if (!list) continue;
        list.forEach((f, i) => {
          const media = mediaKind(f.path);
          parts.push(h('button.pp-file', { title: `${f.path}\nClick to open`, on: { click: () => openLocal(f.path) } },
            h('span.pp-ficon', { html: i === 0 ? FILE_KIND[kind].icon : '' }),
            h('span.pp-flabel', i === 0 ? FILE_KIND[kind].label : ''),
            h('span.pp-fname', media ? '▣ ' : '', baseName(f.path))));
        });
      }
    }
    this.el.replaceChildren(...parts);
  }
}

function normStatus(s) {
  const v = String(s || '').toLowerCase();
  if (/^(done|complete|completed|finished|ok|success)$/.test(v)) return 'done';
  if (/^(active|in_progress|in-progress|running|current|doing|working)$/.test(v)) return 'active';
  if (/^(failed|error|blocked)$/.test(v)) return 'failed';
  return 'pending';
}
