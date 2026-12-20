// Round/match flow on top of a World: countdown -> playing -> roundEnd -> ... -> matchEnd.
// Modes: 'duel' (1v1), 'ffa' (free-for-all), 'teams' (last team standing; entity.team must be non-zero).
// Participants are the wizard entities present at each round start; entities removed mid-round simply count as out.
// During the countdown entities are frozen and world.castLock is set (canCast -> 'locked').
// Choices not fixed by the contract: m:matchEnd is emitted ROUND_END_DELAY after the final m:roundEnd (so the
// final-kill slow motion plays out); the match is capped at roundsToWin * 3 rounds if rounds keep being drawn.

import { ARENA } from './arena.js';
import { ROUNDS_TO_WIN, ROUND_COUNTDOWN, ROUND_END_DELAY, ROUND_TIME_LIMIT, TEAM_A, TEAM_B } from './constants.js';

const TEAM_NAMES = { [TEAM_A]: 'Ember', [TEAM_B]: 'Frost' };

export class Match {
  constructor(opts) {
    this.world = opts.world;
    this._emit = typeof opts.emit === 'function' ? opts.emit : null;
    this.mode = opts.mode === 'ffa' || opts.mode === 'teams' ? opts.mode : 'duel';
    this.roundsToWin = opts.roundsToWin || ROUNDS_TO_WIN;
    this.getSpawn = typeof opts.getSpawn === 'function' ? opts.getSpawn : null;
    this.countdownTime = opts.countdown !== undefined ? opts.countdown : ROUND_COUNTDOWN;
    this.timeLimit = opts.timeLimit !== undefined ? opts.timeLimit : ROUND_TIME_LIMIT;
    this.state = 'idle';
    this.scores = new Map();
    this.round = 0;
    this.roundTime = 0;
    this.countdown = 0;
    this.winnerId = null;
    this.winnerTeam = null;
    this._participants = [];
    this._roster = new Map(); // id -> { name, team }
    this._lastStats = {};
    this._timer = 0;
    this._lastN = -1;
    this._lastDeath = null;
    this._pendingFinal = false;
    this._off = this.world.onEvent ? this.world.onEvent((type, p) => this._onWorld(type, p)) : null;
  }

  emit(type, payload) {
    if (this._emit) this._emit(type, payload);
  }

  get teamMode() {
    return this.mode === 'teams';
  }

  start() {
    this.round = 0;
    this.scores.clear();
    this._roster.clear();
    this._lastStats = {};
    this.winnerId = null;
    this.winnerTeam = null;
    this._pendingFinal = false;
    this._beginRound();
  }

  dispose() {
    if (this._off) this._off();
    this._off = null;
    this.world.castLock = false;
    for (let i = 0; i < this._participants.length; i++) {
      const e = this.world.entities.get(this._participants[i]);
      if (e) e.frozen = false;
    }
  }

  _key(e) {
    return this.teamMode ? e.team : e.id;
  }

  _onWorld(type, p) {
    if (type === 'w:death' && this.state === 'playing' && this._participants.indexOf(p.targetId) >= 0) {
      this._lastDeath = { targetId: p.targetId, killerId: p.killerId };
    }
  }

  _gather() {
    const out = [];
    this.world.entities.forEach((e) => {
      if (e.kind === 'wizard') out.push(e);
    });
    return out;
  }

  _defaultSpawn(i, count) {
    if (this.mode === 'duel' && count === 2) return ARENA.duelSpawns[i % 2];
    return ARENA.spawns[i % ARENA.spawns.length];
  }

