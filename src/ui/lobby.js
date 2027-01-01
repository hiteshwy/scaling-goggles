// Multiplayer lobby: room code, player list, ready/team controls and host options.
import { h, icon, btn, framedPanel, segmented, toggle, clear } from './dom.js';
import { TEAM_A, TEAM_B, MAX_PLAYERS } from '../shared/constants.js';

export function createLobby(ctx, data) {
  const { ui } = ctx;
  const el = h('div', 'screen s-lobby');
  const f = framedPanel('wide', 'Lobby', null);
  const codeEl = h('div', 'lobby-code', { 'aria-label': 'Room code' });
  const copy = h('button', 'ibtn copy', { type: 'button', 'aria-label': 'Copy room code', title: 'Copy room code' }, icon('copy'));
  const codeRow = h('div', 'code-row', null, h('span', 'row-l', { text: 'Room code' }), codeEl, copy);
  const list = h('ul', 'plist');
  const opts = h('div', 'lobby-opts');
  const waitNote = h('div', 'lobby-note');
  const ready = btn('Ready', 'primary', null);
  const start = btn('Start Match', '', () => ctx.emit('ui:mp', { action: 'start' }));
  const leave = btn('Leave', 'ghost', () => ui.leaveLobby());

  let state = null;
  let modeSeg = null;
  let botTog = null;
  let diffSeg = null;

  copy.addEventListener('click', () => {
    const code = state ? state.code : '';
    if (!code) return;
    const done = () => ui.toast('Room code ' + code + ' copied', 'info');
    try {
      navigator.clipboard.writeText(code).then(done, () => ui.toast('Room code: ' + code, 'info'));
    } catch (e) {
      ui.toast('Room code: ' + code, 'info');
    }
  });
  ready.addEventListener('click', () => {
    const me = selfPlayer();
    ctx.emit('ui:mp', { action: 'ready', ready: !(me && me.ready) });
  });

  function selfPlayer() {
    if (!state) return null;
    for (let i = 0; i < state.players.length; i++) if (state.players[i].id === state.selfId) return state.players[i];
    return null;
  }

  function buildOpts(isHost) {
    clear(opts);
    modeSeg = botTog = diffSeg = null;
    if (!isHost) return;
    modeSeg = segmented([{ value: 'ffa', label: 'Free-for-All' }, { value: 'teams', label: '2 Teams' }], state.mode || 'ffa',
      (v) => ctx.emit('ui:mp', { action: 'option', key: 'mode', value: v }));
    botTog = toggle('Fill with bots', !!state.botFill, (v) => ctx.emit('ui:mp', { action: 'option', key: 'botFill', value: v }));
    diffSeg = segmented([{ value: 'easy', label: 'Easy' }, { value: 'medium', label: 'Medium' }, { value: 'hard', label: 'Hard' }],
      state.botDifficulty || 'medium', (v) => ctx.emit('ui:mp', { action: 'option', key: 'botDifficulty', value: v }));
    opts.appendChild(h('div', 'row col', null, h('span', 'row-l', { text: 'Game mode' }), modeSeg.el));
    opts.appendChild(botTog.el);
    opts.appendChild(h('div', 'row col', null, h('span', 'row-l', { text: 'Bot difficulty' }), diffSeg.el));
  }

  function teamBadge(p, teams) {
    if (!teams) return null;
    const label = p.team === TEAM_A ? 'Ember' : p.team === TEAM_B ? 'Frost' : 'No team';
    const cls = p.team === TEAM_A ? 'ta' : p.team === TEAM_B ? 'tb' : 'tn';
    return h('span', 'badge team ' + cls, { text: label });
  }

  function update(s) {
    if (!s) return;
    const prevHost = state ? state.hostId === state.selfId : null;
    state = s;
    const isHost = s.hostId === s.selfId;
    const teams = s.mode === 'teams';
    codeEl.textContent = s.code || '····';
    if (prevHost !== isHost || !modeSeg) {
      buildOpts(isHost);
    } else {
      modeSeg.set(s.mode || 'ffa');
      botTog.set(!!s.botFill);
      diffSeg.set(s.botDifficulty || 'medium');
    }
    clear(list);
    let humans = 0;
    let humansReady = 0;
    for (let i = 0; i < s.players.length; i++) {
      const p = s.players[i];
      if (!p.isBot) { humans++; if (p.ready) humansReady++; }
      const row = h('li', 'prow' + (p.id === s.selfId ? ' me' : ''));
      const dot = h('i', 'pdot');
      dot.style.background = p.color || '#b48aff';
      row.appendChild(dot);
      row.appendChild(h('span', 'pname', { text: p.name }));
      if (p.id === s.hostId) row.appendChild(h('span', 'badge host', { 'title': 'Host' }, icon('crown')));
      if (p.isBot) row.appendChild(h('span', 'badge bot', { text: 'Bot' }));
      const tb = teamBadge(p, teams);
      if (tb) row.appendChild(tb);
      row.appendChild(h('span', 'tick' + (p.ready || p.isBot ? ' on' : ''), { 'aria-label': p.ready || p.isBot ? 'Ready' : 'Not ready' }, icon('check')));
      list.appendChild(row);
    }
    const me = selfPlayer();
    ready.firstChild.textContent = me && me.ready ? 'Not Ready' : 'Ready';
    ready.classList.toggle('primary', !(me && me.ready));
    ready.classList.toggle('on', !!(me && me.ready));
    // Team switching: two chips under the list, only in team mode.
    let teamRow = f.body.querySelector('.team-row');
    if (teamRow) teamRow.remove();
    if (teams && me) {
      teamRow = h('div', 'row team-row', null, h('span', 'row-l', { text: 'Your team' }),
        btn('Ember', 'small' + (me.team === TEAM_A ? ' primary' : ''), () => ctx.emit('ui:mp', { action: 'team', team: TEAM_A })),
        btn('Frost', 'small' + (me.team === TEAM_B ? ' primary' : ''), () => ctx.emit('ui:mp', { action: 'team', team: TEAM_B })));
      left.appendChild(teamRow);
    }
    const participants = s.players.length;
    const allReady = humans > 0 && humansReady === humans;
    const enough = participants >= 2 || (isHost && s.botFill);
    start.classList.toggle('gone', !isHost);
    start.classList.toggle('primary', isHost && enough && allReady);
    start.disabled = !(isHost && enough && allReady);
    waitNote.textContent = !isHost ? 'Waiting for the host to start…'
      : !enough ? 'Waiting for another wizard (or turn on bot fill)…'
        : !allReady ? 'Waiting for everyone to ready up…' : 'Everyone is ready: start when you like.';
    f.head.firstChild.textContent = 'Lobby · ' + participants + ' / ' + MAX_PLAYERS;
  }

  const left = h('div', 'lobby-left', null, codeRow, list);
  const right = h('div', 'lobby-right', null, opts, waitNote);
  f.body.appendChild(h('div', 'lobby-cols', null, left, right));
  f.foot.appendChild(leave);
  f.foot.appendChild(ready);
  f.foot.appendChild(start);
  el.appendChild(f.el);
  if (data && data.players) update(data);
  return { el, update, destroy() { state = null; } };
}
