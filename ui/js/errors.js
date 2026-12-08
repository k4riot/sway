// Errors in plain words, each with the button that fixes it. "401 invalid_api_key" becomes "Your sign-in for
// OpenAI has expired" with a "Sign in again" button; a dropped connection becomes "Couldn't reach the provider"
// with Retry; a context overflow becomes "This chat is too long for this model" with Compact.

const RULES = [
  { kind: 'auth', re: /\b401\b|unauthori[sz]ed|invalid[_ ]api[_ ]key|incorrect api key|authentication|token (has )?expired|re-?auth|not logged in|login required|invalid x-api-key|oauth/i,
    title: (p) => `Your sign-in${p ? ` for ${p}` : ''} isn't working`, help: 'It may have expired or been removed. Sign in again (or paste a new key) and retry.', actions: ['signin', 'switch'] },
  { kind: 'credit', re: /insufficient[_ ]quota|credit balance|billing|payment required|\b402\b|out of credits|exceeded your current quota/i,
    title: (p) => `${p || 'This provider'} is out of credit`, help: 'Top up that account, or use a free model or a subscription instead.', actions: ['switch', 'providers'] },
  { kind: 'limit', re: /\b429\b|rate[_ ]limit|too many requests|usage limit|quota|resets? (at|in)/i,
    title: (p) => `${p || 'This model'} has hit its usage limit for now`, help: 'Switch to another model to keep going, or wait for the limit to reset.', actions: ['switch', 'retry'] },
  { kind: 'context', re: /context[_ ]length|maximum context|too many tokens|prompt is too long|context window|input is too long|reduce the length/i,
    title: () => 'This chat is too long for this model', help: 'Compact the chat (older parts get summarised) or switch to a model with a bigger memory.', actions: ['compact', 'switch'] },
  { kind: 'overloaded', re: /\b5\d\d\b|overloaded|server error|internal error|bad gateway|service unavailable|temporarily unavailable/i,
    title: (p) => `${p || 'The provider'} is having trouble right now`, help: 'This is on their side. Retry in a moment, or switch models.', actions: ['retry', 'switch'] },
  { kind: 'network', re: /ECONNRESET|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|fetch failed|network|socket hang up|timed? ?out|getaddrinfo|connection (was )?(reset|closed|refused)/i,
    title: () => 'Couldn\'t reach the provider', help: 'Check your internet connection (or VPN/proxy), then retry.', actions: ['retry', 'switch'] },
  { kind: 'model', re: /model[_ ]not[_ ]found|does not exist|unknown model|no such model|not supported for|unsupported model|\b404\b/i,
    title: () => 'That model isn\'t available', help: 'It may have been renamed or retired, or your plan doesn\'t include it. Pick another model.', actions: ['switch'] },
  { kind: 'policy', re: /content (policy|filter)|safety system|flagged|refus/i,
    title: () => 'The provider declined this request', help: 'Its content filter blocked it. Rephrase, or try another model.', actions: ['switch', 'retry'] },
];

/** { kind, title, help, actions } for an error message (kind 'other' when nothing matches). */
export function explainError(message, provider = '') {
  const msg = String(message || '');
  const p = provider ? String(provider).replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).replace(/Openai/, 'OpenAI').replace(/Github/, 'GitHub') : '';
  for (const r of RULES) if (r.re.test(msg)) return { kind: r.kind, title: r.title(p), help: r.help, actions: r.actions };
  return { kind: 'other', title: 'The request failed', help: '', actions: ['retry', 'switch'] };
}

/** Whether an error is worth retrying by itself (a blip, not a real problem). */
export function isTransient(message) {
  const k = explainError(message).kind;
  return k === 'network' || k === 'overloaded';
}

export const ACTION_LABELS = { signin: 'Sign in again', switch: 'Use another model', providers: 'Add a provider', compact: 'Compact the chat', retry: 'Retry' };
