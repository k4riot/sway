// Compare models: the same task runs on 2-4 models at once, each in its own copy of the project (a git worktree,
// like parallel agents). You watch them side by side, read each one's changes, optionally let another model judge,
// and keep the version you like: only that one's edits land in your project, with a rewind point first.

import { invoke, listen } from './bridge.js';
import { keyOf, rankBest } from './router.js';
import { h, toast, modal, confirmDialog, fmtTokens, fmtCost } from './ui.js';
import { diffEl } from './render.js';
import { judgePrompt, parseVerdict, defaultContenders } from './compare-core.js';

const WORK_PROMPT = (task) => `${task}

(You are one of several AI models given this exact task at the same time, each in its own copy of the project. Do the whole task yourself, as well as you can: don't ask me questions, make sensible choices, and check your work (build or run tests if the project has them). Finish with a short summary of what you did and anything left undone.)`;

export { judgePrompt, parseVerdict, defaultContenders };

let seq = 0;

class Contender {
  constructor(cmp, model) {
    this.cmp = cmp;
    this.id = `cmp${Date.now().toString(36)}${++seq}`.slice(-24);
    this.model = model;
    this.status = 'starting';
    this.tools = 0;
    this.log = [];
    this.text = '';
    this.error = '';
    this.tokens = 0;
    this.cost = 0;
    this.pending = new Map();
    this.n = 0;
    this.dir = '';
    this.startedAt = Date.now();
    this.doneAt = 0;
    this.diff = null;
  }

  send(cmd, timeout = 45000) {
    const id = `${this.id}-${++this.n}`;
    return new Promise((resolve, reject) => {
      const timer = timeout ? setTimeout(() => { this.pending.delete(id); reject(new Error(`no answer to "${cmd.type}"`)); }, timeout) : 0;
      this.pending.set(id, { resolve, reject, timer });
      invoke('swarm_send', { id: this.id, line: JSON.stringify({ ...cmd, id }) }).catch((e) => { this.pending.delete(id); clearTimeout(timer); reject(new Error(String(e))); });
    });
  }

  onRecord(rec) {
    if (rec.type === 'response') {
      const p = rec.id && this.pending.get(rec.id);
      if (p) { this.pending.delete(rec.id); clearTimeout(p.timer); rec.success ? p.resolve(rec.data ?? null) : p.reject(new Error(rec.error || 'failed')); }
      return;
    }
    if (rec.type === 'extension_ui_request') { invoke('swarm_send', { id: this.id, line: JSON.stringify({ type: 'extension_ui_response', id: rec.id, cancelled: true }) }).catch(() => {}); return; }
    if (rec.type === 'tool_execution_start') {
      this.tools++;
      const a = rec.args || {};
      const what = a.path || a.file_path ? String(a.path || a.file_path).split(/[\\/]/).pop() : a.command ? String(a.command).split('\n')[0].slice(0, 60) : a.pattern || '';
      this.log.push({ tool: rec.toolName, what });
      if (this.log.length > 40) this.log.shift();
      this.status = 'working';
    }
    if (rec.type === 'message_end' && rec.message?.role === 'assistant') {
      const m = rec.message;
      this.tokens += (m.usage?.input || 0) + (m.usage?.output || 0);
      this.cost += Number(m.usage?.cost?.total) || 0;
      const t = (m.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
      if (t) this.text = t;
      if (m.stopReason === 'error') this.error = m.errorMessage || 'provider error';
    }
    if (rec.type === 'agent_settled') this.cmp.settled(this);
    this.cmp.changed();
  }
}

export class Compare {
  constructor(app) {
    this.app = app;
    this.list = [];
    this.active = false;
    this.phase = '';
    this.task = '';
    this.verdict = null;
    this.view = null;
    listen('swarm-line', (p) => {
      const c = this.judge?.id === p.id ? this.judge : this.list.find((x) => x.id === p.id);
      if (!c) return;
      let rec; try { rec = JSON.parse(p.line); } catch { return; }
      c.onRecord(rec);
    });
    listen('swarm-exit', (p) => {
      if (this.judge?.id === p.id) { this.judge.onDone?.(); return; }
      const c = this.list.find((x) => x.id === p.id);
      if (c && (c.status === 'working' || c.status === 'starting')) { c.error = c.error || 'the model stopped unexpectedly'; this.settled(c); }
    });
  }

