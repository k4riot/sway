// Local brain: a small model on this PC (Ollama) that routes the work. For each prompt it picks the
// best model from your list (subscriptions, free, paid) and ranks backups; after the work it checks
// whether the result is good enough, so Sway can hand a poor result to another model.
// It only ever sees a short prompt of its own (never pi's agent context), so it answers in a second or two.

import { invoke } from './bridge.js';
import { keyOf, isFree, fitsContext } from './router.js';
import { isSubscription } from './modelui.js';

export const BRAIN_DEFAULT = 'ollama/sway-local';

const PICK_SYSTEM = `You are the router ("brain") of a coding app, a small model running on the user's PC.
Given a task and a numbered list of AI models, choose which models should do it, best first.
Model 0 is you. Pick 0 first ONLY for super simple tasks you can surely answer well in a few lines:
greetings, thanks, yes/no, a one-word or one-line reply, a quick fact or definition, simple math.
Never pick 0 first for code changes, debugging, files, tools, research or anything multi-step.
Judge the rest by what the task needs:
- hard work (architecture, debugging, multi-file code, security, long reasoning): the strongest models (Opus, GPT-5, Gemini Pro, large reasoning models, coder models)
- quick or simple tasks (questions, small edits, renames, formatting, chat): fast, cheap or free models are fine
- images attached: only models marked vision
- prefer "subscription" and "free" models over "paid" when they are similarly capable
- the model "in use" already has this conversation loaded: keep it for follow-ups unless another is clearly better
- a model's track record (if given) is real history from this user: prefer models that succeed at this kind of task
Reply with JSON only: {"order":[numbers, best first, up to 4],"kind":"one of: question, code, debug, refactor, ui, docs, test, research","why":"one short reason"}`;

const REVIEW_SYSTEM = `You check work done by an AI coding agent for a user. Be fair and lenient:
only fail work that clearly falls short: it did not do what was asked, stopped early or was cut off,
gave up, refused, left errors it did not fix, or the answer is empty or nonsense.
A correct short answer is fine. Do not fail work for style.
Reply with JSON only: {"ok":true} or {"ok":false,"why":"one short sentence saying what is missing or wrong"}`;

function tier(m) {
  if (isSubscription(m)) return 'subscription';
  if (isFree(m)) return 'free';
  const c = m.cost ? (m.cost.input || 0) + (m.cost.output || 0) : 0;
  return c ? `paid $${(m.cost.input || 0).toFixed(2)}/$${(m.cost.output || 0).toFixed(2)} per M` : 'paid';
}

function describe(m, i, cur) {
  const bits = [m.provider, tier(m)];
  if (m.reasoning) bits.push('reasoning');
  if ((m.input || []).includes('image')) bits.push('vision');
  if (m.contextWindow) bits.push(`${Math.round(m.contextWindow / 1000)}k context`);
  if (keyOf(m) === cur) bits.push('in use');
  return `${i + 1}. ${m.name || m.id} [${bits.join(', ')}]`;
}

function parseJson(text) {
  const s = String(text || '');
  try { return JSON.parse(s); } catch { /* fall through */ }
  const m = /\{[\s\S]*\}/.exec(s);
  if (m) { try { return JSON.parse(m[0]); } catch { /* ignore */ } }
  return null;
}

function portOf(model) {
  const m = /:(\d{2,5})\b/.exec(String(model?.baseUrl || ''));
  return m ? Number(m[1]) : 11434;
}

/** The brain's own Ollama model name (sway-local → "sway-local"). */
function ollamaName(model) { return model.id; }

/**
 * Ranks candidates for a task. Returns { order: [models], why } or null if the brain can't answer.
 * ctx: { message, images, contextTokens, current }
 */
