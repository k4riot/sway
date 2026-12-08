// Sidebar: saved sessions grouped by project folder.

import { invoke } from './bridge.js';
import { h, ICONS, relTime, baseName, confirmDialog, toast, inputDialog, contextMenu, modeKey } from './ui.js';
import { handoffTitle } from './handoff.js';
import { pickFork, exportSession } from './commands.js';

const STAR_KEY = () => modeKey('sway.stars');
const ARCH_KEY = () => modeKey('sway.archived');
const STATUS_KEY = () => modeKey('sway.chatStatus');
const readSet = (k) => { try { return new Set(JSON.parse(localStorage.getItem(k) || '[]')); } catch { return new Set(); } };
const writeSet = (k, set) => { try { localStorage.setItem(k, JSON.stringify([...set].slice(-500))); } catch { /* storage unavailable */ } };

/** A tidy title: no Sway wrappers, hand-offs shown as "↪ task". */
export function niceTitle(t) {
  let s = String(t || '').trim();
  if (!s) return '';
  const ho = handoffTitle(s);
  if (ho) return ho;
  s = s.replace(/^\[Sway mode: [^\]]+\] [\s\S]*?\n\n/, '').replace(/^\[Sway(?: Autopilot)?\]\s*/, '');
  const ap = /"{3}\n?([\s\S]*?)\n?"{3}/.exec(s)?.[1];
  if (ap) s = ap;
  s = s.replace(/<file path="[^"]*">[\s\S]*?<\/file>/g, '').replace(/\[Attached [^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
  return s.length > 80 ? s.slice(0, 77) + '…' : s;
}

const FILTERS = [['all', 'All'], ['starred', '★ Starred'], ['here', 'This folder'], ['week', 'This week'], ['archived', 'Archived']];

const SHARE_ICON = '<svg viewBox="0 0 24 24"><path d="M12 3v12"/><path d="m7 8 5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>';

export class Sidebar {
  constructor(app) {
    this.app = app;
    this.list = document.getElementById('session-list');
    this.filter = document.getElementById('sb-filter');
    this.sessions = [];
    this.normal = [];
    this.normalOpen = false;
    this.timer = 0;
    this.view = 'all';
    this.chips = document.getElementById('sb-chips');
    this.filter.addEventListener('input', () => this.render());
    this.filter.addEventListener('keydown', (e) => { if (e.key === 'Escape') { this.filter.value = ''; this.render(); } });
  }

