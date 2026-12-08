// Hand-off between coding agents. When a CLI in terminal mode (Claude Code, Codex, Gemini CLI, ...) prints that it
// has hit its usage limit, Sway takes the task over in the GUI chat, where routing and failover can use every model
// you have. It hands over that agent's own conversation (Claude Code and Codex keep it on disk) plus the last
// screen of the terminal, and tells the next model to check the files before carrying on.

/** Strips terminal colour/cursor codes so the text can be searched. */
export function stripAnsi(s) {
  return String(s || '')
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b[@-_]/g, '')
    .replace(/\r/g, '');
}

/** The wording each CLI uses when its plan or quota runs out (plus generic provider wording). */
const LIMIT = [
  /usage limit (?:has been )?reached/i,
  /(?:5-hour|weekly|daily|session|opus) limit reached/i,
  /you(?:'|’)ve hit your (?:usage )?limit/i,
  /you(?:'|’)ve reached your (?:usage|plan|monthly|daily) limit/i,
  /limit (?:will )?reset[s]? (?:at|in) /i,
  /quota (?:exceeded|exhausted)/i,
  /exhausted your (?:daily |monthly )?quota/i,
  /out of (?:extra usage|credits)/i,
  /429 too many requests/i,
  /rate limit (?:reached|exceeded)/i,
];

/**
 * Looks for a usage-limit message in the newest terminal output.
 * Returns { line, reset } (reset: when the CLI says it comes back, if it says) or null.
 */
export function detectLimit(text) {
  const lines = stripAnsi(text).split('\n').map((l) => l.trim()).filter(Boolean).slice(-25);
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (l.length > 400) continue; // long lines are code or prose the agent is writing, not a status message
    if (LIMIT.some((re) => re.test(l))) {
      const r = /(?:resets?(?: at| in)?|reset at|try again (?:in|at|after))\s+([^\n·•|()]{1,48})/i.exec(l) || /(?:resets?(?: at| in)?|try again (?:in|at|after))\s+([^\n·•|()]{1,48})/i.exec(lines.slice(i, i + 3).join(' '));
      return { line: l.slice(0, 200), reset: r ? r[1].replace(/[.\s]+$/, '').trim() : '' };
    }
  }
  return null;
}

/** The message that hands the task to the next model. */
export function handoffPrompt({ toolName, reason, transcript, screen }) {
  const parts = [
    `You are taking over a coding task from ${toolName}, which ${reason || 'stopped'}. Continue the work in this same folder and pick up exactly where it stopped.`,
    'Before you change anything, check the real state of the files (for example git status and git diff) instead of trusting the conversation below: the last step may be half done. Then finish the task and say briefly what you did.',
  ];
  if (transcript && transcript.trim()) parts.push(`## The conversation so far (from ${toolName})\n\n${transcript.trim()}`);
  if (screen && screen.trim()) parts.push(`## The last thing ${toolName} showed in the terminal\n\n\`\`\`\n${screen.trim().slice(-6000)}\n\`\`\``);
  if (!(transcript && transcript.trim()) && !(screen && screen.trim())) parts.push(`(${toolName} left no conversation to hand over. Look at the recent changes in the folder to work out what it was doing, and ask me if it isn't clear.)`);
  return parts.join('\n\n');
}

/** A short chat title for a hand-off message: the task it carries on ("" when the text isn't a hand-off). */
export function handoffTitle(text) {
  const m = /^You are taking over a coding task from (.+?), which /.exec(String(text || ''));
  if (!m) return '';
  const task = /^User: (.+)$/m.exec(text)?.[1]?.trim();
  return task ? `↪ ${task}` : `↪ Taken over from ${m[1]}`;
}
