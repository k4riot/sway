/**
 * Sway context: makes a long chat feel endless instead of "constantly compacting".
 *
 * Why pi kept compacting: pi decides to compact when context > window − reserveTokens and then keeps the
 * newest keepRecentTokens. Its defaults (reserve 16384, keep 20000) are sized for 200K+ models. On a 32K or
 * 40K model (free tiers, the local brain) the threshold is ~16–24K, and after compacting it keeps 20K of
 * recent messages plus the system prompt and tools, which is already over the threshold again. So every
 * turn compacted, each pass squeezing the history a bit more. And because Sway switches models per task,
 * one turn on a small model squashed the history for the big ones too.
 *
 * What this extension does:
 *  1. Budgets that scale with the model: reserve and keep are a share of each model's window (the same
 *     numbers Sway's router uses), so a compaction only runs when the window is really full, and leaves
 *     real room afterwards. Overrides you set yourself in settings.json always win.
 *  2. A compaction that isn't needed yet is cancelled (pi's static reserve asked for it too early).
 *  3. Better summaries: history too big for one summary call is summarized in chunks (rolling update), on a
 *     model that can hold it (the current one when it's big enough; otherwise a free or subscription model
 *     with a large window; in private mode only your private models).
 *  4. Nothing is lost: pi keeps every original message in the session file. The `recall_chat` tool searches that
 *     full history, so the model can pull back exact code, errors or instructions the summary left out.
 *  5. Writes the scaled budgets into settings.json (only for models without your own override), so pi gets
 *     them right from the next start without asking.
 *
 * Any failure falls back to pi's own compaction, so this can only make things better.
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
// pi provides this module to extensions (no install needed); typed loosely so the extensions type-check without it.
// @ts-ignore
import * as piAgent from "@earendil-works/pi-coding-agent";
const { buildSessionProjection, estimateTokens, generateSummaryWithUsage, sessionEntryToContextMessages } = piAgent as any;

const AGENT_DIR = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
const PRIVATE = process.env.PI_APP_PRIVATE === "1";
const SETTINGS = join(AGENT_DIR, "settings.json");
const STATE = join(AGENT_DIR, "sway-context.json");
/** Providers you pay a flat subscription for: summarizing on them costs nothing extra. */
const SUBSCRIPTION = new Set(["anthropic", "openai-codex", "github-copilot", "google-gemini-cli", "google-antigravity"]);
/** Larger models than this already get sensible budgets from pi's defaults. */
const SCALE_BELOW = 110_000;

// ------------------------------------------------------------------ budgets (keep in sync with ui/js/router.js)

/** Room kept free for the reply and the next turn. */
export function reserveFor(win: number): number {
	return Math.min(16384, Math.max(4096, Math.round(win * 0.15)));
}
/** Recent messages kept word for word after a compaction. */
export function keepFor(win: number): number {
	return Math.min(20000, Math.max(4000, Math.round(win * 0.2)));
}

const keyOf = (m: any) => (m ? `${m.provider}/${m.id}` : "");
const tok = (msgs: any[]) => msgs.reduce((s, m) => s + (safeEstimate(m) || 0), 0);
function safeEstimate(m: any): number {
	try { return estimateTokens(m); } catch { return Math.ceil(JSON.stringify(m ?? "").length / 3.5); }
}

function readJson(path: string): any {
	try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}
function writeJsonAtomic(path: string, value: any) {
	const tmp = `${path}.tmp-sway-context`;
	writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n");
	renameSync(tmp, path);
}

/** Your own per-model override from settings.json, if any (those always win). */
function userOverride(pi: any, model: any): { reserveTokens?: number; keepRecentTokens?: number } | undefined {
	try {
		const s = typeof pi.getSettings === "function" ? pi.getSettings() : readJson(SETTINGS);
		return s?.compaction?.modelOverrides?.[keyOf(model)];
	} catch { return undefined; }
}

function budgets(pi: any, model: any) {
	const win = Number(model?.contextWindow) || 0;
	const o = userOverride(pi, model) || {};
	const s = (() => { try { return pi.getSettings?.()?.compaction || {}; } catch { return {}; } })();
	return {
		win,
		reserve: o.reserveTokens ?? (win < SCALE_BELOW ? reserveFor(win) : s.reserveTokens ?? 16384),
		keep: o.keepRecentTokens ?? (win < SCALE_BELOW ? keepFor(win) : s.keepRecentTokens ?? 20000),
	};
}

