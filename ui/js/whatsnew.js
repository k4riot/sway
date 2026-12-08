// "What's new" after an update: a short card with the highlights, shown once per new version.

import { h, modal } from './ui.js';

export const NOTES = {
  '1.2': [
    ['🆚', 'Compare models', 'Run one task on 2–4 models side by side, let an AI judge, keep the best (the new button by the chat box).'],
    ['⏰', 'Scheduled tasks', '/schedule every weekday at 9am: run the tests and fix anything that fails.'],
    ['🛡️', 'Safety guard', 'Sway asks before rm -rf, force-pushes and edits outside your project. Each task shows what changed, with Undo.'],
    ['@', 'Mention files', 'Type @ to attach a file from your project. Ctrl+F finds text in the chat; pin anything to the top.'],
    ['⌘', 'Find anything', 'Ctrl+K for every action, Ctrl+/ for shortcuts, /project for per-folder instructions and model.'],
    ['✨', 'Lots of polish', 'Clear errors with fix buttons, a tray icon, stars and archive in the sidebar, high contrast theme and more.'],
  ],
  '1.1': [
    ['🎬', 'Highlight reels', 'One click turns a finished task into a short video for TikTok, Shorts, Reels or X.'],
    ['🔀', 'Automatic hand-off', 'When Claude Code or Codex hits its usage limit, Sway carries on with the same task.'],
    ['🌙', 'Night shift', 'Queue tasks before bed; Sway waits out quota limits and keeps going.'],
  ],
};

/** Highlights for a version ("1.2.3" uses the "1.2" notes). */
export function notesFor(version) {
  const m = /^(\d+)\.(\d+)/.exec(String(version || ''));
  return m ? NOTES[`${m[1]}.${m[2]}`] || null : null;
}

/** Shows the card once after an update (never on a first install). */
export async function maybeShowWhatsNew(app) {
  const v = app.launch?.version;
  if (!v) return;
  const seen = app.settings.lastSeenVersion;
  if (seen === v) return;
  await app.updateSettings({ lastSeenVersion: v });
  if (!seen || !app.settings.setupDone) return;
  const notes = notesFor(v);
  if (!notes) return;
  const body = h('div.modal-body.wn-body', ...notes.map(([icon, title, text]) => h('div.wn-item', h('span.wn-ico', icon), h('div', h('b', title), h('p', text)))));
  const m = modal({ title: `What's new in Sway ${v}`, body, footer: [h('span.spacer'), h('button.btn.primary', { on: { click: () => m.close() } }, 'Nice')] });
}
