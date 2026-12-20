// In-game HUD: orbs, hotbar, crosshair, damage numbers, kill feed, indicators, announcements, scoreboard.
// hud.update() runs every frame: it never allocates and only writes to the DOM when a displayed value changes.
import { SPELLS, SPELL_IDS } from '../shared/spells.js';
import { RUNES } from '../shared/runes.js';
import { ROUNDS_TO_WIN } from '../shared/constants.js';
import { h, svg, iconBtn, spellGlyph, runeDiagram, spellOrder, spellRuneName, clear, makeScope } from './dom.js';

const NUM_POOL = 18;
const IND_POOL = 6;
const FEED_MAX = 5;
const FEED_LIFE = 6;
const SB_MAX = 10;
const DOT_SLOTS = 8;
const COOL_STEPS = 60;

const CHIPS = [
  { key: 'burnTime', cls: 'burn', glyph: 'fireball', label: 'Burning' },
  { key: 'poisonTime', cls: 'poison', glyph: 'poisonnova', label: 'Poisoned' },
  { key: 'slowTime', cls: 'slow', glyph: 'icewall', label: 'Slowed' },
  { key: 'shieldTime', cls: 'shield', glyph: 'shield', label: 'Shielded' },
  { key: 'mirrorTime', cls: 'mirror', glyph: 'mirror', label: 'Mirror' },
  { key: 'healTime', cls: 'regen', glyph: 'heal', label: 'Mending' },
];

function makeOrb(kind, label) {
  const liquid = h('div', 'orb-liquid', null, h('i', 'wave w1'), h('i', 'wave w2'));
  const trail = h('div', 'orb-trail');
  const val = h('span', 'orb-val', { text: '100' });
  const glass = h('div', 'orb-glass', null, trail, liquid, h('i', 'orb-shine'), val);
  const el = h('div', 'orb ' + kind, { role: 'img', 'aria-label': label }, glass, h('span', 'orb-cap', { text: label }));
  return { el, liquid, trail, val, fillQ: -1, valI: -9999 };
}

function setFill(orb, q) {
  const tf = 'translateY(' + (100 - q / 2) + '%)';
  orb.liquid.style.transform = tf;
  orb.trail.style.transform = tf;
}

function stop(e) { e.stopPropagation(); }

function shield(el) {
  el.addEventListener('pointerdown', stop);
  el.addEventListener('mousedown', stop);
  el.addEventListener('touchstart', stop, { passive: true });
  return el;
}

