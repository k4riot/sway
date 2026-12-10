// Sway guard: asks before risky commands (rm -rf, git push --force, git reset --hard, dropping a database…),
// before reading secrets (.env files, private keys) and before edits outside the project folder. An admin's
// policy.json can block commands outright. You answer Allow once / Always allow in this project / Block. Answers
// you make "always" are remembered per project in sway-guard.json in pi's agent folder.
//
// No answer within 2 minutes (for example during an unattended Night shift) counts as Block, and the agent is told
// why, so it can find a safer way. Parallel agents and compare runs work in throwaway copies and skip the guard.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const RULES: [RegExp, string][] = [
	[/\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|-r\s+-f|-f\s+-r|--recursive\b[^|;&]*--force|--force\b[^|;&]*--recursive)\b/i, "deletes files and folders for good (rm -rf)"],
	[/\bRemove-Item\b[^|;&]*-Recurse\b/i, "deletes a folder and everything in it (Remove-Item -Recurse)"],
	[/\b(rd|rmdir)\s+\/s\b/i, "deletes a folder and everything in it (rmdir /s)"],
	[/\bdel\s+(\/[a-z]\s+)*\/s\b/i, "deletes files in every subfolder (del /s)"],
	[/\bgit\s+push\b[^|;&]*(\s-f\b|--force\b|--force-with-lease\b|\s\+\S)/i, "overwrites history on the remote (git push --force)"],
	[/\bgit\s+reset\s+--hard\b/i, "throws away uncommitted changes (git reset --hard)"],
	[/\bgit\s+clean\s+-[a-z]*f/i, "deletes untracked files (git clean -f)"],
	[/\bgit\s+checkout\s+(--\s+)?\.\s*$|\bgit\s+restore\s+(--staged\s+)?\.\s*$/i, "throws away all uncommitted changes"],
	[/\bgit\s+branch\s+-D\b/i, "deletes a branch even if it isn't merged (git branch -D)"],
	[/\b(drop\s+(table|database|schema)|truncate\s+table)\b/i, "deletes database data"],
	[/\b(mkfs(\.\w+)?|format\s+[a-z]:|diskpart)\b/i, "formats a disk"],
	[/\bdd\s+[^|;&]*\bof=\/dev\//i, "writes straight to a disk (dd)"],
	[/\b(shutdown|reboot|Restart-Computer|Stop-Computer)\b/i, "shuts down or restarts the computer"],
	[/\b(curl|wget|iwr|Invoke-WebRequest)\b[^|]*\|\s*(sh|bash|zsh|iex|Invoke-Expression|powershell|pwsh)\b/i, "runs a script straight from the internet"],
	[/\bchmod\s+(-R\s+)?777\b/i, "makes files writable by everyone (chmod 777)"],
	[/\b(npm|pnpm|yarn)\s+publish\b|\bcargo\s+publish\b|\btwine\s+upload\b/i, "publishes a package publicly"],
	[/\breg\s+delete\b|\bRemove-ItemProperty\b[^|;&]*HK(LM|CU)/i, "changes the Windows registry"],
];

// Secrets: reading or committing these needs a yes, so keys don't end up in a chat log or a public repo.
const SECRET_FILE = /(^|[\\/])(\.env(\.[\w.-]+)?|[^\\/]*\.(pem|key|p12|pfx|keystore|jks)|id_(rsa|ed25519|ecdsa|dsa)|credentials(\.json)?|\.npmrc|\.pypirc|\.netrc|secrets?\.(json|ya?ml|toml))$/i;
const SECRET_CMD = /\b(cat|type|more|less|head|tail|Get-Content|gc|bat|xxd|base64)\b[^|;&]*(\.env\b|\.pem\b|id_rsa|id_ed25519|credentials\.json|\.npmrc|secrets?\.(json|ya?ml))|\bgit\s+add\b[^|;&]*(\.env\b|\.pem\b|id_rsa|credentials\.json)|\b(printenv|env)\s*$|\bset\s*$/i;

/** Why touching this file needs a yes ("" when it doesn't): .env files, private keys, credential files. */
export function secretFile(file: string): string {
	const f = String(file || "");
	if (/\.env\.(example|sample|template|dist)$/i.test(f)) return "";
	return SECRET_FILE.test(f) ? `reads a secrets file (${f.split(/[\\/]/).pop()})` : "";
}

