// Generic UI building blocks: element helper, modals, pickers, toasts, lightbox.

export const ICONS = {
  sway: '<svg viewBox="0 0 1024 1024" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-linecap="round" transform="translate(0 -48)"><path d="M250 405 C 360 300, 470 300, 512 405 S 664 510, 774 405" stroke-opacity=".42" stroke-width="64"/><path d="M250 560 C 360 455, 470 455, 512 560 S 664 665, 774 560" stroke-width="88"/><path d="M250 715 C 360 610, 470 610, 512 715 S 664 820, 774 715" stroke-opacity=".42" stroke-width="64"/></g></svg>',
  info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v4h1"/></svg>',
  warning: '<svg viewBox="0 0 24 24"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01"/></svg>',
  error: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/></svg>',
  success: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12 5 5L20 7"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" class="chev"><path d="m9 6 6 6-6 6"/></svg>',
  terminal: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/></svg>',
  file: '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
  video: '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3"/></svg>',
  audio: '<svg viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  open: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M12 17v5M9 3h6l-1 6 3 3v2H7v-2l3-3z"/></svg>',
  route: '<svg viewBox="0 0 24 24"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="12" r="2.5"/><path d="M8.5 6H11a3 3 0 0 1 3 3v0a3 3 0 0 0 3 3M8.5 18H11a3 3 0 0 0 3-3v0a3 3 0 0 1 3-3"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4z"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  retry: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"/></svg>',
  fork: '<svg viewBox="0 0 24 24"><circle cx="6" cy="5" r="2"/><circle cx="18" cy="5" r="2"/><circle cx="12" cy="19" r="2"/><path d="M6 7v2a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V7M12 12v5"/></svg>',
};

/** Tiny DOM builder: h('div.cls#id', {attrs, on:{click}}, ...children) */
/** Storage key for the current mode: private mode keeps its own copy of everything it stores. */
export const modeKey = (k) => (document.documentElement.hasAttribute('data-private') ? `${k}.private` : k);

export function h(spec, props, ...children) {
  if (props == null || typeof props !== 'object' || props instanceof Node || Array.isArray(props)) {
    if (props != null) children.unshift(props);
    props = {};
  }
  const m = /^([a-z0-9-]+)?([^]*)$/i.exec(spec);
  const el = document.createElement(m[1] || 'div');
  for (const part of m[2].match(/[.#][^.#]+/g) || []) {
    if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1);
  }
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------------------------------------------------------------- toasts
export function toast(message, type = 'info', { timeout = type === 'error' ? 9000 : 4500, actions = [] } = {}) {
  const root = document.getElementById('toasts');
  const icon = ICONS[type] || ICONS.info;
  const el = h('div.toast.' + type, { role: 'status' },
    h('span', { html: icon }),
    h('div.t-body', String(message),
      actions.length ? h('div.t-actions', actions.map((a) => h('button.btn.sm', { on: { click: () => { a.run(); close(); } } }, a.label))) : null),
    h('button.icon-btn', { style: { width: '22px', height: '22px' }, html: ICONS.x, on: { click: () => close() }, 'aria-label': 'Dismiss' }));
  root.append(el);
  let t = timeout ? setTimeout(close, timeout) : 0;
  el.addEventListener('mouseenter', () => clearTimeout(t));
  el.addEventListener('mouseleave', () => { if (timeout) t = setTimeout(close, 2000); });
  function close() {
    clearTimeout(t);
    el.classList.add('out');
    setTimeout(() => el.remove(), 200);
  }
  return close;
}

// ---------------------------------------------------------------- modal
const stack = [];

export function modal({ title, subtitle, body, footer, wide = false, onClose, dismissable = true, className = '' }) {
  const root = document.getElementById('modal-root');
  const backdrop = h('div.backdrop');
  const box = h('div.modal' + (wide ? '.wide' : '') + (className ? '.' + className : ''), { role: 'dialog', 'aria-modal': 'true' });
  const head = h('div.modal-head',
    h('div', h('div.modal-title', title || ''), subtitle ? h('div.modal-sub', subtitle) : null),
    dismissable ? h('button.icon-btn', { html: ICONS.x, 'aria-label': 'Close', on: { click: () => close() } }) : null);
  box.append(head);
  if (body) box.append(body instanceof Node ? body : h('div.modal-body', body));
  if (footer) box.append(h('div.modal-foot', footer));
  backdrop.append(box);
  root.append(backdrop);
  const prevFocus = document.activeElement;
  let closed = false;
  function close(result) {
    if (closed) return;
    closed = true;
    backdrop.remove();
    const i = stack.indexOf(entry);
    if (i >= 0) stack.splice(i, 1);
    onClose?.(result);
    if (prevFocus && document.contains(prevFocus)) prevFocus.focus();
  }
  if (dismissable) backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });
  const entry = { close, dismissable, box };
  stack.push(entry);
  requestAnimationFrame(() => (box.querySelector('[autofocus], input, textarea, select, .btn.primary') || box).focus?.());
  return { close, box, head };
}

