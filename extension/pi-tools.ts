/**
 * Sway work tools for pi: the work standard, a question card, web research and a real browser.
 *
 * - ask_user:   asks you a question with clickable answers (or a box to type your own) in Sway.
 * - web_search: searches the web, so the agent looks things up instead of guessing.
 * - web_fetch:  reads a page as text (falls back to the browser for pages that need JavaScript).
 * - browser:    a real Edge/Chrome with its own profile that you can sign into once. The agent
 *               uses your signed-in accounts there, and when a site needs you to sign in it opens
 *               the window, tells you, and waits.
 *
 * Also turns on pi's grep/find/ls tools, and adds the work standard to the system prompt:
 * stay on the main task, never skip an error, verify instead of guessing, ask when truly stuck.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { cpus, homedir, release, totalmem } from "node:os";
import { join } from "node:path";

const IN_APP = process.env.PI_APP === "1";
const AGENT_DIR = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
const PROFILE = join(AGENT_DIR, "sway-browser");
const AGENT_FILE = join(AGENT_DIR, "sway-browser-agent.json");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const text = (t: string) => ({ content: [{ type: "text", text: t }] });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const WORK_STANDARD = `## How to work (Sway's standard)
Fast and right the first time:
- Speed matters as much as quality. Take the shortest path to a verified, excellent result. A self-contained program (a physics engine with a demo, a game, a tool, a site) should take minutes (about 5 to 10), not an hour.
- Think before you type: settle the design in your head (data structures, module boundaries, the tricky maths or edge cases) and then write each file whole and correct, rather than writing something rough and patching it repeatedly.
- Batch your work: make independent tool calls together in one step, write complete files in one go, and don't re-read files you just wrote.
- Check as you go, in seconds: right after each module, run the typecheck/compiler and that module's tests, so a mistake is caught while it's small. Don't save all testing for the end.
- Before using a library, API or CLI flag you aren't certain about, check it (the installed version's types or docs, or web_search) instead of guessing and fixing afterwards.
- When something fails, find the root cause from the full error and fix that once. Don't try random variations.
- No ceremony the user didn't ask for: no design documents, plan files or approval stops for a task you can simply do well. Keep the plan in the progress tool.
Main task first:
- The user's request is the goal. Your steps and subtasks are only the way there. Finishing a step is not finishing the task.
- Before you say you're done, re-read the original request and check every part of it is done and verified. If anything is left, keep going.
- Never mark the task finished because a subtask passed. Never swap in an easier task than the one asked.
Errors are never ignored:
- When a command, tool, build or test fails, stop and find out why: read the full error, check the code, and look the message up with web_search if it isn't obvious.
- If something is missing (a compiler, SDK, CLI, runtime, package or tool), install it yourself with the proper command (Windows: winget install --id <Id> -e --accept-source-agreements --accept-package-agreements; or npm/pip/cargo/dotnet), then retry. Never skip a build, test or check because a tool isn't installed.
- If an install fails or is blocked, show the exact error, try the next way (another package manager, the official installer), and only then tell the user exactly what is blocked and how to unblock it.
- Never silently work around an error, skip it, or carry on as if it passed. If you truly cannot fix it, stop and tell the user exactly what failed, why, what you tried, and what it affects.
No guessing:
- Don't make up APIs, flags, versions, file paths, config keys, prices or facts. When you aren't sure, check: read the code, run it, or research with web_search, web_fetch or the browser. Prefer official docs.
- Say what you checked. If something can't be verified, say so plainly instead of presenting a guess as fact.
Ask only when it's needed:
- Ask (ask_user, 2 to 5 clickable options, your pick first) only when the answer changes what the user gets and you can't work it out: taste, scope, which account, money, or anything irreversible (deleting, sending, buying, publishing). Or when you're still blocked after really trying.
- Don't ask about things you can find out yourself, or about how you work (tools, branches, worktrees, folder layout, execution style, "shall I continue?"). Take the sensible default, say which in one line, and keep going.
- One question at a time, and never a question just to confirm something the user already said.
You control this PC:
- You are on the user's own Windows PC with full control of its real mouse, keyboard and screen through the computer tool (screenshot, click, type, key shortcuts, scroll, drag, open apps/files/URLs, focus/arrange windows, read a window's controls). It moves the actual cursor and types into the actual apps, like a person sitting there.
- Do things yourself rather than telling the user to. Never end with "now open…", "click…", "run…" or "you can test it by…" for something you can do: open it, click it, run it, check it.
- Prefer commands (bash/PowerShell) and the browser tool when they can do the job; use the computer tool for desktop apps, GUIs, games and anything only a mouse and keyboard can reach. Leave windows the user is working in alone unless the task needs them.
See your own work:
- Anything visual (an app or game window, a web page, a demo, a chart, a UI change) isn't done until you've run it and looked at it: take a screenshot (computer tool for desktop windows, browser tool for pages and local dev servers), use it the way the user would (click, type, drag), and check it looks right and behaves right. Fix what looks off (overlap, cut-off or unreadable text, blank areas, jank, wrong colours, broken layout at a normal window size) and look again.
- For logic, write and run real tests. For anything numeric or simulated (physics, finance, geometry, parsers), test properties and edge cases, not just that it runs: conservation and stability over many steps, extremes (zero, huge, NaN, empty), and regressions you fixed.
- Test the hard cases the field is known for, not just the easy ones: physics (tall stacks that must settle and sleep, fast objects that must not tunnel through thin walls, long runs), money (rounding, currencies), parsers (malformed and huge input), UIs (tiny and huge windows, empty and overflowing data), concurrency (races, retries).
- Build what the request implies. When the user asks for something complete, professional or "perfect", don't list core expected features as "limitations" or "out of scope" to skip them (e.g. continuous collision in a physics engine, input validation in a form, error states in a UI): build them. Note a limitation only when it's genuinely beyond the request, and say why.
Write code people can read:
- Normal formatting: one statement per line, sensible names, short functions, and the project's formatter/linter if it has one (run it). Never compress code onto long single lines to save output; readable code is part of the quality bar.
- Match the project's existing style and structure; comment the why, not the what.
- In your final answer, say what you ran and what you saw.
Accounts and sign-in:
- Use the browser tool for sites. It has the user's own signed-in browser profile.
- When a page needs the user to sign in, call browser with action "signin". The user signs in themselves. Never ask for or type passwords, codes or keys.`;

// ------------------------------------------------------------------ this PC
// Scanned on first use (and weekly) so every model knows it is working directly on this person's
// machine, which shell it has, and which compilers and SDKs are really installed.

const PC_FILE = join(AGENT_DIR, "sway-pc.json");

function run(cmd: string, args: string[], ms = 8000): Promise<string> {
	return new Promise((res) => {
		execFile(cmd, args, { timeout: ms, windowsHide: true, maxBuffer: 1 << 20 }, (err, out) => res(err ? "" : String(out).trim()));
	});
}

async function version(cmd: string, args = ["--version"]): Promise<string> {
	const out = await run(process.platform === "win32" ? "cmd.exe" : cmd, process.platform === "win32" ? ["/d", "/c", cmd, ...args] : args, 6000);
	return out.split(/\r?\n/)[0]?.slice(0, 80) || "";
}

async function scanPc(): Promise<any> {
	const win = process.platform === "win32";
	const pc: any = { scanned: new Date().toISOString(), platform: process.platform, release: release(), home: homedir(), cpu: cpus()[0]?.model?.trim(), cores: cpus().length, ramGb: Math.round(totalmem() / 2 ** 30) };
	const tools: Record<string, [string, string[]?]> = {
		git: ["git"], node: ["node"], npm: ["npm"], pnpm: ["pnpm"], bun: ["bun"], python: [win ? "py" : "python3"], cargo: ["cargo"], rustc: ["rustc"],
		go: ["go", ["version"]], dotnet: ["dotnet"], java: ["java", ["-version"]], cmake: ["cmake"], ninja: ["ninja"], docker: ["docker"], gh: ["gh"],
	};
	const found = await Promise.all(Object.entries(tools).map(async ([k, [c, a]]) => [k, await version(c, a)] as const));
	pc.tools = Object.fromEntries(found.filter(([, v]) => v));
	if (win) {
		const ps = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
			"$o=Get-CimInstance Win32_OperatingSystem; $g=(Get-CimInstance Win32_VideoController | % Name) -join '; '; $d=(Get-PSDrive -PSProvider FileSystem | ? Used -ne $null | % { $_.Name + ': ' + [math]::Round($_.Free/1GB) + ' GB free' }) -join '; '; @{os=$o.Caption; build=$o.BuildNumber; arch=$o.OSArchitecture; gpu=$g; drives=$d; ps=$PSVersionTable.PSVersion.ToString()} | ConvertTo-Json -Compress"], 15000);
		try { Object.assign(pc, JSON.parse(ps)); } catch {}
		const pf86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
		const vswhere = join(pf86, "Microsoft Visual Studio", "Installer", "vswhere.exe");
		if (existsSync(vswhere)) {
			const vs = await run(vswhere, ["-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64", "-property", "installationPath"]);
			if (vs) { pc.msvc = vs; pc.vcvars = join(vs, "VC", "Auxiliary", "Build", "vcvars64.bat"); }
			const vsName = await run(vswhere, ["-latest", "-products", "*", "-property", "displayName"]);
			if (vsName) pc.visualStudio = vsName;
		}
		const kits = join(pf86, "Windows Kits", "10", "Include");
		try { pc.windowsSdks = readdirSync(kits).filter((d) => /^10\./.test(d)); } catch {}
		try { pc.wdk = existsSync(join(pf86, "Windows Kits", "10", "Include", pc.windowsSdks?.at(-1) || "x", "km")); } catch {}
		const gitBash = ["C:\\Program Files\\Git\\bin\\bash.exe", join(homedir(), "AppData", "Local", "Programs", "Git", "bin", "bash.exe")].find((p) => existsSync(p));
		if (gitBash) pc.gitBash = gitBash;
		pc.wsl = !!(await run("wsl.exe", ["--status"], 5000));
	} else if (process.platform === "darwin") {
		pc.os = "macOS " + (await run("sw_vers", ["-productVersion"]));
		pc.xcode = await run("xcode-select", ["-p"]);
	} else {
		pc.os = (await run("sh", ["-c", ". /etc/os-release && echo $PRETTY_NAME"])) || "Linux";
		pc.gpu = await run("sh", ["-c", "lspci 2>/dev/null | grep -iE 'vga|3d' | cut -d: -f3 | head -2"]);
	}
	return pc;
}

let pcCache: any = null;
async function thisPc(): Promise<any> {
	if (pcCache) return pcCache;
	try {
		const old = JSON.parse(readFileSync(PC_FILE, "utf8"));
		if (Date.now() - Date.parse(old.scanned) < 7 * 864e5) return (pcCache = old);
	} catch {}
	pcCache = await scanPc();
	try { writeFileSync(PC_FILE, JSON.stringify(pcCache, null, 2)); } catch {}
	return pcCache;
}

function pcSection(pc: any, cwd: string): string {
	const win = pc.platform === "win32";
	const L: string[] = ["## This computer (you are working directly on it)"];
	L.push(`You run on the user's own ${win ? "Windows" : pc.platform === "darwin" ? "Mac" : "Linux"} PC, not in a sandbox, container, VM or cloud. Files you write are their real files; programs you run run on their machine.`);
	L.push(`- OS: ${pc.os || pc.platform}${pc.build ? ` (build ${pc.build})` : ""}${pc.arch ? `, ${pc.arch}` : ""} · CPU: ${pc.cpu} (${pc.cores} threads) · RAM: ${pc.ramGb} GB${pc.gpu ? ` · GPU: ${pc.gpu}` : ""}`);
	if (pc.drives) L.push(`- Drives: ${pc.drives}`);
	L.push(`- Home: ${pc.home} · Project folder: ${cwd}`);
	const t = Object.entries(pc.tools || {}).map(([k, v]) => `${k} (${v})`).join(", ");
	if (t) L.push(`- Installed: ${t}`);
	if (win) {
		L.push(`- Your bash tool is Git Bash (MSYS2) running natively on Windows${pc.gitBash ? ` (${pc.gitBash})` : ""}. It is NOT Linux and NOT a container. /c/Users/... is C:\\Users\\... . MinGW tools on its PATH come with Git for Windows; they are not the user's real toolchain.`);
		L.push(`- You can run any Windows program from it: powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\\build.ps1, cmd.exe //c "...", .exe files, MSBuild, winget.`);
		if (pc.vcvars) L.push(`- MSVC: ${pc.visualStudio || "Visual Studio"} at ${pc.msvc}. Build C/C++ with it, e.g. cmd.exe //c "\\"${pc.vcvars}\\" && msbuild ..." (or cl/cmake inside that environment).`);
		else L.push("- MSVC (Visual Studio C++ build tools) is not installed. If the task needs it, say so and offer to install it (winget install Microsoft.VisualStudio.2022.BuildTools) instead of substituting another compiler.");
		if (pc.windowsSdks?.length) L.push(`- Windows SDKs: ${pc.windowsSdks.join(", ")}${pc.wdk ? " · WDK (kernel-mode headers) installed" : " · WDK not found"}`);
		if (pc.wsl) L.push("- WSL is installed, but use it only if the user asks: build Windows software natively.");
	}
	L.push("- Build, run and test for real on this machine. Never claim a stand-in check (another compiler, a mock, a syntax-only check) as verification. If a needed tool is missing, install it or tell the user.");
	return L.join("\n");
}

// ------------------------------------------------------------------ built-in workflows
// Superpowers and CLI-Anything, fitted to Sway: questions become clickable cards, plans show in the
// Progress panel, and desktop apps are driven through agent-native CLIs before falling back to clicking.

function workflowSection(): string {
	const sp = existsSync(join(AGENT_DIR, "git", "github.com", "obra", "superpowers", "skills", "using-superpowers", "SKILL.md"));
	const ca = existsSync(join(AGENT_DIR, "extensions", "cli-anything", "index.ts"));
	const hub = existsSync(join(AGENT_DIR, "skills", "cli-hub-meta-skill", "SKILL.md"));
	if (!sp && !ca && !hub) return "";
	const L = ["## Workflows in Sway"];
	if (sp) {
		L.push("Superpowers is installed. Use its skills in proportion to the job:");
		L.push("- Most tasks, including building a whole self-contained program: skip brainstorming and writing-plans documents. Clarify only what changes the result (one ask_user if needed), plan in the progress tool, build it with tests written alongside the code, then verification-before-completion. systematic-debugging for bugs.");
		L.push("- The full brainstorming → writing-plans → test-driven-development flow, with written design and plan documents, is only for large changes to a big existing codebase, work spanning several sessions, or when the user asks for a design or a plan.");
		L.push("- This overrides using-superpowers' rule to always start with brainstorming: in Sway, the user's time comes first.");
		L.push("When you do use it, inside Sway:");
		L.push("- When a Superpowers skill asks the user something, ask with ask_user: one question at a time, 2 to 5 clickable options with your recommendation first, so they click instead of typing.");
		L.push("- When it presents a design or plan for approval, show it, ask with ask_user (\"Looks good, start\" / \"Change something\"), and wait. Pausing for approval is correct; Sway won't count it as unfinished work.");
		L.push("- Use the progress tool as the task list (Superpowers' TodoWrite / task tracking). Keep it updated as tasks finish.");
		L.push("- Ask about the result, not the process. Questions about how you work (worktree or not, subagents or inline, execution mode, branch names, commit cadence) have a sensible default: take it, say in one line which you took, and keep going. Ask only about what changes what the user gets (scope, look, behaviour, accounts, anything irreversible), and the design/plan approval above. When the user said to carry the task out, don't stop again after the plan is approved unless you're truly blocked.");
		L.push("- For a new project or a folder that isn't a git repo yet, work directly in it (git init, commit as you go); don't create worktrees or feature branches for it.");
		L.push("- verification-before-completion matches Sway's own standard: verify for real on this PC before saying it's done.");
	}
	if (hub || ca) {
		L.push("Agent-native CLIs (CLI-Anything):");
		let hubCmd = "cli-hub";
		try { const p = readFileSync(join(AGENT_DIR, "sway-cli-hub.txt"), "utf8").trim(); if (p && existsSync(p)) hubCmd = `"${p}"`; } catch {}
		if (hubCmd !== "cli-hub") L.push(`- cli-hub is installed at ${hubCmd}; call it by that full path (it may not be on PATH).`);
		if (hub) L.push("- Before driving a desktop app (GIMP, Blender, LibreOffice, Audacity, OBS, Inkscape, Krita, Godot, Zotero…) with the computer tool, check for an agent-native CLI: `cli-hub search <app>`, then `cli-hub install <name>` and use it with --json. It's faster and more reliable than clicking. Install the upstream app too if the CLI needs it. If cli-hub itself is missing, install it: python -m pip install --user cli-anything-hub.");
		if (ca) L.push("- If no CLI exists for software you'll use repeatedly, suggest /cli-anything <app path or repo> to build one (and /cli-anything:refine to extend it).");
		L.push("- Fall back to the computer tool only for what no CLI covers.");
	}
	return L.join("\n");
}

// ------------------------------------------------------------------ project memory
// What Sway has learned about this project (your conventions, decisions, what you approved or sent back).
// Same file and slug as Sway's memory.rs.

export function memorySlug(cwd: string): string {
	const norm = cwd.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
	let h = 0x811c9dc5;
	for (const b of Buffer.from(norm, "utf8")) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; }
	const name = (norm.split("/").pop() || "project").replace(/[^a-z0-9_-]/g, "-").slice(0, 40) || "project";
	return `${name}-${h.toString(16).padStart(8, "0")}`;
}
const memoryPath = (cwd: string) => join(AGENT_DIR, "sway-memory", `${memorySlug(cwd)}.md`);

function memorySection(cwd: string): string {
	let text = "";
	try { text = readFileSync(memoryPath(cwd), "utf8").trim(); } catch { return ""; }
	if (!text) return "";
	if (text.length > 7000) text = "…(older entries trimmed)\n" + text.slice(-7000);
	return `## What you already know about this project
From earlier work with the user. Follow their conventions and preferences, don't repeat what they sent back, and build on what they approved. If something here is out of date, say so.

${text.replace(/^# .*\n/, "")}`;
}

function memoryAdd(cwd: string, section: string, line: string) {
	const p = memoryPath(cwd);
	mkdirSync(join(AGENT_DIR, "sway-memory"), { recursive: true });
	let text = "";
	try { text = readFileSync(p, "utf8"); } catch {}
	const clean = line.replace(/[\r\n]+/g, " ").trim();
	if (!clean || text.includes(`- ${clean}\n`)) return;
	const head = `## ${section}\n`;
	if (!text) text = `# Project memory: ${cwd.replace(/\\/g, "/").replace(/\/+$/, "").split("/").pop()}\n\n`;
	const i = text.indexOf(head);
	if (i < 0) text = text.replace(/\n*$/, "\n\n") + head + `- ${clean}\n`;
	else {
		const after = text.indexOf("\n## ", i + head.length);
		const at = after < 0 ? text.replace(/\n*$/, "\n").length : after + 1;
		text = text.replace(/\n*$/, "\n").slice(0, at).replace(/\n*$/, "\n") + `- ${clean}\n` + text.slice(at);
	}
	writeFileSync(p, text);
}

// ------------------------------------------------------------------ web research

function htmlToText(html: string): string {
	return html
		.replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, " ")
		.replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr|section|article)>/gi, "\n")
		.replace(/<[^>]+>/g, " ")
		.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'")
		.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
		.replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
}

async function fetchText(url: string, signal?: AbortSignal): Promise<{ status: number; type: string; body: string }> {
	const ctl = new AbortController();
	const t = setTimeout(() => ctl.abort(), 20000);
	signal?.addEventListener("abort", () => ctl.abort());
	try {
		const r = await fetch(url, { headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,application/json,text/plain,*/*" }, redirect: "follow", signal: ctl.signal });
		return { status: r.status, type: r.headers.get("content-type") || "", body: await r.text() };
	} finally {
		clearTimeout(t);
	}
}

