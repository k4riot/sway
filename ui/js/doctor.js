// Self-test (/doctor): checks every part of Sway on this PC (pi, extensions, Node, Git, Python, the
// workflows, the AI browser, PC control, the brain, your models, pop-out windows, notifications) and
// fixes what it can with one click.
import { invoke } from './bridge.js';
import { h, modal, toast } from './ui.js';
import { keyOf } from './router.js';
import { brainPing } from './localbrain.js';

const ICON = { ok: '✓', warn: '!', fail: '✕', run: '' };

/** Checks only the UI can do. */
async function uiChecks(app) {
  const out = [];
  // Load the list first: the cache may be empty right after Sway opens.
  let all = [];
  let piErr = '';
  for (let i = 0; i < 6; i++) {
    try { all = await app.getModels(true, { all: true }); piErr = ''; } catch (e) { piErr = String(e?.message || e); }
    if (all.length) break;
    await new Promise((r) => setTimeout(r, 1500)); // pi may still be starting
  }
  out.push(piErr && !all.length
    ? { id: 'models', label: 'Models', state: 'warn', detail: `pi isn't answering yet (${piErr}). Run the self-test again in a moment.` }
    : all.length
    ? { id: 'models', label: 'Models', state: 'ok', detail: `${all.length} connected · ${app.pickerModels().length} in your list` }
    : { id: 'models', label: 'Models', state: 'fail', detail: 'pi has no models yet. Connect an account or add a provider.', action: ['Connect', () => app.connect?.show?.()] });
  if (app.isPrivate) {
    const keys = app.settings.privateModels || [];
    const gone = keys.filter((k) => !all.some((m) => keyOf(m) === k));
    out.push(gone.length
      ? { id: 'private', label: 'Private-mode models', state: 'warn', detail: `Not available any more: ${gone.join(', ')}` }
      : { id: 'private', label: 'Private-mode models', state: 'ok', detail: `${keys.length} selected, all available` });
  }
  const cfg = app.brainCfg?.() || {};
  let brain = app.brainModel?.();
  let ollama = '';
  if (cfg.on || app.settings.localFallback) {
    // Start Ollama if it isn't running (Sway also does this when it opens).
    try { ollama = await invoke('ollama_ensure'); } catch (e) { ollama = `error: ${e}`; }
    if (ollama === 'started') { try { all = await app.getModels(true, { all: true }); } catch {} brain = app.brainModel?.(); }
    out.push(ollama === 'running' || ollama === 'started'
      ? { id: 'ollama', label: 'Ollama', state: 'ok', detail: ollama === 'started' ? 'Was stopped; Sway started it.' : 'Running on port 11434.' }
      : ollama === 'not-installed'
        ? { id: 'ollama', label: 'Ollama', state: 'fail', detail: 'Not installed: the local brain and local model need it.', action: ['Set up', () => app.connect?.show?.()] }
        : { id: 'ollama', label: 'Ollama', state: 'fail', detail: String(ollama).replace(/^error:\s*/, ''), action: ['Start', () => invoke('ollama_ensure').then((r) => toast(`Ollama ${r}.`, 'success')).catch((e) => toast(String(e), 'error'))] });
  }
  if (!cfg.on) out.push({ id: 'brain', label: 'Local brain', state: 'warn', detail: 'Off: tasks aren\'t routed to the best model or checked against your request.', action: ['Turn on', () => app.updateSettings({ localBrain: { ...(app.settings.localBrain || {}), on: true } }).then(() => toast('Local brain is on.', 'success'))] });
  else if (!brain) out.push({ id: 'brain', label: 'Local brain', state: 'fail', detail: ollama === 'running' || ollama === 'started' ? `Ollama is running, but the brain's model (${cfg.model}) isn't there. Settings → Providers → Local model downloads it again.` : `Its model (${cfg.model}) needs Ollama running.`, action: ['Set up', () => app.connect?.show?.()] });
  else {
    const t0 = performance.now();
    try {
      const r = await brainPing(brain);
      out.push({ id: 'brain', label: 'Local brain', state: 'ok', detail: `${brain.name || brain.id} answered in ${Math.round(performance.now() - t0)} ms${String(r || '').trim() ? '' : ' (empty reply)'}` });
    } catch (e) { out.push({ id: 'brain', label: 'Local brain', state: 'fail', detail: `${brain.name || brain.id} didn't answer: ${e}` }); }
  }
  const loadErrs = (app.stderr || []).filter((l) => /Failed to load extension|conflicts with|Error:/i.test(l)).slice(-4);
  out.push(loadErrs.length
    ? { id: 'load', label: 'Extension loading', state: 'fail', detail: loadErrs.join('\n'), action: ['Reload pi', () => app.reload()] }
    : { id: 'load', label: 'Extension loading', state: 'ok', detail: 'No load errors or tool conflicts reported by pi.' });
  const T = window.__TAURI__;
  if (T?.webviewWindow?.WebviewWindow) {
    const r = await new Promise((res) => {
      const w = new T.webviewWindow.WebviewWindow('pop-doctor', { url: 'index.html?popout=doctor', visible: false, width: 200, height: 120 });
      const t = setTimeout(() => res('timed out'), 8000);
      w.once('tauri://created', () => { clearTimeout(t); w.close().catch(() => {}); res(''); });
      w.once('tauri://error', (e) => { clearTimeout(t); res(String(e.payload || e)); });
    });
    out.push({ id: 'popout', label: 'Pop-out windows', state: r ? 'fail' : 'ok', detail: r || 'Can open panels in their own windows.' });
  }
  if (app.notify) {
    const st = await app.notify.permission();
    out.push({ id: 'notify', label: 'Notifications', state: st === 'granted' ? 'ok' : 'warn', detail: st === 'granted' ? (app.notify.enabled() ? 'On: you hear about finished tasks, questions and sign-ins.' : 'Allowed, but turned off in Settings.') : 'Not allowed yet.', action: st === 'granted' ? null : ['Allow', () => app.notify.request()] });
  }
  const upd = await invoke('update_check').catch(() => null);
  out.push(upd && !upd.tag
    ? { id: 'update', label: 'Updates', state: 'ok', detail: `You're on ${upd.current}, built from source. No releases are published on GitHub yet, so there's nothing to update to.` }
    : upd
    ? { id: 'update', label: 'Updates', state: upd.tag && upd.tag.replace(/^v/, '') !== upd.current ? 'warn' : 'ok', detail: upd.tag && upd.tag.replace(/^v/, '') !== upd.current ? `${upd.tag} is available (you have ${upd.current}).` : `Up to date (${upd.current}).`, action: upd.tag && upd.tag.replace(/^v/, '') !== upd.current ? ['Update', () => app.checkUpdate(true)] : null }
    : { id: 'update', label: 'Updates', state: 'warn', detail: "Couldn't reach GitHub to check for updates (offline, or no release published yet)." });
  return out;
}