// ------------------------------------------------------------------ settings sync (takes effect on pi's next start)

function syncSettings(models: any[]) {
	if (!existsSync(SETTINGS)) return;
	const settings = readJson(SETTINGS);
	if (!settings || typeof settings !== "object") return;
	const state = readJson(STATE) || {};
	const managed = new Set<string>(Array.isArray(state.managed) ? state.managed : []);
	settings.compaction ??= {};
	const overrides = (settings.compaction.modelOverrides ??= {});
	let changed = false;
	for (const m of models) {
		const win = Number(m?.contextWindow) || 0;
		if (!win || win >= SCALE_BELOW) continue;
		const key = keyOf(m);
		const want = { reserveTokens: reserveFor(win), keepRecentTokens: keepFor(win) };
		const have = overrides[key];
		if (have && !managed.has(key)) continue; // yours: never touched
		if (have && have.reserveTokens === want.reserveTokens && have.keepRecentTokens === want.keepRecentTokens) continue;
		overrides[key] = want;
		managed.add(key);
		changed = true;
	}
	if (!changed) return;
	try {
		writeJsonAtomic(SETTINGS, settings);
		writeJsonAtomic(STATE, { ...state, managed: [...managed].sort(), note: "Compaction budgets Sway added to settings.json. Remove a key here to keep your own value for it." });
	} catch { /* best effort */ }
}

// ------------------------------------------------------------------ planning a compaction

/** A message a compaction may start keeping from: a user prompt or an assistant turn (never a lone tool result). */
const isCutPoint = (e: any) => e?.sourceEntry?.type !== "compaction" && (e?.messages || []).some((m: any) => m?.role === "user" || m?.role === "assistant");
const isTurnStart = (e: any) => e?.sourceEntry?.type !== "compaction" && (e?.messages || []).some((m: any) => m?.role === "user");

function textOf(m: any): string {
	const c = m?.content;
	if (typeof c === "string") return c;
	return Array.isArray(c) ? c.filter((b: any) => b?.type === "text").map((b: any) => b.text).join("\n") : "";
}

function fileOpsOf(messages: any[]) {
	const ops = { read: new Set<string>(), written: new Set<string>(), edited: new Set<string>() };
	for (const m of messages) {
		if (m?.role !== "assistant" || !Array.isArray(m.content)) continue;
		for (const b of m.content) {
			if (b?.type !== "toolCall") continue;
			const p = b.arguments?.path ?? b.arguments?.file_path ?? b.arguments?.file;
			if (typeof p !== "string") continue;
			if (b.name === "read") ops.read.add(p);
			else if (b.name === "write") ops.written.add(p);
			else if (b.name === "edit") ops.edited.add(p);
		}
	}
	return ops;
}

const REQUEST_HEADING = "## Current request (verbatim, still in progress)";
const REQUEST_RE = /## Current request \(verbatim, still in progress\)\n([\s\S]*?)(?=\n<read-files>|\n<modified-files>|\n## |$)/;

/**
 * Decides what to summarize and what to keep word for word: keeps about `keep` tokens of the newest
 * messages, cutting at the start of a turn when it can, otherwise at an assistant message (then the
 * request that started the turn is carried into the summary verbatim).
 */
