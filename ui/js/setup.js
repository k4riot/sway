// First-run setup: a guided start that shows what Sway learned about this PC, runs the self-test, and
// walks through accounts and models, the local brain, browser sign-ins, the built-in workflows and
// notifications. /setup opens it again any time.
import { invoke } from './bridge.js';
import { h, modal, toast } from './ui.js';
import { runDoctor, checkRows } from './doctor.js';
import { WORKFLOWS, workflowStatus, installWorkflow } from './workflows.js';
import { NOTIFY_KINDS } from './notify.js';

const STEPS = [
  ['pc', 'Your PC'],
  ['check', 'Self-test'],
  ['models', 'Models & brain'],
  ['browser', 'Browser & accounts'],
  ['workflows', 'Workflows'],
  ['notify', 'Notifications'],
];

export async function openSetup(app) {
  let step = 0;
  let checks = null;
  const side = h('nav.su-steps');
  const body = h('div.su-main');
  const back = h('button.btn', { on: { click: () => go(step - 1) } }, 'Back');
  const next = h('button.btn.primary', { on: { click: () => (step === STEPS.length - 1 ? done() : go(step + 1)) } }, 'Next');
  const m = modal({ title: 'Set up Sway', body: h('div.modal-body.su-body', side, body), footer: [h('button.btn', { style: { marginRight: 'auto' }, on: { click: () => done(true) } }, 'Set up later'), back, next] });
  m.box.style.width = 'min(900px, 94vw)';
  m.box.style.maxWidth = 'min(900px, 94vw)';

  async function done(skipped = false) {
    await app.updateSettings({ onboarded: true });
    m.close();
    if (!skipped) toast('Sway is set up. /setup opens this again; /doctor re-runs the self-test.', 'success', { timeout: 6000 });
  }

  const para = (t) => h('p.su-p', t);
  const row = (label, value) => h('div.su-kv', h('span', label), h('b', value || '—'));

  async function render() {
    side.replaceChildren(...STEPS.map(([, label], i) => h('button.su-step' + (i === step ? '.on' : i < step ? '.past' : ''), { on: { click: () => go(i) } }, h('span.su-n', i < step ? '✓' : String(i + 1)), label)));
    back.disabled = step === 0;
    next.textContent = step === STEPS.length - 1 ? 'Finish' : 'Next';
    const id = STEPS[step][0];
    if (id === 'pc') {
      body.replaceChildren(h('h2', 'Sway works directly on this PC'), para('Every model Sway uses is told exactly what this computer is and what\'s installed, so it builds for real here instead of guessing.'), h('div.dr-wait', h('span.act-spin'), 'Reading the PC scan…'));
      let pc = null;
      for (let i = 0; i < 12 && !pc; i++) { pc = await invoke('pc_profile').catch(() => null); if (!pc) await new Promise((r) => setTimeout(r, 1500)); if (STEPS[step][0] !== 'pc') return; }
      if (!pc) { body.lastChild.replaceWith(para('The scan runs the first time pi starts a session. It will be ready in a moment; you can carry on.')); return; }
      const tools = Object.entries(pc.tools || {}).map(([k, v]) => `${k} ${String(v).replace(/^[^\d]*/, '').split(' ')[0]}`).join(' · ');
      body.lastChild.replaceWith(h('div.su-grid',
        row('System', `${pc.os || pc.platform}${pc.build ? ` (build ${pc.build})` : ''}`),
        row('Processor', `${pc.cpu || ''}${pc.cores ? ` · ${pc.cores} threads` : ''}`),
        row('Memory', pc.ramGb ? `${pc.ramGb} GB` : ''),
        row('Graphics', pc.gpu),
        row('Drives', pc.drives),
        row('Toolchains', tools),
        pc.platform === 'win32' ? row('C/C++', pc.visualStudio ? `${pc.visualStudio}${pc.wdk ? ' · WDK' : ''}` : 'Visual Studio build tools not found') : null,
        row('Scanned', new Date(pc.scanned).toLocaleString())));
    }
    if (id === 'check') {
      body.replaceChildren(h('h2', 'Self-test'), para('Checks every part of Sway on this PC. Anything with a Fix button can be repaired right here.'));
      if (!checks) {
        body.append(h('div.dr-wait', h('span.act-spin'), 'Checking everything… (about 10 seconds)'));
        checks = await runDoctor(app, { show: false });
        if (STEPS[step][0] !== 'check') return;
        body.lastChild.remove();
      }
      const bad = checks.filter((c) => c.state === 'fail').length;
      body.append(h('div.dr-score' + (bad ? '.bad' : '.ok'), bad ? `${bad} thing${bad > 1 ? 's' : ''} to fix` : 'Everything important works'), h('div.dr-list', ...checkRows(checks)),
        h('button.btn.sm', { style: { marginTop: '8px', alignSelf: 'flex-start' }, on: { click: () => { checks = null; render(); } } }, 'Run again'));
    }
    if (id === 'models') {
      const all = app.modelsCache?.all || [];
      const cfg = app.brainCfg();
      const local = all.filter((x) => x.provider === 'ollama');
      body.replaceChildren(h('h2', 'Models & the local brain'),
        para(all.length ? `${all.length} models connected, ${app.pickerModels().length} in your list.` : 'No models connected yet.'),
        h('button.btn', { on: { click: () => { m.close(); app.connect.show(); } } }, all.length ? 'Connect more accounts' : 'Connect an account'),
        h('div.su-card', h('b', 'Local brain'), para('A small model on your PC reads each task, sends it to your best model, checks the result against what you asked, and keeps going until it\'s right.'),
          local.length
            ? h('label.qu-opt', h('input', { type: 'checkbox', checked: cfg.on, on: { change: (e) => app.updateSettings({ localBrain: { ...(app.settings.localBrain || {}), on: e.target.checked } }) } }), 'Use the local brain (recommended)')
            : para('Needs Ollama with a small model. Settings → Local model sets it up in one click.')));
    }
    if (id === 'browser') {
      body.replaceChildren(h('h2', 'Browser & accounts'),
        para('The AI has its own real browser. Sign in once to the sites you want it to use (GitHub, your email, dashboards…), or import your sign-ins from Chrome or Edge. You always type your own passwords.'),
        h('button.btn.primary', { on: { click: () => app.showBrowser() } }, 'Open Browser & accounts'));
    }
    if (id === 'workflows') {
      body.replaceChildren(h('h2', 'Built-in workflows'), h('div.dr-wait', h('span.act-spin'), 'Checking…'));
      const st = (await workflowStatus()) || {};
      if (STEPS[step][0] !== 'workflows') return;
      body.lastChild.replaceWith(h('div.dr-list', ...WORKFLOWS.map((w) => {
        const on = !!st[w.key];
        const btn = h('button.btn.sm', { on: { click: async () => { btn.disabled = true; btn.textContent = 'Installing…'; const ok = await installWorkflow(app, w.id); btn.textContent = ok ? 'Installed' : 'Retry'; btn.disabled = ok; } } }, on ? 'Update' : 'Install');
        return h('div.dr-row.s-' + (on ? 'ok' : 'warn'), h('span.dr-ico', on ? '✓' : '!'), h('div.dr-txt', h('b', w.name), h('span', w.desc)), btn);
      })));
    }
    if (id === 'notify') {
      const n = app.settings.notifications && typeof app.settings.notifications === 'object' ? app.settings.notifications : {};
      const kinds = n.kinds || {};
      const save = (patch) => app.updateSettings({ notifications: { ...n, ...patch, kinds: { ...kinds, ...(patch.kinds || {}) } } }).then(render);
      const perm = await app.notify.permission();
      body.replaceChildren(h('h2', 'Notifications'),
        para('Sway lets you know when you\'re in another app or a game, and flashes its taskbar button. It stays quiet while you\'re looking at Sway.'),
        h('label.qu-opt', h('input', { type: 'checkbox', checked: n.on !== false, on: { change: (e) => save({ on: e.target.checked }) } }), h('b', 'Notify me')),
        h('label.qu-opt', h('input', { type: 'checkbox', checked: app.settings.finishSound !== false, on: { change: (e) => app.updateSettings({ finishSound: e.target.checked }).then(() => { if (e.target.checked) app.worklight?.chime(); }) } }), h('b', 'Play a soft chime'), ' when a long task finishes while you\'re in another window'),
        h('div.su-kinds', ...NOTIFY_KINDS.map(([k, label]) => h('label.qu-opt', h('input', { type: 'checkbox', checked: kinds[k] !== false, disabled: n.on === false, on: { change: (e) => save({ kinds: { [k]: e.target.checked } }) } }), label))),
        h('div.qu-row', { style: { marginTop: '10px' } },
          perm === 'granted' ? h('span.pd-muted', 'Windows allows Sway\'s notifications.') : h('button.btn.sm.primary', { on: { click: async () => { await app.notify.request(); render(); } } }, 'Allow notifications'),
          h('button.btn.sm', { on: { click: async () => { const prev = app.settings.notifications; await app.updateSettings({ notifications: { ...(prev || {}), always: true } }); await app.notify.send('done', 'Sway · Test notification', 'This is how Sway lets you know.'); await app.updateSettings({ notifications: prev }); } } }, 'Send a test')));
    }
  }

  function go(i) { step = Math.max(0, Math.min(STEPS.length - 1, i)); render(); }
  render();
}
