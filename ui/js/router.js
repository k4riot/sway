// Auto-route mode, modeled on OmniRoute combos: a named group of models with a main model and
// a routing strategy. Before each prompt the router picks a model; when a model fails (after
// pi's own retries) it falls back to the next healthy one and continues the request.
// Failed models are put in a short cooldown (circuit breaker) so later prompts skip them.

export const STRATEGIES = {
  smart: {
    label: 'Smart',
    desc: 'Picks per prompt: cheapest capable model for quick tasks, the main model for real work, vision/long-context models when needed.',
  },
  priority: {
    label: 'Priority fallback',
    desc: 'Always uses the main model; falls back down the list only when it fails.',
  },
  'round-robin': {
    label: 'Round-robin',
    desc: 'Rotates through the models prompt by prompt to spread usage and rate limits.',
  },
  cheapest: {
    label: 'Cheapest first',
    desc: 'Uses the lowest-cost model, moving up the list on failure.',
  },
};

const COOLDOWN_MS = 5 * 60 * 1000;
const HARD = /\b(refactor|architect|architecture|design|debug|root cause|why does|implement|optimi[sz]e|performance|plan|review|security|migrat|rewrite|race condition|deadlock|algorithm|prove|benchmark|investigate|multi-?step|end-to-end)\b/i;
const EASY = /^(hi|hey|hello|thanks|thank you|ok|yes|no|sure)\b|\b(rename|typo|format|reformat|lint|list|what is|what's|define|translate|summari[sz]e|spell|quick question|one-liner|regex for)\b/i;

export const keyOf = (m) => (m ? `${m.provider}/${m.id}` : '');

function cost(m) {
  return m?.cost ? (m.cost.input || 0) + (m.cost.output || 0) * 0.25 : Number.POSITIVE_INFINITY;
}

export class Router {
  /** storageKey: where benched models are remembered across restarts (per mode). */
  constructor(storageKey = '') {
    this.storageKey = storageKey;
    this.cooldown = new Map(); // key -> until (ms)
    this.rr = new Map(); // routeId -> index
    this.strikes = new Map(); // key -> repeated long-bench count
    try {
      const saved = storageKey ? JSON.parse(localStorage.getItem(storageKey) || '{}') : {};
      for (const [k, until] of Object.entries(saved)) if (k !== '__strikes' && until > Date.now()) this.cooldown.set(k, until);
      for (const [k, n] of Object.entries(saved.__strikes || {})) this.strikes.set(k, n);
    } catch { /* ignore */ }
  }

  save() {
    if (!this.storageKey) return;
    const now = Date.now();
    const out = {};
    for (const [k, until] of this.cooldown) if (until > now) out[k] = until;
    if (this.strikes.size) out.__strikes = Object.fromEntries(this.strikes);
    try { localStorage.setItem(this.storageKey, JSON.stringify(out)); } catch { /* ignore */ }
  }

  coolingDown(key) {
    const until = this.cooldown.get(key);
    if (!until) return false;
    if (Date.now() > until) { this.cooldown.delete(key); return false; }
    return true;
  }

  /** Benches a model; `ms` defaults to the provider's retry hint or 5 minutes. */
  markFailed(key, ms = COOLDOWN_MS) {
    // A long bench (credits/billing/daily quota) that keeps recurring means the account really has no
    // access: double the bench on each repeat (6h → 12h → 24h → 72h max) so one dead model doesn't cost a
    // wasted turn every few hours. A success (clearCooldown) resets the count.
    if (ms >= 3 * 3600e3) {
      const n = (this.strikes.get(key) || 0) + 1;
      this.strikes.set(key, n);
      ms = Math.min(ms * 2 ** (n - 1), 72 * 3600e3);
    }
    this.cooldown.set(key, Date.now() + ms); this.save();
  }

  /**
   * A provider-wide quota (daily free requests, credits, billing) also benches the failed model's
   * siblings that share it: same provider and, for free-tier limits, the other free models.
   */
  benchSiblings(failed, allModels, errorText, ms) {
    if (!failed || !isAccountLimit(errorText)) return 0;
    const freeTier = /\bfree\b/i.test(String(errorText)) || isFree(failed);
    let n = 0;
    for (const m of allModels) {
      if (m.provider !== failed.provider || keyOf(m) === keyOf(failed)) continue;
      if (freeTier && !isFree(m)) continue;
      this.cooldown.set(keyOf(m), Date.now() + ms);
      n++;
    }
    this.save();
    return n;
  }

  /** Milliseconds until a benched model is tried again (0 = available). */
  cooldownLeft(key) {
    const until = this.cooldown.get(key);
    return until && until > Date.now() ? until - Date.now() : 0;
  }

  clearCooldown(key) { const had = this.strikes.delete(key); if (this.cooldown.delete(key) || had) this.save(); }

  /** Ordered member list for a route with the main model first. */
  members(route, allModels) {
    const byKey = new Map(allModels.map((m) => [keyOf(m), m]));
    const keys = [route.main, ...(route.models || []).filter((k) => k !== route.main)].filter(Boolean);
    return keys.map((k) => byKey.get(k)).filter(Boolean);
  }

  /**
   * Chooses the model for a prompt.
   * ctx: { message, images, contextTokens }
   * returns { model, reason } or null when no member is usable.
   */
  pick(route, allModels, ctx = {}) {
    const all = this.members(route, allModels);
    if (!all.length) return null;
    let pool = all.filter((m) => !this.coolingDown(keyOf(m)));
    // Everything is benched: only retry a model that is about to come back (a short rate limit),
    // never one whose daily quota or credit is gone; that just burns requests on certain errors.
    if (!pool.length) pool = all.filter((m) => this.cooldownLeft(keyOf(m)) < 3 * 60e3);
    if (!pool.length) return null;
    const reasons = [];

    if (ctx.images?.length) {
      const vision = pool.filter((m) => (m.input || []).includes('image'));
      if (vision.length) { pool = vision; reasons.push('images attached'); }
    }
    if (ctx.contextTokens) {
      const fits = pool.filter((m) => fitsContext(m, ctx.contextTokens));
      if (fits.length && fits.length < pool.length) { pool = fits; reasons.push('long context'); }
    }

    const main = pool.find((m) => keyOf(m) === route.main) || pool[0];
    const cheapest = [...pool].sort((a, b) => cost(a) - cost(b))[0];

    switch (route.strategy) {
      case 'priority':
        return { model: pool[0], reason: reasons.join(', ') || (pool[0] === all[0] ? 'main model' : 'main unavailable') };
      case 'cheapest':
        return { model: cheapest, reason: reasons.concat('lowest cost').join(', ') };
      case 'round-robin': {
        const i = (this.rr.get(route.id) || 0) % pool.length;
        this.rr.set(route.id, i + 1);
        return { model: pool[i], reason: reasons.concat(`rotation ${i + 1}/${pool.length}`).join(', ') };
      }
      default: {
        // smart
        const text = String(ctx.message || '');
        const hard = text.length > 1200 || HARD.test(text) || (ctx.images?.length && /\b(fix|implement|build|match|recreate)\b/i.test(text));
        const easy = !hard && text.length < 280 && (EASY.test(text) || text.split(/\s+/).length < 12);
        if (easy && cheapest) return { model: cheapest, reason: reasons.concat('quick task').join(', ') };
        return { model: main, reason: reasons.concat(hard ? 'complex task' : 'main model').join(', ') };
      }
    }
  }

  /**
   * Next model to try after a failure, or null when the chain is exhausted.
   * opts: { kind: 'limit'|'error'|'refusal', errorText, order: 'list'|'best', ctx: { images, contextTokens, message } }
   * Limits/errors bench the failed model (for the provider's retry hint when given); a refusal does not,
   * so the next task goes back to it.
   */
  next(route, allModels, failedKey, tried, opts = {}) {
    if (opts.kind !== 'refusal') {
      const ms = retryAfterMs(opts.errorText) ?? COOLDOWN_MS;
      this.markFailed(failedKey, ms);
      this.benchSiblings(allModels.find((m) => keyOf(m) === failedKey), allModels, opts.errorText, ms);
    }
    const all = this.members(route, allModels);
    let order = route.strategy === 'cheapest' ? [...all].sort((a, b) => cost(a) - cost(b)) : all;
    if (opts.order === 'best') order = rankBest(order, opts.ctx || {});
    const ok = (m) => !tried.has(keyOf(m));
    // Benched models (quota gone, out of credit, just failed) are skipped. Only a refusal may retry a
    // benched model, since refusals are about the request, not the model's availability.
    // A model too small for the chat so far would only compact it away: prefer ones it fits.
    const fit = (m) => fitsContext(m, opts.ctx?.contextTokens);
    const inChain = order.find((m) => ok(m) && !this.coolingDown(keyOf(m)) && fit(m)) || order.find((m) => ok(m) && !this.coolingDown(keyOf(m))) || (opts.kind === 'refusal' ? order.find(ok) : null);
    if (inChain) return inChain;
    // The whole chain is out: move on to the user's other connected models (best suited first).
    return this.overflow(opts.extra, tried, opts.ctx, all);
  }

  /** First usable model outside the chain: not tried, not benched. */
  overflow(extra, tried = new Set(), ctx = {}, exclude = []) {
    if (!extra?.length) return null;
    const skip = new Set(exclude.map(keyOf));
    const pool = extra.filter((m) => !skip.has(keyOf(m)) && !tried.has(keyOf(m)) && !this.coolingDown(keyOf(m)));
    // Already in preference order; one the chat fits beats one that would compact it straight away.
    return pool.find((m) => fitsContext(m, ctx?.contextTokens)) || pool[0] || null;
  }
}

/** Room pi keeps free for the reply (same numbers as extension/sway-context.ts). */
export function reserveFor(win) { return Math.min(16384, Math.max(4096, Math.round(win * 0.15))); }
/** Tokens a model can hold before pi has to compact. */
export function ctxBudget(m) { const w = m?.contextWindow; return w ? w - (w < 110000 ? reserveFor(w) : 16384) : Infinity; }
/** Does the chat so far fit this model with room to grow this turn (so it won't compact right away)? */
export function fitsContext(m, tokens, grow = 1.25) { return !tokens || !m?.contextWindow || tokens * grow < ctxBudget(m); }

/** Free-tier model: zero price or "free" in its id/name. */
export function isFree(m) {
  if (!m) return false;
  if (/(^|[:\-/ ])free\b/i.test(`${m.id} ${m.name || ''}`)) return true;
  return !!m.cost && (m.cost.input || 0) === 0 && (m.cost.output || 0) === 0;
}

/** Limits that won't clear by retrying the same model soon: daily/monthly quotas, credits, billing. */
export function isAccountLimit(message) {
  return /daily|per day|today|monthly|quota|free requests|credit|billing|insufficient|balance|exhausted|plan limit|usage limit|refill|resets? at/i.test(String(message || ''));
}

/** The model isn't available to this account at all: unknown model, not in your plan's catalog, no access. */
export function isUnavailableModel(message) {
  return /model_not_found|model_not_in_accessible_catalog|not supported when using|(?:do(?:es)? not|don'?t) have access to (?:the )?model|model[^.\n]{0,60}\b(?:does not exist|not found|is not available|isn'?t available|not supported)|unknown model|invalid model|no such model|not_found_error[^.\n]{0,40}model/i.test(String(message || ''));
}

/** Errors worth failing over on (vs. user aborts or bad requests that every model would hit). */
export function isFailoverError(message) {
  // Like OmniRoute, fail over on any provider error except a deliberate abort.
  return !/\b(abort(ed)?|cancel(l)?ed)\b/i.test(String(message || ''));
}

/**
 * How capable a model is for agentic coding, 0-100, from what it is (family and size), with the
 * price and reasoning flag as a fallback for models we don't recognise.
 */
export function capability(m) {
  const n = `${m.id || ''} ${m.name || ''}`.toLowerCase();
  const tiers = [
    [97, /mythos|fable|opus|gpt-?5\.[2-9]|gpt-?5(\.\d+)?[- ]?(pro|codex|high|max)|gpt-?6|o3-pro|gemini[- ]?[3-9](\.\d+)?[- ]?(pro|ultra)|gemini[- ]4[- ](argon|ultra)|grok[- ]?[45][- ]?(heavy)?/],
    [90, /gpt-?5(\.\d+)?(?![- ]?(mini|nano))|sonnet|o3\b|o4\b|gemini[- ]?[2-9](\.\d+)?[- ]?pro|kimi[- ]?k[2-9].*(pro|thinking)|deepseek[- ]?(v4|r2)|qwen3?[.\d-]*[- ]?(coder|max)|glm[- ]?[45]|minimax[- ]?m[2-9]|grok/],
    [80, /deepseek|kimi|qwen.*(235|480|max)|mistral[- ]large|gpt-?4\.1|llama[- ]?4[- ]?maverick|gemini.*(neon|hydrogen)|command[- ]a/],
    [70, /haiku|flash|mini|gpt-oss|qwen|llama|mistral|mixtral|gemma|\bphi|nemotron|glm|flint|dolphin|hermes|abliterat|uncensor/],
    [50, /nano|lite|tiny|\b[1-9]b\b|small|sway-local/],
  ];
  // Fast/small variants of strong families sit below the full models.
  const light = /\b(flash|mini|lite|nano|haiku|small)\b/.test(n) ? 12 : 0; // whole words: "gemini" isn't "mini"
  // Open-weight models that say their size ("32b", "8x7b", "70B"): bigger is stronger within a family tier.
  const size = /(?:(\d+)x)?(\d+(?:\.\d+)?)b\b/.exec(n);
  const params = size ? Number(size[2]) * (size[1] ? Number(size[1]) : 1) : 0;
  const bySize = params ? Math.max(-12, Math.min(14, Math.round(Math.log2(params / 8) * 5))) : 0;
  for (const [score, re] of tiers) if (re.test(n)) return Math.max(45, score - (score >= 80 ? light : 0) + (score <= 70 ? bySize : Math.min(0, bySize))) + (m.reasoning ? 2 : 0);
  const c = cost(m);
  return (Number.isFinite(c) ? (c >= 15 ? 88 : c >= 5 ? 80 : c >= 1 ? 72 : 62) : 62) + (m.reasoning ? 4 : 0);
}

/** Best quality first: capability, adjusted by how the model actually did for you (rate 0..1). */
export function rankQuality(models, ctx = {}, rate = () => null) {
  return [...models]
    .map((m) => {
      let s = capability(m);
      const r = rate(m);
      if (r !== null) s += (r - 0.75) * 24; // a model that keeps failing drops below a slightly weaker one that delivers
      if (ctx.images?.length && !(m.input || []).includes('image')) s -= 200;
      if (!fitsContext(m, ctx.contextTokens)) s -= 200;
      return [m, s];
    })
    .sort((a, b) => b[1] - a[1])
    .map(([m]) => m);
}

/** "Best suited" ranking: hard requirements first (vision, context), then capability for hard tasks
 *  (price is the proxy) or cost for easy ones. */
export function rankBest(models, ctx) {
  const text = String(ctx.message || '');
  const hard = text.length > 1200 || HARD.test(text);
  return [...models]
    .map((m) => {
      let s = 0;
      if (ctx.images?.length) s += (m.input || []).includes('image') ? 100 : -100;
      if (ctx.contextTokens && m.contextWindow) s += fitsContext(m, ctx.contextTokens) ? 50 : -100;
      if (m.reasoning) s += hard ? 10 : 2;
      const c = cost(m);
      s += Number.isFinite(c) ? (hard ? Math.min(c, 40) / 4 : -Math.min(c, 40) / 4) : 0;
      return [m, s];
    })
    .sort((a, b) => b[1] - a[1])
    .map(([m]) => m);
}

/** Classifies a provider error. */
export function errorKind(message) {
  const m = String(message || '').toLowerCase();
  if (/rate.?limit|429|quota|usage limit|limit (reached|exceeded)|too many requests|insufficient (credit|balance|funds)|billing|exhausted|capacity|overloaded|529|resource_exhausted|tokens per (minute|day)|daily limit/.test(m)) return 'limit';
  return 'error';
}

/** Provider retry hint ("retry after 30s", "try again in 2 minutes", "resets in 1h",
 *  "refill at 05:30 IST (00:00 UTC)") -> ms, clamped. */
export function retryAfterMs(message) {
  const text = String(message || '');
  // Not available on this account or plan at all (e.g. a Pro-only model through a ChatGPT login): retrying
  // won't help, so bench it for a day (longer each time it happens again; see markFailed).
  if (isUnavailableModel(text)) return 24 * 3600e3;
  // Out of credit / payment required: won't clear until someone tops up, so bench for hours.
  if (/\b402\b|payment required|insufficient[_ ](balance|quota|credit|funds)|top ?up|add credit|prepaid balance|credits? (?:are |is )?required|credits_required|buy (?:usage )?credits|included[_ ]allowance/i.test(text)) return 6 * 3600e3;
  // An absolute reset time in UTC: wait until it next comes round.
  const utc = /(\d{1,2}):(\d{2})\s*(?:UTC|GMT|Z)\b/i.exec(text);
  if (utc && /refill|reset|renew|available|again|until|at/i.test(text)) {
    const now = new Date();
    const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), +utc[1], +utc[2]));
    if (t.getTime() <= now.getTime()) t.setUTCDate(t.getUTCDate() + 1);
    return Math.max(30e3, Math.min(t.getTime() - now.getTime() + 60e3, 25 * 3600e3));
  }
  if (/daily|today|per day/i.test(text) && isAccountLimit(text) && !/(?:retry|try again|in)\s+\d/i.test(text)) {
    const now = new Date();
    const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 1));
    return t.getTime() - now.getTime();
  }
  const m = /(?:retry(?:[- ]after)?|try again|resets?|available again)\D{0,12}?(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?)\b/i.exec(String(message || ''));
  if (!m) return null;
  const n = parseFloat(m[1]);
  const long = isAccountLimit(text);
  const u = m[2].toLowerCase();
  const ms = u.startsWith('ms') || u.startsWith('milli') ? n : u.startsWith('h') ? n * 3600e3 : u.startsWith('m') ? n * 60e3 : n * 1e3;
  return Math.max(30e3, Math.min(ms, (long ? 25 : 6) * 3600e3));
}

