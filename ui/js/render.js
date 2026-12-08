// Rendering: markdown (GFM tables, code, media), tool cards, rich `display` cards.

import { marked } from '../vendor/marked/marked.js';
import { toolCat } from './activity.js';
import DOMPurify from '../vendor/purify.es.mjs';
import { fileSrc, invoke } from './bridge.js';
import { h, ICONS, copyText, lightbox, toast, baseName, fmtBytes } from './ui.js';

marked.setOptions({ gfm: true, breaks: false });

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v|mkv|ogv)$/i;
const AUDIO_EXT = /\.(mp3|wav|ogg|flac|m4a|aac|opus)$/i;
const ABS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\|\/|~[\\/])/;

/** Shared context: current working dir for resolving relative paths. */
export const renderCtx = { cwd: '', home: '' };

export function resolvePath(p) {
  if (!p) return p;
  p = p.trim().replace(/^file:\/\/\/?/i, (m) => (/^[A-Za-z]:/.test(p.slice(m.length)) ? '' : '/'));
  try { p = decodeURI(p); } catch { /* keep */ }
  if (p.startsWith('~') && renderCtx.home) return renderCtx.home + p.slice(1);
  if (ABS_PATH.test(p)) return p;
  if (!renderCtx.cwd) return p;
  const sep = renderCtx.cwd.includes('\\') ? '\\' : '/';
  return renderCtx.cwd.replace(/[\\/]+$/, '') + sep + p.replace(/^\.[\\/]/, '').replace(/[\\/]/g, sep);
}

export function mediaKind(p) {
  if (IMAGE_EXT.test(p)) return 'image';
  if (VIDEO_EXT.test(p)) return 'video';
  if (AUDIO_EXT.test(p)) return 'audio';
  if (/\.pdf$/i.test(p)) return 'pdf';
  return null;
}

// ------------------------------------------------------------------ status pills
const TONES = {
  ok: /^(running|passed|pass|ok|success|succeeded|successful|done|complete|completed|active|online|healthy|ready|live|green|merged|deployed|verified|up)$/i,
  error: /^(failed|fail|failure|error|errored|broken|offline|crashed|down|red|rejected|blocked)$/i,
  warn: /^(pending|warning|warn|degraded|queued|waiting|partial|skipped|flaky|stale|yellow|in progress|building|loading)$/i,
  info: /^(info|new|beta|draft|preview)$/i,
};
export function toneOf(text) {
  const t = String(text ?? '').trim();
  if (!t || t.length > 18) return null;
  for (const [tone, re] of Object.entries(TONES)) if (re.test(t)) return tone;
  return null;
}
export function pill(text, tone = toneOf(text) || 'neutral') {
  const live = tone === 'ok' && /^(running|live|online|active)$/i.test(String(text).trim());
  return h('span.pill.' + tone + (live ? '.live' : ''), String(text));
}

// ------------------------------------------------------------------ markdown
export function mdToHtml(text) {
  const raw = marked.parse(String(text ?? ''), { async: false });
  return DOMPurify.sanitize(raw, { FORBID_TAGS: ['style', 'iframe', 'form', 'object', 'embed'], FORBID_ATTR: ['style'] });
}

/** Renders markdown into `el`. `final` enables syntax highlighting (skipped while streaming). */
export function renderMarkdown(el, text, { final = true } = {}) {
  // Autopilot's end-of-interview marker is for Sway, not for you.
  el.innerHTML = mdToHtml(String(text ?? '').replace(/\n*AUTOPILOT-SPEC-READY\s*$/, ''));
  enhance(el, final);
}

export function enhance(root, final = true) {
  root.querySelectorAll('pre > code').forEach((code) => decorateCode(code, final));
  root.querySelectorAll('table').forEach(decorateTable);
  root.querySelectorAll('img').forEach(decorateImage);
  root.querySelectorAll('a[href]').forEach(decorateLink);
  root.querySelectorAll(':not(pre) > code').forEach(decorateInlineCode);
}

