// "Report a problem": gathers what helps fix a bug (Sway's version, the system, recent errors and activity, your
// settings without secrets), scrubs anything private, copies it, and opens a prefilled GitHub issue to paste it in.

import { invoke } from './bridge.js';
import { h, modal, toast } from './ui.js';

const errors = [];

/** Starts keeping the last few errors (call once at startup). */
export function captureErrors() {
  const push = (kind, msg) => { errors.push({ t: new Date().toISOString().slice(11, 19), kind, msg: String(msg).slice(0, 600) }); if (errors.length > 40) errors.shift(); };
  window.addEventListener('error', (e) => push('error', e.message || e.error));
  window.addEventListener('unhandledrejection', (e) => push('promise', e.reason?.message || e.reason));
  const orig = console.error.bind(console);
  console.error = (...a) => { push('console', a.map((x) => (x instanceof Error ? x.message : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); orig(...a); };
}

/** Removes keys, tokens, emails and your user name from text. */
export function scrub(text, home = '') {
  let s = String(text || '');
  if (home) s = s.split(home).join('~');
  return s
    .replace(/(sk|pk|rk)-[A-Za-z0-9_-]{12,}/g, '$1-•••')
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,})/g, 'gh_•••')
    .replace(/\b(xox[abpr]-[A-Za-z0-9-]{10,})/g, 'xox-•••')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, 'AIza•••')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, 'jwt•••')
    .replace(/("?(?:api[_-]?key|token|secret|password|authorization|pin)"?\s*[:=]\s*)"?[^"\s,}]{4,}"?/gi, '$1"•••"')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '•••@•••')
    .replace(/[A-Za-z]:\\Users\\[^\\\s"]+/gi, '~')
    .replace(/\/(home|Users)\/[^/\s"]+/g, '~');
}

export async function buildReport(app) {
  const { exportable } = await import('./prefs.js');
  const settings = exportable(app.settings).settings;
  const acts = (app.activity?.items || []).slice(-40).map((i) => `${new Date(i.t || i.time || Date.now()).toISOString().slice(11, 19)} ${i.kind || ''} ${i.title || ''}${i.detail ? ` · ${String(i.detail).slice(0, 160)}` : ''}`);
  const m = app.state.model;
  const lines = [
    `Sway ${app.launch?.version || '?'} · ${navigator.userAgent}`,
    `Model: ${m ? `${m.provider}/${m.id}` : 'none'} · private mode: ${app.isPrivate ? 'yes' : 'no'} · streaming: ${app.state.isStreaming ? 'yes' : 'no'}`,
    '',
    '## Recent errors',
    ...(errors.length ? errors.map((e) => `${e.t} [${e.kind}] ${e.msg}`) : ['(none)']),
    '',
    '## Recent activity',
    ...(acts.length ? acts : ['(none)']),
    '',
    '## Settings (no keys or passwords)',
    JSON.stringify(settings, null, 1).slice(0, 6000),
  ];
  return scrub(lines.join('\n'), app.launch?.home || '');
}

export async function showReport(app) {
  const text = await buildReport(app);
  const what = h('textarea.rp-what', { rows: 3, placeholder: 'What happened, and what did you expect? (optional, but it helps a lot)' });
  const box = h('textarea.rp-text', { rows: 14, spellcheck: false, readonly: true }, text);
  const go = h('button.btn.primary', { on: { click: async () => {
    const full = `${what.value.trim() ? `${what.value.trim()}\n\n` : ''}\`\`\`\n${text}\n\`\`\``;
    try { await navigator.clipboard.writeText(full); } catch { box.select(); document.execCommand?.('copy'); }
    const title = encodeURIComponent((what.value.trim().split('\n')[0] || 'Problem report').slice(0, 90));
    const body = encodeURIComponent('<!-- The report is on your clipboard: paste it here (Ctrl+V). -->\n\n');
    invoke('open_path', { path: `https://github.com/k4riot/sway/issues/new?title=${title}&body=${body}` }).catch(() => {});
    toast('Report copied. Paste it into the GitHub page that just opened.', 'success', { timeout: 8000 });
    m.close();
  } } }, 'Copy and open GitHub');
  const copyOnly = h('button.btn', { on: { click: async () => { try { await navigator.clipboard.writeText(text); toast('Copied.', 'success', { timeout: 1500 }); } catch { /* ignore */ } } } }, 'Just copy');
  const m = modal({ title: 'Report a problem', subtitle: 'Nothing is sent by itself: you see everything before it goes anywhere.', body: h('div.modal-body.rp-body', what, h('div.rp-h', 'What will be included (keys, emails and your user name are removed)'), box), footer: [copyOnly, h('span.spacer'), go], wide: true });
}
