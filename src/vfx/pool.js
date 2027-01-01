// Tiny pool of self-animating visuals. Items implement tick(dt) -> bool (false = finished) and hide().
export function createPool(create, size) {
  const items = [];
  const free = [];
  const active = [];
  for (let i = 0; i < size; i++) { const it = create(); items.push(it); free.push(it); }
  return {
    items, active,
    /** Returns a ready item; when the pool is exhausted the oldest active item is recycled. */
    acquire() {
      let it = free.pop();
      if (!it) {
        it = active.shift();
        if (!it) return null;
        it.hide();
      }
      active.push(it);
      return it;
    },
    release(it) {
      const i = active.indexOf(it);
      if (i < 0) return;
      active.splice(i, 1);
      it.hide();
      free.push(it);
    },
    update(dt) {
      for (let i = active.length - 1; i >= 0; i--) {
        const it = active[i];
        if (it.tick(dt) === false) {
          active.splice(i, 1);
          it.hide();
          free.push(it);
        }
      }
    },
    clear() {
      while (active.length) { const it = active.pop(); it.hide(); free.push(it); }
    },
  };
}
