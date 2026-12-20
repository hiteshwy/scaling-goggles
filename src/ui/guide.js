// Tutorial guide: "Lumen", a glowing orb with a face, and a parchment speech scroll at the top centre.
import { SPELLS, SPELL_IDS } from '../shared/spells.js';
import { h, svg, btn, runeDiagram, clear, makeScope } from './dom.js';

function lumenFace() {
  const defs = svg('defs', null,
    svg('radialGradient', { id: 'lm-g', cx: '40%', cy: '32%', r: '75%' },
      svg('stop', { offset: '0', 'stop-color': '#ffffff' }),
      svg('stop', { offset: '.35', 'stop-color': '#bff4ff' }),
      svg('stop', { offset: '1', 'stop-color': '#7a6cff' })));
  return svg('svg', { viewBox: '0 0 64 64', class: 'lumen-face', 'aria-hidden': 'true' }, defs,
    svg('circle', { cx: 32, cy: 32, r: 26, fill: 'url(#lm-g)' }),
    svg('g', { class: 'lm-eyes' },
      svg('ellipse', { cx: 24, cy: 30, rx: 3.2, ry: 4.2 }),
      svg('ellipse', { cx: 40, cy: 30, rx: 3.2, ry: 4.2 })),
    svg('path', { d: 'M25 40q7 6 14 0', class: 'lm-smile' }),
    svg('circle', { cx: 19, cy: 38, r: 3.2, class: 'lm-blush' }),
    svg('circle', { cx: 45, cy: 38, r: 3.2, class: 'lm-blush' }));
}

function colorForRune(runeId) {
  for (let i = 0; i < SPELL_IDS.length; i++) if (SPELLS[SPELL_IDS[i]].rune === runeId) return SPELLS[SPELL_IDS[i]].color;
  return '#ffcf5c';
}

export function createGuide(ctx, parent) {
  const { bus } = ctx;
  const sc = makeScope(bus);
  const el = h('div', 'guide');
  const orb = h('div', 'lumen', null, h('i', 'lumen-halo'), lumenFace());
  const step = h('span', 'g-step');
  const text = h('p', 'g-text');
  const art = h('div', 'g-rune');
  const skip = btn('Skip Tutorial', 'ghost small', () => ctx.emit('ui:skipTutorial'));
  const scroll = h('div', 'g-scroll', null,
    h('div', 'g-top', null, h('b', 'g-who', { text: 'Lumen' }), step),
    h('div', 'g-main', null, text, art),
    skip);
  el.appendChild(orb);
  el.appendChild(scroll);
  parent.appendChild(el);

  let lastText = null;
  let lastRune = null;
  let shown = false;
  const api = {
    get active() { return shown; },
    show(msg, o) {
      const opts = o || {};
      if (msg !== lastText) {
        lastText = msg;
        text.textContent = msg;
        scroll.classList.remove('swap');
        void scroll.offsetWidth;
        scroll.classList.add('swap');
      }
      const rid = opts.runeId || null;
      if (rid !== lastRune) {
        lastRune = rid;
        clear(art);
        art.classList.toggle('gone', !rid);
        if (rid) art.appendChild(runeDiagram(rid, { color: colorForRune(rid), dur: 3 }));
      }
      step.textContent = opts.step && opts.total ? opts.step + ' / ' + opts.total : '';
      step.classList.toggle('gone', !(opts.step && opts.total));
      skip.classList.toggle('gone', opts.skippable === false);
      if (!shown) {
        shown = true;
        el.classList.add('on');
      }
    },
    hide() {
      shown = false;
      lastText = null;
      el.classList.remove('on');
    },
    dispose() { sc.dispose(); el.remove(); },
  };
  return api;
}
