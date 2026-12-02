/**
 * Sway (Pi desktop) companion extension.
 *
 * - `/gui` (terminal pi): moves the current session into the Sway app, then exits.
 * - Inside the desktop app (PI_APP=1) it also gives the agent two presentation tools:
 *     `display`  – rich cards: tables, key/value status cards with pills, images, video, audio
 *     `progress` – a step plan shown as the app's Progress timeline
 *   In plain terminal pi these tools are not registered, so normal sessions are unchanged.
 *
 * Install: copied to ~/.pi/agent/extensions/pi-app.ts by install.ps1 (auto-discovered by pi).
 * No package imports: tool parameters are plain JSON Schema, which pi validates directly.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { extname, isAbsolute, join, resolve } from "node:path";

const IN_APP = process.env.PI_APP === "1";

function findDesktopApp(): string | undefined {
	const fromEnv = process.env.PI_APP_BIN;
	if (fromEnv && existsSync(fromEnv)) return fromEnv;
	const home = homedir();
	// Sway records its own location on every launch (works for the installer and for install.ps1).
	try {
		const agentDir = process.env.PI_CODING_AGENT_DIR || join(home, ".pi", "agent");
		const recorded = readFileSync(join(agentDir, "sway-app.txt"), "utf8").trim();
		if (recorded && existsSync(recorded)) return recorded;
	} catch {
		/* not recorded yet */
	}
	const candidates =
		process.platform === "win32"
			? [
					join(process.env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "Programs", "pi-app", "pi-app.exe"),
					join(process.env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "Sway", "pi-app.exe"),
				]
			: process.platform === "darwin"
				? ["/Applications/Pi.app/Contents/MacOS/pi-app", join(home, "Applications", "Pi.app", "Contents", "MacOS", "pi-app"), join(home, ".local", "bin", "pi-app")]
				: [join(home, ".local", "bin", "pi-app"), "/usr/local/bin/pi-app", "/usr/bin/pi-app"];
	return candidates.find((p) => existsSync(p));
}

const MEDIA_KIND: Record<string, string> = {
	".png": "image", ".jpg": "image", ".jpeg": "image", ".gif": "image", ".webp": "image", ".bmp": "image", ".svg": "image", ".avif": "image",
	".mp4": "video", ".webm": "video", ".mov": "video", ".m4v": "video", ".mkv": "video",
	".mp3": "audio", ".wav": "audio", ".ogg": "audio", ".flac": "audio", ".m4a": "audio",
	".pdf": "pdf",
};

function asText(v: unknown): string {
	if (v == null) return "";
	return typeof v === "string" ? v : String(v);
}

