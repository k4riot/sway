// Highlight reels: one click turns a finished task into a ~25-second video for TikTok, Shorts, Reels or X.
// The story comes from the chat itself (the prompt, every file edited and command run, tests, the last screenshot,
// time, models and cost). It's drawn on a canvas and recorded in the app with MediaRecorder, so it needs no
// ffmpeg, no upload and no account. A small Sway watermark and an end card link back to the project.

import { handoffTitle } from './handoff.js';

const ACCENT = '#e07a4f';
const SANS = '"Segoe UI Variable Display", "Segoe UI", Inter, system-ui, -apple-system, sans-serif';
const MONO = '"Cascadia Code", "Cascadia Mono", Consolas, "JetBrains Mono", monospace';
const REPO = 'github.com/k4riot/sway';
const LOOK = new Set(['read', 'grep', 'find', 'ls', 'glob', 'search', 'web_search', 'web_fetch', 'recall_chat']);

const textOf = (content) => typeof content === 'string' ? content : (content || []).filter((c) => c?.type === 'text').map((c) => c.text || '').join('\n');
const lines = (s) => (s ? String(s).split('\n').length : 0);
const base = (p) => String(p || '').split(/[\\/]/).filter(Boolean).slice(-2).join('/');

/** The task in one line: the user's words, without Autopilot or hand-off wrappers. */
export function cleanTask(text) {
  const t = String(text || '');
  const ho = handoffTitle(t);
  if (ho) return ho.replace(/^↪\s*/, '');
  const ap = /^\[Sway Autopilot\] [\s\S]*?"{3}\n([\s\S]*?)\n"{3}/.exec(t)?.[1];
  return (ap || t).replace(/\s+/g, ' ').trim();
}

function countPatch(patch) {
  let add = 0, del = 0;
  for (const l of String(patch).split('\n')) {
    if (l.startsWith('+++') || l.startsWith('---')) continue;
    if (l.startsWith('+')) add++;
    else if (l.startsWith('-')) del++;
  }
  return { add, del };
}

