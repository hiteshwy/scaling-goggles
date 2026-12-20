// Victory / defeat screen with a per-player table and the local player's stats.
import { SPELL_IDS } from '../shared/spells.js';
import { h, svg, btn, panel } from './dom.js';

function pct(v) {
  if (v === undefined || v === null || Number.isNaN(v)) return '–';
  return Math.round(v <= 1 ? v * 100 : v) + '%';
}

function banner(victory, title) {
  const rib = svg('svg', { viewBox: '0 0 360 64', class: 'ribbon-svg', 'aria-hidden': 'true', preserveAspectRatio: 'none' },
    svg('path', { d: 'M0 14h44l16 18-16 18H0l14-18zM360 14h-44l-16 18 16 18h44l-14-18z', class: 'rb-tail' }),
    svg('path', { d: 'M40 6h280v52H40z', class: 'rb-body' }),
    svg('path', { d: 'M40 12h280M40 52h280', class: 'rb-line' }));
  return h('div', 'banner ' + (victory ? 'win' : 'lose'), null, rib, h('h1', 'banner-t', { text: title || (victory ? 'Victory!' : 'Defeat') }));
}

export function createResults(ctx, data) {
  const { ui, save } = ctx;
  const d = data || {};
  const el = h('div', 'screen s-results ' + (d.victory ? 'win' : 'lose'));
  const p = panel('results-panel');
  p.appendChild(banner(!!d.victory, d.title));

  const table = h('table', 'rtable');
  const head = h('tr', null, null, h('th', null, { text: 'Wizard' }), h('th', null, { text: 'Kills' }), h('th', null, { text: 'Deaths' }), h('th', null, { text: 'Damage' }), h('th', null, { text: 'Acc.' }));
  table.appendChild(h('thead', null, null, head));
  const tb = h('tbody');
  (d.rows || []).forEach((r) => {
    const tr = h('tr', r.isLocal || r.me ? 'me' : '');
    const nameCell = h('td', 'rn');
    const dot = h('i', 'pdot');
    dot.style.background = r.color || '#b48aff';
    nameCell.appendChild(dot);
    nameCell.appendChild(document.createTextNode(r.name));
    tr.appendChild(nameCell);
    tr.appendChild(h('td', null, { text: String(r.kills ?? 0) }));
    tr.appendChild(h('td', null, { text: String(r.deaths ?? 0) }));
    tr.appendChild(h('td', null, { text: String(Math.round(r.damage ?? 0)) }));
    tr.appendChild(h('td', null, { text: pct(r.accuracy) }));
    tb.appendChild(tr);
  });
  table.appendChild(tb);
  p.appendChild(h('div', 'rtable-wrap scroll', null, table));

  const s = d.stats || {};
  const discovered = s.discovered ?? SPELL_IDS.filter((id) => save.isDiscovered(id)).length;
  const stat = (label, value) => h('div', 'rstat', null, h('b', null, { text: String(value) }), h('span', null, { text: label }));
  p.appendChild(h('div', 'rstats', null,
    stat('Spells cast', s.casts ?? 0),
    stat('Accuracy', pct(s.accuracy)),
    stat('Spells discovered', discovered + ' / ' + SPELL_IDS.length)));

  p.appendChild(h('div', 'p-foot', null,
    btn('Main Menu', 'ghost', () => ctx.emit('ui:quit')),
    btn('Play Again', 'primary', () => ctx.emit('ui:restart'))));
  el.appendChild(p);
  return { el, destroy() {} };
}
