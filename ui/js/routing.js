// Routing panel (topbar button): Failover · Auto routes · Models (per provider, pins, custom models).

import { invoke } from './bridge.js';
import { editInstructions, hasInstructions } from './modelnotes.js';
import { h, ICONS, modal, toast, confirmDialog } from './ui.js';
import { STRATEGIES, keyOf } from './router.js';
import { groupedChecklist, orderList, byProvider, caps, modelName, isSubscription } from './modelui.js';

const ORDERING = [
  ['smart', 'Auto', 'Picks per task: cheapest capable model for quick tasks, the main model for real work, vision / long-context models when needed.'],
  ['priority', 'Manual', 'Your order: the main model first, then down the list only when one fails.'],
  ['round-robin', 'Round-robin', 'Rotates through the models prompt by prompt to spread usage and rate limits.'],
  ['cheapest', 'Cheapest first', 'Lowest cost first, moving up the list on failure.'],
];

function newId() {
  return Math.random().toString(36).slice(2, 10);
}

function seg(options, value, onChange) {
  const box = h('div.seg');
  for (const [v, label] of options) {
    const b = h('button' + (v === value ? '.on' : ''), { type: 'button', on: { click: () => { box.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); onChange(v); } } }, label);
    box.append(b);
  }
  return box;
}

function toggleRow(label, help, checked, onChange) {
  const input = h('input', { type: 'checkbox' });
  input.checked = !!checked;
  input.addEventListener('change', () => onChange(input.checked));
  return h('div.toggle-row', h('div', h('div.t-label', label), help ? h('div.t-help', help) : null), h('label.switch', input, h('span')));
}

/** Short label for the topbar button. */
export function routingSummary(app) {
  if (app.brainCfg?.().on) return { text: 'Local brain', on: true };
  const r = app.activeRoute();
  if (r) return { text: r.name, on: true };
  const f = app.failoverCfg();
  if (f.enabled && f.models.length) return { text: `Failover · ${f.models.length}`, on: true };
  return { text: 'Routing', on: false };
}

/**
 * Opens the routing panel.
 * opts: { tab: 'failover'|'routes'|'models', editRoute?: route|null|'new', seedMain? }
 */