function langOf(code) {
  const m = /language-([\w+#-]+)/.exec(code.className || '');
  return m ? m[1].toLowerCase() : '';
}

const LANG_ALIAS = { sh: 'bash', zsh: 'bash', shell: 'bash', console: 'bash', ps: 'powershell', ps1: 'powershell', pwsh: 'powershell', rs: 'rust', ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', py: 'python', yml: 'yaml', hlsl: 'glsl', wgsl: 'rust', toml: 'ini', jsonc: 'json', md: 'markdown', cs: 'csharp', 'c++': 'cpp', h: 'c', hpp: 'cpp', bat: 'dos', cmd: 'dos' };

export function highlight(codeEl, lang) {
  const hl = window.hljs;
  if (!hl) return;
  const l = LANG_ALIAS[lang] || lang;
  try {
    if (l && hl.getLanguage(l)) {
      codeEl.innerHTML = hl.highlight(codeEl.textContent, { language: l, ignoreIllegals: true }).value;
    } else if (!l && codeEl.textContent.length < 6000) {
      codeEl.innerHTML = hl.highlightAuto(codeEl.textContent).value;
    }
  } catch { /* leave plain */ }
}

function decorateCode(code, final) {
  const pre = code.parentElement;
  if (pre.parentElement?.classList.contains('code')) return;
  const lang = langOf(code);
  const copyBtn = h('button.icon-btn', { title: 'Copy', html: ICONS.copy });
  copyBtn.addEventListener('click', async () => {
    await copyText(code.textContent);
    copyBtn.innerHTML = ICONS.check;
    setTimeout(() => (copyBtn.innerHTML = ICONS.copy), 1200);
  });
  const wrap = h('div.code', h('div.code-head', h('span', lang || 'text'), copyBtn));
  pre.replaceWith(wrap);
  wrap.append(pre);
  if (final) highlight(code, lang);
}

const NUMERIC = /^[-+−]?[$€£¥]?\s?\d[\d,._\s]*(?:\.\d+)?\s?(?:%|[a-zA-Zµ/]{0,5})?$/;

function decorateTable(table) {
  if (table.parentElement?.classList.contains('table-wrap')) return;
  const wrap = h('div.table-wrap');
  table.replaceWith(wrap);
  wrap.append(table);
  const heads = [...table.querySelectorAll('thead th')];
  const rows = [...table.querySelectorAll('tbody tr')];
  heads.forEach((th, i) => {
    let align = (th.getAttribute('align') || '').toLowerCase();
    if (!align && i > 0) {
      const vals = rows.map((r) => (r.children[i]?.textContent || '').trim()).filter(Boolean);
      const numeric = vals.filter((v) => NUMERIC.test(v)).length;
      const avg = vals.reduce((a, v) => a + v.length, 0) / Math.max(1, vals.length);
      if (vals.length && (numeric / vals.length >= 0.6 || (heads.length <= 4 && avg <= 18))) align = 'right';
    }
    const cls = align === 'right' ? 'r' : align === 'center' ? 'c' : '';
    th.removeAttribute('align');
    if (cls) th.classList.add(cls);
    rows.forEach((r) => {
      const td = r.children[i];
      if (!td) return;
      td.removeAttribute('align');
      if (cls) td.classList.add(cls);
    });
  });
  rows.forEach((r) => [...r.children].forEach((td, i) => {
    if (i === 0 || td.children.length) return;
    const tone = toneOf(td.textContent);
    if (tone) td.replaceChildren(pill(td.textContent.trim(), tone));
  }));
}

function isRemote(src) { return /^(https?:|data:|blob:)/i.test(src); }

function decorateImage(img) {
  const src = img.getAttribute('src') || '';
  if (!src) return;
  if (!isRemote(src)) {
    const abs = resolvePath(src);
    if (VIDEO_EXT.test(abs)) {
      img.replaceWith(mediaEl(abs));
      return;
    }
    img.src = fileSrc(abs);
    img.dataset.path = abs;
  }
  img.loading = 'lazy';
  img.addEventListener('click', () => lightbox(img.src));
  img.addEventListener('error', () => {
    img.replaceWith(h('span.media-missing', `Image not found: ${img.dataset.path || src}`));
  }, { once: true });
}

function decorateLink(a) {
  const href = a.getAttribute('href') || '';
  a.addEventListener('click', (e) => {
    e.preventDefault();
    if (/^(https?:|mailto:)/i.test(href)) invoke('open_url', { url: href }).catch((err) => toast(String(err), 'error'));
    else if (href.startsWith('#')) document.getElementById(href.slice(1))?.scrollIntoView();
    else openLocal(resolvePath(href));
  });
  if (!/^(https?:|mailto:|#)/i.test(href)) {
    const abs = resolvePath(href);
    const kind = mediaKind(abs);
    if (kind === 'video' || kind === 'audio') a.after(mediaEl(abs));
  }
  a.title = href;
}

function decorateInlineCode(code) {
  const t = code.textContent.trim();
  if (t.length < 4 || t.length > 260 || /\s{2,}|\n/.test(t)) return;
  if (ABS_PATH.test(t) && /\.[A-Za-z0-9]{1,8}$/.test(t)) {
    code.classList.add('path');
    code.title = 'Open file';
    code.addEventListener('click', () => openLocal(resolvePath(t)));
  }
}

export function openLocal(path) {
  invoke('open_path', { path }).catch((err) => toast(`Couldn't open ${path}: ${err}`, 'error'));
}

// ------------------------------------------------------------------ media
export function mediaEl(path, { caption = true, size } = {}) {
  const abs = resolvePath(path);
  const kind = mediaKind(abs);
  const src = fileSrc(abs);
  let el;
  if (kind === 'image') {
    el = h('img', { src, alt: baseName(abs), loading: 'lazy' });
    el.addEventListener('click', () => lightbox(src));
  } else if (kind === 'video') {
    el = h('video', { src, controls: true, preload: 'metadata', playsInline: true });
  } else if (kind === 'audio') {
    el = h('audio', { src, controls: true, preload: 'metadata' });
  } else {
    el = h('div.media-missing', h('span', { html: ICONS.file }), ' ', baseName(abs));
  }
  const item = h('div.media-item', el);
  if (el.tagName === 'IMG' || el.tagName === 'VIDEO' || el.tagName === 'AUDIO') {
    el.addEventListener('error', () => {
      el.replaceWith(h('div.media-missing', `Can't load ${abs}`));
    }, { once: true });
  }
  if (caption) {
    item.append(h('div.media-cap',
      h('span', { title: abs }, abs + (size ? ` · ${fmtBytes(size)}` : '')),
      h('div.row',
        h('button.icon-btn', { title: 'Open', html: ICONS.open, on: { click: () => openLocal(abs) } }),
        h('button.icon-btn', { title: 'Show in folder', html: ICONS.folder, on: { click: () => invoke('reveal_path', { path: abs }).catch(() => {}) } }))));
  }
  return item;
}

// ------------------------------------------------------------------ rich display
/** Renders the `display` tool payload: table, status card, media, note. */
export function renderDisplay(d) {
  const out = h('div.rich');
  if (!d || typeof d !== 'object') return out;
  const fields = Array.isArray(d.fields) ? d.fields : [];
  const hasCard = fields.length > 0 || d.status;
  const table = d.table && Array.isArray(d.table.columns) ? d.table : null;

  if (table) {
    if (d.title && !hasCard) out.append(h('div.card-head', { style: { padding: '0 0 4px' } }, d.title));
    const align = Array.isArray(table.align) ? table.align : [];
    const t = h('table.rt');
    t.append(h('thead', h('tr', table.columns.map((c, i) => h('th' + alignCls(align[i], i), String(c))))));
    const tb = h('tbody');
    for (const row of table.rows || []) {
      tb.append(h('tr', (Array.isArray(row) ? row : [row]).map((cell, i) => {
        const text = cell == null ? '' : String(cell);
        const tone = i > 0 ? toneOf(text) : null;
        return h('td' + alignCls(align[i], i, table, text), tone ? pill(text, tone) : text);
      })));
    }
    t.append(tb);
    out.append(h('div.table-wrap', t));
  }

  if (hasCard) {
    const card = h('div.card');
    if (d.title || d.status) {
      const st = d.status ? (typeof d.status === 'string' ? { text: d.status } : d.status) : null;
      card.append(h('div.card-head', h('span', d.title || ''), st?.text ? pill(st.text, st.tone || toneOf(st.text) || 'neutral') : null));
    }
    const rows = h('div.card-rows');
    for (const f of fields) {
      const v = f.value == null ? '' : String(f.value);
      const tone = f.tone && f.tone !== 'none' ? f.tone : null;
      rows.append(h('div.card-row', h('span', String(f.label ?? '')), tone ? pill(v, tone) : h('span.v' + (f.muted ? '.muted' : ''), v)));
    }
    card.append(rows);
    out.append(card);
  }

  const media = (d.media || []).map((m) => (typeof m === 'string' ? { path: m } : m)).filter((m) => m?.path || m?.abs);
  if (media.length) {
    const grid = h('div.media-grid' + (media.length === 1 ? '.single' : ''));
    for (const m of media) {
      if (m.exists === false) grid.append(h('div.media-item', h('div.media-missing', `Not found: ${m.abs || m.path}`)));
      else grid.append(mediaEl(m.abs || m.path, { size: m.size }));
    }
    out.append(grid);
  }

  if (d.note) {
    const md = h('div.md');
    renderMarkdown(md, d.note);
    out.append(md);
  }
  return out;
}

function alignCls(a, i, table, sample) {
  if (a === 'right') return '.r';
  if (a === 'center') return '.c';
  if (a === 'left') return '';
  if (i === 0 || !table) return i === 0 ? '' : '.r';
  return '.r';
}

// ------------------------------------------------------------------ tool cards
const TOOL_ICON = {
  bash: ICONS.terminal,
  read: '<svg viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4z"/></svg>',
  write: '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M12 12v6M9 15h6"/></svg>',
  grep: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  find: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8 11h6"/></svg>',
  ls: ICONS.folder,
  display: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 10v10"/></svg>',
  brain_learn: '<svg viewBox="0 0 24 24"><path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-4.96.44 2.5 2.5 0 0 1-2.96-3.08 3 3 0 0 1-.34-5.58 2.5 2.5 0 0 1 1.32-4.24A2.5 2.5 0 0 1 9.5 2zM14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 4.96.44 2.5 2.5 0 0 0 2.96-3.08 3 3 0 0 0 .34-5.58 2.5 2.5 0 0 0-1.32-4.24A2.5 2.5 0 0 0 14.5 2z"/></svg>',
  progress: '<svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.5"/><circle cx="4.5" cy="12" r="1.5"/><circle cx="4.5" cy="18" r="1.5"/></svg>',
  default: '<svg viewBox="0 0 24 24"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/></svg>',
};

const LABEL = { brain_learn: 'Learned', brain_recall: 'Recall', brain_feedback: 'Judged lesson', brain_blackboard: 'Blackboard', progress: 'Plan', display: 'Display', bash: 'Run', read: 'Read', edit: 'Edit', write: 'Write', grep: 'Search', find: 'Find', ls: 'List', powershell: 'PowerShell' };

function shortPath(p) {
  if (!p) return '';
  const cwd = renderCtx.cwd?.replace(/[\\/]+$/, '');
  if (cwd && p.toLowerCase().startsWith(cwd.toLowerCase())) return p.slice(cwd.length).replace(/^[\\/]/, '') || '.';
  return p;
}

export function stripAnsi(s) {
  return String(s ?? '').replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\u001b\][^\u0007]*\u0007/g, '');
}

export function resultText(result) {
  const c = result?.content;
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) return '';
  return c.filter((b) => b?.type === 'text').map((b) => b.text).join('\n');
}
function resultImages(result) {
  return Array.isArray(result?.content) ? result.content.filter((b) => b?.type === 'image') : [];
}

function patchStats(patch) {
  let add = 0, del = 0;
  for (const line of String(patch || '').split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) add++;
    else if (line.startsWith('-')) del++;
  }
  return { add, del };
}

