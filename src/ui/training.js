// Training Grounds side panel: sandbox toggles, reset, and the live recognizer readout (top 3 guesses).
import { RUNES } from '../shared/runes.js';
import { RUNE_CONFIDENCE } from '../shared/constants.js';
import { h, btn, toggle } from './dom.js';

export function createTraining(ctx, parent) {
  const el = h('aside', 'training');
  const tab = h('button', 'tr-tab', { type: 'button', 'aria-expanded': 'true' }, h('span', null, { text: 'Training' }), h('i', 'tr-caret'));
  const body = h('div', 'tr-body scroll');
  const state = { infiniteMana: true, noCooldowns: true, revealAll: false };
  const toggles = {};
  const emit = (key, value) => ctx.emit('ui:training', { key, value });
  const mk = (key, label) => {
    const t = toggle(label, state[key], (v) => { state[key] = v; emit(key, v); });
    toggles[key] = t;
    body.appendChild(t.el);
  };
  mk('infiniteMana', 'Infinite mana');
  mk('noCooldowns', 'No cooldowns');
  mk('revealAll', 'Reveal all spells');
  body.appendChild(btn('Reset arena', 'small', () => emit('reset', true)));

  const pad = h('div', 'pad');
  pad.appendChild(h('div', 'pad-h', { text: 'Rune reader' }));
  const rows = [];
  for (let i = 0; i < 3; i++) {
    const name = h('span', 'pad-n', { text: '–' });
    const fill = h('i', 'pad-f');
    const val = h('span', 'pad-v', { text: '' });
    const row = h('div', 'pad-r', null, name, h('span', 'pad-bar', null, fill), val);
    pad.appendChild(row);
    rows.push({ row, name, fill, val, id: null, q: -1 });
  }
  pad.appendChild(h('div', 'pad-t', { text: 'Hold cast and draw: guesses update live.' }));
  body.appendChild(pad);

  el.appendChild(tab);
  el.appendChild(body);
  parent.appendChild(el);

  let open = true;
  tab.addEventListener('click', () => {
    open = !open;
    el.classList.toggle('closed', !open);
    tab.setAttribute('aria-expanded', open ? 'true' : 'false');
  });

  const api = {
    show(opts) {
      const o = opts || {};
      for (const k in state) {
        if (o[k] !== undefined) { state[k] = !!o[k]; toggles[k].set(state[k]); }
      }
      el.classList.add('on');
      if (ctx.ui.compact && open) tab.click();
    },
    hide() { el.classList.remove('on'); },
    /** top3: [{ runeId, score }] (or null to clear). No allocations; DOM written only on change. */
    setGuesses(top3) {
      for (let i = 0; i < 3; i++) {
        const r = rows[i];
        const g = top3 && top3[i];
        const id = g ? g.runeId : null;
        const q = g ? Math.round(g.score * 100) : -1;
        if (id !== r.id) {
          r.id = id;
          r.name.textContent = id ? (RUNES[id] ? RUNES[id].name : id) : '–';
        }
        if (q !== r.q) {
          r.q = q;
          r.fill.style.transform = 'scaleX(' + (q < 0 ? 0 : Math.min(1, q / 100)) + ')';
          r.val.textContent = q < 0 ? '' : q + '%';
          r.row.classList.toggle('pass', q >= RUNE_CONFIDENCE * 100);
        }
      }
    },
    dispose() { el.remove(); },
  };
  return api;
}
