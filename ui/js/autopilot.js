// Autopilot: one switch next to the Sway logo.
//
// On  → your next prompt starts an in-depth interview (quality bar, every spec) that becomes a written spec.
//       Then Sway says you can leave, and builds, tests, looks at and improves the work round after round,
//       never stopping on its own: questions it asks while you're away answer themselves after a countdown.
// Off → it finishes the round it's on, then does a final pass so the result is complete and ready to use.

import { h, toast } from './ui.js';

const SPEC = '.sway/spec.md';
const LOG = '.sway/autopilot-log.md';
const MARK = 'AUTOPILOT-SPEC-READY';
const GAP_MS = 4e3; // breathing room between rounds
const RETRY_MS = 90e3; // after a provider error ended a round

const TAG = '[Sway Autopilot] ';
const INTERVIEW = (task) => `Autopilot is on. Before any building, interview me in depth so the result can be exactly what I want, to a professional standard. This is the one time to ask a lot: asking well now is what lets you work alone afterwards.

My request:
"""
${task}
"""

How to run the interview:
1. First look at what exists (the project folder, files, git history) so you don't ask what you can see, and research anything you'd otherwise guess.
2. Then ask me questions ONE AT A TIME with ask_user, each with 2 to 5 concrete clickable options (your recommendation first, saying why) plus my own answer. Ask between 12 and 25 questions, as many as this request needs to leave nothing to guess. Build on my earlier answers.
3. Cover, as far as they apply: the goal and who it's for; every feature and behaviour that must be there (and what must NOT); the quality bar (what "perfect" means to me, any reference I'd compare it to); look and feel (style, colours, layout, motion, sizes); platforms, tech and constraints; performance targets; data, accounts and integrations; edge cases and error handling; how it will be tested and what proves it works (acceptance checks); how I'll run or use it at the end; what to do when you're unsure later.
4. Don't build anything yet and don't write code.
5. When you have it all, write the full spec to ${SPEC} (create the folder): goal, every requirement as a checklist, the quality bar, look and feel, tech, acceptance tests, and "decide this way when unsure" rules. Show me a short summary of it.
6. End your final message with the line ${MARK}`;

const BUILD = (task) => `Autopilot: the interview is done and the spec is in ${SPEC}. I'm away now. Build the whole thing to that spec, on this PC, to a professional standard.

My original request: "${task}"

- Read ${SPEC} first and treat every line as a requirement. Plan with the progress tool.
- Don't stop to ask me anything: when unsure, follow the spec's "decide this way" rules or take the choice that best serves the goal, and note it in ${LOG}.
- Write real tests and run them; build it; run it and look at it (screenshots), use it like I would, and fix what looks or behaves wrong.
- Commit as you go. Keep ${LOG} up to date: what's done, what you verified, what's next.`;

const ROUND = (task, n) => `Autopilot round ${n}. I'm still away. Nothing is ever "finished" in Autopilot: make it better.

1. Re-read ${SPEC} and ${LOG}.
2. Audit the current state like a demanding reviewer who wants it perfect: run every test and the build, run the app and look at it (screenshots), use every feature like I would, try edge cases and bad input, and compare against the spec and the quality bar line by line.
3. List what you find, most important first: unmet requirements, bugs, failing or missing tests, anything that looks rough or off, slow parts, confusing UX, fragile code, missing error handling, and real improvements that would make it clearly better.
4. Fix and improve the most valuable items now, properly, with tests. Verify each for real.
5. Update ${LOG} (round ${n}: found, fixed, verified, next ideas) and commit.
Don't ask me anything; decide by the spec. Don't make changes for their own sake: every change must make it more correct, more robust, faster, clearer or nicer to use.
Original request: "${task}"`;

const FINISH = (task) => `Autopilot has been turned off. Bring everything to a finished, final state so I only have to test or use it.

- Complete or cleanly remove anything half-done. No placeholders, TODOs, debug output or dead code left.
- Run the full test suite and the build; everything must pass. Run it and look at it one last time and fix anything off.
- Make it easy to use: a clear README (what it is, how to run or install it, how to use every feature, how to run the tests), and any start script it needs.
- Check every requirement in ${SPEC} is met; list any that couldn't be, and why.
- Commit, then give me a final summary: what was built, how to run and use it, what you verified (tests, build, what you saw), and anything I should know.
Original request: "${task}"`;