  refreshSoon(ms = 600) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.refresh(), ms);
  }

  async refresh() {
    try { this.sessions = await invoke('list_sessions'); } catch (e) { console.warn(e); this.sessions = []; }
    if (this.app.isPrivate) {
      try { this.normal = await invoke('list_normal_sessions'); } catch { this.normal = []; }
    }
    this.render();
  }

  // ---- stars, archive, status ----
  stars() { return readSet(STAR_KEY()); }
  archived() { return readSet(ARCH_KEY()); }
  toggleStar(path) { const s = this.stars(); s.has(path) ? s.delete(path) : s.add(path); writeSet(STAR_KEY(), s); this.render(); }
  toggleArchive(path) {
    const a = this.archived();
    const was = a.has(path);
    was ? a.delete(path) : a.add(path);
    writeSet(ARCH_KEY(), a);
    this.render();
    toast(was ? 'Back in your chats.' : 'Archived. Find it under Archived.', 'success', { timeout: 1800 });
  }
  statuses() { try { return JSON.parse(localStorage.getItem(STATUS_KEY()) || '{}'); } catch { return {}; } }
  /** Remembers how a chat's last task ended: done, failed or review (waiting for you). */
  mark(path, status) {
    if (!path) return;
    const all = this.statuses();
    if (status) all[path] = status; else delete all[path];
    const keys = Object.keys(all);
    if (keys.length > 400) for (const k of keys.slice(0, keys.length - 400)) delete all[k];
    try { localStorage.setItem(STATUS_KEY(), JSON.stringify(all)); } catch { /* storage unavailable */ }
    this.render();
  }

  renderChips() {
    if (!this.chips) return;
    const arch = this.archived().size;
    const stars = this.stars().size;
    this.chips.replaceChildren(...FILTERS.filter(([id]) => (id !== 'archived' || arch) && (id !== 'starred' || stars)).map(([id, label]) => h('button.sb-chip' + (this.view === id ? '.on' : ''), { role: 'tab', 'aria-selected': String(this.view === id), on: { click: () => { this.view = this.view === id ? 'all' : id; this.render(); } } }, label)));
    if (!FILTERS.some(([id]) => id === this.view) || (this.view === 'archived' && !arch) || (this.view === 'starred' && !stars)) this.view = 'all';
  }

  render() {
    const q = this.filter.value.trim().toLowerCase();
    const cur = this.app.state.sessionFile;
    const curCwd = (this.app.state.cwd || '').toLowerCase();
    this.renderChips();
    const stars = this.stars();
    const arch = this.archived();
    const weekAgo = Date.now() - 7 * 86400e3;
    const items = this.sessions.filter((s) => {
      if (q && !`${s.name || ''} ${s.title || ''} ${s.cwd}`.toLowerCase().includes(q)) return false;
      if (this.view === 'archived') return arch.has(s.path);
      if (arch.has(s.path) && !q) return false;
      if (this.view === 'starred') return stars.has(s.path);
      if (this.view === 'here') return (s.cwd || '').toLowerCase() === curCwd;
      if (this.view === 'week') return s.modifiedMs >= weekAgo;
      return true;
    });
    // Starred chats first within each folder.
    items.sort((a, b) => (stars.has(b.path) - stars.has(a.path)) || (b.modifiedMs - a.modifiedMs));
    this.list.replaceChildren();
    if (!items.length) {
      this.list.append(h('div.sl-empty', q ? 'No chats match.' : this.view !== 'all' ? 'Nothing here yet.' : this.app.isPrivate ? 'No private chats yet. Start one below.' : 'No saved chats yet. Start one below.'));
    }
    this.renderGroups(items, q, cur, curCwd);
    if (this.app.isPrivate) this.renderNormal(q);
  }

  /** Private mode: normal mode's chats, read-only. Opening one continues a private copy. */
  renderNormal(q) {
    const items = this.normal.filter((s) => !q || `${s.name || ''} ${s.title || ''} ${s.cwd}`.toLowerCase().includes(q));
    if (!this.normal.length) return;
    const open = this.normalOpen || !!q;
    const head = h('button.sl-normal-head' + (open ? '.open' : ''), {
      type: 'button', title: 'Chats from normal mode. Opening one makes a private copy; the original is never changed.',
      on: { click: () => { this.normalOpen = !this.normalOpen; this.render(); } },
    },
    h('span.chev', { html: '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>' }),
    'Normal mode', h('span.sl-count', String(items.length)));
    const box = h('div.sl-normal', head);
    if (open) {
      for (const s of items.slice(0, q ? 50 : 30)) {
        const item = h('div.sl-item', {
          role: 'listitem', tabindex: '0', title: `${s.name || s.title || ''}\n${s.cwd}\nOpens a private copy`,
          on: {
            click: () => this.openNormal(s),
            keydown: (e) => { if (e.key === 'Enter') item.click(); },
            contextmenu: (e) => { e.preventDefault(); contextMenu(e.clientX, e.clientY, [{ label: 'Open a private copy', icon: ICONS.open, run: () => this.openNormal(s) }]); },
          },
        },
        h('span.sl-title', s.name || s.title || 'Untitled'),
        h('span.sl-meta', h('span.sl-ro', 'normal'), ` ${baseName(s.cwd || '')} · ${relTime(s.modifiedMs)}`));
        box.append(item);
      }
    }
    this.list.append(box);
  }

  async openNormal(s) {
    let copy;
    try { copy = await invoke('import_session', { path: s.path }); } catch (e) { toast(String(e), 'error'); return; }
    await this.app.openSession(copy, s.cwd);
    toast('Opened a private copy. The normal-mode chat is unchanged.', 'info', { timeout: 3500 });
    this.refreshSoon(300);
  }

  renderGroups(items, q, cur, curCwd) {
    if (!items.length) return;
    const stars = this.stars();
    const status = this.statuses();
    const groups = new Map();
    for (const s of items) {
      const k = s.cwd || '(unknown folder)';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(s);
    }
    const ordered = [...groups.entries()].sort((a, b) => {
      if (a[0].toLowerCase() === curCwd) return -1;
      if (b[0].toLowerCase() === curCwd) return 1;
      return b[1][0].modifiedMs - a[1][0].modifiedMs;
    });
    for (const [cwd, list] of ordered) {
      const g = h('div.sl-group', h('div.sl-head', { title: cwd }, h('span', { html: ICONS.folder }), h('span.sl-path', baseName(cwd))));
      for (const s of list.slice(0, q ? 50 : 25)) {
        const item = h('div.sl-item' + (s.path === cur ? '.active' : ''), {
          role: 'listitem', tabindex: '0', title: `${s.name || s.title || ''}\n${s.path}`,
          on: {
            click: () => { if (s.path !== this.app.state.sessionFile) this.app.openSession(s.path, s.cwd); },
            keydown: (e) => { if (e.key === 'Enter') item.click(); if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); const r = item.getBoundingClientRect(); this.menu(s, r.left + 20, r.bottom - 4); } },
            contextmenu: (e) => { e.preventDefault(); this.menu(s, e.clientX, e.clientY); },
          },
        },
        h('span.sl-title', stars.has(s.path) ? h('span.sl-star', '★ ') : null, status[s.path] ? h('i.sl-dot.' + status[s.path], { title: { done: 'Last task finished', failed: 'Last task ended with a problem', review: 'Waiting for you' }[status[s.path]] }) : null, s.name || niceTitle(s.title) || 'Untitled'),
        h('span.sl-meta', `${relTime(s.modifiedMs)} · ${s.messageCount} msg`),
        h('button.sl-del', {
          html: ICONS.trash, title: 'Move to trash', 'aria-label': 'Delete session',
          on: { click: (e) => { e.stopPropagation(); this.remove(s); } },
        }));
        g.append(item);
      }
      this.list.append(g);
    }
  }

  /** Right-click menu for a chat: Rename, Share, Fork, Delete. */
  menu(s, x, y) {
    const isOpen = s.path === this.app.state.sessionFile;
    contextMenu(x, y, [
      { label: this.stars().has(s.path) ? 'Unstar' : 'Star', icon: '<svg viewBox="0 0 24 24"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>', run: () => this.toggleStar(s.path) },
      { label: 'Rename', icon: ICONS.edit, run: () => this.rename(s) },
      { label: 'Share as HTML…', icon: SHARE_ICON, run: () => this.share(s) },
      { label: 'Fork from a message…', icon: ICONS.fork, run: () => this.fork(s) },
      { label: this.archived().has(s.path) ? 'Unarchive' : 'Archive', icon: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4"/></svg>', run: () => this.toggleArchive(s.path) },
      'sep',
      { label: isOpen ? 'Delete (switch chats first)' : 'Delete', icon: ICONS.trash, danger: true, disabled: isOpen, run: () => this.remove(s) },
    ]);
  }

  async rename(s) {
    const name = await inputDialog({ title: 'Rename chat', value: s.name || s.title || '', placeholder: 'Chat name', okLabel: 'Rename' });
    if (name == null) return;
    try {
      if (s.path === this.app.state.sessionFile) {
        await this.app.pi.send({ type: 'set_session_name', name: name.trim() });
        this.app.state.sessionName = name.trim() || null;
        this.app.updateTitle();
      } else {
        await invoke('rename_session', { path: s.path, name: name.trim() });
      }
      s.name = name.trim() || null;
      this.render();
      this.refreshSoon(300);
    } catch (e) { toast(String(e.message || e), 'error'); }
  }

  /** Opens the chat if needed (pi works on the open session), then runs `fn`. */
  async withOpen(s, fn) {
    if (s.path !== this.app.state.sessionFile) {
      await this.app.openSession(s.path, s.cwd);
      if (this.app.state.sessionFile !== s.path) return; // switch cancelled
    }
    await fn();
  }

  share(s) { return this.withOpen(s, () => exportSession(this.app, null, { format: 'html' })); }

  fork(s) { return this.withOpen(s, () => pickFork(this.app)); }

  async remove(s) {
    if (s.path === this.app.state.sessionFile) { toast("Can't delete the open session. Switch to another chat first.", 'warning'); return; }
    const ok = await confirmDialog({
      title: 'Delete chat?',
      message: `“${s.name || s.title || 'Untitled'}” will be moved to ${this.app.isPrivate ? "private mode's sessions-trash folder" : '~/.pi/agent/sessions-trash'} (you can restore it from there).`,
      okLabel: 'Move to trash', danger: true,
    });
    if (!ok) return;
    try {
      await invoke('trash_session', { path: s.path });
      this.sessions = this.sessions.filter((x) => x.path !== s.path);
      this.render();
    } catch (e) { toast(String(e), 'error'); }
  }
}
