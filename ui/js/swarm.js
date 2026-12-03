// Parallel agents. One big task is planned into independent parts; each part runs in its own pi
// (a separate process in its own git worktree) on the model best suited to it. When they're
// done, their changes are merged into your project as normal edits and the lead model reviews.

import { invoke, listen } from './bridge.js';
import { keyOf, rankBest, isFailoverError, errorKind, retryAfterMs } from './router.js';
import { toast, confirmDialog, esc } from './ui.js';
import { brainPick } from './localbrain.js';

const PLAN_PROMPT = (task, n) => `You are planning work for ${n} AI coding agents that will run IN PARALLEL, each in its own copy of this repository.
Do NOT edit any files. Look at the project as needed, then split the task below into at most ${n} independent parts.
Rules: parts must touch different files where possible; each part must be doable on its own; skip parts that aren't needed (fewer is fine).
Reply with ONLY a JSON object, no prose, like:
{"parts":[{"title":"short name","task":"precise instructions for this agent","files":["paths it will mostly touch"]}]}

Task: ${task}`;

const WORK_PROMPT = (task, part, others, i, n) => `You are agent ${i + 1} of ${n}, working in parallel with other agents on this overall task:
"${task}"

YOUR PART: ${part.title}
${part.task}
${part.files?.length ? `Files you'll mostly touch: ${part.files.join(', ')}` : ''}

Other agents are handling: ${others || 'nothing else'}. Don't do their parts and avoid editing their files.
Work directly in this repository copy. Don't ask me questions; make sensible choices. When you're done, reply with a 2-4 line summary of what you changed.`;

let seq = 0;

class Worker {
  constructor(swarm, id, part) {
    this.swarm = swarm; this.id = id; this.part = part;
    this.status = 'starting'; this.model = null; this.tools = 0; this.lastTool = ''; this.text = '';
    this.error = ''; this.tried = new Set(); this.pending = new Map(); this.seq = 0; this.dir = '';
    this.startedAt = Date.now(); this.doneAt = 0; this.tokens = 0; this.files = [];
  }
  send(cmd, timeout = 45000) {
    const id = `${this.id}-${++this.seq}`;
    return new Promise((resolve, reject) => {
      const timer = timeout ? setTimeout(() => { this.pending.delete(id); reject(new Error(`agent didn't answer "${cmd.type}"`)); }, timeout) : 0;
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
    // Agents run unattended: decline any dialog an extension raises.
    if (rec.type === 'extension_ui_request') { invoke('swarm_send', { id: this.id, line: JSON.stringify({ type: 'extension_ui_response', id: rec.id, cancelled: true }) }).catch(() => {}); return; }
    if (rec.type === 'tool_execution_start') { this.tools++; this.lastTool = `${rec.toolName}${rec.args?.path ? ' ' + String(rec.args.path).split(/[\\/]/).pop() : rec.args?.command ? ' ' + String(rec.args.command).slice(0, 40) : ''}`; this.status = 'working'; }
    if (rec.type === 'message_end' && rec.message?.role === 'assistant') {
      const m = rec.message;
      this.tokens += (m.usage?.input || 0) + (m.usage?.output || 0);
      const t = (m.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
      if (t) this.text = t;
      if (m.stopReason === 'error') this.error = m.errorMessage || 'provider error';
    }
    if (rec.type === 'agent_settled') this.swarm.onSettled(this, rec);
    this.swarm.changed();
  }
}

export class Swarm {
  constructor(app) {
    this.app = app;
    this.workers = new Map();
    this.active = false;
    this.phase = '';
    this.task = '';
    listen('swarm-line', (p) => {
      const w = this.workers.get(p.id); if (!w) return;
      let rec; try { rec = JSON.parse(p.line); } catch { return; }
      w.onRecord(rec);
    });
    listen('swarm-exit', (p) => { const w = this.workers.get(p.id); if (w && w.status !== 'done' && w.status !== 'merged') { w.status = 'failed'; w.error = w.error || 'the agent exited'; this.onSettled(w, {}); } });
  }