/** Organisation policy (policy.json), if an admin set one: extra commands that are never allowed. */
function policyBlocks(command: string): string {
	for (const p of [process.env.PROGRAMDATA ? path.join(process.env.PROGRAMDATA, "Sway", "policy.json") : "/etc/sway/policy.json", path.join(process.env.APPDATA || path.join(os.homedir(), ".config"), "pi-app", "policy.json")]) {
		try {
			const pol = JSON.parse(fs.readFileSync(p, "utf8"));
			for (const pat of Array.isArray(pol.blockCommands) ? pol.blockCommands : []) {
				if (String(command).toLowerCase().includes(String(pat).toLowerCase())) return `is blocked by your organisation's policy ("${pat}")`;
			}
			return "";
		} catch {}
	}
	return "";
}

/** Why a shell command is risky, or "" when it isn't. */
export function riskOf(command: string): string {
	const c = String(command || "");
	for (const [re, why] of RULES) if (re.test(c)) return why;
	if (SECRET_CMD.test(c)) return "could show or commit secrets (keys, passwords, tokens)";
	return "";
}

/** Whether `file` is outside `cwd` (and not in a temp folder, where scratch files are fine). */
export function outside(file: string, cwd: string): boolean {
	if (!file || !cwd) return false;
	const abs = path.resolve(cwd, file);
	const within = (root: string) => {
		const rel = path.relative(path.resolve(root), abs);
		return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
	};
	return !within(cwd) && !within(os.tmpdir());
}

const STORE = path.join(process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent"), "sway-guard.json");

/** Other folders linked to this project in Sway (multi-repo tasks): edits there aren't "outside". */
function linked(cwd: string): string[] {
	const v = (load() as any)[`linked:${cwd}`];
	return Array.isArray(v) ? v : [];
}

function load(): Record<string, string[]> {
	try { return JSON.parse(fs.readFileSync(STORE, "utf8")) || {}; } catch { return {}; }
}

function remember(cwd: string, key: string) {
	const all = load();
	const list = new Set(all[cwd] || []);
	list.add(key);
	all[cwd] = [...list].slice(-100);
	try { fs.writeFileSync(STORE, JSON.stringify(all, null, 1)); } catch {}
}

const ONCE = "Allow once";
const ALWAYS = "Always allow this in this project";
const BLOCK = "Block it";

export default function swayGuard(pi: any) {
	if (process.env.PI_APP_SWARM === "1" || process.env.SWAY_GUARD === "off") return;
	pi.on("tool_call", async (event: any, ctx: any) => {
		const cwd: string = ctx?.cwd || process.cwd();
		const input = event?.input || {};
		let why = "";
		let key = "";
		const tool = String(event?.toolName || "");
		if (tool === "bash" || tool === "powershell") {
			const banned = policyBlocks(input.command);
			if (banned) return { block: true, reason: `This command ${banned}. Don't run it; find another way or tell the user.` };
			why = riskOf(input.command);
			key = `cmd:${why}`;
		} else if (tool === "read" || tool === "grep") {
			why = secretFile(input.path || input.file_path || "");
			key = `secret:${input.path || input.file_path || ""}`;
		} else if (tool === "edit" || tool === "write") {
			const file = input.path || input.file_path || "";
			if (outside(file, cwd) && linked(cwd).every((root) => outside(file, root))) {
				why = `changes a file outside this project (${file})`;
				key = `out:${path.dirname(path.resolve(cwd, file))}`;
			}
		}
		if (!why) return undefined;
		if ((load()[cwd] || []).includes(key)) return undefined;
		if (!ctx?.hasUI || !ctx.ui?.select) return { block: true, reason: `Blocked by Sway's guard: this ${why}. Find a safer way, or ask the user to run it.` };
		const what = tool === "bash" || tool === "powershell" ? `\n\n${String(input.command).slice(0, 400)}` : "";
		const answer = await ctx.ui.select(`The agent wants to run something that ${why}.${what}`, [ONCE, ALWAYS, BLOCK], { timeout: 120_000 }).catch(() => undefined);
		if (answer === ONCE) return undefined;
		if (answer === ALWAYS) { remember(cwd, key); return undefined; }
		return { block: true, reason: answer === BLOCK ? `The user blocked this: it ${why}. Don't try it again; find another way or explain what you need.` : `Not approved (no answer): it ${why}. Find a safer way, or ask the user to run it themselves.` };
	});
}