  /** Models that can take part: the ones you can pick in the model menu (free and subscription first). */
  async candidates() {
    let list = [];
    try { list = await this.app.getModels(); } catch { list = this.app.pickerModels?.() || []; }
    const brain = this.app.brainCandidates?.({}) || [];
    const seen = new Set();
    return [...brain, ...list]
      .filter((m) => m && !seen.has(keyOf(m)) && seen.add(keyOf(m)))
      .filter((m) => this.app.allowedModel?.(m) !== false && (m.provider !== 'ollama' || this.app.isPrivate));
  }

  /** `/compare [task]`: reopens a running comparison, or asks for the task and models. */
  async open(task = '') {
    if (this.active) { this.show(); return; }
    const models = await this.candidates();
    if (models.length < 2) { toast('Comparing needs at least two connected models. Add another provider first.', 'warning', { timeout: 6000 }); return; }
    const picked = await this.choose(models, task);
    if (picked) await this.start(picked.task, picked.models);
  }

  choose(models, task) {
    return new Promise((resolve) => {
      const chosen = new Set(defaultContenders(models, (ms) => rankBest(ms, { message: task || 'coding task' }), 3).map(keyOf));
      const area = h('textarea.cmp-task', { rows: 3, placeholder: 'What should they build or fix?', spellcheck: false }, task);
      const count = h('span.cmp-count');
      const start = h('button.btn.primary', { on: { click: () => go() } }, 'Start');
      const rows = models.slice(0, 40).map((m) => {
        const box = h('input', { type: 'checkbox', checked: chosen.has(keyOf(m)), on: { change: (e) => { if (e.target.checked) { if (chosen.size >= 4) { e.target.checked = false; toast('Up to 4 models at once.', 'info', { timeout: 1800 }); return; } chosen.add(keyOf(m)); } else chosen.delete(keyOf(m)); sync(); } } });
        return h('label.cmp-pick', box, h('span', h('b', m.name || m.id), h('small', ` ${m.provider}`)));
      });
      const sync = () => { count.textContent = `${chosen.size} selected`; start.disabled = chosen.size < 2; };
      sync();
      const body = h('div.modal-body.cmp-choose',
        h('div.cmp-h', 'Task'), area,
        h('div.cmp-h', 'Models ', h('small', '(2 to 4)'), count),
        h('div.cmp-picks', rows),
        h('small.cmp-tip', 'Each model works in its own copy of the project, so nothing changes until you keep a version.'));
      let done = false;
      const m = modal({ title: 'Compare models', subtitle: 'One task, several models side by side; keep the best result', body, footer: [h('span.spacer'), h('button.btn', { on: { click: () => m.close() } }, 'Cancel'), start], wide: true, onClose: () => { if (!done) resolve(null); } });
      function go() {
        const t = area.value.trim();
        if (!t) { area.focus(); toast('Describe the task first.', 'info', { timeout: 1800 }); return; }
        done = true;
        m.close();
        resolve({ task: t, models: models.filter((x) => chosen.has(keyOf(x))) });
      }
      setTimeout(() => area.focus(), 50);
    });
  }

  async start(task, models) {
    if (this.app.swarm?.active) { toast('Parallel agents are running. Wait for them to finish first.', 'warning'); return; }
    const cwd = this.app.state.cwd;
    try {
      const repo = await invoke('repo_info', { cwd });
      if (!repo.isRepo) {
        const ok = await confirmDialog({ title: 'Comparing needs git', message: `Each model works in its own copy of the project, which needs git. Make ${cwd} a git repository with a first commit?`, okLabel: 'Set it up' });
        if (!ok) return;
        await invoke('repo_init', { cwd });
      }
      this.base = await invoke('swarm_base', { cwd });
    } catch (e) { toast(String(e.message || e), 'error'); return; }
    this.active = true;
    this.cwd = cwd;
    this.task = task;
    this.verdict = null;
    this.phase = 'working';
    this.startedAt = Date.now();
    this.list = models.map((m) => new Contender(this, m));
    this.app.transcript.routeNote(`Comparing ${models.length} models on “${task.slice(0, 60)}${task.length > 60 ? '…' : ''}”`, models.map((m) => m.name || m.id).join(' vs '));
    this.show();
    await Promise.all(this.list.map(async (c) => {
      try {
        c.dir = await invoke('swarm_worktree_add', { cwd, id: c.id, base: this.base });
        await invoke('swarm_start', { id: c.id, cwd: c.dir, project: cwd });
        await c.send({ type: 'set_model', provider: c.model.provider, modelId: c.model.id });
        c.status = 'working';
        c.startedAt = Date.now();
        this.changed();
        await c.send({ type: 'prompt', message: WORK_PROMPT(task) }, 0);
      } catch (e) {
        c.error = e.message || String(e);
        this.settled(c);
      }
    }));
  }

