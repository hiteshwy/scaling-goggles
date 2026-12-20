// scratch debug: print corner angles for a clean Z
import { analyze } from '../src/gesture/recognizer.js';
const z = [[[100, 100], [300, 100], [100, 300], [300, 300]]].map((s) => s.map(([x, y]) => ({ x, y })));
const a = analyze(z, { screen: 720 });
console.log(a.feat, a.ranked.slice(0, 3));
