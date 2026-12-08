// Review: every change since the last commit, file by file. Click any line to leave a comment; send the comments
// to the agent to address; commit; or open a GitHub pull request in one click (branch, push and PR). /issue <n>
// hands a GitHub issue to the agent, and the pull request then says "Closes #n".

import { invoke } from './bridge.js';
import { h, toast } from './ui.js';

/** Splits a unified diff into files with numbered rows: { path, rows: [{ kind, old, new, text }] }. */
export function parseDiff(patch) {
  const files = [];
  let f = null;
  let o = 0, n = 0;
  for (const line of String(patch || '').split('\n')) {
    if (line.startsWith('diff --git ')) {
      const m = / b\/(.+)$/.exec(line);
      f = { path: m ? m[1] : line.slice(11), rows: [], add: 0, del: 0, binary: false };
      files.push(f);
      continue;
    }
    if (!f) continue;
    if (line.startsWith('Binary files')) { f.binary = true; continue; }
    if (/^(index |--- |\+\+\+ |new file mode|deleted file mode|similarity |rename (from|to) |old mode|new mode)/.test(line)) continue;
    const hm = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (hm) { o = Number(hm[1]); n = Number(hm[2]); f.rows.push({ kind: 'hunk', text: line }); continue; }
    if (line.startsWith('+')) { f.rows.push({ kind: 'add', old: null, new: n++, text: line.slice(1) }); f.add++; }
    else if (line.startsWith('-')) { f.rows.push({ kind: 'del', old: o++, new: null, text: line.slice(1) }); f.del++; }
    else if (line.startsWith(' ') || line === '') { if (f.rows.length) f.rows.push({ kind: 'ctx', old: o++, new: n++, text: line.slice(1) }); }
  }
  return files;
}

