// Material kit: uses gfx.mats factories when they are usable for the requested mesh type, otherwise
// falls back to self-contained materials so the models never depend on the GFX module.
import * as THREE from 'three';

const TAU = Math.PI * 2;

function canvasTexture(size, draw, { repeat = false, linear = true } = {}) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  draw(g, size);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 2;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = linear ? THREE.LinearFilter : THREE.NearestFilter;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function drawRunes(g, s) {
  const c = s / 2;
  g.clearRect(0, 0, s, s);
  g.lineCap = 'round';
  g.strokeStyle = '#fff';
  const ring = (r, w, a = 1) => { g.globalAlpha = a; g.lineWidth = w; g.beginPath(); g.arc(c, c, r, 0, TAU); g.stroke(); };
  ring(c * 0.97, s * 0.012, 0.9);
  ring(c * 0.9, s * 0.006, 0.7);
  ring(c * 0.62, s * 0.01, 0.85);
  ring(c * 0.55, s * 0.005, 0.6);
  // Rune glyph band between the outer rings.
  g.globalAlpha = 0.95;
  g.lineWidth = s * 0.008;
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * TAU, r0 = c * 0.66, r1 = c * 0.86;
    g.save();
    g.translate(c + Math.cos(a) * (r0 + r1) / 2, c + Math.sin(a) * (r0 + r1) / 2);
    g.rotate(a + Math.PI / 2);
    g.beginPath();
    const k = i % 4, h = (r1 - r0) * 0.45;
    if (k === 0) { g.moveTo(0, -h); g.lineTo(0, h); g.moveTo(-h * 0.5, -h * 0.2); g.lineTo(h * 0.5, h * 0.4); }
    else if (k === 1) { g.moveTo(-h * 0.5, -h); g.lineTo(h * 0.5, 0); g.lineTo(-h * 0.5, h); }
    else if (k === 2) { g.moveTo(-h * 0.5, h); g.lineTo(0, -h); g.lineTo(h * 0.5, h); g.moveTo(-h * 0.3, h * 0.2); g.lineTo(h * 0.3, h * 0.2); }
    else { g.moveTo(0, -h); g.lineTo(0, h); g.moveTo(-h * 0.5, 0); g.lineTo(h * 0.5, 0); }
    g.stroke();
    g.restore();
  }
  // Inner star.
  g.globalAlpha = 0.8;
  g.lineWidth = s * 0.007;
  g.beginPath();
  for (let i = 0; i <= 5; i++) {
    const a = ((i * 2) % 5) / 5 * TAU - Math.PI / 2;
    const x = c + Math.cos(a) * c * 0.5, y = c + Math.sin(a) * c * 0.5;
    if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
  }
  g.stroke();
  // Soft inner fill so the circle reads on dark ground.
  const grd = g.createRadialGradient(c, c, 0, c, c, c * 0.95);
  grd.addColorStop(0, 'rgba(255,255,255,0.30)');
  grd.addColorStop(0.6, 'rgba(255,255,255,0.10)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.globalAlpha = 1;
  g.fillStyle = grd;
  g.beginPath(); g.arc(c, c, c * 0.95, 0, TAU); g.fill();
}

function drawWater(g, s) {
  g.fillStyle = '#fff';
  g.fillRect(0, 0, s, s);
  g.lineCap = 'round';
  for (let i = 0; i < 70; i++) {
    const x = (Math.sin(i * 12.9898) * 43758.5453 % 1 + 1) % 1 * s, y = (Math.sin(i * 78.233) * 24634.6345 % 1 + 1) % 1 * s;
    const r = s * (0.02 + ((i * 37) % 11) / 11 * 0.05);
    g.strokeStyle = 'rgba(120,200,235,0.55)';
    g.lineWidth = s * 0.008;
    for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) { g.beginPath(); g.ellipse(x + ox, y + oy, r * 1.8, r, 0, 0, TAU); g.stroke(); }
  }
}

