// Grimoire: a book of every spell. Discovered spells animate their rune; the rest stay dark silhouettes.
import { SPELLS, SPELL_IDS } from '../shared/spells.js';
import { h, btn, framedPanel, runeDiagram, spellGlyph, spellStats, spellRuneName, makeScope, clear } from './dom.js';

function entry(ctx, s, known) {
  const hinted = !known && ctx.ui.hasHint(s.id);
  const card = h('article', 'gcard ' + (known ? 'known' : 'unknown'));
  card.style.setProperty('--c', known ? s.color : '#6f66a8');
  card.style.setProperty('--c2', known ? s.color2 : '#4a4468');

  const art = h('div', 'g-art');
  if (known) {
    art.appendChild(runeDiagram(s.rune, { color: s.color, dur: 3 }));
    art.appendChild(h('span', 'g-badge', null, spellGlyph(s.id)));
  } else {
    art.appendChild(runeDiagram(s.rune, { animate: false, cls: 'silhouette' }));
    art.appendChild(h('span', 'g-q', { text: '?' }));
  }
  card.appendChild(art);

  const txt = h('div', 'g-txt');
  if (known) {
    txt.appendChild(h('h3', 'g-name', { text: s.name }));
    txt.appendChild(h('div', 'g-rune', { text: spellRuneName(s) + ' rune' }));
    txt.appendChild(h('p', 'g-desc', { text: s.desc }));
    const stats = h('dl', 'g-stats');
    spellStats(s).forEach((r) => {
      stats.appendChild(h('div', 'g-stat', null, h('dt', null, { text: r[0] }), h('dd', null, { text: r[1] })));
    });
    txt.appendChild(stats);
  } else {
    txt.appendChild(h('h3', 'g-name', { text: '???' }));
    txt.appendChild(h('p', 'g-desc', { text: 'Undiscovered: experiment with new shapes.' }));
    if (hinted) txt.appendChild(h('p', 'g-hint', { text: '“' + s.hint + '”' }));
  }
  card.appendChild(txt);
  return card;
}

export function createGrimoire(ctx) {
  const { save, ui, bus } = ctx;
  const sc = makeScope(bus);
  const el = h('div', 'screen s-grimoire');
  const f = framedPanel('book', 'Grimoire', () => ui.closeOverlay());
  const counter = h('span', 'g-count');
  f.head.insertBefore(counter, f.head.lastChild);
  const grid = h('div', 'g-grid');
  f.body.appendChild(grid);
  f.foot.appendChild(btn('Close', 'primary', () => ui.closeOverlay()));
  el.appendChild(f.el);

  function refresh() {
    clear(grid);
    let n = 0;
    for (let i = 0; i < SPELL_IDS.length; i++) {
      const s = SPELLS[SPELL_IDS[i]];
      const known = ui.revealAll || save.isDiscovered(s.id);
      if (known) n++;
      grid.appendChild(entry(ctx, s, known));
    }
    counter.textContent = n + ' / ' + SPELL_IDS.length + ' discovered';
  }
  refresh();
  sc.bus.on('progress:discovered', refresh);
  sc.bus.on('progress:reset', refresh);
  return { el, refresh, destroy() { sc.dispose(); } };
}