  cfg() {
    const s = this.app.settings.swarm && typeof this.app.settings.swarm === 'object' ? this.app.settings.swarm : {};
    return { agents: Math.max(2, Math.min(8, s.agents || 4)), review: s.review !== false };
  }

  changed() { this.app.live?.render(); }

  /** Models the agents can use: the brain's candidates (your list, then other connected ones). */
  candidates() {
    const c = this.app.brainCandidates?.({}) || [];
    return c.length ? c : this.app.pickerModels().filter((m) => m.provider !== 'ollama' && this.app.allowedModel(m));
  }

  async run(task) {
    task = String(task || '').trim();
    if (!task) { toast('Tell the agents what to build: /swarm <task>', 'info'); return; }
    if (this.active) { toast('Parallel agents are already running.', 'warning'); return; }
    const cwd = this.app.state.cwd;
    let repo;
    try { repo = await invoke('repo_info', { cwd }); } catch (e) { toast(String(e), 'error'); return; }
    if (!repo.isRepo) {
      const ok = await confirmDialog({ title: 'Parallel agents need git', message: `Each agent works in its own copy of the project, which needs git. Make ${cwd} a git repository with a first commit?`, okLabel: 'Set it up' });
      if (!ok) return;
      try { await invoke('repo_init', { cwd }); } catch (e) { toast(String(e), 'error'); return; }
    }
    const models = this.candidates();
    if (!models.length) { toast('Connect a model first (Providers).', 'warning'); return; }
    this.active = true; this.task = task; this.workers.clear(); this.phase = 'planning'; this.cwd = cwd;
    this.app.live?.toggle?.(true);
    this.app.transcript.routeNote(`Parallel agents: planning “${task.slice(0, 60)}${task.length > 60 ? '…' : ''}”`, `up to ${this.cfg().agents} agents`);
    try {
      this.base = await invoke('swarm_base', { cwd });
      const parts = await this.#plan(task, models);
      this.phase = 'working';
      await this.#launch(task, parts, models);
    } catch (e) {
      toast(`Parallel agents: ${e.message || e}`, 'error');
      await this.#cleanup();
    }
  }

