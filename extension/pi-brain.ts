/**
 * Pi Brain: a self-improving memory that lives in an Obsidian vault.
 *
 * Memory tiers (after "A practical guide to memory for autonomous LLM agents" and multi-agent memory practice):
 *   working     the context window (pi itself)
 *   episodic    Episodes/YYYY-MM-DD.md + Events/events.jsonl: raw, timestamped, immutable event log
 *   semantic    Lessons/*.md: curated lessons (what went wrong, how it was fixed, rule for next time)
 *   procedural  Brain/Policies.md: versioned rules consolidated from the best lessons
 *   team        Brain/Collective-Wisdom.md (promoted, verified lessons) + Brain/Blackboard.md (coordination)
 *   private     Agents/<model>.md: each agent/model's own exploration/exploitation pool
 *
 * Loops:
 *   inner  user says the result looks bad or is wrong -> agent fixes it -> brain_learn records the lesson;
 *          relevant lessons are retrieved and injected before every run; brain_feedback reweights them.
 *   outer  "dream" pass at session start (at most every 12 h): decay unused lessons, prune stale ones to
 *          Archive/, promote verified lessons to Collective Wisdom, regenerate Policies and hub notes.
 *
 * Retrieval is hybrid: keyword relevance (BM25-style) + recency + quality score + project match.
 * Conflicts: a new lesson that contradicts or refines an active one supersedes it; the old one is kept
 * as `historical` with links both ways, never silently overwritten. Every change is appended to the
 * event log first (event sourcing); notes are written atomically under a cross-process lock.
 *
 * Vault folder: PI_BRAIN_DIR, else ~/.pi/agent/pi-brain.json {"vault": "..."}, else ~/Documents/Pi Brain.
 * PI_BRAIN_SHARED_DIR (set by Pi desktop's private mode): another vault whose lessons are also
 * retrieved, strictly read-only (never marked used, rated, versioned or regenerated).
 * No package imports; tool parameters are plain JSON Schema.
 */
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync, appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { spawn } from "node:child_process";

// ------------------------------------------------------------------ config
const DAY = 86_400_000;
const DREAM_EVERY_MS = 12 * 3_600_000;
const PROMOTE_SCORE = 3;
const PROMOTE_HELPFUL = 2;
const PRUNE_AFTER_DAYS = 90;
const DECAY_EVERY_DAYS = 30;
const INJECT_MAX = 7;
const INJECT_CHARS = 2200;

const NEGATIVE = /\b(looks? (bad|awful|terrible|ugly|off|wrong|weird|broken)|that'?s (wrong|bad|not right|incorrect)|(you )?did (it|that|this) wrong|(is|it'?s|still) (broken|wrong|ugly|bad)|doesn'?t work|didn'?t work|not working|not what i (asked|wanted|meant)|try again|redo|you broke|wrong (again|output|answer)|this sucks|fix (it|this|that)|terrible|hideous|messed up|screwed up|incorrect)\b/i;

function vaultDir(): string {
	if (process.env.PI_BRAIN_DIR) return process.env.PI_BRAIN_DIR;
	const agentDir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
	try {
		const cfg = JSON.parse(readFileSync(join(agentDir, "pi-brain.json"), "utf8"));
		if (cfg?.vault) return String(cfg.vault);
	} catch {
		/* default */
	}
	return join(homedir(), "Documents", "Pi Brain");
}

const V = () => vaultDir();
const P = {
	index: () => join(V(), "VAULT-INDEX.md"),
	brain: () => join(V(), "Brain"),
	lessons: () => join(V(), "Lessons"),
	agents: () => join(V(), "Agents"),
	projects: () => join(V(), "Projects"),
	domains: () => join(V(), "Domains"),
	episodes: () => join(V(), "Episodes"),
	events: () => join(V(), "Events"),
	archive: () => join(V(), "Archive"),
	state: () => join(V(), "Events", "state.json"),
	lock: () => join(V(), "Events", ".lock"),
};

// ------------------------------------------------------------------ small utils
const nowIso = () => new Date().toISOString();
const today = () => nowIso().slice(0, 10);
const slug = (s: string) =>
	String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "note";