export function topModal() { return stack[stack.length - 1] || null; }

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && stack.length) {
    const top = stack[stack.length - 1];
    if (top.dismissable) { e.preventDefault(); e.stopPropagation(); top.close(); }
  }
}, true);

/**
 * Searchable, keyboard-driven list picker.
 * items: [{ id, title, sub?, side?, group?, current?, data }]
 */
export function picker({ title, subtitle, items, placeholder = 'Search…', onPick, onContext, onOpen, render, wide = false, emptyText = 'Nothing here', actions, timeout }) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'text', placeholder, spellcheck: 'false', autofocus: true });
    const list = h('div.list', { role: 'listbox' });
    const body = h('div.modal-body', list);
    let sel = 0;
    let filtered = items;
    const m = modal({
      title, subtitle, wide,
      body: h('div', { style: { display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' } }, h('div.modal-search', input), body),
      footer: actions,
      onClose: (r) => resolve(r ?? null),
    });
    function score(it, q) {
      if (!q) return 1;
      const hay = `${it.title} ${it.sub || ''} ${it.group || ''} ${it.keywords || ''}`.toLowerCase();
      let s = 0;
      for (const w of q.toLowerCase().split(/\s+/).filter(Boolean)) {
        const i = hay.indexOf(w);
        if (i < 0) return 0;
        s += i === 0 ? 3 : 1;
      }
      return s;
    }
    function draw() {
      const q = input.value.trim();
      filtered = items.map((it) => [it, score(it, q)]).filter(([, s]) => s > 0)
        .sort((a, b) => (q ? b[1] - a[1] : 0)).map(([it]) => it);
      if (sel >= filtered.length) sel = Math.max(0, filtered.length - 1);
      list.replaceChildren();
      if (!filtered.length) { list.append(h('div.pal-empty', emptyText)); return; }
      let lastGroup = null;
      filtered.forEach((it, i) => {
        if (it.group && it.group !== lastGroup && !q) { list.append(h('div.li-group', it.group)); lastGroup = it.group; }
        const row = render ? render(it) : h('div.li-main', h('div.li-title', it.title), it.sub ? h('div.li-sub', it.sub) : null);
        const li = h('div.li' + (i === sel ? '.sel' : '') + (it.current ? '.current' : ''), {
          role: 'option',
          on: {
            click: () => pick(it),
            mousemove: () => { if (sel !== i) { sel = i; mark(); } },
            contextmenu: (e) => {
              if (!onContext) return;
              e.preventDefault();
              sel = i; mark();
              onContext(it, e, { close: m.close, refresh: (newItems) => { items = newItems; draw(); input.focus(); } });
            },
          },
        }, row, it.side ? h('div.li-side', it.side) : null);
        list.append(li);
      });
    }
    function mark() {
      [...list.querySelectorAll('.li')].forEach((el, i) => el.classList.toggle('sel', i === sel));
      list.querySelectorAll('.li')[sel]?.scrollIntoView({ block: 'nearest' });
    }
    async function pick(it) {
      if (onPick) {
        const keep = await onPick(it, { close: m.close, refresh: (newItems) => { items = newItems; draw(); } });
        if (keep === true) return;
      }
      m.close(it);
    }
    if (timeout) attachTimeout(m, timeout);
    onOpen?.({ refresh: (newItems) => { items = newItems; draw(); }, close: m.close });
    input.addEventListener('input', () => { sel = 0; draw(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, filtered.length - 1); mark(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); mark(); }
      else if (e.key === 'PageDown') { e.preventDefault(); sel = Math.min(sel + 8, filtered.length - 1); mark(); }
      else if (e.key === 'PageUp') { e.preventDefault(); sel = Math.max(sel - 8, 0); mark(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (filtered[sel]) pick(filtered[sel]); }
    });
    const cur = items.findIndex((i) => i.current);
    if (cur >= 0) sel = cur;
    draw();
    requestAnimationFrame(mark);
  });
}

