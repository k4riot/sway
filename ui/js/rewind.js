// Rewind: before every prompt Sway snapshots the project (a shadow git repo in Sway's data folder,
// your own .git is never touched). Any message can then undo everything that happened after it.

import { invoke } from './bridge.js';
import { h, modal, toast, confirmDialog, esc, modeKey } from './ui.js';

const label = (text) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, 140);
const mapKey = (cwd) => modeKey(`sway.rewind.${String(cwd || '').toLowerCase()}`);

export class Rewind {
  constructor(app) { this.app = app; }

  enabled() { return this.app.settings.rewind !== false; }

  #map(cwd) { try { return JSON.parse(localStorage.getItem(mapKey(cwd)) || '{}'); } catch { return {}; } }
  #save(cwd, m) {
    const keys = Object.keys(m);
    if (keys.length > 300) for (const k of keys.slice(0, keys.length - 300)) delete m[k];
    try { localStorage.setItem(mapKey(cwd), JSON.stringify(m)); } catch { /* storage full or blocked */ }
  }

  /** Snapshot before a prompt. Never blocks a prompt for long. */
  async before(message) {
    const cwd = this.app.state.cwd;
    if (!this.enabled() || !cwd || String(message).startsWith('/')) return;
    const l = label(message);
    const work = (async () => {
      const cp = await invoke('checkpoint_create', { cwd, label: l });
      const id = cp?.id || (await invoke('checkpoint_list', { cwd }))[0]?.id;
      if (id) { const m = this.#map(cwd); m[l] = id; this.#save(cwd, m); }
    })().catch((e) => { if (!this.warned) { this.warned = true; console.warn('[rewind]', e); } });
    await Promise.race([work, new Promise((r) => setTimeout(r, 6000))]);
  }

  async #find(l) {
    const cwd = this.app.state.cwd;
    const id = this.#map(cwd)[l];
    if (id) return id;
    const list = await invoke('checkpoint_list', { cwd }).catch(() => []);
    return list.find((c) => c.label === l)?.id || null;
  }

  /** The checkpoint taken just before `text` was sent (or null). */
  async idFor(text) { return this.#find(label(text)); }

  /** Undo everything after this message (the files go back to how they were when you sent it). */
  async toHere(text) { return this.toLabel(label(text)); }

  async toLabel(l) {
    if (this.app.state.isStreaming) { toast('Stop the current task first.', 'warning'); return; }
    const id = await this.#find(label(l));
    if (!id) { toast('No snapshot for that message. Rewind works for messages sent since this was turned on.', 'info', { timeout: 6000 }); return; }
    return this.restore(id, l);
  }

  async restore(id, l = '') {
    const cwd = this.app.state.cwd;
    let changed = [];
    try { changed = await invoke('checkpoint_diff', { cwd, id }); } catch (e) { toast(String(e), 'error'); return; }
    if (!changed.length) { toast('Nothing to rewind: your files already match that point.', 'info'); return; }
    const list = changed.slice(0, 12).map((c) => {
      const [st, ...p] = c.split(' ');
      const verb = st === 'A' ? 'remove' : st === 'D' ? 'bring back' : 'restore';
      return `<li><span style="color:var(--text-muted)">${verb}</span> ${esc(p.join(' '))}</li>`;
    }).join('');
    const ok = await confirmDialog({
      title: 'Rewind files?',
      html: `Your files go back to how they were${l ? ` when you sent “${esc(l.slice(0, 80))}”` : ''}. ${changed.length} file${changed.length === 1 ? '' : 's'} will change:<ul style="margin:8px 0 0 18px;text-align:left">${list}${changed.length > 12 ? `<li>…and ${changed.length - 12} more</li>` : ''}</ul><div style="margin-top:8px;color:var(--text-muted)">The current state is saved first, so you can undo this. The chat itself isn't changed.</div>`,
      okLabel: 'Rewind', danger: true,
    });
    if (!ok) return;
    try {
      const n = await invoke('checkpoint_restore', { cwd, id });
      toast(`Rewound ${n} file${n === 1 ? '' : 's'}.`, 'success', { actions: [{ label: 'Undo', run: () => this.undoLast() }] });
      this.app.transcript.routeNote('Rewound files', l ? `back to “${l.slice(0, 50)}”` : 'to a snapshot');
    } catch (e) { toast(String(e), 'error'); }
  }

  /** The state right before the last rewind is itself a snapshot ("Before rewind"). */
  async undoLast() {
    const list = await invoke('checkpoint_list', { cwd: this.app.state.cwd }).catch(() => []);
    const before = list.find((c) => c.label === 'Before rewind');
    if (before) await this.restore(before.id, 'before the rewind');
  }

  async showList() {
    const cwd = this.app.state.cwd;
    const list = await invoke('checkpoint_list', { cwd }).catch((e) => { toast(String(e), 'error'); return null; });
    if (!list) return;
    const fmt = (ms) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const rows = list.length ? list.map((c) => h('div.rw-row',
      h('div.rw-main', h('div.rw-label', c.label || 'checkpoint'), h('div.rw-time', fmt(c.timeMs))),
      h('button.btn.sm', { on: { click: () => { m.close(); this.restore(c.id, c.label); } } }, 'Rewind here')))
      : [h('div.help', 'No snapshots yet. Sway takes one before every message you send.')];
    const m = modal({
      title: 'Rewind',
      subtitle: `Snapshots of ${cwd}, newest first. Your own git history is never touched.`,
      body: h('div.modal-body', h('div.rw-list', rows)),
      footer: [h('label.rw-toggle', h('input', { type: 'checkbox', checked: this.enabled(), on: { change: (e) => this.app.updateSettings({ rewind: e.target.checked }) } }), ' Snapshot before every message'), h('span.spacer'), h('button.btn', { on: { click: () => m.close() } }, 'Close')],
    });
  }
}