export class Autopilot {
  constructor(app) {
    this.app = app;
    this.on = false;
    this.phase = 'off'; // off | armed | interview | building | finishing
    this.task = '';
    this.round = 0;
    this.paused = false;
    this.finalSent = false;
    this.timer = null;
    this.errors = 0;
    this.btn = null;
  }

  mount() {
    const top = document.querySelector('#sidebar .sb-top');
    const brand = top?.querySelector('.brand');
    if (!brand) return;
    this.btn = h('button.ap-btn', { type: 'button', 'aria-pressed': 'false', on: { click: () => this.toggle() } },
      h('span.ap-ico', { html: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 8.5a3.5 3.5 0 1 0 0 7c2.5 0 3.5-2 5.5-3.5s3-3.5 5.5-3.5a3.5 3.5 0 1 1 0 7c-2.5 0-3.5-2-5.5-3.5S9 8.5 6.5 8.5z"/></svg>' }),
      h('span.ap-label', 'Auto'));
    brand.after(this.btn);
    this.render();
  }

  get active() { return this.on && (this.phase === 'interview' || this.phase === 'building' || this.phase === 'finishing'); }
  /** Questions asked after the interview answer themselves: nobody's there. */
  get unattended() { return (this.on && this.phase === 'building') || this.phase === 'finishing'; }

  render() {
    const b = this.btn;
    if (!b) return;
    b.classList.toggle('on', this.on);
    b.classList.toggle('running', this.on && (this.phase === 'building' || this.phase === 'interview') && !this.paused);
    b.classList.toggle('finishing', this.phase === 'finishing');
    b.setAttribute('aria-pressed', String(this.on));
    const label = b.querySelector('.ap-label');
    label.textContent = this.phase === 'finishing' ? 'Finishing' : this.phase === 'building' ? (this.paused ? 'Paused' : this.round ? `Round ${this.round}` : 'Building') : this.phase === 'interview' ? 'Q&A' : 'Auto';
    b.title = !this.on && this.phase !== 'finishing'
      ? 'Autopilot (off). Turn on, then describe what you want: Sway interviews you in depth, then builds and keeps improving it on its own until you turn it off.'
      : this.phase === 'armed' ? 'Autopilot is on: your next message starts the interview. Click to turn off.'
      : this.phase === 'interview' ? 'Autopilot: interviewing you for the spec. Click to turn off.'
      : this.phase === 'finishing' ? 'Autopilot is wrapping up into a finished result.'
      : `Autopilot is working${this.round ? ` (round ${this.round})` : ''}${this.paused ? ', paused' : ''}. Click to turn off and get the finished result.`;
  }

  toggle() {
    if (this.phase === 'finishing') { toast('Autopilot is already wrapping up.', 'info'); return; }
    if (!this.on) {
      this.on = true;
      this.phase = this.app.state.isStreaming ? 'building' : 'armed';
      if (this.phase === 'building') this.task = this.task || String(this.app.routeRun?.ctx?.message || this.app.lastPrompt?.message || '');
      this.app.transcript.notice('info', this.phase === 'armed'
        ? '<b>Autopilot on.</b> Describe what you want. Sway will interview you in depth first, then build it and keep improving it on its own until you turn Autopilot off.'
        : '<b>Autopilot on.</b> When this run ends, Sway keeps improving the work on its own until you turn Autopilot off.');
      this.app.activity?.log('info', 'Autopilot on');
    } else {
      this.on = false;
      clearTimeout(this.timer);
      if (this.phase === 'building') {
        this.phase = 'finishing';
        this.finalSent = false;
        this.app.transcript.notice('info', '<b>Autopilot off.</b> Sway is finishing the round it\'s on, then bringing everything to a final, ready-to-use state.');
        if (!this.app.state.isStreaming) this.#finish();
      } else {
        if (this.phase === 'interview') this.app.transcript.notice('info', '<b>Autopilot off.</b> The interview stops here; carry on as a normal chat.');
        this.phase = 'off';
      }
      this.app.activity?.log('info', 'Autopilot off');
    }
    this.render();
  }

  /** New chat: an armed or running Autopilot starts over with the next prompt. */
  reset() {
    clearTimeout(this.timer);
    this.round = 0; this.task = ''; this.paused = false; this.errors = 0; this.finalSent = false;
    this.phase = this.on ? 'armed' : 'off';
    this.render();
  }

  /** Called with every prompt you send. Returns the message to really send. */
  wrap(message) {
    if (String(message).startsWith('/')) return message;
    this.paused = false;
    clearTimeout(this.timer);
    if (this.on && this.phase === 'armed') {
      this.task = String(message);
      this.phase = 'interview';
      this.render();
      this.app.live?.onBrain?.('Autopilot: interviewing you for the spec');
      return TAG + INTERVIEW(this.task);
    }
    return message;
  }

  /**
   * A run ended without error. Returns true when Autopilot takes it from here (so no review or sign-off),
   * false to let Sway's normal quality check run.
   */
  settled(answer) {
    this.errors = 0;
    if (this.phase !== 'interview') return false;
    if (!new RegExp(MARK).test(String(answer || ''))) return true; // still interviewing (or it asked in text): your turn
    this.phase = 'building';
    this.render();
    this.app.transcript.notice('ok', '<b>Spec locked in. You can leave now.</b> Autopilot will build it, test it, look at it and keep improving it until you turn it off. Turn it off and it wraps everything up into a finished result.');
    this.app.notify?.send('done', 'Sway · Autopilot has what it needs', 'You can leave now. It keeps working until you turn Autopilot off.');
    this.#send(BUILD(this.task));
    return true;
  }

  /**
   * Sway's quality check is done with a run (passed, gave up, or wants your go-ahead). Returns true when
   * Autopilot carries on, instead of asking you to sign off.
   */
  next() {
    if (this.phase === 'finishing') {
      if (!this.finalSent) { this.#finish(); return true; }
      this.phase = 'off'; this.finalSent = false;
      this.render();
      this.app.notify?.send('done', 'Sway · Autopilot finished', 'The final result is ready to test and use.');
      return false; // the final result gets your normal sign-off
    }
    if (!this.on || this.phase !== 'building') return false;
    if (this.paused) return true;
    clearTimeout(this.timer);
    this.app.live?.onBrain?.(`Autopilot: next round in ${GAP_MS / 1000}s`);
    this.timer = setTimeout(() => {
      if (!this.on || this.phase !== 'building' || this.paused || this.app.state.isStreaming) return;
      const cap = Number(this.app.settings?.autopilot?.maxRounds) || 0;
      if (cap && this.round >= cap) {
        // The round limit you set: wrap up exactly as if you'd turned it off.
        this.app.transcript.notice('info', `<b>Autopilot reached your limit of ${cap} rounds</b> and is wrapping everything up into a finished result.`);
        this.on = false; this.phase = 'finishing'; this.finalSent = false; this.#finish();
        return;
      }
      this.round++;
      this.render();
      this.#send(ROUND(this.task, this.round));
    }, GAP_MS);
    return true;
  }

  /** How long an unattended question waits before the recommended answer is picked (0 = wait for you). */
  get autoPickMs() {
    const sec = this.app.settings?.autopilot?.autoPickSec;
    return (Number.isFinite(Number(sec)) ? Number(sec) : 60) * 1000;
  }

  /** You pressed Stop: Autopilot waits until you send something. */
  aborted() {
    if (!this.active) return;
    clearTimeout(this.timer);
    if (this.phase === 'finishing') return;
    this.paused = true;
    this.render();
    this.app.transcript.notice('info', '<b>Autopilot paused</b> because you stopped the run. Send a message (anything, even "go on") to carry on, or turn Autopilot off to finish up.');
  }

  /** A provider error ended the run and nothing could take over: try again in a bit, then pause. */
  failed() {
    if (!this.on || this.phase !== 'building') { if (this.phase === 'finishing') this.timer = setTimeout(() => this.#finish(), RETRY_MS); return; }
    this.errors++;
    clearTimeout(this.timer);
    if (this.errors >= 4) {
      this.paused = true; this.render();
      this.app.transcript.notice('warn', '<b>Autopilot paused:</b> the last 4 rounds ended with provider errors. Check your models or limits, then send a message to carry on.');
      this.app.notify?.send('error', 'Sway · Autopilot paused', 'Several rounds in a row ended with provider errors.');
      return;
    }
    this.timer = setTimeout(() => { if (this.on && !this.paused && !this.app.state.isStreaming) { this.round++; this.render(); this.#send(ROUND(this.task, this.round)); } }, RETRY_MS * this.errors);
  }

  #finish() {
    this.finalSent = true;
    this.render();
    this.#send(FINISH(this.task));
  }

  #send(message) {
    // Through sendPrompt so every round is routed, checked and failed over like any task.
    this.app.sendPrompt(TAG + message, [], 'auto', { autopilot: true }).catch?.((e) => toast(`Autopilot: ${e.message}`, 'error'));
  }
}
