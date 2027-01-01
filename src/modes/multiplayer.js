// Multiplayer: bridges the menu screens (ui:mp) to the net client and switches the game onto the net view during a match.
// The net module is loaded lazily inside try/catch so a missing server or broken module never affects the offline game.
import { bus as rootBus } from '../core/bus.js';
import { settings } from '../core/save.js';

export function createMultiplayerMode() {
  let ctx = null;
  let net = null;
  let inMatch = false;
  let scoreboardDown = false;
  let ended = false;
  let stopped = false;
  const rows = [];

  function status(state, message) {
    rootBus.emit('net:status', { state, message });
  }

  async function load() {
    if (net) return true;
    try {
      const mod = await import('../net/client.js');
      if (stopped) return false;
      net = mod.createNetClient({ bus: rootBus, settings });
      return true;
    } catch (e) {
      status('error', 'Multiplayer is unavailable in this build.');
      return false;
    }
  }

  async function connect() {
    if (!(await load()) || stopped) return;
    if (net.connected) { status('connected', 'Connected'); return; }
    // The client announces connecting / error itself through net:status.
    net.connect().catch(() => {});
  }

  function fillRows() {
    let n = 0;
    net.view.entities.forEach((e) => {
      if (e.kind !== 'wizard') return;
      let r = rows[n];
      if (!r) { r = { name: '', kills: 0, deaths: 0, color: '', isLocal: false }; rows[n] = r; }
      const st = e.stats || {};
      r.name = e.name; r.kills = st.kills | 0; r.deaths = st.deaths | 0; r.color = e.color; r.isLocal = e.id === net.localId;
      n++;
    });
    rows.length = n;
    rows.sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    return rows;
  }

  function onMp(p) {
    switch (p.action) {
      case 'connect': connect(); return;
      case 'leave': if (net && net.connected) net.leaveRoom(); return;
      default: break;
    }
    if (!net || !net.connected) {
      ctx.ui.toast('Not connected to the server.', 'warn');
      connect();
      return;
    }
    switch (p.action) {
      case 'quick': net.quickMatch(); break;
      case 'create': net.createRoom(p.options || {}); break;
      case 'join': net.joinRoom(String(p.code || '').toUpperCase()); break;
      case 'ready': net.setReady(!!p.ready); break;
      case 'start': net.startMatch(); break;
      case 'option': net.setOption(p.key, p.value); break;
      case 'team': net.setTeam(p.team); break;
      default: break;
    }
  }

  function onMatchStart() {
    inMatch = true;
    ended = false;
    scoreboardDown = false;
    ctx.attachNet(net);
    ctx.ui.hud.setScore('');
  }

  function onRoundEnd(p) {
    if (!inMatch || !p.scores) return;
    ctx.ui.hud.setScore(p.scores.map((s) => s.name + ' ' + s.wins).join('  –  '));
  }

  function onMatchEnd(p) {
    if (!inMatch || ended) return;
    ended = true;
    const list = [];
    let casts = 0;
    let hits = 0;
    const view = net.view;
    for (const id in p.stats || {}) {
      const st = p.stats[id];
      const e = view.entities.get(id);
      if (id === net.localId) { casts = st.casts; hits = st.hits; }
      list.push({
        name: e ? e.name : id, color: e ? e.color : '#b48aff', kills: st.kills, deaths: st.deaths, damage: st.damageDealt,
        accuracy: st.casts > 0 ? st.hits / st.casts : 0, isLocal: id === net.localId,
      });
    }
    list.sort((a, b) => b.kills - a.kills || b.damage - a.damage);
    const me = view.entities.get(net.localId);
    const victory = p.winnerId === net.localId || (p.winnerTeam && me && me.team === p.winnerTeam);
    ctx.save.addStats({ matches: 1, wins: victory ? 1 : 0 });
    ctx.ui.hud.scoreboard(null);
    ctx.ui.results.show({
      victory: !!victory,
      title: victory ? 'Victory!' : 'Defeat',
      rows: list,
      stats: { casts, accuracy: casts > 0 ? hits / casts : 0, discovered: ctx.save.progress.discovered.length },
    });
  }

  function backToLobby() {
    if (!inMatch) return;
    inMatch = false;
    ctx.detachNet();
    ctx.ui.showScreen('lobby');
  }

  function onLeft(p) {
    ctx.ui.toast((p && p.reason) || 'You left the room.', 'warn');
    if (inMatch) ctx.endMode();
    else if (ctx.ui.screen === 'lobby') ctx.ui.showScreen('mpMenu');
  }

  function onStatus(s) {
    if (!inMatch || (s.state !== 'disconnected' && s.state !== 'error')) return;
    ctx.ui.toast('Disconnected from the server.', 'error');
    ctx.endMode();
  }

  return {
    id: 'mp',
    canRestart: false,

    start(c) {
      ctx = c;
      stopped = false;
      ctx.bus.on('ui:mp', onMp);
      ctx.bus.on('net:matchStart', onMatchStart);
      ctx.bus.on('m:matchEnd', onMatchEnd);
      ctx.bus.on('m:roundEnd', onRoundEnd);
      ctx.bus.on('ui:restart', backToLobby);
      ctx.bus.on('net:status', onStatus);
      ctx.bus.on('net:left', onLeft);
      ctx.bus.on('input:scoreboard', (p) => {
        scoreboardDown = !!p.down;
        if (!scoreboardDown) ctx.ui.hud.scoreboard(null);
      });
      connect();
    },

    update() {
      if (inMatch && scoreboardDown && net) ctx.ui.hud.scoreboard(fillRows());
    },

    stop() {
      stopped = true;
      inMatch = false;
      if (net) {
        try { net.leaveRoom(); } catch (e) { /* already gone */ }
        net.dispose();
        net = null;
      }
      ctx = null;
      rows.length = 0;
    },
  };
}
