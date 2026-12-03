// Live view: a terminal-style map of what Sway is doing right now. The lead model builds, Sway's
// router makes the quick forks (which model, failover, which account), tools fan out in lanes, and
// the advisor model reviews at checkpoints. Everything shown comes from real pi / router events.

import { popButton } from './popout.js';
import { h, ICONS } from './ui.js';

export const LIVE_ICON = '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M7 9l3 3-3 3M12.5 15H17"/></svg>';

const LANES = [
  { id: 'search', label: 'search', job: 'maps the repo', tools: ['find', 'ls', 'glob', 'list', 'tree'] },
  { id: 'grep', label: 'grep', job: 'finds call sites', tools: ['grep', 'rg', 'search'] },
  { id: 'read', label: 'read', job: 'reads files', tools: ['read', 'view', 'cat'] },
  { id: 'edit', label: 'edit', job: 'writes changes', tools: ['edit', 'write', 'multiedit', 'apply_patch'] },
  { id: 'shell', label: 'shell', job: 'runs tests + commands', tools: ['bash', 'shell', 'exec'] },
  { id: 'web', label: 'web', job: 'researches + browses', tools: ['web_search', 'web_fetch', 'browser', 'websearch', 'webfetch'] },
];

const short = (m) => (m ? (m.name || m.id || '').replace(/\s*\(.*\)\s*$/, '') : '—');
const tiny = (m) => short(m).replace(/\s*(Claude-Opus\s*)?Abliterated\b/i, '').replace(/\s*\(QAT\)/i, '');
const clock = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

export class LiveView {
  constructor(app) {
    this.app = app;
    this.el = null;
    this.log = [];
    this.lanes = Object.fromEntries(LANES.map((l) => [l.id, { calls: 0, running: 0, errors: 0, last: '' }]));
    this.forks = { pick: 0, failover: 0, account: 0, total: 0, last: '' };
    this.lead = { busy: false, turnTools: 0 };
    this.raf = 0;
  }

  get open() { return !!this.el?.isConnected; }

  toggle(force) {
    const on = force ?? !this.open;
    const wrap = document.getElementById('transcript-wrap');
    if (on && !this.open) {
      this.app.progress?.toggle?.(false);
      this.el = h('aside.live-view', { 'aria-label': 'Live view' });
      wrap.append(this.el);
      wrap.classList.add('live-on');
      this.render();
    } else if (!on && this.open) {
      this.el.remove();
      this.el = null;
      wrap.classList.remove('live-on');
    }
    document.getElementById('btn-live')?.classList.toggle('on', this.open);
  }

  // ---------------------------------------------------------------- inputs
  push(kind, who, text) {
    this.log.push({ t: clock(), kind, who, text: String(text).replace(/\s+/g, ' ').slice(0, 140) });
    if (this.log.length > 60) this.log.shift();
    this.soon();
  }

  laneOf(tool, args) {
    const n = String(tool || '').toLowerCase();
    if (/^(web_search|web_fetch|browser|websearch|webfetch)$/i.test(n)) return LANES.find((l) => l.id === 'web');
    const lane = LANES.find((l) => l.tools.some((t) => n === t || n.endsWith('_' + t) || n.startsWith(t + '_'))) || null;
    // Shell commands that only read, search or list count in those lanes.
    if (lane?.id === 'shell' && args?.command) {
      const c = String(args.command).trim().replace(/^(cd\s+\S+\s*(&&|;)\s*)+/i, '');
      if (/^(cat|type|head|tail|less|more|bat|get-content|gc|sed\s+-n|nl)\b/i.test(c)) return LANES[2];
      if (/^(rg|grep|egrep|findstr|ag|ack|select-string|sls|git\s+grep)\b/i.test(c) || /\|\s*(rg|grep|findstr|select-string)\b/i.test(c) && /^(cat|type|git\s+log)/i.test(c) === false) return LANES[1];
      if (/^(ls|dir|find|fd|tree|get-childitem|gci|git\s+ls-files|wc\s+-l)\b/i.test(c)) return LANES[0];
    }
    return lane;
  }