export function planCompaction(branch: any[], keep: number): any | null {
	const pe = buildSessionProjection(branch).entries;
	const prev = pe.findIndex((e: any) => e.sourceEntry?.type === "compaction" && e.messages.length > 0);
	const start = prev + 1;
	const previousSummary: string | undefined = prev >= 0 ? pe[prev].sourceEntry.summary : undefined;
	let acc = 0;
	let edge = -1;
	for (let i = pe.length - 1; i >= start; i--) {
		acc += tok(pe[i].messages);
		if (acc >= keep) { edge = i; break; }
	}
	if (edge < 0) return null; // everything already fits in the keep budget
	let cut = -1;
	for (let j = edge; j < pe.length; j++) if (isTurnStart(pe[j])) { cut = j; break; }
	let split = false;
	if (cut < 0) {
		for (let j = edge; j < pe.length; j++) if (isCutPoint(pe[j])) { cut = j; split = true; break; }
	}
	if (cut < 0) {
		// The newest messages alone are over budget (e.g. one huge tool result): keep from the assistant
		// message that asked for them, and condense everything before it.
		for (let j = edge - 1; j > start; j--) if (isCutPoint(pe[j])) { cut = j; split = !isTurnStart(pe[j]); break; }
	}
	if (cut <= start || !pe[cut]?.sourceEntry?.id) return null;
	const messagesToSummarize = pe.slice(start, cut).flatMap((e: any) => e.messages);
	if (!messagesToSummarize.length) return null;
	let request = "";
	if (split) {
		for (let j = cut - 1; j >= start; j--) {
			const u = pe[j].messages.find((m: any) => m?.role === "user");
			if (u) { request = textOf(u); break; }
		}
		// Already condensed once during this same turn: carry the request over from the last checkpoint.
		if (!request && previousSummary) request = REQUEST_RE.exec(previousSummary)?.[1]?.trim() || "";
	}
	return {
		firstKeptEntryId: pe[cut].sourceEntry.id,
		messagesToSummarize,
		previousSummary,
		fileOps: (() => {
			const ops = fileOpsOf(messagesToSummarize);
			// Keep the file lists of earlier checkpoints, like pi does.
			const d = prev >= 0 ? pe[prev].sourceEntry.details : null;
			for (const f of Array.isArray(d?.readFiles) ? d.readFiles : []) ops.read.add(f);
			for (const f of Array.isArray(d?.modifiedFiles) ? d.modifiedFiles : []) ops.edited.add(f);
			return ops;
		})(),
		request,
		keptTokens: tok(pe.slice(cut).flatMap((e: any) => e.messages)),
	};
}

// ------------------------------------------------------------------ summarizing (chunked, on a model that fits)

const isFree = (m: any) => /(^|[:\-/ ])free\b/i.test(`${m?.id} ${m?.name || ""}`) || (!!m?.cost && !m.cost.input && !m.cost.output);
const isLocal = (m: any) => m?.provider === "ollama" && !/:cloud$/.test(m?.id || "");

function summarizers(ctx: any): any[] {
	const cur = ctx.model;
	let pool: any[] = [];
	try {
		pool = PRIVATE
			? (ctx.scopedModels || []).map((s: any) => s?.model ?? s).filter(Boolean)
			: ctx.modelRegistry?.getAvailable?.() || [];
	} catch { pool = []; }
	const big = pool
		.filter((m) => keyOf(m) !== keyOf(cur) && (m.contextWindow || 0) >= 128_000 && !isLocal(m))
		.filter((m) => PRIVATE || isFree(m) || SUBSCRIPTION.has(m.provider) || m.provider === cur?.provider)
		.sort((a, b) =>
			Number(b.provider === cur?.provider) - Number(a.provider === cur?.provider) ||
			Number(isFree(b) || SUBSCRIPTION.has(b.provider)) - Number(isFree(a) || SUBSCRIPTION.has(a.provider)) ||
			(b.contextWindow || 0) - (a.contextWindow || 0));
	// Current model first when it can take a decent chunk; otherwise the big ones first and it as a last resort.
	return (cur?.contextWindow || 0) >= 64_000 ? [cur, ...big.slice(0, 2)] : [...big.slice(0, 2), cur].filter(Boolean);
}

/** Shortens one huge message (e.g. a giant file read) so a chunk still fits. The original stays in the session. */
function clipMessage(m: any, maxTokens: number): any {
	if (safeEstimate(m) <= maxTokens || !Array.isArray(m?.content)) return m;
	const maxChars = Math.floor(maxTokens * 3.5);
	const content = m.content.map((b: any) => {
		const key = b?.type === "text" ? "text" : b?.type === "thinking" ? "thinking" : null;
		if (!key || typeof b[key] !== "string" || b[key].length <= maxChars) return b;
		const s = b[key];
		const head = Math.floor(maxChars * 0.7);
		return { ...b, [key]: `${s.slice(0, head)}\n[… ${s.length - maxChars} characters left out here; the full text is still in the session, see recall_chat …]\n${s.slice(-(maxChars - head))}` };
	});
	return { ...m, content };
}

function chunk(messages: any[], budget: number): any[][] {
	const out: any[][] = [];
	let cur: any[] = [];
	let size = 0;
	for (const raw of messages) {
		const m = clipMessage(raw, Math.floor(budget * 0.9));
		const t = safeEstimate(m);
		if (cur.length && size + t > budget) { out.push(cur); cur = []; size = 0; }
		cur.push(m);
		size += t;
	}
	if (cur.length) out.push(cur);
	return out;
}