const safeName = (s: string) => String(s).replace(/[\\/:*?"<>|#^[\]]+/g, "-").trim().slice(0, 60) || "unknown";
const daysSince = (iso?: string) => (iso ? (Date.now() - Date.parse(iso)) / DAY : 9999);

function sleepMs(ms: number) {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Cross-process lock (GUI pi and terminal pi may write at once). */
function withLock<T>(fn: () => T): T {
	mkdirSync(P.events(), { recursive: true });
	let fd = -1;
	for (let i = 0; i < 60; i++) {
		try {
			fd = openSync(P.lock(), "wx");
			break;
		} catch {
			try {
				if (Date.now() - statSync(P.lock()).mtimeMs > 15_000) unlinkSync(P.lock()); // stale lock
			} catch {
				/* gone */
			}
			sleepMs(50);
		}
	}
	try {
		return fn();
	} finally {
		if (fd >= 0) {
			closeSync(fd);
			try {
				unlinkSync(P.lock());
			} catch {
				/* ignore */
			}
		}
	}
}

function atomicWrite(path: string, text: string) {
	const tmp = `${path}.tmp-${process.pid}`;
	writeFileSync(tmp, text, "utf8");
	renameSync(tmp, path);
}

function writeIfMissing(path: string, text: string) {
	if (!existsSync(path)) atomicWrite(path, text);
}

// ------------------------------------------------------------------ frontmatter (YAML subset)
type Fm = Record<string, any>;

function parseNote(text: string): { fm: Fm; body: string } {
	const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
	if (!m) return { fm: {}, body: text };
	const fm: Fm = {};
	for (const line of m[1].split(/\r?\n/)) {
		const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
		if (!kv) continue;
		let v: any = kv[2].trim();
		if (v.startsWith("[") && v.endsWith("]")) {
			v = v.slice(1, -1).split(",").map((x: string) => x.trim().replace(/^"|"$/g, "")).filter(Boolean);
		} else if (/^-?\d+(\.\d+)?$/.test(v)) v = Number(v);
		else if (v === "true" || v === "false") v = v === "true";
		else v = v.replace(/^"(.*)"$/, "$1").replace(/\\"/g, '"');
		fm[kv[1]] = v;
	}
	return { fm, body: m[2] };
}

function fmString(fm: Fm): string {
	const lines = Object.entries(fm)
		.filter(([, v]) => v !== undefined && v !== null && v !== "")
		.map(([k, v]) => {
			if (Array.isArray(v)) return `${k}: [${v.map((x) => JSON.stringify(String(x))).join(", ")}]`;
			if (typeof v === "number" || typeof v === "boolean") return `${k}: ${v}`;
			const s = String(v);
			return /[:#\[\]{}"'\n]|^\s|\s$/.test(s) ? `${k}: ${JSON.stringify(s.replace(/\n/g, " "))}` : `${k}: ${s}`;
		});
	return `---\n${lines.join("\n")}\n---\n`;
}

// ------------------------------------------------------------------ events (immutable log)
function emit(type: string, data: Record<string, any> = {}) {
	try {
		mkdirSync(P.events(), { recursive: true });
		appendFileSync(join(P.events(), "events.jsonl"), JSON.stringify({ ts: nowIso(), type, ...data }) + "\n", "utf8");
	} catch {
		/* memory is best-effort, but never silently: surfaced via status */
		brainStatus.lastError = `event log write failed (${type})`;
	}
}

function episode(line: string) {
	try {
		mkdirSync(P.episodes(), { recursive: true });
		const f = join(P.episodes(), `${today()}.md`);
		writeIfMissing(f, `${fmString({ type: "episode", date: today() })}# Episode ${today()}\n\nBack to [[VAULT-INDEX]]\n\n`);
		appendFileSync(f, `- ${new Date().toTimeString().slice(0, 5)} ${line}\n`, "utf8");
	} catch {
		/* best-effort */
	}
}

// ------------------------------------------------------------------ vault bootstrap
const brainStatus: { lastError?: string } = {};

function bootstrap() {
	for (const d of [V(), P.brain(), P.lessons(), P.agents(), P.projects(), P.domains(), P.episodes(), P.events(), P.archive(), join(V(), ".obsidian")]) {
		mkdirSync(d, { recursive: true });
	}
	writeIfMissing(join(V(), ".obsidian", "app.json"), JSON.stringify({ userIgnoreFilters: ["Events/"], showLineNumber: true }, null, 2));
	writeIfMissing(
		join(V(), ".obsidian", "graph.json"),
		JSON.stringify(
			{
				colorGroups: [
					{ query: "path:Brain", color: { a: 1, rgb: 14707279 } },
					{ query: "path:Lessons", color: { a: 1, rgb: 11657298 } },
					{ query: "path:Projects", color: { a: 1, rgb: 6591981 } },
					{ query: "path:Domains", color: { a: 1, rgb: 15381323 } },
					{ query: "path:Agents", color: { a: 1, rgb: 10181046 } },
					{ query: "path:Episodes", color: { a: 1, rgb: 8421504 } },
				],
				showTags: false,
				showOrphans: true,
			},
			null,
			2,
		),
	);
	writeIfMissing(
		join(P.brain(), "Brain.md"),
		`${fmString({ type: "procedural", version: 1, created: nowIso() })}# Brain

How this vault learns. Hub: [[VAULT-INDEX]]

## Memory tiers
- **Working**: the model's context window.
- **Episodic**: [[Episodes]] daily logs + \`Events/events.jsonl\` (append-only, never edited).
- **Semantic**: [[Lessons]], one note per lesson (what went wrong, how it was fixed, the rule).
- **Procedural**: [[Policies]], versioned rules consolidated from proven lessons.
- **Team**: [[Collective-Wisdom]] (verified lessons shared by every agent) and [[Blackboard]] (coordination).
- **Private**: [[Agents]], each model's own exploration/exploitation pool.

## Write / manage / read
1. **Write**: when the user says a result looks bad or is wrong, the agent fixes it and records a lesson (\`brain_learn\`).
2. **Read**: before every run, relevant lessons are retrieved (keyword relevance + recency + quality + project) and injected.
3. **Judge**: agents rate retrieved lessons (\`brain_feedback\`); scores rise or fall.
4. **Manage** (dream pass, every 12 h): unused lessons decay, stale low-value ones move to [[Archive]], lessons with
   score >= ${PROMOTE_SCORE} and >= ${PROMOTE_HELPFUL} helpful votes are promoted to Collective Wisdom, Policies are regenerated.

## Rules
- Conflicting lessons are never overwritten: the old one becomes \`historical\` and links to its replacement.
- Lessons stay scoped (project, domains) to avoid over-generalizing one narrow case.
- Every consolidated note links back to its raw episode.
`,
	);
	writeIfMissing(join(P.brain(), "Blackboard.md"), `${fmString({ type: "team", updated: nowIso() })}# Blackboard\n\nShared coordination for agents. Hub: [[VAULT-INDEX]] · [[Brain]]\n\n## Active\n\n## Done\n`);
	for (const [name, title] of [
		["Lessons", "Lessons"],
		["Episodes", "Episodes"],
		["Agents", "Agents"],
		["Archive", "Archive"],
	]) {
		writeIfMissing(join(P.brain(), `${name}.md`), `# ${title}\n\nHub: [[VAULT-INDEX]] · [[Brain]]\n`);
	}
	if (!existsSync(P.index())) regenerate(loadLessons());
	if (!existsSync(join(P.brain(), "Collective-Wisdom.md")) || !existsSync(join(P.brain(), "Policies.md"))) regenerate(loadLessons());
}

// ------------------------------------------------------------------ lessons
interface Lesson {
	file: string;
	fm: Fm;
	body: string;
	title: string;
	rule: string;
	/** From PI_BRAIN_SHARED_DIR: read-only. */
	shared?: boolean;
}

function loadLessons(includeArchive = false): Lesson[] {
	return loadLessonsFrom([P.lessons(), ...(includeArchive ? [P.archive()] : [])], false);
}

/** Lessons of the read-only shared vault (normal mode's, seen from private mode). */
function loadSharedLessons(): Lesson[] {
	const dir = process.env.PI_BRAIN_SHARED_DIR;
	if (!dir) return [];
	const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
	if (norm(dir) === norm(V())) return [];
	return loadLessonsFrom([join(dir, "Lessons")], true);
}

function loadLessonsFrom(dirs: string[], shared: boolean): Lesson[] {
	const out: Lesson[] = [];
	for (const dir of dirs) {
		let files: string[] = [];
		try {
			files = readdirSync(dir).filter((f) => f.endsWith(".md"));
		} catch {
			continue;
		}
		for (const f of files.slice(0, 3000)) {
			try {
				const text = readFileSync(join(dir, f), "utf8");
				const { fm, body } = parseNote(text);
				if (fm.type !== "lesson") continue;
				const title = /^#\s+(.+)$/m.exec(body)?.[1]?.trim() ?? f.replace(/\.md$/, "");
				const rule = /##\s*Rule for next time\s*\n+>\s*(.+)/i.exec(body)?.[1]?.trim() ?? "";
				out.push({ file: join(dir, f), fm, body, title, rule, ...(shared ? { shared: true } : {}) });
			} catch {
				/* skip unreadable */
			}
		}
	}
	return out;
}

function findLesson(id: string): Lesson | undefined {
	return loadLessons(true).find((l) => l.fm.id === id || basename(l.file, ".md") === id);
}

/** Optimistic-concurrency update: re-read, apply, bump version, write atomically under the lock. */
function updateLesson(id: string, mutate: (fm: Fm, body: string) => string | void): Lesson | undefined {
	return withLock(() => {
		const l = findLesson(id);
		if (!l) return undefined;
		const fresh = parseNote(readFileSync(l.file, "utf8"));
		const fm = { ...fresh.fm };
		const newBody = mutate(fm, fresh.body) ?? fresh.body;
		fm.version = (Number(fm.version) || 1) + 1;
		fm.updated = nowIso();
		atomicWrite(l.file, fmString(fm) + newBody);
		return { ...l, fm, body: newBody };
	});
}

const STOP = new Set("the and for with that this from into your you are was were has have had not but use using when then than them they their there what which while will would could should about after before over under only also just very more most some such other each make made does did done can its it's our out all any how why who get got one two new old like into onto per via".split(" "));

function tokens(s: string): string[] {
	return String(s).toLowerCase().match(/[a-z0-9][a-z0-9+#._-]{1,}/g)?.filter((w) => w.length > 2 && !STOP.has(w)) ?? [];
}

function similarity(a: string, b: string): number {
	const A = new Set(tokens(a));
	const B = new Set(tokens(b));
	if (!A.size || !B.size) return 0;
	let inter = 0;
	for (const x of A) if (B.has(x)) inter++;
	return inter / (A.size + B.size - inter);
}

interface Scored {
	l: Lesson;
	score: number;
	rel: number;
}

/** Hybrid retrieval: BM25-style relevance + recency + quality + project match, scoped by tier. */
function retrieve(query: string, opts: { project?: string; agent?: string; limit?: number } = {}): Scored[] {
	const lessons = [...loadLessons(), ...loadSharedLessons()].filter((l) => (l.fm.status ?? "active") === "active");
	if (!lessons.length) return [];
	const q = [...new Set(tokens(query))];
	const docs = lessons.map((l) => {
		const domains = (Array.isArray(l.fm.domains) ? l.fm.domains : []).join(" ");
		const terms = tokens(`${l.title} ${l.title} ${l.rule} ${l.rule} ${domains} ${l.fm.project ?? ""} ${l.body}`);
		const tf = new Map<string, number>();
		for (const t of terms) tf.set(t, (tf.get(t) ?? 0) + 1);
		return { l, tf, len: terms.length || 1 };
	});
	const avgLen = docs.reduce((a, d) => a + d.len, 0) / docs.length;
	const df = new Map<string, number>();
	for (const d of docs) for (const t of q) if (d.tf.has(t)) df.set(t, (df.get(t) ?? 0) + 1);
	const N = docs.length;
	const raw = docs.map((d) => {
		let s = 0;
		for (const t of q) {
			const f = d.tf.get(t);
			if (!f) continue;
			const idf = Math.log(1 + (N - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
			s += idf * ((f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (d.len / avgLen))));
		}
		return s;
	});
	const maxRel = Math.max(...raw, 1e-9);
	const scored = docs.map((d, i) => {
		const rel = raw[i] / maxRel;
		const fm = d.l.fm;
		const recency = Math.exp(-daysSince(fm.last_used || fm.created) / 45);
		const quality = 1 / (1 + Math.exp(-(Number(fm.score) || 0) / 2));
		const projectMatch = opts.project && fm.project && String(fm.project).toLowerCase() === opts.project.toLowerCase() ? 1 : 0;
		let tier = 1;
		if (fm.scope !== "collective" && opts.agent && fm.agent && fm.agent !== opts.agent) tier = 0.6; // another agent's private pool
		const score = (0.55 * rel + 0.15 * recency + 0.2 * quality + 0.1 * projectMatch) * tier;
		return { l: d.l, score, rel };
	});
	// Retrieve more candidates than needed, then cut: important facts often sit just past a small top-k.
	return scored
		.filter((s) => s.rel > 0.08 || (s.l.fm.scope === "collective" && (Number(s.l.fm.score) || 0) >= PROMOTE_SCORE + 2))
		.sort((a, b) => b.score - a.score)
		.slice(0, opts.limit ?? 12);
}

function markUsed(ls: Lesson[]) {
	for (const l of ls) {
		if (l.shared) continue; // never write to the shared vault
		updateLesson(l.fm.id, (fm) => {
			fm.uses = (Number(fm.uses) || 0) + 1;
			fm.last_used = nowIso();
		});
	}
}

function link(path: string) {
	return `[[${path.replace(/\.md$/, "")}]]`;
}

function ensureHub(dir: string, name: string, kind: string) {
	const f = join(dir, `${safeName(name)}.md`);
	writeIfMissing(f, `${fmString({ type: kind, created: nowIso() })}# ${name}\n\nHub: [[VAULT-INDEX]]\n\n## Lessons\n`);
	return f;
}

function appendUnique(file: string, line: string) {
	try {
		const t = readFileSync(file, "utf8");
		if (!t.includes(line)) atomicWrite(file, t.replace(/\s*$/, "\n") + line + "\n");
	} catch {
		/* ignore */
	}
}

interface LearnInput {
	title: string;
	what_went_wrong: string;
	how_improved: string;
	rule: string;
	domains?: string[];
	project?: string;
	trigger?: string;
	supersedes?: string;
}

function learn(input: LearnInput, ctx: { agent: string; project: string; sessionFile?: string }) {
	return withLock(() => {
		const id = `L-${today().replace(/-/g, "")}-${slug(input.title)}`;
		const domains = (input.domains ?? []).map((d) => slug(d)).filter(Boolean).slice(0, 6);
		const project = input.project || ctx.project;
		// Conflict resolution: a near-duplicate or explicitly superseded lesson is versioned, not overwritten.
		const active = loadLessons().filter((l) => (l.fm.status ?? "active") === "active");
		const target = input.supersedes
			? active.find((l) => l.fm.id === input.supersedes)
			: active
					.map((l) => ({ l, s: Math.max(similarity(l.rule, input.rule), similarity(l.title, input.title)) }))
					.filter((x) => x.s >= 0.5 && (!x.l.fm.project || !project || x.l.fm.project === project))
					.sort((a, b) => b.s - a.s)[0]?.l;
		let fileId = id;
		let n = 2;
		while (existsSync(join(P.lessons(), `${fileId}.md`))) fileId = `${id}-${n++}`;

		const fm: Fm = {
			id: fileId,
			type: "lesson",
			status: "active",
			scope: target?.fm.scope === "collective" ? "collective" : "private",
			score: target ? Math.max(0, Number(target.fm.score) || 0) : 0,
			helpful: 0,
			unhelpful: 0,
			uses: 0,
			version: 1,
			created: nowIso(),
			updated: nowIso(),
			last_used: "",
			agent: ctx.agent,
			project,
			domains,
			trigger: input.trigger ?? "",
			supersedes: target ? target.fm.id : "",
		};
		const epLink = `[[Episodes/${today()}]]`;
		const body = `# ${input.title.trim()}

## What went wrong
${input.what_went_wrong.trim()}

## How it was improved
${input.how_improved.trim()}

## Rule for next time
> ${input.rule.trim().replace(/\n+/g, " ")}

## Links
- Project: [[Projects/${safeName(project || "general")}]]
${domains.map((d) => `- Domain: [[Domains/${safeName(d)}]]`).join("\n")}
- Agent: [[Agents/${safeName(ctx.agent)}]]
- Episode: ${epLink}${ctx.sessionFile ? `\n- Session file: \`${ctx.sessionFile}\`` : ""}
${target ? `- Supersedes: [[Lessons/${target.fm.id}]]` : ""}
- Hub: [[VAULT-INDEX]]

## History
- ${today()} v1 created by ${ctx.agent}${input.trigger ? ` after: "${input.trigger.slice(0, 120)}"` : ""}
`;
		mkdirSync(P.lessons(), { recursive: true });
		atomicWrite(join(P.lessons(), `${fileId}.md`), fmString(fm) + body);

		if (target) {
			const fresh = parseNote(readFileSync(target.file, "utf8"));
			const tfm = { ...fresh.fm, status: "historical", superseded_by: fileId, updated: nowIso(), version: (Number(fresh.fm.version) || 1) + 1 };
			atomicWrite(target.file, fmString(tfm) + fresh.body.replace(/\s*$/, "\n") + `- ${today()} superseded by [[Lessons/${fileId}]]\n`);
			emit("lesson.superseded", { id: target.fm.id, by: fileId });
		}

		// Hubs give the graph its shape: lesson <-> project, domain, agent, index.
		appendUnique(ensureHub(P.projects(), project || "general", "project"), `- [[Lessons/${fileId}]] ${input.title.trim()}`);
		for (const d of domains) appendUnique(ensureHub(P.domains(), d, "domain"), `- [[Lessons/${fileId}]] ${input.title.trim()}`);
		const agentFile = ensureHub(P.agents(), ctx.agent, "agent");
		appendUnique(agentFile, `- [[Lessons/${fileId}]] (exploration) ${input.title.trim()}`);

		emit("lesson.created", { id: fileId, agent: ctx.agent, project, domains, supersedes: target?.fm.id });
		episode(`Lesson learned: [[Lessons/${fileId}]] (${ctx.agent})${target ? `, supersedes [[Lessons/${target.fm.id}]]` : ""}`);
		regenerate(loadLessons());
		return { id: fileId, superseded: target?.fm.id };
	});
}

function feedback(id: string, verdict: string, note: string, agent: string) {
	const l = updateLesson(id, (fm, body) => {
		const s = Number(fm.score) || 0;
		if (verdict === "helpful") {
			fm.score = s + 1;
			fm.helpful = (Number(fm.helpful) || 0) + 1;
		} else if (verdict === "wrong") {
			fm.score = s - 3;
			fm.unhelpful = (Number(fm.unhelpful) || 0) + 1;
			fm.status = "historical";
			fm.contradicted = nowIso();
		} else {
			fm.score = s - 1;
			fm.unhelpful = (Number(fm.unhelpful) || 0) + 1;
		}
		if (fm.status === "active" && (Number(fm.score) || 0) >= PROMOTE_SCORE && (Number(fm.helpful) || 0) >= PROMOTE_HELPFUL) fm.scope = "collective";
		return body.replace(/\s*$/, "\n") + `- ${today()} ${verdict} (${agent})${note ? `: ${note.replace(/\n/g, " ").slice(0, 200)}` : ""}\n`;
	});
	if (!l) return undefined;
	emit("lesson.feedback", { id, verdict, agent, score: l.fm.score, scope: l.fm.scope });
	if (verdict === "helpful" && (Number(l.fm.score) || 0) >= 1) {
		const agentFile = join(P.agents(), `${safeName(agent)}.md`);
		if (existsSync(agentFile)) appendUnique(agentFile, `- [[Lessons/${id}]] (exploitation, proven)`);
	}
	regenerate(loadLessons());
	return l;
}

// ------------------------------------------------------------------ outer loop ("dream" pass)
function dream(force = false) {
	let state: any = {};
	try {
		state = JSON.parse(readFileSync(P.state(), "utf8"));
	} catch {
		/* first run */
	}
	if (!force && state.lastDream && Date.now() - Date.parse(state.lastDream) < DREAM_EVERY_MS) return null;
	const report = { decayed: 0, pruned: 0, promoted: 0 };
	withLock(() => {
		for (const l of loadLessons()) {
			const fm = { ...l.fm };
			if ((fm.status ?? "active") !== "active") {
				// historical lessons are kept but moved out of the hot set
				if (daysSince(fm.updated) > 7) {
					mkdirSync(P.archive(), { recursive: true });
					renameSync(l.file, join(P.archive(), basename(l.file)));
					report.pruned++;
				}
				continue;
			}
			const idle = daysSince(fm.last_used || fm.created);
			let changed = false;
			const lastDecay = daysSince(fm.decayed_at || fm.created);
			if (idle > DECAY_EVERY_DAYS && lastDecay > DECAY_EVERY_DAYS) {
				fm.score = Math.round(((Number(fm.score) || 0) - 0.5) * 10) / 10;
				fm.decayed_at = nowIso();
				report.decayed++;
				changed = true;
			}
			if (fm.scope !== "collective" && (Number(fm.score) || 0) >= PROMOTE_SCORE && (Number(fm.helpful) || 0) >= PROMOTE_HELPFUL) {
				fm.scope = "collective";
				report.promoted++;
				changed = true;
			}
			if (idle > PRUNE_AFTER_DAYS && (Number(fm.score) || 0) < 1 && fm.scope !== "collective") {
				fm.status = "pruned";
				fm.updated = nowIso();
				atomicWrite(l.file, fmString(fm) + l.body.replace(/\s*$/, "\n") + `- ${today()} pruned (unused ${Math.round(idle)} days)\n`);
				mkdirSync(P.archive(), { recursive: true });
				renameSync(l.file, join(P.archive(), basename(l.file)));
				report.pruned++;
				continue;
			}
			if (changed) {
				fm.version = (Number(fm.version) || 1) + 1;
				fm.updated = nowIso();
				atomicWrite(l.file, fmString(fm) + l.body);
			}
		}
		state.lastDream = nowIso();
		atomicWrite(P.state(), JSON.stringify(state, null, 2));
	});
	emit("maintenance.dream", report);
	regenerate(loadLessons());
	return report;
}

/** Rebuilds the derived notes (never the source lessons): index, collective wisdom, policies. */
function regenerate(lessons: Lesson[]) {
	try {
		const active = lessons.filter((l) => (l.fm.status ?? "active") === "active");
		const collective = active.filter((l) => l.fm.scope === "collective").sort((a, b) => (Number(b.fm.score) || 0) - (Number(a.fm.score) || 0));
		const byScore = [...active].sort((a, b) => (Number(b.fm.score) || 0) - (Number(a.fm.score) || 0));
		const projects = [...new Set(active.map((l) => l.fm.project).filter(Boolean))];
		const domains = [...new Set(active.flatMap((l) => (Array.isArray(l.fm.domains) ? l.fm.domains : [])))];
		const agents = [...new Set(active.map((l) => l.fm.agent).filter(Boolean))];

		atomicWrite(
			join(P.brain(), "Collective-Wisdom.md"),
			`${fmString({ type: "team", generated: nowIso(), lessons: collective.length })}# Collective Wisdom

Verified lessons shared by every agent (score >= ${PROMOTE_SCORE}, >= ${PROMOTE_HELPFUL} helpful votes). Generated; edit the lessons, not this note.
Hub: [[VAULT-INDEX]] · [[Brain]] · [[Policies]]

${collective.length ? collective.map((l) => `- **${l.rule || l.title}**  [[Lessons/${l.fm.id}]] (score ${l.fm.score}, ${l.fm.project || "general"})`).join("\n") : "_Nothing verified yet. Lessons are promoted here after they prove helpful._"}
`,
		);

		const prev = existsSync(join(P.brain(), "Policies.md")) ? parseNote(readFileSync(join(P.brain(), "Policies.md"), "utf8")).fm : {};
		const rules = [...collective, ...byScore.filter((l) => l.fm.scope !== "collective" && (Number(l.fm.score) || 0) >= 1)].slice(0, 25);
		const rulesText = rules.map((l) => `- ${l.rule || l.title} ([[Lessons/${l.fm.id}]])`).join("\n");
		const prevHash = prev.hash;
		const hash = String(rulesText.length) + ":" + rules.map((l) => l.fm.id).join(",").length;
		atomicWrite(
			join(P.brain(), "Policies.md"),
			`${fmString({ type: "procedural", version: prevHash === hash ? prev.version || 1 : (Number(prev.version) || 0) + 1, hash, generated: nowIso() })}# Policies

Procedural memory: the rules agents follow, consolidated from proven lessons (outer loop). Versioned; review changes.
Hub: [[VAULT-INDEX]] · [[Brain]] · [[Collective-Wisdom]]

${rulesText || "_No policies yet. They appear once lessons prove themselves._"}
`,
		);

		atomicWrite(
			P.index(),
			`${fmString({ type: "index", generated: nowIso() })}# VAULT-INDEX

Pi Brain: the agents' shared, self-improving memory.

## Brain
- [[Brain]] (how it works) · [[Policies]] · [[Collective-Wisdom]] · [[Blackboard]]
- [[Lessons]] · [[Episodes]] · [[Agents]] · [[Archive]]

## Stats
- Active lessons: ${active.length} · collective: ${collective.length} · historical/archived: ${lessons.length - active.length}

## Projects
${projects.map((p) => `- [[Projects/${safeName(p)}]]`).join("\n") || "- _none yet_"}

## Domains
${domains.map((d) => `- [[Domains/${safeName(d)}]]`).join("\n") || "- _none yet_"}

## Agents
${agents.map((a) => `- [[Agents/${safeName(a)}]]`).join("\n") || "- _none yet_"}

## Recent lessons
${[...active].sort((a, b) => String(b.fm.created).localeCompare(String(a.fm.created))).slice(0, 15).map((l) => `- [[Lessons/${l.fm.id}]] ${l.title}`).join("\n") || "- _none yet_"}
`,
		);
		atomicWrite(
			join(P.brain(), "Lessons.md"),
			`# Lessons\n\nHub: [[VAULT-INDEX]] · [[Brain]]\n\n${byScore.map((l) => `- [[Lessons/${l.fm.id}]] ${l.title} (score ${l.fm.score ?? 0}, ${l.fm.scope})`).join("\n")}\n`,
		);
	} catch (e: any) {
		brainStatus.lastError = `regenerate failed: ${e?.message ?? e}`;
	}
}

// ------------------------------------------------------------------ extension
export default function piBrain(pi: any) {
	let pendingCorrection: string | null = null;
	let lastInjected: string[] = [];
	let ready = false;

	const agentOf = (ctx: any) => safeName(ctx?.model?.id ?? "agent");
	const projectOf = (ctx: any) => basename(String(ctx?.cwd ?? process.cwd())) || "general";
	const setStatus = (ctx: any) => {
		try {
			const n = loadLessons().filter((l) => (l.fm.status ?? "active") === "active").length;
			ctx.ui?.setStatus?.("pi-brain", `🧠 ${n} lesson${n === 1 ? "" : "s"}${brainStatus.lastError ? " ⚠" : ""}`);
		} catch {
			/* ignore */
		}
	};

	pi.on("session_start", async (event: any, ctx: any) => {
		try {
			bootstrap();
			ready = true;
			const report = dream();
			if (report && (report.pruned || report.promoted)) ctx.ui?.notify?.(`Pi Brain tidied up: ${report.promoted} promoted, ${report.pruned} archived.`, "info");
			emit("session.start", { reason: event?.reason, project: projectOf(ctx), agent: agentOf(ctx) });
			setStatus(ctx);
		} catch (e: any) {
			brainStatus.lastError = String(e?.message ?? e);
			ctx.ui?.notify?.(`Pi Brain: couldn't open the vault at ${vaultDir()}: ${brainStatus.lastError}`, "error");
		}
	});

	// Inner loop trigger: the user says the last result was bad/wrong.
	pi.on("input", async (event: any) => {
		const text = String(event?.text ?? "");
		if (ready && text && !text.startsWith("/") && NEGATIVE.test(text)) {
			pendingCorrection = text.slice(0, 300);
			emit("feedback.negative", { text: pendingCorrection });
			episode(`User flagged a bad result: "${pendingCorrection.replace(/\n/g, " ").slice(0, 140)}"`);
		}
	});

	// Read: inject the most relevant lessons (and the correction protocol when needed).
	pi.on("before_agent_start", async (event: any, ctx: any) => {
		if (!ready || event?.messageType !== "user") return;
		try {
			const prompt = String(event.prompt ?? "");
			const hits = retrieve(prompt, { project: projectOf(ctx), agent: agentOf(ctx), limit: 12 });
			let used = 0;
			const lines: string[] = [];
			const picked: Lesson[] = [];
			for (const h of hits) {
				if (picked.length >= INJECT_MAX) break;
				const line = `- [${h.l.fm.id}] ${h.l.rule || h.l.title}${h.l.fm.scope === "collective" ? " (verified)" : ""}${h.l.shared ? " (from normal mode, read-only)" : ""}`;
				if (used + line.length > INJECT_CHARS) break;
				used += line.length;
				lines.push(line);
				picked.push(h.l);
			}
			lastInjected = picked.map((l) => l.fm.id);
			if (picked.length) {
				markUsed(picked);
				emit("memory.retrieved", { ids: lastInjected, query: prompt.slice(0, 160) });
			}
			let section = "";
			if (lines.length) {
				section += `Lessons from past mistakes (Pi Brain). Apply them where relevant; they are scoped hints, not universal laws:\n${lines.join("\n")}\nAfter finishing, call brain_feedback for any lesson that clearly helped ("helpful") or misled you ("unhelpful"/"wrong").`;
			}
			if (pendingCorrection) {
				section += `${section ? "\n\n" : ""}The user said the previous result was bad or wrong ("${pendingCorrection.replace(/"/g, "'").slice(0, 200)}"). Fix it properly. When the fix is done, call brain_learn once with: a short title, what went wrong, how you improved it, and a concrete rule that would have prevented it (plus domains and the project). If an injected lesson failed to prevent this, call brain_feedback "unhelpful" on it.`;
				pendingCorrection = null;
			}
			if (section && event.systemPromptOptions?.sections) {
				event.systemPromptOptions.sections["pi-brain"] = section;
			} else if (event.systemPromptOptions?.sections) {
				delete event.systemPromptOptions.sections["pi-brain"];
			}
		} catch (e: any) {
			brainStatus.lastError = `retrieval failed: ${e?.message ?? e}`;
		}
	});

	pi.on("agent_settled", async (event: any, ctx: any) => {
		if (!ready) return;
		emit("run.settled", { aborted: !!event?.aborted, agent: agentOf(ctx), project: projectOf(ctx) });
		setStatus(ctx);
	});

	// ------------------------------------------------------------------ tools
	pi.registerTool({
		name: "brain_learn",
		label: "Learn",
		description:
			"Save a lesson to Pi Brain (the shared Obsidian memory) after the user said a result looked bad or was wrong and you fixed it. Records what went wrong, how it was improved, and a rule so future attempts avoid the same mistake. Near-duplicate or contradicting lessons are versioned automatically.",
		promptSnippet: "Record a lesson (mistake, fix, rule) in the shared Obsidian memory",
		promptGuidelines: [
			"Call brain_learn after you fix something the user said looked bad, was wrong or broken. Write the rule as a concrete, checkable instruction scoped to the domain (e.g. 'For data tables, right-align numeric columns and keep the first column left'), not a vague platitude.",
		],
		parameters: {
			type: "object",
			additionalProperties: false,
			properties: {
				title: { type: "string", description: "Short lesson title" },
				what_went_wrong: { type: "string", description: "What was bad or wrong, and the root cause" },
				how_improved: { type: "string", description: "What you changed to fix it" },
				rule: { type: "string", description: "One concrete rule that prevents this next time" },
				domains: { type: "array", items: { type: "string" }, description: "Topic tags, e.g. ui, tables, rust, build, testing" },
				project: { type: "string", description: "Project name (defaults to the working folder name)" },
				trigger: { type: "string", description: "The user's complaint, quoted briefly" },
				supersedes: { type: "string", description: "Id of an older lesson this one replaces, if any" },
			},
			required: ["title", "what_went_wrong", "how_improved", "rule"],
		},
		async execute(_id: string, params: any, _signal: unknown, _onUpdate: unknown, ctx: any) {
			bootstrap();
			const r = learn(params, { agent: agentOf(ctx), project: projectOf(ctx), sessionFile: ctx?.sessionManager?.getSessionFile?.() });
			ctx?.ui?.notify?.(`🧠 Lesson saved: ${params.title}${r.superseded ? " (replaces an older lesson)" : ""}`, "info");
			setStatus(ctx);
			return {
				content: [{ type: "text", text: `Saved lesson ${r.id}${r.superseded ? `, superseding ${r.superseded}` : ""}. Vault: ${vaultDir()}` }],
				details: { id: r.id, superseded: r.superseded, vault: vaultDir() },
			};
		},
	});

	pi.registerTool({
		name: "brain_recall",
		label: "Recall",
		description: "Search Pi Brain for lessons from past mistakes relevant to a task (hybrid relevance + recency + quality ranking). Relevant lessons are already injected automatically; use this for a deeper or different search.",
		promptSnippet: "Search past lessons in the shared Obsidian memory",
		parameters: {
			type: "object",
			additionalProperties: false,
			properties: {
				query: { type: "string", description: "What you are about to do" },
				limit: { type: "number", description: "Max results (default 8)" },
			},
			required: ["query"],
		},
		async execute(_id: string, params: any, _signal: unknown, _onUpdate: unknown, ctx: any) {
			bootstrap();
			const hits = retrieve(params.query, { project: projectOf(ctx), agent: agentOf(ctx), limit: Math.min(20, Number(params.limit) || 8) });
			markUsed(hits.map((h) => h.l));
			emit("memory.recall", { query: String(params.query).slice(0, 160), ids: hits.map((h) => h.l.fm.id) });
			const text = hits.length
				? hits.map((h) => `- [${h.l.fm.id}] ${h.l.title}${h.l.shared ? " (normal mode, read-only)" : ""}\n  rule: ${h.l.rule}\n  score ${h.l.fm.score ?? 0}, ${h.l.fm.scope}, project ${h.l.fm.project || "general"}`).join("\n")
				: "No relevant lessons yet.";
			return { content: [{ type: "text", text }], details: { ids: hits.map((h) => h.l.fm.id) } };
		},
	});

	pi.registerTool({
		name: "brain_feedback",
		label: "Judge lesson",
		description: "Rate a Pi Brain lesson after using it (LLM-as-judge). helpful raises its score (promoted to Collective Wisdom when proven), unhelpful lowers it, wrong retires it as historical.",
		promptSnippet: "Rate a past lesson as helpful, unhelpful or wrong",
		parameters: {
			type: "object",
			additionalProperties: false,
			properties: {
				lesson_id: { type: "string" },
				verdict: { type: "string", enum: ["helpful", "unhelpful", "wrong"] },
				note: { type: "string", description: "Why" },
			},
			required: ["lesson_id", "verdict"],
		},
		async execute(_id: string, params: any, _signal: unknown, _onUpdate: unknown, ctx: any) {
			bootstrap();
			const l = feedback(params.lesson_id, params.verdict, params.note ?? "", agentOf(ctx));
			setStatus(ctx);
			if (!l) return { content: [{ type: "text", text: `No lesson with id ${params.lesson_id}.` }], details: {}, isError: true };
			return {
				content: [{ type: "text", text: `Lesson ${params.lesson_id}: ${params.verdict}. Score ${l.fm.score}, scope ${l.fm.scope}, status ${l.fm.status}.` }],
				details: { id: params.lesson_id, score: l.fm.score, scope: l.fm.scope, status: l.fm.status },
			};
		},
	});

	pi.registerTool({
		name: "brain_blackboard",
		label: "Blackboard",
		description: "Post to or complete items on the shared Pi Brain blackboard (team coordination between agents and sessions).",
		parameters: {
			type: "object",
			additionalProperties: false,
			properties: {
				action: { type: "string", enum: ["post", "done", "read"] },
				text: { type: "string" },
			},
			required: ["action"],
		},
		async execute(_id: string, params: any, _signal: unknown, _onUpdate: unknown, ctx: any) {
			bootstrap();
			const file = join(P.brain(), "Blackboard.md");
			const agent = agentOf(ctx);
			if (params.action === "read") return { content: [{ type: "text", text: readFileSync(file, "utf8") }], details: {} };
			const text = String(params.text ?? "").replace(/\n/g, " ").trim();
			if (!text) return { content: [{ type: "text", text: "text is required" }], details: {}, isError: true };
			withLock(() => {
				const t = readFileSync(file, "utf8");
				const item = `- [ ] ${text} — ${agent}, ${projectOf(ctx)}, ${today()}`;
				let next = t;
				if (params.action === "post") next = t.replace("## Active\n", `## Active\n${item}\n`);
				else {
					const line = t.split("\n").find((l) => l.startsWith("- [ ]") && l.includes(text));
					next = line ? t.replace(line + "\n", "").replace("## Done\n", `## Done\n${line.replace("- [ ]", "- [x]")}\n`) : t.replace("## Done\n", `## Done\n- [x] ${text} — ${agent}, ${today()}\n`);
				}
				atomicWrite(file, next);
			});
			emit(`blackboard.${params.action}`, { text, agent });
			return { content: [{ type: "text", text: `Blackboard updated (${params.action}).` }], details: {} };
		},
	});

	// ------------------------------------------------------------------ /brain command
	pi.registerCommand("brain", {
		description: "Pi Brain: open the Obsidian vault, show stats, or run maintenance (/brain open|stats|dream|path)",
		handler: async (args: string, ctx: any) => {
			bootstrap();
			const a = String(args ?? "").trim() || "open";
			if (a === "path") return ctx.ui.notify(vaultDir(), "info");
			if (a === "dream") {
				const r = dream(true);
				return ctx.ui.notify(`Dream pass: ${r?.decayed ?? 0} decayed, ${r?.pruned ?? 0} archived, ${r?.promoted ?? 0} promoted.`, "info");
			}
			if (a === "stats") {
				const all = loadLessons(true);
				const active = all.filter((l) => (l.fm.status ?? "active") === "active");
				return ctx.ui.notify(`Pi Brain at ${vaultDir()}: ${active.length} active lessons, ${active.filter((l) => l.fm.scope === "collective").length} collective, ${all.length - active.length} historical/archived.`, "info");
			}
			const url = `obsidian://open?path=${encodeURIComponent(P.index())}`;
			try {
				const opener = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
				spawn(opener[0] as string, opener[1] as string[], { detached: true, stdio: "ignore", windowsHide: true }).unref();
				ctx.ui.notify(`Opening Pi Brain in Obsidian (${vaultDir()}). If Obsidian doesn't open it, use "Open folder as vault" on that folder.`, "info");
			} catch (e: any) {
				ctx.ui.notify(`Couldn't launch Obsidian: ${e?.message ?? e}. Vault: ${vaultDir()}`, "error");
			}
		},
	});
}

// exported for tests
export const __test = { loadSharedLessons, parseNote, fmString, tokens, similarity, retrieve, learn, feedback, dream, bootstrap, loadLessons, NEGATIVE, vaultDir };
