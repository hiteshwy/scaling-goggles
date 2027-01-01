// Persistent settings + progress. localStorage with try/catch and an in-memory fallback.
import { bus } from './bus.js';

const KEY = 'runeduel.v1';

export const DEFAULT_SETTINGS = {
  sensitivity: 1.0,     // 0.2 .. 3
  fov: 80,              // 60 .. 110 (vertical degrees)
  master: 0.8,          // 0 .. 1
  music: 0.5,
  sfx: 0.85,
  muted: false,
  quality: 'auto',      // 'auto' | 'low' | 'medium' | 'high'
  showFps: false,
  leftHanded: false,
  haptics: true,
  name: 'Apprentice',
  serverUrl: '',        // empty = same origin
};

const DEFAULT_PROGRESS = {
  tutorialDone: false,
  discovered: ['fireball', 'heal', 'shield'],
  stats: { matches: 0, wins: 0, casts: 0 },
};

let memory = null;

function load() {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) { /* storage blocked: fall back to memory */ }
  return memory;
}

function persist(data) {
  memory = data;
  try { window.localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* memory only */ }
}

const stored = load() || {};
export const settings = Object.assign({}, DEFAULT_SETTINGS, stored.settings || {});
const progress = Object.assign({}, DEFAULT_PROGRESS, stored.progress || {});
progress.discovered = Array.from(new Set([...DEFAULT_PROGRESS.discovered, ...(progress.discovered || [])]));
progress.stats = Object.assign({}, DEFAULT_PROGRESS.stats, progress.stats || {});

function flush() { persist({ settings, progress }); }

export const save = {
  settings,
  progress,

  /** Change a setting, persist, and announce `settings:changed` {key, value}. */
  setSetting(key, value) {
    if (settings[key] === value) return;
    settings[key] = value;
    flush();
    bus.emit('settings:changed', { key, value });
  },

  isDiscovered(spellId) { return progress.discovered.indexOf(spellId) >= 0; },

  /** Returns true when the spell was newly discovered (emits `progress:discovered` {spellId}). */
  discover(spellId) {
    if (progress.discovered.indexOf(spellId) >= 0) return false;
    progress.discovered.push(spellId);
    flush();
    bus.emit('progress:discovered', { spellId });
    return true;
  },

  setTutorialDone(done) { progress.tutorialDone = !!done; flush(); },

  addStats(delta) {
    for (const k in delta) progress.stats[k] = (progress.stats[k] || 0) + delta[k];
    flush();
  },

  resetProgress() {
    progress.tutorialDone = false;
    progress.discovered = DEFAULT_PROGRESS.discovered.slice();
    progress.stats = Object.assign({}, DEFAULT_PROGRESS.stats);
    flush();
    bus.emit('progress:reset', {});
  },
};