const addUsage = (a: any, b: any) => {
	if (!a) return b;
	if (!b) return a;
	const out: any = { ...a };
	for (const k of ["input", "output", "cacheRead", "cacheWrite", "totalTokens"]) out[k] = (a[k] || 0) + (b[k] || 0);
	if (a.cost && b.cost) { out.cost = { ...a.cost }; for (const k of Object.keys(b.cost)) out.cost[k] = (a.cost[k] || 0) + (b.cost[k] || 0); }
	return out;
};

async function summarizeOn(model: any, ctx: any, messages: any[], previous: string | undefined, instructions: string | undefined, signal: AbortSignal) {
	const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
	if (!auth?.ok) throw new Error(auth?.error || `no credentials for ${keyOf(model)}`);
	const req = auth.baseUrl ? { ...model, baseUrl: auth.baseUrl } : model;
	const win = Number(model.contextWindow) || 32_768;
	const budget = Math.min(120_000, win - reserveFor(win) - 4_000 - Math.ceil((previous || "").length / 3.5) - 2_000);
	if (budget < 3_000) throw new Error(`${keyOf(model)} is too small to summarize`);
	let summary = previous;
	let usage: any;
	for (const part of chunk(messages, budget)) {
		if (signal?.aborted) throw new Error("aborted");
		const r = await generateSummaryWithUsage(part, req, undefined, auth.apiKey, auth.headers, signal, instructions, summary, undefined, undefined, auth.env);
		if (!r?.text?.trim()) throw new Error("empty summary");
		summary = r.text;
		usage = addUsage(usage, r.usage);
	}
	return { summary: summary || "", usage, model: keyOf(model) };
}

function fileAppendix(fileOps: any): { text: string; readFiles: string[]; modifiedFiles: string[] } {
	const list = (s: any) => (s && typeof s[Symbol.iterator] === "function" ? [...s] : []);
	const modified = new Set([...list(fileOps?.edited), ...list(fileOps?.written)]);
	const readFiles = list(fileOps?.read).filter((f) => !modified.has(f)).sort();
	const modifiedFiles = [...modified].sort() as string[];
	const parts: string[] = [];
	if (readFiles.length) parts.push(`<read-files>\n${readFiles.join("\n")}\n</read-files>`);
	if (modifiedFiles.length) parts.push(`<modified-files>\n${modifiedFiles.join("\n")}\n</modified-files>`);
	return { text: parts.length ? `\n\n${parts.join("\n\n")}` : "", readFiles, modifiedFiles };
}

const RECALL_HINT = "Earlier parts of this conversation are summarized above. The full original messages are kept: when you need exact wording, code, errors, paths or numbers from earlier, use the `recall_chat` tool instead of guessing (brain_recall is for lessons from other sessions).";

// ------------------------------------------------------------------ recall: search the full, uncompacted history

function entryText(entry: any): { role: string; text: string } {
	let msgs: any[] = [];
	try { msgs = sessionEntryToContextMessages(entry) || []; } catch { msgs = []; }
	const parts: string[] = [];
	let role = entry?.type || "entry";
	for (const m of msgs) {
		role = m?.role || role;
		const c = m?.content;
		if (typeof c === "string") parts.push(c);
		else if (Array.isArray(c)) {
			for (const b of c) {
				if (b?.type === "text" && b.text) parts.push(b.text);
				else if (b?.type === "toolCall") parts.push(`[tool call ${b.name}] ${JSON.stringify(b.arguments ?? {}).slice(0, 2000)}`);
			}
		}
	}
	return { role, text: parts.join("\n") };
}

function recallSearch(ctx: any, query: string, limit: number, onlyCondensed: boolean) {
	const branch: any[] = ctx.sessionManager?.getBranch?.() || [];
	let live = new Set<string>();
	try { live = new Set(buildSessionProjection(branch).entries.filter((e: any) => e.sourceEntry?.type !== "compaction").map((e: any) => e.sourceEntry?.id)); } catch {}
	const words = String(query || "").toLowerCase().split(/[^\p{L}\p{N}_.\-/\\]+/u).filter((w) => w.length > 1);
	const phrase = String(query || "").toLowerCase().trim();
	const hits: any[] = [];
	for (const entry of branch) {
		if (entry?.type === "compaction") continue;
		const { role, text } = entryText(entry);
		if (!text) continue;
		const condensed = !live.has(entry.id);
		if (onlyCondensed && !condensed) continue;
		const low = text.toLowerCase();
		let score = phrase && low.includes(phrase) ? 10 : 0;
		for (const w of words) if (low.includes(w)) score += 1 + Math.min(3, low.split(w).length - 2);
		if (!score || (words.length > 1 && words.filter((w) => low.includes(w)).length < Math.ceil(words.length / 2))) continue;
		const at = Math.max(0, (phrase && low.indexOf(phrase) >= 0 ? low.indexOf(phrase) : low.indexOf(words.find((w) => low.includes(w)) || "")) - 300);
		hits.push({ id: entry.id, role, condensed, score, when: entry.timestamp, snippet: (at ? "…" : "") + text.slice(at, at + 900) + (text.length > at + 900 ? "…" : "") });
	}
	hits.sort((a, b) => b.score - a.score);
	return hits.slice(0, limit);
}

