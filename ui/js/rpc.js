// pi RPC client: correlates command responses by id, routes session events and extension UI
// requests. Records from an older pi process (generation) are ignored.

import { invoke, listen } from './bridge.js';

const DEFAULT_TIMEOUT = 30_000;
// Commands that can legitimately take a long time.
const NO_TIMEOUT = new Set(['compact', 'bash', 'prompt', 'steer', 'follow_up', 'new_session', 'switch_session', 'fork', 'clone', 'export_html', 'abort']);

export class PiClient {
  constructor() {
    this.gen = 0;
    this.seq = 0;
    this.pending = new Map();
    this.eventHandlers = new Set();
    this.uiHandler = null;
    this.stderrHandler = null;
    this.exitHandler = null;
  }

  async attach() {
    await listen('pi-line', (p) => this.#onLine(p));
    await listen('pi-stderr', (p) => { if (p.gen === this.gen) this.stderrHandler?.(p.line); });
    await listen('pi-exit', (p) => { if (p.gen === this.gen) { this.#failAll('pi exited'); this.exitHandler?.(p); } });
  }

  setGeneration(gen) {
    this.#failAll('pi restarted');
    this.gen = gen;
  }

  onEvent(fn) { this.eventHandlers.add(fn); return () => this.eventHandlers.delete(fn); }

  #failAll(reason) {
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error(reason)); }
    this.pending.clear();
  }

  #onLine(payload) {
    if (payload.gen !== this.gen) return;
    let rec;
    try { rec = JSON.parse(payload.line); } catch {
      console.warn('[pi] non-JSON stdout line', payload.line);
      return;
    }
    if (rec.type === 'response') {
      const p = rec.id ? this.pending.get(rec.id) : null;
      if (p) {
        this.pending.delete(rec.id);
        clearTimeout(p.timer);
        if (rec.success) p.resolve(rec.data ?? null);
        else p.reject(new Error(rec.error || `${rec.command} failed`));
        return;
      }
      if (rec.command === 'parse') console.error('[pi] parse error', rec.error);
    }
    if (rec.type === 'extension_ui_request') { this.uiHandler?.(rec); return; }
    for (const fn of this.eventHandlers) {
      try { fn(rec); } catch (e) { console.error('[pi] event handler failed', rec.type, e); }
    }
  }

  /** Sends a command and resolves with its response `data`. */
  send(cmd, { timeout } = {}) {
    const id = cmd.id || `ui${this.gen}-${++this.seq}`;
    const ms = timeout ?? (NO_TIMEOUT.has(cmd.type) ? 0 : DEFAULT_TIMEOUT);
    return new Promise((resolve, reject) => {
      const timer = ms ? setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`pi didn't answer "${cmd.type}" in time`));
      }, ms) : 0;
      this.pending.set(id, { resolve, reject, timer });
      invoke('pi_send', { line: JSON.stringify({ ...cmd, id }) }).catch((e) => {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(new Error(String(e)));
      });
    });
  }

  /** Answer to an extension dialog (select / confirm / input / editor). */
  respondUI(id, payload) {
    return invoke('pi_send', { line: JSON.stringify({ type: 'extension_ui_response', id, ...payload }) });
  }
}
