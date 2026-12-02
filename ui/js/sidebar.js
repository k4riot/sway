// Sidebar: saved sessions grouped by project folder.

import { invoke } from './bridge.js';
import { h, ICONS, relTime, baseName, confirmDialog, toast } from './ui.js';

export class Sidebar {
  constructor(app) {
    this.app = app;
    this.list = document.getElementById('session-list');
    this.filter = document.getElementById('sb-filter');
    this.sessions = [];
    this.normal = [];
    this.normalOpen = false;
    this.timer = 0;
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

  render() {
    const q = this.filter.value.trim().toLowerCase();
    const cur = this.app.state.sessionFile;
    const curCwd = (this.app.state.cwd || '').toLowerCase();
    const items = this.sessions.filter((s) => !q || `${s.name || ''} ${s.title || ''} ${s.cwd}`.toLowerCase().includes(q));
    this.list.replaceChildren();
    if (!items.length) {
      this.list.append(h('div.sl-empty', q ? 'No chats match.' : this.app.isPrivate ? 'No private chats yet. Start one below.' : 'No saved chats yet. Start one below.'));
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
            keydown: (e) => { if (e.key === 'Enter') item.click(); },
          },
        },
        h('span.sl-title', s.name || s.title || 'Untitled'),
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
