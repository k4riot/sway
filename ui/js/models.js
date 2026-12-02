// Model picker (pins, right-click menu, auto routes) and the auto-route editor.

import { h, ICONS, picker, modal, toast, contextMenu, copyText, confirmDialog, fmtTokens } from './ui.js';
import { STRATEGIES, keyOf } from './router.js';
import { openRouting } from './routing.js';
import { caps } from './modelui.js';

function modelName(models, key) {
  const m = models.find((x) => keyOf(x) === key);
  return m ? m.name || m.id : key?.split('/').slice(1).join('/') || '—';
}


function buildItems(app, models) {
  const pins = app.settings.pinnedModels || [];
  const pinSet = new Set(pins);
  const routes = app.settings.routes || [];
  const active = app.settings.activeRoute || '';
  const cur = app.state.model;
  const items = [];

  for (const r of routes) {
    items.push({
      id: 'route:' + r.id, kind: 'route', route: r, group: 'Auto route',
      title: r.name, current: active === r.id,
      sub: `${STRATEGIES[r.strategy]?.label || r.strategy} · main: ${modelName(models, r.main)} · ${(r.models || []).length} models`,
      keywords: 'route auto combo ' + (r.models || []).join(' '),
    });
  }
  const fo = app.failoverCfg();
  items.push({
    id: 'failover', kind: 'failover', group: 'Auto route', title: 'Auto failover',
    sub: fo.enabled
      ? (fo.models.length ? `On · ${fo.models.length} backup model${fo.models.length === 1 ? '' : 's'} · ${fo.order === 'best' ? 'best suited first' : 'your order'} · ${[fo.onLimits && 'limits', fo.onErrors && 'errors', fo.onRefusals && 'refusals'].filter(Boolean).join(', ')}` : `On · automatic: next best of your ${app.isPrivate ? 'private' : 'listed'} models · click to pick specific backups`)
      : 'Off: errors, limits and refusals stop the run',
    keywords: 'failover fallback backup limit refusal reroute',
  });
  items.push({ id: 'route:new', kind: 'new-route', group: 'Auto route', title: 'New auto route…', sub: 'Route between several models with a main model and a strategy (like OmniRoute)', keywords: 'route auto combo omniroute' });

  const toItem = (m, group) => ({
    id: keyOf(m), kind: 'model', data: m, group,
    title: m.name || m.id, sub: keyOf(m), pinned: pinSet.has(keyOf(m)),
    current: !active && cur && keyOf(cur) === keyOf(m),
    keywords: `${m.provider} ${m.id}`,
  });
  const byKey = new Map(models.map((m) => [keyOf(m), m]));
  for (const k of pins) if (byKey.has(k)) items.push(toItem(byKey.get(k), 'Pinned'));
  models.filter((m) => !pinSet.has(keyOf(m)))
    .sort((a, b) => a.provider.localeCompare(b.provider))
    .forEach((m) => items.push(toItem(m, m.provider)));
  return items;
}

