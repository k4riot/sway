// Shareable replays: one HTML file that plays a chat back step by step (the prompt, each tool step, the answers),
// in any browser, with play/pause and speed. No server, nothing uploaded; you choose where to save it.

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const textOf = (content) => (typeof content === 'string' ? content : (content || []).filter((c) => c?.type === 'text').map((c) => c.text || '').join('\n'));

/** The chat as replay steps: { kind: 'user' | 'agent' | 'tool', text, detail, model, t }. */
export function replaySteps(messages, scrub = (s) => s) {
  const steps = [];
  const results = new Map();
  for (const m of messages || []) if (m?.role === 'toolResult') results.set(m.toolCallId, m);
  for (const m of messages || []) {
    if (m?.role === 'user') {
      const t = textOf(m.content).replace(/^\[Sway mode: [^\]]+\] [\s\S]*?\n\n/, '').replace(/<file path="[^"]*">[\s\S]*?<\/file>/g, '[file]').trim();
      if (t) steps.push({ kind: 'user', text: scrub(t.slice(0, 4000)), t: m.timestamp });
    } else if (m?.role === 'assistant') {
      for (const c of m.content || []) {
        if (c?.type === 'text' && c.text?.trim()) steps.push({ kind: 'agent', text: scrub(c.text.trim().slice(0, 6000)), model: m.model, t: m.timestamp });
        if (c?.type === 'toolCall') {
          const a = c.arguments || {};
          const what = a.path || a.file_path || a.command || a.pattern || a.url || a.query || '';
          const r = results.get(c.id);
          const out = textOf(r?.content).trim();
          steps.push({ kind: 'tool', text: `${c.name}${what ? ` ${String(what).split('\n')[0].slice(0, 160)}` : ''}`, detail: scrub(out.slice(0, 1500)), error: !!r?.isError, t: m.timestamp });
        }
      }
    }
  }
  return steps;
}

/** A complete, self-contained HTML page that replays the steps. */
export function replayHtml(steps, { title = 'A Sway session', when = new Date().toLocaleDateString('en-CA') } = {}) {
  const data = JSON.stringify(steps).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Sway replay</title>
<style>
:root{color-scheme:dark;--bg:#0f0f11;--panel:#18181b;--line:#2a2a2e;--text:#ececec;--muted:#9a9aa0;--accent:#e07a4f;--ok:#4ade80;--err:#f87171}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 -apple-system,"Segoe UI",system-ui,sans-serif}
header{position:sticky;top:0;z-index:2;display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:12px 18px;background:rgba(15,15,17,.95);border-bottom:1px solid var(--line)}
.logo{width:28px;height:28px;border-radius:8px;background:linear-gradient(135deg,#f39a6b,#c4552a);display:grid;place-items:center;color:#fff;font-weight:800}
h1{font-size:15px;margin:0;flex:1;min-width:160px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
button,select{font:inherit;font-size:13px;color:var(--text);background:#232327;border:1px solid var(--line);border-radius:8px;padding:6px 12px;cursor:pointer}
button.primary{background:var(--text);color:#111;border-color:var(--text);font-weight:650}
.bar{flex-basis:100%;height:3px;background:var(--line);border-radius:3px;overflow:hidden}.bar i{display:block;height:100%;width:0;background:var(--accent);transition:width .2s}
main{max-width:860px;margin:0 auto;padding:18px 18px 120px;display:grid;gap:10px}
.step{animation:in .25s ease-out}@keyframes in{from{opacity:0;transform:translateY(6px)}}
.user{justify-self:end;max-width:85%;background:#26262b;border-radius:14px;padding:10px 14px;white-space:pre-wrap}
.agent{white-space:pre-wrap}.agent .who{font-size:12px;color:var(--muted);margin-bottom:2px}
.tool{font:12.5px/1.5 ui-monospace,"Cascadia Code",Consolas,monospace;color:var(--muted);border-left:2px solid var(--line);padding:2px 0 2px 10px}
.tool b{color:#8fb4ff;font-weight:600}.tool.err b{color:var(--err)}
.tool details{margin-top:4px}.tool pre{margin:4px 0 0;white-space:pre-wrap;max-height:220px;overflow:auto;background:var(--panel);padding:8px;border-radius:8px}
footer{position:fixed;bottom:0;left:0;right:0;padding:10px;text-align:center;font-size:12.5px;color:var(--muted);background:linear-gradient(transparent,var(--bg) 40%)}
footer a{color:var(--accent);text-decoration:none}
</style></head><body>
<header><div class="logo">≈</div><h1>${esc(title)}</h1>
<button class="primary" id="play">Play</button><button id="all">Show all</button>
<select id="speed"><option value="1">1×</option><option value="2" selected>2×</option><option value="4">4×</option></select>
<div class="bar"><i id="prog"></i></div></header>
<main id="feed"></main>
<footer>Recorded ${esc(when)} · made with <a href="https://github.com/k4riot/sway" target="_blank" rel="noopener">Sway</a>, the free AI coding app</footer>
<script>
const steps=${data};let i=0,timer=null;const feed=document.getElementById('feed');
const e=(s)=>String(s??'').replace(/[&<>"]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]);
function el(s){const d=document.createElement('div');d.className='step '+s.kind+(s.error?' err':'');
if(s.kind==='user')d.innerHTML=e(s.text);
else if(s.kind==='agent')d.innerHTML='<div class="who">'+e(s.model||'Agent')+'</div>'+e(s.text);
else d.innerHTML='<b>'+e(s.text.split(' ')[0])+'</b> '+e(s.text.split(' ').slice(1).join(' '))+(s.detail?'<details><summary>output</summary><pre>'+e(s.detail)+'</pre></details>':'');
return d}
function show(){if(i>=steps.length){stop();return}feed.append(el(steps[i]));i++;document.getElementById('prog').style.width=(100*i/steps.length)+'%';scrollTo({top:document.body.scrollHeight,behavior:'smooth'})}
function delay(){const s=steps[i]||{};const base=s.kind==='tool'?450:Math.min(2600,600+(s.text||'').length*12);return base/Number(document.getElementById('speed').value)}
function tick(){show();if(i<steps.length)timer=setTimeout(tick,delay())}
function stop(){clearTimeout(timer);timer=null;document.getElementById('play').textContent=i>=steps.length?'Replay':'Play'}
document.getElementById('play').onclick=()=>{if(timer){stop();return}if(i>=steps.length){i=0;feed.innerHTML=''}document.getElementById('play').textContent='Pause';tick()};
document.getElementById('all').onclick=()=>{stop();while(i<steps.length)show()};
setTimeout(()=>document.getElementById('play').click(),600);
</script></body></html>`;
}
