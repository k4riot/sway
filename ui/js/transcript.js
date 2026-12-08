// Transcript: renders stored messages and live streaming events from pi.

import { explainError, isTransient, ACTION_LABELS } from './errors.js';
import { startersFor } from './starters.js';
import { h, ICONS, copyText, lightbox, toast, fmtTokens, fmtCost } from './ui.js';
import { invoke } from './bridge.js';
import { renderMarkdown, ToolCard, stripAnsi, mediaEl } from './render.js';

const STICK_PX = 80;

export class Transcript {
  constructor(el, app) {
    this.el = el;
    this.app = app;
    this.tools = new Map();
    this.live = null;
    this.bash = new Map();
    this.stick = true;
    this.working = h('div.working', h('span.dots', h('span'), h('span'), h('span')), h('span.wlabel', 'Working…'));
    this.jump = document.getElementById('jump-bottom');
    el.addEventListener('scroll', () => {
      this.stick = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX;
      this.jump.hidden = this.stick;
    });
    this.jump.addEventListener('click', () => this.scrollToEnd(true));
  }

  scrollToEnd(force = false) {
    if (!force && !this.stick) return;
    requestAnimationFrame(() => { this.el.scrollTop = this.el.scrollHeight; });
    this.stick = true;
    this.jump.hidden = true;
  }

  clear() {
    this.el.replaceChildren();
    this.tools.clear();
    this.bash.clear();
    this.live = null;
  }

  add(node) {
    if (this.working.isConnected) this.el.insertBefore(node, this.working);
    else this.el.append(node);
    this.el.querySelector('.empty-state')?.remove();
    this.scrollToEnd();
    return node;
  }

  showEmpty(cwd) {
    const box = h('div.starters');
    const fill = (starters) => box.replaceChildren(...starters.map(([t, p]) => h('button.starter', { on: { click: () => this.app.composer.setText(p, true) } }, h('b', t), p)));
    fill(startersFor(['?']));
    this.el.replaceChildren(h('div.empty-state',
      h('div.big-pi', { html: ICONS.sway }),
      h('h1', 'What should we build?'),
      h('p', cwd ? `Working in ${cwd}` : 'Open a folder to get started'),
      box));
    // Starters that fit this kind of project (from its files).
    if (cwd) invoke('project_files', { cwd }).then((files) => { if (box.isConnected) fill(startersFor(files || [])); }).catch(() => {});
  }

  setWorking(on, label = 'Working…') {
    if (!on) { this.working.remove(); return; }
    this.working.querySelector('.wlabel').textContent = label;
    if (!this.working.isConnected || this.working.nextSibling) this.el.append(this.working);
    this.scrollToEnd();
  }

  // ---------------------------------------------------------- full render
  renderAll(messages) {
    this.clear();
    if (!messages?.length) { this.showEmpty(this.app.state.cwd); return; }
    const frag = document.createDocumentFragment();
    const prev = this.add;
    this.add = (n) => { frag.append(n); return n; };
    for (const m of messages) this.addMessage(m);
    this.add = prev;
    this.el.append(frag);
    this.scrollToEnd(true);
  }