export function confirmDialog({ title, message, html, okLabel = 'OK', cancelLabel = 'Cancel', danger = false, timeout }) {
  return new Promise((resolve) => {
    let result = false;
    const ok = h('button.btn' + (danger ? '.danger' : '.primary'), { on: { click: () => { result = true; m.close(); } } }, okLabel);
    const cancel = h('button.btn', { on: { click: () => m.close() } }, cancelLabel);
    const body = h('div.modal-body', html ? h('div', { style: { color: 'var(--text-2)' }, html }) : h('div', { style: { whiteSpace: 'pre-wrap', color: 'var(--text-2)' } }, message || ''));
    const m = modal({ title, body, footer: [cancel, ok], onClose: () => resolve(result) });
    if (timeout) attachTimeout(m, timeout);
    ok.focus();
  });
}

/**
 * The guard's question (from extension/sway-guard.ts): what the agent wants to run, why it's risky, and three answers.
 * Block is the default (Enter/Escape both keep you safe). Resolves to the chosen option label, or null.
 */
export function parseGuardTitle(title) {
  const m = /^The agent wants to (?:run something that|do something that) ([\s\S]*?)\.(?:\n\n([\s\S]*))?$/.exec(String(title || ''));
  return m ? { why: m[1], command: (m[2] || '').trim() } : null;
}

export function guardDialog({ title, options, timeout }) {
  const g = parseGuardTitle(title) || { why: title, command: '' };
  const once = options.find((o) => /^Allow once/i.test(o));
  const always = options.find((o) => /^Always/i.test(o));
  const block = options.find((o) => /^Block/i.test(o)) || null;
  return new Promise((resolve) => {
    let result = null;
    const pickBtn = (label, cls) => label && h('button.btn' + cls, { on: { click: () => { result = label; m.close(); } } }, label === always ? 'Always allow here' : label);
    const blockBtn = pickBtn(block, '.primary.guard-block');
    const body = h('div.modal-body.guard-body',
      h('div.guard-why', `The agent wants to run something that ${g.why}.`),
      g.command ? h('pre.guard-cmd', g.command) : null,
      h('div.guard-help', 'Nothing has run yet. Block it and the agent is told to find a safer way.'));
    const m = modal({ title: 'Hold on — check this first', body, className: 'guard-modal',
      footer: [pickBtn(always, '.guard-always'), pickBtn(once, ''), blockBtn].filter(Boolean),
      onClose: () => resolve(result) });
    if (timeout) attachTimeout(m, timeout);
    requestAnimationFrame(() => blockBtn?.focus());
  });
}

export function inputDialog({ title, placeholder = '', value = '', okLabel = 'OK', multiline = false, help, timeout }) {
  return new Promise((resolve) => {
    let result = null;
    const field = multiline
      ? h('textarea', { placeholder, spellcheck: 'false', autofocus: true })
      : h('input', { type: 'text', placeholder, spellcheck: 'false', autofocus: true });
    field.value = value;
    const submit = () => { result = field.value; m.close(); };
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (!multiline || e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); }
    });
    const body = h('div.modal-body', h('div.field', field, help ? h('div.help', help) : null));
    const m = modal({
      title, body, wide: multiline,
      footer: [h('button.btn', { on: { click: () => m.close() } }, 'Cancel'), h('button.btn.primary', { on: { click: submit } }, okLabel)],
      onClose: () => resolve(result),
    });
    if (timeout) attachTimeout(m, timeout);
    requestAnimationFrame(() => { field.focus(); if (!multiline) field.select(); });
  });
}

/**
 * A question from the agent: clickable answers plus a box to type your own.
 * Resolves to the chosen/typed answer (or several with `multi`), or null if dismissed.
 */
export function questionDialog(opts) {
  // In the main window the question docks just above the message box (the chat stays visible);
  // pop-out windows and anything without a message box fall back to a dialog.
  const dock = document.getElementById('dock');
  const composer = document.getElementById('composer');
  if (!dock || !composer) return questionModal(opts);
  const run = () => dockedQuestion(dock, composer, opts);
  const p = (questionDialog.chain || Promise.resolve()).then(run, run);
  questionDialog.chain = p.catch(() => {});
  return p;
}