export async function pickModel(app) {
  let models;
  try { models = await app.getModels(true); } catch (e) { toast(`Couldn't load models: ${e.message}`, 'error'); return; }
  if (!models.length && !app.settings.showAllModels && (app.modelsCache?.all || []).length) {
    await app.updateSettings({ showAllModels: true });
    models = await app.getModels();
    toast('No free or subscription models found, so all models are shown.', 'info');
  }
  if (!models.length) {
    toast('No models configured. Use /login or add a provider in ~/.pi/agent/models.json.', 'warning', {
      actions: [{ label: 'Open /login', run: () => app.openTerminal(['auth', 'login'], { handoff: false }) }],
    });
    return;
  }

  const togglePin = async (key, refresh) => {
    const pins = [...(app.settings.pinnedModels || [])];
    const i = pins.indexOf(key);
    if (i >= 0) pins.splice(i, 1); else pins.push(key);
    await app.updateSettings({ pinnedModels: pins });
    refresh(buildItems(app, models));
  };

  const showAll = h('input', { type: 'checkbox' });
  showAll.checked = !!app.settings.showAllModels;
  let refreshPicker = null;
  showAll.addEventListener('change', async () => {
    await app.updateSettings({ showAllModels: showAll.checked });
    models = await app.getModels();
    refreshPicker?.(buildItems(app, models));
  });
  const footer = app.isPrivate
    ? [h('button.btn.sm', {
      type: 'button',
      title: 'Choose which models private mode offers',
      on: {
        click: async () => {
          const keys = await app.private.pickModels({ initial: app.settings.privateModels || [] });
          if (!keys) return;
          await app.updateSettings({ privateModels: keys });
          models = await app.getModels();
          refreshPicker?.(buildItems(app, models));
        },
      },
    }, 'Edit private models…')]
    : [h('label.row.show-all', { title: 'Paid per-token models are hidden unless this is on' }, h('label.switch', showAll, h('span')), 'Show all models (incl. paid)')];
  await picker({
    actions: footer,
    onOpen: (api) => { refreshPicker = api.refresh; },
    title: 'Select model',
    subtitle: 'Right-click a model to pin it · Ctrl+P cycles scoped models',
    wide: true,
    items: buildItems(app, models),
    placeholder: 'Search models and routes…',
    render: (it) => {
      if (it.kind === 'failover') {
        const on = app.failoverCfg().enabled;
        return h('div.li-main.li-row', h('span.li-ico' + (on ? '.route' : ''), { html: '<svg viewBox="0 0 24 24"><path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/></svg>' }),
          h('div.li-grow', h('div.li-title', it.title), h('div.li-sub', it.sub)),
          h('div.li-side', h('span.pill.' + (on ? 'ok' : 'neutral'), on ? 'on' : 'off')));
      }
      if (it.kind === 'new-route') {
        return h('div.li-main.li-row', h('span.li-ico', { html: ICONS.route }), h('div.li-grow', h('div.li-title', it.title), h('div.li-sub', it.sub)));
      }
      if (it.kind === 'route') {
        const r = it.route;
        return h('div.li-main.li-row', h('span.li-ico.route', { html: ICONS.route }),
          h('div.li-grow', h('div.li-title', it.title), h('div.li-sub', it.sub)),
          h('div.li-side', h('span.cap', STRATEGIES[r.strategy]?.label || r.strategy)));
      }
      const left = app.router.cooldownLeft(it.id);
      return h('div.li-main.li-row',
        h('div.li-grow', h('div.li-title', it.pinned ? h('span.pin-mark', { html: ICONS.pin }) : null, it.title,
          left ? h('span.pill.warn', { style: { marginLeft: '8px', fontSize: '10.5px', padding: '0 7px' }, title: 'Hit a limit or failed; skipped until then' }, `cooling ${Math.ceil(left / 60000)}m`) : null),
          h('div.li-sub', it.sub)),
        h('div.li-side', caps(it.data)));
    },
    onContext: (it, e, { close, refresh }) => {
      if (it.kind === 'model') {
        contextMenu(e.clientX, e.clientY, [
          { label: it.pinned ? 'Unpin' : 'Pin to top', icon: ICONS.pin, run: () => togglePin(it.id, refresh) },
          { label: 'Use this model', run: async () => { close(); await app.chooseModel(it.data); } },
          'sep',
          { label: (app.failoverCfg().models || []).includes(it.id) ? 'Remove from failover backups' : 'Add to failover backups', icon: '<svg viewBox="0 0 24 24"><path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/></svg>', run: async () => {
            const fo = app.failoverCfg();
            const models2 = fo.models.includes(it.id) ? fo.models.filter((k) => k !== it.id) : [...fo.models, it.id];
            await app.updateSettings({ failover: { ...fo, models: models2 } });
            refresh(buildItems(app, models));
          } },
          { label: 'New auto route with this as main', icon: ICONS.route, run: () => { close(); editRoute(app, null, { main: it.id }); } },
          ...(app.settings.routes || []).map((r) => ({
            label: (r.models || []).includes(it.id) ? `Remove from “${r.name}”` : `Add to “${r.name}”`,
            run: async () => {
              const routes = (app.settings.routes || []).map((x) => {
                if (x.id !== r.id) return x;
                const has = (x.models || []).includes(it.id);
                if (has && x.main === it.id) { toast("That's the route's main model. Pick another main first (Edit route).", 'warning'); return x; }
                return { ...x, models: has ? x.models.filter((k) => k !== it.id) : [...(x.models || []), it.id] };
              });
              await app.updateSettings({ routes });
              refresh(buildItems(app, models));
            },
          })),
          'sep',
          { label: 'Copy model id', icon: ICONS.copy, run: () => copyText(it.id) },
        ]);
      } else if (it.kind === 'route') {
        contextMenu(e.clientX, e.clientY, [
          { label: 'Use this route', icon: ICONS.route, run: async () => { close(); await app.activateRoute(it.route.id); } },
          { label: 'Edit route…', icon: ICONS.edit, run: () => { close(); editRoute(app, it.route); } },
          { label: 'Duplicate', run: async () => {
            const copy = { ...it.route, id: newId(), name: `${it.route.name} copy` };
            await app.updateSettings({ routes: [...(app.settings.routes || []), copy] });
            refresh(buildItems(app, models));
          } },
          'sep',
          { label: 'Delete route', icon: ICONS.trash, danger: true, run: async () => {
            const ok = await confirmDialog({ title: 'Delete route?', message: `“${it.route.name}” will be removed.`, okLabel: 'Delete', danger: true });
            if (!ok) return;
            const routes = (app.settings.routes || []).filter((x) => x.id !== it.route.id);
            const patch = { routes };
            if (app.settings.activeRoute === it.route.id) patch.activeRoute = '';
            await app.updateSettings(patch);
            app.renderModelChip();
            refresh(buildItems(app, models));
          } },
        ]);
      }
    },
    onPick: async (it, { close }) => {
      if (it.kind === 'failover') { close(); editFailover(app); return true; }
      if (it.kind === 'new-route') { close(); editRoute(app, null); return true; }
      if (it.kind === 'route') { await app.activateRoute(it.route.id); return; }
      await app.chooseModel(it.data);
    },
  });
}

function newId() {
  return Math.random().toString(36).slice(2, 10);
}

/** Create or edit a route (opens the Routing panel). `seed` can preset { main }. */
export async function editRoute(app, route, seed = {}) {
  return openRouting(app, { tab: 'routes', editRoute: route || 'new', seedMain: seed.main });
}

/** Auto failover settings (opens the Routing panel). */
export async function editFailover(app) {
  return openRouting(app, { tab: 'failover' });
}
