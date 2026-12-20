// UI entry point: createUI({ root, bus, save, settings }) -> ui. See docs/CONTRACT.md section 10.
import { SPELLS, SPELL_IDS } from '../shared/spells.js';
import { HINT_AFTER_FIZZLES } from '../shared/constants.js';
import { h, svg, runeDiagram, spellGlyph, spellRuneName, makeScope, prefersReducedMotion } from './dom.js';
import { createHud } from './hud.js';
import { createMenu, createBotSetup, createPause, createMpMenu } from './menus.js';
import { createSettings } from './settings.js';
import { createGrimoire } from './grimoire.js';
import { createLobby } from './lobby.js';
import { createResults } from './results.js';
import { createGuide } from './guide.js';
import { createTraining } from './training.js';

const HINT_KEY = 'runeduel.hints.v1';
const SCREEN_OUT_MS = 260;
const FACTORIES = {
  menu: createMenu,
  botSetup: createBotSetup,
  mpMenu: createMpMenu,
  lobby: createLobby,
  settings: createSettings,
  grimoire: createGrimoire,
  pause: createPause,
  results: createResults,
};
const CLICKABLE = '.btn,.ibtn,.seg-b,.tog,.slot,.dcard,.step-b,.tr-tab';

let memoryHints = [];
function loadHints() {
  try {
    const raw = window.localStorage.getItem(HINT_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) { /* storage blocked */ }
  return memoryHints;
}
function storeHints(list) {
  memoryHints = list;
  try { window.localStorage.setItem(HINT_KEY, JSON.stringify(list)); } catch (e) { /* memory only */ }
}

export function createUI({ root, bus, save, settings, touch }) {
  const sc = makeScope(bus);
  root.classList.add('ui');
  const hints = new Set(loadHints());
  const reduced = prefersReducedMotion();

  const mq = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)') : null;
  const forcedTouch = touch === true;
  const detectTouch = () => forcedTouch || !!(mq && mq.matches) || (navigator.maxTouchPoints > 0 && !(matchMedia && matchMedia('(hover: hover)').matches));

  const ui = {
    root,
    screen: 'none',
    touch: detectTouch(),
    compact: false,
    revealAll: false,
    netStatus: null,
    hud: null, guide: null, training: null,
    lobby: null, results: null,
    hasHint: (id) => hints.has(id),
  };

  const layers = {
    hud: h('div', 'layer layer-hud'),
    aux: h('div', 'layer layer-aux'),
    screens: h('div', 'layer layer-screens'),
    top: h('div', 'layer layer-top'),
  };
  const toasts = h('div', 'toasts');
  const rotate = h('div', 'rotate-hint', { role: 'status' },
    h('div', 'rot-card', null, svg('svg', { viewBox: '0 0 64 64', class: 'rot-ico', 'aria-hidden': 'true' },
      svg('rect', { x: 20, y: 6, width: 24, height: 44, rx: 5 }), svg('path', { d: 'M12 54a24 24 0 0 0 40 0M52 54l-1-8M52 54l-8-1' })),
    h('b', null, { text: 'Rotate your device' }), h('span', null, { text: 'RUNE DUEL is best played in landscape.' })));
  layers.top.appendChild(toasts);
  layers.top.appendChild(rotate);
  root.appendChild(layers.hud);
  root.appendChild(layers.aux);
  root.appendChild(layers.screens);
  root.appendChild(layers.top);

  function syncLayout() {
    ui.touch = detectTouch();
    ui.compact = ui.touch || innerHeight <= 520;
    root.classList.toggle('touch', ui.touch);
    root.classList.toggle('compact', ui.compact);
  }
  syncLayout();
  sc.on(window, 'resize', syncLayout);
  sc.on(window, 'orientationchange', syncLayout);

  // ---- context handed to every screen --------------------------------------------------------------------
  let lastStart = 0;
  const ctx = {
    bus, save, settings, ui,
    emit: (type, payload) => bus.emit(type, payload || {}),
    sound: (name) => bus.emit('ui:sound', { name }),
    start(mode, options) {
      const now = performance.now();
      if (now - lastStart < 800) return;
      lastStart = now;
      bus.emit('ui:start', { mode, options });
    },
  };

  // ---- loading ------------------------------------------------------------------------------------------------
  ui.setLoading = (progress, text) => {
    const fill = document.getElementById('boot-fill');
    const msg = document.getElementById('boot-msg');
    if (fill) fill.style.width = Math.round(Math.max(0.02, Math.min(1, progress)) * 100) + '%';
    if (msg && text !== undefined) msg.textContent = text;
  };
  ui.hideLoading = () => {
    const boot = document.getElementById('boot');
    if (!boot) return;
    boot.classList.add('hidden');
    sc.after(reduced ? 0 : 700, () => boot.remove());
  };

  // ---- screens ----------------------------------------------------------------------------------------------------
  let cur = null;
  let curData = null;
  let lastLobby = null;
  let returnTo = null;
  const leaving = new Set();

  function retire(rec, instant) {
    const finish = () => {
      leaving.delete(rec);
      rec.api.destroy();
      rec.api.el.remove();
    };
    if (instant || reduced) { finish(); return; }
    rec.api.el.classList.remove('in');
    rec.api.el.classList.add('out');
    leaving.add(rec);
    sc.after(SCREEN_OUT_MS, finish);
  }

  ui.showScreen = (name, data) => {
    const prev = ui.screen;
    const factory = FACTORIES[name];
    if (!factory && name !== 'none') name = 'none';
    const overlay = name === 'settings' || name === 'grimoire';
    if (overlay && prev !== 'settings' && prev !== 'grimoire') returnTo = { name: prev, data: curData };
    else if (!overlay) returnTo = null;
    if (data && data.from) returnTo = { name: data.from, data: null };

    if (cur) { retire(cur, name === prev); cur = null; }
    ui.screen = name;
    curData = data;
    if (factory) {
      const api = factory(ctx, name === 'lobby' && !(data && data.players) ? lastLobby : data);
      api.el.classList.add('screen');
      layers.screens.appendChild(api.el);
      void api.el.offsetWidth;
      api.el.classList.add('in');
      cur = { api, name };
    }
    root.classList.toggle('screen-open', name !== 'none');
    if (name !== prev) bus.emit('ui:sound', { name: name === 'none' ? 'close' : 'open' });
    bus.emit('ui:screen', { name, prev });
  };

  ui.closeOverlay = () => {
    const r = returnTo;
    returnTo = null;
    ui.showScreen(r ? r.name : 'menu', r ? r.data : undefined);
  };

  ui.leaveLobby = () => {
    leftAt = performance.now();
    bus.emit('ui:mp', { action: 'leave' });
    ui.showScreen('mpMenu');
  };

  let leftAt = 0;
  sc.on(window, 'keydown', (e) => {
    if (e.key !== 'Escape') return;
    switch (ui.screen) {
      case 'settings': case 'grimoire': ui.closeOverlay(); break;
      case 'botSetup': case 'mpMenu': ui.showScreen('menu'); break;
      case 'lobby': ui.leaveLobby(); break;
      case 'pause': bus.emit('ui:resume', {}); ui.showScreen('none'); break;
      default: return;
    }
    e.preventDefault();
  });

  // Click and hover sounds for every gem button, delegated so screens stay free of audio code.
  sc.on(root, 'click', (e) => {
    const t = e.target.closest && e.target.closest(CLICKABLE);
    if (t) bus.emit('ui:sound', { name: t.disabled ? 'error' : 'click' });
  }, true);
  sc.on(root, 'mouseover', (e) => {
    const t = e.target.closest && e.target.closest(CLICKABLE);
    if (t && !t.disabled && !(e.relatedTarget && t.contains(e.relatedTarget))) bus.emit('ui:sound', { name: 'hover' });
  });

  // ---- sub-systems ----------------------------------------------------------------------------------------------
  ui.hud = createHud(ctx, layers.hud);
  ui.guide = createGuide(ctx, layers.aux);
  ui.training = createTraining(ctx, layers.aux);
  ui.lobby = {
    update(state) {
      lastLobby = state;
      if (ui.screen === 'lobby' && cur && cur.api.update) cur.api.update(state);
    },
  };
  ui.results = { show: (data) => ui.showScreen('results', data) };

  // ---- toasts -----------------------------------------------------------------------------------------------------
  ui.toast = (text, kind) => {
    const k = kind || 'info';
    const el = h('div', 'toast ' + k, { role: 'status', text });
    toasts.appendChild(el);
    while (toasts.children.length > 3) toasts.removeChild(toasts.firstChild);
    void el.offsetWidth;
    el.classList.add('in');
    const life = k === 'hint' ? 5200 : 2800;
    sc.after(life, () => {
      el.classList.remove('in');
      sc.after(reduced ? 0 : 320, () => el.remove());
    });
  };

  // ---- discovery celebration -----------------------------------------------------------------------------------
  const celebrateQueue = [];
  let celebrating = false;
  function runCelebration(s) {
    celebrating = true;
    ui.hud.flash(s.color, 0.55);
    ui.hud.rebuildHotbar();
    const card = h('div', 'celebrate', { role: 'status' });
    card.style.setProperty('--c', s.color);
    card.style.setProperty('--c2', s.color2);
    const sparks = h('div', 'sparks');
    for (let i = 0; i < 16; i++) {
      const sp = h('i', 'spark');
      sp.style.setProperty('--a', (i / 16) * 360 + 'deg');
      sp.style.setProperty('--d', (0.6 + (i % 5) * 0.12) + 's');
      sparks.appendChild(sp);
    }
    card.appendChild(sparks);
    card.appendChild(h('div', 'cel-eyebrow', { text: 'New spell discovered' }));
    card.appendChild(h('div', 'cel-rune', null, runeDiagram(s.rune, { color: s.color, dur: 2.2 })));
    card.appendChild(h('h2', 'cel-name', null, h('i', 'cel-g', null, spellGlyph(s.id)), s.name));
    card.appendChild(h('div', 'cel-sub', { text: spellRuneName(s) + ' rune · added to your hotbar' }));
    layers.top.appendChild(card);
    void card.offsetWidth;
    card.classList.add('in');
    sc.after(3200, () => {
      card.classList.remove('in');
      card.classList.add('out');
      sc.after(reduced ? 0 : 400, () => {
        card.remove();
        celebrating = false;
        if (celebrateQueue.length) runCelebration(celebrateQueue.shift());
      });
    });
  }
  ui.celebrateDiscovery = (spell) => {
    const s = typeof spell === 'string' ? SPELLS[spell] : spell;
    if (!s) return;
    if (celebrating) celebrateQueue.push(s); else runCelebration(s);
  };

  // ---- fizzle hints ------------------------------------------------------------------------------------------------
  let fizzles = 0;
  ui.revealHint = (spellId) => {
    if (!SPELLS[spellId] || hints.has(spellId)) return;
    hints.add(spellId);
    storeHints(Array.from(hints));
    if (ui.screen === 'grimoire' && cur && cur.api.refresh) cur.api.refresh();
  };
  sc.bus.on('gesture:result', (r) => {
    if (r.ok) { fizzles = 0; return; }
    if (ui.guide.active) return;
    fizzles++;
    if (fizzles < HINT_AFTER_FIZZLES) return;
    fizzles = 0;
    const pool = SPELL_IDS.filter((id) => !ui.revealAll && !save.isDiscovered(id));
    if (!pool.length) return;
    const fresh = pool.filter((id) => !hints.has(id));
    const list = fresh.length ? fresh : pool;
    const id = list[Math.floor(Math.random() * list.length)];
    ui.revealHint(id);
    ui.toast('Whispers from the Grimoire: “' + SPELLS[id].hint + '”', 'hint');
  });

  ui.setRevealAll = (v) => {
    ui.revealAll = !!v;
    ui.hud.rebuildHotbar();
    if (ui.screen === 'grimoire' && cur && cur.api.refresh) cur.api.refresh();
  };

  // ---- bus wiring ---------------------------------------------------------------------------------------------------
  sc.bus.on('net:status', (s) => { ui.netStatus = s; });
  sc.bus.on('net:lobby', (state) => {
    if (performance.now() - leftAt < 900) return;
    ui.lobby.update(state);
    if (ui.screen === 'mpMenu') ui.showScreen('lobby', state);
  });
  sc.bus.on('input:grimoire', () => {
    if (ui.screen === 'grimoire') ui.closeOverlay();
    else if (ui.screen === 'none' && ui.hud.visible) ui.showScreen('grimoire');
  });

  ui.dispose = () => {
    sc.dispose();
    ui.hud.dispose();
    ui.guide.dispose();
    ui.training.dispose();
    if (cur) { cur.api.destroy(); cur = null; }
    leaving.forEach((rec) => rec.api.destroy());
    leaving.clear();
    root.classList.remove('ui', 'touch', 'compact', 'screen-open');
    while (root.firstChild) root.removeChild(root.firstChild);
  };

  return ui;
}