// ------------------------------------------------------------------ building a compaction

async function buildCompaction(ctx: any, plan: any, opts: { keep: number; reserve: number; instructions?: string; signal?: AbortSignal; tokensBefore: number }) {
	const messages = plan.messagesToSummarize;
	let done: any = null;
	let lastErr: any = null;
	for (const m of summarizers(ctx)) {
		try { done = await summarizeOn(m, ctx, messages, plan.previousSummary, opts.instructions, opts.signal as AbortSignal); break; }
		catch (e) { lastErr = e; if (opts.signal?.aborted) throw e; }
	}
	if (!done) throw lastErr || new Error("no model could summarize");
	const files = fileAppendix(plan.fileOps);
	const request = plan.request ? `\n\n${REQUEST_HEADING}\n${plan.request.length > 6000 ? plan.request.slice(0, 6000) + " …" : plan.request}` : "";
	return {
		summary: `${done.summary.replace(REQUEST_RE, "").replace(/\n*<read-files>[\s\S]*?<\/read-files>|\n*<modified-files>[\s\S]*?<\/modified-files>/g, "").trim()}${request}${files.text}`,
		firstKeptEntryId: plan.firstKeptEntryId,
		tokensBefore: opts.tokensBefore,
		usage: done.usage,
		details: { readFiles: files.readFiles, modifiedFiles: files.modifiedFiles, sway: { summarizer: done.model, keep: opts.keep, reserve: opts.reserve } },
	};
}

function contextTokens(ctx: any): number {
	try { return Number(ctx.getContextUsage?.()?.tokens) || 0; } catch { return 0; }
}

// ------------------------------------------------------------------ extension