export async function openRouting(app, opts = {}) {
  let models;
  try { models = await app.getModels(true); } catch (e) { toast(`Couldn't load models: ${e.message}`, 'error'); return; }
  let tab = opts.tab || (app.activeRoute() ? 'routes' : 'failover');
  const tabs = h('div.tabs');
  const body = h('div.modal-body.routing-body');
  const foot = h('div.routing-foot');
  const m = modal({ title: 'Routing & models', subtitle: 'Failover, auto routes and model order', wide: true, className: 'route-modal.routing-modal', body: h('div', tabs, body, foot) });

  const pins = () => new Set(app.settings.pinnedModels || []);
  const close = () => m.close();

  function drawTabs() {
    const showAll = h('input', { type: 'checkbox' });
    showAll.checked = !!app.settings.showAllModels;
    showAll.addEventListener('change', async () => {
      await app.updateSettings({ showAllModels: showAll.checked });
      models = await app.getModels();
      render();
    });
    tabs.replaceChildren(...[['failover', 'Failover'], ['routes', 'Auto routes'], ['models', 'Models']].map(([id, label]) =>
      h('button.tab' + (tab === id ? '.on' : ''), { type: 'button', on: { click: () => { tab = id; render(); } } }, label)),
      h('span.spacer'),
      h('label.row.show-all', { title: 'By default only free models and your subscription providers are listed' }, h('label.switch', showAll, h('span')), 'Show all models (incl. paid)'));
  }

  // ---------------------------------------------------------------- failover
  /** Advisor: a stronger model that reviews before "done" and when the same error repeats. */
  function advisorRow() {
    const cur = app.advisorCfg();
    const sel = h('select', h('option', { value: '' }, 'No advisor'), ...models.map((m) => h('option', { value: `${m.provider}/${m.id}`, selected: `${m.provider}/${m.id}` === cur.model }, `${m.name || m.id} · ${m.provider}`)));
    const save = (patch) => app.updateSettings({ advisor: { ...app.advisorCfg(), ...patch } }).then(() => app.live?.render());
    sel.addEventListener('change', () => save({ model: sel.value }));
    return h('div',
      h('div.field', { style: { margin: '6px 0 8px' } }, sel,
        h('div.help', 'Your model builds; the advisor only reviews and gives advice, so it barely uses its quota. Pick your strongest model here. Watch it work in the Live view.')),
      toggleRow('Review before done', 'After a request that changed files, the advisor checks the diff and signs off or lists fixes for your model to apply', cur.onDone, (v) => save({ onDone: v })),
      toggleRow('Step in on repeated errors', 'When the same error happens twice, the advisor diagnoses it and tells your model what to change', cur.onRepeat, (v) => save({ onRepeat: v })));
  }

  function brainRow() {
    const cur = app.brainCfg();
    const all = app.modelsCache?.all || models;
    const local = all.filter((m) => m.provider === 'ollama' || /localhost|127\.0\.0\.1/.test(String(m.baseUrl || '')));
    const save = (patch) => app.updateSettings({ localBrain: { ...app.brainCfg(), ...patch } }).then(() => { app.renderRoutingButton(); app.renderModelChip(); app.live?.render(); });
    if (!local.length) {
      return h('div.help', { style: { margin: '6px 0 10px' } }, 'Set up a local model first (Providers → Local models). It becomes the brain that picks the best of your models for every task.',
        h('div', { style: { marginTop: '8px' } }, h('button.btn.sm', { on: { click: () => { close(); app.connect.show(); } } }, 'Open Providers')));
    }
    const sel_brain = h('select', ...local.map((m) => h('option', { value: `${m.provider}/${m.id}`, selected: `${m.provider}/${m.id}` === cur.model }, `${m.name || m.id}`)));
    sel_brain.addEventListener('change', () => save({ model: sel_brain.value }));
    const sel = (opts, val, key, w = '190px') => { const el = h('select', { style: { width: 'auto', minWidth: w } }, ...opts.map(([v, l]) => h('option', { value: String(v), selected: v === val }, l))); el.addEventListener('change', () => save({ [key]: typeof val === 'number' ? Number(el.value) : el.value })); return el; };
    const row = (label, el) => h('div.field.row-inline', { style: { margin: '6px 0', display: 'flex', gap: '10px', alignItems: 'center', justifyContent: 'space-between' } }, h('span.label', label), el);
    return h('div',
      toggleRow('Local brain routes the work', 'A model on your PC reads each task and hands it to the right model. Limits and errors move to the next one.', cur.on, (v) => save({ on: v })),
      h('div.field', { style: { margin: '6px 0 8px' } }, sel_brain,
        h('div.help', 'It only sees a short summary of the task, never your whole chat, so it decides in a second or two and barely uses your PC.')),
      row('Priority', sel([['quality', 'Best quality'], ['balanced', 'Balanced'], ['save', 'Save quota']], cur.priority, 'priority')),
      h('div.help', { style: { margin: '-2px 0 8px', fontSize: '12px', color: 'var(--text-2)', lineHeight: '1.45' } }, cur.priority === 'quality' ? 'Always the most capable model you can use right now (subscriptions and free), adjusted by how each one actually does for you. Super simple messages are still answered instantly on your PC.' : cur.priority === 'save' ? 'Free models first; stronger ones when they run out.' : 'The brain weighs capability against cost for each task.'),
      toggleRow('Use pay-per-token models too', 'Include models billed per token (API keys) when picking the best one', cur.allowPaid, (v) => save({ allowPaid: v })),
      toggleRow('Check the work', 'After each task the brain checks the result; poor work is sent back with notes, then handed to the next best model', cur.review, (v) => save({ review: v })),
      row('Standard', sel([[true, 'Strict: finished, verified work'], [false, 'Lenient: only clear failures']].map(([v, l]) => [String(v), l]), String(cur.strict), 'strict')),
      row('Retries on the same model', sel([[0, 'None, switch right away'], [1, 'Once'], [2, 'Twice'], [3, '3 times']], cur.retries, 'retries')),
      row('Give up after', sel([[3, '3 attempts'], [6, '6 attempts'], [10, '10 attempts']], cur.maxLoops, 'maxLoops')),
      toggleRow('Ask me before it counts as done', 'After the work passes the check, you click Yes or No. No asks what to fix and sends it back', app.settings.signoff !== false, (v) => app.updateSettings({ signoff: v })));
  }

  function swarmRow() {
    const cur = app.swarm.cfg();
    const save = (patch) => app.updateSettings({ swarm: { ...app.swarm.cfg(), ...patch } });
    const n = h('select', { style: { width: 'auto', minWidth: '130px' } }, ...[2, 3, 4, 5, 6, 8].map((v) => h('option', { value: String(v), selected: v === cur.agents }, `${v} agents`)));
    n.addEventListener('change', () => save({ agents: Number(n.value) }));
    return h('div',
      h('div.help', { style: { margin: '2px 0 8px' } }, 'Type a big task and press the parallel agents button (or /swarm). Sway plans it into parts, runs each part in its own copy of the project on the best model for it, then merges everything back as normal edits.'),
      h('div.field.row-inline', { style: { margin: '4px 0 8px', display: 'flex', gap: '10px', alignItems: 'center' } }, h('span.label', 'Up to'), n),
      toggleRow('Lead reviews the combined result', 'After merging, your main model makes the parts work together and runs the checks', cur.review, (v) => save({ review: v })));
  }

  function failoverTab() {
    const cfg = { ...app.failoverCfg(), models: [...app.failoverCfg().models] };
    const selected = new Set(cfg.models);
    const order = orderList({
      keys: cfg.models, models, manual: cfg.order === 'list',
      head: h('div.order-row.main', h('span.drag-handle.off'), h('span.order-n', '0'), h('div.li-grow', h('div.li-title', app.homeKey ? modelName(models, app.homeKey) : 'Your selected model'), h('div.li-sub', 'used first · switched back to when it works again')), h('span.pill.ok', 'yours')),
      autoNote: 'Auto: the best-suited backup is chosen for each task (vision, context size, task difficulty, cost).',
      empty: 'Tick backup models on the left. They are tried before pi stops.',
      onChange: (keys) => { cfg.models = keys; },
      onRemove: (k) => { cfg.models = cfg.models.filter((x) => x !== k); selected.delete(k); list.redraw(); order.set(cfg.models); },
    });
    const list = groupedChecklist({
      models, selected, pins: pins(), homeKey: app.homeKey,
      badge: (k) => (app.router.cooldownLeft(k) ? h('span.pill.warn', { style: { marginLeft: '6px', fontSize: '10.5px', padding: '0 7px' } }, `cooling ${Math.ceil(app.router.cooldownLeft(k) / 60000)}m`) : null),
      onToggle: (k, on) => { if (on) { selected.add(k); cfg.models.push(k); } else { selected.delete(k); cfg.models = cfg.models.filter((x) => x !== k); } order.set(cfg.models); },
    });
    body.replaceChildren(
      h('div.settings-sec', { style: { marginTop: '0' } }, 'Local brain'),
      brainRow(),
      h('div.settings-sec', 'Failover'),
      toggleRow('Auto failover', 'Reroute automatically instead of stopping', cfg.enabled, (v) => { cfg.enabled = v; }),
      h('div.settings-sec', 'Reroute when the model…'),
      toggleRow('Hits a rate or usage limit', 'Benched for the time the provider says ("resets in 2h"), then used again', cfg.onLimits, (v) => { cfg.onLimits = v; }),
      toggleRow('Errors or goes down', "Outages, timeouts, overloaded, bad responses (after pi's own retries)", cfg.onErrors, (v) => { cfg.onErrors = v; }),
      toggleRow('Refuses the task', 'That one task goes to another model; the next task goes back to yours', cfg.onRefusals, (v) => { cfg.onRefusals = v; }),
      toggleRow('Switch back to my model', 'Return to your selected model as soon as it works again', cfg.switchBack, (v) => { cfg.switchBack = v; }),
      toggleRow('Switch accounts first', 'With several accounts for a provider, a limit moves to the next account on the same model before changing model', cfg.accounts, (v) => { cfg.accounts = v; }),
      toggleRow('Use my other models when all of these are out', 'If every backup is out of quota or credit, keep going on another connected model instead of stopping (free and subscription first)', cfg.overflow, (v) => { cfg.overflow = v; }),
      h('div.settings-sec', 'Advisor'),
      advisorRow(),
      h('div.settings-sec', 'Parallel agents'),
      swarmRow(),
      h('div.settings-sec', 'Model order'),
      h('div.field', { style: { margin: '6px 0 10px' } },
        seg([['best', 'Auto (best suited)'], ['list', 'Manual (my order)']], cfg.order, (v) => { cfg.order = v; order.set(cfg.models, { manual: v === 'list' }); }),
        h('div.help', 'Auto picks the backup that fits each task. Manual tries them strictly top to bottom; drag to reorder.')),
      h('div.route-grid',
        h('div', h('div.label.col-label', 'Backup models (your providers)'), list.el),
        h('div', h('div.label.col-label', 'Order in use'), order.el)));
    const benched = [...app.router.cooldown.keys()].filter((k) => app.router.cooldownLeft(k));
    foot.replaceChildren(...[h('div.help', 'Auto routes use their own models but follow these triggers.'), h('span.spacer'),
      benched.length ? h('button.btn', { title: 'Models skipped because they hit a limit. Clear them if you topped up or the quota reset early.', on: { click: () => { for (const k of benched) app.router.clearCooldown(k); toast(`${benched.length} benched model${benched.length === 1 ? '' : 's'} cleared.`, 'success'); render(); } } }, `Clear ${benched.length} benched`) : null,
      h('button.btn', { on: { click: close } }, 'Close'),
      h('button.btn.primary', { on: { click: async () => { await app.updateSettings({ failover: cfg }); app.renderModelChip(); app.renderRoutingButton(); toast(cfg.enabled ? `Auto failover on · ${cfg.models.length ? cfg.models.length + ' backups' : 'automatic backups'}` : 'Auto failover off', 'success', { timeout: 2000 }); close(); } } }, 'Save failover')].filter(Boolean));
  }

  // ---------------------------------------------------------------- routes
  function routesTab() {
    const routes = app.settings.routes || [];
    const active = app.settings.activeRoute || '';
    const cards = routes.map((r) => {
      const on = r.id === active;
      const sw = h('input', { type: 'checkbox' });
      sw.checked = on;
      sw.addEventListener('change', async () => { await app.activateRoute(sw.checked ? r.id : ''); render(); });
      return h('div.route-card' + (on ? '.on' : ''),
        h('span.li-ico.route', { html: ICONS.route }),
        h('div.li-grow', h('div.li-title', r.name), h('div.li-sub', `${ORDERING.find((o) => o[0] === r.strategy)?.[1] || r.strategy} order · main: ${modelName(models, r.main)} · ${(r.models || []).length} models`)),
        h('button.btn.sm', { on: { click: () => routeForm(r) } }, 'Edit'),
        h('button.icon-btn', { title: 'Duplicate', html: ICONS.copy, on: { click: async () => { await app.updateSettings({ routes: [...routes, { ...r, id: newId(), name: `${r.name} copy` }] }); render(); } } }),
        h('button.icon-btn', { title: 'Delete', html: ICONS.trash, on: { click: async () => {
          if (!(await confirmDialog({ title: 'Delete route?', message: `“${r.name}” will be removed.`, okLabel: 'Delete', danger: true }))) return;
          const patch = { routes: routes.filter((x) => x.id !== r.id) };
          if (active === r.id) patch.activeRoute = '';
          await app.updateSettings(patch);
          app.renderModelChip(); app.renderRoutingButton(); render();
        } } }),
        h('label.switch', { title: on ? 'Turn this route off' : 'Use this route' }, sw, h('span')));
    });
    body.replaceChildren(
      h('div.help', { style: { marginBottom: '10px' } }, 'An auto route groups models with a main model and an ordering. Only one route is active at a time; turning a route on replaces single-model mode.'),
      h('div.route-cards', cards.length ? cards : h('div.pal-empty', 'No routes yet.')),
      h('button.btn', { style: { marginTop: '12px' }, on: { click: () => routeForm(null) } }, h('span', { html: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>' }), 'New auto route'));
    foot.replaceChildren(h('span.spacer'), active ? h('button.btn', { on: { click: async () => { await app.activateRoute(''); render(); } } }, 'Turn routing off') : null, h('button.btn', { on: { click: close } }, 'Close'));
  }

  function routeForm(route, seedMain) {
    const isNew = !route;
    const d = route ? { ...route, models: [...(route.models || [])] } : { id: newId(), name: '', strategy: 'smart', main: seedMain || '', models: seedMain ? [seedMain] : [] };
    const selected = new Set(d.models);
    const fix = () => {
      if (!d.models.includes(d.main)) d.main = d.models[0] || '';
      if (d.main) d.models = [d.main, ...d.models.filter((k) => k !== d.main)];
    };
    fix();
    const name = h('input', { type: 'text', placeholder: 'e.g. Daily driver, Cheap + smart, Vision…', spellcheck: 'false' });
    name.value = d.name;
    const desc = h('div.help', ORDERING.find((o) => o[0] === d.strategy)?.[2] || '');
    const order = orderList({
      keys: d.models, models, mainKey: d.main, manual: d.strategy !== 'smart',
      autoNote: 'Auto: the model is chosen per task; this list is the candidate pool and the fallback order.',
      empty: 'Tick models on the left. The main model is used first.',
      onChange: (keys) => { d.models = keys; d.main = keys[0]; order.set(d.models, { mainKey: d.main }); },
      onRemove: (k) => { d.models = d.models.filter((x) => x !== k); selected.delete(k); fix(); list.redraw(); order.set(d.models, { mainKey: d.main }); },
      onSetMain: (k) => { d.main = k; fix(); order.set(d.models, { mainKey: d.main }); },
    });
    const list = groupedChecklist({
      models, selected, pins: pins(),
      onToggle: (k, on) => { if (on) { selected.add(k); d.models.push(k); } else { selected.delete(k); d.models = d.models.filter((x) => x !== k); } fix(); order.set(d.models, { mainKey: d.main }); },
    });
    body.replaceChildren(
      h('div.field', h('label', 'Route name'), name),
      h('div.field', h('div.label', 'Ordering'),
        seg(ORDERING.map(([v, l]) => [v, l]), d.strategy, (v) => { d.strategy = v; desc.textContent = ORDERING.find((o) => o[0] === v)[2]; order.set(d.models, { manual: v !== 'smart' }); }), desc),
      h('div.route-grid',
        h('div', h('div.label.col-label', 'Models (your providers)'), list.el),
        h('div', h('div.label.col-label', 'Main + order in use'), order.el)));
    foot.replaceChildren(
      h('button.btn', { on: { click: () => { tab = 'routes'; render(); } } }, '← Back'), h('span.spacer'),
      h('button.btn.primary', { on: { click: async () => {
        d.name = name.value.trim() || `Route ${(app.settings.routes || []).length + 1}`;
        fix();
        if (!d.models.length) { toast('Pick at least one model.', 'warning'); return; }
        const routes = [...(app.settings.routes || [])];
        const i = routes.findIndex((r) => r.id === d.id);
        if (i >= 0) routes[i] = d; else routes.push(d);
        await app.updateSettings({ routes });
        await app.activateRoute(d.id);
        tab = 'routes';
        render();
      } } }, isNew ? 'Create & use' : 'Save & use'));
    requestAnimationFrame(() => name.focus());
  }

  // ---------------------------------------------------------------- models
  function modelsTab() {
    const pinSet = pins();
    const fo = app.failoverCfg();
    const list = h('div.route-list.tall');
    const search = h('input', { type: 'text', placeholder: 'Filter models…', spellcheck: 'false' });
    function draw() {
      const q = search.value.trim().toLowerCase();
      list.replaceChildren();
      for (const [provider, items] of byProvider(models)) {
        const shown = items.filter((m) => !q || `${m.name} ${keyOf(m)}`.toLowerCase().includes(q));
        if (!shown.length) continue;
        const sub = isSubscription({ provider });
        list.append(h('div.prov-head.static', h('span.prov-name', provider), h('span.prov-count', `${items.length} models`),
          h('button.btn.sm' + (sub ? '.on-btn' : ''), { style: { marginLeft: 'auto' }, title: 'Subscription providers (flat monthly plan) are always listed, without per-token prices', on: { click: async () => {
            const cur = app.settings.subscriptionProviders || ['anthropic', 'openai', 'openai-codex'];
            const next = sub ? cur.filter((p) => p.toLowerCase() !== provider.toLowerCase()) : [...cur, provider];
            await app.updateSettings({ subscriptionProviders: next });
            models = await app.getModels();
            render();
          } } }, sub ? 'Subscription ✓' : 'Mark as subscription'),
          h('button.btn.sm', { on: { click: () => customForm(provider) } }, '+ Add model')));
        for (const m of shown) {
          const k = keyOf(m);
          const pinned = pinSet.has(k);
          const inFo = fo.models.includes(k);
          list.append(h('div.route-row.model-row',
            h('div.li-grow', h('div.li-title', pinned ? h('span.pin-mark', { html: ICONS.pin }) : null, m.name || m.id, keyOf(app.state.model || {}) === k ? h('span.cap', { style: { marginLeft: '6px' } }, 'in use') : null, hasInstructions(app, m) ? h('span.cap.mi-cap', { style: { marginLeft: '6px' }, title: (app.settings.modelInstructions || {})[k] }, 'custom instructions') : null), h('div.li-sub', m.id)),
            h('div.li-side', caps(m)),
            h('button.btn.sm' + (pinned ? '.on-btn' : ''), { title: pinned ? 'Unpin' : 'Pin to top of the model picker', on: { click: async () => {
              const p = [...(app.settings.pinnedModels || [])];
              const i = p.indexOf(k);
              if (i >= 0) p.splice(i, 1); else p.push(k);
              await app.updateSettings({ pinnedModels: p });
              render();
            } } }, pinned ? 'Pinned' : 'Pin'),
            h('button.btn.sm' + (inFo ? '.on-btn' : ''), { title: 'Use as a failover backup', on: { click: async () => {
              const f = app.failoverCfg();
              const ms = f.models.includes(k) ? f.models.filter((x) => x !== k) : [...f.models, k];
              await app.updateSettings({ failover: { ...f, models: ms } });
              app.renderRoutingButton();
              render();
            } } }, inFo ? 'Backup ✓' : 'Backup'),
            h('button.btn.sm' + (hasInstructions(app, m) ? '.on-btn' : ''), { title: 'Instructions only this model gets: a way of talking, a role, skills, a character…', on: { click: async () => { if (await editInstructions(app, m)) render(); } } }, hasInstructions(app, m) ? 'Instructions ✓' : 'Instructions'),
            h('button.btn.sm', { on: { click: async () => { await app.chooseModel(m); render(); } } }, 'Use')));
        }
      }
    }
    search.addEventListener('input', draw);
    draw();
    body.replaceChildren(
      h('div.row', { style: { marginBottom: '10px' } }, h('div.field', { style: { margin: 0, flex: 1 } }, search),
        h('button.btn', { on: { click: () => customForm('') } }, '+ Add your own model / provider')),
      h('div.help', { style: { marginBottom: '8px' } }, app.settings.showAllModels ? 'Showing every model from your providers. Turn off "Show all" to list only free models and subscription providers.' : 'Showing free models and your subscription providers. Paid per-token models are behind "Show all" (top right).'),
      list);
    foot.replaceChildren(h('span.spacer'), h('button.btn', { on: { click: close } }, 'Close'));
  }

  function customForm(provider) {
    const f = (label, el, help) => h('div.field', h('label', label), el, help ? h('div.help', help) : null);
    const inp = (ph, val = '') => { const i = h('input', { type: 'text', placeholder: ph, spellcheck: 'false' }); i.value = val; return i; };
    const num = (ph) => h('input', { type: 'number', placeholder: ph, min: '0' });
    const existing = byProvider(models).map(([p]) => p);
    const prov = inp('e.g. ollama, openrouter, my-proxy', provider);
    const isNewProvider = () => !existing.includes(prov.value.trim());
    const baseUrl = inp('e.g. http://localhost:11434/v1');
    const api = h('select', {}, ...[['openai-completions', 'OpenAI-compatible (chat completions)'], ['openai-responses', 'OpenAI Responses'], ['anthropic-messages', 'Anthropic Messages'], ['google-generative-ai', 'Google Generative AI']].map(([v, l]) => h('option', { value: v }, l)));
    const apiKey = inp('$MY_API_KEY  (env var), literal key, or !command');
    const id = inp('model id as the provider expects, e.g. qwen2.5-coder:32b');
    const name = inp('display name (optional)');
    const ctx = num('128000');
    const maxTok = num('16384');
    const costIn = num('0');
    const costOut = num('0');
    const vision = h('input', { type: 'checkbox' });
    const reasoning = h('input', { type: 'checkbox' });
    const provFields = h('div', f('Base URL', baseUrl), f('API type', api), f('API key', apiKey, 'Stored in ~/.pi/agent/models.json. Prefer $ENV_VAR so the key itself is not written to the file.'));
    const sync = () => { provFields.hidden = !isNewProvider(); };
    prov.addEventListener('input', sync);
    sync();
    body.replaceChildren(
      h('div.route-grid',
        h('div', f('Provider', prov, existing.length ? `Existing: ${existing.join(', ')}. A new name creates a provider.` : 'A new name creates a provider.'), provFields),
        h('div', f('Model id', id), f('Name', name),
          h('div.row', f('Context window', ctx), f('Max output tokens', maxTok)),
          h('div.row', f('$ / M input', costIn), f('$ / M output', costOut)),
          h('label.row', { style: { gap: '8px', margin: '6px 0' } }, vision, 'Accepts images (vision)'),
          h('label.row', { style: { gap: '8px' } }, reasoning, 'Supports reasoning / thinking'))));
    foot.replaceChildren(
      h('button.btn', { on: { click: () => { tab = 'models'; render(); } } }, '← Back'), h('span.spacer'),
      h('button.btn.primary', { on: { click: async () => {
        if (!prov.value.trim() || !id.value.trim()) { toast('Provider and model id are required.', 'warning'); return; }
        if (isNewProvider() && !baseUrl.value.trim()) { toast('A new provider needs a base URL.', 'warning'); return; }
        const model = { id: id.value.trim(), name: name.value.trim() || undefined, input: vision.checked ? ['text', 'image'] : ['text'], reasoning: reasoning.checked };
        if (ctx.value) model.contextWindow = Number(ctx.value);
        if (maxTok.value) model.maxTokens = Number(maxTok.value);
        if (costIn.value || costOut.value) model.cost = { input: Number(costIn.value || 0), output: Number(costOut.value || 0), cacheRead: 0, cacheWrite: 0 };
        const p = { id: prov.value.trim() };
        if (isNewProvider()) Object.assign(p, { baseUrl: baseUrl.value.trim(), api: api.value, apiKey: apiKey.value.trim() || 'none' });
        try {
          await invoke('models_config_add', { provider: p, model });
        } catch (e) { toast(`Couldn't save: ${e}`, 'error'); return; }
        toast(`Added ${p.id}/${model.id}. Reloading pi to pick it up…`, 'success');
        app.modelsCache = null;
        await app.reload({ quiet: true });
        try { models = await app.getModels(true); } catch { /* keep */ }
        tab = 'models';
        render();
      } } }, 'Add model'));
  }

  function render() {
    drawTabs();
    if (tab === 'failover') failoverTab();
    else if (tab === 'routes') routesTab();
    else modelsTab();
  }

  render();
  if (opts.editRoute === 'new') routeForm(null, opts.seedMain);
  else if (opts.editRoute) routeForm(opts.editRoute);
}
