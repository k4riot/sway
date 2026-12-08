// Injected by Sway's preview proxy into the page you're previewing (never into your files).
// In pick mode, hovering outlines an element and clicking it sends a description of it to Sway, so you can say
// "make this bigger". It also reports page errors to Sway, and tells it when the page loads.
(function () {
  if (window.__swayPick) return;
  window.__swayPick = true;
  const post = (msg) => { try { window.parent.postMessage({ sway: true, ...msg }, '*'); } catch (e) { /* not framed */ } };
  let on = false;
  let box = null;
  let label = null;

  function cssPath(el) {
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && parts.length < 6; n = n.parentElement) {
      if (n.id) { parts.unshift('#' + CSS.escape(n.id)); break; }
      let p = n.tagName.toLowerCase();
      const cls = [...n.classList].filter((c) => !/^(hover|active|focus)/.test(c)).slice(0, 2);
      if (cls.length) p += '.' + cls.map((c) => CSS.escape(c)).join('.');
      const sib = n.parentElement ? [...n.parentElement.children].filter((c) => c.tagName === n.tagName) : [];
      if (sib.length > 1) p += `:nth-of-type(${sib.indexOf(n) + 1})`;
      parts.unshift(p);
    }
    return parts.join(' > ');
  }

  function ensureBox() {
    if (box) return;
    box = document.createElement('div');
    box.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;border:2px solid #e07a4f;background:rgba(224,122,79,.12);border-radius:3px;transition:all .06s';
    label = document.createElement('div');
    label.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;background:#e07a4f;color:#fff;font:600 11px/1.6 system-ui,sans-serif;padding:0 6px;border-radius:3px;white-space:nowrap';
    document.documentElement.append(box, label);
  }

  function show(el) {
    ensureBox();
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', display: 'block' });
    label.textContent = el.tagName.toLowerCase() + (el.id ? '#' + el.id : el.classList[0] ? '.' + el.classList[0] : '');
    Object.assign(label.style, { left: r.left + 'px', top: Math.max(0, r.top - 18) + 'px', display: 'block' });
  }

  function hide() { if (box) { box.style.display = 'none'; label.style.display = 'none'; } }

  function onMove(e) { if (on && e.target && e.target !== box) show(e.target); }
  function onClick(e) {
    if (!on) return;
    e.preventDefault();
    e.stopPropagation();
    const el = e.target;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    post({
      type: 'picked',
      selector: cssPath(el),
      tag: el.tagName.toLowerCase(),
      text: (el.innerText || el.value || el.alt || '').trim().slice(0, 300),
      html: el.outerHTML.slice(0, 1200),
      rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
      style: { color: cs.color, background: cs.backgroundColor, font: `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily.split(',')[0]}`, padding: cs.padding, margin: cs.margin },
      page: location.pathname + location.search,
    });
    setMode(false);
  }

  function setMode(v) {
    on = !!v;
    document.documentElement.style.cursor = on ? 'crosshair' : '';
    if (!on) hide();
    post({ type: 'pick-mode', on });
  }

  window.addEventListener('message', (e) => {
    const d = e.data || {};
    if (d.swayPick === 'on') setMode(true);
    if (d.swayPick === 'off') setMode(false);
  });
  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', (e) => { if (on && e.key === 'Escape') setMode(false); }, true);
  window.addEventListener('error', (e) => post({ type: 'error', message: String(e.message || e.error), source: (e.filename || '').split('/').pop() + ':' + (e.lineno || '') }));
  window.addEventListener('unhandledrejection', (e) => post({ type: 'error', message: 'Unhandled promise: ' + String((e.reason && e.reason.message) || e.reason) }));
  const origError = console.error;
  console.error = function () { post({ type: 'error', message: [...arguments].map((a) => (a && a.message) || String(a)).join(' ').slice(0, 500) }); return origError.apply(console, arguments); };
  post({ type: 'loaded', page: location.pathname + location.search, title: document.title });
})();
