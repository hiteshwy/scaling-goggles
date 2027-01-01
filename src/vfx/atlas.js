// Canvas-generated sprite atlas (4x4 tiles, greyscale shape in the red channel; colour comes from the particle).
// Tile index = col + row * 4, row 0 is the bottom row in UV space.
export const SPRITE = {
  SOFT: 0, STREAK: 1, SMOKE: 2, LEAF: 3, STAR: 4, SHARD: 5, RING: 6, FLAME: 7,
  BUBBLE: 8, SPARKLE: 9, HEX: 10, DOT: 11, CRESCENT: 12, DROP: 13,
};

const TILE = 128;

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function radial(ctx, cx, cy, r, stops) {
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  for (let i = 0; i < stops.length; i += 2) g.addColorStop(stops[i], 'rgba(255,255,255,' + stops[i + 1] + ')');
  return g;
}

const painters = [
  // 0 soft glow
  (c) => { c.fillStyle = radial(c, 64, 64, 62, [0, 1, 0.25, 0.55, 0.55, 0.16, 1, 0]); c.fillRect(0, 0, 128, 128); },
  // 1 streak: elongated along x for velocity-stretched sparks
  (c) => {
    c.save(); c.translate(64, 64); c.scale(1, 0.16);
    c.fillStyle = radial(c, 0, 0, 62, [0, 1, 0.35, 0.8, 1, 0]); c.fillRect(-64, -64 * 6, 128, 128 * 6);
    c.restore();
    c.save(); c.translate(64, 64); c.scale(0.5, 0.5);
    c.fillStyle = radial(c, 0, 0, 40, [0, 1, 1, 0]); c.fillRect(-64, -64, 128, 128); c.restore();
  },
  // 2 smoke puff: layered noise blobs
  (c) => {
    const r = rng(11);
    for (let i = 0; i < 14; i++) {
      const a = r() * 6.283, d = r() * 26, x = 64 + Math.cos(a) * d, y = 64 + Math.sin(a) * d, s = 22 + r() * 24;
      c.fillStyle = radial(c, x, y, s, [0, 0.32, 0.6, 0.16, 1, 0]); c.fillRect(0, 0, 128, 128);
    }
    const g = c.createRadialGradient(64, 64, 20, 64, 64, 64);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,1)');
    c.globalCompositeOperation = 'destination-out'; c.fillStyle = g; c.fillRect(0, 0, 128, 128);
    c.globalCompositeOperation = 'source-over';
  },
  // 3 leaf
  (c) => {
    c.save(); c.translate(64, 64); c.rotate(-0.5);
    c.beginPath(); c.moveTo(-46, 0); c.bezierCurveTo(-20, -34, 24, -34, 48, 0); c.bezierCurveTo(24, 30, -20, 30, -46, 0); c.closePath();
    const g = c.createLinearGradient(-46, 0, 48, 0); g.addColorStop(0, 'rgba(255,255,255,0.95)'); g.addColorStop(1, 'rgba(255,255,255,0.7)');
    c.fillStyle = g; c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.45)'; c.lineWidth = 3; c.beginPath(); c.moveTo(-44, 0); c.lineTo(40, 0); c.stroke();
    c.lineWidth = 2; for (let i = -2; i <= 2; i++) { if (!i) continue; c.beginPath(); c.moveTo(i * 12, 0); c.lineTo(i * 12 + 14, -18 * Math.sign(i)); c.stroke(); }
    c.restore();
  },
  // 4 five-point star
  (c) => {
    c.fillStyle = radial(c, 64, 64, 60, [0, 0.5, 1, 0]); c.fillRect(0, 0, 128, 128);
    c.beginPath();
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 20 : 50; c.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r); }
    c.closePath(); c.fillStyle = 'rgba(255,255,255,0.95)'; c.fill();
  },
  // 5 shard (angular crystal)
  (c) => {
    c.beginPath(); c.moveTo(64, 8); c.lineTo(92, 56); c.lineTo(76, 120); c.lineTo(48, 100); c.lineTo(38, 52); c.closePath();
    const g = c.createLinearGradient(38, 0, 92, 128); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0.45)');
    c.fillStyle = g; c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.35)'; c.lineWidth = 3; c.beginPath(); c.moveTo(64, 8); c.lineTo(62, 110); c.moveTo(38, 52); c.lineTo(92, 56); c.stroke();
  },
  // 6 soft ring
  (c) => { c.fillStyle = radial(c, 64, 64, 62, [0, 0, 0.66, 0, 0.8, 1, 0.9, 0.4, 1, 0]); c.fillRect(0, 0, 128, 128); },
  // 7 flame teardrop (tip up)
  (c) => {
    c.save(); c.translate(64, 78); c.scale(0.62, 1);
    c.fillStyle = radial(c, 0, 0, 60, [0, 1, 0.4, 0.7, 0.8, 0.16, 1, 0]); c.fillRect(-100, -100, 200, 200); c.restore();
    c.save(); c.translate(64, 40); c.scale(0.28, 1);
    c.fillStyle = radial(c, 0, 0, 38, [0, 0.9, 1, 0]); c.fillRect(-100, -60, 200, 120); c.restore();
  },
  // 8 bubble
  (c) => {
    c.fillStyle = radial(c, 64, 64, 60, [0, 0.12, 0.7, 0.2, 0.9, 0.85, 1, 0]); c.fillRect(0, 0, 128, 128);
    c.fillStyle = radial(c, 44, 42, 14, [0, 1, 1, 0]); c.fillRect(0, 0, 128, 128);
  },
  // 9 four-point sparkle
  (c) => {
    c.fillStyle = radial(c, 64, 64, 30, [0, 1, 1, 0]); c.fillRect(0, 0, 128, 128);
    c.save(); c.translate(64, 64);
    for (let k = 0; k < 2; k++) {
      c.save(); c.rotate(k * Math.PI / 2);
      c.beginPath(); c.moveTo(-60, 0); c.quadraticCurveTo(0, -5, 60, 0); c.quadraticCurveTo(0, 5, -60, 0); c.fillStyle = 'rgba(255,255,255,0.9)'; c.fill();
      c.restore();
    }
    c.restore();
  },
  // 10 hexagon outline
  (c) => {
    c.beginPath(); for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; c.lineTo(64 + Math.cos(a) * 52, 64 + Math.sin(a) * 52); } c.closePath();
    c.fillStyle = 'rgba(255,255,255,0.22)'; c.fill();
    c.strokeStyle = 'rgba(255,255,255,1)'; c.lineWidth = 7; c.lineJoin = 'round'; c.stroke();
  },
  // 11 hard dot (confetti)
  (c) => { c.fillStyle = radial(c, 64, 64, 44, [0, 1, 0.8, 1, 1, 0]); c.fillRect(0, 0, 128, 128); },
  // 12 crescent (wind arc)
  (c) => {
    c.beginPath(); c.arc(64, 70, 50, Math.PI * 1.1, Math.PI * 1.9); c.arc(64, 90, 46, Math.PI * 1.88, Math.PI * 1.12, true); c.closePath();
    c.filter = 'blur(2px)'; c.fillStyle = 'rgba(255,255,255,0.95)'; c.fill(); c.filter = 'none';
  },
  // 13 droplet (round with soft tail up)
  (c) => {
    c.fillStyle = radial(c, 64, 80, 30, [0, 1, 0.8, 0.9, 1, 0]); c.fillRect(0, 0, 128, 128);
    c.save(); c.translate(64, 48); c.scale(0.35, 1); c.fillStyle = radial(c, 0, 0, 40, [0, 0.8, 1, 0]); c.fillRect(-64, -64, 128, 128); c.restore();
  },
];

/** Returns { texture, canvas }. Falls back to a solid soft disc if 2D canvas is unavailable. */
export function createAtlas(THREE) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = TILE * 4;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < painters.length; i++) {
    const col = i % 4, row = Math.floor(i / 4);
    ctx.save();
    ctx.beginPath(); ctx.rect(col * TILE, (3 - row) * TILE, TILE, TILE); ctx.clip();
    ctx.translate(col * TILE, (3 - row) * TILE);
    painters[i](ctx);
    ctx.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return { texture, canvas };
}
