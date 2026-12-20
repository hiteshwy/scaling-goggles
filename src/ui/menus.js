// Main menu, bot match setup, pause menu and the multiplayer entry screen.
import { h, svg, btn, panel, flourish, framedPanel, segmented, makeScope } from './dom.js';

const BOT_PREFS = { layout: 'duel', bots: 2, difficulty: 'medium' };

function titleBlock() {
  const halo = svg('svg', { viewBox: '0 0 200 200', class: 'halo', 'aria-hidden': 'true' },
    svg('circle', { cx: 100, cy: 100, r: 92, class: 'halo-r1' }),
    svg('circle', { cx: 100, cy: 100, r: 76, class: 'halo-r2' }));
  const marks = svg('g', { class: 'halo-marks' });
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const r0 = i % 3 === 0 ? 84 : 88;
    marks.appendChild(svg('path', { d: 'M' + (100 + Math.cos(a) * r0).toFixed(1) + ' ' + (100 + Math.sin(a) * r0).toFixed(1) + 'L' + (100 + Math.cos(a) * 92).toFixed(1) + ' ' + (100 + Math.sin(a) * 92).toFixed(1) }));
  }
  halo.appendChild(marks);
  return h('div', 'brand', null, halo,
    h('div', 'brand-in', null,
      h('div', 'eyebrow', { text: 'A duel of drawn magic' }),
      h('h1', 'title', { 'aria-label': 'RUNE DUEL' }, h('span', null, { text: 'RUNE' }), h('span', null, { text: 'DUEL' })),
      flourish('title-fl'),
      h('div', 'tagline', { text: 'Draw. Cast. Duel.' })));
}

export function createMenu(ctx, data) {
  const { save, ui, bus } = ctx;
  const sc = makeScope(bus);
  const el = h('div', 'screen s-menu');
  const fresh = !save.progress.tutorialDone;

  const play = btn('Play Tutorial', 'primary wide', () => ctx.start('tutorial', {}), fresh ? 'Learn your first three runes' : 'Replay the guided lessons');
  if (fresh) play.appendChild(h('span', 'ribbon', { text: 'Start here' }));
  const fsLabel = h('span', 'btn-t', { text: 'Fullscreen' });
  const fs = h('button', 'btn', { type: 'button' }, fsLabel);
  fs.addEventListener('click', () => ctx.emit('ui:fullscreen'));
  const syncFs = () => { fsLabel.textContent = document.fullscreenElement ? 'Exit Fullscreen' : 'Fullscreen'; };
  syncFs();
  sc.on(document, 'fullscreenchange', syncFs);

  const p = panel('menu-panel');
  const grid = h('div', 'menu-grid', null,
    play,
    btn('Training Grounds', '', () => ctx.start('training', {}), 'Free sandbox, no limits'),
    btn('Bot Match', '', () => ui.showScreen('botSetup'), 'Best of three vs wizards'),
    btn('Multiplayer', '', () => ui.showScreen('mpMenu'), 'Duel up to 10 players'),
    btn('Grimoire', '', () => ui.showScreen('grimoire'), 'Spells you have found'),
    btn('Settings', '', () => ui.showScreen('settings')),
    fs);
  p.appendChild(grid);

  const hint = ui.touch
    ? 'Left stick: move · Drag: look · Hold Cast, then draw a rune'
    : 'WASD move · Hold Right Mouse or Q and draw a rune · B Grimoire · Esc pause';
  el.appendChild(titleBlock());
  el.appendChild(p);
  el.appendChild(h('div', 'foot-hint', { text: hint }));
  return { el, destroy() { sc.dispose(); }, focus: play };
}

function diffCard(id, name, text, cur, onPick) {
  const b = h('button', 'dcard', { type: 'button', 'data-d': id }, h('b', 'dc-n', { text: name }), h('span', 'dc-t', { text }));
  b.addEventListener('click', () => onPick(id));
  b.classList.toggle('on', cur === id);
  return b;
}

export function createBotSetup(ctx) {
  const { ui } = ctx;
  const el = h('div', 'screen s-botSetup');
  const f = framedPanel('narrow', 'Bot Match', () => ui.showScreen('menu'));
  const prefs = BOT_PREFS;

  const layoutSeg = segmented([{ value: 'duel', label: '1v1 Duel' }, { value: 'ffa', label: 'Free-for-All' }], prefs.layout, (v) => {
    prefs.layout = v;
    syncCount();
  });
  const count = h('span', 'step-v', { text: String(prefs.bots) });
  const minus = h('button', 'step-b', { type: 'button', 'aria-label': 'Fewer bots', text: '−' });
  const plus = h('button', 'step-b', { type: 'button', 'aria-label': 'More bots', text: '+' });
  const countRow = h('div', 'row count-row', null, h('span', 'row-l', { text: 'Opponents' }), h('div', 'stepper', null, minus, count, plus));
  const setBots = (n) => { prefs.bots = Math.max(1, Math.min(4, n)); count.textContent = String(prefs.bots); };
  minus.addEventListener('click', () => setBots(prefs.bots - 1));
  plus.addEventListener('click', () => setBots(prefs.bots + 1));
  function syncCount() { countRow.classList.toggle('gone', prefs.layout !== 'ffa'); }
  syncCount();

  const cards = h('div', 'dcards');
  const defs = [
    ['easy', 'Easy', 'Slow to react, loose aim. Casts the basics.'],
    ['medium', 'Medium', 'Fair fights. Shields, heals and some tricks.'],
    ['hard', 'Hard', 'Dodges, leads shots and uses hidden spells.'],
  ];
  const pick = (id) => {
    prefs.difficulty = id;
    for (let i = 0; i < cards.children.length; i++) cards.children[i].classList.toggle('on', cards.children[i].getAttribute('data-d') === id);
  };
  defs.forEach((d) => cards.appendChild(diffCard(d[0], d[1], d[2], prefs.difficulty, pick)));

  f.body.appendChild(h('div', 'row', null, h('span', 'row-l', { text: 'Format' }), layoutSeg.el));
  f.body.appendChild(countRow);
  f.body.appendChild(h('div', 'row col', null, h('span', 'row-l', { text: 'Difficulty' }), cards));
  f.foot.appendChild(btn('Back', 'ghost', () => ui.showScreen('menu')));
  f.foot.appendChild(btn('Start Match', 'primary', () => {
    ctx.start('bots', { layout: prefs.layout, bots: prefs.layout === 'duel' ? 1 : prefs.bots, difficulty: prefs.difficulty });
  }));
  el.appendChild(f.el);
  return { el, destroy() {} };
}

