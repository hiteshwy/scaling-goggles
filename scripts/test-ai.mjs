// Bot (src/shared/ai.js) acceptance tests: full seeded matches through World + Match at 30 and 60 Hz.
// Run: node scripts/test-ai.mjs
import assert from 'node:assert/strict';
import { World } from '../src/shared/world.js';
import { Match } from '../src/shared/match.js';
import { createBot } from '../src/shared/ai.js';
import { SPELLS } from '../src/shared/spells.js';
import { ARENA, lavaAt } from '../src/shared/arena.js';

const started = Date.now();
const DIFFS = ['tutorial', 'easy', 'medium', 'hard'];

function runMatch(cfg) {
  const hz = cfg.hz || 60;
  const dt = 1 / hz;
  const mode = cfg.mode || 'duel';
  const stat = {
    rejects: 0, casts: {}, selfDeaths: 0, ringOuts: 0, lavaTime: 0, nan: false, lastKills: 0, rounds: 0,
    playing: 0, byId: {}, move: {},
  };
  const w = new World({
    emit: (type, p) => {
      if (type === 'w:cast') {
        const d = cfg.bots.find((b) => b.id === p.casterId);
        const k = d ? d.diff : 'other';
        stat.casts[k] = stat.casts[k] || {};
        stat.casts[k][p.spellId] = (stat.casts[k][p.spellId] || 0) + 1;
      } else if (type === 'w:death') {
        if (p.killerId === null) stat.selfDeaths++;
        if (p.ringOut) stat.ringOuts++;
      }
    },
    rules: { teams: mode === 'teams' },
  });
  const orig = w.castSpell.bind(w);
  w.castSpell = (id, sid, aim, o) => {
    const r = orig(id, sid, aim, o);
    if (!r.ok) stat.rejects++;
    return r;
  };
  const out = [];
  const m = new Match({ world: w, mode, emit: (type, p) => out.push({ type, p }) });
  const bots = [];
  const scripted = [];
  for (let i = 0; i < cfg.bots.length; i++) {
    const b = cfg.bots[i];
    w.addEntity({ id: b.id, name: b.id, team: b.team || 0, isBot: !b.scripted });
    if (b.scripted) scripted.push({ id: b.id, flip: 0, dir: 1, last: 0 });
    else bots.push({ id: b.id, diff: b.diff, bot: createBot(w, b.id, b.diff, { seed: (cfg.seed * 7919 + i * 104729) >>> 0, allowedSpells: b.allowed }) });
  }
  m.start();
  let steps = 0;
  const maxSteps = hz * 60 * 25;
  while (m.state !== 'matchEnd' && steps++ < maxSteps) {
    for (let i = 0; i < bots.length; i++) bots[i].bot.update(dt);
    for (let i = 0; i < scripted.length; i++) scriptedPlayer(w, scripted[i], cfg.bots.find((b) => b.id !== scripted[i].id).id, dt);
    w.step(dt);
    m.update(dt);
    if (m.state === 'playing') stat.playing += dt;
    if (m.state === 'playing') {
      for (let i = 0; i < bots.length; i++) {
        const e = w.entities.get(bots[i].id);
        const k = bots[i].diff;
        const mv = stat.move[k] = stat.move[k] || { dist: 0, t: 0, cover: 0, px: {} };
        const lp = mv.px[bots[i].id];
        if (lp && e.alive) mv.dist += Math.hypot(e.pos.x - lp.x, e.pos.z - lp.z);
        mv.px[bots[i].id] = { x: e.pos.x, z: e.pos.z };
        mv.t += dt;
        if (bots[i].bot.mode === 'cover') mv.cover += dt;
      }
    }
    for (const e of w.entities.values()) {
      if (!Number.isFinite(e.pos.x + e.pos.y + e.pos.z + e.yaw + e.pitch + e.mana + e.hp)) stat.nan = true;
      if (e.alive && !e.frozen && lavaAt(e.pos.x, e.pos.z) >= 0 && cfg.bots.find((b) => b.id === e.id && !b.scripted)) stat.lavaTime += dt;
    }
  }
  for (let i = 0; i < bots.length; i++) {
    const b = bots[i].bot;
    assert.equal(b.lastError, undefined, 'bot threw: ' + (b.lastError && b.lastError.stack));
    b.dispose();
  }
  for (const b of cfg.bots) {
    const e = w.entities.get(b.id);
    stat.byId[b.id] = Object.assign({}, e.stats);
  }
  stat.finished = m.state === 'matchEnd';
  stat.winnerId = m.winnerId;
  stat.winnerTeam = m.winnerTeam;
  stat.lastKills = out.filter((o) => o.type === 'm:lastKill').length;
  stat.rounds = out.filter((o) => o.type === 'm:roundEnd').length;
  stat.timeouts = stat.rounds - stat.lastKills;
  stat.simTime = steps * dt;
  if (process.env.AI_DEBUG) console.log(cfg.bots.map((b) => b.id + ':' + (b.diff || 'script')).join(' '), 'winner', m.winnerId, 'rounds', stat.rounds, 'timeouts', stat.timeouts, 't', Math.round(stat.simTime), JSON.stringify(stat.byId));
  m.dispose();
  return stat;
}

