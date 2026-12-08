// Composer: auto-growing input, slash-command palette, attachments (picker, paste, drop),
// prompt history, and pi's keyboard conventions (Enter steers while busy, Alt+Enter queues).

import { invoke, onDragDrop } from './bridge.js';
import { h, ICONS, toast, fmtBytes, esc } from './ui.js';
import { allCommands, findBuiltin } from './commands.js';

// Private mode keeps its own prompt history.
const historyKey = () => (document.documentElement.hasAttribute('data-private') ? 'pi-app.history.private' : 'pi-app.history');
let attSeq = 0;

export class Composer {
  constructor(app) {
    this.app = app;
    this.input = document.getElementById('input');
    this.root = document.getElementById('composer');
    this.palette = document.getElementById('palette');
    this.attBox = document.getElementById('attachments');
    this.sendBtn = document.getElementById('btn-send');
    this.hint = document.getElementById('composer-hint');
    this.attachments = [];
    this.palItems = [];
    this.palSel = 0;
    this.history = loadHistory();
    this.histIdx = -1;
    this.draft = '';

    this.input.addEventListener('input', () => this.#onInput());
    this.input.addEventListener('keydown', (e) => this.#onKey(e));
    this.input.addEventListener('paste', (e) => this.#onPaste(e));
    this.input.addEventListener('blur', () => setTimeout(() => this.closePalette(), 150));
    this.sendBtn.addEventListener('click', () => (this.app.state.isStreaming && !this.hasContent() ? this.app.abort() : this.submit('auto')));
    document.getElementById('btn-attach').addEventListener('click', () => this.pickFiles());
    document.getElementById('btn-slash').addEventListener('click', () => { this.setText('/', true); this.#onInput(); });
    document.getElementById('btn-voice').addEventListener('click', () => this.app.voice());
    document.getElementById('btn-queue').addEventListener('click', () => {
      const t = this.input.value.trim();
      if (t && !t.startsWith('/')) { this.setText('', true); this.app.queue.add(t); }
      this.app.queue.toggle(true);
    });
    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey && e.altKey && e.key === 'Enter' && document.activeElement === this.input) {
        e.preventDefault();
        const t = this.input.value.trim();
        if (t) { this.setText('', true); this.app.queue.add(t); }
      }
    });
    document.getElementById('btn-swarm').addEventListener('click', () => {
      const t = this.input.value.trim();
      if (t && !t.startsWith('/')) { this.setText('', true); this.app.swarm.run(t); }
      else { this.setText('/swarm ', true); this.#onInput(); }
    });
    document.getElementById('btn-compare')?.addEventListener('click', () => {
      const t = this.input.value.trim();
      const task = t && !t.startsWith('/') ? t : '';
      this.app.compare.open(task).then(() => { if (task && this.app.compare.active) this.setText('', true); });
    });
    document.addEventListener('keydown', (e) => { if (e.ctrlKey && e.shiftKey && e.code === 'Space') { e.preventDefault(); this.app.voice(); } });
    this.#setupDrop();
    this.refresh();
  }

  focus() { this.input.focus(); }
  hasContent() { return this.input.value.trim().length > 0 || this.attachments.some((a) => a.status === 'ready'); }

  setText(text, focus = true) {
    this.input.value = text;
    this.#autosize();
    this.refresh();
    if (focus) {
      this.input.focus();
      this.input.setSelectionRange(text.length, text.length);
    }
  }

  /** Updates button/hint/placeholder for idle vs streaming. */
  refresh() {
    const streaming = this.app.state.isStreaming;
    const content = this.hasContent();
    this.root.classList.toggle('streaming', streaming);
    this.sendBtn.classList.toggle('stop', streaming && !content);
    this.sendBtn.title = streaming ? (content ? 'Steer (Enter) · Alt+Enter to queue a follow-up' : 'Stop (Esc)') : 'Send (Enter)';
    this.sendBtn.disabled = !streaming && !content;
    const bash = this.input.value.startsWith('!');
    this.input.classList.toggle('bash-mode', bash);
    this.hint.textContent = bash
      ? (this.input.value.startsWith('!!') ? 'Shell command · output kept out of the model context' : 'Shell command · output is added to the context')
      : streaming ? 'Enter to steer · Alt+Enter to queue · Esc to stop' : 'Enter to send · Shift+Enter for a new line · / for commands';
  }

  #autosize() {
    this.input.style.height = 'auto';
    this.input.style.height = Math.min(this.input.scrollHeight, window.innerHeight * 0.4) + 'px';
  }

  #onInput() {
    this.#autosize();
    this.refresh();
    const v = this.input.value;
    if (v.startsWith('/') && !v.includes('\n')) { this.#updatePalette(v.slice(1)); return; }
    // @file mentions: the word before the caret starts with @
    const at = /(^|\s)@([^\s@]*)$/.exec(v.slice(0, this.input.selectionStart));
    if (at) { this.#filePalette(at[2]); return; }
    this.closePalette();
  }

  async #filePalette(q) {
    const cwd = this.app.state.cwd;
    if (!cwd) return;
    if (!this.fileCache || this.fileCache.cwd !== cwd || Date.now() - this.fileCache.at > 60e3) {
      this.fileCache = { cwd, at: Date.now(), files: [] };
      try { this.fileCache.files = await invoke('project_files', { cwd }); } catch { this.fileCache.files = []; }
    }
    const { rankFiles } = await import('./chatplus.js');
    this.palItems = rankFiles(this.fileCache.files, q).map((f) => ({ file: f }));
    this.palSel = 0;
    const p = this.palette;
    p.replaceChildren();
    if (!this.palItems.length) { p.append(h('div.pal-empty', this.fileCache.files.length ? 'No matching files' : 'No files found in this folder')); p.hidden = false; return; }
    p.append(h('div.pal-sec', 'Files · Enter to attach'));
    this.palItems.forEach((it, i) => {
      const slash = it.file.lastIndexOf('/');
      p.append(h('div.pal-item' + (i === this.palSel ? '.sel' : ''), {
        role: 'option',
        on: { mousedown: (e) => { e.preventDefault(); this.palSel = i; this.#acceptPalette(true); }, mousemove: () => { if (this.palSel !== i) { this.palSel = i; this.#markPalette(); } } },
      }, h('span.pal-name', { html: highlightMatch(it.file.slice(slash + 1), q) }), h('span.pal-desc', slash > 0 ? it.file.slice(0, slash) : '')));
    });
    p.hidden = false;
    this.#markPalette();
  }

  // ------------------------------------------------------------ palette
  #updatePalette(q) {
    const space = q.indexOf(' ');
    const name = space >= 0 ? q.slice(0, space) : q;
    const all = allCommands(this.app);
    if (space >= 0) {
      const exact = all.find((c) => c.name === name);
      if (!exact) return this.closePalette();
      this.palItems = [exact];
      this.palSel = 0;
      return this.#drawPalette(name, true);
    }
    const ql = name.toLowerCase();
    const scored = all.map((c) => {
      const n = c.name.toLowerCase();
      let s = 0;
      if (!ql) s = 1;
      else if (n === ql) s = 100;
      else if (n.startsWith(ql)) s = 50 - n.length * 0.1;
      else if (n.includes(ql)) s = 20;
      else if ((c.desc || '').toLowerCase().includes(ql) || (c.keywords || '').includes(ql)) s = 5;
      else if (fuzzy(ql, n)) s = 2;
      return [c, s];
    }).filter(([, s]) => s > 0);
    if (ql) scored.sort((a, b) => b[1] - a[1]);
    this.palItems = scored.map(([c]) => c);
    this.palSel = 0;
    this.#drawPalette(ql, false);
  }

  #drawPalette(q, argMode) {
    const p = this.palette;
    p.replaceChildren();
    if (!this.palItems.length) {
      p.append(h('div.pal-empty', 'No matching commands'));
      p.hidden = false;
      return;
    }
    const groups = { builtin: 'Built-in', extension: 'Extensions', prompt: 'Prompt templates', skill: 'Skills' };
    let last = null;
    this.palItems.forEach((c, i) => {
      if (!q && c.source !== last) { p.append(h('div.pal-sec', groups[c.source] || c.source)); last = c.source; }
      const nameHtml = '/' + highlightMatch(c.name, q) + (c.args ? ` <span class="arg">${esc(c.args)}</span>` : '');
      const item = h('div.pal-item' + (i === this.palSel ? '.sel' : ''), {
        role: 'option',
        on: {
          mousedown: (e) => { e.preventDefault(); this.palSel = i; this.#acceptPalette(true); },
          mousemove: () => { if (this.palSel !== i) { this.palSel = i; this.#markPalette(); } },
        },
      }, h('span.pal-name', { html: nameHtml }), h('span.pal-desc', argMode && c.args ? `${c.desc} — type arguments, then Enter` : c.desc || ''),
        c.terminal ? h('span.pal-tag.tag-term', 'terminal') : c.source !== 'builtin' ? h('span.pal-tag', c.scope || c.source) : null);
      p.append(item);
    });
    p.hidden = false;
    this.#markPalette();
  }

  #markPalette() {
    [...this.palette.querySelectorAll('.pal-item')].forEach((el, i) => el.classList.toggle('sel', i === this.palSel));
    this.palette.querySelectorAll('.pal-item')[this.palSel]?.scrollIntoView({ block: 'nearest' });
  }

  closePalette() { this.palette.hidden = true; this.palItems = []; }
  get paletteOpen() { return !this.palette.hidden && this.palItems.length > 0; }

  /** Tab: complete the name. Enter: run (or wait for args if the command needs them). */
  #acceptPalette(run) {
    const c = this.palItems[this.palSel];
    if (!c) return;
    if (c.file) {
      // Swap "@que" for "@path/to/file" and attach the file's contents.
      const pos = this.input.selectionStart;
      const before = this.input.value.slice(0, pos).replace(/@[^\s@]*$/, `@${c.file} `);
      this.setText(before + this.input.value.slice(pos));
      this.input.setSelectionRange(before.length, before.length);
      this.closePalette();
      const sep = /\\/.test(this.app.state.cwd) ? '\\' : '/';
      this.addPaths([`${this.app.state.cwd.replace(/[\\/]+$/, '')}${sep}${c.file.replace(/\//g, sep)}`]);
      void run;
      return;
    }
    const v = this.input.value;
    const hasArgs = /^\/\S+\s/.test(v);
    if (!run || (c.args && !hasArgs && /^\[?/.test(c.args) && c.args.startsWith('<'))) {
      this.setText(`/${c.name} `);
      this.#onInput();
      return;
    }
    if (!hasArgs) this.input.value = `/${c.name}`;
    this.closePalette();
    this.submit('auto');
  }

  // ------------------------------------------------------------ keys
  #onKey(e) {
    if (this.paletteOpen) {
      if (e.key === 'ArrowDown') { e.preventDefault(); this.palSel = (this.palSel + 1) % this.palItems.length; this.#markPalette(); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); this.palSel = (this.palSel - 1 + this.palItems.length) % this.palItems.length; this.#markPalette(); return; }
      if (e.key === 'Tab') { e.preventDefault(); this.#acceptPalette(false); return; }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.#acceptPalette(true); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.closePalette(); return; }
    }
    const followUp = (e.key === 'Enter' && e.altKey) || (e.key === 'q' && e.ctrlKey && !e.shiftKey);
    if (followUp) { e.preventDefault(); this.submit('followUp'); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.submit('auto'); return; }
    if (e.key === 'ArrowUp' && e.altKey) { e.preventDefault(); this.app.restoreQueue(); return; }
    if (e.key === 'ArrowUp' && !this.input.value.includes('\n') && this.input.selectionStart === 0 && this.history.length) {
      if (this.histIdx === -1) this.draft = this.input.value;
      if (this.histIdx < this.history.length - 1) { e.preventDefault(); this.histIdx++; this.setText(this.history[this.history.length - 1 - this.histIdx]); this.input.setSelectionRange(0, 0); }
      return;
    }
    if (e.key === 'ArrowDown' && this.histIdx >= 0 && this.input.selectionStart === this.input.value.length) {
      e.preventDefault();
      this.histIdx--;
      this.setText(this.histIdx >= 0 ? this.history[this.history.length - 1 - this.histIdx] : this.draft);
      return;
    }
    if (e.key === 'Tab' && e.shiftKey) { e.preventDefault(); this.app.cycleThinking(); return; }
    if (e.key === 'Escape' && this.app.state.isStreaming) { e.preventDefault(); this.app.abort(); }
  }

  // ------------------------------------------------------------ submit
  async submit(mode) {
    const raw = this.input.value;
    const text = raw.trim();
    const ready = this.attachments.filter((a) => a.status === 'ready');
    if (this.attachments.some((a) => a.status === 'loading')) { toast('Still preparing attachments…', 'info', { timeout: 1500 }); return; }
    if (!text && !ready.length) return;

    // Slash command?
    if (text.startsWith('/') && !ready.length) {
      const m = /^\/(\S+)\s*([\s\S]*)$/.exec(text);
      const b = m && findBuiltin(m[1]);
      if (b) {
        this.#remember(text);
        this.setText('', true);
        this.closePalette();
        try { await b.run(this.app, m[2].trim()); } catch (err) { toast(err.message || String(err), 'error'); }
        return;
      }
    }

    // Shell command?
    if (text.startsWith('!') && !ready.length && text.length > 1) {
      const exclude = text.startsWith('!!');
      const command = text.slice(exclude ? 2 : 1).trim();
      if (!command) return;
      this.#remember(text);
      this.setText('', true);
      this.app.runBash(command, exclude);
      return;
    }

    const built = buildPrompt(text, ready, this.app);
    this.#remember(text);
    this.setText('', true);
    this.attachments = [];
    this.#drawAttachments();
    for (const a of ready) if (a.data?.path) this.app.progress.addFile(a.data.path, 'upload');
    this.app.sendPrompt(built.message, built.images, mode).catch(() => {
      // put it back so nothing is lost
      if (!this.input.value) this.setText(raw, true);
    });
  }

  #remember(text) {
    if (!text) return;
    if (this.history[this.history.length - 1] !== text) this.history.push(text);
    if (this.history.length > 200) this.history.splice(0, this.history.length - 200);
    this.histIdx = -1;
    try { localStorage.setItem(historyKey(), JSON.stringify(this.history)); } catch { /* storage unavailable */ }
  }

  // ------------------------------------------------------------ attachments
  async pickFiles() {
    const paths = await invoke('pick_files').catch((e) => { toast(String(e), 'error'); return []; });
    if (paths?.length) this.addPaths(paths);
  }

  async addPaths(paths) {
    const items = paths.map((p) => ({ id: ++attSeq, status: 'loading', name: p.split(/[\\/]/).pop(), path: p }));
    this.attachments.push(...items);
    this.#drawAttachments();
    let results = [];
    try {
      results = await invoke('prepare_attachments', { paths, videoFrames: this.app.settings.videoFrames ?? 6 });
    } catch (e) { toast(`Couldn't attach: ${e}`, 'error'); }
    items.forEach((it, i) => {
      const r = results[i];
      if (!r || r.kind === 'error') { it.status = 'error'; toast(`Couldn't attach ${it.name}: ${r?.message || 'unknown error'}`, 'error'); }
      else { it.status = 'ready'; it.data = r; if (r.note) toast(`${it.name}: ${r.note}`, 'warning'); }
    });
    this.attachments = this.attachments.filter((a) => a.status !== 'error');
    this.#drawAttachments();
    this.refresh();
    this.#warnVision();
  }

  addImageData(name, mimeType, base64, size) {
    this.attachments.push({ id: ++attSeq, status: 'ready', name, data: { kind: 'image', name, path: '', size, mimeType, data: base64 } });
    this.#drawAttachments();
    this.refresh();
    this.#warnVision();
  }

  #warnVision() {
    const needs = this.attachments.some((a) => a.data?.kind === 'image' || (a.data?.kind === 'video' && a.data.frames?.length));
    const model = this.app.state.model;
    if (needs && model && Array.isArray(model.input) && !model.input.includes('image') && !this.warned) {
      this.warned = true;
      toast(`${model.name || model.id} doesn't accept images. Switch models (Ctrl+L) or the images will be ignored.`, 'warning');
    }
  }

  #drawAttachments() {
    const box = this.attBox;
    box.replaceChildren();
    box.hidden = this.attachments.length === 0;
    for (const a of this.attachments) {
      const d = a.data || {};
      let thumb;
      if (d.kind === 'image') thumb = h('img.att-thumb', { src: `data:${d.mimeType};base64,${d.data}` });
      else if (d.kind === 'video' && d.frames?.length) thumb = h('img.att-thumb', { src: `data:${d.frames[0].mimeType};base64,${d.frames[0].data}` });
      else thumb = h('span.att-thumb', { html: d.kind === 'video' ? ICONS.video : d.kind === 'audio' ? ICONS.audio : d.note === 'folder' ? ICONS.folder : ICONS.file });
      let meta = a.status === 'loading' ? 'Preparing…' : fmtBytes(d.size);
      if (d.kind === 'video') meta = `${d.frames?.length ? d.frames.length + ' frames · ' : 'path only · '}${d.durationSeconds ? Math.round(d.durationSeconds) + 's' : fmtBytes(d.size)}`;
      if (d.kind === 'text') meta = `${d.content.split('\n').length} lines${d.truncated ? ' (truncated)' : ''}`;
      if (d.kind === 'file' || d.kind === 'audio') meta = `${fmtBytes(d.size)} · path`;
      box.append(h('div.att' + (a.status === 'loading' ? '.loading' : ''), { title: d.path || a.name },
        thumb, h('div.att-text', h('div.att-name', a.name), h('div.att-meta', meta)),
        h('button.att-x', { html: ICONS.x, 'aria-label': 'Remove', on: { click: () => { this.attachments = this.attachments.filter((x) => x !== a); this.#drawAttachments(); this.refresh(); } } })));
    }
  }

  async #onPaste(e) {
    const files = [...(e.clipboardData?.files || [])];
    const images = files.filter((f) => f.type.startsWith('image/'));
    if (!images.length) return;
    e.preventDefault();
    for (const f of images) {
      const b64 = await new Promise((res) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result).split(',')[1] || '');
        r.readAsDataURL(f);
      });
      const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
      this.addImageData(f.name && f.name !== 'image.png' ? f.name : `pasted-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.${ext}`, f.type, b64, f.size);
    }
    // Nothing typed yet: offer the usual things people want with a screenshot.
    if (!this.input.value.trim()) import('./chatplus.js').then((m) => m.pasteSuggestions(this.app));
  }

  async #setupDrop() {
    const overlay = document.getElementById('drop-overlay');
    await onDragDrop((p) => {
      if (p.type === 'enter' || p.type === 'over') overlay.hidden = false;
      else if (p.type === 'leave') overlay.hidden = true;
      else if (p.type === 'drop') {
        overlay.hidden = true;
        if (p.paths?.length) this.addPaths(p.paths);
      }
    });
  }
}

/** Turns text + attachments into pi's prompt: message text and ImageContent[]. */
export function buildPrompt(text, attachments, app) {
  const images = [];
  const parts = [text];
  for (const a of attachments) {
    const d = a.data;
    switch (d.kind) {
      case 'image':
        images.push({ type: 'image', data: d.data, mimeType: d.mimeType });
        if (d.path) parts.push(`[Attached image: ${d.path}]`);
        break;
      case 'video': {
        const frames = d.frames || [];
        frames.forEach((f) => images.push({ type: 'image', data: f.data, mimeType: f.mimeType }));
        const when = frames.map((f) => `${f.atSeconds}s`).join(', ');
        parts.push(`[Attached video: ${d.path}${d.durationSeconds ? ` (${Math.round(d.durationSeconds)}s)` : ''}${frames.length ? ` — ${frames.length} frames sampled at ${when} are attached as images, in order` : ' — open it with your tools if needed'}]`);
        break;
      }
      case 'text': {
        const fence = d.content.includes('```') ? '````' : '```';
        parts.push(`<file path="${d.path}">\n${fence}${d.language || ''}\n${d.content}\n${fence}\n</file>${d.truncated ? '\n(file truncated)' : ''}`);
        break;
      }
      case 'audio':
        parts.push(`[Attached audio file: ${d.path}]`);
        break;
      default:
        parts.push(d.note === 'folder' ? `[Attached folder: ${d.path}]` : `[Attached file: ${d.path} — open it with your tools (read, or the right program for its type); its contents are not included here]`);
    }
  }
  const message = parts.filter(Boolean).join('\n\n') || (images.length ? 'See the attached image(s).' : '');
  return { message, images };
}

function loadHistory() {
  try { return JSON.parse(localStorage.getItem(historyKey()) || '[]').filter((x) => typeof x === 'string'); } catch { return []; }
}

function fuzzy(q, s) {
  let i = 0;
  for (const ch of s) if (ch === q[i]) i++;
  return i === q.length;
}

function highlightMatch(name, q) {
  if (!q) return esc(name);
  const i = name.toLowerCase().indexOf(q);
  if (i < 0) return esc(name);
  return esc(name.slice(0, i)) + '<mark>' + esc(name.slice(i, i + q.length)) + '</mark>' + esc(name.slice(i + q.length));
}
