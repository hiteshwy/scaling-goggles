// Page-eval script for scripts/shot.mjs --eval-file: checks that input/gesture leave no listeners or DOM behind.
const { createGesture } = await import('/src/gesture/index.js');
const { createInput } = await import('/src/input/index.js');
const { Bus } = await import('/src/core/bus.js');
const add = EventTarget.prototype.addEventListener;
const rem = EventTarget.prototype.removeEventListener;
const log = [];
EventTarget.prototype.addEventListener = function (type, fn, o) {
  if (fn) log.push(['+', this, type, fn, typeof o === 'object' ? !!o.capture : !!o]);
  return add.call(this, type, fn, o);
};
EventTarget.prototype.removeEventListener = function (type, fn, o) {
  if (fn) log.push(['-', this, type, fn, typeof o === 'object' ? !!o.capture : !!o]);
  return rem.call(this, type, fn, o);
};
const bus = new Bus();
const layerG = document.createElement('div');
const layerT = document.createElement('div');
document.body.appendChild(layerG);
document.body.appendChild(layerT);
const canvas = document.createElement('canvas');
document.body.appendChild(canvas);
const settings = { sensitivity: 1, leftHanded: false, haptics: false };
const before = bus.listenerCount();
for (let i = 0; i < 4; i++) {
  const g = createGesture({ layer: layerG, bus });
  const inp = createInput({ canvas, layer: layerT, bus, settings, gesture: g });
  for (let k = 0; k < 5; k++) { inp.setEnabled(true); inp.update(0.016); inp.setEnabled(false); }
  g.begin(); g.addPoint(10, 10); g.addPoint(60, 60); g.end();
  inp.dispose();
  g.dispose();
}
EventTarget.prototype.addEventListener = add;
EventTarget.prototype.removeEventListener = rem;
const net = new Map();
for (const [op, t, type, fn, c] of log) {
  let m = net.get(t);
  if (!m) { m = []; net.set(t, m); }
  const idx = m.findIndex((e) => e.type === type && e.fn === fn && e.c === c);
  if (op === '+') { if (idx < 0) m.push({ type, fn, c }); } else if (idx >= 0) m.splice(idx, 1);
}
let leaked = 0;
for (const [t, m] of net) if (t.isConnected !== false) leaked += m.length;
return JSON.stringify({ leaked, busListeners: bus.listenerCount() - before, layerGChildren: layerG.children.length, layerTChildren: layerT.children.length, events: log.length });
