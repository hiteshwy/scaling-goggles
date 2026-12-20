// Global event bus. All cross-module communication goes through here (see docs/CONTRACT.md for event names).
// emit() does not allocate; listeners must not keep the payload object unless documented.

export class Bus {
  constructor() {
    this._map = new Map();
  }

  /** Subscribe. Returns an unsubscribe function. */
  on(type, fn) {
    let list = this._map.get(type);
    if (!list) { list = []; this._map.set(type, list); }
    list.push(fn);
    return () => this.off(type, fn);
  }

  off(type, fn) {
    const list = this._map.get(type);
    if (!list) return;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }

  emit(type, payload) {
    const list = this._map.get(type);
    if (!list || list.length === 0) return;
    // Iterate a stable length so listeners added during emit run next time.
    for (let i = 0, n = list.length; i < n; i++) {
      const fn = list[i];
      if (fn) fn(payload, type);
    }
  }

  /** A scope collects subscriptions so a mode/screen can drop all of them with one dispose(). */
  scope() {
    const bus = this;
    const offs = [];
    return {
      on(type, fn) { const off = bus.on(type, fn); offs.push(off); return off; },
      emit(type, payload) { bus.emit(type, payload); },
      dispose() { for (let i = 0; i < offs.length; i++) offs[i](); offs.length = 0; },
    };
  }

  listenerCount() {
    let n = 0;
    for (const list of this._map.values()) n += list.length;
    return n;
  }
}

export const bus = new Bus();