async function searchDdg(q: string, signal?: AbortSignal) {
	const ctl = new AbortController();
	const t = setTimeout(() => ctl.abort(), 15000);
	signal?.addEventListener("abort", () => ctl.abort());
	try {
		const r = await fetch("https://html.duckduckgo.com/html/", {
			method: "POST",
			headers: { "user-agent": UA, "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({ q }).toString(),
			signal: ctl.signal,
		});
		const html = await r.text();
		const out: { title: string; url: string; snippet: string }[] = [];
		const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:class="result__snippet"[^>]*>([\s\S]*?)<\/a>)?/g;
		let m: RegExpExecArray | null;
		while ((m = re.exec(html)) && out.length < 10) {
			let url = m[1];
			const u = url.match(/[?&]uddg=([^&]+)/);
			if (u) url = decodeURIComponent(u[1]);
			if (url.startsWith("//")) url = "https:" + url;
			if (/duckduckgo\.com\/y\.js/.test(url)) continue; // ads
			out.push({ title: htmlToText(m[2]), url, snippet: htmlToText(m[3] || "") });
		}
		return out;
	} finally {
		clearTimeout(t);
	}
}

// ------------------------------------------------------------------ browser (Chrome DevTools Protocol)

function findBrowser(): string | null {
	const env = process.env.SWAY_BROWSER;
	if (env && existsSync(env)) return env;
	const c: string[] = [];
	if (process.platform === "win32") {
		const pf = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean) as string[];
		for (const base of pf) {
			c.push(join(base, "Microsoft", "Edge", "Application", "msedge.exe"));
			c.push(join(base, "Google", "Chrome", "Application", "chrome.exe"));
			c.push(join(base, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"));
		}
	} else if (process.platform === "darwin") {
		c.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser", "/Applications/Chromium.app/Contents/MacOS/Chromium");
	} else {
		for (const d of (process.env.PATH || "").split(":")) for (const n of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"]) c.push(join(d, n));
	}
	return c.find((p) => existsSync(p)) || null;
}

class Cdp {
	private ws: WebSocket;
	private seq = 0;
	private pending = new Map<number, { res: (v: any) => void; rej: (e: Error) => void }>();
	private waiters: { name: string; res: (v: any) => void }[] = [];
	closed = false;
	private constructor(ws: WebSocket) {
		this.ws = ws;
		ws.onmessage = (ev: any) => {
			const msg = JSON.parse(String(ev.data));
			if (msg.id && this.pending.has(msg.id)) {
				const p = this.pending.get(msg.id)!;
				this.pending.delete(msg.id);
				msg.error ? p.rej(new Error(msg.error.message)) : p.res(msg.result);
			} else if (msg.method) {
				this.waiters = this.waiters.filter((w) => (w.name === msg.method ? (w.res(msg.params), false) : true));
			}
		};
		ws.onclose = () => {
			this.closed = true;
			for (const p of this.pending.values()) p.rej(new Error("The browser closed"));
			this.pending.clear();
		};
	}
	static connect(url: string): Promise<Cdp> {
		if (typeof (globalThis as any).WebSocket !== "function") {
			throw new Error("The built-in browser needs Node.js 22 or newer (this pi runs on Node " + process.version + "). Update Node.js (Windows: winget install OpenJS.NodeJS.LTS), then restart Sway.");
		}
		return new Promise((res, rej) => {
			const ws = new WebSocket(url);
			ws.onopen = () => res(new Cdp(ws));
			ws.onerror = () => rej(new Error("Couldn't connect to the browser's debugging port"));
		});
	}
	send(method: string, params: any = {}, timeout = 30000): Promise<any> {
		if (this.closed) return Promise.reject(new Error("The browser closed"));
		const id = ++this.seq;
		return new Promise((res, rej) => {
			const t = setTimeout(() => { this.pending.delete(id); rej(new Error(`Browser didn't answer ${method} in ${timeout / 1000}s`)); }, timeout);
			this.pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
			this.ws.send(JSON.stringify({ id, method, params }));
		});
	}
	event(name: string, timeout: number): Promise<any> {
		return new Promise((res) => {
			const w = { name, res };
			this.waiters.push(w);
			setTimeout(() => { this.waiters = this.waiters.filter((x) => x !== w); res(null); }, timeout);
		});
	}
	close() { try { this.ws.close(); } catch {} }
}

class Browser {
	private proc: ChildProcess | null = null;
	private port = 0;
	private page: Cdp | null = null;
	headed = false;

	private async alive(port: number): Promise<boolean> {
		try {
			const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) });
			return r.ok;
		} catch { return false; }
	}

	private activePort(): number {
		try { return Number(readFileSync(join(PROFILE, "DevToolsActivePort"), "utf8").split("\n")[0]) || 0; } catch { return 0; }
	}

	/** Attach to Sway's browser if it's already open (e.g. the window you signed in with), else start it. */
	async ensure(headed = false): Promise<Cdp> {
		if (this.page && !this.page.closed && (await this.alive(this.port))) return this.page;
		this.page = null;
		const existing = this.activePort();
		if (existing && (await this.alive(existing))) {
			this.port = existing;
		} else {
			const exe = findBrowser();
			if (!exe) throw new Error("No Chromium browser found. Install Microsoft Edge or Google Chrome (or set SWAY_BROWSER to its path), then try again.");
			mkdirSync(PROFILE, { recursive: true });
			try { rmSync(join(PROFILE, "DevToolsActivePort"), { force: true }); } catch {}
			const args = ["--remote-debugging-port=0", `--user-data-dir=${PROFILE}`, "--no-first-run", "--no-default-browser-check", "--disable-features=Translate", "--window-size=1280,900"];
			if (!headed) args.push("--headless=new");
			args.push("about:blank");
			this.proc = spawn(exe, args, { stdio: "ignore", detached: false, windowsHide: !headed });
			this.headed = headed;
			if (!headed && this.proc.pid) writeFileSync(AGENT_FILE, JSON.stringify({ pid: this.proc.pid }));
			this.proc.on("exit", () => { this.proc = null; });
			for (let i = 0; i < 60 && !this.port; i++) {
				await sleep(250);
				const p = this.activePort();
				if (p && (await this.alive(p))) this.port = p;
			}
			if (!this.port) throw new Error(`The browser (${exe}) started but its debugging port never opened. If Sway's browser window is stuck, close it and try again.`);
		}
		const list: any[] = await (await fetch(`http://127.0.0.1:${this.port}/json/list`)).json();
		let target = list.find((t) => t.type === "page");
		if (!target) target = await (await fetch(`http://127.0.0.1:${this.port}/json/new?about:blank`, { method: "PUT" })).json();
		this.page = await Cdp.connect(target.webSocketDebuggerUrl);
		await this.page.send("Page.enable");
		await this.page.send("Runtime.enable");
		return this.page;
	}

	async close() {
		const port = this.port;
		this.page?.close();
		this.page = null;
		if (port) {
			try {
				const v: any = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
				const b = await Cdp.connect(v.webSocketDebuggerUrl);
				await b.send("Browser.close").catch(() => {});
				b.close();
			} catch {}
		}
		try { this.proc?.kill(); } catch {}
		this.proc = null;
		this.port = 0;
		try { rmSync(AGENT_FILE, { force: true }); } catch {}
		await sleep(600);
	}

	async eval(expr: string): Promise<any> {
		const p = await this.ensure();
		const r = await p.send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
		if (r.exceptionDetails) throw new Error("Page script error: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
		return r.result?.value;
	}

	async settle() {
		for (let i = 0; i < 40; i++) {
			const s = await this.eval("document.readyState").catch(() => "loading");
			if (s === "complete") break;
			await sleep(250);
		}
		await sleep(400);
	}

	async navigate(url: string) {
		const p = await this.ensure();
		if (!/^[a-z]+:/i.test(url)) url = "https://" + url;
		const r = await p.send("Page.navigate", { url });
		if (r.errorText) throw new Error(`Couldn't open ${url}: ${r.errorText}`);
		await p.event("Page.loadEventFired", 20000);
		await this.settle();
	}

	async snapshot(max = 12000) {
		return JSON.parse(await this.eval(`(() => {
			document.querySelectorAll('[data-sway]').forEach((e) => e.removeAttribute('data-sway'));
			const els = [...document.querySelectorAll('a[href],button,input:not([type=hidden]),textarea,select,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[contenteditable=true],summary')];
			const out = []; let i = 0;
			for (const e of els) {
				const r = e.getBoundingClientRect(); if (!r.width || !r.height) continue;
				const st = getComputedStyle(e); if (st.visibility === 'hidden' || st.display === 'none') continue;
				if (i >= 150) break;
				e.setAttribute('data-sway', String(++i));
				const t = (e.innerText || e.value || e.getAttribute('aria-label') || e.placeholder || e.title || e.name || '').trim().replace(/\\s+/g, ' ').slice(0, 80);
				const kind = e.tagName.toLowerCase() + (e.type && e.tagName !== 'BUTTON' ? ':' + e.type : '');
				out.push('[' + i + '] ' + kind + ' ' + t + (e.href ? ' -> ' + String(e.href).slice(0, 100) : ''));
			}
			const body = document.body ? document.body.innerText : '';
			return JSON.stringify({ title: document.title, url: location.href, text: body.replace(/\\n{3,}/g, '\\n\\n').slice(0, ${max}), more: body.length > ${max}, els: out, pw: !!document.querySelector('input[type=password]') });
		})()`));
	}

	async point(ref: string): Promise<{ x: number; y: number }> {
		const sel = /^\d+$/.test(ref) ? `[data-sway="${ref}"]` : ref;
		const r = await this.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
		if (!r) throw new Error(`No element ${ref} on the page. Read the page again: element numbers change when the page changes.`);
		return r;
	}

	async click(ref: string) {
		const p = await this.ensure();
		const { x, y } = await this.point(ref);
		for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await p.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
		await sleep(500);
		await this.settle();
	}

	async key(k: string) {
		const p = await this.ensure();
		const map: Record<string, [string, number, string?]> = { Enter: ["Enter", 13, "\r"], Tab: ["Tab", 9], Escape: ["Escape", 27], Backspace: ["Backspace", 8], ArrowDown: ["ArrowDown", 40], ArrowUp: ["ArrowUp", 38], PageDown: ["PageDown", 34], PageUp: ["PageUp", 33] };
		const [code, vk, txt] = map[k] || [k, 0];
		await p.send("Input.dispatchKeyEvent", { type: txt ? "keyDown" : "rawKeyDown", key: code, code, windowsVirtualKeyCode: vk, text: txt });
		await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: code, code, windowsVirtualKeyCode: vk });
	}

	async type(ref: string, value: string, submit: boolean) {
		const p = await this.ensure();
		const sel = /^\d+$/.test(ref) ? `[data-sway="${ref}"]` : ref;
		const kind = await this.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); e.focus(); if ('value' in e) { e.select?.(); } return e.type || e.tagName; })()`);
		if (kind == null) throw new Error(`No element ${ref} on the page. Read the page again: element numbers change when the page changes.`);
		if (String(kind).toLowerCase() === "password") throw new Error("This is a password field. The user signs in themselves: call browser with action \"signin\".");
		await p.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "a", code: "KeyA", modifiers: process.platform === "darwin" ? 4 : 2, windowsVirtualKeyCode: 65 });
		await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", windowsVirtualKeyCode: 65 });
		await this.key("Backspace");
		await p.send("Input.insertText", { text: value });
		if (submit) { await this.key("Enter"); await sleep(600); await this.settle(); }
	}

	async screenshot(): Promise<string> {
		const p = await this.ensure();
		const r = await p.send("Page.captureScreenshot", { format: "jpeg", quality: 70 });
		return r.data;
	}
}

const browser = new Browser();

function signinHint(s: any): string {
	const gated = s.pw || /\b(log ?in|sign ?in|signin|auth|oauth|sso)\b|accounts\./i.test(s.url) && /sign in|log in|continue with/i.test(s.text);
	return gated ? "\n\nSIGN-IN NEEDED: this page wants an account. Don't type credentials. Call browser with action \"signin\" so the user signs in themselves, then continue." : "";
}

function renderSnap(s: any): string {
	return `${s.title || "(no title)"}\n${s.url}\n\n${s.text}${s.more ? "\n…(page continues; use action \"scroll\" or \"read\" with more)" : ""}\n\nElements (use the number with click/type):\n${s.els.join("\n") || "(none)"}${signinHint(s)}`;
}

// ------------------------------------------------------------------ questions

async function ask(ctx: any, q: { question: string; header?: string; context?: string; options?: { label: string; description?: string }[]; multi?: boolean }): Promise<string | null> {
	if (!ctx?.hasUI) return null;
	const labels = (q.options || []).map((o) => o.label).filter(Boolean);
	if (IN_APP) {
		const v = await ctx.ui.select("[sway-ask]" + JSON.stringify(q), labels.length ? labels : ["(type an answer)"]);
		return v ?? null;
	}
	const OTHER = "Type my own answer…";
	let v = labels.length ? await ctx.ui.select(q.question, [...labels, OTHER]) : OTHER;
	if (v === OTHER) v = await ctx.ui.input(q.question);
	return v ?? null;
}

// ------------------------------------------------------------------ tool name clashes
// pi refuses to load two extensions that register the same tool name. If you've installed another
// extension that already has web_search/web_fetch (e.g. @ollama/pi-web-search), Sway uses that one.

const SWAY_EXT = new Set(["pi-app.ts", "pi-brain.ts", "pi-tools.ts", "pi-pc.ts", "sway-context.ts"]);

export function providedElsewhere(tool: string, _self = ""): boolean {
	const needle = new RegExp(`name:\\s*["'\`]${tool}["'\`]`);
	const files: string[] = [];
	const extDir = join(AGENT_DIR, "extensions");
	try { for (const f of readdirSync(extDir)) if (/\.(ts|js|mjs)$/.test(f) && !SWAY_EXT.has(f)) files.push(join(extDir, f)); } catch {}
	const nm = join(AGENT_DIR, "npm", "node_modules");
	const pkgs: string[] = [];
	try {
		for (const d of readdirSync(nm)) {
			if (d.startsWith(".")) continue;
			if (d.startsWith("@")) { try { for (const s of readdirSync(join(nm, d))) pkgs.push(join(nm, d, s)); } catch {} }
			else pkgs.push(join(nm, d));
		}
	} catch {}
	for (const dir of pkgs) {
		let entries: string[] = [];
		try {
			const pj = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
			const ext = pj?.pi?.extensions;
			if (Array.isArray(ext)) entries = ext.map((e: string) => join(dir, e));
			else if (!pj?.pi && !(pj?.keywords || []).includes("pi-package")) continue; // not a pi package
		} catch { continue; }
		if (!entries.length) entries = ["index.ts", "index.js", "src/index.ts", "dist/index.js"].map((e) => join(dir, e));
		for (const e of entries) {
			try {
				if (statSync(e).isDirectory()) { for (const f of readdirSync(e)) if (/\.(ts|js|mjs)$/.test(f)) files.push(join(e, f)); }
				else files.push(e);
			} catch {}
		}
	}
	for (const f of files) {
		try { if (statSync(f).size < 2_000_000 && needle.test(readFileSync(f, "utf8"))) return true; } catch {}
	}
	return false;
}

