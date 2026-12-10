// Mock backend used only when the UI runs outside Tauri (browser dev / automated UI tests).
// It imitates pi's RPC records closely enough to exercise every renderer.

export function createMock() {
  const listeners = {};
  let retryAborted = false;
  let gen = 0;
  const cwd = 'C:\\Users\\dev\\Projects\\runtime';
  const emit = (event, payload) => (listeners[event] || []).forEach((cb) => cb(payload));
  const out = (rec) => setTimeout(() => emit('pi-line', { gen, line: JSON.stringify(rec) }), 0);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const model = { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', provider: 'anthropic', reasoning: true, input: ['text', 'image'], contextWindow: 1000000, cost: { input: 5, output: 25 } };
  const messages = [];
  const R = (id, name, i, o, ctx = 1050000) => ({ id, name, provider: 'radius', reasoning: true, input: ['text', 'image'], contextWindow: ctx, cost: { input: i, output: o } });
  const MODELS = [R('kimi-k3.1-pro', 'Kimi K3.1 Pro', 2, 10), R('gemini-3.8-flash', 'Gemini 3.8 Flash', 0.75, 3.75), R('gemini-4-argon', 'Gemini 4 Argon', 4, 20), R('gemini-4-hydrogen', 'Gemini 4 Hydrogen', 1.5, 7.5), R('gemini-4-neon', 'Gemini 4 Neon', 3, 15), R('gpt-6.1-terra', 'GPT 6.1 Terra', 1, 5, 272000), R('mistral-large-4', 'Mistral Large 4', 0.7, 2.1), R('cheap', 'Cheap', 0.3, 1.2, 1000000), R('balanced', 'Balanced', 1, 4), R('recursive/flint', 'Flint (free, trains on data)', 0, 0, 262000), { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', provider: 'anthropic', reasoning: true, input: ['text', 'image'], contextWindow: 1000000, cost: { input: 5, output: 25 } }, { id: 'huihui_ai/qwen3-abliterated:32b', name: 'Qwen3 32B Abliterated', provider: 'ollama', input: ['text'], contextWindow: 40960, cost: { input: 0, output: 0 } }, { id: 'dolphin3:8b', name: 'Dolphin 3 8B', provider: 'ollama', input: ['text'], contextWindow: 32768, cost: { input: 0, output: 0 } }, ...(/github-copilot/.test(localStorage.getItem('mock.auth') || '') ? [{ id: 'gpt-5-mini', name: 'GPT-5 mini', provider: 'github-copilot', input: ['text', 'image'], contextWindow: 264000, cost: { input: 0, output: 0 } }, { id: 'claude-sonnet-5', name: 'Claude Sonnet 5', provider: 'github-copilot', reasoning: true, input: ['text', 'image'], contextWindow: 200000, cost: { input: 0, output: 0 } }] : []), ...(localStorage.getItem('mock.local') ? [{ id: 'sway-local', name: 'Qwen 3.5 4B Claude-Opus Abliterated (local, unlimited)', provider: 'ollama', baseUrl: 'http://localhost:11434/v1', input: ['text'], contextWindow: 24576, cost: { input: 0, output: 0 } }] : [])];
  let current = MODELS[8];
  let thinking = 'medium';

  const TABLE = `Here's how the laptop profile compares with stock:

| Setting | Stock | Laptop profile |
|---|---|---|
| Console profile | Series X | Series S |
| Console memory budget | 13.5 GiB | 7.59 GiB |
| Small-memory residency policy | Disabled | Enabled |
| VRAM target | 85% | 72% |
| Texture admission threshold | 93% | 80% |
| Renderer worker threads | 12 | 6 |
| Emergency cache reclamation threshold | 4 GiB | 8 GiB |

The runtime is up; gameplay FPS hasn't been measured yet.`;

  const PATCH = `--- a/src/residency.rs
+++ b/src/residency.rs
@@ -40,7 +40,9 @@ impl ResidencyPolicy {
     pub fn budget(&self) -> u64 {
-        self.vram_total * 85 / 100
+        let pct = if self.small_memory { 72 } else { 85 };
+        self.vram_total * pct / 100
     }
 }`;

  async function stream(prompt) {
    const user = { role: 'user', content: [{ type: 'text', text: prompt }], timestamp: Date.now() };
    out({ type: 'agent_start' });
    out({ type: 'message_start', message: user });
    out({ type: 'message_end', message: user });
    messages.push(user);
    await wait(150);
    const base = { role: 'assistant', api: 'anthropic-messages', provider: 'anthropic', model: model.id, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { total: 0 } }, stopReason: 'pending', content: [] };
    out({ type: 'message_start', message: base });
    out({ type: 'message_update', assistantMessageEvent: { type: 'thinking_start', contentIndex: 0 } });
    for (const w of 'Compare stock vs laptop profile, apply the residency change, verify.'.split(' ')) {
      out({ type: 'message_update', assistantMessageEvent: { type: 'thinking_delta', contentIndex: 0, delta: w + ' ' } });
      await wait(25);
    }
    out({ type: 'message_update', assistantMessageEvent: { type: 'thinking_end', contentIndex: 0, content: 'Compare stock vs laptop profile, apply the residency change, verify.' } });
    const steps = [
      { title: 'Study pi RPC protocol, slash commands, extension UI', status: 'done' },
      { title: 'Building Rust backend', status: 'active' },
      { title: 'Build GUI frontend (chat, slash palette, rich output, media)', status: 'pending' },
      { title: 'Add /gui to terminal pi, pi app shim, desktop launcher, installer', status: 'pending' },
      { title: 'Verify: syntax checks, protocol cross-check, UI render test', status: 'pending' },
    ];
    const calls = [
      { id: 't0', name: 'progress', arguments: { steps } },
      { id: 't1', name: 'read', arguments: { path: 'src/residency.rs' } },
      { id: 't2', name: 'edit', arguments: { path: 'src/residency.rs', edits: [{ oldText: 'x', newText: 'y' }] } },
      { id: 't3', name: 'bash', arguments: { command: 'cargo test --release residency' } },
    ];
    calls.forEach((c, i) => {
      out({ type: 'message_update', assistantMessageEvent: { type: 'toolcall_start', contentIndex: i + 1, id: c.id, toolName: c.name } });
      out({ type: 'message_update', assistantMessageEvent: { type: 'toolcall_end', contentIndex: i + 1, toolCall: { type: 'toolCall', ...c } } });
    });
    const a1 = { ...base, content: [{ type: 'thinking', thinking: 'Compare stock vs laptop profile, apply the residency change, verify.' }, ...calls.map((c) => ({ type: 'toolCall', ...c }))], stopReason: 'toolUse', usage: { ...base.usage, input: 18234, output: 412, cost: { total: 0.1 } } };
    out({ type: 'message_end', message: a1 });
    messages.push(a1);
    const results = {
      t0: { content: [{ type: 'text', text: 'Progress updated (1/5 done)' }], details: { steps } },
      t1: { content: [{ type: 'text', text: 'pub struct ResidencyPolicy {\n    vram_total: u64,\n    small_memory: bool,\n}\n' }] },
      t2: { content: [{ type: 'text', text: 'Edited src/residency.rs' }], details: { patch: PATCH, diff: PATCH } },
      t3: { content: [{ type: 'text', text: '   Compiling runtime v0.4.1\n    Finished release in 41.2s\n     Running unittests\ntest residency::small_memory_budget ... ok\ntest residency::stock_budget ... ok\n\ntest result: ok. 2 passed; 0 failed' }] },
    };
    for (const c of calls) {
      out({ type: 'tool_execution_start', toolCallId: c.id, toolName: c.name, args: c.arguments });
      await wait(c.name === 'bash' ? 500 : 120);
      if (c.name === 'bash') out({ type: 'tool_execution_update', toolCallId: c.id, toolName: c.name, args: c.arguments, partialResult: { content: [{ type: 'text', text: '   Compiling runtime v0.4.1' }] } });
      await wait(c.name === 'bash' ? 400 : 60);
      out({ type: 'tool_execution_end', toolCallId: c.id, toolName: c.name, result: results[c.id], isError: false, durationMs: c.name === 'bash' ? 41200 : 35 });
      const tr = { role: 'toolResult', toolCallId: c.id, toolName: c.name, ...results[c.id], isError: false, timestamp: Date.now() };
      out({ type: 'message_start', message: tr });
      out({ type: 'message_end', message: tr });
      messages.push(tr);
    }
    // second assistant turn: text table + display card
    out({ type: 'message_start', message: base });
    out({ type: 'message_update', assistantMessageEvent: { type: 'text_start', contentIndex: 0 } });
    for (let i = 0; i < TABLE.length; i += 18) {
      out({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: TABLE.slice(i, i + 18) } });
      await wait(12);
    }
    out({ type: 'message_update', assistantMessageEvent: { type: 'text_end', contentIndex: 0, content: TABLE } });
    const disp = { id: 't4', name: 'display', arguments: { title: 'New runtime', status: { text: 'Running', tone: 'ok' }, fields: [{ label: 'Available RAM', value: '6,074 MiB' }, { label: 'Current stage', value: 'Loading', muted: true }, { label: 'Verified gameplay FPS', value: 'Unmeasured', muted: true }] } };
    out({ type: 'message_update', assistantMessageEvent: { type: 'toolcall_start', contentIndex: 1, id: 't4', toolName: 'display' } });
    out({ type: 'message_update', assistantMessageEvent: { type: 'toolcall_end', contentIndex: 1, toolCall: { type: 'toolCall', ...disp } } });
    const a2 = { ...base, content: [{ type: 'text', text: TABLE }, { type: 'toolCall', ...disp }], stopReason: 'toolUse', usage: { ...base.usage, input: 19120, output: 388, cost: { total: 0.11 } } };
    out({ type: 'message_end', message: a2 });
    messages.push(a2);
    out({ type: 'tool_execution_start', toolCallId: 't4', toolName: 'display', args: disp.arguments });
    out({ type: 'tool_execution_end', toolCallId: 't4', toolName: 'display', result: { content: [{ type: 'text', text: 'Displayed' }], details: { display: disp.arguments } }, isError: false, durationMs: 2 });
    out({ type: 'agent_end', messages: [], willRetry: false });
    out({ type: 'agent_settled', aborted: false });
  }

  function handle(cmd) {
    const ok = (data) => out({ id: cmd.id, type: 'response', command: cmd.type, success: true, data });
    switch (cmd.type) {
      case 'get_state': return ok({ model: current, thinkingLevel: thinking, isStreaming: false, isCompacting: false, steeringMode: 'one-at-a-time', followUpMode: 'one-at-a-time', sessionFile: `${cwd}\\.pi\\s.jsonl`, sessionId: 'abc123', autoCompactionEnabled: true, messageCount: messages.length, pendingMessageCount: 0 });
      case 'get_messages': return ok({ messages });
      case 'get_tree': {
        // A linear chain of the chat's messages, like pi's tree for a session that hasn't branched.
        let root = null, at = null;
        messages.forEach((m, i) => { const n = { entry: { type: 'message', id: 'e' + i, parentId: i ? 'e' + (i - 1) : null, message: m }, children: [] }; if (at) at.children.push(n); else root = n; at = n; });
        return ok({ tree: root ? [root] : [], leafId: messages.length ? 'e' + (messages.length - 1) : null });
      }
      case 'get_commands': return ok({ commands: [{ name: 'review', description: 'Review the current diff', source: 'extension', sourceInfo: { scope: 'user' } }, { name: 'fix-tests', description: 'Fix failing tests', source: 'prompt', sourceInfo: { scope: 'project' } }, { name: 'skill:pdf', description: 'Work with PDFs', source: 'skill', sourceInfo: { scope: 'user' } }] });
      case 'get_available_models': return ok({ models: MODELS });
      case 'set_model': { current = MODELS.find((m) => m.provider === cmd.provider && m.id === cmd.modelId) || current; return ok(current); }
      case 'get_available_thinking_levels': return ok({ levels: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] });
      case 'set_thinking_level': thinking = cmd.level; return ok();
      case 'get_session_stats': return ok({ sessionId: 'abc123', userMessages: 1, assistantMessages: 2, toolCalls: 5, tokens: { input: 37354, output: 800, cacheRead: 120000, cacheWrite: 4000, total: 162154 }, cost: 0.21, contextUsage: { tokens: 39120, contextWindow: 1000000, percent: 3.9 } });
      case 'prompt': {
        ok({ disposition: 'started' });
        if (/\[fail\]/.test(cmd.message) && current.id === 'kimi-k3.1-pro') {
          const u = { role: 'user', content: cmd.message, timestamp: Date.now() };
          out({ type: 'agent_start' }); out({ type: 'message_start', message: u }); out({ type: 'message_end', message: u });
          const a = { role: 'assistant', content: [], model: current.id, provider: 'radius', stopReason: 'error', errorMessage: '429 Usage limit reached for kimi-k3.1-pro, resets in 2 hours', usage: { input: 0, output: 0 } };
          out({ type: 'message_start', message: { ...a, stopReason: 'pending' } }); out({ type: 'message_end', message: a });
          out({ type: 'agent_end', messages: [], willRetry: false }); out({ type: 'agent_settled', aborted: false });
          return;
        }
        // [loop]: a small model keeps calling display with the same card until stopped.
        if (/\[loop\]/.test(cmd.message) && current.id === 'sway-local') {
          const u = { role: 'user', content: cmd.message, timestamp: Date.now() };
          out({ type: 'agent_start' }); out({ type: 'message_start', message: u }); out({ type: 'message_end', message: u });
          window.__loopStop = false;
          let i = 0;
          const tick = () => {
            if (window.__loopStop || i > 12) { const a = { role: 'assistant', content: [], model: current.id, provider: current.provider, stopReason: 'aborted', usage: { input: 0, output: 0 } }; out({ type: 'message_start', message: a }); out({ type: 'message_end', message: a }); out({ type: 'agent_end', messages: [], willRetry: false }); out({ type: 'agent_settled', aborted: true }); return; }
            i++;
            const args = { title: 'Hello! 👋', rows: [['How can I help today?', 'Ask me anything']] };
            out({ type: 'tool_execution_start', toolCallId: 'l' + i, toolName: 'display', args });
            out({ type: 'tool_execution_end', toolCallId: 'l' + i, toolName: 'display', result: { content: [{ type: 'text', text: 'Displayed' }] }, isError: false, durationMs: 2 });
            setTimeout(tick, 300);
          };
          setTimeout(tick, 200);
          return;
        }
        // [length]: the local model's context fills up and the answer stops after a few hundred tokens.
        if (/\[length\]/.test(cmd.message) && current.id === 'sway-local') {
          const u = { role: 'user', content: cmd.message, timestamp: Date.now() };
          out({ type: 'agent_start' }); out({ type: 'message_start', message: u }); out({ type: 'message_end', message: u });
          const a = { role: 'assistant', content: [{ type: 'text', text: 'Let me look at the renderer first. The resize path' }], model: current.id, provider: current.provider, stopReason: 'length', usage: { input: 24100, output: 313 } };
          out({ type: 'message_start', message: { ...a, stopReason: 'pending' } }); out({ type: 'message_end', message: a });
          out({ type: 'agent_end', messages: [], willRetry: false }); out({ type: 'agent_settled', aborted: false });
          return;
        }
        // [credit]: a 402 "needs more available credit" on whatever model is in use (pi doesn't retry these).
        if (/\[credit\]/.test(cmd.message)) {
          const u = { role: 'user', content: cmd.message, timestamp: Date.now() };
          const err = `402: {"message":"This request needs more available credit. Estimated minimum available credit: $0.02; currently available: $0.01. Shorten the conversation, reduce output, or add credit. Cache hits are not guaranteed. [Outrun code: CREDIT_REQUEST_TOO_LARGE]","type":"insufficient_quota","code":"REQUEST_BUDGET_TOO_SMALL"}`;
          out({ type: 'agent_start' }); out({ type: 'message_start', message: u }); out({ type: 'message_end', message: u });
          const a = { role: 'assistant', content: [], model: current.id, provider: current.provider, stopReason: 'error', errorMessage: err, usage: { input: 0, output: 0 } };
          out({ type: 'message_start', message: { ...a, stopReason: 'pending' } }); out({ type: 'message_end', message: a });
          out({ type: 'agent_end', messages: [], willRetry: false }); out({ type: 'agent_settled', aborted: false });
          return;
        }
        // [quota]: the free model hits a daily free-request quota; pi starts auto-retrying until aborted.
        if (/\[quota\]/.test(cmd.message) && current.id === 'recursive/flint') {
          const u = { role: 'user', content: cmd.message, timestamp: Date.now() };
          const err = `429: {"message":"You have used today's 100 free requests. They refill at 05:30 IST (00:00 UTC).","type":"rate_limit_error","code":"daily_limit_free"}`;
          out({ type: 'agent_start' }); out({ type: 'message_start', message: u }); out({ type: 'message_end', message: u });
          const a = { role: 'assistant', content: [], model: current.id, provider: 'radius', stopReason: 'error', errorMessage: err, usage: { input: 0, output: 0 } };
          out({ type: 'message_start', message: { ...a, stopReason: 'pending' } }); out({ type: 'message_end', message: a });
          retryAborted = false;
          let attempt = 1;
          const tick = () => {
            if (retryAborted) { out({ type: 'auto_retry_end', success: false, attempt, finalError: err }); out({ type: 'agent_settled', aborted: true }); return; }
            if (attempt > 3) { out({ type: 'auto_retry_end', success: false, attempt, finalError: err }); out({ type: 'agent_settled', aborted: false }); return; }
            out({ type: 'auto_retry_start', attempt, maxAttempts: 3, delayMs: 2000, errorMessage: err });
            attempt++;
            setTimeout(tick, 400);
          };
          setTimeout(tick, 50);
          return;
        }
        // Autopilot: the interview ends with the spec marker; build/round/final runs do a little tool work.
        if (/^\[Sway Autopilot\] /.test(cmd.message)) {
          window.__apPrompts = [...(window.__apPrompts || []), cmd.message];
          const u = { role: 'user', content: cmd.message, timestamp: Date.now() };
          out({ type: 'agent_start' }); out({ type: 'message_start', message: u }); out({ type: 'message_end', message: u });
          const interview = /Autopilot is on\./.test(cmd.message);
          if (!interview) {
            const args = { command: 'npm test' };
            out({ type: 'tool_execution_start', toolCallId: 'ap' + Date.now(), toolName: 'bash', args });
            out({ type: 'tool_execution_end', toolCallId: 'ap' + Date.now(), toolName: 'bash', result: { content: [{ type: 'text', text: '42 passed' }] }, isError: false, durationMs: 5 });
          }
          const text = interview ? 'Spec written to .sway/spec.md: 18 requirements, quality bar, acceptance tests.\n\nAUTOPILOT-SPEC-READY' : 'Round done: fixed 3 issues, 42 tests pass.';
          const a = { role: 'assistant', content: [{ type: 'text', text }], model: current.id, stopReason: 'stop', usage: { input: 10, output: 5 } };
          setTimeout(() => { out({ type: 'message_start', message: a }); out({ type: 'message_end', message: a }); out({ type: 'agent_end', messages: [], willRetry: false }); out({ type: 'agent_settled', aborted: false }); }, 300);
          return;
        }
        if (/\[refuse\]/.test(cmd.message) && current.id === 'gemini-4-neon') {
          const u = { role: 'user', content: cmd.message, timestamp: Date.now() };
          const a = { role: 'assistant', content: [{ type: 'text', text: "I'm sorry, but I can't help with that." }], model: current.id, stopReason: 'stop', usage: { input: 10, output: 5 } };
          out({ type: 'agent_start' }); out({ type: 'message_start', message: u }); out({ type: 'message_end', message: u });
          out({ type: 'message_start', message: a }); out({ type: 'message_end', message: a }); out({ type: 'agent_settled', aborted: false });
          return;
        }
        if (/^Continue with my previous request|^Another model declined/.test(cmd.message) || /^hi\b/i.test(cmd.message)) {
          const u = { role: 'user', content: cmd.message, timestamp: Date.now() };
          const a = { role: 'assistant', content: [{ type: 'text', text: `Answer from **${current.name}**.` }], model: current.id, stopReason: 'stop', usage: { input: 10, output: 5 } };
          out({ type: 'agent_start' }); out({ type: 'message_start', message: u }); out({ type: 'message_end', message: u });
          out({ type: 'message_start', message: a }); out({ type: 'message_end', message: a }); out({ type: 'agent_settled', aborted: false });
          return;
        }
        stream(cmd.message);
        return;
      }
      case 'abort_retry': retryAborted = true; return ok();
      case 'abort': window.__loopStop = true; return ok();
      case 'bash': {
        out({ type: 'bash_execution_update', id: cmd.id, delta: 'On branch main\nnothing to commit, working tree clean\n' });
        return setTimeout(() => ok({ output: 'On branch main', exitCode: 0, cancelled: false, truncated: false }), 300);
      }
      default: return ok(null);
    }
  }

  const mp = {
    lock: () => { try { return JSON.parse(localStorage.getItem('mock.private') || 'null'); } catch { return null; } },
    save: (l) => localStorage.setItem('mock.private', JSON.stringify(l)),
    active: () => sessionStorage.getItem('mock.private.active') === '1',
    settings: () => { try { return JSON.parse(localStorage.getItem(sessionStorage.getItem('mock.private.active') === '1' ? 'mock.settings.private' : 'mock.settings') || '{}'); } catch { return {}; } },
    status() {
      const l = mp.lock();
      const failed = l?.failed || 0;
      return { configured: !!l, active: mp.active(), lockedForMs: Math.max(0, (l?.until || 0) - Date.now()), failed, triesLeft: Math.max(0, 5 - failed), root: 'C:\\Users\\dev\\.pi\\private' };
    },
    check(pin) {
      const l = mp.lock();
      if (!l) throw String("Private mode hasn't been set up yet.");
      if ((l.until || 0) > Date.now()) throw String(`Too many wrong PINs. Try again in ${Math.ceil((l.until - Date.now()) / 1000)}s.`);
      if (pin === l.pin) { mp.save({ ...l, failed: 0, until: 0 }); return; }
      l.failed = (l.failed || 0) + 1;
      if (l.failed >= 5) l.until = Date.now() + 30000;
      mp.save(l);
      throw String(l.failed >= 5 ? 'Wrong PIN. Locked for 30s.' : `Wrong PIN. ${5 - l.failed} tries left before a lockout.`);
    },
  };
  return {
    listen(event, cb) { (listeners[event] ||= []).push(cb); return () => {}; },
    async invoke(cmd, args) {
      switch (cmd) {
        case 'get_launch': {
          const base = { theme: 'dark', videoFrames: 6, showThinking: true, expandTools: false, fontSize: 14, sidebarOpen: true, preferWindowsTerminal: true, piArgs: [], piPath: '' };
          const saved = mp.settings();
          return { launch: { cwd, session: null, resumeLatest: false }, private: mp.status(), settings: { ...base, ...saved }, piPath: 'C:\\Users\\dev\\AppData\\Roaming\\npm\\pi.cmd', home: 'C:\\Users\\dev', platform: 'windows', version: '1.0.0', sessionsDir: 'C:\\Users\\dev\\.pi\\agent\\sessions', agentDir: 'C:\\Users\\dev\\.pi\\agent' };
        }
        // Private mode (PIN in localStorage, active flag in sessionStorage so it survives the reload).
        case 'private_status': return mp.status();
        case 'private_setup': mp.save({ pin: args.pin, failed: 0 }); localStorage.setItem('mock.settings.private', JSON.stringify({ privateModels: args.models, autoLockMinutes: 15 })); return null;
        case 'private_enter': mp.check(args.pin); sessionStorage.setItem('mock.private.active', '1'); return null;
        case 'private_unlock': mp.check(args.pin); return null;
        case 'private_leave': sessionStorage.removeItem('mock.private.active'); return null;
        case 'private_change_pin': mp.check(args.oldPin); mp.save({ ...mp.lock(), pin: args.newPin }); return null;
        case 'private_reset': localStorage.removeItem('mock.private'); localStorage.removeItem('mock.settings.private'); return null;
        case 'auth_status': return JSON.parse(localStorage.getItem('mock.auth') || '[{"provider":"openai-codex","kind":"oauth","hint":""}]');
        case 'auth_set_key': { const a = JSON.parse(localStorage.getItem('mock.auth') || '[{"provider":"openai-codex","kind":"oauth","hint":""}]').filter((x) => x.provider !== args.provider); a.push({ provider: args.provider, kind: 'api_key', hint: '…' + args.key.slice(-4) }); localStorage.setItem('mock.auth', JSON.stringify(a)); return null; }
        case 'auth_remove': localStorage.setItem('mock.auth', JSON.stringify(JSON.parse(localStorage.getItem('mock.auth') || '[]').filter((x) => x.provider !== args.provider))); return null;
        case 'probe_local_models': return [{ id: 'ollama', name: 'Ollama', baseUrl: 'http://localhost:11434/v1', running: true, models: ['gemma3:12b', 'qwen2.5-coder:14b', 'qwen3:8b'] }, { id: 'lmstudio', name: 'LM Studio', baseUrl: 'http://localhost:1234/v1', running: false, models: [] }];
        case 'plugins_inventory': return {
          piSkills: [{ name: 'pdf', description: 'Work with PDF files', path: 'C:\\Users\\dev\\.pi\\agent\\skills\\pdf', installed: true }],
          piPrompts: ['review', 'fix-tests'],
          claudeSkills: [{ name: 'pdf', description: 'Work with PDF files', path: 'x/pdf', installed: true }, { name: 'brand-voice', description: 'Write in our brand voice and tone', path: 'x/brand', installed: false }],
          claudePlugins: [
            { name: 'frontend-design', description: 'Distinctive, production-grade UI', marketplace: 'claude-plugins-official', path: 'p1', skills: ['frontend-design'], commands: [], agents: 0, mcpServers: [], enabledInClaude: true },
            { name: 'code-review', description: 'Multi-agent PR review', marketplace: 'claude-plugins-official', path: 'p2', skills: [], commands: ['code-review'], agents: 3, mcpServers: [], enabledInClaude: true },
            { name: 'github', description: 'GitHub issues, PRs and repos', marketplace: 'claude-plugins-official', path: 'p3', skills: [], commands: [], agents: 0, mcpServers: ['github'], enabledInClaude: false },
          ],
        };
        case 'import_claude_skill': return 'brand-voice';
        case 'import_claude_plugin': return { skills: ['frontend-design'], prompts: [], mcpServers: [] };
        case 'remove_pi_skill': return null;
        case 'mcp_inventory': return JSON.parse(localStorage.getItem('mock.mcp') || 'null') || {
          servers: [{ name: 'playwright', source: 'pi', kind: 'stdio', summary: 'cmd /c npx -y @playwright/mcp@latest', installed: true, config: {} }],
          claude: [{ name: 'sqlite', source: 'Claude Desktop', kind: 'stdio', summary: 'uvx mcp-server-sqlite --db-path test.db', installed: false, config: { command: 'uvx' } }, { name: 'linear', source: 'Claude Code', kind: 'http', summary: 'https://mcp.linear.app/mcp', installed: false, config: { url: 'https://mcp.linear.app/mcp' } }],
        };
        case 'mcp_add': case 'mcp_remove': case 'pi_install_package': return null;
        case 'accounts_list': {
          const st = JSON.parse(localStorage.getItem('mock.accounts') || 'null') || [
            { provider: 'radius', accounts: [{ id: 'a1', label: 'Main', kind: 'api_key', hint: '…9f2c', active: true, addedMs: Date.now() - 9 * 864e5 }, { id: 'b2', label: 'Backup', kind: 'api_key', hint: '…41aa', active: false, addedMs: Date.now() - 2 * 864e5 }] },
            { provider: 'anthropic', accounts: [{ id: 'c3', label: 'Work', kind: 'oauth', hint: 'me@work.com', active: true, addedMs: Date.now() - 30 * 864e5 }, { id: 'd4', label: 'Personal', kind: 'oauth', hint: 'me@gmail.com', active: false, addedMs: Date.now() - 864e5 }] },
          ];
          return st;
        }
        case 'accounts_activate': {
          const st = await this.invoke('accounts_list');
          let label = '';
          for (const p of st) if (p.provider === args.provider) for (const a of p.accounts) { a.active = a.id === args.id; if (a.active) label = a.label; }
          localStorage.setItem('mock.accounts', JSON.stringify(st));
          return label;
        }
        case 'accounts_begin_add': case 'accounts_add_key': case 'accounts_rename': case 'accounts_remove': return null;
        case 'accounts_end_add': return true;
        case 'gateway_connect': case 'gateway_refresh': await new Promise((r) => setTimeout(r, 600)); return { models: 214 };
        case 'hardware_info': await new Promise((r) => setTimeout(r, 300)); return { gpu: 'NVIDIA GeForce RTX 4070', vramGb: 12, ramGb: 32, ollama: false };
        case 'local_model_setup': return null;
        // rewind
        case 'checkpoint_create': { const id = Math.random().toString(16).slice(2).padEnd(12, '0') + 'abcdef1234567890abcdef12'.slice(0, 28); (window.__cps ||= []).unshift({ id, label: args.label, timeMs: Date.now(), files: 42 }); return window.__cps[0]; }
        case 'checkpoint_list': return window.__cps || [];
        case 'checkpoint_diff': return ['M src/renderer/resize.rs', 'M src/residency.rs', 'A src/renderer/fence.rs'];
        case 'checkpoint_restore': window.__restored = args.id; return 3;
        case 'open_terminal': {
          // Pretend the sign-in finished a moment later.
          const i = (args.args || []).indexOf('login');
          if (i >= 0) setTimeout(() => { const a = JSON.parse(localStorage.getItem('mock.auth') || '[]'); a.push({ provider: args.args[i + 1], kind: 'oauth', hint: '' }); localStorage.setItem('mock.auth', JSON.stringify(a)); }, 2500);
          return null;
        }
        case 'quickstart_folder': return 'C:\\Users\\dev\\Projects\\' + args.name;
        case 'clone_starter': await new Promise((r) => setTimeout(r, 400)); return 'C:\\Users\\dev\\Projects\\' + args.repo.split('/')[1];
        case 'update_check': return { tag: 'v0.3.0', current: '0.2.0', url: 'https://github.com/k4riot/sway/releases', notes: '' };
        case 'browser_open': return 'Edge';
        case 'workflow_status': return { superpowers: true, superpowersVersion: '7.0.2', cliAnything: false, cliHub: false, cliHubVersion: '', hubSkill: false, git: true, python: 'py' };
        case 'workflow_install': await new Promise((r) => setTimeout(r, 800)); return 'ok';
        case 'doctor_run': await new Promise((r) => setTimeout(r, 900)); return [
          { id: 'pi', label: 'pi', state: 'ok', detail: 'pi 1.7.0 · C:\\Users\\dev\\AppData\\Roaming\\npm\\pi.cmd' },
          { id: 'node', label: 'Node.js', state: 'warn', detail: 'v20.11.0: the AI browser needs Node 22 or newer.', fix: 'node' },
          { id: 'ext', label: 'Sway extensions', state: 'ok', detail: 'pi-app, pi-brain, pi-tools and pi-pc are installed.' },
          { id: 'git', label: 'Git', state: 'ok', detail: 'git version 2.47.1.windows.1' },
          { id: 'python', label: 'Python 3', state: 'ok', detail: 'via py' },
          { id: 'superpowers', label: 'Superpowers', state: 'ok', detail: 'installed · v7.0.2' },
          { id: 'cli-anything', label: 'CLI-Anything', state: 'ok', detail: 'installed' },
          { id: 'cli-hub', label: 'CLI-Hub', state: 'warn', detail: 'not installed', fix: 'cli-hub' },
          { id: 'browser', label: 'AI browser', state: 'ok', detail: 'msedge.exe works headless.' },
          { id: 'pc', label: 'PC control', state: 'ok', detail: 'Helper compiled and answered (screen, mouse, keyboard, windows, UI Automation).' },
          { id: 'pcscan', label: 'PC scan', state: 'ok', detail: "Every model knows this PC's OS, hardware and toolchains." }];
        case 'doctor_fix': await new Promise((r) => setTimeout(r, 600)); return 'Installing in a new window: winget install --id OpenJS.NodeJS.LTS -e. Restart Sway when it finishes.';
        case 'memory_get': return localStorage.getItem('mock.mem') || '';
        case 'memory_set': localStorage.setItem('mock.mem', args.text); return null;
        case 'memory_add': { const t = localStorage.getItem('mock.mem') || '# Project memory: runtime\n\n'; localStorage.setItem('mock.mem', t + `## ${args.section}\n- ${args.line}\n\n`); return null; }
        case 'update_install': return null;
        case 'ollama_ensure': return 'running';
        case 'pc_profile': return { scanned: new Date().toISOString(), platform: 'win32', os: 'Microsoft Windows 11 Pro', build: '26100', arch: '64-bit', cpu: 'AMD Ryzen 9 7950X3D 16-Core Processor', cores: 32, ramGb: 64, gpu: 'NVIDIA GeForce RTX 4090', drives: 'C: 412 GB free; F: 1630 GB free', tools: { git: 'git version 2.47.1', node: 'v20.11.0', python: 'Python 3.12.4', cargo: 'cargo 1.83.0', dotnet: '9.0.100' }, visualStudio: 'Visual Studio Community 2022', wdk: true };
        case 'voice_type': window.__voice = (window.__voice || 0) + 1; return null;
        // parallel agents
        case 'repo_info': return { isRepo: true, root: cwd, branch: 'main', dirty: 2 };
        case 'repo_init': return null;
        case 'swarm_base': return 'abc1234def5678';
        case 'swarm_worktree_add': return `C:\\Users\\dev\\AppData\\Roaming\\sway\\swarm\\runtime\\${args.id}`;
        case 'swarm_worktree_remove': case 'swarm_stop': return null;
        case 'swarm_start': (window.__workers ||= {})[args.id] = true; return null;
        case 'swarm_merge': return { id: args.id, files: [`src/${args.id}/mod.rs`, `src/${args.id}/tests.rs`], conflicts: args.id.endsWith('3') ? ['src/lib.rs'] : [], error: null };
        case 'swarm_diff': {
          const n = args.id.charCodeAt(args.id.length - 1) % 3;
          const files = [{ path: 'src/residency.rs', add: 8 + n * 5, del: 2 + n, binary: false }, { path: 'tests/residency.rs', add: 20 + n * 9, del: 0, binary: false }].slice(0, 1 + (n > 0 ? 1 : 0));
          const patch = `diff --git a/src/residency.rs b/src/residency.rs\n--- a/src/residency.rs\n+++ b/src/residency.rs\n@@ -40,7 +40,${9 + n} @@ impl ResidencyPolicy {\n     pub fn budget(&self) -> u64 {\n-        self.vram_total * 85 / 100\n+        let pct = if self.small_memory { ${72 - n * 4} } else { 85 };\n+        self.vram_total * pct / 100\n     }\n` + (files[1] ? `diff --git a/tests/residency.rs b/tests/residency.rs\nnew file mode 100644\n--- /dev/null\n+++ b/tests/residency.rs\n@@ -0,0 +1,4 @@\n+#[test]\n+fn small_memory_budget() {\n+    assert_eq!(policy(8).budget(), 5_760);\n+}\n` : '');
          return { files, add: files.reduce((a, f) => a + f.add, 0), del: files.reduce((a, f) => a + f.del, 0), patch, truncated: false };
        }
        case 'swarm_send': {
          const cmd = JSON.parse(args.line); const wid = args.id;
          const wout = (rec, ms) => setTimeout(() => emit('swarm-line', { id: wid, line: JSON.stringify(rec) }), ms);
          wout({ type: 'response', id: cmd.id, command: cmd.type, success: true, data: cmd.type === 'set_model' ? {} : null }, 20);
          if (cmd.type === 'prompt') {
            const plan = /planning work/.test(cmd.message);
            const tools = plan ? 3 : 4 + (wid.charCodeAt(wid.length - 1) % 5);
            const step = plan ? 300 : 500 + (wid.charCodeAt(wid.length - 1) % 3) * 300;
            const names = ['read', 'grep', 'edit', 'bash', 'edit', 'read', 'edit', 'bash', 'edit'];
            for (let i = 0; i < tools; i++) wout({ type: 'tool_execution_start', toolCallId: wid + i, toolName: names[i], args: names[i] === 'bash' ? { command: 'cargo test' } : { path: `src/part${i}.rs` } }, step * (i + 1));
            if (/You are judging \d+ versions/.test(cmd.message)) {
              wout({ type: 'tool_execution_start', toolCallId: wid + 'j', toolName: 'read', args: { path: 'src/residency.rs' } }, 400);
              wout({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: '{"pick": 2, "why": "Version 2 lowers the budget on small GPUs and adds a regression test; version 1 has no test and version 3 cuts the budget more than the task asked.", "scores": [6, 9, 7]}' }], stopReason: 'stop', usage: { input: 12000, output: 300 } } }, 1600);
              wout({ type: 'agent_settled', aborted: false }, 1650);
              return null;
            }
            const text = plan ? JSON.stringify({ parts: [{ title: 'Renderer resize fix', task: 'Fix the fence stall on resize', files: ['src/renderer/resize.rs'] }, { title: 'Residency budget', task: 'Lower texture residency on small GPUs', files: ['src/residency.rs'] }, { title: 'Tests', task: 'Add regression tests', files: ['tests/resize.rs'] }] }) : 'Changed the files for my part and ran the tests: all passing.';
            const fail = !plan && wid === 'w2' && !window.__failedOnce;
            if (fail) window.__failedOnce = true;
            wout({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: fail ? '' : text }], stopReason: fail ? 'error' : 'stop', errorMessage: fail ? '429 rate_limit_error: You have hit your usage limit. Try again in 3 hours.' : undefined, usage: { input: 9000, output: 1200 } } }, step * (tools + 1));
            wout({ type: 'agent_settled', aborted: false }, step * (tools + 1) + 50);
          }
          return null;
        }
        case 'local_model_tune': await new Promise((r) => setTimeout(r, 200)); return null;
        case 'brain_chat': {
          await new Promise((r) => setTimeout(r, 600));
          if (args.json === false) return "Hey! 👋 I'm Sway's local brain, running right on your PC. What are we building today?";
          window.__brainCalls = (window.__brainCalls || 0) + 1;
          if (/router/.test(args.system)) {
            const lines = args.user.split('\n').filter((l) => /^[1-9]\d*\. /.test(l));
            const find = (re) => lines.findIndex((l) => re.test(l)) + 1;
            if (/Task: (hi|hello|thanks)\b/i.test(args.user)) return JSON.stringify({ order: [0, find(/Flint/)], why: 'a greeting, nothing to hand off' });
            const hard = /refactor|fix|debug|implement|tests/i.test(args.user);
            const order = hard ? [find(/Claude Opus/), find(/Kimi/), find(/Balanced/)] : [find(/Flint/), find(/Cheap/)];
            return JSON.stringify({ order: order.filter((n) => n > 0), why: hard ? 'multi-file debugging needs the strongest model' : 'quick question, a free model is enough' });
          }
          if (/\[poor\]/.test(args.user) && !window.__brainFailed) { window.__brainFailed = true; return '<think>hmm</think>{"ok":false,"why":"It stopped before running the tests it was asked to run."}'; }
          return '{"ok":true}';
        }
        case 'graphify_status': {
          const mode = localStorage.getItem('mock.graphify') || 'built';
          const built = mode === 'built';
          return { installed: mode !== 'none', exe: 'C:\\Users\\you\\.local\\bin\\graphify.exe', version: '0.9.124', skill: mode !== 'none', guard: mode !== 'none', hook: false,
            graph: { exists: built, nodes: built ? 144 : 0, links: built ? 330 : 0, communities: built ? 6 : 0, builtMs: Date.now() - 4 * 60000, report: built, html: built, dir: 'C:\\Users\\you\\Projects\\runtime\\graphify-out' } };
        }
        case 'graphify_install': return null;
        case 'graphify_build': await new Promise((r) => setTimeout(r, 900)); localStorage.setItem('mock.graphify', 'built'); return 'Code graph updated. 144 nodes, 330 edges, 6 communities.';
        case 'graphify_graph': {
          const g = await fetch('/__graph.json').then((r) => (r.ok ? r.json() : Promise.reject())).catch(() => sampleGraph());
          const id = (x) => (typeof x === 'string' ? x : JSON.stringify(x));
          return { nodes: g.nodes.map((n) => ({ id: id(n.id), label: n.label || '', type: n.file_type || '', file: n.source_file || '', loc: n.source_location || '', community: n.community ?? null })),
            links: (g.links || g.edges).map((l) => ({ s: id(l.source), t: id(l.target), r: l.relation || '', c: l.confidence || '' })) };
        }
        case 'graphify_report': return fetch('/__report.md').then((r) => (r.ok ? r.text() : Promise.reject())).catch(() => '# Graph report\n\n6 communities. Core: `Runtime`, `Residency`, `Renderer`.');
        case 'graphify_ask': await new Promise((r) => setTimeout(r, 500)); return args.kind === 'path'
          ? `Shortest path (3 hops):\n  ${args.args[0]} --uses--> BaseClient --contains--> Response --references--> ${args.args[1]}`
          : args.kind === 'explain' ? `${args.args[0]} (code, client.py:L612)\nCommunity: Client & transports\n26 connections: inherits BaseClient; uses Request, Response, Timeout, HTTPTransport…` 
          : `Top matches for "${args.args[0]}":\n  Client  (client.py:L612)  26 edges\n  AsyncClient  (client.py:L1328)  25 edges\n  BaseClient  (client.py:L80)  18 edges\n\nClient --uses--> Timeout, Headers, Cookies\nClient --calls--> HTTPTransport.handle_request`;
        case 'graphify_hook': return null;
        case 'plugin_catalog': return [
          { name: 'frontend-design', description: 'Frontend design skill for UI/UX implementation', category: 'development', author: 'Anthropic', repo: 'anthropics/claude-plugins-official', path: 'plugins/frontend-design' },
          { name: 'code-review', description: 'Automated code review with specialised agents', category: 'productivity', author: 'Anthropic', repo: 'anthropics/claude-plugins-official', path: 'plugins/code-review' },
          { name: 'security-guidance', description: 'Warns about risky patterns while you edit', category: 'security', author: 'Anthropic', repo: 'anthropics/claude-plugins-official', path: 'plugins/security-guidance' },
          { name: 'unity', description: "Unity's official plugin, with curated skills for game development", category: 'development', author: 'Unity', repo: 'unity-technologies/unity-agent-plugin', path: '' },
          { name: 'databricks', description: 'Databricks skills for the CLI, Apps, Lakebase and Model Serving', category: 'database', author: 'Databricks', repo: 'databricks/databricks-agent-skills', path: '' },
        ];
        case 'install_github_plugin': await new Promise((r) => setTimeout(r, 400)); return { skills: ['frontend-design'], prompts: [], mcpServers: [] };
        case 'pty_start': {
          const id = (window.__mockPty = (window.__mockPty || 0) + 1);
          const say = (data, ms) => setTimeout(() => emit('pty-data', { id, data }), ms);
          say(`\x1b[1m${args.tool || 'pi'}\x1b[0m mock terminal in ${args.cwd}\r\n> `, 50);
          if (args.tool === 'claude') {
            say('add a dark mode toggle to the settings page\r\n\x1b[2m● Reading settings.html…\x1b[0m\r\n● Editing styles.css\r\n', 900);
            say('\x1b[33m  ⎿  Claude usage limit reached. Your limit will reset at 3pm (Europe/London).\x1b[0m\r\n> ', window.__mockLimitMs ?? 6500);
          }
          return id;
        }
        case 'pty_write': setTimeout(() => emit('pty-data', { id: args.id, data: args.data === '\r' ? '\r\n> ' : args.data }), 0); return null;
        case 'pty_resize': return null;
        case 'pty_kill': setTimeout(() => emit('pty-exit', { id: args.id, code: 0 }), 50); return null;
        case 'save_reel': return `C:\\Users\\dev\\Videos\\Sway\\${args.name}.${args.ext}`;
        case 'checkpoint_patch': return { files: [{ path: 'src/residency.rs', add: 2, del: 1, binary: false }], add: 2, del: 1, truncated: false, patch: 'diff --git a/src/residency.rs b/src/residency.rs\n--- a/src/residency.rs\n+++ b/src/residency.rs\n@@ -40,3 +40,4 @@\n-        self.vram_total * 85 / 100\n+        let pct = if self.small_memory { 72 } else { 85 };\n+        self.vram_total * pct / 100\n' };
        case 'project_note_read': return window.__agentsMd || '';
        case 'project_note_write': window.__agentsMd = args.text; return null;
        case 'settings_file_write': window.__settingsFile = args.text; return null;
        case 'settings_file_read': return window.__settingsFile || '{}';
        case 'review_diff': return { files: [{ path: 'src/residency.rs', add: 2, del: 1, binary: false }, { path: 'tests/residency.rs', add: 4, del: 0, binary: false }], add: 6, del: 1, truncated: false, patch: 'diff --git a/src/residency.rs b/src/residency.rs\n--- a/src/residency.rs\n+++ b/src/residency.rs\n@@ -40,4 +40,5 @@ impl ResidencyPolicy {\n     pub fn budget(&self) -> u64 {\n-        self.vram_total * 85 / 100\n+        let pct = if self.small_memory { 72 } else { 85 };\n+        self.vram_total * pct / 100\n     }\ndiff --git a/tests/residency.rs b/tests/residency.rs\nnew file mode 100644\n--- /dev/null\n+++ b/tests/residency.rs\n@@ -0,0 +1,4 @@\n+#[test]\n+fn small_memory_budget() {\n+    assert_eq!(policy(8).budget(), 5_760);\n+}\n' };
        case 'review_status': return { installed: true, signedIn: true, remote: 'https://github.com/dev/runtime.git', branch: 'main', defaultBranch: 'main' };
        case 'review_commit': return 'a1b2c3d';
        case 'review_open_pr': window.__pr = args; return 'https://github.com/dev/runtime/pull/7';
        case 'gh_issue': return { number: Number(args.reference) || 12, title: 'Textures pop in on 8 GB GPUs', body: 'On small GPUs textures load late.', url: 'https://github.com/dev/runtime/issues/12', comments: [] };
        case 'gh_login': return null;
        case 'remote_start': window.__remote = { urls: ['http://192.168.1.23:7861/?k=4f2a9c1e7b3d5a6f8e0c2b4d6f8a0c1e2d3f'], token: 'x', port: 7861 }; return window.__remote;
        case 'remote_status': return window.__remote || null;
        case 'remote_stop': window.__remote = null; return null;
        case 'remote_publish': window.__snap = args.json; return null;
        case 'telegram_start': window.__tg = args; return 'sway_helper_bot';
        case 'telegram_stop': return null;
        case 'telegram_send': (window.__tgSent ||= []).push(args.text); return null;
        case 'guard_mode': { const k = args.scope ? 'mock.guard.' + args.scope : 'mock.guard'; if (args.mode) { if (args.mode === 'default') localStorage.removeItem(k); else localStorage.setItem(k, args.mode); } return (args.scope && localStorage.getItem('mock.guard.' + args.scope)) || localStorage.getItem('mock.guard') || 'careful'; }
        case 'preview_start': return { url: 'preview-demo.html', kind: 'static', command: '' };
        case 'preview_stop': return null;
        case 'project_files': return ['src/main.rs', 'src/residency.rs', 'src/renderer/resize.rs', 'src/renderer/fence.rs', 'tests/residency.rs', 'Cargo.toml', 'README.md', 'docs/profiles.md'];
        case 'autostart_get': return !!window.__autostart;
        case 'autostart_set': window.__autostart = args.on; return null;
        case 'agent_transcript': return args.tool === 'claude' ? 'User: add a dark mode toggle to the settings page\n\nAgent: On it.\n[used Edit: {"file_path":"styles.css"}]' : '';
        case 'list_tools': return [
          { id: 'pi', name: 'pi', maker: 'Earendil', path: 'C:\\Users\\dev\\.pi\\agent\\bin\\pi.cmd', privateIsolated: true, custom: false },
          { id: 'codex', name: 'Codex CLI', maker: 'OpenAI', path: 'C:\\Users\\dev\\AppData\\Roaming\\npm\\codex.cmd', privateIsolated: true, custom: false },
          { id: 'claude', name: 'Claude Code', maker: 'Anthropic', path: 'claude.exe', privateIsolated: true, custom: false },
          { id: 'opencode', name: 'OpenCode', maker: 'SST', path: 'opencode.exe', privateIsolated: true, custom: false },
          { id: 'gemini', name: 'Gemini CLI', maker: 'Google', path: 'gemini.cmd', privateIsolated: false, custom: false },
          { id: 'copilot', name: 'Copilot CLI', maker: 'GitHub', path: 'copilot.cmd', privateIsolated: false, custom: false },
          { id: 'custom:0', name: 'aichat', maker: 'Custom', path: 'aichat.exe', privateIsolated: false, custom: true },
        ];
        case 'list_normal_sessions': return [
          { path: 'n1.jsonl', id: 'n1', cwd, name: null, title: 'Refactor the router cooldowns', modifiedMs: Date.now() - 3600e3, size: 1, messageCount: 12 },
          { path: 'n2.jsonl', id: 'n2', cwd: 'C:\\Users\\dev\\Projects\\pi-app', name: 'Release checklist', title: 'Release', modifiedMs: Date.now() - 86400e3, size: 1, messageCount: 20 },
        ];
        case 'import_session': return 'private-' + args.path;
        case 'pi_start': gen++; return { gen, piPath: 'pi.cmd', cwd, session: null, note: null };
        case 'pi_send': handle(JSON.parse(args.line)); return null;
        case 'list_sessions': if (mp.active()) return [{ path: 'p1.jsonl', id: 'p1', cwd, name: null, title: 'Private: plan the surprise trip', modifiedMs: Date.now() - 120000, size: 1, messageCount: 4 }];
          return [
          { path: `${cwd}\\.pi\\s.jsonl`, id: 'abc123', cwd, name: 'Laptop profile tuning', title: 'Compare profiles', modifiedMs: Date.now() - 60000, size: 1, messageCount: 8 },
          { path: 'b.jsonl', id: 'b', cwd, name: null, title: 'Fix D3D12 fence stall on resize', modifiedMs: Date.now() - 3600e3 * 5, size: 1, messageCount: 31 },
          { path: 'c.jsonl', id: 'c', cwd: 'C:\\Users\\dev\\Projects\\pi-app', name: null, title: 'Build the desktop launcher', modifiedMs: Date.now() - 86400e3 * 2, size: 1, messageCount: 54 },
        ];
        case 'save_settings': localStorage.setItem(mp.active() ? 'mock.settings.private' : 'mock.settings', JSON.stringify(args.settings)); return 'pi.cmd';
        case 'brain_graph': return mockGraph();
        case 'brain_read': return mockNote(args.id);
        case 'brain_write': return null;
        case 'brain_trash': return 'trash';
        case 'models_config_add': return null;
        case 'prepare_attachments': return args.paths.map((p) => ({ kind: 'file', name: p, path: p, size: 1234 }));
        default: return null;
      }
    },
  };
}

