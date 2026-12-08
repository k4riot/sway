// Money: what a task will probably cost before you send it, a monthly budget for pay-per-token models (Sway
// switches to a free or subscription model when it's reached), and the weekly "what Sway did for you" recap.

/** "2026-12" */
export const monthOf = (t = Date.now()) => new Date(t).toISOString().slice(0, 7);

/**
 * Rough cost range for one task on `model`: one model call at the low end, a typical multi-step task at the high
 * end. `ctxTokens` = how big the chat already is. Null for free and subscription models.
 */
export function estimate(model, ctxTokens = 0, { calls = 8, outPerCall = 900, baseTokens = 9000 } = {}) {
  const c = model?.cost;
  if (!c || (!c.input && !c.output)) return null;
  const inTok = Math.max(baseTokens, ctxTokens) + 600;
  const one = (inTok * (c.input || 0) + outPerCall * (c.output || 0)) / 1e6;
  // Later calls carry the growing conversation; cached input is cheaper but not every provider caches.
  let many = 0;
  for (let i = 0; i < calls; i++) many += ((inTok + i * 1800) * (c.input || 0) + outPerCall * (c.output || 0)) / 1e6;
  return { low: one, high: many };
}

export function fmtRange(r) {
  if (!r) return '';
  const f = (x) => (x < 0.01 ? '<$0.01' : x < 1 ? `$${x.toFixed(2)}` : `$${x.toFixed(x < 10 ? 2 : 0)}`);
  return r.high < 0.01 ? 'under a cent' : `${f(r.low)}–${f(r.high)}`;
}

/** { spent, limit, pct } for this month, or null with no budget set. */
export function budgetState(months, limit, t = Date.now()) {
  if (!limit || limit <= 0) return null;
  const spent = Number(months?.[monthOf(t)] || 0);
  return { spent, limit, pct: (spent / limit) * 100 };
}

/** The weekly recap numbers from the per-day usage map (last 7 days). */
export function weekRecap(use, outcomes, ref = { input: 5, output: 25 }, t = Date.now()) {
  const since = new Date(t - 7 * 86400e3).toISOString().slice(0, 10);
  let tokens = 0, spent = 0, saved = 0, calls = 0;
  for (const [d, models] of Object.entries(use || {})) {
    if (d < since) continue;
    for (const e of Object.values(models)) {
      tokens += (e.input || 0) + (e.output || 0);
      calls += e.n || 0;
      if (e.free) saved += ((e.input || 0) * ref.input + (e.output || 0) * ref.output) / 1e6; else spent += e.cost || 0;
    }
  }
  let tasks = 0, ok = 0;
  for (const rec of Object.values(outcomes || {})) for (const r of Object.values(rec.kinds || {})) { tasks += r.n || 0; ok += r.ok || 0; }
  return { tokens, spent, saved, calls, tasks, ok };
}