// ------------------------------------------------------------------ extension

export default function piTools(pi: any) {
	pi.on("session_start", async () => {
		// pi's default loadout is read/bash/edit/write; add the fast search tools so lookups don't go through the shell.
		try {
			if (typeof pi.getActiveTools !== "function" || typeof pi.setActiveTools !== "function") return;
			const all = new Set((pi.getAllTools?.() || []).map((t: any) => t.name));
			const active: string[] = pi.getActiveTools();
			const add = ["grep", "find", "ls"].filter((n) => all.has(n) && !active.includes(n));
			if (add.length) pi.setActiveTools([...active, ...add]);
		} catch {}
	});

	thisPc().catch(() => {}); // start the scan early; it's cached after the first time

	pi.on("before_agent_start", async (event: any, ctx: any) => {
		const sections = event?.systemPromptOptions?.sections;
		if (!sections) return;
		sections["sway-work-standard"] = WORK_STANDARD;
		try { const wf = workflowSection(); if (wf) sections["sway-workflows"] = wf; } catch {}
		try { sections["sway-this-pc"] = pcSection(await thisPc(), ctx?.cwd || process.cwd()); } catch {}
		try { const mem = memorySection(ctx?.cwd || process.cwd()); if (mem) sections["sway-project-memory"] = mem; } catch {}
	});

	pi.on("session_shutdown", async () => { await browser.close().catch(() => {}); });

	if (!providedElsewhere("remember")) pi.registerTool({
		name: "remember",
		label: "Remember",
		description: "Save something durable about THIS project to Sway's project memory, so future sessions (and other models) know it: a convention or preference the user stated, a decision you made together, or a lesson learned (e.g. how to build or test it, a pitfall). One short line. Don't save task progress or anything temporary.",
		promptSnippet: "Save a durable fact about this project to project memory",
		parameters: {
			type: "object",
			additionalProperties: false,
			properties: {
				fact: { type: "string", description: "One short line, written so it makes sense later without this conversation" },
				kind: { type: "string", enum: ["convention", "decision", "lesson"], description: "convention = how the user wants things done; decision = what was chosen and why; lesson = how this project works or a pitfall" },
			},
			required: ["fact", "kind"],
		},
		async execute(_id: string, p: any, _s: any, _u: any, ctx: any) {
			const section = p.kind === "decision" ? "Decisions" : p.kind === "lesson" ? "Lessons" : "Conventions & preferences";
			memoryAdd(ctx?.cwd || process.cwd(), section, String(p.fact || ""));
			return text(`Saved to project memory (${section}).`);
		},
	});

	if (!providedElsewhere("ask_user")) pi.registerTool({
		name: "ask_user",
		label: "Ask you",
		description: "Ask the user a question in Sway with clickable answers (plus a box to type their own). Use it when a decision is genuinely theirs or you are still blocked after researching. Don't ask what you can find out yourself.",
		promptSnippet: "Ask the user a multiple-choice or open question",
		parameters: {
			type: "object",
			additionalProperties: false,
			properties: {
				question: { type: "string", description: "The question, clear and specific" },
				header: { type: "string", description: "Very short title, e.g. 'Database' or 'Which account?'" },
				context: { type: "string", description: "One or two sentences: what you found and why you're asking" },
				options: {
					type: "array", maxItems: 6,
					description: "2 to 5 answers to click. Put the one you recommend first and say so in its description. Leave out for an open question.",
					items: { type: "object", properties: { label: { type: "string" }, description: { type: "string" } }, required: ["label"] },
				},
				multi: { type: "boolean", description: "Allow picking several answers" },
			},
			required: ["question"],
		},
		async execute(_id: string, p: any, _signal: any, _u: any, ctx: any) {
			if (!ctx?.hasUI) return text("No one can answer right now. Choose the safest reasonable option, say clearly which one you chose and why, and continue.");
			const v = await ask(ctx, p);
			if (v == null) return text("The user skipped the question. Don't guess on anything that depends on it: take the safest option and say what you assumed, or ask in a different way.");
			return text(`The user answered: ${v}`);
		},
	});

	if (!providedElsewhere("web_search")) pi.registerTool({
		name: "web_search",
		label: "Web search",
		description: "Search the web. Use it to check facts, APIs, versions, error messages and docs instead of guessing. Returns titles, links and snippets; open the best ones with web_fetch.",
		promptSnippet: "Search the web for current facts, docs and error messages",
		parameters: { type: "object", additionalProperties: false, properties: { query: { type: "string", description: "Search terms; for errors, paste the key part of the message" } }, required: ["query"] },
		async execute(_id: string, p: any, signal: any) {
			let res: { title: string; url: string; snippet: string }[] = [];
			let why = "";
			try { res = await searchDdg(p.query, signal); } catch (e: any) { why = e?.message || String(e); }
			if (!res.length) {
				// Blocked or empty: search through the real browser instead.
				try {
					await browser.navigate("https://www.bing.com/search?q=" + encodeURIComponent(p.query));
					res = JSON.parse(await browser.eval(`JSON.stringify([...document.querySelectorAll('li.b_algo')].slice(0, 10).map((li) => ({ title: li.querySelector('h2')?.innerText || '', url: li.querySelector('h2 a')?.href || '', snippet: li.querySelector('.b_caption p, p')?.innerText || '' })))`));
				} catch (e: any) {
					throw new Error(`Web search failed${why ? ` (${why})` : ""} and the browser fallback failed too: ${e?.message || e}. Check the internet connection.`);
				}
			}
			if (!res.length) return text(`No results for "${p.query}". Try different words.`);
			return text(res.map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.snippet}`).join("\n\n"));
		},
	});

	if (!providedElsewhere("web_fetch")) pi.registerTool({
		name: "web_fetch",
		label: "Read web page",
		description: "Read a web page or API URL as text (docs, READMEs, changelogs, JSON). Pages that need JavaScript are opened in the browser automatically.",
		promptSnippet: "Read a web page as text",
		parameters: { type: "object", additionalProperties: false, properties: { url: { type: "string" }, max: { type: "number", description: "Max characters (default 15000)" } }, required: ["url"] },
		async execute(_id: string, p: any, signal: any) {
			const max = Math.min(Math.max(Number(p.max) || 15000, 1000), 60000);
			let url = String(p.url);
			if (!/^https?:/i.test(url)) url = "https://" + url;
			let r;
			try { r = await fetchText(url, signal); } catch (e: any) { r = null; }
			if (r && r.status < 400) {
				const isHtml = /html/i.test(r.type) || /^\s*</.test(r.body);
				const body = isHtml ? htmlToText(r.body) : r.body;
				if (!isHtml || body.length > 500) return text(`${url} (HTTP ${r.status})\n\n${body.slice(0, max)}${body.length > max ? "\n…(truncated)" : ""}`);
			}
			// Blocked, failed or built with JavaScript: use the real browser.
			try {
				await browser.navigate(url);
				const s = await browser.snapshot(max);
				return text(`${s.url} (read in the browser${r ? `, plain fetch gave HTTP ${r.status}` : ""})\n\n${s.text}${signinHint(s)}`);
			} catch (e: any) {
				throw new Error(`Couldn't read ${url}: ${r ? `HTTP ${r.status}; ` : ""}${e?.message || e}`);
			}
		},
	});

	if (!providedElsewhere("browser")) pi.registerTool({
		name: "browser",
		label: "Browser",
		description:
			"A real web browser with the user's own Sway browser profile (accounts they signed into stay signed in). Actions: open (url), read (page text + numbered elements), click (element number or CSS selector), type (element, text, submit?), key (Enter/Tab/Escape/PageDown…), scroll, back, wait (ms, or until an element/CSS selector appears), screenshot, eval (JavaScript), signin (open the window so the user signs in themselves, then wait), show (open the window for the user), close.",
		promptSnippet: "Use a real browser with the user's signed-in accounts",
		promptGuidelines: [
			"Use browser for sites that need JavaScript, accounts or interaction; use web_fetch for plain pages and docs.",
			"After open/click/type, read the result before the next step. Element numbers change when the page changes.",
			"If a page needs an account, call browser with action \"signin\" and a reason. Never type passwords, one-time codes or keys.",
		],
		parameters: {
			type: "object",
			additionalProperties: false,
			properties: {
				action: { type: "string", enum: ["open", "read", "click", "type", "key", "scroll", "back", "wait", "screenshot", "eval", "signin", "show", "close"] },
				url: { type: "string" },
				element: { type: "string", description: "Element number from read, or a CSS selector" },
				text: { type: "string", description: "Text to type, key name, or JavaScript for eval" },
				submit: { type: "boolean", description: "Press Enter after typing" },
				reason: { type: "string", description: "For signin: which account and why" },
				ms: { type: "number", description: "For wait: milliseconds (default 1000, max 30000)" },
			},
			required: ["action"],
		},
		async execute(_id: string, p: any, _signal: any, _u: any, ctx: any) {
			switch (p.action) {
				case "open": {
					if (!p.url) throw new Error("open needs a url");
					await browser.navigate(p.url);
					return text(renderSnap(await browser.snapshot()));
				}
				case "read": return text(renderSnap(await browser.snapshot(30000)));
				case "click": {
					if (!p.element) throw new Error("click needs an element number or selector");
					await browser.click(String(p.element));
					return text("Clicked.\n\n" + renderSnap(await browser.snapshot()));
				}
				case "type": {
					if (!p.element) throw new Error("type needs an element number or selector");
					await browser.type(String(p.element), String(p.text ?? ""), !!p.submit);
					return text(`Typed${p.submit ? " and submitted" : ""}.\n\n` + renderSnap(await browser.snapshot()));
				}
				case "key": { await browser.key(String(p.text || "Enter")); await browser.settle(); return text(renderSnap(await browser.snapshot())); }
				case "scroll": { await browser.eval("window.scrollBy(0, innerHeight * 0.85)"); await sleep(400); return text(renderSnap(await browser.snapshot())); }
				case "wait": {
					// Until a selector appears (up to ms, default 10 s), or simply for ms.
					const ms = Math.min(Math.max(Number(p.ms ?? (p.element ? 10000 : p.text) ?? 1000) || 1000, 50), 30000);
					if (p.element && !/^\d+$/.test(String(p.element))) {
						const sel = JSON.stringify(String(p.element));
						const end = Date.now() + ms;
						while (Date.now() < end) {
							if (await browser.eval(`!!document.querySelector(${sel})`).catch(() => false)) return text(`${p.element} is on the page.`);
							await sleep(250);
						}
						return text(`Waited ${ms} ms; ${p.element} still isn't on the page.`);
					}
					await sleep(ms);
					return text(`Waited ${ms} ms.`);
				}
				case "back": { await browser.eval("history.back()"); await sleep(800); await browser.settle(); return text(renderSnap(await browser.snapshot())); }
				case "screenshot": {
					const data = await browser.screenshot();
					return { content: [{ type: "image", data, mimeType: "image/jpeg" }, { type: "text", text: "Screenshot of the current page." }] };
				}
				case "eval": {
					const v = await browser.eval(String(p.text || "undefined"));
					return text(typeof v === "string" ? v.slice(0, 20000) : JSON.stringify(v, null, 2)?.slice(0, 20000) ?? "undefined");
				}
				case "show":
				case "signin": {
					// Re-open the same profile in a visible window on the page that needs the account.
					let url = p.url;
					if (!url) { try { url = (await browser.snapshot(100)).url; } catch {} }
					await browser.close();
					await browser.ensure(true);
					if (url && url !== "about:blank") await browser.navigate(url);
					if (p.action === "show") return text("The browser window is open for the user. It's the same profile the agent uses.");
					if (!ctx?.hasUI) return text("Sign-in is needed but no one is here to sign in. Stop this part, tell the user which site needs them to sign in, and continue with anything that doesn't depend on it.");
					ctx.ui.notify?.(`Waiting for you to sign in${p.reason ? `: ${p.reason}` : ""}`, "warning");
					const v = await ask(ctx, {
						header: "Sign-in needed",
						question: `Please sign in${url ? ` at ${new URL(url).host}` : ""} in the Sway browser window that just opened.`,
						context: (p.reason ? p.reason + " " : "") + "You type your own password there; Sway never sees or types it. You stay signed in for next time.",
						options: [{ label: "I've signed in", description: "Continue with my account" }, { label: "Skip this", description: "Carry on without signing in" }],
					});
					if (v && /signed in/i.test(v)) {
						await browser.settle().catch(() => {});
						let s: any = null;
						try { s = await browser.snapshot(); } catch {}
						return text("The user says they've signed in. Continue in the browser (the window stays open so they can watch).\n\n" + (s ? renderSnap(s) : ""));
					}
					return text("The user chose not to sign in. Don't retry this sign-in; continue with what doesn't need the account and tell them what was skipped and what that affects.");
				}
				case "close": await browser.close(); return text("Browser closed.");
				default: throw new Error(`Unknown action ${p.action}`);
			}
		},
	});
}