function mdCell(s: string): string {
	return s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

/** Per-model instructions written by Sway (Routing → Models → Instructions), cached by mtime. */
let instrCache: { mtime: number; map: Record<string, string> } = { mtime: -1, map: {} };
function modelInstructions(): Record<string, string> {
	const dir = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
	const file = join(dir, "sway-model-instructions.json");
	try {
		const mtime = statSync(file).mtimeMs;
		if (mtime !== instrCache.mtime) {
			const parsed = JSON.parse(readFileSync(file, "utf8"));
			instrCache = { mtime, map: parsed && typeof parsed === "object" ? parsed : {} };
		}
	} catch {
		instrCache = { mtime: -1, map: {} };
	}
	return instrCache.map;
}

function instructionsFor(model: any): string {
	if (!model?.id) return "";
	const map = modelInstructions();
	const text = map[`${model.provider}/${model.id}`] ?? map[model.id] ?? "";
	return typeof text === "string" ? text.trim() : "";
}

export default function piApp(pi: any) {
	// Instructions the user set for the active model: added to the system prompt before every turn,
	// so they hold from the first message and follow the model through failover switches.
	pi.on("before_agent_start", async (event: any, ctx: any) => {
		const sections = event?.systemPromptOptions?.sections;
		if (!sections) return;
		const text = instructionsFor(ctx?.model);
		if (text) {
			sections["sway-model-instructions"] =
				`Instructions the user set for this model (${ctx.model.name || ctx.model.id}). Follow them throughout this conversation, alongside the rest of your instructions:\n\n${text}`;
		} else {
			delete sections["sway-model-instructions"];
		}
		// Graphify knowledge graph for this project (built from Sway's Knowledge graph view).
		const cwd = ctx?.cwd || process.cwd();
		if (cwd && existsSync(join(cwd, "graphify-out", "graph.json"))) {
			sections["sway-graphify"] =
				"This project has a Graphify knowledge graph in graphify-out/ (graph.json, GRAPH_REPORT.md). " +
				"For architecture or \"where/how is X\" questions, use it before grepping raw files: read graphify-out/GRAPH_REPORT.md for the god nodes and communities, " +
				"and run `graphify query \"<question>\"`, `graphify path \"<A>\" \"<B>\"` or `graphify explain \"<name>\"` in the project folder for focused answers. " +
				"After you change code files, run `graphify update .` so the graph stays current.";
		} else {
			delete sections["sway-graphify"];
		}
	});

	// ------------------------------------------------------------------ /gui
	pi.registerCommand("gui", {
		description: "Open this session in the Sway app",
		handler: async (_args: string, ctx: any) => {
			if (IN_APP) {
				ctx.ui.notify("You're already in the Sway app.", "info");
				return;
			}
			if (process.env.PI_APP_TERMINAL === "1") {
				// Running inside the app's embedded terminal: exiting hands the session back to the GUI.
				ctx.ui.notify("Back to the GUI…", "info");
				ctx.shutdown();
				return;
			}
			const app = findDesktopApp();
			if (!app) {
				ctx.ui.notify("Sway not found. Install it from https://github.com/k4riot/sway/releases, or set PI_APP_BIN.", "error");
				return;
			}
			const file: string | undefined = ctx.sessionManager?.getSessionFile?.();
			const saved = !!file && existsSync(file);
			const args = ["--cwd", ctx.cwd];
			if (saved) args.push("--session", file as string);
			try {
				const child = spawn(app, args, { cwd: ctx.cwd, detached: true, stdio: "ignore", windowsHide: false });
				child.unref();
			} catch (err: any) {
				ctx.ui.notify(`Couldn't start the desktop app: ${err?.message ?? err}`, "error");
				return;
			}
			if (!saved) {
				ctx.ui.notify("Opened the desktop app. (This session isn't saved yet, so it starts fresh there.)", "info");
				return;
			}
			ctx.ui.notify("Session moved to the desktop app. Closing the terminal session…", "info");
			// Exit so only one pi process writes to the session file.
			ctx.shutdown();
		},
	});

	if (!IN_APP) return;

	// ------------------------------------------------------------------ display
	pi.registerTool({
		name: "display",
		label: "Display",
		description:
			"Show rich, visual output in the Sway app: a comparison table, a status card (title + colored status pill + label/value rows), and/or media files (images, videos, audio, PDFs) from disk. Use it to present results the user should look at, e.g. benchmark tables, run/build status, screenshots or videos you produced. It renders inline in the chat; the model receives a short text summary.",
		promptSnippet: "Render tables, status cards, images and videos in the desktop app",
		promptGuidelines: [
			"Use display to show structured results (comparison tables, status/key-value summaries) or to present image, video or audio files you created or found, instead of describing them in prose.",
			"In display, give status tones: ok (running/passed), warn (pending/degraded), error (failed), info, neutral. Prefer markdown tables in normal replies for simple lists; use display when a card or media preview helps.",
		],
		parameters: {
			type: "object",
			additionalProperties: false,
			properties: {
				title: { type: "string", description: "Card title (e.g. 'New runtime')" },
				status: {
					type: "object",
					description: "Status pill shown in the card header",
					properties: {
						text: { type: "string" },
						tone: { type: "string", enum: ["ok", "warn", "error", "info", "neutral"] },
					},
					required: ["text"],
				},
				fields: {
					type: "array",
					description: "Label/value rows of the card. Set tone to render the value as a colored pill.",
					items: {
						type: "object",
						properties: {
							label: { type: "string" },
							value: { type: "string", description: "Value as text (e.g. '6,074 MiB')" },
							tone: { type: "string", enum: ["ok", "warn", "error", "info", "neutral"] },
							muted: { type: "boolean", description: "Render the value in a softer color" },
						},
						required: ["label", "value"],
					},
				},
				table: {
					type: "object",
					description: "A table. First column is left-aligned, others right-aligned unless align is given.",
					properties: {
						columns: { type: "array", items: { type: "string" } },
						rows: { type: "array", items: { type: "array", items: { type: "string" } }, description: "Rows of cell text, same length as columns" },
						align: { type: "array", items: { type: "string", enum: ["left", "center", "right"] } },
					},
					required: ["columns", "rows"],
				},
				media: {
					type: "array",
					description: "Paths (absolute or relative to the working directory) of images, videos, audio or PDFs to show",
					items: { type: "string" },
				},
				note: { type: "string", description: "Optional markdown shown under the card" },
			},
		},
		async execute(_id: string, params: any, _signal: unknown, _onUpdate: unknown, ctx: any) {
			const cwd: string = ctx?.cwd ?? process.cwd();
			const media = (Array.isArray(params.media) ? params.media : []).map((p: string) => {
				const abs = isAbsolute(p) ? p : resolve(cwd, p);
				let exists = false;
				let size = 0;
				try {
					const st = statSync(abs);
					exists = st.isFile();
					size = st.size;
				} catch {
					/* missing */
				}
				return { path: p, abs, exists, size, kind: MEDIA_KIND[extname(abs).toLowerCase()] ?? "file" };
			});
			const display = { ...params, media };

			// Text summary for the model (and any non-GUI renderer).
			const lines: string[] = [];
			if (params.title) lines.push(`**${params.title}**${params.status?.text ? ` — ${params.status.text}` : ""}`);
			for (const f of params.fields ?? []) lines.push(`- ${asText(f.label)}: ${asText(f.value)}`);
			if (params.table?.columns?.length) {
				const cols: string[] = params.table.columns.map(asText);
				lines.push("", `| ${cols.map(mdCell).join(" | ")} |`, `|${cols.map(() => "---").join("|")}|`);
				for (const row of params.table.rows ?? []) lines.push(`| ${(row as unknown[]).map((c) => mdCell(asText(c))).join(" | ")} |`);
			}
			for (const m of media) lines.push(`- ${m.kind}: ${m.abs}${m.exists ? "" : " (NOT FOUND)"}`);
			if (params.note) lines.push("", params.note);
			const missing = media.filter((m: any) => !m.exists);
			const summary = lines.join("\n") || "(empty display)";
			return {
				content: [{ type: "text", text: missing.length ? `Displayed, but ${missing.length} file(s) were not found:\n${summary}` : `Displayed to the user:\n${summary}` }],
				details: { display },
			};
		},
	});

	// ------------------------------------------------------------------ progress
	pi.registerTool({
		name: "progress",
		label: "Progress",
		description:
			"Publish your step plan for a multi-step task to Sway's Progress panel (a timeline with a progress bar). Call it once when you start a task with 3+ steps, then again whenever a step starts or finishes, always sending the FULL list with each step's current status.",
		promptSnippet: "Show and update a step plan in the desktop app's Progress panel",
		promptGuidelines: [
			"For tasks with three or more distinct steps, call progress with the full step list at the start, then call progress again with updated statuses as each step becomes active or done. Exactly one step should be active while you work.",
		],
		parameters: {
			type: "object",
			additionalProperties: false,
			properties: {
				steps: {
					type: "array",
					description: "All steps in order, each with its current status",
					items: {
						type: "object",
						properties: {
							title: { type: "string", description: "Short imperative step title" },
							status: { type: "string", enum: ["pending", "active", "done", "failed"] },
							detail: { type: "string", description: "Optional one-line detail" },
						},
						required: ["title", "status"],
					},
				},
			},
			required: ["steps"],
		},
		async execute(_id: string, params: any) {
			const steps = Array.isArray(params.steps) ? params.steps : [];
			const done = steps.filter((s: any) => s.status === "done").length;
			const active = steps.find((s: any) => s.status === "active");
			return {
				content: [{ type: "text", text: `Progress updated: ${done}/${steps.length} done${active ? `; now: ${active.title}` : ""}.` }],
				details: { steps },
			};
		},
	});
}