// A reasonable human stand-in: faces the enemy, juggles distance, fireballs on cooldown with a human wind-up, heals at low hp.
function scriptedPlayer(w, s, enemyId, dt) {
  const e = w.entities.get(s.id);
  const o = w.entities.get(enemyId);
  if (!e || !o || !e.alive || e.frozen || w.castLock) return;
  const dx = o.pos.x - e.pos.x;
  const dz = o.pos.z - e.pos.z;
  const dist = Math.hypot(dx, dz);
  const yaw = Math.atan2(-dx, -dz);
  const pitch = Math.atan2(o.pos.y + 1.1 - (e.pos.y + 1.6), dist);
  s.flip -= dt;
  if (s.flip <= 0) {
    s.flip = 0.8;
    s.dir = -s.dir;
  }
  const mz = dist > 14 ? 1 : dist < 8 ? -1 : 0;
  w.setInput(s.id, { mx: s.dir, mz, jump: false, yaw, pitch });
  s.last += dt;
  if (e.hp < 40 && w.canCast(s.id, 'heal').ok && s.last > 0.8) {
    w.castSpell(s.id, 'heal');
    s.last = 0;
  } else if (s.last > 1.0 && w.canCast(s.id, 'fireball').ok) {
    w.castSpell(s.id, 'fireball', { dir: { x: -Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: -Math.cos(yaw) * Math.cos(pitch) } });
    s.last = 0;
  }
}

const agg = { move: {}, casts: {}, playing: {}, ncasts: {}, rejects: 0, castsTotal: 0, selfDeaths: 0, lavaTime: 0, botMatches: 0, damage: {} };

function fold(st, cfg) {
  for (const b of cfg.bots) {
    if (b.scripted) continue;
    const s = st.byId[b.id];
    agg.playing[b.diff] = (agg.playing[b.diff] || 0) + st.playing;
    agg.ncasts[b.diff] = (agg.ncasts[b.diff] || 0) + s.casts;
    agg.damage[b.diff] = (agg.damage[b.diff] || 0) + s.damageDealt;
    agg.castsTotal += s.casts;
  }
  for (const k of Object.keys(st.casts)) {
    agg.casts[k] = agg.casts[k] || {};
    for (const sp of Object.keys(st.casts[k])) agg.casts[k][sp] = (agg.casts[k][sp] || 0) + st.casts[k][sp];
  }
  foldMove(st);
  agg.rejects += st.rejects;
  agg.selfDeaths += st.selfDeaths;
  agg.lavaTime += st.lavaTime;
  agg.botMatches += cfg.bots.filter((b) => !b.scripted).length;
  assert.ok(st.finished, 'match must terminate: ' + JSON.stringify(cfg.bots));
  assert.ok(!st.nan, 'no NaN state');
}

function foldMove(st) {
  for (const k of Object.keys(st.move)) {
    const a = agg.move[k] = agg.move[k] || { dist: 0, t: 0, cover: 0 };
    a.dist += st.move[k].dist;
    a.t += st.move[k].t;
    a.cover += st.move[k].cover;
  }
}

const rows = [];

