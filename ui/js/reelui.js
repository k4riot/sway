// The highlight-reel window: a live preview, the format (vertical or wide), Save video and Copy caption.

import { invoke, isTauri } from './bridge.js';
import { h, modal, toast } from './ui.js';
import { Reel, FORMATS, storyFrom, reelWorthy, caption, record, pickMime } from './reel.js';

async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Builds the story from the current chat. Null when there's nothing to show. */
export async function currentStory(app) {
  const { messages } = (await app.pi.send({ type: 'get_messages' }).catch(() => null)) || {};
  let names = new Map();
  try { names = new Map((await app.getModels(false, { all: true })).map((m) => [`${m.provider}/${m.id}`, m.name || m.id])); } catch { /* ids are fine */ }
  return storyFrom(messages || [], { nameOf: (id, provider) => names.get(`${provider}/${id}`) || id });
}

export async function showReel(app, { format } = {}) {
  const story = await currentStory(app);
  if (!reelWorthy(story)) {
    toast('Nothing to make a reel of yet: finish a task that builds or changes something, then try again.', 'info', { timeout: 6000 });
    return;
  }
  let fmt = format || app.settings.reelFormat || 'vertical';
  let reel = new Reel(story, fmt);
  await reel.load();
  const canvas = h('canvas.reel-canvas');
  const sizeCanvas = () => {
    canvas.width = reel.W;
    canvas.height = reel.H;
    canvas.dataset.format = fmt;
  };
  sizeCanvas();
  const ctx = canvas.getContext('2d');
  let playing = true;
  let busy = null;
  let t0 = performance.now();
  const loop = () => {
    if (!playing) return;
    if (!busy) {
      const t = ((performance.now() - t0) / 1000) % (reel.duration + 1.2);
      reel.draw(ctx, Math.min(t, reel.duration));
    }
    requestAnimationFrame(loop);
  };

  const status = h('div.reel-status', `${Math.round(reel.duration)}-second video · ${story.files} file${story.files === 1 ? '' : 's'} · ${story.steps.length} steps`);
  const bar = h('div.reel-bar', h('i'));
  const seg = h('div.seg.reel-seg', ...Object.entries(FORMATS).map(([id, f]) => h('button' + (id === fmt ? '.on' : ''), {
    title: f.sub,
    on: { click: async () => {
      if (busy || id === fmt) return;
      fmt = id;
      app.updateSettings({ reelFormat: id }).catch(() => {});
      reel = new Reel(story, fmt);
      await reel.load();
      sizeCanvas();
      t0 = performance.now();
      seg.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', Object.keys(FORMATS)[i] === fmt));
    } },
  }, h('b', f.label), h('small', f.sub))));
  const capBox = h('textarea.reel-caption', { rows: 3, spellcheck: false }, caption(story));
  const saveBtn = h('button.btn.primary', { on: { click: () => save() } }, 'Save video');
  const cancelBtn = h('button.btn', { on: { click: () => busy?.abort() }, hidden: true }, 'Cancel');
  // A still image of the receipt (time, files, lines, cost), for posts that don't want a video.
  const imgBtn = h('button.btn', { title: 'Copy a still image of the result card (paste it into a post or message)', on: { click: async () => {
    const r = new Reel(story, fmt);
    await r.load();
    const c = document.createElement('canvas');
    c.width = r.W; c.height = r.H;
    const st = r.scenes.find((x) => x.name === 'stats') || r.scenes[r.scenes.length - 1];
    r.draw(c.getContext('2d'), st.t0 + st.d * 0.9);
    const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      toast('Image copied: paste it into your post.', 'success', { timeout: 3000 });
    } catch {
      const a = h('a', { href: URL.createObjectURL(blob), download: 'sway-result.png' });
      a.click();
      toast('Saved the image (copying images isn\'t allowed here).', 'info', { timeout: 3000 });
    }
  } } }, 'Copy image');
  const copyBtn = h('button.btn', { on: { click: async () => toast((await copy(capBox.value)) ? 'Caption copied.' : 'Couldn\'t copy: select the text and copy it.', 'success', { timeout: 1800 }) } }, 'Copy caption');

  const body = h('div.modal-body.reel-body',
    h('div.reel-stage', canvas),
    h('div.reel-side',
      h('div.reel-sect', h('div.reel-h', 'Format'), seg),
      h('div.reel-sect', h('div.reel-h', 'Caption'), capBox, h('small.reel-tip', 'Edit it if you like, then paste it with the video.')),
      h('div.reel-sect', status, bar),
      h('small.reel-tip', pickMime() ? 'Saved as an MP4 in the Sway folder inside your Videos folder, ready to post. A small Sway watermark is included.' : 'This window can\'t record video.')));
  const m = modal({ title: 'Highlight reel', subtitle: 'Your task as a short video for TikTok, Shorts, Reels or X', body, footer: [copyBtn, imgBtn, h('span.spacer'), cancelBtn, saveBtn], wide: true, className: 'reel-modal', onClose: () => { playing = false; busy?.abort(); } });
  requestAnimationFrame(loop);

  async function save() {
    if (busy) return;
    const ac = new AbortController();
    busy = ac;
    saveBtn.disabled = true;
    seg.classList.add('disabled');
    cancelBtn.hidden = false;
    status.textContent = 'Recording… (keep this window open)';
    const fill = bar.firstChild;
    try {
      const out = await record(reel, canvas, { signal: ac.signal, onProgress: (p) => { fill.style.width = `${Math.round(p * 100)}%`; } });
      status.textContent = 'Saving…';
      const name = story.task.slice(0, 48).replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-') || 'sway-reel';
      const data = toBase64(await out.blob.arrayBuffer());
      const path = await invoke('save_reel', { name: `${name}-${fmt}`, ext: out.ext, data });
      if (!isTauri) {
        // Browser preview: offer the file as a download.
        const a = h('a', { href: URL.createObjectURL(out.blob), download: `${name}.${out.ext}` });
        a.click();
      }
      status.textContent = `Saved: ${path}`;
      m.close();
      toast(`Highlight reel saved (${(out.blob.size / 1048576).toFixed(1)} MB${out.ext === 'webm' ? ', WebM' : ''}).`, 'success', {
        timeout: 12000,
        actions: [
          { label: 'Play', run: () => invoke('open_path', { path }) },
          { label: 'Show in folder', run: () => invoke('reveal_path', { path }) },
          { label: 'Copy caption', run: () => copy(capBox.value).then(() => toast('Caption copied.', 'success', { timeout: 1500 })) },
        ],
      });
    } catch (e) {
      if (String(e?.message || e) !== 'cancelled') toast(`Couldn't make the video: ${e.message || e}`, 'error');
      status.textContent = 'Not saved.';
    } finally {
      busy = null;
      saveBtn.disabled = false;
      seg.classList.remove('disabled');
      cancelBtn.hidden = true;
      fill.style.width = '0';
      t0 = performance.now();
    }
  }
}