/** Runs every check and shows the report. Resolves to the list of results. */
export async function runDoctor(app, { show = true } = {}) {
  const list = h('div.dr-list', h('div.dr-wait', h('span.act-spin'), 'Checking everything… (the PC-control check compiles a helper, ~10 s)'));
  const summary = h('div.dr-sum');
  let m = null;
  if (show) {
    m = modal({ title: 'Self-test', body: h('div.modal-body.dr-body', summary, list), footer: [h('button.btn', { on: { click: () => m.close() } }, 'Close'), h('button.btn.primary', { on: { click: () => { m.close(); runDoctor(app); } } }, 'Run again')] });
  }
  const [rust, ui] = await Promise.all([invoke('doctor_run').catch((e) => [{ id: 'core', label: 'Sway backend', state: 'fail', detail: String(e) }]), uiChecks(app).catch((e) => [{ id: 'ui', label: 'Sway UI checks', state: 'fail', detail: String(e) }])]);
  const all = [...rust, ...ui];
  const bad = all.filter((c) => c.state === 'fail').length;
  const warn = all.filter((c) => c.state === 'warn').length;
  app.activity?.log(bad ? 'err' : warn ? 'warn' : 'ok', `Self-test: ${all.length - bad - warn} ok · ${warn} warnings · ${bad} problems`);
  if (!show) return all;
  summary.replaceChildren(h('div.dr-score' + (bad ? '.bad' : warn ? '.warn' : '.ok'), bad ? `${bad} problem${bad > 1 ? 's' : ''} to fix` : warn ? `Working · ${warn} thing${warn > 1 ? 's' : ''} worth a look` : 'Everything works'),
    h('span.pd-muted', `${all.length} checks`));
  list.replaceChildren(...checkRows(all));
  return all;
}

/** The checks as rows with Fix buttons (also used by the setup wizard). */
export function checkRows(all) {
  const order = { fail: 0, warn: 1, ok: 2 };
  return [...all].sort((a, b) => order[a.state] - order[b.state]).map((c) => {
    const btn = c.fix
      ? h('button.btn.sm', { on: { click: async () => {
        btn.disabled = true; btn.textContent = 'Fixing…';
        try { toast(await invoke('doctor_fix', { id: c.fix }), 'success', { timeout: 8000 }); btn.textContent = 'Done'; }
        catch (e) { toast(String(e), 'error', { timeout: 10000 }); btn.disabled = false; btn.textContent = 'Fix'; }
      } } }, 'Fix')
      : c.action ? h('button.btn.sm', { on: { click: () => c.action[1]() } }, c.action[0]) : null;
    return h('div.dr-row.s-' + c.state, h('span.dr-ico', ICON[c.state]), h('div.dr-txt', h('b', c.label), h('span', c.detail)), btn);
  });
}