  async settled(c) {
    if (c.status === 'done' || c.status === 'failed') return;
    c.status = c.error ? 'failed' : 'done';
    c.doneAt = Date.now();
    if (c.error && /limit|quota|429|credit/i.test(c.error)) this.app.router?.markFailed?.(keyOf(c.model));
    try { c.diff = await invoke('swarm_diff', { cwd: this.cwd, id: c.id, base: this.base }); } catch { c.diff = null; }
    invoke('swarm_stop', { id: c.id }).catch(() => {});
    this.changed();
    if (this.list.every((x) => x.status === 'done' || x.status === 'failed')) {
      this.phase = 'review';
      this.changed();
      const ok = this.list.filter((x) => x.status === 'done' && x.diff?.files?.length);
      if (!this.view?.isConnected) toast(`Compare models: all ${this.list.length} finished.`, 'success', { timeout: 10000, actions: [{ label: 'Review', run: () => this.show() }] });
      this.app.notify?.send?.('done', 'Sway · Comparison finished', `${ok.length} of ${this.list.length} models made changes`);
      if (ok.length >= 2 && this.app.settings.compareAutoJudge !== false) this.runJudge();
    }
  }

  /** Another model reads every version and picks the best. */
  async runJudge() {
    if (this.judging || this.list.length < 2) return;
    const entries = this.list.map((c) => ({ summary: c.text, files: c.diff?.files || [], patch: c.diff?.patch || '', failed: c.status !== 'done' }));
    const used = new Set(this.list.map((c) => keyOf(c.model)));
    const pool = (await this.candidates()).filter((m) => !this.app.router?.coolingDown?.(keyOf(m)));
    const judgeModel = rankBest(pool.filter((m) => !used.has(keyOf(m))), { message: 'review code carefully' })[0] || rankBest(pool, { message: 'review code carefully' })[0];
    if (!judgeModel) return;
    this.judging = { model: judgeModel };
    this.changed();
    const j = new Contender(this, judgeModel);
    this.judge = j;
    const done = new Promise((res) => { j.onDone = res; });
    // The judge reports through the same records; route its "settled" to the promise instead of the list.
    j.onRecord = ((orig) => (rec) => { if (rec.type === 'agent_settled') { j.onDone(); return; } orig.call(j, rec); })(j.onRecord);
    try {
      j.dir = await invoke('swarm_worktree_add', { cwd: this.cwd, id: j.id, base: this.base });
      await invoke('swarm_start', { id: j.id, cwd: j.dir, project: this.cwd });
      await j.send({ type: 'set_model', provider: judgeModel.provider, modelId: judgeModel.id });
      await j.send({ type: 'prompt', message: judgePrompt(this.task, entries) }, 0);
      await Promise.race([done, new Promise((r) => setTimeout(r, 240000))]);
      const v = parseVerdict(j.text, entries.length);
      this.verdict = v ? { ...v, by: judgeModel.name || judgeModel.id, own: used.has(keyOf(judgeModel)) } : null;
      if (!v) toast('The judge didn\'t give a clear answer. Pick the one you like.', 'info');
    } catch (e) {
      toast(`Couldn't get a verdict: ${e.message || e}`, 'warning');
    } finally {
      await invoke('swarm_stop', { id: j.id }).catch(() => {});
      await invoke('swarm_worktree_remove', { cwd: this.cwd, id: j.id }).catch(() => {});
      this.judge = null;
      this.judging = null;
      this.changed();
    }
  }

  /** Brings one version into the project (after a rewind point) and throws the others away. */
  async keep(c) {
    if (this.phase === 'keeping') return;
    const others = this.list.filter((x) => x !== c && x.status === 'working');
    if (others.length && !(await confirmDialog({ title: 'Keep this version now?', message: `${others.length} other model${others.length === 1 ? ' is' : 's are'} still working and will be stopped.`, okLabel: 'Keep it' }))) return;
    this.phase = 'keeping';
    this.changed();
    const label = `Before keeping ${c.model.name || c.model.id}'s version`;
    await invoke('checkpoint_create', { cwd: this.cwd, label }).catch(() => {});
    let r;
    try { r = await invoke('swarm_merge', { cwd: this.cwd, id: c.id, base: this.base }); } catch (e) { r = { files: [], conflicts: [], error: String(e) }; }
    this.app.recordOutcome?.(c.model, { ok: true, ms: (c.doneAt || Date.now()) - c.startedAt, tokens: c.tokens, kind: 'compare' });
    const name = c.model.name || c.model.id;
    const rivals = this.list.filter((x) => x !== c).map((x) => x.model.name || x.model.id).join(', ');
    await this.close(true);
    const files = r.files?.length || 0;
    this.app.transcript.notice(r.conflicts?.length || r.error ? 'warn' : 'info',
      `<b>Kept ${escapeHtml(name)}'s version</b> (compared with ${escapeHtml(rivals)}). ${files} file${files === 1 ? '' : 's'} changed in your project${r.conflicts?.length ? `, ${r.conflicts.length} with conflict markers to resolve` : ''}${r.error ? `: ${escapeHtml(r.error)}` : '.'}`,
      [{ label: 'Rewind', run: () => this.app.rewind?.toLabel(label) }]);
    toast(`${name}'s version is now in your project.`, 'success');
  }