/** The message that sends your review comments to the agent. */
export function commentsPrompt(comments) {
  const lines = comments.map((c) => `- ${c.path}:${c.line}${c.code ? ` (\`${c.code.trim().slice(0, 80)}\`)` : ''}: ${c.text}`);
  return `I reviewed your changes. Please address each of these comments, then tell me briefly what you changed for each:\n\n${lines.join('\n')}`;
}

export class Review {
  constructor(app) {
    this.app = app;
    this.comments = [];
    this.issue = null;
  }

  get open() { return !!this.el?.isConnected; }

  async show() {
    const cwd = this.app.state.cwd;
    if (!cwd) return;
    let repo = null;
    try { repo = await invoke('repo_info', { cwd }); } catch { repo = null; }
    if (!repo?.isRepo) { toast('Review works in a git repository. Ask Sway to "set up git here" first.', 'info', { timeout: 6000 }); return; }
    this.close();
    this.list = h('div.rv-files');
    this.view = h('div.rv-diff');
    this.ghBox = h('div.rv-gh');
    this.sendBtn = h('button.btn.sm', { on: { click: () => this.sendComments() } }, 'Send comments');
    this.el = h('section.rv-view',
      h('div.term-bar',
        h('span.term-title', 'Review changes', h('small', ` · since the last commit${repo.branch ? ` on ${repo.branch}` : ''}`)),
        h('span.spacer'), this.sendBtn,
        h('button.btn.sm', { on: { click: () => this.commit() } }, 'Commit…'),
        h('button.btn.sm.primary', { on: { click: () => this.pr() } }, 'Open pull request…'),
        h('button.btn.sm', { on: { click: () => this.refresh() } }, '↻'),
        h('button.btn.sm', { on: { click: () => this.close() } }, 'Back to chat')),
      this.ghBox,
      h('div.rv-body', this.list, this.view));
    document.getElementById('main').append(this.el);
    this.refreshSend();
    await this.refresh();
    this.checkGh();
  }

  close() { this.el?.remove(); this.el = null; }

  async refresh() {
    try { this.diff = await invoke('review_diff', { cwd: this.app.state.cwd }); } catch (e) { toast(String(e), 'error'); return; }
    this.files = parseDiff(this.diff.patch);
    if (!this.files.length) {
      this.list.replaceChildren(h('div.rv-empty', 'No changes since the last commit.'));
      this.view.replaceChildren();
      return;
    }
    if (!this.cur || !this.files.some((f) => f.path === this.cur)) this.cur = this.files[0].path;
    this.renderList();
    this.renderFile();
  }

  renderList() {
    this.list.replaceChildren(h('div.rv-files-head', `${this.files.length} file${this.files.length === 1 ? '' : 's'} `, h('span.add', `+${this.diff.add}`), ' ', h('span.del', `−${this.diff.del}`)),
      ...this.files.map((f) => {
        const n = this.comments.filter((c) => c.path === f.path).length;
        return h('button.rv-file' + (f.path === this.cur ? '.on' : ''), { title: f.path, on: { click: () => { this.cur = f.path; this.renderList(); this.renderFile(); } } },
          h('span.rv-fname', f.path.split('/').pop()), h('span.rv-fdir', f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : ''),
          h('span.rv-fstat', n ? h('b.rv-cn', `💬${n}`) : null, f.binary ? 'bin' : h('span', h('span.add', `+${f.add}`), ' ', h('span.del', `−${f.del}`))));
      }));
  }

  renderFile() {
    const f = this.files.find((x) => x.path === this.cur);
    if (!f) return;
    if (f.binary) { this.view.replaceChildren(h('div.rv-empty', 'Binary file changed.')); return; }
    const rows = [];
    f.rows.forEach((r) => {
      if (r.kind === 'hunk') { rows.push(h('div.rv-row.hunk', h('span.rv-n'), h('span.rv-n'), h('code', r.text))); return; }
      const line = r.new ?? r.old;
      const row = h('div.rv-row.' + r.kind, { title: 'Click to comment on this line', on: { click: () => this.commentBox(f.path, line, r.text, row) } },
        h('span.rv-n', r.old ?? ''), h('span.rv-n', r.new ?? ''), h('code', (r.kind === 'add' ? '+' : r.kind === 'del' ? '−' : ' ') + r.text));
      rows.push(row);
      for (const c of this.comments.filter((x) => x.path === f.path && x.line === line && x.code === r.text)) rows.push(this.commentEl(c));
    });
    this.view.replaceChildren(h('div.rv-path', f.path), ...rows);
  }

  commentEl(c) {
    return h('div.rv-comment', h('span', '💬 ', c.text), h('button.icon-btn.sm', { title: 'Remove', on: { click: () => { this.comments = this.comments.filter((x) => x !== c); this.refreshSend(); this.renderList(); this.renderFile(); } } }, '✕'));
  }

  commentBox(path, line, code, after) {
    this.view.querySelector('.rv-new')?.remove();
    const input = h('textarea', { rows: 2, placeholder: 'What should change here? (Enter to add, Esc to cancel)' });
    const box = h('div.rv-new', input);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') box.remove();
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const t = input.value.trim();
        if (!t) return;
        this.comments.push({ path, line, code, text: t });
        this.refreshSend();
        this.renderList();
        this.renderFile();
      }
    });
    after.after(box);
    input.focus();
  }

  refreshSend() {
    if (!this.sendBtn) return;
    this.sendBtn.disabled = !this.comments.length;
    this.sendBtn.textContent = this.comments.length ? `Send ${this.comments.length} comment${this.comments.length === 1 ? '' : 's'} to the agent` : 'Send comments';
    this.sendBtn.classList.toggle('primary', this.comments.length > 0);
  }

  sendComments() {
    if (!this.comments.length) return;
    const msg = commentsPrompt(this.comments);
    this.comments = [];
    this.close();
    this.app.sendPrompt(msg, []);
  }

  async checkGh() {
    let st = null;
    try { st = await invoke('review_status', { cwd: this.app.state.cwd }); } catch { st = null; }
    this.gh = st;
    if (!st || !this.ghBox?.isConnected) return;
    if (!st.installed) this.ghBox.replaceChildren(h('span', 'To open pull requests from Sway, install the GitHub CLI '), h('button.cx-link', { on: { click: () => invoke('open_path', { path: 'https://cli.github.com' }) } }, 'from cli.github.com'), h('span', ', then sign in.'));
    else if (!st.signedIn) this.ghBox.replaceChildren(h('span', 'Sign in to GitHub to open pull requests from here: '), h('button.btn.sm', { on: { click: () => invoke('gh_login').then(() => toast('Finish the sign-in in the window that opened, then come back.', 'info', { timeout: 8000 })).catch((e) => toast(String(e), 'error')) } }, 'Sign in to GitHub'));
    else if (!st.remote) this.ghBox.replaceChildren(h('span', 'This repository isn\'t on GitHub yet (no "origin" remote). Ask Sway: "create a GitHub repo for this project and push it".'));
    else this.ghBox.replaceChildren();
    this.ghBox.hidden = !this.ghBox.childNodes.length;
  }

  defaultTitle() {
    if (this.issue) return `Fix #${this.issue.number}: ${this.issue.title}`.slice(0, 100);
    return (this.app.firstUserText || 'Changes from Sway').replace(/^↪\s*/, '').slice(0, 100);
  }

  defaultBody() {
    const files = (this.files || []).map((f) => `- \`${f.path}\` (+${f.add} −${f.del})`).join('\n');
    const said = (this.app.lastAssistant?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim().slice(0, 1500);
    return `${said ? `${said}\n\n` : ''}### Files\n${files}${this.issue ? `\n\nCloses #${this.issue.number}` : ''}\n\n---\nMade with [Sway](https://github.com/k4riot/sway)`;
  }

  async commit() {
    const { inputDialog } = await import('./ui.js');
    const msg = await inputDialog({ title: 'Commit all changes', value: this.defaultTitle(), okLabel: 'Commit', multiline: true });
    if (!msg?.trim()) return;
    try { const id = await invoke('review_commit', { cwd: this.app.state.cwd, message: msg.trim() }); toast(`Committed ${id}.`, 'success'); this.refresh(); this.app.refreshBranch?.(); } catch (e) { toast(String(e), 'error'); }
  }

  async pr() {
    if (this.gh && (!this.gh.installed || !this.gh.signedIn || !this.gh.remote)) { this.checkGh(); toast('Set up GitHub first (see the note at the top).', 'info'); return; }
    const { modal } = await import('./ui.js');
    const title = h('input.rv-in', { value: this.defaultTitle() });
    const body = h('textarea.rv-in', { rows: 10 }, this.defaultBody());
    const go = h('button.btn.primary', { on: { click: async () => {
      go.disabled = true;
      go.textContent = 'Opening…';
      try {
        const url = await invoke('review_open_pr', { cwd: this.app.state.cwd, title: title.value.trim() || this.defaultTitle(), body: body.value, message: title.value.trim() });
        m.close();
        this.issue = null;
        toast('Pull request opened.', 'success', { timeout: 12000, actions: [{ label: 'Open it', run: () => invoke('open_path', { path: url }) }] });
        this.app.transcript.notice('info', `<b>Pull request opened:</b> <a href="#" data-url="${url.replace(/"/g, '')}">${url.replace(/[<>&]/g, '')}</a>`);
        this.refresh();
        this.app.refreshBranch?.();
      } catch (e) {
        go.disabled = false;
        go.textContent = 'Open pull request';
        toast(String(e), 'error', { timeout: 9000 });
      }
    } } }, 'Open pull request');
    const m = modal({ title: 'Open a pull request', subtitle: this.gh?.branch && this.gh.branch !== this.gh.defaultBranch ? `From ${this.gh.branch} into ${this.gh.defaultBranch}` : `Sway makes a new branch, commits everything, pushes it and opens the pull request into ${this.gh?.defaultBranch || 'main'}`, body: h('div.modal-body.rv-pr', h('label', 'Title'), title, h('label', 'Description'), body), footer: [h('span.spacer'), h('button.btn', { on: { click: () => m.close() } }, 'Cancel'), go], wide: true });
  }

  /** `/issue 42` or a link: the agent fixes a GitHub issue; the next pull request closes it. */
  async fromIssue(ref) {
    const r = String(ref || '').trim();
    if (!r) { toast('Which issue? /issue 42 or /issue <link>', 'info'); return; }
    let it;
    try { it = await invoke('gh_issue', { cwd: this.app.state.cwd, reference: r }); } catch (e) { toast(String(e), 'error', { timeout: 9000 }); return; }
    this.issue = { number: it.number, title: it.title, url: it.url };
    const comments = (it.comments || []).slice(-8).map((c) => `- ${c.author?.login || 'someone'}: ${String(c.body || '').slice(0, 600)}`).join('\n');
    const msg = `Fix GitHub issue #${it.number}: ${it.title}\n${it.url}\n\n${String(it.body || '(no description)').slice(0, 6000)}${comments ? `\n\nComments:\n${comments}` : ''}\n\nFirst reproduce the problem (a failing test if the project has tests), then fix it, then run the tests. When you're done, summarise the cause and the fix in two or three sentences (it becomes the pull request description).`;
    await this.app.sendPrompt(msg, []);
    toast(`Working on #${it.number}. When it's done, open Review → Open pull request (it will close the issue).`, 'info', { timeout: 9000 });
  }
}