function questionParts({ question, context, options = [], multi = false, allowOther = true }, submit) {
  const picked = new Set();
  const other = h('textarea.q-other', { placeholder: options.length ? 'Or type your own answer…' : 'Type your answer…', rows: 2, spellcheck: 'true' });
  const opts = options.map((o, i) => {
    const label = typeof o === 'string' ? o : o.label;
    const desc = typeof o === 'string' ? '' : o.description || '';
    const b = h('button.q-opt', { on: { click: () => {
      if (!multi) return submit(label);
      picked.has(label) ? picked.delete(label) : picked.add(label);
      b.classList.toggle('on', picked.has(label));
    } } }, h('span.q-key', String(i + 1)), h('span.q-txt', h('b', label), desc ? h('span.q-desc', desc) : null));
    return b;
  });
  const collect = () => {
    const typed = other.value.trim();
    return [...picked, ...(typed ? [typed] : [])];
  };
  other.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const v = collect(); if (v.length) submit(multi ? v.join('; ') : v[0]); } });
  const pickByKey = (e) => {
    if (e.target === other || multi) return false;
    const n = Number(e.key);
    if (n >= 1 && n <= opts.length) { e.preventDefault(); submit(typeof options[n - 1] === 'string' ? options[n - 1] : options[n - 1].label); return true; }
    return false;
  };
  const body = [
    h('div.q-question', question || ''),
    context ? h('div.q-context', context) : null,
    opts.length ? h('div.q-opts' + (opts.length > 3 ? '.grid' : ''), ...opts) : null,
    multi && opts.length ? h('div.help', 'Pick any that apply, then send.') : null,
    allowOther || !opts.length ? other : null,
  ];
  return { body, other, opts, collect, pickByKey };
}

function dockedQuestion(dock, composer, opts) {
  const { title = 'Question', multi = false, allowOther = true, options = [] } = opts;
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      document.removeEventListener('keydown', onKey, true);
      card.classList.add('leaving');
      setTimeout(() => card.remove(), 160);
      resolve(v);
    };
    const parts = questionParts(opts, (v) => finish(v));
    const send = h('button.btn.sm.primary', { on: { click: () => { const v = parts.collect(); if (!v.length) { parts.other.focus(); return; } finish(multi ? v.join('; ') : v[0]); } } }, 'Send answer');
    const card = h('section.q-dock', { role: 'dialog', 'aria-label': title },
      h('div.q-dock-head', h('span.q-dock-badge', '?'), h('span.q-dock-title', title), h('span.spacer'),
        h('button.btn.sm', { title: 'Skip (Esc)', on: { click: () => finish(null) } }, 'Skip')),
      h('div.q-dock-body', ...parts.body),
      multi || allowOther || !options.length ? h('div.q-dock-foot', h('span.q-dock-hint', options.length && !multi ? `Press 1–${options.length} to pick · Esc to skip` : 'Enter to send · Esc to skip'), send) : null);
    const onKey = (e) => {
      if (!card.isConnected) return;
      if (e.key === 'Escape' && !document.querySelector('#modal-root > *')) { e.preventDefault(); e.stopPropagation(); finish(null); return; }
      if (e.target === document.body || card.contains(e.target)) parts.pickByKey(e);
    };
    document.addEventListener('keydown', onKey, true);
    // Autopilot: nobody may be watching, so the recommended answer (the first) is picked after a countdown.
    // Any click or key in the card cancels it.
    if (opts.autoPick?.ms) {
      const pick = options.length ? (typeof options[0] === 'string' ? options[0] : options[0].label) : (opts.autoPick.fallback || 'Use your best judgement and pick the sensible default.');
      const hint = card.querySelector('.q-dock-hint') || card.querySelector('.q-dock-head .spacer');
      const end = Date.now() + opts.autoPick.ms;
      const base = hint?.textContent || '';
      const tick = () => {
        if (done) return;
        const left = Math.ceil((end - Date.now()) / 1000);
        if (left <= 0) { finish(pick); return; }
        if (hint) hint.textContent = `Autopilot picks "${pick.length > 40 ? pick.slice(0, 40) + '…' : pick}" in ${left}s · click anything to answer yourself`;
        timer = setTimeout(tick, 1000);
      };
      let timer = setTimeout(tick, 0);
      card.classList.add('auto');
      const cancel = () => { clearTimeout(timer); card.classList.remove('auto'); if (hint) hint.textContent = base; card.removeEventListener('pointerdown', cancel, true); card.removeEventListener('keydown', cancel, true); };
      card.addEventListener('pointerdown', cancel, true);
      card.addEventListener('keydown', cancel, true);
    }
    dock.insertBefore(card, composer);
    requestAnimationFrame(() => { card.classList.add('in'); (parts.opts[0] || parts.other).focus(); card.scrollIntoView({ block: 'nearest' }); });
  });
}