const REFUSAL = /^(?:\s*)(?:i(?:'m| am) (?:sorry|afraid)[^.]{0,80}(?:can(?:'|no)t|unable|not able)|i (?:can(?:'|no)t|won(?:'|)t|am unable to|am not able to|must decline to) (?:help|assist|comply|do (?:that|this)|provide|create|write|continue|complete|fulfil)|(?:sorry|unfortunately),? (?:but )?i (?:can(?:'|no)t|won(?:'|)t|am unable)|as an ai[^.]{0,60}(?:can(?:'|no)t|unable)|i(?:'m| am) not (?:able|allowed|permitted) to (?:help|assist|do|provide))/i;

/** A final answer that declines the task (short, no tool calls, refusal phrasing). */
export function isRefusal(message) {
  if (!message || message.role !== 'assistant' || message.stopReason === 'error' || message.stopReason === 'aborted') return false;
  const content = Array.isArray(message.content) ? message.content : [];
  if (content.some((c) => c.type === 'toolCall')) return false;
  const text = content.filter((c) => c.type === 'text').map((c) => c.text).join('\n').replace(/[\u2018\u2019]/g, "'").trim();
  return text.length > 0 && text.length < 1500 && REFUSAL.test(text);
}

// Abliterated / uncensored model names (Hugging Face and Ollama naming). You can override any model in Settings.
export const UNCENSORED_NAME = /abliterat|uncensor|unfilter|unchained|decensor|unaligned|unrestrict|dolphin|heretic|josiefied|\blexi\b|no-?refusals?|nsfw/i;

/** Private mode's order: uncensored models first (strongest first), then normal ones (smartest first). */
export function tierOrder(list, isUncensored, ctx = {}, rate) {
  const unc = list.filter((m) => isUncensored(m));
  const normal = list.filter((m) => !isUncensored(m));
  return [...rankQuality(unc, ctx, rate), ...rankQuality(normal, ctx, rate)];
}