  addMessage(m) {
    switch (m?.role) {
      case 'user': return this.addUser(m);
      case 'assistant': { const b = this.#assistantShell(m); this.#finalizeAssistant(b, m); return b.el; }
      case 'toolResult': return this.#attachResult(m);
      case 'bashExecution': return this.#addBashMessage(m);
      case 'custom': return m.display ? this.#addCustom(m) : null;
      case 'compactionSummary': return this.#addSummary('Older messages condensed (full history kept, searchable)', m.summary, m.tokensBefore);
      case 'branchSummary': return this.#addSummary('Branch summary', m.summary);
      default: return null;
    }
  }

  addUser(m) {
    const { text, images } = splitContent(m.content);
    // Sway's own follow-ups (retries, hand-offs, advisor): a compact line you can expand.
    const sw = /^\[Sway\] /.exec(text || '') || /^(?=You are taking over a coding task from )/.exec(text || '');
    if (sw) {
      const body = text.slice(sw[0].length);
      const label = /^A check of your work|^A reviewer checked/.test(body) ? 'Sway · sent back to finish it properly'
        : /^You are taking over a coding task from (.+?), which/.test(body) ? `Sway · taking over from ${/^You are taking over a coding task from (.+?), which/.exec(body)[1]}`
        : /^You are taking over/.test(body) ? 'Sway · a stronger model takes over'
        : /^Another model declined/.test(body) ? 'Sway · another model takes over (the last one declined)'
        : /previous model (hit|failed)|^Continue with my previous request/.test(body) ? 'Sway · another model takes over (provider error)'
        : /^ADVISOR/.test(body) ? 'Sway · advisor review'
        : /^Apply the advisor/.test(body) ? "Sway · applying the advisor's advice"
        : 'Sway · follow-up';
      const full = h('pre.ap-prompt', { hidden: true }, body);
      const line = h('button.ap-line.sw-line', { type: 'button', title: 'Show what Sway sent', on: { click: () => { full.hidden = !full.hidden; } } }, h('span.ap-dot'), label);
      return this.add(h('div.msg.msg-user.msg-ap', line, full));
    }
    // Autopilot's own prompts: a compact, expandable line (the interview one still shows your request).
    const ap = /^\[Sway Autopilot\] /.exec(text || '');
    if (ap) {
      const body = text.slice(ap[0].length);
      const task = /^Autopilot is on\.[\s\S]*?"""\n([\s\S]*?)\n"""/.exec(body)?.[1];
      const round = /^Autopilot round (\d+)/.exec(body)?.[1];
      const label = round ? `Autopilot · round ${round}: audit and improve`
        : /^Autopilot is on/.test(body) ? 'Autopilot · interview for the spec'
        : /^Autopilot has been turned off/.test(body) ? 'Autopilot · final pass to a finished result'
        : 'Autopilot · build to the spec';
      const full = h('pre.ap-prompt', { hidden: true }, body);
      const line = h('button.ap-line', { type: 'button', title: 'Show the instructions Autopilot sent', on: { click: () => { full.hidden = !full.hidden; } } }, h('span.ap-dot'), label);
      return this.add(h('div.msg.msg-user.msg-ap', task ? h('div.bubble', task) : null, line, full));
    }
    // Work modes put their instructions in front of your message: show your words, with a small tag.
    const mode = /^\[Sway mode: ([^\]]+)\] [\s\S]*?\n\n/.exec(text || '');
    if (mode) {
      const rest = text.slice(mode[0].length);
      const el = this.addUser({ ...m, content: typeof m.content === 'string' ? rest : (m.content || []).map((c) => (c.type === 'text' ? { ...c, text: rest } : c)) });
      el?.prepend?.(h('div.mode-tag', mode[1]));
      return el;
    }
    const { clean, files } = splitAttachments(text);
    const wrap = h('div.msg.msg-user');
    if (files.length) {
      wrap.append(h('div.user-files', files.map((f) => h('button.ufile', {
        title: `${f.path}\nClick to open · right-click to show in folder`,
        on: {
          click: () => invoke('open_path', { path: f.path }).catch((e) => toast(String(e), 'error')),
          contextmenu: (e) => { e.preventDefault(); invoke('reveal_path', { path: f.path }).catch(() => {}); },
        },
      }, h('span.ufile-ico', f.kind === 'folder' ? '📁' : f.kind === 'image' ? '🖼' : f.kind === 'video' ? '🎞' : f.kind === 'audio' ? '🎵' : '📄'),
        h('span.ufile-name', f.path.split(/[\\/]/).pop() || f.path),
        f.lines ? h('span.ufile-meta', `${f.lines} lines`) : null))));
    }
    if (images.length) {
      wrap.append(h('div.user-media', images.map((im) => {
        const src = `data:${im.mimeType};base64,${im.data}`;
        return h('img', { src, on: { click: () => lightbox(src) } });
      })));
    }
    if (clean) {
      const bubble = h('div.bubble', clean);
      wrap.append(bubble);
      if (clean.length > 1400) {
        bubble.classList.add('clamped');
        const more = h('button.bubble-more', { on: { click: () => { bubble.classList.toggle('clamped'); more.textContent = bubble.classList.contains('clamped') ? 'Show more' : 'Show less'; } } }, 'Show more');
        wrap.append(more);
      }
    }
    if (clean && this.app?.pins) wrap.append(h('button.rw-btn.pin-btn', { title: 'Pin to the top of this chat', on: { click: () => this.app.pins.toggle(clean, 'user') } }, '📌 Pin'));
    if (text && !text.startsWith('/') && this.app?.rewind) {
      wrap.append(h('button.rw-btn', { title: 'Rewind your files to before this message', on: { click: () => this.app.rewind.toHere(text) } },
        h('span', { html: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>' }), 'Rewind'));
    }
    return this.add(wrap);
  }

  #assistantShell(m) {
    const body = h('div.a-body');
    const foot = h('div.a-foot');
    const el = h('div.msg.msg-assistant',
      h('div.a-head', h('span.avatar', 'π'), h('span.a-model', { title: m?.provider ? `${m.provider}/${m.model}` : '' }, this.#modelName(m))),
      body, foot);
    this.add(el);
    return { el, body, foot, blocks: [], msg: m };
  }

  /** A failed request in plain words, with the buttons that fix it (and one automatic retry for a blip). */
  #errorCard(m, live) {
    const e = explainError(m.errorMessage, m.provider);
    const app = this.app;
    const run = {
      signin: () => app.connect?.show(),
      providers: () => app.connect?.show(),
      switch: (btn) => import('./chatplus.js').then((mod) => mod.retryWithMenu(app, btn)),
      compact: () => app.compact?.(),
      retry: () => app.retryLast(),
    };
    const details = h('details.err-details', h('summary', 'Details'), h('pre', String(m.errorMessage).slice(0, 2000)));
    const actions = h('div.alert-actions', ...e.actions.map((a) => { const btn = h('button.btn.sm' + (a === e.actions[0] ? '.primary' : ''), { on: { click: () => run[a]?.(btn) } }, ACTION_LABELS[a]); return btn; }));
    const card = h('div.alert.err', h('span', { html: ICONS.error }), h('div.alert-body', h('b', e.title + '. '), e.help, details), actions);
    // A dropped connection or an overloaded server is usually gone a few seconds later: retry once by itself.
    if (live && isTransient(m.errorMessage) && app?.retryLast && !app.routeRun && !app.state.isStreaming && this.autoRetried !== app.lastPrompt?.message) {
      this.autoRetried = app.lastPrompt?.message;
      let left = 5;
      const note = h('div.err-auto', `Retrying by itself in ${left}s… `, h('button.cx-link', { on: { click: () => { clearInterval(t); note.remove(); } } }, 'Cancel'));
      card.querySelector('.alert-body').append(note);
      const t = setInterval(() => { left -= 1; note.firstChild.textContent = `Retrying by itself in ${left}s… `; if (left <= 0) { clearInterval(t); note.remove(); if (!app.state.isStreaming) app.retryLast(); } }, 1000);
    }
    return card;
  }

  /** The display name of the model that wrote a message (routing can switch models mid-chat). */
  #modelName(m) {
    const id = m?.model;
    if (!id) return this.app?.state.model?.name || 'pi';
    const cur = this.app?.state.model;
    if (cur?.id === id && cur.name) return cur.name;
    const all = this.app?.modelsCache?.all || [];
    const hit = all.find((x) => x.id === id && (!m.provider || x.provider === m.provider)) || all.find((x) => x.id === id);
    return hit?.name || id;
  }

  // ---------------------------------------------------------- streaming
  startAssistant(m) {
    this.live = this.#assistantShell(m);
    this.setWorking(true, 'Thinking…');
  }

  assistantEvent(ev) {
    if (!this.live) this.startAssistant({ model: this.app.state.model?.id });
    const b = this.live;
    const i = ev.contentIndex ?? 0;
    switch (ev.type) {
      case 'text_start': this.#block(b, i, 'text'); break;
      case 'text_delta': { const blk = this.#block(b, i, 'text'); blk.buf += ev.delta || ''; this.#schedule(blk); this.setWorking(false); break; }
      case 'text_end': { const blk = this.#block(b, i, 'text'); blk.buf = ev.content ?? blk.buf; this.#flush(blk, true); break; }
      case 'thinking_start': this.#block(b, i, 'thinking'); this.setWorking(false); break;
      case 'thinking_delta': { const blk = this.#block(b, i, 'thinking'); blk.buf += ev.delta || ''; this.#schedule(blk); break; }
      case 'thinking_end': { const blk = this.#block(b, i, 'thinking'); blk.buf = ev.content ?? blk.buf; this.#flush(blk, true); blk.el.classList.remove('live'); break; }
      case 'toolcall_start': {
        const blk = this.#block(b, i, 'toolCall', { id: ev.id, name: ev.toolName });
        this.setWorking(false);
        if (blk.card && ev.id) this.tools.set(ev.id, blk.card);
        break;
      }
      case 'toolcall_delta': { const blk = this.#block(b, i, 'toolCall'); blk.card?.appendArgs(ev.delta || ''); this.scrollToEnd(); break; }
      case 'toolcall_end': {
        const call = ev.toolCall || {};
        const blk = this.#block(b, i, 'toolCall', { id: call.id, name: call.name });
        if (call.id) this.tools.set(call.id, blk.card);
        blk.card.setCall(call);
        this.app.onToolCall?.(call);
        break;
      }
    }
  }

  endAssistant(m) {
    const b = this.live || this.#assistantShell(m);
    this.live = null;
    this.#finalizeAssistant(b, m, true);
    this.setWorking(this.app.state.isStreaming, 'Working…');
  }

  #block(b, i, type, info = {}) {
    let blk = b.blocks[i];
    if (blk && blk.type === type) return blk;
    if (type === 'text') {
      blk = { type, buf: '', el: h('div.md.cursor') };
    } else if (type === 'thinking') {
      const md = h('div.md');
      const el = h('details.thinking.live', { open: this.app.settings.showThinking },
        h('summary', h('span', { html: ICONS.chevron }), h('span.lbl', 'Thinking')), md);
      blk = { type, buf: '', el, md };
    } else {
      const card = this.tools.get(info.id) || new ToolCard(info.id, info.name || 'tool', { expand: this.app.settings.expandTools });
      blk = { type, card, el: card.el };
    }
    b.blocks[i] = blk;
    // keep visual order by content index
    const next = b.blocks.slice(i + 1).find((x) => x?.el?.isConnected);
    if (next) b.body.insertBefore(blk.el, next.el); else b.body.append(blk.el);
    this.scrollToEnd();
    return blk;
  }

  #schedule(blk) {
    if (blk.raf) return;
    blk.raf = requestAnimationFrame(() => { blk.raf = 0; this.#flush(blk, false); });
  }

  #flush(blk, final) {
    if (blk.raf) { cancelAnimationFrame(blk.raf); blk.raf = 0; }
    if (blk.type === 'text') {
      renderMarkdown(blk.el, blk.buf, { final });
      blk.el.classList.toggle('cursor', !final);
    } else if (blk.type === 'thinking') {
      renderMarkdown(blk.md, blk.buf, { final });
    }
    this.scrollToEnd();
  }

  #finalizeAssistant(b, m, live = false) {
    const content = Array.isArray(m?.content) ? m.content : [];
    content.forEach((c, i) => {
      if (c.type === 'text') {
        const blk = this.#block(b, i, 'text');
        blk.buf = c.text || '';
        this.#flush(blk, true);
        if (!blk.buf.trim()) blk.el.remove();
      } else if (c.type === 'thinking') {
        const blk = this.#block(b, i, 'thinking');
        blk.buf = c.thinking || (c.redacted ? '_Reasoning hidden by the provider._' : '');
        this.#flush(blk, true);
        blk.el.classList.remove('live');
        if (!blk.buf.trim()) blk.el.remove();
      } else if (c.type === 'toolCall') {
        const blk = this.#block(b, i, 'toolCall', { id: c.id, name: c.name });
        if (c.id) this.tools.set(c.id, blk.card);
        blk.card.setCall(c);
      }
    });
    b.el.querySelectorAll('.cursor').forEach((e) => e.classList.remove('cursor'));
    if (m?.model) b.el.querySelector('.a-model').textContent = m.model;

    if (m?.stopReason === 'error' && m.errorMessage) {
      b.body.append(this.#errorCard(m, live));
    } else if (m?.stopReason === 'aborted') {
      b.body.append(h('div.a-stopped', h('span', 'Stopped.'), this.app?.sendPrompt ? h('button.btn.sm', { title: 'Pick up exactly where it stopped', on: { click: () => this.app.sendPrompt('Continue from exactly where you stopped.', []) } }, 'Continue') : null));
    } else if (m?.stopReason === 'length') {
      b.body.append(h('div.alert.warn', h('span', { html: ICONS.warning }), h('div.alert-body', 'Response hit the output token limit.')));
    }

    const text = content.filter((c) => c.type === 'text').map((c) => c.text).join('\n\n').trim();
    b.foot.replaceChildren();
    if (text) {
      const btn = h('button.icon-btn', { title: 'Copy response', html: ICONS.copy });
      btn.addEventListener('click', async () => { await copyText(text); btn.innerHTML = ICONS.check; setTimeout(() => (btn.innerHTML = ICONS.copy), 1200); });
      b.foot.append(btn);
      b.foot.append(h('button.icon-btn', { title: 'Pin to the top of this chat', on: { click: () => this.app?.pins?.toggle(text, 'assistant') } }, h('span.pin-glyph', '📌')));
    }
    if (this.app?.chooseModel && m?.role === 'assistant') {
      const rb = h('button.icon-btn.retry-with', { title: 'Retry with another model', html: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>' });
      rb.addEventListener('click', () => import('./chatplus.js').then((mod) => mod.retryWithMenu(this.app, rb)));
      b.foot.append(rb);
    }
    const u = m?.usage;
    if (u && (u.input || u.output)) {
      b.foot.append(h('span.a-usage', `${fmtTokens(u.input + (u.cacheRead || 0))} in · ${fmtTokens(u.output)} out${u.cost?.total ? ' · ' + fmtCost(u.cost.total) : ''}`));
    }
    if (!b.body.children.length) b.el.remove();
  }

  // ---------------------------------------------------------- tools
  #card(id, name) {
    let card = this.tools.get(id);
    if (!card) {
      card = new ToolCard(id, name || 'tool', { expand: this.app.settings.expandTools });
      this.tools.set(id, card);
      this.add(h('div.msg', card.el));
    }
    return card;
  }
  toolStart(ev) { this.#card(ev.toolCallId, ev.toolName).start(ev.args); this.setWorking(true, `Running ${ev.toolName}…`); }
  toolUpdate(ev) { this.#card(ev.toolCallId, ev.toolName).update(ev.partialResult); this.scrollToEnd(); }
  toolEnd(ev) {
    this.#card(ev.toolCallId, ev.toolName).finish(ev.result, ev.isError, ev.durationMs);
    this.setWorking(this.app.state.isStreaming, 'Working…');
    this.scrollToEnd();
  }
  #attachResult(m) {
    const card = this.#card(m.toolCallId, m.toolName);
    if (card.status !== 'ok' && card.status !== 'error') card.finish(m, m.isError);
    return null;
  }
  setExpandAll(expand) { for (const c of this.tools.values()) c.setExpandDefault(expand); }

  // ---------------------------------------------------------- bash (!cmd)
  startBash(id, command) {
    const pre = h('pre');
    const exit = h('span.exit', h('span.spinner'));
    const el = h('div.term', h('div.term-head', h('span', { html: ICONS.terminal }), h('span', '$ ' + command), exit), pre);
    this.add(el);
    this.bash.set(id, { el, pre, exit, buf: '' });
  }
  bashDelta(id, delta) {
    const b = this.bash.get(id);
    if (!b) return;
    b.buf += delta;
    b.pre.textContent = stripAnsi(b.buf).slice(-200_000);
    b.pre.scrollTop = b.pre.scrollHeight;
    this.scrollToEnd();
  }
  endBash(id, result) {
    const b = this.bash.get(id);
    if (!b) return;
    if (result?.output != null && !b.buf) b.pre.textContent = stripAnsi(result.output);
    if (!b.pre.textContent) b.pre.remove();
    const code = result?.cancelled ? 'cancelled' : result?.exitCode != null ? `exit ${result.exitCode}` : '';
    b.exit.replaceChildren(code);
    if (result?.exitCode) b.exit.style.color = 'var(--err)';
    this.bash.delete(id);
  }
  #addBashMessage(m) {
    const pre = h('pre', stripAnsi(m.output || ''));
    return this.add(h('div.term',
      h('div.term-head', h('span', { html: ICONS.terminal }), h('span', '$ ' + m.command),
        h('span.exit', m.cancelled ? 'cancelled' : m.exitCode != null ? `exit ${m.exitCode}` : '', m.excludeFromContext ? ' · not in context' : '')),
      m.output ? pre : null));
  }

  // ---------------------------------------------------------- misc
  #addCustom(m) {
    const { text, images } = splitContent(m.content);
    const md = h('div.md');
    renderMarkdown(md, text);
    return this.add(h('div.note-card', h('div.note-type', m.customType || 'extension'), md,
      images.length ? h('div.media-grid', images.map((im) => mediaEl(`data:${im.mimeType};base64,${im.data}`, { caption: false }))) : null));
  }

  #addSummary(label, summary, tokensBefore) {
    const box = h('div.summary-box', { hidden: true });
    const md = h('div.md.note-card');
    renderMarkdown(md, summary || '');
    box.append(md);
    const btn = h('button', { on: { click: () => { box.hidden = !box.hidden; } } }, `${label}${tokensBefore ? ` · ${fmtTokens(tokensBefore)} tokens before` : ''} · view summary`);
    this.add(h('div.divider', btn));
    return this.add(box);
  }

  notice(kind, html, actions = []) {
    this.app?.activity?.log(kind === 'err' ? 'err' : kind === 'warn' ? 'warn' : 'info', String(html).replace(/<[^>]+>/g, ''), '');
    const el = h('div.alert.' + kind, { style: { marginBottom: '18px' } },
      h('span', { html: ICONS[kind === 'err' ? 'error' : kind === 'warn' ? 'warning' : 'info'] }),
      h('div.alert-body', { html }),
      actions.length ? h('div.alert-actions', actions.map((a) => h('button.btn.sm', { on: { click: a.run } }, a.label))) : null);
    return this.add(el);
  }

  divider(text) { return this.add(h('div.divider', h('span', text))); }

  /** A colored start/finish/stop/error marker in the chat. */
  lifecycle(kind, text, detail = '') {
    const icon = { start: '▶', ok: '✓', stop: '■', err: '✕', warn: '!' }[kind] || '•';
    return this.add(h('div.life.life-' + kind, h('span.life-ico', icon), h('span.life-text', text), detail ? h('span.life-detail', detail) : null, h('span.life-time', new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }))));
  }

  /** Small inline note for auto-route decisions ("Routed to X · quick task"). */
  routeNote(text, reason, kind = 'info') {
    this.app?.live?.onRoute(text, reason, kind);
    this.app?.activity?.log('route', text, reason || '');
    return this.add(h('div.route-note.' + kind,
      h('span', { html: '<svg viewBox="0 0 24 24"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="12" r="2.5"/><path d="M8.5 6H11a3 3 0 0 1 3 3 3 3 0 0 0 3 3M8.5 18H11a3 3 0 0 0 3-3 3 3 0 0 1 3-3"/></svg>' }),
      h('span.rn-text', text), reason ? h('span.rn-reason', reason) : null));
  }
}

export function splitContent(content) {
  if (typeof content === 'string') return { text: content, images: [] };
  const arr = Array.isArray(content) ? content : [];
  return {
    text: arr.filter((b) => b?.type === 'text').map((b) => b.text).join('\n'),
    images: arr.filter((b) => b?.type === 'image'),
  };
}

/**
 * Pulls Sway's attachment markers out of a user message so the bubble shows only what you typed and the
 * files show as chips. The model still gets the full text (paths and inlined file contents).
 */
export function splitAttachments(text) {
  const files = [];
  let t = String(text || '');
  t = t.replace(/<file path="([^"]+)">\n([\s\S]*?)\n<\/file>(\n\(file truncated\))?/g, (_, path, body) => {
    files.push({ kind: 'text', path, lines: Math.max(0, body.split('\n').length - 2) });
    return '';
  });
  t = t.replace(/\[Attached (file|folder|image|audio file|video): ([^\]\n]+?)(?: \([^)]*\))?(?: — [^\]]*)?\]/g, (_, kind, path) => {
    files.push({ kind: kind === 'audio file' ? 'audio' : kind, path: path.trim() });
    return '';
  });
  t = t.replace(/^Attached files? \(read them with your tools\):\s*$/gm, '');
  return { clean: t.replace(/\n{3,}/g, '\n\n').trim(), files };
}
