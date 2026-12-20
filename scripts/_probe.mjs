import { World } from '../src/shared/world.js';
import { ARENA } from '../src/shared/arena.js';

const w = new World();
const t = ARENA.training;
const p = w.addEntity({ id: 'p', pos: t.player, yaw: 0 });
const list = [...t.dummies, t.turret, t.shieldDummy];
list.forEach((d, i) => {
  w.addEntity({ id: 'd' + i, kind: 'dummy', pos: d });
});
list.forEach((d, i) => console.log(JSON.stringify(d), 'LOS', w.lineOfSight('p', 'd' + i)));
console.log(JSON.stringify(ARENA.pillars || Object.keys(ARENA)));
const e = w.entities.get('d0');
console.log(Object.keys(e).join(','));