function testsIn(out) {
  const s = String(out || '');
  let best = 0;
  for (const re of [/(\d+)\s+(?:tests?\s+)?passed/gi, /# pass\s+(\d+)/gi, /tests?:\s+(\d+)\s+passed/gi, /(\d+)\s+passing/gi]) {
    for (const m of s.matchAll(re)) best = Math.max(best, Number(m[1]) || 0);
  }
  const failed = /(\d+)\s+failed/i.exec(s);
  return { passed: best, failed: failed ? Number(failed[1]) : 0 };
}

/**
 * Everything a reel shows, from the chat's messages.
 * `nameOf(modelId, provider)` turns a model id into a display name.
 */
export function storyFrom(messages, { nameOf = (id) => id, title = '' } = {}) {
  const msgs = messages || [];
  const results = new Map();
  for (const m of msgs) if (m?.role === 'toolResult') results.set(m.toolCallId, m);
  const firstUser = msgs.find((m) => m?.role === 'user' && textOf(m.content).trim());
  const steps = [];
  const files = new Map();
  const models = [];
  let looks = 0, cost = 0, tests = 0, failedTests = 0, image = null, summary = '';
  let start = Infinity, end = 0;
  for (const m of msgs) {
    if (m?.timestamp) { start = Math.min(start, m.timestamp); end = Math.max(end, m.timestamp); }
    if (m?.role === 'toolResult') {
      for (const c of m.content || []) if (c?.type === 'image' && c.data) image = `data:${c.mimeType || 'image/png'};base64,${c.data}`;
    }
    if (m?.role !== 'assistant') continue;
    cost += Number(m.usage?.cost?.total) || 0;
    if (m.model) {
      const name = nameOf(m.model, m.provider) || m.model;
      if (!models.includes(name)) models.push(name);
    }
    const said = textOf(m.content).trim();
    if (said) summary = said;
    for (const c of m.content || []) {
      if (c?.type !== 'toolCall') continue;
      const a = c.arguments || {};
      const r = results.get(c.id);
      const name = String(c.name || '').toLowerCase();
      if (name === 'edit') {
        const patch = r?.details?.patch || r?.details?.diff;
        let n = patch ? countPatch(patch) : null;
        if (!n) {
          const edits = Array.isArray(a.edits) ? a.edits : [{ oldText: a.oldText ?? a.old_string, newText: a.newText ?? a.new_string }];
          n = edits.reduce((t, e) => ({ add: t.add + lines(e?.newText), del: t.del + lines(e?.oldText) }), { add: 0, del: 0 });
        }
        const file = a.path || a.file_path || '';
        if (r?.isError) continue;
        steps.push({ kind: 'edit', text: base(file), add: n.add, del: n.del, patch: patch || null });
        files.set(file, true);
      } else if (name === 'write') {
        const file = a.path || a.file_path || '';
        if (r?.isError) continue;
        steps.push({ kind: 'new', text: base(file), add: lines(a.content), del: 0, content: String(a.content || '').slice(0, 1200) });
        files.set(file, true);
      } else if (name === 'bash') {
        const cmd = String(a.command || '').split('\n')[0].trim();
        if (!cmd) continue;
        const t = testsIn(textOf(r?.content));
        if (t.passed) tests = t.passed;
        failedTests = t.failed;
        steps.push({ kind: t.passed && !r?.isError ? 'test' : r?.isError ? 'fail' : 'run', text: cmd.slice(0, 80), passed: t.passed });
      } else if (LOOK.has(name)) {
        looks++;
      }
    }
  }
  const add = steps.reduce((t, s) => t + (s.add || 0), 0);
  const del = steps.reduce((t, s) => t + (s.del || 0), 0);
  // The agent's last words as prose: no code blocks, tables, headings or lists of paths.
  const plain = summary.replace(/```[\s\S]*?```/g, '\n').split('\n')
    .filter((l) => l.trim() && !/^\s*\|/.test(l) && !/^\s*[-:| ]{3,}$/.test(l) && !/^\s*#/.test(l))
    .join(' ').replace(/[*_`>|]/g, ' ').replace(/\s+/g, ' ').trim();
  return {
    task: cleanTask(title || textOf(firstUser?.content)) || 'Build something',
    steps,
    looks,
    files: files.size,
    add,
    del,
    commands: steps.filter((s) => s.kind !== 'edit' && s.kind !== 'new').length,
    tests: failedTests ? 0 : tests,
    image,
    models: models.slice(0, 3),
    cost,
    durationMs: Number.isFinite(start) && end > start ? end - start : 0,
    summary: (/^(.{20,160}?[.!?])(\s|$)/.exec(plain)?.[1] || plain.slice(0, 150)).trim(),
  };
}

/** Whether a chat has enough in it for a reel (something was built or changed). */
export function reelWorthy(story) {
  return !!story && (story.files > 0 || story.steps.length >= 2);
}

export function fmtDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

export function fmtMoney(c) {
  if (!c || c < 0.005) return '$0';
  return c < 10 ? `$${c.toFixed(2)}` : `$${Math.round(c)}`;
}

/** A ready-to-paste post caption. */
export function caption(story) {
  const t = story.task.length > 90 ? story.task.slice(0, 87) + '…' : story.task;
  const bits = [story.durationMs ? fmtDuration(story.durationMs) : '', story.files ? `${story.files} file${story.files === 1 ? '' : 's'}` : '', story.tests ? `${story.tests} tests passing` : '', fmtMoney(story.cost) === '$0' ? '$0 spent' : ''].filter(Boolean);
  return `I asked AI to "${t}"${bits.length ? ` (${bits.join(', ')})` : ''}. Built with Sway, the free open-source AI coding app: ${REPO}\n#ai #coding #buildinpublic #vibecoding #sway`;
}

// ---- drawing --------------------------------------------------------------------------------------------

const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
const clamp01 = (x) => Math.min(1, Math.max(0, x));

function wrap(ctx, text, maxW, maxLines = 99) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const out = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width <= maxW || !cur) cur = next;
    else { out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  if (out.length > maxLines) {
    const kept = out.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last && ctx.measureText(last + '…').width > maxW) last = last.slice(0, -1);
    kept[maxLines - 1] = last.replace(/\s+\S*$/, '') + '…';
    return kept;
  }
  return out;
}

function clip(ctx, text, maxW) {
  let s = String(text);
  if (ctx.measureText(s).width <= maxW) return s;
  while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
  return s + '…';
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const KIND = {
  edit: { icon: '✎', color: ACCENT, label: 'Edited' },
  new: { icon: '+', color: '#4fd18b', label: 'Created' },
  run: { icon: '$', color: '#6ea8ff', label: '' },
  test: { icon: '✓', color: '#4fd18b', label: '' },
  fail: { icon: '!', color: '#ff6b6b', label: '' },
};

export const FORMATS = {
  vertical: { w: 1080, h: 1920, label: 'Vertical 9:16', sub: 'TikTok, Shorts, Reels' },
  wide: { w: 1920, h: 1080, label: 'Wide 16:9', sub: 'X, YouTube, LinkedIn' },
};

export class Reel {
  constructor(story, format = 'vertical') {
    this.s = story;
    const f = FORMATS[format] || FORMATS.vertical;
    this.W = f.w;
    this.H = f.h;
    this.vertical = f.h > f.w;
    this.u = Math.min(this.W, this.H) / 1080;
    const pad = this.vertical ? 96 : 150;
    this.col = this.vertical
      ? { x: pad, y: 250, w: this.W - pad * 2, h: this.H - 250 - 330 }
      : { x: pad, y: 120, w: this.W - pad * 2, h: this.H - 120 - 150 };
    // Steps worth showing: the work, not every file read.
    const shown = story.steps.slice(-40);
    this.feed = story.looks ? [{ kind: 'run', text: `Read ${story.looks} file${story.looks === 1 ? '' : 's'} and searched the code`, look: true }, ...shown] : shown;
    this.hasResult = !!(story.image || story.tests || story.steps.some((s) => s.patch || s.content) || story.summary);
    const scenes = [['hook', 3.4], ['work', this.feed.length ? Math.min(10, 4.5 + this.feed.length * 0.35) : 0], ['result', this.hasResult ? 5.2 : 0], ['stats', 3.8], ['outro', 3]];
    this.scenes = [];
    let t = 0;
    for (const [name, d] of scenes) if (d > 0) { this.scenes.push({ name, t0: t, d }); t += d; }
    this.duration = t;
    this.img = null;
  }

  async load() {
    if (!this.s.image) return;
    await new Promise((res) => {
      const im = new Image();
      im.onload = () => { this.img = im; res(); };
      im.onerror = () => res();
      im.src = this.s.image;
    });
  }

  font(px, weight = 700, mono = false) { return `${weight} ${Math.round(px * this.u)}px ${mono ? MONO : SANS}`; }

  /** Draws the frame at `t` seconds. */
  draw(ctx, t) {
    const { W, H } = this;
    this.bg(ctx, t);
    for (const sc of this.scenes) {
      const local = t - sc.t0;
      if (local < -0.01 || local > sc.d + 0.4) continue;
      const fadeIn = ease(local / 0.45);
      const fadeOut = 1 - clamp01((local - sc.d) / 0.4);
      const alpha = Math.min(fadeIn, fadeOut);
      if (alpha <= 0) continue;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(0, (1 - fadeIn) * 40 * this.u);
      this[sc.name](ctx, local, sc.d);
      ctx.restore();
    }
    const outro = this.scenes.find((s) => s.name === 'outro');
    if (!outro || t < outro.t0) this.watermark(ctx);
    this.progressBar(ctx, t);
    void W; void H;
  }

  bg(ctx, t) {
    const { W, H } = this;
    ctx.fillStyle = '#0c0c0e';
    ctx.fillRect(0, 0, W, H);
    const glow = (x, y, r, c) => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, c);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    };
    glow(W * (0.15 + 0.08 * Math.sin(t * 0.4)), H * (0.12 + 0.05 * Math.cos(t * 0.3)), Math.max(W, H) * 0.55, 'rgba(224,122,79,0.22)');
    glow(W * (0.9 - 0.06 * Math.cos(t * 0.35)), H * (0.88 - 0.05 * Math.sin(t * 0.25)), Math.max(W, H) * 0.5, 'rgba(120,90,255,0.16)');
    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    const step = 54 * this.u;
    for (let y = step / 2; y < H; y += step) for (let x = step / 2; x < W; x += step) ctx.fillRect(x, y, 2 * this.u, 2 * this.u);
  }

  label(ctx, text, x, y) {
    ctx.font = this.font(26, 800);
    ctx.fillStyle = ACCENT;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    const spaced = text.split('').join(String.fromCharCode(8202));
    ctx.fillText(spaced, x, y);
  }

  logo(ctx, x, y, size) {
    const g = ctx.createLinearGradient(x, y, x + size, y + size);
    g.addColorStop(0, '#f39a6b');
    g.addColorStop(1, '#c4552a');
    roundRect(ctx, x, y, size, size, size * 0.26);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = size * 0.075;
    ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const yy = y + size * (0.34 + i * 0.16);
      ctx.beginPath();
      for (let k = 0; k <= 20; k++) {
        const xx = x + size * (0.22 + 0.56 * (k / 20));
        const off = Math.sin((k / 20) * Math.PI * 2) * size * 0.045;
        if (k === 0) ctx.moveTo(xx, yy + off); else ctx.lineTo(xx, yy + off);
      }
      ctx.stroke();
    }
  }

  watermark(ctx) {
    const s = 44 * this.u;
    const x = this.W - s - 40 * this.u - 110 * this.u;
    const y = this.H - s - (this.vertical ? 120 : 44) * this.u;
    ctx.save();
    ctx.globalAlpha *= 0.8;
    this.logo(ctx, x, y, s);
    ctx.font = this.font(34, 700);
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('sway', x + s + 12 * this.u, y + s / 2 + 1);
    ctx.restore();
  }

  progressBar(ctx, t) {
    const h = 6 * this.u;
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(0, 0, this.W, h);
    ctx.fillStyle = ACCENT;
    ctx.fillRect(0, 0, this.W * clamp01(t / this.duration), h);
  }

  hook(ctx, t) {
    const { col } = this;
    const top = this.vertical ? col.y + 260 * this.u : this.H * 0.3;
    this.label(ctx, 'I ASKED AI TO…', col.x, top);
    // Type the prompt out, then hold.
    const full = this.s.task;
    let size = this.vertical ? 84 : 76;
    let ls;
    for (;;) {
      ctx.font = this.font(size, 800);
      ls = wrap(ctx, full, col.w, 99);
      if (ls.length <= (this.vertical ? 7 : 4) || size <= 44) break;
      size -= 4;
    }
    ls = wrap(ctx, full, col.w, this.vertical ? 7 : 4);
    const chars = Math.floor(ease(t / 1.8) * ls.join(' ').length);
    let used = 0;
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'top';
    const lh = size * 1.18 * this.u;
    ls.forEach((l, i) => {
      const n = Math.max(0, Math.min(l.length, chars - used));
      used += l.length + 1;
      ctx.fillText(l.slice(0, n), col.x, top + 40 * this.u + i * lh);
      if (n > 0 && n < l.length && Math.floor(t * 3) % 2 === 0) {
        const w = ctx.measureText(l.slice(0, n)).width;
        ctx.fillStyle = ACCENT;
        ctx.fillRect(col.x + w + 6 * this.u, top + 40 * this.u + i * lh + 6 * this.u, 6 * this.u, size * this.u);
        ctx.fillStyle = '#fff';
      }
    });
    const after = top + 40 * this.u + ls.length * lh + 50 * this.u;
    if (t > 1.9) {
      ctx.save();
      ctx.globalAlpha *= ease((t - 1.9) / 0.5);
      ctx.font = this.font(36, 500);
      ctx.fillStyle = 'rgba(255,255,255,0.62)';
      const who = this.s.models.length ? this.s.models.join(' + ') : 'an AI agent';
      ctx.fillText(clip(ctx, `…then let ${who} build it in Sway.`, col.w), col.x, after);
      ctx.restore();
    }
  }

  work(ctx, t, d) {
    const { col, u } = this;
    const top = col.y + (this.vertical ? 60 : 20) * u;
    this.label(ctx, 'THE WORK', col.x, top);
    const revealT = Math.max(0.5, d - 1.6);
    const shownN = Math.min(this.feed.length, Math.floor(clamp01(t / revealT) * this.feed.length + 0.999));
    // Elapsed clock, mapped from the real duration.
    if (this.s.durationMs) {
      ctx.font = this.font(30, 700, true);
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.textAlign = 'right';
      ctx.fillText(`⏱ ${fmtDuration(this.s.durationMs * clamp01(t / revealT))}`, col.x + col.w, top);
      ctx.textAlign = 'left';
    }
    const rowH = (this.vertical ? (this.feed.length <= 5 ? 136 : 104) : 86) * u;
    const listTop = top + 40 * u;
    const counterH = (this.vertical ? 200 : 150) * u;
    const visible = Math.max(3, Math.floor((col.h - (listTop - col.y) - counterH - 30 * u) / rowH));
    const first = Math.max(0, shownN - visible);
    for (let i = first; i < shownN; i++) {
      const st = this.feed[i];
      const k = KIND[st.kind] || KIND.run;
      const appear = clamp01((t - (i / this.feed.length) * revealT) / 0.3);
      const y = listTop + (i - first) * rowH + (1 - ease(appear)) * 30 * u;
      ctx.save();
      ctx.globalAlpha *= ease(appear) * (st.look ? 0.75 : 1);
      roundRect(ctx, col.x, y, col.w, rowH - 18 * u, 18 * u);
      ctx.fillStyle = 'rgba(255,255,255,0.055)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 2 * u;
      ctx.stroke();
      const cy = y + (rowH - 18 * u) / 2;
      const chip = 52 * u;
      roundRect(ctx, col.x + 18 * u, cy - chip / 2, chip, chip, 14 * u);
      ctx.fillStyle = k.color + '33';
      ctx.fill();
      ctx.fillStyle = k.color;
      ctx.font = this.font(30, 800, true);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(k.icon, col.x + 18 * u + chip / 2, cy + 1);
      ctx.textAlign = 'left';
      const right = st.add || st.del ? `+${st.add}${st.del ? ` −${st.del}` : ''}` : st.passed ? `${st.passed} passed` : '';
      ctx.font = this.font(28, 700, true);
      const rw = right ? ctx.measureText(right).width + 24 * u : 0;
      ctx.font = this.font(this.vertical ? (this.feed.length <= 5 ? 36 : 32) : 30, st.kind === 'run' || st.kind === 'test' || st.kind === 'fail' ? 500 : 650, st.kind !== 'edit' && st.kind !== 'new' ? true : false);
      ctx.fillStyle = '#f2f2f2';
      const prefix = k.label ? `${k.label} ` : '';
      const tx = col.x + 18 * u + chip + 20 * u;
      ctx.fillText(clip(ctx, prefix + st.text, col.x + col.w - tx - rw - 18 * u), tx, cy + 1);
      if (right) {
        ctx.font = this.font(28, 700, true);
        ctx.textAlign = 'right';
        ctx.fillStyle = st.passed ? '#4fd18b' : '#4fd18b';
        if (st.del && !st.passed) {
          const delTxt = ` −${st.del}`;
          ctx.fillStyle = '#ff6b6b';
          ctx.fillText(delTxt, col.x + col.w - 22 * u, cy + 1);
          const dw = ctx.measureText(delTxt).width;
          ctx.fillStyle = '#4fd18b';
          ctx.fillText(`+${st.add}`, col.x + col.w - 22 * u - dw, cy + 1);
        } else {
          ctx.fillText(right, col.x + col.w - 22 * u, cy + 1);
        }
        ctx.textAlign = 'left';
      }
      ctx.restore();
    }
    // Counters that tick up with the feed.
    const done = this.feed.slice(0, shownN);
    const fileN = new Set(done.filter((s) => s.kind === 'edit' || s.kind === 'new').map((s) => s.text)).size;
    const addN = done.reduce((a, s) => a + (s.add || 0), 0);
    const cmdN = done.filter((s) => !s.look && (s.kind === 'run' || s.kind === 'test' || s.kind === 'fail')).length;
    const cells = [[String(fileN), fileN === 1 ? 'file' : 'files'], [`+${addN}`, 'lines'], [String(cmdN), cmdN === 1 ? 'command' : 'commands']];
    const cy = col.y + col.h - counterH;
    const cw = (col.w - 2 * 24 * u) / 3;
    cells.forEach(([v, l], i) => {
      const x = col.x + i * (cw + 24 * u);
      roundRect(ctx, x, cy, cw, counterH, 24 * u);
      ctx.fillStyle = i === 1 ? 'rgba(79,209,139,0.12)' : 'rgba(255,255,255,0.06)';
      ctx.fill();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.font = this.font(this.vertical ? 76 : 60, 800);
      ctx.fillStyle = i === 1 ? '#4fd18b' : '#fff';
      ctx.fillText(v, x + cw / 2, cy + counterH * 0.56);
      ctx.font = this.font(28, 600);
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.fillText(l, x + cw / 2, cy + counterH * 0.82);
      ctx.textAlign = 'left';
    });
  }

  result(ctx, t, d) {
    const { col, u } = this;
    const top = col.y + (this.vertical ? 60 : 20) * u;
    this.label(ctx, 'THE RESULT', col.x, top);
    const boxY = top + 40 * u;
    const footH = (this.s.tests || this.s.summary ? (this.vertical ? 260 : 150) : 0) * u;
    let boxH = col.h - (boxY - col.y) - footH - 20 * u;
    if (!this.img) boxH = Math.min(boxH, this.codeHeight());
    roundRect(ctx, col.x, boxY, col.w, boxH, 28 * u);
    ctx.fillStyle = '#16161a';
    ctx.fill();
    ctx.save();
    roundRect(ctx, col.x, boxY, col.w, boxH, 28 * u);
    ctx.clip();
    if (this.img) {
      // Slow zoom on the last screenshot.
      const im = this.img;
      const z = 1 + 0.06 * (t / d);
      const sc = Math.min(col.w / im.width, boxH / im.height) * z;
      const w = im.width * sc, h = im.height * sc;
      ctx.drawImage(im, col.x + (col.w - w) / 2, boxY + (boxH - h) / 2, w, h);
    } else {
      this.code(ctx, t, col.x, boxY, col.w, boxH);
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 2 * u;
    roundRect(ctx, col.x, boxY, col.w, boxH, 28 * u);
    ctx.stroke();
    let fy = boxY + boxH + 30 * u;
    if (this.s.tests) {
      const pop = ease(clamp01((t - 0.8) / 0.4));
      ctx.save();
      ctx.globalAlpha *= pop;
      const txt = `✓  ${this.s.tests} tests passing`;
      ctx.font = this.font(40, 800);
      const w = ctx.measureText(txt).width + 60 * u;
      roundRect(ctx, col.x, fy, w, 80 * u, 40 * u);
      ctx.fillStyle = 'rgba(79,209,139,0.16)';
      ctx.fill();
      ctx.fillStyle = '#4fd18b';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, col.x + 30 * u, fy + 41 * u);
      ctx.restore();
      fy += 110 * u;
    }
    if (this.s.summary && (this.vertical || !this.s.tests)) {
      ctx.save();
      ctx.globalAlpha *= ease(clamp01((t - 1.2) / 0.5));
      ctx.font = this.font(34, 500);
      ctx.fillStyle = 'rgba(255,255,255,0.78)';
      ctx.textBaseline = 'top';
      wrap(ctx, `“${this.s.summary}”`, col.w, 2).forEach((l, i) => ctx.fillText(l, col.x, fy + i * 44 * u));
      ctx.restore();
    }
  }

  biggest() {
    return [...this.s.steps].filter((s) => s.patch || s.content).sort((a, b) => (b.add + b.del) - (a.add + a.del))[0] || null;
  }

  codeLines(pick) {
    return pick.patch
      ? pick.patch.split('\n').filter((l) => !/^(\+\+\+|---|diff |index |@@)/.test(l))
      : pick.content.split('\n').map((l) => '+' + l);
  }

  codeHeight() {
    const pick = this.biggest();
    const lh = (this.vertical ? 46 : 40) * this.u;
    if (!pick) return 420 * this.u;
    return Math.max(320 * this.u, 110 * this.u + Math.min(this.codeLines(pick).length, 24) * lh);
  }

  /** The biggest change, as code scrolling into view (used when there's no screenshot). */
  code(ctx, t, x, y, w, h) {
    const u = this.u;
    const pick = this.biggest();
    if (!pick) {
      ctx.font = this.font(160, 800);
      ctx.fillStyle = '#4fd18b';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('✓', x + w / 2, y + h / 2);
      ctx.textAlign = 'left';
      return;
    }
    const src = this.codeLines(pick);
    ctx.font = this.font(this.vertical ? 30 : 26, 600, true);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.textBaseline = 'top';
    ctx.fillText(pick.text, x + 30 * u, y + 26 * u);
    const lh = (this.vertical ? 46 : 40) * u;
    const avail = Math.floor((h - 90 * u) / lh);
    const shown = Math.min(src.length, avail, Math.floor(ease(t / 2.4) * Math.min(src.length, avail)) + 1);
    ctx.font = this.font(this.vertical ? 31 : 25, 500, true);
    for (let i = 0; i < shown; i++) {
      const l = src[i];
      const yy = y + (this.vertical ? 86 : 76) * u + i * lh;
      const add = l.startsWith('+'), del = l.startsWith('-');
      if (add || del) {
        ctx.fillStyle = add ? 'rgba(79,209,139,0.13)' : 'rgba(255,107,107,0.13)';
        ctx.fillRect(x, yy - 4 * u, w, lh);
      }
      ctx.fillStyle = add ? '#9ff0c3' : del ? '#ffb3b3' : 'rgba(255,255,255,0.7)';
      ctx.fillText(clip(ctx, l.replace(/\t/g, '  '), w - 60 * u), x + 30 * u, yy);
    }
  }

  stats(ctx, t) {
    const { col, u, s } = this;
    const top = col.y + (this.vertical ? 200 : 20) * u;
    this.label(ctx, 'THE RECEIPT', col.x, top);
    const free = fmtMoney(s.cost) === '$0';
    const cells = [
      [s.durationMs ? fmtDuration(s.durationMs) : '—', 'start to finish'],
      [String(s.files), s.files === 1 ? 'file changed' : 'files changed'],
      [`+${s.add}`, 'lines of code'],
      [fmtMoney(s.cost), free ? 'spent' : 'spent on AI'],
    ];
    const cols = 2;
    const gap = 24 * u;
    const cw = (col.w - gap) / cols;
    const ch = (this.vertical ? 250 : 210) * u;
    cells.forEach(([v, l], i) => {
      const x = col.x + (i % cols) * (cw + gap);
      const y = top + 40 * u + Math.floor(i / cols) * (ch + gap);
      const pop = ease(clamp01((t - i * 0.18) / 0.4));
      ctx.save();
      ctx.globalAlpha *= pop;
      roundRect(ctx, x, y, cw, ch, 26 * u);
      ctx.fillStyle = i === 3 && free ? 'rgba(224,122,79,0.16)' : 'rgba(255,255,255,0.06)';
      ctx.fill();
      ctx.textBaseline = 'alphabetic';
      ctx.font = this.font(this.vertical ? 96 : 80, 800);
      ctx.fillStyle = i === 3 && free ? ACCENT : i === 2 ? '#4fd18b' : '#fff';
      ctx.fillText(clip(ctx, v, cw - 60 * u), x + 30 * u, y + ch * 0.58);
      ctx.font = this.font(30, 600);
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.fillText(l, x + 30 * u, y + ch * 0.82);
      ctx.restore();
    });
    const after = top + 40 * u + 2 * (ch + gap) + 30 * u;
    if (s.models.length) {
      ctx.save();
      ctx.globalAlpha *= ease(clamp01((t - 0.8) / 0.5));
      ctx.font = this.font(34, 500);
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.textBaseline = 'top';
      wrap(ctx, `Built by ${s.models.join(', ')}`, col.w, 2).forEach((l, i) => ctx.fillText(l, col.x, after + i * 46 * u));
      ctx.restore();
    }
  }

  outro(ctx, t) {
    const { W, H, u } = this;
    const size = (this.vertical ? 220 : 180) * u;
    const pop = ease(t / 0.6);
    const cx = W / 2;
    const cy = H * (this.vertical ? 0.4 : 0.36);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(0.8 + 0.2 * pop, 0.8 + 0.2 * pop);
    this.logo(ctx, -size / 2, -size / 2, size);
    ctx.restore();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = this.font(this.vertical ? 92 : 84, 800);
    ctx.fillStyle = '#fff';
    ctx.fillText('Built with Sway', cx, cy + size / 2 + 50 * u);
    ctx.font = this.font(this.vertical ? 40 : 36, 500);
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText('The free, open-source AI coding app', cx, cy + size / 2 + 170 * u);
    const pill = REPO;
    ctx.font = this.font(36, 700, true);
    const pw = ctx.measureText(pill).width + 70 * u;
    const py = cy + size / 2 + (this.vertical ? 270 : 250) * u;
    ctx.save();
    ctx.globalAlpha *= ease((t - 0.5) / 0.5);
    roundRect(ctx, cx - pw / 2, py, pw, 80 * u, 40 * u);
    ctx.fillStyle = 'rgba(224,122,79,0.18)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(224,122,79,0.6)';
    ctx.lineWidth = 2 * u;
    ctx.stroke();
    ctx.fillStyle = ACCENT;
    ctx.textBaseline = 'middle';
    ctx.fillText(pill, cx, py + 41 * u);
    ctx.restore();
    ctx.textAlign = 'left';
  }
}