function duelSet(name, a, b, n, minWinRate) {
  let wins = 0;
  let timeouts = 0;
  let rounds = 0;
  let time = 0;
  for (let i = 0; i < n; i++) {
    const hz = i % 2 ? 30 : 60;
    // alternate which side (spawn) the stronger bot takes
    const cfg = {
      seed: 1000 + i, hz,
      bots: i % 4 < 2 ? [{ id: 'A', diff: a }, { id: 'B', diff: b }] : [{ id: 'B', diff: b }, { id: 'A', diff: a }],
    };
    const st = runMatch(cfg);
    fold(st, cfg);
    if (st.winnerId === 'A') wins++;
    timeouts += st.timeouts;
    rounds += st.rounds;
    time += st.simTime;
  }
  rows.push({ scenario: name, 'win %': Math.round((wins / n) * 100), matches: n, 'avg match s': Math.round(time / n), 'timeout rounds': timeouts + '/' + rounds });
  assert.ok(wins / n >= minWinRate, name + ' win rate ' + wins + '/' + n + ' < ' + minWinRate);
}

duelSet('hard vs easy', 'hard', 'easy', 20, 0.8);
duelSet('medium vs easy', 'medium', 'easy', 20, 0.65);
duelSet('hard vs medium', 'hard', 'medium', 20, 0.6);
duelSet('hard vs hard (mirror)', 'hard', 'hard', 6, 0);

// tutorial bot vs a scripted reasonable player
{
  let playerWins = 0;
  const n = 10;
  let tutDmg = 0;
  let tutTime = 0;
  for (let i = 0; i < n; i++) {
    const cfg = { seed: 77 + i, hz: i % 2 ? 30 : 60, bots: [{ id: 'P', scripted: true }, { id: 'T', diff: 'tutorial' }] };
    const st = runMatch(cfg);
    assert.ok(st.finished && !st.nan);
    foldMove(st);
    agg.rejects += st.rejects;
    if (st.winnerId === 'P') playerWins++;
    tutDmg += st.byId.T.damageDealt;
    tutTime += st.playing;
    agg.ncasts.tutorial = (agg.ncasts.tutorial || 0) + st.byId.T.casts;
    agg.playing.tutorial = (agg.playing.tutorial || 0) + st.playing;
    agg.damage.tutorial = (agg.damage.tutorial || 0) + st.byId.T.damageDealt;
    agg.selfDeaths += st.selfDeaths;
    agg.lavaTime += st.lavaTime;
    agg.botMatches++;
    for (const sp of Object.keys(st.casts.tutorial || {})) {
      agg.casts.tutorial = agg.casts.tutorial || {};
      agg.casts.tutorial[sp] = (agg.casts.tutorial[sp] || 0) + st.casts.tutorial[sp];
    }
  }
  const dps = tutDmg / tutTime;
  rows.push({ scenario: 'scripted player vs tutorial', 'win %': Math.round((playerWins / n) * 100), matches: n, 'avg match s': Math.round(tutTime / n), 'timeout rounds': 'tutorial dps ' + dps.toFixed(2) });
  assert.ok(playerWins >= 9, 'scripted player must beat tutorial bot ' + playerWins + '/' + n);
  assert.ok(dps < 3.0, 'tutorial bot dps too high ' + dps);
}

// free-for-all and teams
for (let i = 0; i < 4; i++) {
  const hz = i % 2 ? 30 : 60;
  const cfg = {
    seed: 500 + i, hz, mode: 'ffa',
    bots: [{ id: 'f1', diff: 'hard' }, { id: 'f2', diff: 'medium' }, { id: 'f3', diff: 'medium' }, { id: 'f4', diff: 'easy' }, { id: 'f5', diff: 'easy' }],
  };
  const st = runMatch(cfg);
  fold(st, cfg);
  rows.push({ scenario: 'FFA x5 ' + hz + 'Hz', 'win %': st.winnerId || 'draw', matches: 1, 'avg match s': Math.round(st.simTime), 'timeout rounds': st.timeouts + '/' + st.rounds });
}
for (let i = 0; i < 4; i++) {
  const hz = i % 2 ? 30 : 60;
  const cfg = {
    seed: 900 + i, hz, mode: 'teams',
    bots: [{ id: 't1', diff: 'hard', team: 1 }, { id: 't2', diff: 'easy', team: 1 }, { id: 't3', diff: 'medium', team: 2 }, { id: 't4', diff: 'medium', team: 2 }],
  };
  const st = runMatch(cfg);
  fold(st, cfg);
  rows.push({ scenario: 'teams 2v2 ' + hz + 'Hz', 'win %': 'team ' + st.winnerTeam, matches: 1, 'avg match s': Math.round(st.simTime), 'timeout rounds': st.timeouts + '/' + st.rounds });
}