function mockGraph() {
  const n = (id, kind, extra = {}) => ({ id, title: id.split('/').pop(), folder: id.includes('/') ? id.split('/')[0] : '', kind, status: '', scope: '', score: 0, uses: 0, size: 100, modifiedMs: Date.now() - Math.random() * 9e8, ...extra });
  const nodes = [n('VAULT-INDEX', 'index'), n('Brain/Brain', 'procedural'), n('Brain/Policies', 'procedural'), n('Brain/Collective-Wisdom', 'team'), n('Brain/Blackboard', 'team'),
    n('Projects/runtime', 'project'), n('Projects/pi-app', 'project'), n('Domains/ui', 'domain'), n('Domains/tables', 'domain'), n('Domains/rust', 'domain'), n('Domains/build', 'domain'),
    n('Agents/kimi-k3.1-pro', 'agent'), n('Agents/gemini-4-neon', 'agent'), n('Episodes/2026-12-01', 'episode')];
  const L = [['Align numeric table columns', 'ui tables runtime', 3, 'collective'], ['Use tabular numbers in status cards', 'ui pi-app', 1], ['Run cmd for cargo in PS 5.1', 'build pi-app', 2], ['Semicolon after if-let MutexGuard', 'rust pi-app', 1], ['Right pane must not overlap composer', 'ui pi-app', 0], ['Prefer ConPTY polling for exit', 'rust pi-app', 0]];
  const links = [];
  for (const id of ['Brain/Brain', 'Brain/Policies', 'Brain/Collective-Wisdom', 'Brain/Blackboard', 'Projects/runtime', 'Projects/pi-app', 'Domains/ui', 'Domains/tables', 'Domains/rust', 'Domains/build', 'Agents/kimi-k3.1-pro', 'Agents/gemini-4-neon']) links.push({ s: 'VAULT-INDEX', t: id });
  L.forEach(([t, tags, score, scope], i) => {
    const id = `Lessons/L-2026120${i}-${t.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    nodes.push(n(id, 'lesson', { title: t, score, scope: scope || 'private', status: 'active' }));
    for (const tg of tags.split(' ')) links.push({ s: id, t: tg === 'runtime' || tg === 'pi-app' ? `Projects/${tg}` : `Domains/${tg}` });
    links.push({ s: id, t: i % 2 ? 'Agents/kimi-k3.1-pro' : 'Agents/gemini-4-neon' }, { s: id, t: 'Episodes/2026-12-01' }, { s: id, t: 'VAULT-INDEX' });
    if (scope) links.push({ s: 'Brain/Collective-Wisdom', t: id }, { s: 'Brain/Policies', t: id });
  });
  return { vault: 'C:\\Users\\dev\\Documents\\Pi Brain', exists: true, nodes, links };
}

function mockNote(id) {
  if (id.startsWith('Lessons/')) return `---\nid: ${id.split('/')[1]}\ntype: lesson\nstatus: active\nscope: collective\nscore: 3\nhelpful: 2\nuses: 5\nproject: runtime\nagent: kimi-k3.1-pro\nversion: 3\n---\n# Align numeric table columns\n\n## What went wrong\nNumbers were left aligned and hard to compare.\n\n## How it was improved\nRight-aligned numeric columns; kept the label column left.\n\n## Rule for next time\n> For comparison tables right-align numeric columns and keep the first column left\n\n## Links\n- Project: [[Projects/runtime]]\n- Domain: [[Domains/tables]]\n- Hub: [[VAULT-INDEX]]\n`;
  return `# ${id.split('/').pop()}\n\nHub: [[VAULT-INDEX]]\n`;
}

// A self-contained sample code graph (6 communities) for the mock knowledge-graph view.
function sampleGraph() {
  const groups = [['Runtime', 'runtime.rs'], ['Residency', 'residency.rs'], ['Renderer', 'renderer.rs'], ['Shaders', 'shaders.rs'], ['Input', 'input.rs'], ['Config', 'config.rs']];
  const nodes = [], links = [];
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  groups.forEach(([name, file], c) => {
    nodes.push({ id: name, label: name, file_type: 'code', source_file: `src/${file}`, community: c });
    for (let i = 0; i < 22; i++) {
      const id = `${name}::fn_${i}`;
      nodes.push({ id, label: `${name.toLowerCase()}_${['init', 'load', 'tick', 'flush', 'evict', 'bind', 'draw', 'parse', 'apply', 'reset', 'poll'][i % 11]}${i > 10 ? '_' + i : ''}()`, file_type: 'code', source_file: `src/${file}`, source_location: `L${10 + i * 7}`, community: c });
      links.push({ source: name, target: id, relation: 'contains', confidence: 'EXTRACTED' });
      if (i && rnd() < 0.5) links.push({ source: id, target: `${name}::fn_${Math.floor(rnd() * i)}`, relation: 'calls', confidence: 'EXTRACTED' });
    }
  });
  for (let i = 0; i < 40; i++) {
    const a = groups[Math.floor(rnd() * 6)][0], b = groups[Math.floor(rnd() * 6)][0];
    links.push({ source: `${a}::fn_${Math.floor(rnd() * 22)}`, target: `${b}::fn_${Math.floor(rnd() * 22)}`, relation: 'calls', confidence: 'INFERRED' });
  }
  return { nodes, links };
}
