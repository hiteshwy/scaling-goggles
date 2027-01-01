// Bot match: the local player against 1..4 AI wizards. Best of three rounds via Match, results on m:matchEnd.
import { Match } from '../shared/match.js';
import { ARENA } from '../shared/arena.js';
import { ROUNDS_TO_WIN } from '../shared/constants.js';

const DIFFICULTIES = ['easy', 'medium', 'hard'];

export function createBotMatchMode(options = {}) {
  const layout = options.layout === 'ffa' ? 'ffa' : 'duel';
  const botCount = layout === 'duel' ? 1 : Math.max(1, Math.min(4, options.bots | 0 || 3));
  const difficulty = DIFFICULTIES.indexOf(options.difficulty) >= 0 ? options.difficulty : 'medium';

  let ctx = null;
  let match = null;
  let scoreboardDown = false;
  let ended = false;
  const rows = [];

  function scoreText() {
    const world = ctx.world;
    const parts = [];
    world.entities.forEach((e) => {
      if (e.kind !== 'wizard') return;
      const wins = match.scores.get(e.id) || 0;
      parts.push(e.id === ctx.localId ? 'You ' + wins : e.name + ' ' + wins);
    });
    return parts.length <= 2 ? parts.join('  –  ') : 'Round ' + Math.max(1, match.round) + '  ·  You ' + (match.scores.get(ctx.localId) || 0);
  }

  // Persistent row objects so the held scoreboard never allocates per frame.
  function fillRows() {
    let n = 0;
    ctx.world.entities.forEach((e) => {
      if (e.kind !== 'wizard') return;
      let r = rows[n];
      if (!r) { r = { name: '', kills: 0, deaths: 0, color: '', isLocal: false }; rows[n] = r; }
      r.name = e.name; r.kills = e.stats.kills; r.deaths = e.stats.deaths; r.color = e.color; r.isLocal = e.id === ctx.localId;
      n++;
    });
    rows.length = n;
    rows.sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    return rows;
  }

  function finish(p) {
    if (ended) return;
    ended = true;
    const world = ctx.world;
    const victory = p.winnerId === ctx.localId;
    const list = [];
    let totalCasts = 0;
    let totalHits = 0;
    for (const id in p.stats) {
      const st = p.stats[id];
      const e = world.entities.get(id);
      const acc = st.casts > 0 ? st.hits / st.casts : 0;
      if (id === ctx.localId) { totalCasts = st.casts; totalHits = st.hits; }
      list.push({
        name: e ? e.name : id, color: e ? e.color : '#b48aff', kills: st.kills, deaths: st.deaths,
        damage: st.damageDealt, accuracy: acc, isLocal: id === ctx.localId,
      });
    }
    list.sort((a, b) => b.kills - a.kills || b.damage - a.damage);
    ctx.save.addStats({ matches: 1, wins: victory ? 1 : 0 });
    ctx.ui.hud.setTimer(null);
    ctx.ui.hud.scoreboard(null);
    ctx.ui.results.show({
      victory,
      title: victory ? 'Victory!' : p.winnerId ? 'Defeat' : 'Draw',
      rows: list,
      stats: {
        casts: totalCasts,
        accuracy: totalCasts > 0 ? totalHits / totalCasts : 0,
        discovered: ctx.save.progress.discovered.length,
      },
    });
  }

  return {
    id: 'bots',
    canRestart: true,

    start(c) {
      ctx = c;
      ended = false;
      for (let i = 0; i < botCount; i++) {
        ctx.addBot({ difficulty, spawn: ARENA.spawns[(i + 1) % ARENA.spawns.length] });
      }
      match = new Match({
        world: ctx.world, emit: (t, p) => ctx.bus.emit(t, p), mode: layout, roundsToWin: ROUNDS_TO_WIN,
      });
      ctx.bus.on('input:scoreboard', (p) => {
        scoreboardDown = !!p.down;
        if (!scoreboardDown) ctx.ui.hud.scoreboard(null);
      });
      ctx.bus.on('m:matchEnd', finish);
      const refresh = () => ctx.ui.hud.setScore(scoreText());
      ctx.bus.on('m:roundStart', refresh);
      ctx.bus.on('m:roundEnd', refresh);
      match.start();
      refresh();
    },

    update(dt) {
      if (!match) return;
      match.update(dt);
      if (match.state === 'playing') ctx.ui.hud.setTimer(match.timeLimit - match.roundTime);
      else ctx.ui.hud.setTimer(null);
      if (scoreboardDown) ctx.ui.hud.scoreboard(fillRows());
    },

    stop() {
      if (match) match.dispose();
      match = null;
      ctx = null;
      rows.length = 0;
    },
  };
}