  async #plan(task, models) {
    const n = this.cfg().agents;
    const planner = new Worker(this, `p${++seq}`, { title: 'Planner', task: '' });
    this.workers.set(planner.id, planner);
    const best = rankBest(models, { message: task })[0];
    try {
      planner.dir = await invoke('swarm_worktree_add', { cwd: this.cwd, id: planner.id, base: this.base });
      await invoke('swarm_start', { id: planner.id, cwd: planner.dir, project: this.cwd });
      planner.model = best;
      await planner.send({ type: 'set_model', provider: best.provider, modelId: best.id }).catch(() => {});
      planner.status = 'planning';
      this.changed();
      const done = new Promise((res) => { planner.onDone = res; });
      await planner.send({ type: 'prompt', message: PLAN_PROMPT(task, n) }, 0);
      await Promise.race([done, new Promise((r) => setTimeout(r, 180000))]);
      const m = /\{[\s\S]*\}/.exec(planner.text);
      const parts = m ? (JSON.parse(m[0]).parts || []).filter((p) => p && p.task).slice(0, n) : [];
      if (!parts.length) throw new Error('no plan');
      return parts.map((p) => ({ title: String(p.title || 'Part').slice(0, 60), task: String(p.task), files: Array.isArray(p.files) ? p.files.slice(0, 12).map(String) : [] }));
    } catch {
      // Planning failed: one agent does the whole task.
      return [{ title: 'Whole task', task, files: [] }];
    } finally {
      await invoke('swarm_stop', { id: planner.id }).catch(() => {});
      await invoke('swarm_worktree_remove', { cwd: this.cwd, id: planner.id }).catch(() => {});
      this.workers.delete(planner.id);
    }
  }

  async #pickModel(part, models, used) {
    // The local brain (when on) picks per part; spread agents across models so one rate limit
    // doesn't stall them all.
    let order = null;
    const brain = this.app.brainModel?.();
    if (brain) { const r = await brainPick(brain, models, { message: part.task }).catch(() => null); order = r?.order; }
    order = order?.length ? [...order, ...rankBest(models.filter((m) => !order.includes(m)), { message: part.task })] : rankBest(models, { message: part.task });
    order = order.filter((m) => !this.app.router.coolingDown(keyOf(m)));
    return order.find((m) => (used.get(keyOf(m)) || 0) === 0) || order.sort((a, b) => (used.get(keyOf(a)) || 0) - (used.get(keyOf(b)) || 0))[0];
  }

  async #launch(task, parts, models) {
    const used = new Map();
    const titles = parts.map((p) => p.title);
    // Pick models one after another so the agents spread across your models.
    const picks = [];
    for (const part of parts) {
      const m = await this.#pickModel(part, models, used);
      used.set(keyOf(m), (used.get(keyOf(m)) || 0) + 1);
      picks.push(m);
    }
    await Promise.all(parts.map(async (part, i) => {
      const w = new Worker(this, `w${++seq}`, part);
      this.workers.set(w.id, w);
      this.changed();
      try {
        w.model = picks[i];
        w.dir = await invoke('swarm_worktree_add', { cwd: this.cwd, id: w.id, base: this.base });
        await invoke('swarm_start', { id: w.id, cwd: w.dir, project: this.cwd });
        await w.send({ type: 'set_model', provider: w.model.provider, modelId: w.model.id }).catch(() => {});
        w.tried.add(keyOf(w.model));
        w.status = 'working'; w.startedAt = Date.now();
        this.changed();
        await w.send({ type: 'prompt', message: WORK_PROMPT(task, part, titles.filter((_, j) => j !== i).join('; '), i, parts.length) }, 0);
      } catch (e) {
        w.status = 'failed'; w.error = e.message || String(e); this.onSettled(w, {});
      }
    }));
  }

  /** An agent finished a turn: success, failover to another model, or failed. */
  async onSettled(w, rec) {
    if (w.part.title === 'Planner') { w.onDone?.(); return; }
    if (w.status === 'done' || w.status === 'merged') return;
    if (w.error && w.status !== 'failed') {
      const err = w.error;
      if (isFailoverError(err) || errorKind(err) === 'limit') {
        if (w.model) this.app.router.markFailed?.(keyOf(w.model), retryAfterMs(err));
        const next = rankBest(this.candidates().filter((m) => !w.tried.has(keyOf(m)) && !this.app.router.coolingDown(keyOf(m))), { message: w.part.task })[0];
        if (next) {
          const from = w.model?.name || '';
          w.model = next; w.tried.add(keyOf(next)); w.error = ''; w.status = 'working';
          this.app.live?.onRoute?.(`Agent ${w.part.title}: ${from} out → ${next.name || next.id}`, 'parallel agent failover', 'warn');
          try { await w.send({ type: 'set_model', provider: next.provider, modelId: next.id }); await w.send({ type: 'prompt', message: 'Continue your part from where you stopped (the previous model hit a provider limit).' }, 0); return; } catch { /* fall through */ }
        }
      }
      w.status = 'failed';
    } else if (w.status !== 'failed') {
      w.status = 'done';
    }
    w.doneAt = Date.now();
    this.app.recordOutcome?.(w.model, { ok: w.status === 'done', ms: w.doneAt - w.startedAt, tokens: w.tokens, kind: 'parallel' });
    this.changed();
    const agents = [...this.workers.values()].filter((x) => x.part.title !== 'Planner');
    if (this.phase === 'working' && agents.length && agents.every((x) => x.status === 'done' || x.status === 'failed')) await this.#finish(agents);
  }

  async #finish(agents) {
    this.phase = 'merging';
    this.changed();
    const cwd = this.cwd;
    // Rewind point covering everything the agents are about to change.
    await invoke('checkpoint_create', { cwd, label: `Before parallel agents: ${this.task}` }).catch(() => {});
    const results = [];
    for (const w of agents.filter((x) => x.status === 'done')) {
      try { const r = await invoke('swarm_merge', { cwd, id: w.id, base: this.base }); w.files = r.files; w.status = 'merged'; results.push({ w, r }); }
      catch (e) { results.push({ w, r: { files: [], conflicts: [], error: String(e) } }); }
      this.changed();
    }
    const failed = agents.filter((x) => x.status === 'failed');
    await this.#cleanup();
    const files = [...new Set(results.flatMap((x) => x.r.files))];
    const conflicts = [...new Set(results.flatMap((x) => x.r.conflicts || []))];
    const lines = results.map(({ w, r }) => `<li><b>${esc(w.part.title)}</b> · ${esc(w.model?.name || '')} · ${r.files.length} file${r.files.length === 1 ? '' : 's'}${r.conflicts?.length ? ` · <span style="color:var(--warn)">${r.conflicts.length} conflict${r.conflicts.length === 1 ? '' : 's'}</span>` : ''}${r.error ? ` · ${esc(r.error)}` : ''}</li>`);
    for (const w of failed) lines.push(`<li><b>${esc(w.part.title)}</b> · failed: ${esc(w.error || 'unknown error')}</li>`);
    this.app.transcript.notice(conflicts.length || failed.length ? 'warn' : 'info',
      `<b>Parallel agents finished.</b> ${files.length} file${files.length === 1 ? '' : 's'} changed in your project${conflicts.length ? `, ${conflicts.length} with conflict markers to resolve` : ''}.<ul style="margin:8px 0 0 18px">${lines.join('')}</ul>`,
      [{ label: 'Rewind all of it', run: () => this.app.rewind?.toLabel(`Before parallel agents: ${this.task}`) }]);
    if (this.cfg().review && files.length && this.app.state.running && !this.app.state.isStreaming) {
      const summary = results.map(({ w, r }) => `- ${w.part.title} (${w.model?.name}): ${r.files.join(', ') || 'no changes'}${r.conflicts?.length ? ` [CONFLICTS: ${r.conflicts.join(', ')}]` : ''}\n  ${(w.text || '').split('\n').slice(0, 4).join(' ').slice(0, 400)}`).join('\n');
      const msg = `${results.length} parallel agents just worked on: "${this.task}". Their changes are now in the working tree (uncommitted):\n${summary}${failed.length ? `\nThese parts failed: ${failed.map((w) => w.part.title).join(', ')}.` : ''}\n\nReview the combined result: ${conflicts.length ? 'resolve the conflict markers, ' : ''}make the parts work together, fix anything missing, and run the relevant build or tests.`;
      try { await this.app.sendPrompt(msg, []); } catch { /* shown already */ }
    }
    this.phase = 'done';
    this.active = false;
    this.changed();
  }

  async stop() {
    if (!this.active) return;
    await this.#cleanup();
    this.phase = 'stopped'; this.active = false;
    toast('Parallel agents stopped. Your project wasn\'t changed.', 'info');
    this.changed();
  }

  async #cleanup() {
    await invoke('swarm_stop', {}).catch(() => {});
    for (const w of this.workers.values()) await invoke('swarm_worktree_remove', { cwd: this.cwd, id: w.id }).catch(() => {});
    if (this.phase !== 'merging') this.active = false;
  }

  /** Snapshot for the Live view. */
  view() {
    return {
      active: this.active, phase: this.phase, task: this.task,
      agents: [...this.workers.values()].map((w) => ({ id: w.id, title: w.part.title, model: w.model?.name || w.model?.id || '…', status: w.status, tools: w.tools, last: w.lastTool, error: w.error, files: w.files.length, secs: Math.round(((w.doneAt || Date.now()) - w.startedAt) / 1000) })),
    };
  }
}
