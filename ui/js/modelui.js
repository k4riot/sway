// Shared model UI: provider-grouped checklist and a drag-to-reorder list.
// Drag uses pointer events: on Windows, Tauri's native file drop disables HTML5 drag-and-drop.

import { h, ICONS, fmtTokens } from './ui.js';
import { keyOf } from './router.js';

// Providers billed as a flat subscription (set from settings by the app).
let subscriptionProviders = new Set(['anthropic', 'openai', 'openai-codex']);
export function setSubscriptionProviders(list) {
  subscriptionProviders = new Set((list || []).map((p) => String(p).toLowerCase()));
}
export function isSubscription(m) { return subscriptionProviders.has(String(m?.provider || '').toLowerCase()); }
export function isFree(m) {
  const c = m?.cost;
  if (/\bfree\b/i.test(`${m?.name || ''} ${m?.id || ''}`)) return true;
  return !!c && !(Number(c.input) || 0) && !(Number(c.output) || 0);
}
/** Default list: free models + subscription providers. Paid per-token models need "Show all". */
export function isListed(m) { return isFree(m) || isSubscription(m); }

export function caps(m) {
  const out = [];
  if (isFree(m)) out.push(h('span.pill.ok.mini', 'Free'));
  else if (isSubscription(m)) out.push(h('span.pill.info.mini', 'Subscription'));
  if (m.reasoning) out.push(h('span.cap', 'reasoning'));
  if ((m.input || []).includes('image')) out.push(h('span.cap', 'vision'));
  if (m.contextWindow) out.push(h('span', `${fmtTokens(m.contextWindow)} ctx`));
  if (m.cost && !isFree(m) && !isSubscription(m)) out.push(h('span', `$${m.cost.input}/$${m.cost.output}`));
  return out;
}

export function modelName(models, key) {
  const m = models.find((x) => keyOf(x) === key);
  return m ? m.name || m.id : key?.split('/').slice(1).join('/') || '—';
}