  onEvent(ev) {
    switch (ev.type) {
      case 'agent_start': this.lead.busy = true; this.lead.turnTools = 0; this.soon(); break;
      case 'agent_settled': this.lead.busy = false; for (const l of Object.values(this.lanes)) l.running = 0; this.soon(); break;
      case 'tool_execution_start': {
        const lane = this.laneOf(ev.toolName, ev.args);
        (this.callLane ||= new Map()).set(ev.toolCallId, lane);
        this.lead.turnTools++;
        if (lane) {
          const s = this.lanes[lane.id];
          s.calls++;
          s.running++;
          s.last = describe(ev.toolName, ev.args);
        }
        this.push('tool', ev.toolName, describe(ev.toolName, ev.args));
        break;
      }
      case 'tool_execution_end': {
        const lane = this.callLane?.has(ev.toolCallId) ? this.callLane.get(ev.toolCallId) : this.laneOf(ev.toolName);
        this.callLane?.delete(ev.toolCallId);
        if (lane) {
          const s = this.lanes[lane.id];
          s.running = Math.max(0, s.running - 1);
          if (ev.isError) s.errors++;
        }
        if (ev.isError) this.push('err', ev.toolName, 'error · ' + textOf(ev.result).slice(0, 90));
        else this.soon();
        break;
      }
      case 'auto_retry_start': this.push('warn', 'pi', `retry ${ev.attempt}/${ev.maxAttempts} · ${String(ev.errorMessage || '').slice(0, 80)}`); break;
      default: break;
    }
  }

  /** Router decisions (from Sway's route notes). */
  onRoute(text, reason) {
    const t = `${text}${reason ? ' · ' + reason : ''}`;
    const kind = /account|using .* for /i.test(text) ? 'account' : /limit|failed|declined|out of/i.test(text) ? 'failover' : 'pick';
    this.forks[kind]++;
    this.forks.total++;
    this.forks.last = t;
    this.push('fork', 'router', t);
  }

  onAdvisor(text) { this.push('adv', 'advisor', text); }

  /** Local brain activity (picking a model, checking the work). */
  onBrain(text) { this.push('fork', 'brain', text); this.render(); }