function drawLava(g, s) {
  g.fillStyle = '#5b1608';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 160; i++) {
    const x = (Math.sin(i * 12.9898) * 43758.5453 % 1 + 1) % 1 * s, y = (Math.sin(i * 78.233) * 24634.6345 % 1 + 1) % 1 * s;
    const r = s * (0.03 + ((i * 29) % 13) / 13 * 0.07);
    for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      gr.addColorStop(0, 'rgba(255,214,90,0.95)');
      gr.addColorStop(0.55, 'rgba(255,120,30,0.75)');
      gr.addColorStop(1, 'rgba(120,20,5,0)');
      g.fillStyle = gr;
      g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
    }
  }
  g.strokeStyle = 'rgba(255,230,140,0.55)';
  g.lineWidth = s * 0.006;
  for (let i = 0; i < 26; i++) {
    const x = (Math.sin(i * 5.17) * 9731.31 % 1 + 1) % 1 * s, y = (Math.sin(i * 3.91) * 4417.77 % 1 + 1) % 1 * s;
    g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + 30, y - 20, x + 50, y + 30, x + 90, y + 10); g.stroke();
  }
}

export function makeMaterialKit(mats) {
  const owned = [];
  const ownedTex = [];
  const time = { value: 0 };
  let ramp = null;
  const scrollers = [];
  const spinners = [];

  function gradientMap(steps = 3) {
    if (ramp) return ramp;
    const data = new Uint8Array([70, 135, 205, 255]);
    ramp = new THREE.DataTexture(data, data.length, 1, THREE.RedFormat);
    ramp.minFilter = ramp.magFilter = THREE.NearestFilter;
    ramp.generateMipmaps = false;
    ramp.needsUpdate = true;
    ownedTex.push(ramp);
    return ramp;
  }

  function fallbackToon(o = {}) {
    const m = new THREE.MeshToonMaterial({
      color: o.color === undefined ? 0xffffff : o.color,
      vertexColors: o.vertexColors !== false,
      gradientMap: gradientMap(),
      side: o.side === undefined ? THREE.FrontSide : o.side,
    });
    if (o.emissive !== undefined) { m.emissive = new THREE.Color(o.emissive); m.emissiveIntensity = o.emissiveIntensity || 1; }
    const rim = o.rimColor === undefined ? '#b9a0ff' : o.rimColor;
    const rimStrength = o.rimStrength === undefined ? 0.22 : o.rimStrength;
    const rimPower = o.rimPower === undefined ? 2.6 : o.rimPower;
    const swayMode = o.swayMode || 0; // 1 robe hem, 2 grass
    const sway = o.sway || 0;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTimeFB = time;
      sh.uniforms.uRimColor = { value: new THREE.Color(rim) };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTimeFB;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
        #if ${swayMode} == 1
          { float w = clamp((1.2 - transformed.y) / 1.0, 0.0, 1.0); w *= w;
            float ph = uTimeFB * 2.2 + transformed.x * 4.0 + transformed.z * 3.0;
            transformed.x += sin(ph) * ${(0.035 * sway).toFixed(4)} * w;
            transformed.z += cos(ph * 0.9) * ${(0.035 * sway).toFixed(4)} * w; }
        #elif ${swayMode} == 2
          { float w = clamp(transformed.y / 0.45, 0.0, 1.0); w *= w;
            #ifdef USE_INSTANCING
              vec2 ip = instanceMatrix[3].xz;
            #else
              vec2 ip = vec2(0.0);
            #endif
            transformed.x += sin(uTimeFB * 1.8 + ip.x * 0.7 + ip.y * 0.5) * 0.09 * w;
            transformed.z += cos(uTimeFB * 1.4 + ip.y * 0.6) * 0.06 * w; }
        #endif`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uRimColor;')
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          #if ${swayMode} == 2
            normal = normalize(mix(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz), 0.8));
          #endif`)
        .replace('#include <opaque_fragment>', `
          { float rim = pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), ${rimPower.toFixed(2)});
            outgoingLight += uRimColor * rim * ${rimStrength.toFixed(3)}; }
          #include <opaque_fragment>`);
    };
    m.customProgramCacheKey = () => 'mdl-toon-' + swayMode + '-' + sway + '-' + rimPower + '-' + rimStrength + '-' + rim;
    owned.push(m);
    return m;
  }

  function track(m) { owned.push(m); return m; }

  const kit = {
    owned,
    time,
    usesGfx: !!(mats && typeof mats.toon === 'function'),

    /** Vertex-coloured toon material. `needs` flags: skinned / instanced -> avoid ShaderMaterial results. */
    toon(o = {}, needs = {}) {
      if (mats && typeof mats.toon === 'function') {
        let m = null;
        try { m = mats.toon(Object.assign({ vertexColors: true, color: '#ffffff' }, o)); } catch (e) { m = null; }
        if (m && !(m.isShaderMaterial && (needs.skinned || needs.instanced))) return track(m);
        if (m) m.dispose();
      }
      return fallbackToon(o);
    },

    /** Emissive vertex-coloured material (HDR via vertex colours / colour multiplier). */
    glowVC(o = {}) {
      const m = new THREE.MeshBasicMaterial({
        vertexColors: o.vertexColors !== false, color: o.color === undefined ? 0xffffff : o.color, toneMapped: false,
        side: o.side === undefined ? THREE.FrontSide : o.side,
      });
      return track(m);
    },

    rune(o = {}) {
      if (mats && typeof mats.rune === 'function') {
        try { const m = mats.rune({ color: o.color, intensity: o.intensity || 2 }); if (m) return { material: track(m), fallback: false }; } catch (e) { /* use fallback */ }
      }
      if (!kit._runeTex) { kit._runeTex = canvasTexture(512, drawRunes); ownedTex.push(kit._runeTex); }
      const m = new THREE.MeshBasicMaterial({
        map: kit._runeTex, color: new THREE.Color(o.color).multiplyScalar(Math.min(o.intensity || 1.4, 1.5)), transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      });
      return { material: track(m), fallback: true };
    },

    water(o = {}) {
      if (mats && typeof mats.water === 'function') {
        try { const m = mats.water({ color: o.color, color2: o.color2 }); if (m) return track(m); } catch (e) { /* fallback */ }
      }
      const tex = canvasTexture(256, drawWater, { repeat: true });
      tex.repeat.set(2.2, 2.2);
      ownedTex.push(tex);
      const m = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(o.color || '#3fb4d4'), transparent: true, opacity: 0.82, depthWrite: false, toneMapped: false });
      scrollers.push({ tex, sx: 0.012, sy: 0.007 });
      return track(m);
    },

    lava(o = {}) {
      if (mats && typeof mats.lava === 'function') {
        try { const m = mats.lava({ color: o.color, color2: o.color2 }); if (m) return track(m); } catch (e) { /* fallback */ }
      }
      const tex = canvasTexture(256, drawLava, { repeat: true });
      tex.repeat.set(1.6, 1.6);
      ownedTex.push(tex);
      const m = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.5, 1.2, 1.0), toneMapped: false });
      scrollers.push({ tex, sx: 0.02, sy: -0.013 });
      return track(m);
    },

    foliage(o = {}) {
      if (mats && typeof mats.foliage === 'function') {
        try {
          const m = mats.foliage({ color: o.color, color2: o.color2 });
          if (m && !m.isShaderMaterial) return track(m);
          if (m && m.isShaderMaterial && m.defines && m.defines.USE_INSTANCING !== undefined) return track(m);
          if (m && m.isShaderMaterial) return track(m); // foliage is built for instancing by contract
        } catch (e) { /* fallback */ }
      }
      return fallbackToon({ swayMode: 2, sway: 1, rimStrength: 0.12, side: THREE.DoubleSide });
    },

    clothToon(o = {}) {
      return kit.toon(Object.assign({ swayMode: 1 }, o));
    },

    addSpinner(mesh, speed) { spinners.push({ mesh, speed }); },

    update(t) {
      time.value = t;
      for (let i = 0; i < scrollers.length; i++) {
        const s = scrollers[i];
        s.tex.offset.x = (t * s.sx) % 1;
        s.tex.offset.y = (t * s.sy) % 1;
      }
      for (let i = 0; i < spinners.length; i++) spinners[i].mesh.rotation.z = t * spinners[i].speed;
    },

    dispose() {
      for (const m of owned) m.dispose();
      for (const t of ownedTex) t.dispose();
      owned.length = 0; ownedTex.length = 0; scrollers.length = 0; spinners.length = 0;
    },
  };
  return kit;
}
}{swayMode} == 2
            normal = normalize(mix(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz), 0.8));
          #endif`)
        .replace('#include <opaque_fragment>', `
          { float rim = pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), ${rimPower.toFixed(2)});
            outgoingLight += uRimColor * rim * ${rimStrength.toFixed(3)}; }
          #include <opaque_fragment>`);
    };
    m.customProgramCacheKey = () => 'mdl-toon-' + swayMode + '-' + sway + '-' + rimPower + '-' + rimStrength + '-' + rim;
    owned.push(m);
    return m;
  }

  function track(m) { owned.push(m); return m; }

  const kit = {
    owned,
    time,
    usesGfx: !!(mats && typeof mats.toon === 'function'),

    /** Vertex-coloured toon material. `needs` flags: skinned / instanced -> avoid ShaderMaterial results. */
    toon(o = {}, needs = {}) {
      if (mats && typeof mats.toon === 'function') {
        let m = null;
        try { m = mats.toon(Object.assign({ vertexColors: true, color: '#ffffff' }, o)); } catch (e) { m = null; }
        if (m && !(m.isShaderMaterial && (needs.skinned || needs.instanced))) return track(m);
        if (m) m.dispose();
      }
      return fallbackToon(o);
    },

    /** Emissive vertex-coloured material (HDR via vertex colours / colour multiplier). */
    glowVC(o = {}) {
      const m = new THREE.MeshBasicMaterial({
        vertexColors: o.vertexColors !== false, color: o.color === undefined ? 0xffffff : o.color, toneMapped: false,
        side: o.side === undefined ? THREE.FrontSide : o.side,
      });
      return track(m);
    },

    rune(o = {}) {
      if (mats && typeof mats.rune === 'function') {
        try { const m = mats.rune({ color: o.color, intensity: o.intensity || 2 }); if (m) return { material: track(m), fallback: false }; } catch (e) { /* use fallback */ }
      }
      if (!kit._runeTex) { kit._runeTex = canvasTexture(512, drawRunes); ownedTex.push(kit._runeTex); }
      const m = new THREE.MeshBasicMaterial({
        map: kit._runeTex, color: new THREE.Color(o.color).multiplyScalar(Math.min(o.intensity || 1.4, 1.5)), transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      });
      return { material: track(m), fallback: true };
    },

    water(o = {}) {
      if (mats && typeof mats.water === 'function') {
        try { const m = mats.water({ color: o.color, color2: o.color2 }); if (m) return track(m); } catch (e) { /* fallback */ }
      }
      const tex = canvasTexture(256, drawWater, { repeat: true });
      tex.repeat.set(2.2, 2.2);
      ownedTex.push(tex);
      const m = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(o.color || '#3fb4d4'), transparent: true, opacity: 0.82, depthWrite: false, toneMapped: false });
      scrollers.push({ tex, sx: 0.012, sy: 0.007 });
      return track(m);
    },

    lava(o = {}) {
      if (mats && typeof mats.lava === 'function') {
        try { const m = mats.lava({ color: o.color, color2: o.color2 }); if (m) return track(m); } catch (e) { /* fallback */ }
      }
      const tex = canvasTexture(256, drawLava, { repeat: true });
      tex.repeat.set(1.6, 1.6);
      ownedTex.push(tex);
      const m = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.5, 1.2, 1.0), toneMapped: false });
      scrollers.push({ tex, sx: 0.02, sy: -0.013 });
      return track(m);
    },

    foliage(o = {}) {
      if (mats && typeof mats.foliage === 'function') {
        try {
          const m = mats.foliage({ color: o.color, color2: o.color2 });
          if (m && !m.isShaderMaterial) return track(m);
          if (m && m.isShaderMaterial && m.defines && m.defines.USE_INSTANCING !== undefined) return track(m);
          if (m && m.isShaderMaterial) return track(m); // foliage is built for instancing by contract
        } catch (e) { /* fallback */ }
      }
      return fallbackToon({ swayMode: 2, sway: 1, rimStrength: 0.12, side: THREE.DoubleSide });
    },

    clothToon(o = {}) {
      return kit.toon(Object.assign({ swayMode: 1 }, o));
    },

    addSpinner(mesh, speed) { spinners.push({ mesh, speed }); },

    update(t) {
      time.value = t;
      for (let i = 0; i < scrollers.length; i++) {
        const s = scrollers[i];
        s.tex.offset.x = (t * s.sx) % 1;
        s.tex.offset.y = (t * s.sy) % 1;
      }
      for (let i = 0; i < spinners.length; i++) spinners[i].mesh.rotation.z = t * spinners[i].speed;
    },

    dispose() {
      for (const m of owned) m.dispose();
      for (const t of ownedTex) t.dispose();
      owned.length = 0; ownedTex.length = 0; scrollers.length = 0; spinners.length = 0;
    },
  };
  return kit;
}