export function byProvider(models) {
  const groups = new Map();
  for (const m of models) {
    if (!groups.has(m.provider)) groups.set(m.provider, []);
    groups.get(m.provider).push(m);
  }
  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

/**
 * Checklist of models grouped by provider (only providers pi has configured).
 * opts: { models, selected: Set<key>, onToggle(key, on), pins: Set<key>, badge?(key) -> Node, height?, homeKey? }
 */
export function groupedChecklist(opts) {
  const { models, selected, onToggle, pins = new Set() } = opts;
  const search = h('input', { type: 'text', placeholder: 'Filter models…', spellcheck: 'false' });
  const list = h('div.route-list', { style: opts.height ? { maxHeight: opts.height } : null });
  const collapsed = new Set();
  function draw() {
    const q = search.value.trim().toLowerCase();
    list.replaceChildren();
    for (const [provider, items] of byProvider(models)) {
      const shown = items
        .filter((m) => !q || `${m.name} ${keyOf(m)}`.toLowerCase().includes(q))
        .sort((a, b) => (pins.has(keyOf(b)) - pins.has(keyOf(a))) || String(a.name || a.id).localeCompare(String(b.name || b.id)));
      if (!shown.length) continue;
      const on = shown.filter((m) => selected.has(keyOf(m))).length;
      const isCollapsed = collapsed.has(provider) && !q;
      list.append(h('button.prov-head', {
        type: 'button',
        on: { click: () => { if (collapsed.has(provider)) collapsed.delete(provider); else collapsed.add(provider); draw(); } },
      }, h('span.prov-caret' + (isCollapsed ? '' : '.open'), { html: ICONS.chevron }), h('span.prov-name', provider), h('span.prov-count', `${on ? on + ' selected · ' : ''}${items.length} models`)));
      if (isCollapsed) continue;
      for (const m of shown) {
        const k = keyOf(m);
        const cb = h('input', { type: 'checkbox' });
        cb.checked = selected.has(k);
        cb.addEventListener('change', () => { onToggle(k, cb.checked); draw(); });
        list.append(h('label.route-row' + (cb.checked ? '.on' : ''), cb,
          h('div.li-grow', h('div.li-title', pins.has(k) ? h('span.pin-mark', { html: ICONS.pin }) : null, m.name || m.id,
            opts.homeKey === k ? h('span.cap', { style: { marginLeft: '6px' } }, 'your model') : null, opts.badge?.(k) || null), h('div.li-sub', m.id)),
          h('div.li-side', caps(m))));
      }
    }
    if (!list.children.length) list.append(h('div.pal-empty', 'No models match.'));
  }
  search.addEventListener('input', draw);
  draw();
  return { el: h('div', h('div.field', { style: { margin: '0 0 8px' } }, search), list), redraw: draw };
}

/**
 * Ordered list with drag handles.
 * opts: { keys: string[], models, manual: boolean, mainKey?, head?: Node, onChange(keys), onRemove(key), onSetMain?(key), autoNote? }
 */
export function orderList(opts) {
  const box = h('div.route-order');
  function draw() {
    box.replaceChildren();
    if (opts.head) box.append(opts.head);
    if (!opts.keys.length) { box.append(h('div.help', { style: { padding: '8px' } }, opts.empty || 'Tick models on the left.')); return; }
    if (!opts.manual && opts.autoNote) box.append(h('div.order-auto', h('span', { html: ICONS.route }), opts.autoNote));
    opts.keys.forEach((k, i) => {
      const isMain = opts.mainKey === k;
      const handle = h('span.drag-handle' + (opts.manual ? '' : '.off'), { title: opts.manual ? 'Drag to reorder' : 'Ordering is automatic', html: '<svg viewBox="0 0 24 24"><circle cx="9" cy="6" r="1.3"/><circle cx="15" cy="6" r="1.3"/><circle cx="9" cy="12" r="1.3"/><circle cx="15" cy="12" r="1.3"/><circle cx="9" cy="18" r="1.3"/><circle cx="15" cy="18" r="1.3"/></svg>' });
      const row = h('div.order-row' + (isMain ? '.main' : ''), { 'data-key': k },
        handle,
        h('span.order-n', String(i + 1)),
        h('div.li-grow', h('div.li-title', modelName(opts.models, k)), h('div.li-sub', k)),
        isMain ? h('span.pill.ok', 'main') : opts.onSetMain ? h('button.btn.sm', { type: 'button', title: 'Make this the main model', on: { click: () => opts.onSetMain(k) } }, 'Set main') : null,
        opts.manual ? h('button.icon-btn', { type: 'button', title: 'Move up', disabled: i === 0, on: { click: () => move(i, i - 1) } }, h('span', { html: '<svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg>' })) : null,
        opts.manual ? h('button.icon-btn', { type: 'button', title: 'Move down', disabled: i === opts.keys.length - 1, on: { click: () => move(i, i + 1) } }, h('span', { html: '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>' })) : null,
        h('button.icon-btn', { type: 'button', title: 'Remove', html: ICONS.x, on: { click: () => opts.onRemove(k) } }));
      if (opts.manual) handle.addEventListener('pointerdown', (e) => startDrag(e, row, i));
      box.append(row);
    });
  }
  function move(from, to) {
    if (to < 0 || to >= opts.keys.length) return;
    const keys = [...opts.keys];
    const [k] = keys.splice(from, 1);
    keys.splice(to, 0, k);
    opts.keys = keys;
    opts.onChange(keys);
    draw();
  }
  function startDrag(e, row, from) {
    e.preventDefault();
    const rows = [...box.querySelectorAll('.order-row')];
    const rects = rows.map((r) => r.getBoundingClientRect());
    const startY = e.clientY;
    let to = from;
    row.classList.add('dragging');
    row.setPointerCapture(e.pointerId);
    const onMove = (ev) => {
      const dy = ev.clientY - startY;
      row.style.transform = `translateY(${dy}px)`;
      const mid = rects[from].top + rects[from].height / 2 + dy;
      to = rects.findIndex((r) => mid < r.top + r.height / 2);
      if (to === -1) to = rects.length - 1;
      rows.forEach((r, j) => {
        if (j === from) return;
        let shift = 0;
        if (from < to && j > from && j <= to) shift = -rects[from].height;
        if (from > to && j < from && j >= to) shift = rects[from].height;
        r.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    };
    const onUp = () => {
      row.removeEventListener('pointermove', onMove);
      row.removeEventListener('pointerup', onUp);
      row.removeEventListener('pointercancel', onUp);
      rows.forEach((r) => { r.style.transform = ''; });
      row.classList.remove('dragging');
      if (to !== from) move(from, to);
    };
    row.addEventListener('pointermove', onMove);
    row.addEventListener('pointerup', onUp);
    row.addEventListener('pointercancel', onUp);
  }
  draw();
  return {
    el: box,
    set(keys, extra = {}) { Object.assign(opts, extra); opts.keys = keys; draw(); },
  };
}