  /** Stops everything and removes the copies. `kept` = a version was just merged. */
  async close(kept = false) {
    if (!kept && this.active && this.phase !== 'review' && !(await confirmDialog({ title: 'Stop comparing?', message: 'The models will stop and their work will be thrown away. Your project stays as it is.', okLabel: 'Stop', danger: true }))) return;
    if (!kept && this.active && this.phase === 'review' && !(await confirmDialog({ title: 'Discard all versions?', message: 'None of them will be kept. Your project stays as it is.', okLabel: 'Discard', danger: true }))) return;
    const all = [...this.list, this.judge].filter(Boolean);
    this.active = false;
    this.phase = '';
    this.list = [];
    this.hide();
    for (const c of all) {
      await invoke('swarm_stop', { id: c.id }).catch(() => {});
      await invoke('swarm_worktree_remove', { cwd: this.cwd, id: c.id }).catch(() => {});
    }
  }

  // ---- view -----------------------------------------------------------------------------------------------

  show() {
    if (this.view?.isConnected) return;
    this.app.brain?.close?.();
    this.app.launcher?.close?.();
    this.grid = h('div.cmp-grid');
    this.headState = h('span.cmp-state');
    this.judgeBtn = h('button.btn.sm', { title: 'Another model reads every version and picks the best', on: { click: () => this.runJudge() } }, 'Ask AI to judge');
    this.closeBtn = h('button.btn.sm', { on: { click: () => this.close() } }, 'Stop');
    this.view = h('section.cmp-view',
      h('div.term-bar',
        h('span.term-title', 'Compare models', h('small', { title: this.task }, ` · ${this.task.length > 90 ? this.task.slice(0, 87) + '…' : this.task}`)),
        h('span.spacer'),
        this.headState,
        this.judgeBtn,
        this.closeBtn,
        h('button.btn.sm.primary', { title: 'Back to the chat; the models keep working', on: { click: () => this.hide() } }, 'Back to chat')),
      this.grid);
    document.getElementById('main').append(this.view);
    this.render();
    clearInterval(this.ticker);
    this.ticker = setInterval(() => { if (this.view?.isConnected && this.phase === 'working') this.render(); }, 1000);
  }

  hide() {
    clearInterval(this.ticker);
    this.view?.remove();
    this.view = null;
  }

  changed() {
    if (this.view?.isConnected) {
      cancelAnimationFrame(this.raf);
      this.raf = requestAnimationFrame(() => this.render());
    }
    this.app.live?.render?.();
  }

  render() {
    if (!this.view?.isConnected) return;
    const list = this.list;
    const done = list.filter((c) => c.status === 'done' || c.status === 'failed').length;
    this.headState.textContent = this.phase === 'working' ? `${done} of ${list.length} finished · ${secs(Date.now() - this.startedAt)}`
      : this.judging ? `${this.judging.model.name || this.judging.model.id} is judging…`
      : this.phase === 'keeping' ? 'Bringing it into your project…'
      : this.verdict ? `Judged by ${this.verdict.by}${this.verdict.own ? ' (it judged anonymous versions, its own included)' : ''}` : 'Pick the version to keep';
    this.judgeBtn.hidden = !(this.phase === 'review' && !this.judging && list.filter((c) => c.diff?.files?.length).length >= 2);
    this.judgeBtn.textContent = this.verdict ? 'Judge again' : 'Ask AI to judge';
    this.closeBtn.textContent = this.phase === 'review' ? 'Discard all' : 'Stop';
    this.grid.style.setProperty('--cols', String(list.length));
    this.grid.replaceChildren(...list.map((c, i) => this.card(c, i)));
  }

