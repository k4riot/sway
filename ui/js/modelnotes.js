// Per-model instructions: text added to the system prompt whenever that model answers (applied by
// Sway's pi extension), e.g. a way of talking, an expert role, skills to use, or a roleplay character.

import { h, modal, toast } from './ui.js';
import { keyOf } from './router.js';

const TEMPLATES = [
  ['Talking style', 'Talk in a relaxed, friendly way. Keep answers short and skip the filler. Use plain words, not jargon.'],
  ['Expert role', 'You are a senior Rust and Windows engineer. Prefer idiomatic, well-tested solutions and explain trade-offs briefly.'],
  ['Skills', 'Before writing code, check the project\'s existing patterns. When a task matches one of your skills, load and follow that skill.'],
  ['Roleplay', 'Stay in character as "Nova", a witty starship engineer. Keep the character consistent for the whole conversation, but drop it if I ask you to.'],
  ['Language', 'Always reply in Spanish, but keep code, file names and commands in English.'],
];

export function hasInstructions(app, model) {
  return !!(app.settings.modelInstructions || {})[keyOf(model)]?.trim();
}

/** Opens the editor; resolves true if something was saved or cleared. */
export function editInstructions(app, model) {
  const key = keyOf(model);
  const current = (app.settings.modelInstructions || {})[key] || '';
  return new Promise((resolve) => {
    let changed = false;
    const ta = h('textarea.mi-text', { placeholder: 'e.g. "Answer like a calm senior engineer. Use British spelling. Always suggest a test for any fix."', spellcheck: 'true' });
    ta.value = current;
    const count = h('span.mi-count');
    const sync = () => { count.textContent = `${ta.value.trim().length.toLocaleString()} characters`; };
    ta.addEventListener('input', sync);
    const chips = h('div.mi-chips', TEMPLATES.map(([label, text]) => h('button.mi-chip', {
      type: 'button', title: text,
      on: { click: () => { ta.value = ta.value.trim() ? `${ta.value.trimEnd()}\n\n${text}` : text; sync(); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } },
    }, '+ ', label)));
    const save = async (text) => {
      const map = { ...(app.settings.modelInstructions || {}) };
      if (text.trim()) map[key] = text.trim(); else delete map[key];
      await app.updateSettings({ modelInstructions: map });
      changed = true;
      app.renderModelChip?.();
      toast(text.trim() ? `Instructions saved for ${model.name || model.id}. They apply from the next message.` : `Instructions removed from ${model.name || model.id}.`, 'success', { timeout: 3500 });
      m.close();
    };
    const m = modal({
      title: `Instructions for ${model.name || model.id}`,
      subtitle: 'Added to the system prompt whenever this model answers, from the first message of every chat. Other models never see them. Works in the GUI, in Terminal mode and after automatic failover.',
      wide: true,
      className: 'mi-modal',
      body: h('div.modal-body',
        h('div.mi-label', 'Quick start'), chips,
        ta,
        h('div.mi-meta', count, h('span', `Applies to ${key}${app.isPrivate ? ' in private mode' : ''}.`))),
      footer: [
        current ? h('button.btn.danger', { type: 'button', on: { click: () => save('') } }, 'Remove') : null,
        h('span.spacer'),
        h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Cancel'),
        h('button.btn.primary', { type: 'button', on: { click: () => save(ta.value) } }, 'Save'),
      ],
      onClose: () => resolve(changed),
    });
    sync();
    setTimeout(() => ta.focus(), 50);
  });
}