export function createPause(ctx, data) {
  const { ui } = ctx;
  const d = data || {};
  const el = h('div', 'screen s-pause');
  const f = framedPanel('narrow', 'Paused');
  const col = h('div', 'stack');
  col.appendChild(btn('Resume', 'primary', () => { ctx.emit('ui:resume'); ui.showScreen('none'); }));
  col.appendChild(btn('Grimoire', '', () => ui.showScreen('grimoire')));
  col.appendChild(btn('Settings', '', () => ui.showScreen('settings')));
  if (d.restart !== false) col.appendChild(btn('Restart', '', () => { ctx.emit('ui:restart'); ui.showScreen('none'); }));
  col.appendChild(btn('Quit to Menu', 'danger', () => ctx.emit('ui:quit')));
  f.body.appendChild(col);
  el.appendChild(f.el);
  return { el, destroy() {} };
}

export function createMpMenu(ctx) {
  const { ui, settings, save, bus } = ctx;
  const sc = makeScope(bus);
  const el = h('div', 'screen s-mpMenu');
  const f = framedPanel('narrow', 'Multiplayer', () => ui.showScreen('menu'));

  const name = h('input', 'txt', { type: 'text', maxlength: '16', value: settings.name || '', 'aria-label': 'Wizard name', autocomplete: 'off', spellcheck: 'false' });
  name.addEventListener('input', () => save.setSetting('name', name.value.trim().slice(0, 16) || 'Apprentice'));
  sc.on(name, 'keydown', (e) => e.stopPropagation());

  const dot = h('i', 'st-dot');
  const stText = h('span', 'st-t');
  const stNote = h('div', 'st-note gone', { text: 'The other modes still work without a server: Tutorial, Training and Bot Match.' });
  const retry = btn('Retry', 'small gone', () => { setStatus({ state: 'connecting' }); ctx.emit('ui:mp', { action: 'connect' }); });
  const status = h('div', 'mp-status', null, dot, stText, retry);

  const quick = btn('Quick Match', 'primary', () => {
    stText.textContent = 'Searching for opponents…';
    ctx.emit('ui:mp', { action: 'quick' });
  });
  const create = btn('Create Room', '', () => ctx.emit('ui:mp', { action: 'create', options: { mode: 'ffa' } }));
  const code = h('input', 'txt code', { type: 'text', maxlength: '4', placeholder: 'CODE', 'aria-label': 'Room code', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', inputmode: 'text' });
  const join = btn('Join', '', () => { if (code.value.length === 4) ctx.emit('ui:mp', { action: 'join', code: code.value }); }, null);
  sc.on(code, 'input', () => {
    code.value = code.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    join.disabled = code.value.length !== 4 || !connected;
  });
  sc.on(code, 'keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') join.click(); });

  let connected = false;
  function setStatus(s) {
    const st = s.state;
    connected = st === 'connected';
    dot.className = 'st-dot ' + st;
    if (st === 'connected') stText.textContent = 'Connected' + (s.message ? ' · ' + s.message : '');
    else if (st === 'connecting') stText.textContent = 'Connecting to the server…';
    else stText.textContent = s.message || 'The multiplayer server is not reachable right now.';
    const bad = st === 'error' || st === 'disconnected';
    retry.classList.toggle('gone', !bad);
    stNote.classList.toggle('gone', !bad);
    quick.disabled = create.disabled = !connected;
    join.disabled = !connected || code.value.length !== 4;
  }

  f.body.appendChild(h('label', 'row col', null, h('span', 'row-l', { text: 'Your name' }), name));
  f.body.appendChild(status);
  f.body.appendChild(stNote);
  f.body.appendChild(h('div', 'mp-actions', null, quick, create));
  f.body.appendChild(h('div', 'row join-row', null, h('span', 'row-l', { text: 'Have a code?' }), code, join));
  f.foot.appendChild(btn('Back', 'ghost', () => ui.showScreen('menu')));
  el.appendChild(f.el);

  sc.bus.on('net:status', setStatus);
  setStatus(ui.netStatus || { state: 'connecting' });
  if (!ui.netStatus || ui.netStatus.state === 'error' || ui.netStatus.state === 'disconnected') ctx.emit('ui:mp', { action: 'connect' });
  return { el, destroy() { sc.dispose(); } };
}