  card(c, i) {
    const pick = this.verdict?.pick === i;
    const score = this.verdict?.scores?.[i];
    const d = c.diff;
    const name = c.model.name || c.model.id;
    const statusPill = c.status === 'done' ? h('span.cmp-pill.ok', 'Done')
      : c.status === 'failed' ? h('span.cmp-pill.err', /limit|quota|429|credit/i.test(c.error) ? 'Out of quota' : 'Failed')
      : h('span.cmp-pill.run', h('i.cmp-spin'), c.status === 'starting' ? 'Starting' : 'Working');
    const metrics = h('div.cmp-metrics',
      h('span', { title: 'Time' }, `⏱ ${secs((c.doneAt || Date.now()) - c.startedAt)}`),
      h('span', { title: 'Tool calls' }, `🔧 ${c.tools}`),
      c.tokens ? h('span', { title: 'Tokens' }, fmtTokens(c.tokens)) : null,
      h('span', { title: 'Cost (pay-as-you-go keys only)' }, c.cost ? fmtCost(c.cost) : '$0'));
    const body = [];
    if (c.status === 'working' || c.status === 'starting') {
      body.push(h('div.cmp-log', c.log.slice(-9).map((l, k, arr) => h('div' + (k === arr.length - 1 ? '.now' : ''), h('b', l.tool), ' ', l.what))));
    } else {
      if (c.error) body.push(h('div.cmp-error', c.error.slice(0, 300)));
      if (c.text) body.push(h('div.cmp-summary', c.text.replace(/```[\s\S]*?```/g, '[code]').slice(0, 900)));
      if (d?.files?.length) {
        body.push(h('div.cmp-files',
          h('div.cmp-files-head', `${d.files.length} file${d.files.length === 1 ? '' : 's'} `, h('span.add', `+${d.add}`), ' ', h('span.del', `−${d.del}`)),
          ...d.files.slice(0, 12).map((f) => h('button.cmp-file', { title: 'Show this change', on: { click: () => this.showDiff(c, f.path) } }, h('span', f.path), f.binary ? h('small', 'binary') : h('small', h('span.add', `+${f.add}`), ' ', h('span.del', `−${f.del}`)))),
          d.files.length > 12 ? h('small.cmp-more', `+${d.files.length - 12} more`) : null));
      } else if (c.status === 'done') {
        body.push(h('div.cmp-empty', 'No files changed.'));
      }
    }
    const actions = h('div.cmp-actions',
      d?.files?.length ? h('button.btn.sm', { on: { click: () => this.showDiff(c) } }, 'View changes') : null,
      c.dir && c.status !== 'starting' ? h('button.btn.sm', { title: 'Open this version\'s copy of the project (to run or look at it)', on: { click: () => invoke('open_path', { path: c.dir }).catch((e) => toast(String(e), 'error')) } }, 'Open folder') : null,
      h('span.spacer'),
      d?.files?.length && this.phase !== 'keeping' ? h('button.btn.sm' + (pick || (this.phase === 'review' && !this.verdict) ? '.primary' : ''), { on: { click: () => this.keep(c) } }, 'Keep this one') : null);
    return h('article.cmp-card' + (pick ? '.pick' : '') + (c.status === 'failed' ? '.failed' : ''),
      h('header.cmp-head',
        h('div.cmp-name', h('b', name), h('small', c.model.provider)),
        statusPill),
      pick ? h('div.cmp-verdict', h('b', `🏆 ${this.verdict.by}'s pick`), score != null ? h('small', ` · ${score}/10`) : null, this.verdict.why ? h('div', this.verdict.why) : null)
        : score != null ? h('div.cmp-score', `Judge's score: ${score}/10`) : null,
      metrics,
      h('div.cmp-body', body),
      actions);
  }

  showDiff(c, file) {
    const d = c.diff;
    if (!d) return;
    let patch = d.patch;
    if (file) {
      const chunks = patch.split(/(?=^diff --git )/m);
      patch = chunks.find((ch) => ch.split('\n')[0].includes(` b/${file}`)) || patch;
    }
    modal({ title: `${c.model.name || c.model.id}${file ? ` · ${file}` : ''}`, subtitle: `${d.files.length} file${d.files.length === 1 ? '' : 's'} · +${d.add} −${d.del}${d.truncated ? ' · long diff, cut off' : ''}`, body: h('div.modal-body.cmp-diff', diffEl(patch)), wide: true });
  }

  /** Snapshot for the Live view. */
  snapshot() {
    return { active: this.active, phase: this.phase, task: this.task, models: this.list.map((c) => ({ name: c.model.name || c.model.id, status: c.status, tools: c.tools })) };
  }
}

function secs(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}