export function createHud(ctx, parent) {
  const { bus, save, settings, ui } = ctx;
  const sc = makeScope(bus);
  const el = h('div', 'hud');
  parent.appendChild(el);

  let on = false;
  let mode = '';
  let t = 0;
  let lastView = null;
  let hctx = { project: null, getLocalId: null, getYaw: null };
  const out = { x: 0, y: 0, visible: false };

  // ---- top-left buttons ------------------------------------------------------------------------------
  const bPause = shield(iconBtn('menu', 'Pause', () => ctx.emit('ui:pauseRequest'), 'hud-btn'));
  const bBook = shield(iconBtn('book', 'Grimoire', () => ui.showScreen('grimoire'), 'hud-btn'));
  const bFs = shield(iconBtn('expand', 'Fullscreen', () => ctx.emit('ui:fullscreen'), 'hud-btn'));
  const tl = h('div', 'hud-tl', null, bPause, bBook, bFs);

  // ---- score / pips / timer ---------------------------------------------------------------------------
  const scoreTxt = h('div', 'score-t gone');
  const pipsMe = h('div', 'pips me');
  const pipsFoe = h('div', 'pips foe');
  const pipEls = { me: [], foe: [] };
  for (let i = 0; i < ROUNDS_TO_WIN; i++) {
    const a = h('i', 'pip'); const b = h('i', 'pip');
    pipsMe.appendChild(a); pipsFoe.appendChild(b);
    pipEls.me.push(a); pipEls.foe.push(b);
  }
  const timerEl = h('div', 'timer gone');
  const top = h('div', 'hud-top', null, h('div', 'score-row', null, pipsMe, scoreTxt, pipsFoe), timerEl);

  // ---- feed, announce, crosshair ---------------------------------------------------------------------
  const feed = h('div', 'feed');
  const annTitle = h('div', 'ann-t');
  const annSub = h('div', 'ann-s');
  const announceEl = h('div', 'announce', null, annTitle, annSub);

  const xhair = h('div', 'xhair', null, svg('svg', { viewBox: '-24 -24 48 48', 'aria-hidden': 'true' },
    svg('circle', { r: 13, class: 'xh-ring' }),
    svg('path', { d: 'M0-20v-5M0 20v5M-20 0h-5M20 0h5', class: 'xh-ticks' }),
    svg('path', { d: 'M0-4l4 4-4 4-4-4z', class: 'xh-gem' })));
  const hitmark = h('div', 'hitmark', null, svg('svg', { viewBox: '-24 -24 48 48', 'aria-hidden': 'true' },
    svg('path', { d: 'M-15-15l-7-7M15-15l7-7M-15 15l-7 7M15 15l7 7' })));

  const rings = h('div', 'dring');
  const inds = [];
  for (let i = 0; i < IND_POOL; i++) {
    const e = h('div', 'dind', null, svg('svg', { viewBox: '-50 -50 100 100', 'aria-hidden': 'true' },
      svg('path', { d: 'M-19-45A49 49 0 0 1 19-45' })));
    rings.appendChild(e);
    inds.push({ el: e, active: false, src: null, t: 0, life: 1.6, x: 0, z: 0, deg: 9999, op: -1 });
  }

  const runeFlash = h('div', 'runeflash');
  const nums = h('div', 'nums');
  const numPool = [];
  for (let i = 0; i < NUM_POOL; i++) {
    const n = h('div', 'dn');
    n.style.visibility = 'hidden';
    nums.appendChild(n);
    numPool.push({ el: n, active: false, t: 0, life: 1, x: 0, y: 0, z: 0, scr: false, sx: 0, sy: 0, lx: -9999, ly: -9999, vis: false });
  }
  const lowhp = h('div', 'lowhp');
  const flashEl = h('div', 'flash');

  // ---- orbs, hotbar, chips ---------------------------------------------------------------------------
  const hpOrb = makeOrb('hp', 'Health');
  const mpOrb = makeOrb('mp', 'Mana');
  const hotbar = h('div', 'hotbar');
  const card = h('div', 'rune-card');
  const bar = h('div', 'hud-bar', null, hpOrb.el, h('div', 'hot-wrap', null, card, hotbar), mpOrb.el);
  const chipBox = h('div', 'chips');
  const chips = CHIPS.map((c) => {
    const tEl = h('span', 'chip-t');
    const e = h('span', 'chip gone ' + c.cls, { title: c.label }, spellGlyph(c.glyph), tEl);
    chipBox.appendChild(e);
    return { def: c, el: e, tEl, on: false, sec: -1 };
  });

  // ---- scoreboard -------------------------------------------------------------------------------------
  const sbBody = h('tbody');
  const sb = h('div', 'scoreboard', null, h('div', 'sb-panel', null, h('h3', 'sb-h', { text: 'Scoreboard' }),
    h('table', 'sb-t', null, h('thead', null, null, h('tr', null, null, h('th', null, { text: 'Wizard' }), h('th', null, { text: 'K' }), h('th', null, { text: 'D' }))), sbBody)));
  const sbRows = [];
  let sbOn = false;

  el.appendChild(lowhp);
  el.appendChild(flashEl);
  el.appendChild(rings);
  el.appendChild(xhair);
  el.appendChild(hitmark);
  el.appendChild(nums);
  el.appendChild(runeFlash);
  el.appendChild(announceEl);
  el.appendChild(top);
  el.appendChild(feed);
  el.appendChild(tl);
  el.appendChild(chipBox);
  el.appendChild(bar);
  el.appendChild(sb);

  el.classList.toggle('lh', !!settings.leftHanded);
  sc.bus.on('settings:changed', (e) => { if (e.key === 'leftHanded') el.classList.toggle('lh', !!e.value); });

  const syncFs = () => {
    const fsOn = !!document.fullscreenElement;
    bFs.replaceChildren(iconBtn(fsOn ? 'shrink' : 'expand', 'Fullscreen').firstChild);
  };
  sc.on(document, 'fullscreenchange', syncFs);

  // ---- hotbar -----------------------------------------------------------------------------------------
  let slots = [];
  let cardTimer = 0;

  function retrigger(node, cls) {
    node.classList.remove(cls);
    void node.offsetWidth;
    node.classList.add(cls);
  }

  function showCard(spellId) {
    const s = SPELLS[spellId];
    clear(card);
    card.style.setProperty('--c', s.color);
    card.appendChild(runeDiagram(s.rune, { color: s.color, dur: 2.4 }));
    card.appendChild(h('div', 'rc-txt', null, h('b', null, { text: s.name }), h('span', null, { text: spellRuneName(s) + ' rune' })));
    card.classList.add('on');
    clearTimeout(cardTimer);
    cardTimer = setTimeout(hideCard, 3200);
  }
  function hideCard() {
    card.classList.remove('on');
    clearTimeout(cardTimer);
  }

  function rebuildHotbar() {
    clear(hotbar);
    slots = [];
    const known = [];
    for (let i = 0; i < SPELL_IDS.length; i++) if (ui.revealAll || save.isDiscovered(SPELL_IDS[i])) known.push(SPELL_IDS[i]);
    spellOrder(known).forEach((id) => {
      const s = SPELLS[id];
      const b = shield(h('button', 'slot', { type: 'button', 'aria-label': s.name }));
      b.style.setProperty('--c', s.color);
      b.appendChild(runeDiagram(s.rune, { color: s.color, animate: false, cls: 'mini' }));
      b.appendChild(h('span', 'slot-g', null, spellGlyph(id)));
      b.appendChild(h('i', 'slot-cd'));
      const cdT = h('span', 'slot-t');
      b.appendChild(cdT);
      b.addEventListener('click', () => showCard(id));
      hotbar.appendChild(b);
      slots.push({ id, spell: s, el: b, cdT, q: 0, tk: -1, nomana: false });
    });
  }
  rebuildHotbar();
  sc.bus.on('progress:discovered', rebuildHotbar);
  sc.bus.on('progress:reset', rebuildHotbar);

  function popSlot(spellId) {
    for (let i = 0; i < slots.length; i++) if (slots[i].id === spellId) { retrigger(slots[i].el, 'pop'); return; }
  }

  // ---- pools: damage numbers / indicators --------------------------------------------------------------
  function spawnNumber(text, cls, pos, screen) {
    let n = null;
    for (let i = 0; i < numPool.length; i++) if (!numPool[i].active) { n = numPool[i]; break; }
    if (!n) n = numPool[0];
    n.active = true;
    n.t = 0;
    n.life = cls.indexOf('big') >= 0 ? 1.15 : 0.9;
    n.scr = !!screen;
    if (screen) {
      n.sx = innerWidth * 0.5 + (Math.random() - 0.5) * 80;
      n.sy = innerHeight * 0.5 + Math.min(innerHeight * 0.16, 110);
    } else {
      n.x = pos.x; n.y = pos.y; n.z = pos.z;
    }
    n.lx = n.ly = -9999;
    n.el.className = 'dn ' + cls;
    n.el.textContent = text;
    n.el.style.visibility = 'hidden';
    n.vis = false;
  }

  const tmpPos = { x: 0, y: 0, z: 0 };
  function headPos(id, fallback) {
    const e = lastView && lastView.entities.get(id);
    if (e) { tmpPos.x = e.pos.x; tmpPos.y = e.pos.y + (e.kind === 'dummy' ? 1.9 : 2.0); tmpPos.z = e.pos.z; return tmpPos; }
    tmpPos.x = fallback.x; tmpPos.y = fallback.y + 0.6; tmpPos.z = fallback.z;
    return tmpPos;
  }

  function localId() { return hctx.getLocalId ? hctx.getLocalId() : (lastView ? lastView.localId : null); }

  function indicate(srcId) {
    const src = lastView && lastView.entities.get(srcId);
    if (!src) return;
    let slot = null;
    for (let i = 0; i < inds.length; i++) if (inds[i].active && inds[i].src === srcId) { slot = inds[i]; break; }
    if (!slot) for (let i = 0; i < inds.length; i++) if (!inds[i].active) { slot = inds[i]; break; }
    if (!slot) slot = inds[0];
    slot.active = true; slot.src = srcId; slot.t = 0; slot.deg = 9999; slot.op = -1;
    slot.x = src.pos.x; slot.z = src.pos.z;
  }

  // Damage-over-time ticks are merged so a burning target shows one number every ~0.6 s.
  const dots = [];
  for (let i = 0; i < DOT_SLOTS; i++) dots.push({ active: false, id: null, acc: 0, status: 'burn', x: 0, y: 0, z: 0, t: 0, self: false });
  function addDot(targetId, amount, status, self) {
    let d = null;
    for (let i = 0; i < DOT_SLOTS; i++) if (dots[i].active && dots[i].id === targetId) { d = dots[i]; break; }
    if (!d) for (let i = 0; i < DOT_SLOTS; i++) if (!dots[i].active) { d = dots[i]; break; }
    if (!d) return;
    if (!d.active) { d.active = true; d.id = targetId; d.acc = 0; d.t = 0; }
    d.acc += amount; d.status = status; d.self = self;
  }
  let healAcc = 0;
  let healT = 0;

  // ---- bus events ---------------------------------------------------------------------------------------
  const b = sc.bus;
  b.on('w:cast', (e) => {
    if (e.casterId !== localId()) return;
    popSlot(e.spellId);
    retrigger(xhair, 'pulse');
  });
  b.on('w:damage', (e) => {
    if (!on) return;
    const me = localId();
    const mine = e.sourceId === me && e.targetId !== me;
    const taken = e.targetId === me;
    if (e.kind === 'dot') {
      const sp = e.spellId && SPELLS[e.spellId];
      const status = sp && sp.dot ? sp.dot.status : 'burn';
      if (mine) addDot(e.targetId, e.amount, status, false, e.pos);
      else if (taken) addDot(e.targetId, e.amount, status, true, e.pos);
      return;
    }
    if (mine) {
      retrigger(hitmark, 'hit');
      if (e.amount > 0) spawnNumber(String(Math.round(e.amount)), e.amount >= 20 ? 'direct big' : 'direct', headPos(e.targetId, e.pos), false);
    }
    if (taken && e.sourceId !== me) {
      if (e.amount > 0) spawnNumber('-' + Math.round(e.amount), 'taken', null, true);
      if (e.sourceId) indicate(e.sourceId);
    }
  });
  function dotPos(id, p) {
    for (let i = 0; i < DOT_SLOTS; i++) if (dots[i].active && dots[i].id === id) { dots[i].x = p.x; dots[i].y = p.y; dots[i].z = p.z; }
  }
  b.on('w:heal', (e) => {
    if (!on || e.targetId !== localId()) return;
    healAcc += e.amount;
  });
  b.on('w:shieldHit', (e) => {
    if (!on || !(e.amount > 0)) return;
    spawnNumber('(' + Math.round(e.amount) + ')', 'absorb', headPos(e.targetId, e.pos), false);
  });
  b.on('w:death', (e) => {
    if (!on) return;
    const me = localId();
    if (e.killerId === me && e.targetId !== me) retrigger(hitmark, 'kill');
    addFeed(e);
  });
  b.on('input:drawStart', () => xhair.classList.add('drawing'));
  b.on('input:drawEnd', () => xhair.classList.remove('drawing'));
  b.on('fx:flash', (e) => flash(e.color, e.alpha));
  b.on('m:countdown', (e) => { if (on) announce(e.n > 0 ? String(e.n) : 'Duel!', '', e.n > 0 ? 900 : 1100); });
  b.on('m:roundStart', (e) => { if (on) { clearFeed(); showSub('Round ' + e.round); } });
  b.on('m:roundEnd', (e) => {
    if (!on) return;
    applyScores(e.scores);
    const me = localId();
    const meEnt = lastView && lastView.entities.get(me);
    const myTeam = meEnt ? meEnt.team : 0;
    let title;
    if (e.winnerId === null && (e.winnerTeam === null || e.winnerTeam === undefined)) title = 'Draw';
    else if (e.winnerId === me || (e.winnerTeam && e.winnerTeam === myTeam)) title = 'Round won!';
    else {
      const w = e.winnerId && lastView && lastView.entities.get(e.winnerId);
      title = w ? w.name + ' wins the round' : 'Round lost';
    }
    announce(title, 'Round ' + e.round, 2400);
  });

  let subTimer = 0;
  function showSub(text) {
    clearTimeout(subTimer);
    annSub.textContent = text;
  }

  // ---- kill feed ----------------------------------------------------------------------------------------
  const feedRows = [];
  function nameOf(id) {
    const e = lastView && id ? lastView.entities.get(id) : null;
    return e ? e : null;
  }
  function nameSpan(e, fallback) {
    const s = h('b', 'kf-n', { text: e ? e.name : fallback });
    if (e && e.color) s.style.color = e.color;
    return s;
  }
  function addFeed(ev) {
    const victim = nameOf(ev.targetId);
    const killer = nameOf(ev.killerId);
    const me = localId();
    const row = h('div', 'kf' + (ev.killerId === me || ev.targetId === me ? ' mine' : ''));
    if (killer && ev.killerId !== ev.targetId) {
      row.appendChild(nameSpan(killer, 'Wizard'));
      const sp = ev.spellId && SPELLS[ev.spellId];
      if (ev.ringOut || !sp) row.appendChild(h('i', 'kf-i skull', null, svgSkull()));
      else {
        const g = h('i', 'kf-i', null, spellGlyph(sp.id));
        g.style.color = sp.color;
        row.appendChild(g);
      }
    } else {
      row.appendChild(h('i', 'kf-i skull', null, svgSkull()));
    }
    row.appendChild(nameSpan(victim, 'Wizard'));
    if (ev.ringOut && (!killer || ev.killerId === ev.targetId)) row.appendChild(h('span', 'kf-x', { text: 'fell' }));
    feed.insertBefore(row, feed.firstChild);
    feedRows.unshift({ el: row, until: t + FEED_LIFE });
    while (feedRows.length > FEED_MAX) removeFeed(feedRows.pop());
  }
  function svgSkull() {
    return svg('svg', { viewBox: '0 0 24 24', class: 'glyph fill', 'aria-hidden': 'true' },
      svg('path', { d: 'M12 3a8 8 0 0 0-8 8c0 2.6 1.3 4.2 3 5.3V20h3v-2h4v2h3v-3.7c1.7-1.1 3-2.7 3-5.3a8 8 0 0 0-8-8zM9 11.5a1.4 1.4 0 1 0 .01 0zM15 11.5a1.4 1.4 0 1 0 .01 0z', 'fill-rule': 'evenodd' }));
  }
  function removeFeed(r) {
    r.el.classList.add('out');
    sc.after(320, () => r.el.remove());
  }
  function clearFeed() {
    while (feedRows.length) feedRows.pop().el.remove();
  }

  // ---- misc helpers --------------------------------------------------------------------------------------
  function flash(color, alpha) {
    if (!flashEl.animate) return;
    flashEl.style.background = color || '#fff';
    flashEl.animate([{ opacity: alpha === undefined ? 0.5 : alpha }, { opacity: 0 }], { duration: 480, easing: 'ease-out' });
  }

  function announce(text, sub, ms) {
    clearTimeout(subTimer);
    annTitle.textContent = text;
    annSub.textContent = sub || '';
    announceEl.style.setProperty('--ms', (ms || 1600) + 'ms');
    retrigger(announceEl, 'show');
  }

  function applyScores(scores) {
    if (!scores) return;
    const me = localId();
    const meEnt = lastView && lastView.entities.get(me);
    const myTeam = meEnt ? meEnt.team : 0;
    let mine = 0;
    let foe = 0;
    for (let i = 0; i < scores.length; i++) {
      const s = scores[i];
      const isMine = s.id === me || (s.team !== undefined && s.team !== null && s.team !== 0 && s.team === myTeam);
      if (isMine) mine = s.wins; else if (s.wins > foe) foe = s.wins;
    }
    for (let i = 0; i < ROUNDS_TO_WIN; i++) {
      pipEls.me[i].classList.toggle('on', i < mine);
      pipEls.foe[i].classList.toggle('on', i < foe);
    }
  }

  function clearTransients() {
    for (let i = 0; i < numPool.length; i++) { numPool[i].active = false; numPool[i].el.style.visibility = 'hidden'; }
    for (let i = 0; i < inds.length; i++) { inds[i].active = false; inds[i].el.style.opacity = '0'; }
    for (let i = 0; i < DOT_SLOTS; i++) dots[i].active = false;
    healAcc = 0;
    clearFeed();
    hideCard();
    xhair.classList.remove('drawing');
  }

  const pipReset = () => applyScores([]);
  pipReset();

  let scoreCustom = '';
  let timerSec = -2;

  // ---- per-frame state caches ------------------------------------------------------------------------------
  let lowOn = false;
  let deadOn = false;
  let maxHpSeen = 100;

  const hud = {
    el,
    get visible() { return on; },
    show(m) {
      mode = m || '';
      el.className = el.className.replace(/\bm-\w+/g, '').trim();
      el.classList.add('on', 'm-' + (mode || 'none'));
      on = true;
      const rounds = mode === 'bots' || mode === 'mp';
      top.classList.toggle('rounds', rounds);
      pipReset();
      rebuildHotbar();
      syncFs();
    },
    hide() {
      on = false;
      el.classList.remove('on');
      clearTransients();
      hud.scoreboard(null);
      lowhp.classList.remove('on');
      lowOn = false;
    },
    setContext(c) { hctx = c || hctx; },
    rebuildHotbar,
    update(dt, e, view) {
      if (!on) return;
      t += dt;
      lastView = view || lastView;
      if (e) {
        const mhp = e.maxHp || 100;
        const hpQ = Math.max(0, Math.min(200, Math.round(e.hp / mhp * 200)));
        if (hpQ !== hpOrb.fillQ) { hpOrb.fillQ = hpQ; setFill(hpOrb, hpQ); }
        const hpI = Math.ceil(e.hp);
        if (hpI !== hpOrb.valI) { hpOrb.valI = hpI; hpOrb.val.textContent = hpI; }
        const mq = Math.max(0, Math.min(200, Math.round(e.mana / (e.maxMana || 100) * 200)));
        if (mq !== mpOrb.fillQ) { mpOrb.fillQ = mq; setFill(mpOrb, mq); }
        const mi = Math.floor(e.mana);
        if (mi !== mpOrb.valI) { mpOrb.valI = mi; mpOrb.val.textContent = mi; }
        maxHpSeen = mhp;

        const low = e.alive && e.hp / mhp < 0.3;
        if (low !== lowOn) { lowOn = low; lowhp.classList.toggle('on', low); }
        if (!e.alive !== deadOn) { deadOn = !e.alive; el.classList.toggle('dead', deadOn); }

        for (let i = 0; i < slots.length; i++) {
          const s = slots[i];
          const cd = e.cooldowns[s.id] || 0;
          if (cd > 0.001) {
            const q = Math.min(COOL_STEPS, Math.max(1, Math.ceil(cd / s.spell.cooldown * COOL_STEPS)));
            if (q !== s.q) {
              s.q = q;
              s.el.style.setProperty('--cd', (q / COOL_STEPS * 360) + 'deg');
              s.el.classList.add('cooling');
            }
            const tk = cd < 10 ? Math.ceil(cd * 10) : 1000 + Math.ceil(cd);
            if (tk !== s.tk) { s.tk = tk; s.cdT.textContent = cd < 10 ? cd.toFixed(1) : String(Math.ceil(cd)); }
          } else if (s.q !== 0) {
            s.q = 0; s.tk = -1;
            s.el.classList.remove('cooling');
            s.el.style.setProperty('--cd', '0deg');
            s.cdT.textContent = '';
            retrigger(s.el, 'ready');
          }
          const nm = e.mana < s.spell.manaCost;
          if (nm !== s.nomana) { s.nomana = nm; s.el.classList.toggle('nomana', nm); }
        }

        for (let i = 0; i < chips.length; i++) {
          const c = chips[i];
          const v = e[c.def.key] || 0;
          const act = v > 0.05 && e.alive;
          if (act !== c.on) { c.on = act; c.el.classList.toggle('gone', !act); }
          const sec = act ? Math.ceil(v) : 0;
          if (sec !== c.sec) { c.sec = sec; c.tEl.textContent = act ? sec + 's' : ''; }
        }
      }

      // damage numbers
      for (let i = 0; i < numPool.length; i++) {
        const n = numPool[i];
        if (!n.active) continue;
        n.t += dt;
        if (n.t >= n.life) { n.active = false; n.el.style.visibility = 'hidden'; continue; }
        const k = n.t / n.life;
        const rise = 54 * (1 - (1 - k) * (1 - k));
        let px;
        let py;
        let vis = true;
        if (n.scr) { px = n.sx; py = n.sy - rise; } else if (hctx.project) {
          hctx.project(n, out);
          vis = out.visible;
          px = out.x; py = out.y - rise;
        } else { vis = false; px = 0; py = 0; }
        if (vis !== n.vis) { n.vis = vis; n.el.style.visibility = vis ? 'visible' : 'hidden'; }
        if (vis) {
          const ix = Math.round(px);
          const iy = Math.round(py);
          if (ix !== n.lx || iy !== n.ly) { n.lx = ix; n.ly = iy; n.el.style.transform = 'translate3d(' + ix + 'px,' + iy + 'px,0)'; }
        }
      }

      // merged dot / heal numbers
      for (let i = 0; i < DOT_SLOTS; i++) {
        const d = dots[i];
        if (!d.active) continue;
        d.t += dt;
        if (d.t < 0.6) continue;
        if (d.acc >= 1) {
          if (d.self) spawnNumber('-' + Math.round(d.acc), 'taken dot-' + d.status, null, true);
          else {
            const p = headPos(d.id, d);
            spawnNumber(String(Math.round(d.acc)), 'dot dot-' + d.status, p, false);
          }
        }
        d.active = false;
      }
      healT += dt;
      if (healAcc > 0 && healT > 0.5) {
        if (healAcc >= 1) spawnNumber('+' + Math.round(healAcc), 'heal', null, true);
        healAcc = 0;
        healT = 0;
      }

      // directional damage indicators
      let yaw = 0;
      let px0 = 0;
      let pz0 = 0;
      let haveLocal = false;
      for (let i = 0; i < inds.length; i++) {
        const d = inds[i];
        if (!d.active) continue;
        d.t += dt;
        if (d.t >= d.life) { d.active = false; d.el.style.opacity = '0'; d.op = 0; continue; }
        if (!haveLocal) {
          haveLocal = true;
          yaw = hctx.getYaw ? hctx.getYaw() : 0;
          const me = lastView && lastView.entities.get(localId());
          if (me) { px0 = me.pos.x; pz0 = me.pos.z; }
        }
        const src = lastView && lastView.entities.get(d.src);
        if (src) { d.x = src.pos.x; d.z = src.pos.z; }
        const dx = d.x - px0;
        const dz = d.z - pz0;
        const fwd = -Math.sin(yaw) * dx - Math.cos(yaw) * dz;
        const rgt = Math.cos(yaw) * dx - Math.sin(yaw) * dz;
        const deg = Math.round(Math.atan2(rgt, fwd) * 57.2958);
        if (deg !== d.deg) { d.deg = deg; d.el.style.transform = 'rotate(' + deg + 'deg)'; }
        const op = Math.round(Math.min(1, (d.life - d.t) / 0.6) * 10) / 10;
        if (op !== d.op) { d.op = op; d.el.style.opacity = op; }
      }

      // kill feed expiry
      while (feedRows.length && t >= feedRows[feedRows.length - 1].until) removeFeed(feedRows.pop());
    },
    showRune(runeId, label, ok) {
      clear(runeFlash);
      const sp = runeId ? SPELLS[SPELL_IDS.find((id) => SPELLS[id].rune === runeId)] : null;
      runeFlash.className = 'runeflash ' + (ok ? 'ok' : 'bad');
      runeFlash.style.setProperty('--c', ok && sp ? sp.color : ok ? '#ffcf5c' : '#a9a4c0');
      if (runeId && RUNES[runeId]) runeFlash.appendChild(runeDiagram(runeId, { animate: false, color: ok && sp ? sp.color : null }));
      else runeFlash.appendChild(h('div', 'rf-q', { text: '?' }));
      runeFlash.appendChild(h('div', 'rf-l', { text: label || (ok ? RUNES[runeId].name : 'Fizzle…') }));
      retrigger(runeFlash, 'show');
    },
    announce,
    setScore(text) {
      if (text === scoreCustom) return;
      scoreCustom = text;
      scoreTxt.textContent = text || '';
      scoreTxt.classList.toggle('gone', !text);
    },
    setTimer(seconds) {
      if (seconds === null || seconds === undefined) {
        if (timerSec !== -1) { timerSec = -1; timerEl.classList.add('gone'); }
        return;
      }
      const s = Math.max(0, Math.ceil(seconds));
      if (s === timerSec) return;
      if (timerSec === -1 || timerSec === -2) timerEl.classList.remove('gone');
      timerSec = s;
      timerEl.textContent = Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
      timerEl.classList.toggle('urgent', s <= 10);
    },
    scoreboard(rows) {
      if (!rows) {
        if (sbOn) { sbOn = false; sb.classList.remove('on'); }
        return;
      }
      if (!sbOn) { sbOn = true; sb.classList.add('on'); }
      const n = Math.min(rows.length, SB_MAX);
      for (let i = 0; i < n; i++) {
        let r = sbRows[i];
        if (!r) {
          const dot = h('i', 'pdot');
          const nm = h('td', 'sb-n', null, dot, document.createTextNode(''));
          const kc = h('td');
          const dc = h('td');
          const tr = h('tr', null, null, nm, kc, dc);
          sbBody.appendChild(tr);
          r = { tr, dot, nameNode: nm.lastChild, kc, dc, name: null, k: -1, d: -1, color: null, me: false, shown: true };
          sbRows[i] = r;
        }
        const row = rows[i];
        if (!r.shown) { r.shown = true; r.tr.style.display = ''; }
        if (row.name !== r.name) { r.name = row.name; r.nameNode.nodeValue = row.name; }
        if (row.kills !== r.k) { r.k = row.kills; r.kc.textContent = row.kills; }
        if (row.deaths !== r.d) { r.d = row.deaths; r.dc.textContent = row.deaths; }
        if (row.color !== r.color) { r.color = row.color; r.dot.style.background = row.color || '#b48aff'; }
        const me = !!(row.isLocal || row.me);
        if (me !== r.me) { r.me = me; r.tr.classList.toggle('me', me); }
      }
      for (let i = n; i < sbRows.length; i++) if (sbRows[i].shown) { sbRows[i].shown = false; sbRows[i].tr.style.display = 'none'; }
    },
    flash,
    dispose() {
      clearTimeout(cardTimer);
      clearTimeout(subTimer);
      sc.dispose();
      el.remove();
    },
  };
  void maxHpSeen;
  return hud;
}