  soon() {
    if (!this.open || this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.render(); });
  }

  // ---------------------------------------------------------------- render
  render() {
    if (!this.open) return;
    const app = this.app;
    const lead = app.state.model;
    const adv = app.advisorModel?.();
    const a = app.advisor || {};
    const effort = app.state.thinkingLevel || 'off';
    const effortN = { off: 0, minimal: 1, low: 2, medium: 3, high: 4, xhigh: 5 }[effort] ?? 0;
    const phase = a.phase || '';
    const totalCalls = Object.values(this.lanes).reduce((n, l) => n + l.calls, 0) || 1;
    const activeLanes = LANES.filter((l) => this.lanes[l.id].running > 0).length;

    const box = (cls, ...kids) => h('div.lv-box' + cls, ...kids);
    const bar = (frac, cls = '') => h('span.lv-bar' + cls, h('i', { style: { width: `${Math.round(Math.max(0, Math.min(1, frac)) * 100)}%` } }));
    const cp = (on, lit, label) => h('div.lv-cp' + (lit ? '.lit' : '') + (on ? '' : '.off'), h('b', lit ? '◉' : '○'), label);

    const advisorCol = h('div.lv-adv' + (phase === 'advisor' ? '.busy' : ''),
      h('div.lv-adv-title', adv ? short(adv) : 'no advisor'),
      h('div.lv-adv-sub', adv ? (phase === 'advisor' ? 'advisor · reviewing' : 'advisor · on call') : 'set one in Routing'),
      cp(a.cfg?.onDone !== false && !!adv, phase === 'advisor' && a.reason === 'done', 'before done'),
      cp(a.cfg?.onRepeat !== false && !!adv, phase === 'advisor' && a.reason === 'repeat', 'same error ×2'),
      h('div.lv-adv-note', 'reviews the work, never writes code. the lead applies the advice.'),
      a.lastAdvice ? h('div.lv-adv-last', h('span', 'last advice:'), h('div', '» ' + a.lastAdvice.replace(/[|#*`>_]+/g, ' ').replace(/-{3,}/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 110))) : null,
      h('div.lv-adv-stats', h('span', 'calls'), h('b', String(a.calls || 0))),
      h('div.lv-adv-stats', h('span', 'sign-offs'), h('b', String(a.signoffs || 0))));

    const leadBox = box('.lead' + (this.lead.busy && phase !== 'advisor' ? '.busy' : ''),
      h('div.lv-box-title', `${short(lead)} · main session`),
      h('div', phase === 'apply' ? 'applies advisor fixes' : 'edits + runs tests'),
      h('div.lv-effort', 'effort ', h('span.lv-blocks', '▮'.repeat(effortN) + '▯'.repeat(5 - effortN)), ` ${effort}`),
      h('div.lv-dim', `--model ${lead?.id || '—'}`));

    const f = this.forks;
    const fmax = Math.max(1, f.pick, f.failover, f.account);
    const brain = app.brainModel?.();
    const lb = app.lb || {};
    const forkBox = box('.forks' + (lb.busy ? '.busy' : ''),
      h('div.lv-row', h('span.lv-box-title.g', brain ? `local brain · ${tiny(brain)}` : 'Sway router · fork layer'), h('span.lv-dim', 'forks'), h('b.lv-num', String(f.total))),
      brain ? h('div.lv-dim', lb.busy === 'picking' ? '◌ reading the task, picking a model' : lb.busy === 'checking' ? '◌ checking the work' : `picks ${lb.picks || 0} · checks ${lb.reviews || 0} · handed over ${lb.redos || 0}`) : null,
      h('div.lv-fork', h('span', 'which model'), bar(f.pick / fmax, '.g'), h('span.lv-dim', String(f.pick))),
      h('div.lv-fork', h('span', 'failover'), bar(f.failover / fmax, '.g'), h('span.lv-dim', String(f.failover))),
      h('div.lv-fork', h('span', 'which account'), bar(f.account / fmax, '.g'), h('span.lv-dim', String(f.account))),
      h('div.lv-dim.lv-ell', f.last ? '» ' + f.last : brain ? 'picks the best of your models for each task' : 'decides in code · no model call'));

    const lanes = h('div.lv-lanes', LANES.map((l) => {
      const s = this.lanes[l.id];
      const state = s.running ? 'running' : s.calls ? 'done' : 'idle';
      return box('.lane.' + state,
        h('div.lv-box-title.b', l.label),
        h('div.lv-dim', short(lead)),
        h('div.lv-lane-bar', bar(s.calls / totalCalls, '.b'), h('span', `${s.calls}`)),
        h('div.lv-dim', l.job),
        h('div.lv-state', state === 'running' ? '◌ running' : state === 'done' ? (s.errors ? `✕ ${s.errors} error${s.errors === 1 ? '' : 's'}` : '✓ done') : '· idle'));
    }));

    // Parallel agents replace the tool lanes while they run.
    const sw = app.swarm?.view?.();
    const swarmOn = sw && sw.agents.length && ['planning', 'working', 'merging', 'done'].includes(sw.phase) && (sw.active || sw.phase === 'done');
    const agentLanes = swarmOn ? h('div.lv-lanes.agents', sw.agents.map((a) => box('.lane.' + (a.status === 'working' || a.status === 'planning' || a.status === 'starting' ? 'running' : a.status === 'failed' ? 'failed' : 'done'),
      h('div.lv-box-title.y', a.title.length > 22 ? a.title.slice(0, 21) + '…' : a.title),
      h('div.lv-dim', a.model),
      h('div.lv-lane-bar', bar(Math.min(1, a.tools / 30), '.y'), h('span', `${a.tools}`)),
      h('div.lv-dim.lv-ell', a.error ? a.error.slice(0, 40) : a.last || (a.status === 'planning' ? 'reading the project' : '…')),
      h('div.lv-state', a.status === 'merged' ? `✓ merged · ${a.files} file${a.files === 1 ? '' : 's'}` : a.status === 'done' ? '✓ done' : a.status === 'failed' ? '✕ failed' : `◌ ${a.status} · ${a.secs}s`)))) : null;
    const back = box('.lead.back' + (phase === 'advisor' ? '' : ''), h('div.lv-box-title', `back to ${short(lead)} · lead`), h('div', phase === 'advisor' ? `${short(adv)} reviewing the diff` : 'review + verify'));

    const logEl = h('div.lv-log', h('div.lv-log-title', 'session log'),
      ...(this.log.length ? this.log.slice(-8) : [{ t: clock(), kind: 'dim', who: 'sway', text: 'waiting for work…' }]).map((e) =>
        h('div.lv-log-line.k-' + e.kind, h('span.t', e.t), h('span.w', e.who), h('span.x', e.text))));

    const cwd = (app.state.cwd || '').split(/[\\/]/).filter(Boolean).pop() || '~';
    const status = h('div.lv-status',
      h('div', h('span.lv-dim', `~/${cwd} $ `), `sway --model ${lead?.id || '?'}${adv ? ` --advisor ${adv.id}` : ''}`),
      h('div', h('span.b', 'tools '), h('span', `[${activeLanes}/${LANES.length}]`), '  ', h('span.p', 'advisor '), h('span', `[${phase === 'advisor' ? 'advising' : adv ? 'on call' : 'off'}]`), '  ', h('span.g', brain ? 'brain ' : 'router '), h('span', `[${f.total} forks]`)));

    this.el.replaceChildren(
      h('div.lv-chrome', h('i'), h('i'), h('i'), h('span', `~/${cwd} — sway live`), popButton(this.app, 'live'), h('button.icon-btn', { title: 'Close', html: ICONS.x, on: { click: () => this.toggle(false) } })),
      h('div.lv-head', h('b', 'SWAY LIVE'), brain ? h('span.g', 'LOCAL BRAIN ROUTES') : null, h('span.o', `${short(lead).toUpperCase()} BUILDS`), h('span.p', adv ? `${short(adv).toUpperCase()} REVIEWS` : 'NO ADVISOR')),
      h('div.lv-legend', h('span.o', '■ lead'), h('span.b', '■ tools'), h('span.g', brain ? '■ brain' : '■ router'), h('span.p', '■ advisor')),
      h('div.lv-grid', advisorCol,
        h('div.lv-flow', leadBox, h('div.lv-wire' + (this.lead.busy ? '.on' : '')), forkBox,
          swarmOn ? h('div.lv-mid', 'parallel agents · ', h('span.y', `${sw.agents.length} ${sw.phase}`), ' ', sw.active ? h('button.lv-stop', { on: { click: () => app.swarm.stop() } }, 'stop') : null) : h('div.lv-mid', 'delegate to tools · ', h('span.b', `${this.lead.turnTools} this turn`)),
          h('div.lv-wire' + (activeLanes || (swarmOn && sw.active) ? '.on' : '')),
          swarmOn ? agentLanes : lanes, h('div.lv-wire' + (phase === 'advisor' ? '.on.p' : '')), back)),
      logEl, status);
  }
}

function textOf(r) {
  if (!r) return '';
  if (typeof r === 'string') return r;
  const c = Array.isArray(r.content) ? r.content : [];
  return c.filter((x) => x.type === 'text').map((x) => x.text).join(' ') || '';
}

function describe(tool, args = {}) {
  const a = args || {};
  const v = a.command || a.pattern || a.path || a.file_path || a.filePath || a.query || a.glob || '';
  return `${String(tool)}${v ? ' → ' + String(v).replace(/\s+/g, ' ').slice(0, 70) : ''}`;
}