/** The best video format this webview can record: MP4 where it can (posts everywhere), else WebM. */
export function pickMime(isSupported = (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) {
  for (const m of ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) {
    if (isSupported(m)) return m;
  }
  return '';
}

/** Plays the reel on `canvas` in real time and records it. Resolves to { blob, ext, mime }. */
export function record(reel, canvas, { onProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    const mime = pickMime();
    if (!mime || typeof canvas.captureStream !== 'function') { reject(new Error('This window cannot record video.')); return; }
    const ctx = canvas.getContext('2d');
    const stream = canvas.captureStream(30);
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 10_000_000 });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
    rec.onstop = () => {
      stream.getTracks().forEach((tr) => tr.stop());
      if (signal?.aborted) { reject(new Error('cancelled')); return; }
      resolve({ blob: new Blob(chunks, { type: mime.split(';')[0] }), mime, ext: mime.includes('mp4') ? 'mp4' : 'webm' });
    };
    reel.draw(ctx, 0);
    rec.start(250);
    const t0 = performance.now();
    const tick = () => {
      if (signal?.aborted) { rec.stop(); return; }
      const t = (performance.now() - t0) / 1000;
      reel.draw(ctx, Math.min(t, reel.duration));
      onProgress?.(Math.min(1, t / reel.duration));
      if (t < reel.duration + 0.3) requestAnimationFrame(tick);
      else rec.stop();
    };
    requestAnimationFrame(tick);
  });
}