export async function brainPick(brain, candidates, ctx) {
  if (!brain || candidates.length === 0) return null;
  if (candidates.length === 1 && !ctx.allowSelf) return { order: candidates, why: 'only model available' };
  const list = candidates.slice(0, 24);
  const task = String(ctx.message || '').replace(/\s+/g, ' ').trim().slice(0, 1600);
  const user = [
    `Task: ${task || '(continue the current work)'}`,
    ctx.images?.length ? `Images attached: ${ctx.images.length}` : '',
    ctx.track?.length ? `Track record (this user's history):\n${ctx.track.join('\n')}` : '',
    ctx.contextTokens ? `Conversation so far: about ${Math.round(ctx.contextTokens / 1000)}k tokens (a model needs a bigger context than this)` : '',
    '',
    'Models:',
    `0. You, the local brain [on this PC, free, fast, only for super simple tasks${keyOf(brain) === ctx.current ? ', in use' : ''}]`,
    ...list.map((m, i) => describe(m, i, ctx.current)),
  ].filter((l) => l !== '').join('\n');
  let text;
  try {
    text = await invoke('brain_chat', { model: ollamaName(brain), system: PICK_SYSTEM, user, maxTokens: 120, port: portOf(brain) });
  } catch { return null; }
  const j = parseJson(text);
  const nums = Array.isArray(j?.order) ? j.order : Number.isFinite(+j?.pick) ? [j.pick] : [];
  const picked = [];
  for (const n of nums) {
    const m = Number(n) === 0 ? brain : list[Number(n) - 1];
    if (m && !picked.includes(m)) picked.push(m);
  }
  if (!picked.length) return null;
  // Hard requirements the brain may have missed: images need vision, the context must fit.
  const fits = (m) => (!ctx.images?.length || (m.input || []).includes('image')) && fitsContext(m, ctx.contextTokens);
  const good = picked.filter(fits);
  const order = good.length ? good : picked;
  const kinds = ['question', 'code', 'debug', 'refactor', 'ui', 'docs', 'test', 'research'];
  return { order, kind: kinds.includes(j?.kind) ? j.kind : 'code', why: String(j?.why || '').replace(/\s+/g, ' ').trim().slice(0, 120) };
}

/** Is the work good enough? Returns { ok, why } (ok: true when the brain can't tell). */
const STRICT_SYSTEM = `You are the quality gate for an AI coding agent's work. Hold it to a professional standard.
FAIL the work if any of these is true:
- it didn't fully do what was asked (parts missing, only a plan, or "you can now…" instead of doing it)
- it left placeholders, TODOs, stubs, mock data or "simplified" versions where real work was asked for
- code was changed but nothing was verified (no build, test, run or check in the tool log) and verifying was possible
- tool errors were left unresolved, or the answer admits something doesn't work
- the answer is cut off, empty, vague or contradicts the tool log
- it only finished a step or subtask and called the whole request done
- it says it worked in a sandbox/container or used a stand-in check instead of really building and running on the user's PC
- it guessed facts, APIs or versions it could have checked
- it built something visual (app, game, page, demo, UI) and didn't run it and look at it (screenshot) before finishing
- it tells the user to open, click, run or test something the agent could have done itself on this PC
- for numeric/simulation work (physics, maths, finance, parsers), the tests only check that it runs, not that results are right (invariants, edge cases, long runs)
- it lists core features the request implies as "limitations" or "out of scope" instead of building them (especially when the user asked for complete, professional or perfect work)
- the code is crammed onto long lines or otherwise hard to read
- it stopped to ask the user about process (worktrees, branches, execution style, "shall I continue?") instead of choosing a sensible default
If the agent stopped ON PURPOSE to get the user's approval or answers before going further (for example it presented a design, spec or plan and asked "does this look right?" or "shall I start?"), that is correct behaviour, not a failure: reply {"ok":true,"waiting":true}.
First split the user's request into each thing they asked for, then check every one against the answer and the tool log.
PASS only work you would hand to the user as finished. A correct short answer to a question passes.
Reply with JSON only: {"ok":true} or {"ok":false,"why":"exactly what is missing or wrong and what to do","done":"what is already done (short)","todo":"what is still left, as a short list"}`;

/** A tool result that is the guard reporting your Block (or an unanswered question), not a real error. */
export function isUserBlock(text) {
  return /^(The user blocked this:|Blocked by Sway's guard:|Not approved \(no answer\):|This command is blocked by your organisation's policy)/.test(String(text || '').trim());
}

/** Sway's instant checks: no model call, so they run whether or not the local brain is on.
 *  Returns a failing verdict, or null when nothing is wrong. */
