// Work modes: one click changes how the agent works for this chat. App builder (for people who don't code: plain
// words, always shows the result), Learning (explains each step), Bug hunter (reproduce with a failing test first),
// Data (analyse files, make charts), Docs (keep documentation in step). Plus reading replies aloud and one-click
// deploys.

import { h, toast, picker } from './ui.js';

export const MODES = {
  normal: { name: 'Normal', icon: '', desc: 'The agent works as usual.', text: '' },
  builder: {
    name: 'App builder', icon: '🧱', desc: 'For people who don\'t code: plain words, no jargon, and it always runs the app so you can see it.',
    text: 'I am not a programmer. Explain in plain, friendly words with no jargon and no code in your replies unless I ask. Make every decision a developer would make for me, choose simple, reliable tools, and when you finish, run the app (or open the page) so I can see it working, then tell me in one or two sentences what I can do with it now.',
  },
  learn: {
    name: 'Learning', icon: '🎓', desc: 'Explains what it does and why, step by step, for beginners.',
    text: 'I am learning to code. As you work, explain each step in simple terms: what you are doing, why, and what the important lines of code mean. Keep explanations short and concrete. At the end, give me one small exercise to try myself, related to what you just did.',
  },
  bugs: {
    name: 'Bug hunter', icon: '🐞', desc: 'Reproduces the problem with a failing test first, then fixes it and proves the fix.',
    text: 'Treat this as a bug report. First reproduce the problem: write a failing test (or a minimal script) that shows it. Then find the root cause (not just the symptom), fix it, and run the test again to prove it passes. Also run the rest of the tests. Finish with: the cause, the fix, and the proof.',
  },
  data: {
    name: 'Data', icon: '📊', desc: 'Analyse CSV, Excel, JSON or a database: answers, charts and cleaned files.',
    text: 'This is data work. Load the data with a script (Python with pandas, or whatever is installed), check its shape and quality first (missing values, odd types, duplicates), then answer the question with real numbers computed from the data, never estimates. Show results as a small table and, where it helps, a chart (save it as a PNG and show it). Save any cleaned or derived data as new files, never overwrite the original.',
  },
  game: {
    name: 'Game dev', icon: '🎮', desc: 'Knows Unity, Unreal, Godot, Roblox and web games: gameplay feel, performance and playtesting.',
    text: 'This is game development. Work out the engine from the project (Unity C#, Unreal C++/Blueprints, Godot GDScript, Roblox Luau, or a web game) and follow its conventions. Care about game feel (responsiveness, juice, clear feedback) and frame time: no allocations or expensive lookups in per-frame code, and never trust the client in multiplayer. For a web game, run it and check it plays; for an engine project, tell me exactly what to test in the editor and what I should see.',
  },
  docs: {
    name: 'Docs', icon: '📝', desc: 'Writes and updates documentation: README, comments, guides, kept in step with the code.',
    text: 'This is documentation work. Read the code first so everything you write is accurate. Write for a newcomer: short sentences, real examples that work, and the commands they actually need. Update the README and any docs this affects, and don\'t describe features that don\'t exist.',
  },
};

/** The message as sent, with the mode's instructions in front (slash commands are left alone). */
export function applyMode(mode, message) {
  const m = MODES[mode];
  if (!m?.text || String(message).startsWith('/') || String(message).startsWith('[Sway')) return message;
  return `[Sway mode: ${m.name}] ${m.text}\n\n${message}`;
}

/** The first sentence or two of a reply, without markdown, for reading aloud. */
export function speakable(text, max = 320) {
  const plain = String(text || '')
    .replace(/```[\s\S]*?```/g, ' (code) ')
    .replace(/^.*\|.*\|.*$/gm, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*[#>|-].*$/gm, (l) => l.replace(/^[\s#>|-]+/, ''))
    .replace(/[*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const sentences = plain.match(/[^.!?]+[.!?]+(\s|$)/g) || [plain];
  let out = '';
  for (const s of sentences) { if ((out + s).length > max && out) break; out += s; }
  return out.trim().slice(0, max + 40);
}

export class Modes {
  constructor(app) {
    this.app = app;
  }

  get current() { return MODES[this.app.settings.mode] ? this.app.settings.mode : 'normal'; }

  wrap(message) {
    const out = applyMode(this.current, message);
    // Linked folders (multi-repo work) for this project: tell the agent they're in scope.
    const key = String(this.app.state.cwd || '').replace(/[\\/]+$/, '').toLowerCase();
    const links = this.app.settings.projects?.[key]?.linked || [];
    if (!links.length || String(message).startsWith('/') || String(message).startsWith('[Sway')) return out;
    const note = `This task may also read and change these related projects when needed: ${links.join('; ')}. Keep changes in each project consistent with the others.`;
    if (out !== message) return out.replace(/^(\[Sway mode: [^\]]+)\] /, `$1 · ${links.length} linked] ${note} `);
    return `[Sway mode: ${links.length} linked folder${links.length === 1 ? '' : 's'}] ${note}\n\n${message}`;
  }

  async choose() {
    const items = Object.entries(MODES).map(([id, m]) => ({ id, title: `${m.icon ? `${m.icon} ` : ''}${m.name}`, sub: m.desc, current: id === this.current }));
    const it = await picker({ title: 'How should the agent work?', items, placeholder: 'Pick a mode…' });
    if (!it) return;
    await this.app.updateSettings({ mode: it.id });
    this.render();
    toast(it.id === 'normal' ? 'Normal mode.' : `${MODES[it.id].name} mode: ${MODES[it.id].desc}`, 'success', { timeout: 3500 });
  }

  render() {
    let chip = document.getElementById('mode-chip');
    const host = document.getElementById('composer-hint')?.parentElement;
    if (!chip && host) {
      chip = h('button#mode-chip.mode-chip', { title: 'Work mode', on: { click: () => this.choose() } });
      document.getElementById('composer-hint').before(chip);
    }
    if (!chip) return;
    const m = MODES[this.current];
    chip.textContent = this.current === 'normal' ? 'Mode' : `${m.icon} ${m.name}`;
    chip.classList.toggle('on', this.current !== 'normal');
    chip.title = `Work mode: ${m.name}. ${m.desc} Click to change.`;
  }

  /** Read a finished reply aloud (when turned on). */
  speak(text) {
    if (!this.app.settings.readAloud || !window.speechSynthesis) return;
    const s = speakable(text);
    if (!s) return;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(s);
      u.rate = 1.05;
      speechSynthesis.speak(u);
    } catch { /* no speech */ }
  }
}

/** The prompt for a one-click deploy, given which deploy tools are installed. */
export function deployPrompt(found, target = '') {
  const have = Object.entries(found || {}).filter(([, v]) => v).map(([k]) => k);
  return `Deploy this project${target ? ` to ${target}` : ''} so it has a public link I can share.

${have.length ? `Deploy tools already installed here: ${have.join(', ')}.` : 'No deploy tools are installed yet.'}
Pick the simplest option that fits the project: ${target ? `use ${target}` : 'a static site → GitHub Pages (if it\'s a GitHub repo) or Netlify / Vercel / Cloudflare Pages; a Node or full-stack app → Vercel or Netlify (or Cloudflare)'}.
- Build the project first and fix any build errors.
- If a tool needs me to sign in, run its login command and tell me exactly what to do in the browser, then wait for me.
- Never put secrets in the repo; use the platform's environment settings.
- When it's live, give me the public URL and check that it loads.`;
}
