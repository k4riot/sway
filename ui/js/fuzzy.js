// Fuzzy matching for @file mentions (no window needed, so it's unit-tested).

/** Fuzzy score for a file path against a query (higher is better, 0 = no match). Prefers file-name hits. */
export function fileScore(path, q) {
  if (!q) return 1;
  const p = path.toLowerCase();
  const query = q.toLowerCase().replace(/\\/g, '/');
  const name = p.slice(p.lastIndexOf('/') + 1);
  if (name === query) return 1000;
  if (name.startsWith(query)) return 600 - name.length;
  if (name.includes(query)) return 400 - name.length;
  if (p.includes(query)) return 250 - p.length * 0.1;
  // characters in order
  let i = 0, gaps = 0, last = -1;
  for (let k = 0; k < p.length && i < query.length; k++) {
    if (p[k] === query[i]) { if (last >= 0) gaps += k - last - 1; last = k; i++; }
  }
  return i === query.length ? Math.max(1, 100 - gaps - p.length * 0.05) : 0;
}

export function rankFiles(files, q, limit = 12) {
  return files.map((f) => [f, fileScore(f, q)]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([f]) => f);
}
