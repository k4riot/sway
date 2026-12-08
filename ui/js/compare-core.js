// Compare models: the parts that don't need the window (the judge's brief, reading its verdict, the default line-up).

/** The judge's brief: the task, then each contender's summary and changes. */
export function judgePrompt(task, entries, maxPatch = 14000) {
  const parts = entries.map((e, i) => {
    const patch = String(e.patch || '');
    const files = (e.files || []).map((f) => `${f.path} (+${f.add} −${f.del})`).join(', ') || 'no files changed';
    return `### Version ${i + 1}${e.failed ? ' (did not finish)' : ''}
Files: ${files}
Its own summary: ${(e.summary || '(none)').slice(0, 1500)}
\`\`\`diff
${patch.length > maxPatch ? patch.slice(0, maxPatch) + '\n[… diff cut off …]' : patch || '(no changes)'}
\`\`\``;
  });
  return `You are judging ${entries.length} versions of the same coding task, made by different AI models. Don't edit any files: read the diffs below (you may also look at the project).

Task: ${task}

${parts.join('\n\n')}

Judge correctness first (does it really do the task, without bugs or broken code?), then completeness, then code quality and how small and clean the change is. Reply with ONLY a JSON object, no prose:
{"pick": <number of the best version>, "why": "<one or two plain sentences>", "scores": [<1-10 for each version, in order>]}`;
}

/** Reads the judge's JSON reply. */
export function parseVerdict(text, n) {
  const m = /\{[\s\S]*\}/.exec(String(text || ''));
  if (!m) return null;
  try {
    const v = JSON.parse(m[0]);
    const pick = Number(v.pick);
    if (!Number.isInteger(pick) || pick < 1 || pick > n) return null;
    const scores = Array.isArray(v.scores) ? v.scores.slice(0, n).map((x) => Math.max(0, Math.min(10, Number(x) || 0))) : [];
    return { pick: pick - 1, why: String(v.why || '').slice(0, 400), scores };
  } catch {
    return null;
  }
}

/** A good default line-up: the strongest models, one per provider where possible. */
export function defaultContenders(models, rank = (ms) => ms, n = 3) {
  const ranked = rank(models);
  const out = [];
  const providers = new Set();
  for (const m of ranked) {
    if (out.length >= n) break;
    if (providers.has(m.provider)) continue;
    providers.add(m.provider);
    out.push(m);
  }
  for (const m of ranked) {
    if (out.length >= n) break;
    if (!out.includes(m)) out.push(m);
  }
  return out;
}