export function diffEl(patch) {
  const box = h('div.diff');
  for (const line of String(patch).split('\n')) {
    let cls = '';
    if (line.startsWith('@@')) cls = '.h';
    else if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('Index:') || line.startsWith('===')) cls = '.m';
    else if (line.startsWith('+')) cls = '.a';
    else if (line.startsWith('-')) cls = '.d';
    box.append(h('div' + cls, line || ' '));
  }
  return box;
}

function extLang(path) {
  const m = /\.([A-Za-z0-9]+)$/.exec(path || '');
  return m ? m[1].toLowerCase() : '';
}

function codeBlock(text, lang, maxLines = 400) {
  const lines = String(text).split('\n');
  const truncated = lines.length > maxLines;
  const code = h('code', truncated ? lines.slice(0, maxLines).join('\n') : text);
  const pre = h('pre.out', code);
  highlight(code, LANG_ALIAS[lang] || lang);
  const frag = h('div', pre);
  if (truncated) {
    frag.append(h('button.more-btn', {
      on: { click: (e) => { code.textContent = text; highlight(code, LANG_ALIAS[lang] || lang); e.target.remove(); } },
    }, `Show all ${lines.length} lines`));
  }
  return frag;
}

// Progress output (download bars, percentages): programs that aren't writing to a terminal print a new line
// for every step. Keep just the latest state, so a download reads as one line that updates in place.
const BAR = /[\s■□█▉▊▋▌▍▎▏▓▒░#=>\-━─╸╺·.*]+/g;
const isProgress = (l) => /\d(?:\.\d+)?\s?%|\d+(?:\.\d+)?\s*\/\s*\d+(?:\.\d+)?\s*[kKMG]i?B|[■█▓━]{3,}|\[[=#>\-. ]{5,}\]|\(\d+\/\d+\)/.test(l);
const shape = (l) => l.replace(/\d+(?:\.\d+)?/g, '0').replace(BAR, ' ').trim();

export function collapseProgress(text) {
  const out = [];
  let prevKey = null;
  for (let line of String(text ?? '').split('\n')) {
    // A carriage return redraws the line: only what came after the last one is on screen.
    if (line.includes('\r')) { const parts = line.split('\r').filter((x) => x.length); line = parts.length ? parts[parts.length - 1] : ''; }
    if (isProgress(line)) {
      const key = shape(line);
      if (key && key === prevKey) { out[out.length - 1] = line; continue; }
      prevKey = key;
    } else prevKey = null;
    out.push(line);
  }
  return out.join('\n');
}

function outBlock(text, maxLines = 600) {
  const clean = collapseProgress(stripAnsi(text));
  const lines = clean.split('\n');
  const pre = h('pre.out');
  if (lines.length > maxLines) {
    pre.textContent = lines.slice(-maxLines).join('\n');
    const wrap = h('div', h('button.more-btn', { style: { margin: '0 0 6px' }, on: { click: (e) => { pre.textContent = clean; e.target.remove(); } } }, `Showing last ${maxLines} of ${lines.length} lines · show all`), pre);
    return wrap;
  }
  pre.textContent = clean;
  return pre;
}

export class ToolCard {
  constructor(id, name, { expand = false } = {}) {
    this.id = id;
    this.name = name;
    this.args = {};
    this.rawArgs = '';
    this.status = 'pending';
    this.result = null;
    this.expandDefault = expand;
    this.userToggled = false;
    this.startedAt = 0;

    const nice = name.startsWith('mcp__') ? name.slice(5).replace('__', ' · ') : (LABEL[name] || name);
    this.sumEl = h('span.tool-sum');
    this.statusEl = h('span.tool-status', h('span.spinner'));
    this.head = h('button.tool-head', { 'aria-expanded': 'false' },
      h('span.tool-icon', { html: TOOL_ICON[name] || (name.startsWith('brain_') ? TOOL_ICON.brain_learn : TOOL_ICON.default) }),
      h('span.tool-name', nice), this.sumEl, this.statusEl, h('span', { html: ICONS.chevron }));
    this.body = h('div.tool-body');
    this.el = h('div.tool', { 'data-status': 'pending', 'data-tool': name, 'data-cat': toolCat(name), 'data-call': id }, this.head, this.body);
    if (name === 'display') this.el.classList.add('rich-tool');
    this.head.addEventListener('click', () => { this.userToggled = true; this.toggle(); });
    this.setOpen(expand);
  }

  toggle(force) { this.setOpen(force ?? !this.el.classList.contains('open')); }
  setOpen(open) {
    this.el.classList.toggle('open', open);
    this.head.setAttribute('aria-expanded', String(open));
  }
  setExpandDefault(expand) {
    this.expandDefault = expand;
    if (!this.userToggled) this.setOpen(expand || this.#wantsOpen());
  }
  #wantsOpen() {
    if (this.status === 'error') return true;
    if (this.name === 'edit' && this.status === 'ok') return true;
    if (this.name === 'write' && mediaKind(this.args?.path || '')) return true;
    if (this.name === 'bash' && this.status === 'running') return true;
    return false;
  }
  #autoOpen() { if (!this.userToggled) this.setOpen(this.expandDefault || this.#wantsOpen()); }

  /** Argument JSON streaming in (toolcall_delta). */
  appendArgs(delta) {
    this.rawArgs += delta;
    try { this.args = JSON.parse(this.rawArgs); } catch { /* partial */ }
    this.#renderSummary();
    if (this.name === 'write' || this.name === 'bash') this.#renderBody();
  }

  setCall(call) {
    if (call?.arguments && typeof call.arguments === 'object') this.args = call.arguments;
    this.#renderSummary();
    this.#renderBody();
  }

  start(args) {
    if (args) this.args = args;
    this.status = 'running';
    this.startedAt = performance.now();
    this.el.dataset.status = 'running';
    this.statusEl.replaceChildren(h('span.spinner'));
    this.#renderSummary();
    this.#renderBody();
    this.#autoOpen();
  }

  update(partial) {
    this.partial = partial;
    this.#renderBody();
  }

  finish(result, isError, durationMs) {
    this.result = result;
    this.status = isError ? 'error' : 'ok';
    this.el.dataset.status = this.status;
    const ms = durationMs ?? (this.startedAt ? performance.now() - this.startedAt : null);
    const dur = ms != null ? (ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`) : '';
    this.statusEl.replaceChildren(
      dur ? h('span', dur) : '',
      h('span' + (isError ? '.st-err' : '.st-ok'), { html: isError ? ICONS.error : ICONS.check }));
    this.#renderSummary();
    this.#renderBody();
    this.#autoOpen();
  }

  #renderSummary() {
    const a = this.args || {};
    let s = '';
    switch (this.name) {
      case 'bash': case 'powershell': s = a.command || ''; break;
      case 'read': {
        s = shortPath(a.path);
        if (a.offset || a.limit) s += `:${a.offset || 1}${a.limit ? '–' + ((a.offset || 1) + a.limit - 1) : ''}`;
        break;
      }
      case 'write': {
        s = shortPath(a.path);
        if (typeof a.content === 'string') s += `  (${a.content.split('\n').length} lines)`;
        break;
      }
      case 'edit': {
        this.sumEl.replaceChildren(shortPath(a.path));
        const patch = this.result?.details?.patch || this.result?.details?.diff;
        if (patch) {
          const { add, del } = patchStats(patch);
          this.sumEl.append('  ', h('span.add', `+${add}`), ' ', h('span.del', `−${del}`));
        } else if (Array.isArray(a.edits)) this.sumEl.append(`  (${a.edits.length} edit${a.edits.length === 1 ? '' : 's'})`);
        return;
      }
      case 'grep': s = `${a.pattern ?? ''}${a.path ? '  in ' + shortPath(a.path) : ''}${a.glob ? '  ' + a.glob : ''}`; break;
      case 'find': s = `${a.pattern ?? ''}${a.path ? '  in ' + shortPath(a.path) : ''}`; break;
      case 'ls': s = shortPath(a.path || '.'); break;
      case 'display': s = a.title || ''; break;
      case 'brain_learn': s = a.rule || a.title || ''; break;
      case 'brain_recall': s = a.query || ''; break;
      case 'brain_feedback': s = `${a.verdict || ''} · ${a.lesson_id || ''}`; break;
      case 'progress': {
        const steps = Array.isArray(a.steps) ? a.steps : [];
        const done = steps.filter((x) => x.status === 'done').length;
        const active = steps.find((x) => x.status === 'active');
        s = steps.length ? `${done}/${steps.length} done${active ? ' · ' + active.title : done === steps.length ? ' · complete' : ''}` : '';
        break;
      }
      default: {
        const first = Object.values(a).find((v) => typeof v === 'string');
        s = first ? first.slice(0, 160) : '';
      }
    }
    this.sumEl.textContent = s.replace(/\s+/g, ' ');
  }

  #renderBody() {
    const a = this.args || {};
    const res = this.result || this.partial;
    const text = res ? resultText(res) : '';
    const secs = [];
    const sec = (label, ...kids) => h('div.tool-sec', label ? h('div.tool-label', label) : null, ...kids);

    switch (this.name) {
      case 'bash':
      case 'powershell': {
        if (a.command || this.rawArgs) secs.push(sec(null, h('pre.out.cmd', a.command ?? this.rawArgs)));
        if (text) secs.push(sec(this.status === 'running' ? 'Output (live)' : 'Output', outBlock(text)));
        else if (this.status === 'ok') secs.push(sec(null, h('div', { style: { color: 'var(--muted)', fontSize: '12.5px' } }, 'No output')));
        break;
      }
      case 'edit': {
        const patch = this.result?.details?.patch || this.result?.details?.diff;
        if (patch) secs.push(sec(null, diffEl(patch)));
        else if (Array.isArray(a.edits)) {
          const lines = a.edits.flatMap((e) => [
            ...String(e.oldText ?? '').split('\n').map((l) => '-' + l),
            ...String(e.newText ?? '').split('\n').map((l) => '+' + l), '']);
          secs.push(sec(null, diffEl(lines.join('\n'))));
        }
        if (this.status === 'error' && text) secs.push(sec('Error', outBlock(text)));
        break;
      }
      case 'write': {
        const kind = mediaKind(a.path || '');
        if (kind && this.status === 'ok') secs.push(sec(null, mediaEl(a.path)));
        else if (typeof a.content === 'string') secs.push(sec(null, codeBlock(a.content, extLang(a.path), 300)));
        if (this.status === 'error' && text) secs.push(sec('Error', outBlock(text)));
        break;
      }
      case 'read': {
        const imgs = resultImages(res);
        if (imgs.length) secs.push(sec(null, h('div.media-grid', imgs.map((im) => mediaEl(`data:${im.mimeType};base64,${im.data}`, { caption: false })))));
        if (text) secs.push(sec(null, this.status === 'error' ? outBlock(text) : codeBlock(text, extLang(a.path), 400)));
        break;
      }
      case 'progress': {
        const steps = Array.isArray(a.steps) ? a.steps : [];
        secs.push(sec(null, h('ol.mini-steps', steps.map((x) => h('li.' + (x.status || 'pending'), x.title)))));
        break;
      }
      case 'display': {
        const d = this.result?.details?.display || this.result?.details || (this.status !== 'ok' ? a : null);
        secs.push(sec(null, renderDisplay(d && (d.table || d.fields || d.media || d.note || d.status) ? d : a)));
        if (this.status === 'error' && text) secs.push(sec('Error', outBlock(text)));
        break;
      }
      default: {
        if (Object.keys(a).length) secs.push(sec('Arguments', h('pre.out', JSON.stringify(a, null, 2))));
        else if (this.rawArgs) secs.push(sec('Arguments', h('pre.out', this.rawArgs)));
        const imgs = resultImages(res);
        if (imgs.length) secs.push(sec(null, h('div.media-grid', imgs.map((im) => mediaEl(`data:${im.mimeType};base64,${im.data}`, { caption: false })))));
        if (text) secs.push(sec('Result', outBlock(text)));
      }
    }
    this.body.replaceChildren(...secs);
  }
}