export default function swayContext(pi: any) {
	const offlineCompactor = existsSync(join(AGENT_DIR, "extensions", "offline-uncensoredllm-compaction.ts"));
	let busy = false;

	pi.on("session_start", async (_event: any, ctx: any) => {
		try { syncSettings(ctx.modelRegistry?.getAvailable?.() || []); } catch {}
	});

	// Proactive: after each turn, if the window is nearly full, condense older messages before the next request
	// (pi's own check can't even start on a small model while its default keep budget is larger than the window).
	pi.on("turn_end", async (event: any, ctx: any) => {
		const model = ctx.model;
		if (busy || !model || event?.message?.stopReason === "error" || event?.message?.stopReason === "aborted") return;
		if (model.provider === "uncensoredllm" && offlineCompactor) return;
		const { win, reserve, keep } = budgets(pi, model);
		if (!win || (win >= SCALE_BELOW && !userOverride(pi, model))) return; // big windows: pi's defaults are right
		const tokens = contextTokens(ctx);
		if (!tokens || tokens + reserve < win) return;
		busy = true;
		try { ctx.ui?.setStatus?.("sway-context", "Condensing older messages…"); } catch {}
		try {
			const plan = planCompaction(ctx.sessionManager?.getBranch?.() || [], keep);
			if (!plan) return;
			const c = await buildCompaction(ctx, plan, { keep, reserve, signal: ctx.signal, tokensBefore: tokens });
			return { entries: [{ type: "compaction", summary: c.summary, firstKeptEntryId: c.firstKeptEntryId, details: c.details, usage: c.usage }] };
		} catch {
			return; // pi's own compaction / overflow recovery still applies
		} finally {
			busy = false;
			try { ctx.ui?.setStatus?.("sway-context", ""); } catch {}
		}
	});

	pi.on("session_before_compact", async (event: any, ctx: any) => {
		const model = ctx.model;
		const prep = event.preparation;
		if (!model || !prep || busy) return;
		const { win, reserve, keep } = budgets(pi, model);
		if (!win) return;

		// pi's fixed reserve asked too early: the window isn't actually full yet.
		if (event.reason === "threshold" && prep.tokensBefore + reserve < win) return { cancel: true };

		// Your own extractive compactor for that provider stays in charge of it.
		if (model.provider === "uncensoredllm" && offlineCompactor) return;

		const branch = event.branchEntries || ctx.sessionManager?.getBranch?.() || [];
		const ownPlan = planCompaction(branch, keep);
		const piKeepsTooMuch = (() => {
			try {
				const pe = buildSessionProjection(branch).entries;
				const i = pe.findIndex((e: any) => e.sourceEntry?.id === prep.firstKeptEntryId);
				return i >= 0 && tok(pe.slice(i).flatMap((e: any) => e.messages)) > keep * 1.5;
			} catch { return false; }
		})();
		const plan = piKeepsTooMuch && ownPlan ? ownPlan : {
			firstKeptEntryId: prep.firstKeptEntryId,
			messagesToSummarize: [...(prep.messagesToSummarize || []), ...(prep.turnPrefixMessages || [])],
			previousSummary: prep.previousSummary,
			fileOps: prep.fileOps,
			request: "",
		};
		if (!plan.messagesToSummarize.length) return;
		// A small job on a model that can hold it: pi's own summary is just as good, let it run.
		if (plan.firstKeptEntryId === prep.firstKeptEntryId && (model.contextWindow || 0) >= 64_000 && tok(plan.messagesToSummarize) < (model.contextWindow - reserveFor(model.contextWindow)) * 0.6) return;

		busy = true;
		try {
			return { compaction: await buildCompaction(ctx, plan, { keep, reserve, instructions: event.customInstructions, signal: event.signal, tokensBefore: prep.tokensBefore }) };
		} catch (e) {
			if (event.signal?.aborted) throw e;
			return; // pi's own compaction takes over
		} finally {
			busy = false;
		}
	});

	// Tell the model the full history is still there once something has been condensed.
	pi.on("before_agent_start", async (event: any, ctx: any) => {
		const sections = event?.systemPromptOptions?.sections;
		if (!sections) return;
		const compacted = (ctx.sessionManager?.getBranch?.() || []).some((e: any) => e?.type === "compaction");
		if (compacted) sections["sway-context"] = `## Earlier conversation\n${RECALL_HINT}`;
		else delete sections["sway-context"];
	});

	pi.registerTool({
		name: "recall_chat",
		label: "Recall",
		description: "Search this conversation's full original history, including parts that were condensed into a summary to save room. Use it when you need the exact wording, code, error, path, number or instruction from earlier and the summary isn't specific enough. Pass `id` (from a search hit) to read that whole message.",
		promptSnippet: "Search the full original history of this chat (including summarized parts)",
		parameters: {
			type: "object",
			additionalProperties: false,
			properties: {
				query: { type: "string", description: "Words or an exact phrase to look for (file names, function names, error text, what the user asked)" },
				id: { type: "string", description: "Read one message in full: the id from a search hit" },
				limit: { type: "number", description: "Max hits (default 8)" },
				condensed_only: { type: "boolean", description: "Only search the parts that were summarized away (default false)" },
			},
		},
		async execute(_id: string, p: any, _signal: any, _update: any, ctx: any) {
			const out = (t: string) => ({ content: [{ type: "text", text: t }] });
			if (p?.id) {
				const entry = (ctx.sessionManager?.getBranch?.() || []).find((e: any) => e?.id === p.id);
				if (!entry) return out(`No message with id ${p.id} in this conversation.`);
				const { role, text } = entryText(entry);
				const max = 40_000;
				return out(`[${role} · ${entry.timestamp || ""}]\n${text.length > max ? text.slice(0, max) + `\n[… ${text.length - max} more characters]` : text}`);
			}
			if (!String(p?.query || "").trim()) return out("Give a query, or an id from a search hit.");
			const hits = recallSearch(ctx, p.query, Math.max(1, Math.min(25, Number(p.limit) || 8)), !!p.condensed_only);
			if (!hits.length) return out(`Nothing in this conversation's history matches "${p.query}".`);
			return out(hits.map((h) => `● id ${h.id} · ${h.role}${h.condensed ? " · summarized away" : ""}${h.when ? " · " + h.when : ""}\n${h.snippet}`).join("\n\n"));
		},
	});
}