function questionModal({ title = 'Question', multi = false, allowOther = true, options = [], ...rest }) {
  return new Promise((resolve) => {
    let result = null;
    const parts = questionParts({ ...rest, options, multi, allowOther }, (v) => { result = v; m.close(); });
    const send = h('button.btn.primary', { on: { click: () => { const v = parts.collect(); if (!v.length) { parts.other.focus(); return; } result = multi ? v.join('; ') : v[0]; m.close(); } } }, 'Send answer');
    const m = modal({ title, body: h('div.modal-body.q-body', ...parts.body), footer: [h('button.btn', { on: { click: () => m.close() } }, 'Skip'), ...(multi || allowOther || !options.length ? [send] : [])], onClose: () => resolve(result) });
    m.box.addEventListener('keydown', (e) => parts.pickByKey(e));
    requestAnimationFrame(() => (parts.opts[0] || parts.other).focus());
  });
}

function attachTimeout(m, ms) {
  const bar = h('div.timeout-bar', h('span', { style: { width: '100%' } }));
  m.box.insertBefore(bar, m.box.children[1]);
  requestAnimationFrame(() => {
    const s = bar.firstChild;
    s.style.transitionDuration = ms + 'ms';
    s.style.width = '0%';
  });
  setTimeout(() => m.close(), ms);
}

export function lightbox(src) {
  const el = h('div.lightbox', { on: { click: () => el.remove() } }, h('img', { src }));
  const onKey = (e) => { if (e.key === 'Escape') { el.remove(); document.removeEventListener('keydown', onKey, true); } };
  document.addEventListener('keydown', onKey, true);
  document.body.append(el);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export function relTime(ms) {
  const d = (Date.now() - ms) / 1000;
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  if (d < 86400 * 7) return `${Math.floor(d / 86400)}d ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d > 86400 * 300 ? 'numeric' : undefined });
}

export function fmtBytes(n) {
  if (!n && n !== 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export function fmtTokens(n) {
  if (n == null) return '–';
  if (n < 1000) return String(n);
  if (n < 1e6) return `${(n / 1000).toFixed(n < 10000 ? 1 : 0)}k`;
  return `${(n / 1e6).toFixed(2)}M`;
}

export function fmtCost(c) {
  if (c == null) return '';
  if (c === 0) return '$0';
  if (c < 0.01) return `$${c.toFixed(4)}`;
  return `$${c.toFixed(2)}`;
}

export function baseName(p) {
  return String(p || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
}

// ---------------------------------------------------------------- context menu
let openMenu = null;
/** items: [{ label, icon?, run, danger?, disabled? } | 'sep'] */
export function contextMenu(x, y, items) {
  openMenu?.remove();
  const menu = h('div.ctx-menu', { role: 'menu' });
  for (const it of items) {
    if (it === 'sep') { menu.append(h('div.ctx-sep')); continue; }
    menu.append(h('button.ctx-item' + (it.danger ? '.danger' : ''), {
      role: 'menuitem', disabled: !!it.disabled,
      on: { click: (e) => { e.stopPropagation(); close(); it.run(); } },
    }, it.icon ? h('span', { html: it.icon }) : h('span'), it.label));
  }
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  menu.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  openMenu = menu;
  const onDown = (e) => { if (!menu.contains(e.target)) close(); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  setTimeout(() => { document.addEventListener('mousedown', onDown, true); document.addEventListener('keydown', onKey, true); });
  function close() {
    menu.remove();
    if (openMenu === menu) openMenu = null;
    document.removeEventListener('mousedown', onDown, true);
    document.removeEventListener('keydown', onKey, true);
  }
  menu.querySelector('.ctx-item:not([disabled])')?.focus();
  return close;
}
