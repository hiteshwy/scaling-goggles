// DOM helpers shared by every UI module: element builders, inline SVG icons, rune diagrams, listener scopes.
import { RUNES, runeSvgPath } from '../shared/runes.js';
import { SPELLS } from '../shared/spells.js';

const SVGNS = 'http://www.w3.org/2000/svg';

/** h('div', 'cls', { text, title, ... }, child, child...) -> HTMLElement. Strings become text nodes. */
export function h(tag, cls, attrs, ...kids) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (attrs) {
    for (const k in attrs) {
      if (k === 'text') e.textContent = attrs[k];
      else e.setAttribute(k, attrs[k]);
    }
  }
  appendAll(e, kids);
  return e;
}

export function svg(tag, attrs, ...kids) {
  const e = document.createElementNS(SVGNS, tag);
  if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
  appendAll(e, kids);
  return e;
}

function appendAll(e, kids) {
  for (let i = 0; i < kids.length; i++) {
    const k = kids[i];
    if (k === null || k === undefined || k === false) continue;
    if (Array.isArray(k)) appendAll(e, k);
    else e.appendChild(typeof k === 'string' ? document.createTextNode(k) : k);
  }
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

/** A disposable bundle of DOM listeners, bus subscriptions and timers owned by a screen or widget. */
export function makeScope(bus) {
  const offs = [];
  const timers = [];
  const bs = bus.scope();
  return {
    on(target, type, fn, opts) {
      target.addEventListener(type, fn, opts);
      offs.push(() => target.removeEventListener(type, fn, opts));
    },
    bus: bs,
    after(ms, fn) {
      const id = setTimeout(() => {
        const i = timers.indexOf(id);
        if (i >= 0) timers.splice(i, 1);
        fn();
      }, ms);
      timers.push(id);
      return id;
    },
    dispose() {
      for (let i = 0; i < offs.length; i++) offs[i]();
      offs.length = 0;
      for (let i = 0; i < timers.length; i++) clearTimeout(timers[i]);
      timers.length = 0;
      bs.dispose();
    },
  };
}

// ---- icons ----------------------------------------------------------------------------------------------

const ICONS = {
  menu: 'M4 7h16M4 12h16M4 17h16',
  book: 'M12 6c-2-1.6-5-2-8-1.5v13c3-.5 6-.1 8 1.5 2-1.6 5-2 8-1.5v-13C17 4 14 4.4 12 6zM12 6v13',
  expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  shrink: 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
  close: 'M6 6l12 12M18 6L6 18',
  back: 'M14 5l-7 7 7 7',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  copy: 'M9 9h10v11H9zM5 15V4h10',
  crown: 'M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z',
  skull: 'M12 3a8 8 0 0 0-8 8c0 2.6 1.3 4.2 3 5.3V20h3v-2h4v2h3v-3.7c1.7-1.1 3-2.7 3-5.3a8 8 0 0 0-8-8zM9 11.5a1.4 1.4 0 1 0 .01 0zM15 11.5a1.4 1.4 0 1 0 .01 0z',
  chevron: 'M8 5l8 7-8 7',
  gear: 'M12 8.5a3.5 3.5 0 1 0 .01 0zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1',
};

/** Stroke icon (24x24). */
export function icon(name, cls) {
  const s = svg('svg', { viewBox: '0 0 24 24', class: 'ico ' + (cls || ''), 'aria-hidden': 'true', focusable: 'false' },
    svg('path', { d: ICONS[name] || '' }));
  return s;
}

// Spell glyphs: emoji are unreliable across devices, so each spell gets an inline SVG mark. f = filled shape.
const GLYPHS = {
  fireball: { f: 1, d: 'M12 2c1 4 5 6 5 11a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3-1-4 0-7 1-10z' },
  heal: { f: 1, d: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z' },
  shield: { f: 1, d: 'M12 2l8 3v6c0 5-3.5 9-8 11-4.5-2-8-6-8-11V5z' },
  icewall: { f: 0, d: 'M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7M9 4l3 2.2L15 4M9 20l3-2.2 3 2.2' },
  lightning: { f: 1, d: 'M13 2L5 14h6l-1 8 9-13h-6z' },
  blink: { f: 1, d: 'M12 3l7 8h-4v10H9V11H5z' },
  meteor: { f: 1, d: 'M17.5 4.5a4.5 4.5 0 1 1-.01 0zM3 21l9-9' },
  drain: { f: 0, d: 'M12 12a1.6 1.6 0 1 1 3.2 0 4.2 4.2 0 1 1-8.4 0 6.8 6.8 0 1 1 13.6 0' },
  poisonnova: { f: 1, d: 'M12 2l2.9 6.9 7.1.6-5.4 4.7 1.7 7.3L12 17.8 5.7 21.5l1.7-7.3L2 9.5l7.1-.6z' },
  windpush: { f: 0, d: 'M3 9h10a3 3 0 1 0-3-3M3 14h14a3 3 0 1 1-3 3M5 19h5' },
  mirror: { f: 1, d: 'M12 2l8 10-8 10-8-10zM12 7.5L8 12l4 4.5 4-4.5z', eo: 1 },
};

export function spellGlyph(spellId, cls) {
  const g = GLYPHS[spellId] || GLYPHS.poisonnova;
  const p = svg('path', { d: g.d });
  if (g.eo) p.setAttribute('fill-rule', 'evenodd');
  return svg('svg', { viewBox: '0 0 24 24', class: 'glyph ' + (g.f ? 'fill ' : '') + (cls || ''), 'aria-hidden': 'true', focusable: 'false' }, p);
}

const CAN_OFFSET = typeof CSS !== 'undefined' && CSS.supports && CSS.supports('offset-path', "path('M0 0L1 1')");

/**
 * Rune diagram (100x100 viewBox). Animated: the glowing stroke draws itself with a pen dot, then loops.
 * opts: { color, animate=true, dur=2.8 (s), delay=0, cls }
 */
export function runeDiagram(runeId, opts) {
  const o = opts || {};
  const rune = RUNES[runeId];
  const d = rune ? runeSvgPath(rune, 100, 12) : '';
  const animate = o.animate !== false;
  const root = svg('svg', { viewBox: '0 0 100 100', class: 'rune ' + (animate ? 'anim ' : 'still ') + (o.cls || ''), 'aria-hidden': 'true', focusable: 'false' });
  if (o.color) root.style.setProperty('--c', o.color);
  root.style.setProperty('--dur', (o.dur || 2.8) + 's');
  if (o.delay) root.style.setProperty('--delay', o.delay + 's');
  root.appendChild(svg('circle', { cx: 50, cy: 50, r: 47, class: 'rune-ring' }));
  root.appendChild(svg('path', { d, class: 'rune-base' }));
  root.appendChild(svg('path', { d, class: 'rune-glow', pathLength: 1 }));
  root.appendChild(svg('path', { d, class: 'rune-pen', pathLength: 1 }));
  if (animate && CAN_OFFSET) {
    const dot = svg('circle', { cx: 0, cy: 0, r: 4.2, class: 'rune-dot' });
    dot.style.offsetPath = "path('" + d + "')";
    root.appendChild(dot);
  }
  return root;
}

/** Ornamental gold flourish (title underline / section dividers). */
export function flourish(cls) {
  return svg('svg', { viewBox: '0 0 240 20', class: 'flourish ' + (cls || ''), 'aria-hidden': 'true', focusable: 'false' },
    svg('path', { d: 'M4 10h88M148 10h88', class: 'fl-line' }),
    svg('path', { d: 'M92 10c8-8 14-8 20 0-6 8-12 8-20 0zM128 10c-8-8-14-8-20 0 6 8 12 8 20 0z', class: 'fl-leaf' }),
    svg('path', { d: 'M120 3l5 7-5 7-5-7z', class: 'fl-gem' }));
}

/** Gold corner ornaments for parchment panels. */
export function addCorners(panel) {
  for (let i = 0; i < 4; i++) {
    panel.appendChild(svg('svg', { viewBox: '0 0 40 40', class: 'orn orn' + i, 'aria-hidden': 'true', focusable: 'false' },
      svg('path', { d: 'M3 37V12C3 7 7 3 12 3h25M3 12c5 0 9-4 9-9M10 30V16c0-4 2-6 6-6h14', class: 'orn-line' }),
      svg('circle', { cx: 12, cy: 12, r: 2.6, class: 'orn-gem' })));
  }
  return panel;
}

export function panel(cls) {
  return addCorners(h('div', 'panel ' + (cls || '')));
}

// ---- spell helpers --------------------------------------------------------------------------------------

function num(v) {
  return Math.round(v * 10) / 10;
}

/** Generic stat rows [label, value] derived from the spell data table. */
export function spellStats(s) {
  const rows = [];
  rows.push(['Mana', String(s.manaCost)]);
  rows.push(['Cooldown', num(s.cooldown) + 's']);
  if (s.damage) rows.push([s.type === 'beam' ? 'Damage' : 'Damage', num(s.damage) + (s.type === 'beam' ? '/s' : '')]);
  if (s.heal) rows.push(['Heals', num(s.heal) + ' HP']);
  if (s.shieldHp) rows.push(['Absorbs', num(s.shieldHp)]);
  if (s.wallHp) rows.push(['Wall HP', num(s.wallHp)]);
  if (s.dot) rows.push([s.dot.status === 'burn' ? 'Burn' : 'Poison', num(s.dot.dps) + '/s for ' + num(s.dot.duration) + 's']);
  if (s.lifesteal) rows.push(['Lifesteal', Math.round(s.lifesteal * 100) + '%']);
  if (s.aoe) rows.push(['Blast', num(s.aoe) + ' m']);
  if (s.range) rows.push(['Range', num(s.range) + ' m']);
  if (s.delay) rows.push(['Delay', num(s.delay) + 's']);
  if (s.duration && s.type !== 'heal' && s.type !== 'nova') rows.push(['Lasts', num(s.duration) + 's']);
  if (s.slow) rows.push(['Slows', Math.round((1 - s.slow.factor) * 100) + '% for ' + num(s.slow.duration) + 's']);
  if (s.knockback) rows.push(['Knockback', num(s.knockback)]);
  if (s.speed) rows.push(['Speed', num(s.speed) + ' m/s']);
  return rows;
}

export function spellRuneName(s) {
  const r = RUNES[s.rune];
  return r ? r.name : s.rune;
}

export function spellOrder(ids) {
  // Starters first, then hidden spells in table order.
  const out = [];
  for (const id in SPELLS) if (SPELLS[id].starter && ids.indexOf(id) >= 0) out.push(id);
  for (const id in SPELLS) if (!SPELLS[id].starter && ids.indexOf(id) >= 0) out.push(id);
  return out;
}

export const prefersReducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---- widgets --------------------------------------------------------------------------------------------

/** Gem-like button. kind: '' | 'primary' | 'danger' | 'small' | 'ghost' (space separated). */
export function btn(label, kind, onClick, sub) {
  const b = h('button', 'btn ' + (kind || ''), { type: 'button' }, h('span', 'btn-t', { text: label }), sub ? h('span', 'btn-s', { text: sub }) : null);
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

export function iconBtn(iconName, label, onClick, cls) {
  const b = h('button', 'ibtn ' + (cls || ''), { type: 'button', 'aria-label': label, title: label }, icon(iconName));
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

/** Segmented control: options [{value, label}] -> { el, set(value) }. */
export function segmented(options, value, onChange) {
  const el = h('div', 'seg', { role: 'group' });
  const buttons = [];
  const set = (v) => {
    for (let i = 0; i < buttons.length; i++) {
      const on = options[i].value === v;
      buttons[i].classList.toggle('on', on);
      buttons[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  };
  options.forEach((o) => {
    const b = h('button', 'seg-b', { type: 'button', text: o.label });
    b.addEventListener('click', () => { set(o.value); onChange(o.value); });
    buttons.push(b);
    el.appendChild(b);
  });
  set(value);
  return { el, set };
}

/** Labelled on/off switch row -> { el, set(bool) }. */
export function toggle(label, value, onChange, hint) {
  const el = h('button', 'tog', { type: 'button', role: 'switch' },
    h('span', 'tog-l', { text: label }), hint ? h('span', 'tog-h', { text: hint }) : null, h('span', 'tog-sw', null, h('i', 'tog-knob')));
  const set = (v) => { el.classList.toggle('on', !!v); el.setAttribute('aria-checked', v ? 'true' : 'false'); };
  el.addEventListener('click', () => { const v = !el.classList.contains('on'); set(v); onChange(v); });
  set(value);
  return { el, set };
}

/** Labelled range slider -> { el, set(value) }. */
export function slider(label, min, max, step, value, fmt, onInput) {
  const input = h('input', 'range', { type: 'range', min: String(min), max: String(max), step: String(step), 'aria-label': label });
  const out = h('span', 'sl-v');
  const paint = (v) => {
    out.textContent = fmt(v);
    input.style.setProperty('--p', ((v - min) / (max - min) * 100).toFixed(1) + '%');
  };
  input.value = String(value);
  paint(value);
  input.addEventListener('input', () => { const v = Number(input.value); paint(v); onInput(v); });
  const el = h('label', 'sl', null, h('span', 'sl-l', { text: label }), out, input);
  return { el, set: (v) => { input.value = String(v); paint(v); } };
}

/** Panel with a title bar and optional close button; returns { el, body, foot }. */
export function framedPanel(cls, title, onClose) {
  const el = panel(cls);
  const head = h('div', 'p-head', null, h('h2', 'p-title', { text: title }));
  if (onClose) head.appendChild(iconBtn('close', 'Close', onClose, 'p-close'));
  const body = h('div', 'p-body scroll');
  const foot = h('div', 'p-foot');
  el.appendChild(head);
  const more = h('div', 'p-more', { 'aria-hidden': 'true' });
  el.appendChild(body);
  el.appendChild(more);
  el.appendChild(foot);
  const check = () => { more.classList.toggle('on', body.scrollTop + body.clientHeight < body.scrollHeight - 4); };
  body.addEventListener('scroll', check, { passive: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(check).observe(body);
  return { el, body, foot, head };
}
