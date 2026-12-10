// The guard's two modes. Careful (default): asks before anything risky. Bypass: asks only when it's truly needed
// (outside the project, whole drives, disks, force-push to main, databases, internet scripts, publishing, secrets
// going into git, system files). The rules live in extension/sway-guard.ts; this is the switch and the badge.
import { invoke } from './bridge.js';
import { h, modal, toast } from './ui.js';

export const MODES = {
  careful: { title: 'Careful', sub: 'Asks before anything risky: deleting folders, git reset, force-push, secrets, edits outside the project.' },
  bypass: { title: 'Bypass', sub: 'Asks only when it truly matters. Cleanup inside the project just runs; it still stops for deleting outside the project or whole drives, formatting disks, force-pushing to main, dropping databases, internet scripts, publishing, committing secrets and system files.' },
};

export async function guardModeFor(cwd) {
  try { return await invoke('guard_mode', { scope: cwd || null, mode: null }); } catch { return 'careful'; }
}

/** Shows "Bypass" in the status bar while it's on, so it's never on by accident. */
export async function refreshGuardBadge(app) {
  const bar = document.getElementById('statusbar');
  if (!bar) return;
  let el = document.getElementById('st-guard');
  const mode = await guardModeFor(app.state?.cwd);
  if (mode !== 'bypass') { el?.remove(); return; }
  if (!el) {
    el = h('button#st-guard.st-item.st-guard', { title: 'Guard: Bypass — asks only when truly needed. Click to change.', on: { click: () => showGuardMode(app) } }, '🛡️ Bypass');
    document.getElementById('st-ext')?.after(el);
  }
}

export async function setGuardMode(app, mode, scope = 'project') {
  const cwd = app.state?.cwd;
  await invoke('guard_mode', { scope: scope === 'project' && cwd ? cwd : null, mode });
  await refreshGuardBadge(app);
  toast(mode === 'bypass' ? 'Bypass on: Sway only asks when it really matters.' : mode === 'careful' ? 'Careful mode: Sway asks before anything risky.' : 'Using your default guard mode here.', 'info');
}

export async function showGuardMode(app) {
  const cwd = app.state?.cwd;
  let projectSet = null, global = 'careful';
  try { global = await invoke('guard_mode', { scope: null, mode: null }); } catch {}
  const now = await guardModeFor(cwd);
  if (cwd && now !== global) projectSet = now;
  let pick = now;
  let scope = projectSet ? 'project' : 'all';
  const cards = Object.entries(MODES).map(([id, m]) => {
    const el = h('button.gm-card' + (id === pick ? '.on' : ''), { on: { click: () => { pick = id; cards.forEach((c) => c.classList.toggle('on', c.dataset.id === id)); } } },
      h('div.gm-title', m.title), h('div.gm-sub', m.sub));
    el.dataset.id = id;
    return el;
  });
  const scopeSel = h('select.gm-scope', { on: { change: (e) => (scope = e.target.value) } },
    h('option', { value: 'all' }, 'Everywhere (my default)'),
    cwd ? h('option', { value: 'project' }, 'Only this project') : null);
  scopeSel.value = scope;
  const m = modal({
    title: 'Safety guard',
    subtitle: 'How often Sway stops to ask before the agent does something risky.',
    body: h('div.modal-body.gm-body', ...cards, h('label.gm-scope-row', 'Apply to ', scopeSel),
      h('div.gm-note', 'Your team policy (if any) is always enforced, in both modes.')),
    footer: [h('button.btn', { on: { click: () => m.close() } }, 'Cancel'),
      h('button.btn.primary', { on: { click: async () => { m.close(); try { await setGuardMode(app, pick, scope); } catch (e) { toast(String(e), 'error'); } } } }, 'Save')],
  });
}