  _beginRound() {
    const w = this.world;
    const ents = this._gather();
    const keys = new Set();
    for (let i = 0; i < ents.length; i++) keys.add(this._key(ents[i]));
    if (ents.length < 2 || (this.teamMode && keys.size < 2)) {
      this._finishMatch();
      return;
    }
    this.round++;
    w.clearTransient();
    this._participants = [];
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      this._participants.push(e.id);
      this._roster.set(e.id, { name: e.name, team: e.team });
      const k = this._key(e);
      if (!this.scores.has(k)) this.scores.set(k, 0);
      const sp = this.getSpawn ? this.getSpawn(i, e) : this._defaultSpawn(i, ents.length);
      w.respawn(e.id, sp || this._defaultSpawn(i, ents.length));
      e.frozen = true;
    }
    w.castLock = true;
    this.state = 'countdown';
    this.countdown = this.countdownTime;
    this._lastN = Math.ceil(this.countdown);
    this._lastDeath = null;
    this.roundTime = 0;
    this.emit('m:countdown', { n: this._lastN });
  }

  _beginPlay() {
    const w = this.world;
    for (let i = 0; i < this._participants.length; i++) {
      const e = w.entities.get(this._participants[i]);
      if (e) e.frozen = false;
    }
    w.castLock = false;
    this.state = 'playing';
    this.roundTime = 0;
    this.emit('m:countdown', { n: 0 });
    this.emit('m:roundStart', { round: this.round });
  }

  update(dt) {
    if (this.state === 'countdown') {
      this.countdown -= dt;
      if (this.countdown <= 0) {
        this._beginPlay();
      } else {
        const n = Math.ceil(this.countdown);
        if (n !== this._lastN) {
          this._lastN = n;
          this.emit('m:countdown', { n });
        }
      }
    } else if (this.state === 'playing') {
      this.roundTime += dt;
      this._checkRoundEnd();
    } else if (this.state === 'roundEnd') {
      this._timer -= dt;
      if (this._timer <= 0) {
        if (this._pendingFinal) this._finishMatch();
        else this._beginRound();
      }
    }
  }

  /** Alive participants grouped by key. Returns the number of surviving keys; first survivor kept in this._survivor. */
  _survivors() {
    const alive = new Set();
    let first = null;
    for (let i = 0; i < this._participants.length; i++) {
      const e = this.world.entities.get(this._participants[i]);
      if (e && e.alive) {
        alive.add(this._key(e));
        if (!first) first = e;
      }
    }
    this._survivor = first;
    return alive.size;
  }

  _checkRoundEnd() {
    const n = this._survivors();
    if (n >= 2) {
      if (this.roundTime < this.timeLimit) return;
      this._endRound(this._timeoutWinner(), false);
      return;
    }
    const first = this._survivor;
    this._endRound(first ? this._key(first) : null, true);
  }

  _timeoutWinner() {
    const frac = new Map();
    for (let i = 0; i < this._participants.length; i++) {
      const e = this.world.entities.get(this._participants[i]);
      if (!e || !e.alive) continue;
      const k = this._key(e);
      frac.set(k, (frac.get(k) || 0) + e.hp / e.maxHp);
    }
    let best = null;
    let bestV = -1;
    let tie = false;
    frac.forEach((v, k) => {
      if (v > bestV + 1e-6) {
        best = k;
        bestV = v;
        tie = false;
      } else if (Math.abs(v - bestV) <= 1e-6) {
        tie = true;
      }
    });
    return tie ? null : best;
  }

  _scoreList() {
    const list = [];
    if (this.teamMode) {
      this.scores.forEach((wins, team) => list.push({ team, name: TEAM_NAMES[team] || 'Team ' + team, wins }));
    } else {
      this.scores.forEach((wins, id) => {
        const r = this._roster.get(id);
        list.push({ id, name: r ? r.name : String(id), wins });
      });
    }
    return list;
  }

  _snapshotStats() {
    for (let i = 0; i < this._participants.length; i++) {
      const e = this.world.entities.get(this._participants[i]);
      if (e) this._lastStats[e.id] = Object.assign({}, e.stats);
    }
  }

  _endRound(winnerKey, byKill) {
    this.state = 'roundEnd';
    this._timer = ROUND_END_DELAY;
    this._snapshotStats();
    if (winnerKey !== null) this.scores.set(winnerKey, (this.scores.get(winnerKey) || 0) + 1);
    const winnerId = !this.teamMode ? winnerKey : null;
    const winnerTeam = this.teamMode ? winnerKey : null;
    if (byKill && this._lastDeath) {
      this.emit('m:lastKill', { targetId: this._lastDeath.targetId, killerId: this._lastDeath.killerId });
    }
    this.emit('m:roundEnd', { round: this.round, winnerId, winnerTeam, scores: this._scoreList() });
    let top = 0;
    this.scores.forEach((v) => {
      if (v > top) top = v;
    });
    this._pendingFinal = top >= this.roundsToWin || this.round >= this.roundsToWin * 3;
  }

  _finishMatch() {
    this.state = 'matchEnd';
    this.world.castLock = false;
    let best = null;
    let bestV = 0;
    let tie = false;
    this.scores.forEach((v, k) => {
      if (v > bestV) {
        best = k;
        bestV = v;
        tie = false;
      } else if (v === bestV && v > 0) {
        tie = true;
      }
    });
    if (tie) best = null;
    // fewer than two participants left: the lone remaining one takes it
    if (best === null && !tie) {
      const ents = this._gather();
      if (ents.length === 1) best = this._key(ents[0]);
    }
    this.winnerId = !this.teamMode ? best : null;
    this.winnerTeam = this.teamMode ? best : null;
    this._snapshotStats();
    const stats = {};
    this._roster.forEach((_, id) => {
      const e = this.world.entities.get(id);
      stats[id] = e ? Object.assign({}, e.stats) : this._lastStats[id];
    });
    for (let i = 0; i < this._participants.length; i++) {
      const e = this.world.entities.get(this._participants[i]);
      if (e) e.frozen = false;
    }
    this.emit('m:matchEnd', {
      winnerId: this.winnerId, winnerTeam: this.winnerTeam, scores: this._scoreList(), stats,
    });
  }
}