export function hardChecks({ task, answer, toolErrors = 0, edits = 0, tools = [], strict = true }) {
  // Hard rules first: no model call needed to catch these. Each one matches what the agent says about
  // ITS OWN work ("I couldn't…", "in a sandbox I…"), so an answer that merely mentions containers, missing
  // tools or styles as part of the user's project isn't sent back by mistake.
  const a = String(answer || '');
  const sentences = a.split(/(?<=[.!?])\s+|\n+/);
  const selfLimit = /\b(I|I'm|I am|we|we're)\b[^.\n]{0,60}\b(couldn'?t|could not|can'?t|cannot|was unable|were unable|didn'?t|did not|unable to|no way to|not able to)\b|\bskip(ped|ping)?\b|\binstead\b/i;
  const sandbox = /\b(?:in|inside|within|from|on) (?:a|an|the|this|my) (?:sandbox(?:ed)?|container(?:ised|ized)?|linux (?:vm|box|environment|sandbox))\b|\bsandboxed environment\b|\bstand-?in (?:check|verification|build)\b|x86_64-w64-mingw32|cross-?compil\w* (?:from|on) linux|can(?:no|')t run windows|need(?:s)? (?:a )?real windows/i;
  if (sentences.some((x) => sandbox.test(x) && (selfLimit.test(x) || /\bI\b|\bwe\b/i.test(x)))) {
    return { ok: false, why: "You worked as if you were in a sandbox. You are on the user's own PC: on Windows your bash tool is Git Bash running natively, and it can run powershell.exe, MSBuild and the real toolchain. Build and verify for real here (e.g. powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\\build.ps1), or install what's missing." };
  }
  const installed = tools.some((t) => /\b(winget|choco|scoop|apt(-get)?|brew|npm\s+(i|install)|pnpm\s+(add|i|install)|yarn\s+add|pip3?\s+install|python\s+-m\s+pip\s+install|cargo\s+install|dotnet\s+(tool|add)|rustup|npx\s+playwright\s+install)\b/i.test(t.cmd || ''));
  const missing = /\b(isn'?t|is not|not|wasn'?t|was not) installed\b|\b(no|without|missing|lack(s|ing)?)\b[^.\n]{0,40}\b(compiler|sdk|toolchain|runtime|msvc|wdk|build tools)\b|couldn'?t find[^.\n]{0,40}\b(compiler|sdk|toolchain|msvc)\b/i;
  if (!installed && sentences.some((x) => missing.test(x) && selfLimit.test(x))) {
    return { ok: false, why: 'Something needed was missing and it was skipped instead of installed. Install it (winget, npm, pip, cargo or the official installer), then do the real build/check. If the install fails, show the exact error and try another way.' };
  }
  if (toolErrors > 0 && !/\b(fixed|resolved|cause|because|retried|worked around|expected)\b/i.test(a)) {
    return { ok: false, why: `${toolErrors} tool error(s) happened and the answer doesn't explain or resolve them. Find out why each one failed, fix it (install anything missing), and say what it affected.` };
  }
  // Visual work has to be looked at, not just compiled: a demo, game, page or UI nobody saw is unverified.
  // Clearly visual words count on their own; broad ones (app, engine, editor) only with a visual file changed.
  const req = String(task || '');
  const strong = /\b(ui|ux|gui|frontend|front-end|interface|demo|game|web ?page|page|site|website|landing|dashboard|chart|canvas|animation|layout|css|screen|window|menu|button|visuals?|looks?)\b/i;
  const weak = /\b(app|application|engine|editor|tool|extension|widget|component|design|style|theme)\b/i;
  const visualFile = tools.some((t) => /^(edit|write)$/.test(t.name) && /\.(html?|css|scss|sass|less|tsx|jsx|vue|svelte|xaml|axaml|qml|ui|astro)$/i.test(t.cmd || ''));
  const notVisual = /\b(cli|command[- ]line|api only|backend only|library only|headless|no ui|server[- ]side only)\b/i.test(req);
  const visual = !notVisual && (strong.test(req) || (weak.test(req) && visualFile));
  const looked = tools.some((t) => /^(computer|browser)$/.test(t.name) || /playwright|puppeteer|screenshot|chrome.*--headless/i.test(t.cmd || ''));
  if (strict && visual && edits > 0 && !looked) {
    return { ok: false, why: "This has a visual side and nobody looked at it. Run it on this PC and look: open the app/page (computer tool for a desktop window, browser tool for a page or local dev server), take a screenshot, use it like the user would, fix anything that looks or behaves wrong, then look again. Say what you saw.", todo: 'run it, screenshot it, interact with it, fix what looks off' };
  }
  return null;
}

export async function brainReview(brain, { task, answer, toolErrors, edits, modelName, tools = [], strict = true, attempt = 1 }) {
  if (!brain) return { ok: true };
  const hard = hardChecks({ task, answer, toolErrors, edits, tools, strict });
  if (hard) return hard;
  const verified = tools.some((t) => /test|build|cargo|npm\s+run|pnpm|yarn|pytest|go\s+test|tsc|vitest|jest|make|dotnet|gradle|mvn|node\s|python\s|\.\/|curl/i.test(t.cmd || ''));
  const log = tools.slice(-25).map((t) => `${t.name}${t.cmd ? ' ' + t.cmd : ''}`).join('\n');
  const user = [
    `User's request: ${String(task || '').replace(/\s+/g, ' ').trim().slice(0, 1500)}`,
    `Model that did it: ${modelName} (attempt ${attempt})`,
    `Files changed: ${edits} · tool errors: ${toolErrors} · verification run: ${verified ? 'yes' : 'no'}`,
    log ? `Tool log (latest last):\n${log}` : 'Tool log: (no tools used)',
    '',
    'Final answer from the agent:',
    String(answer || '(no text answer)').trim().slice(0, 3000),
  ].join('\n');
  let text;
  try {
    text = await invoke('brain_chat', { model: ollamaName(brain), system: strict ? STRICT_SYSTEM : REVIEW_SYSTEM, user, maxTokens: 260, port: portOf(brain) });
  } catch (e) { return { ok: true, unchecked: true, err: String(e?.message || e) }; }
  const j = parseJson(text);
  if (!j) return { ok: true, unchecked: true, err: 'the brain replied with something that is not a verdict' };
  if (j.ok !== false) return { ok: true, waiting: j.waiting === true };
  const clean = (v, n) => (Array.isArray(v) ? v.join('; ') : String(v || '')).replace(/\s+/g, ' ').trim().slice(0, n);
  return { ok: false, why: clean(j.why, 300) || 'the result fell short', done: clean(j.done, 300), todo: clean(j.todo, 400) };
}

const ANSWER_SYSTEM = `You are Sway's local assistant, a small model running on the user's PC inside a coding app.
Answer the user's message directly, briefly and warmly, in plain text or light Markdown.
You have no tools and can't see or change files. If the request needs code changes, files or research, say in one sentence that a bigger model will take it.`;

/** A direct reply from the brain for super simple messages (no pi, no tools: about a second). */
export async function brainAnswer(brain, message, history = []) {
  const ctx = history.slice(-6).map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${String(m.text).replace(/\s+/g, ' ').slice(0, 400)}`).join('\n');
  const user = `${ctx ? `Recent conversation:\n${ctx}\n\n` : ''}User: ${String(message).slice(0, 2000)}`;
  const text = await invoke('brain_chat', { model: ollamaName(brain), system: ANSWER_SYSTEM, user, maxTokens: 600, port: portOf(brain), json: false });
  return String(text || '').trim();
}

/** One short clarifying question about why the user rejected the work, or '' if their reason is already clear. */
export async function brainFollowUp(brain, { task, answer, reason }) {
  if (!brain) return '';
  const system = 'The user rejected an AI agent\'s work. If their reason is vague, write ONE short, specific question that would tell the agent exactly what to fix (offer concrete examples in the question). If the reason is already specific and actionable, reply with just: CLEAR';
  const user = `Request: ${String(task || '').slice(0, 1200)}\n\nAgent's final answer (excerpt): ${String(answer || '').slice(0, 1200)}\n\nUser's reason for rejecting it: ${reason}`;
  try {
    const t = String(await invoke('brain_chat', { model: ollamaName(brain), system, user, maxTokens: 120, port: portOf(brain), json: false }) || '').trim();
    return /^clear\b/i.test(t) || t.length < 8 ? '' : t.replace(/^["']|["']$/g, '').slice(0, 300);
  } catch { return ''; }
}

/** Quick health check: does the brain answer at all? Resolves to its reply. */
export async function brainPing(brain) {
  return invoke('brain_chat', { model: ollamaName(brain), system: 'Reply with exactly: ok', user: 'ping', maxTokens: 5, port: portOf(brain), json: false });
}
