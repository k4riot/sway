// Scheduled tasks: when-rules, the next run time, and plain-English parsing ("every weekday at 9am").
// No window needed, so it's unit-tested directly.

export const KINDS = {
  daily: 'Every day',
  weekdays: 'Every weekday',
  weekly: 'Every week',
  hours: 'Every few hours',
};

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function hm(time) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(time || ''));
  const h = m ? Math.min(23, Number(m[1])) : 9;
  const mi = m ? Math.min(59, Number(m[2])) : 0;
  return [h, mi];
}

/** The first time at or after `from` (ms) that `rule` fires, in local time. */
export function nextRun(rule, from = Date.now()) {
  const r = rule || {};
  if (r.kind === 'hours') {
    const every = Math.max(1, Math.min(24, Number(r.every) || 1)) * 3600e3;
    const anchor = Number(r.anchor) || 0;
    if (!anchor || anchor > from) return anchor || from + every;
    return anchor + Math.ceil((from - anchor) / every) * every;
  }
  const [h, mi] = hm(r.time);
  const d = new Date(from);
  d.setSeconds(0, 0);
  for (let i = 0; i < 9; i++) {
    const c = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, h, mi, 0, 0);
    if (c.getTime() < from) continue;
    const wd = c.getDay();
    if (r.kind === 'weekdays' && (wd === 0 || wd === 6)) continue;
    if (r.kind === 'weekly' && wd !== (Number.isInteger(r.day) ? r.day : 1)) continue;
    return c.getTime();
  }
  return from + 86400e3;
}

/** The most recent time before `now` that `rule` fired (for catching up runs missed while Sway was closed). */
export function lastDue(rule, now = Date.now()) {
  // Step back a week and walk forward: cheap and handles every rule kind the same way.
  let t = nextRun(rule, now - 8 * 86400e3);
  let last = null;
  for (let i = 0; i < 400 && t <= now; i++) {
    last = t;
    t = nextRun(rule, t + 60e3);
  }
  return last;
}

function clock(time) {
  const [h, mi] = hm(time);
  const d = new Date(2000, 0, 1, h, mi);
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** "Every weekday at 9:00 AM". */
export function describe(rule) {
  const r = rule || {};
  switch (r.kind) {
    case 'hours': return Number(r.every) === 1 ? 'Every hour' : `Every ${r.every} hours`;
    case 'weekdays': return `Every weekday at ${clock(r.time)}`;
    case 'weekly': return `Every ${DAY_NAMES[Number.isInteger(r.day) ? r.day : 1]} at ${clock(r.time)}`;
    default: return `Every day at ${clock(r.time)}`;
  }
}

function parseClock(s) {
  const m = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\b/i.exec(s);
  if (!m) return null;
  let h = Number(m[1]);
  const mi = Number(m[2] || 0);
  const ap = (m[3] || '').toLowerCase().replace(/\./g, '');
  if (h > 23 || mi > 59) return null;
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
}

/**
 * Plain English to a rule: "every weekday at 9am", "daily 18:30", "every monday 10am", "every 3 hours", "hourly",
 * "every morning", "every night". Returns null when it can't tell.
 */
export function parseWhen(text) {
  const s = String(text || '').toLowerCase().trim();
  if (!s) return null;
  const hours = /every\s+(\d{1,2})\s*(?:h|hrs?|hours?)\b/.exec(s);
  if (hours) return { kind: 'hours', every: Math.max(1, Math.min(24, Number(hours[1]))) };
  if (/\b(hourly|every hour)\b/.test(s)) return { kind: 'hours', every: 1 };
  let time = parseClock(s.replace(/every\s+\d+\s*(?:h|hours?)/, ''));
  if (!time) {
    if (/\bmorning\b/.test(s)) time = '09:00';
    else if (/\b(evening)\b/.test(s)) time = '18:00';
    else if (/\b(night|nightly|overnight)\b/.test(s)) time = '02:00';
    else if (/\b(noon|lunch)\b/.test(s)) time = '12:00';
  }
  const day = DAY_NAMES.findIndex((d) => new RegExp(`\\b${d.toLowerCase()}s?\\b|\\b${d.slice(0, 3).toLowerCase()}\\b`).test(s));
  if (/\b(weekdays?|work ?days?|mon(day)?\s*-\s*fri(day)?)\b/.test(s)) return { kind: 'weekdays', time: time || '09:00' };
  if (day >= 0) return { kind: 'weekly', day, time: time || '09:00' };
  if (/\b(weekly|every week)\b/.test(s)) return { kind: 'weekly', day: 1, time: time || '09:00' };
  if (time || /\b(daily|every day|each day|nightly|every (morning|night|evening))\b/.test(s)) return { kind: 'daily', time: time || '09:00' };
  return null;
}

/** "/schedule every weekday at 9am: fix the failing tests" → { rule, task } (null if the "when" part isn't clear). */
export function parseScheduleCommand(text) {
  const s = String(text || '').trim();
  // Split at a colon or dash followed by a space (a clock time like 9:30 has no space after its colon).
  for (const m of s.matchAll(/\s*(?::|—|–|\s-)\s+/g)) {
    const rule = parseWhen(s.slice(0, m.index));
    const task = s.slice(m.index + m[0].length).trim();
    if (rule && task) return { rule, task };
  }
  return null;
}