// restricted spell list
{
  const cfg = { seed: 4242, hz: 60, bots: [{ id: 'R', diff: 'hard', allowed: ['fireball', 'heal'] }, { id: 'S', diff: 'easy' }] };
  const st = runMatch(cfg);
  fold(st, cfg);
  const used = Object.keys(st.casts.hard || {});
  assert.ok(used.length > 0 && used.every((s) => s === 'fireball' || s === 'heal'), 'allowedSpells respected: ' + used);
}

// robustness: missing / dead / frozen / disposed entities, odd dt values
{
  const w = new World({});
  w.addEntity({ id: 'a', pos: { x: 0, y: 0, z: 10 } });
  w.addEntity({ id: 'b', pos: { x: 0, y: 0, z: -10 } });
  const bot = createBot(w, 'a', 'hard');
  const ghost = createBot(w, 'nobody', 'easy');
  assert.equal(bot.difficulty, 'hard');
  const odd = [0, 0.016, NaN, -1, 5, 0.016, 1 / 30];
  for (let i = 0; i < 600; i++) {
    bot.update(odd[i % odd.length]);
    ghost.update(1 / 60);
    if (i === 100) w.entities.get('a').frozen = true;
    if (i === 140) w.entities.get('a').frozen = false;
    if (i === 200) w.entities.get('a').alive = false;
    if (i === 260) w.respawn('a', { x: 0, y: 0, z: 10, yaw: 0 });
    if (i === 400) w.removeEntity('b');
    w.step(1 / 60);
  }
  w.removeEntity('a');
  bot.update(1 / 60);
  bot.dispose();
  bot.dispose();
  bot.update(1 / 60);
}

// summary
console.log('\nScenario results');
console.table(rows);
const per = [];
for (const d of DIFFS) {
  if (!agg.playing[d]) continue;
  const min = agg.playing[d] / 60;
  const spells = Object.keys(agg.casts[d] || {}).map((s) => s + ':' + agg.casts[d][s]).join(' ');
  const mv = agg.move[d] || { dist: 0, t: 1, cover: 0 };
  per.push({
    difficulty: d, 'casts/min': +(agg.ncasts[d] / min).toFixed(1), dps: +(agg.damage[d] / agg.playing[d]).toFixed(2),
    'm/s': +(mv.dist / mv.t).toFixed(2), 'cover %': Math.round((mv.cover / mv.t) * 100), spells,
  });
}
console.log('Per difficulty (per bot, playing time only)');
console.table(per);
const rejRate = agg.rejects / Math.max(1, agg.castsTotal);
console.log('world cast rejections:', agg.rejects, 'of', agg.castsTotal, 'casts (' + (rejRate * 100).toFixed(2) + '%)');
console.log('self deaths (edge/lava/no credit):', agg.selfDeaths, ' bot seconds in lava per bot-match:', (agg.lavaTime / agg.botMatches).toFixed(3));
console.log('runtime:', ((Date.now() - started) / 1000).toFixed(1) + 's');

assert.ok(rejRate < 0.005, 'cast rejections near zero');
assert.equal(agg.selfDeaths, 0, 'no bot dies on its own (edge or lava)');
assert.ok(agg.lavaTime / agg.botMatches < 0.5, 'bots stay out of lava');
const rate = (d) => agg.ncasts[d] / (agg.playing[d] / 60);
assert.ok(rate('hard') < 75 && rate('hard') > 12, 'hard casts/min plausible ' + rate('hard'));
assert.ok(rate('easy') < 40 && rate('tutorial') < 20, 'easy/tutorial casts/min plausible');
assert.ok(agg.move.hard.dist / agg.move.hard.t > 1.5, 'hard bot actually moves');
assert.ok(agg.move.hard.cover > 0, 'hard bot uses cover');
const hardSpells = Object.keys(agg.casts.hard || {});
assert.ok(hardSpells.length >= 6, 'hard bot uses varied spells: ' + hardSpells);
console.log('ai tests passed');
