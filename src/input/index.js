// Unified input: keyboard + pointer-lock mouse look (PC) and virtual joystick / touch look / Cast / Jump (mobile).
// Drawing runes: PC drives a virtual cursor with mouse movement while a draw button is held; touch draws with a finger
// after pressing Cast. All listeners are registered once and tracked, so dispose() removes every one of them.
import { PITCH_LIMIT } from '../shared/constants.js';

const TAU = Math.PI * 2;
const MOUSE_LOOK = 0.0022;          // rad per px at sensitivity 1
const TOUCH_LOOK = 0.0052;
const DRAW_LOOK_SCALE = 0.25;       // touch look while drawing
const CAST_GRACE_MS = 350;          // after the last finger lift, cast
const IDLE_CANCEL_MS = 2500;        // draw mode without ink
const HOLD_MS = 260;                // cast button press longer than this is a "hold-draw"
const EMULATED_MOUSE_MS = 800;      // ignore compat mouse events after a touch

const SHORT_RESULT = { runeId: null, score: 0, ok: false, reason: 'short', top3: [], length: 0 };

function isEditable(t) {
  if (!t || !t.tagName) return false;
  const n = t.tagName;
  return n === 'INPUT' || n === 'TEXTAREA' || n === 'SELECT' || t.isContentEditable === true;
}

function svg(html, cls) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 64 64');
  s.setAttribute('class', cls);
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = html;
  return s;
}

export function createInput({ canvas, layer, bus, settings, gesture }) {
  const state = { mx: 0, mz: 0, jump: false, yaw: 0, pitch: 0, drawing: false };
  const subs = [];
  const bound = [];
  const keys = { fwd: false, back: false, left: false, right: false, space: false };

  let enabled = false;
  let disposed = false;
  let touchMode = false;
  let lastTouchAt = -1e9;
  let firstDone = false;

  // PC
  let locked = false;
  let intentionalUnlock = false;
  let lockFailures = 0;
  let dragging = false;
  let lastPauseAt = -1e9;
  let tabDown = false;
  let drawSrc = '';               // '', 'mouse', 'key', 'touch'
  let drawBtn = -1;
  let curX = 0;
  let curY = 0;

  // touch
  let joyId = -1;
  let joyBX = 0;
  let joyBY = 0;
  let joyX = 0;
  let joyY = 0;
  let lookId = -1;
  let lookX = 0;
  let lookY = 0;
  let inkId = -1;
  let castId = -1;
  let castDownAt = 0;
  let castStartedDraw = false;
  let castSwallow = false;
  let jumpId = -1;
  let castAt = 0;                 // scheduled cast time (ms) or 0
  let lastActivity = 0;
  let stickX = 0;
  let stickY = 0;

  const now = () => performance.now();

  function on(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    bound.push({ target, type, fn, opts });
  }

  function off(target, type, fn) {
    for (let i = bound.length - 1; i >= 0; i--) {
      const b = bound[i];
      if (b.target === target && b.type === type && b.fn === fn) {
        target.removeEventListener(type, fn, b.opts);
        bound.splice(i, 1);
      }
    }
  }

  // ------------------------------------------------------------------ touch DOM

  const root = document.createElement('div');
  root.className = 'rd-touch';
  root.style.display = 'none';
  const hint = document.createElement('div');
  hint.className = 'rd-joy-hint';
  const joyBase = document.createElement('div');
  joyBase.className = 'rd-joy-base';
  const joyKnob = document.createElement('div');
  joyKnob.className = 'rd-joy-knob';
  joyBase.appendChild(joyKnob);
  const castBtn = document.createElement('button');
  castBtn.className = 'rd-btn rd-cast';
  castBtn.type = 'button';
  castBtn.setAttribute('aria-label', 'Cast');
  castBtn.appendChild(svg('<circle cx="32" cy="32" r="17" fill="none" stroke="currentColor" stroke-width="3.4"/><path d="M32 9v10M32 45v10M9 32h10M45 32h10" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"/><circle cx="32" cy="32" r="4.5" fill="currentColor"/>', 'rd-ico'));
  const castLabel = document.createElement('span');
  castLabel.className = 'rd-label';
  castLabel.textContent = 'CAST';
  castBtn.appendChild(castLabel);
  const jumpBtn = document.createElement('button');
  jumpBtn.className = 'rd-btn rd-jump';
  jumpBtn.type = 'button';
  jumpBtn.setAttribute('aria-label', 'Jump');
  jumpBtn.appendChild(svg('<path d="M16 38l16-16 16 16" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 50h24" stroke="currentColor" stroke-width="4" stroke-linecap="round" opacity=".6"/>', 'rd-ico'));

  root.appendChild(joyBase);
  root.appendChild(castBtn);
  root.appendChild(jumpBtn);
  root.appendChild(hint);
  layer.appendChild(root);

  function applyHanded() {
    root.classList.toggle('lefty', !!settings.leftHanded);
  }
  applyHanded();

  function showTouchUi() {
    root.style.display = enabled && touchMode ? 'block' : 'none';
  }

  function setTouchMode(v) {
    if (touchMode === v) return;
    touchMode = v;
    showTouchUi();
  }

  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const fine = typeof matchMedia === 'function' && matchMedia('(any-pointer: fine)').matches;
  touchMode = coarse || (!fine && navigator.maxTouchPoints > 0);

  // ------------------------------------------------------------------ helpers

  function buzz(pattern) {
    if (!settings.haptics || !touchMode || !navigator.vibrate) return;
    try { navigator.vibrate(pattern); } catch (e) { /* unsupported */ }
  }

  function clampPitch() {
    if (state.pitch > PITCH_LIMIT) state.pitch = PITCH_LIMIT;
    else if (state.pitch < -PITCH_LIMIT) state.pitch = -PITCH_LIMIT;
  }

  function look(dx, dy, k) {
    const s = settings.sensitivity || 1;
    state.yaw -= dx * k * s;
    state.pitch -= dy * k * s;
    clampPitch();
  }

  function startDraw(src, btn) {
    if (state.drawing || !enabled) return;
    state.drawing = true;
    drawSrc = src;
    drawBtn = btn;
    castAt = 0;
    lastActivity = now();
    curX = window.innerWidth / 2;
    curY = window.innerHeight / 2;
    gesture.begin();
    if (src !== 'touch' && gesture.setCursor) gesture.setCursor(curX, curY);
    root.classList.add('drawing');
    castLabel.textContent = 'DRAW';
    buzz(12);
    bus.emit('input:drawStart', { source: src });
  }

  function finishDraw(cancelled) {
    if (!state.drawing) return;
    state.drawing = false;
    drawSrc = '';
    drawBtn = -1;
    castAt = 0;
    inkId = -1;
    root.classList.remove('drawing');
    castLabel.textContent = 'CAST';
    let result;
    if (cancelled) {
      gesture.cancel();
      result = Object.assign({}, SHORT_RESULT);
    } else {
      result = gesture.end();
      buzz(result && result.ok ? [10, 30, 16] : 22);
    }
    bus.emit('input:drawEnd', { result, cancelled: !!cancelled });
  }

  function releaseTouches() {
    joyId = -1; lookId = -1; inkId = -1; castId = -1; jumpId = -1;
    castStartedDraw = false; castSwallow = false;
    joyBase.classList.remove('on');
    joyKnob.style.transform = 'translate3d(0,0,0)';
    castBtn.classList.remove('pressed');
    jumpBtn.classList.remove('pressed');
    stickX = 0; stickY = 0;
  }


  function releaseKeys() {
    keys.fwd = keys.back = keys.left = keys.right = keys.space = false;
    state.mx = 0;
    state.mz = 0;
    state.jump = false;
    if (tabDown) { tabDown = false; bus.emit('input:scoreboard', { down: false }); }
  }

  function pause() {
    const t = now();
    if (t - lastPauseAt < 400) return;
    lastPauseAt = t;
    bus.emit('input:pause', {});
  }

  function requestLock() {
    if (locked || !canvas.requestPointerLock || lockFailures >= 2) return;
    try {
      const p = canvas.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(() => { lockFailures++; });
    } catch (e) { lockFailures++; }
  }

  function exitLock() {
    if (document.pointerLockElement === canvas) {
      intentionalUnlock = true;
      try { document.exitPointerLock(); } catch (e) { /* ignore */ }
    }
  }

  // ------------------------------------------------------------------ first gesture

  function firstGesture() {
    if (firstDone) return;
    firstDone = true;
    off(window, 'pointerdown', firstGesture);
    off(window, 'keydown', firstGesture);
    off(window, 'touchstart', firstGesture);
    bus.emit('input:firstGesture', {});
  }
  on(window, 'pointerdown', firstGesture, true);
  on(window, 'keydown', firstGesture, true);
  on(window, 'touchstart', firstGesture, { capture: true, passive: true });

  // ------------------------------------------------------------------ keyboard

  function setKey(code, down) {
    switch (code) {
      case 'KeyW': case 'ArrowUp': keys.fwd = down; return true;
      case 'KeyS': case 'ArrowDown': keys.back = down; return true;
      case 'KeyA': case 'ArrowLeft': keys.left = down; return true;
      case 'KeyD': case 'ArrowRight': keys.right = down; return true;
      case 'Space': keys.space = down; return true;
      default: return false;
    }
  }

  on(window, 'keydown', (e) => {
    if (isEditable(e.target)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const c = e.code;
    if (c === 'KeyB' && !e.repeat) { bus.emit('input:grimoire', {}); return; }
    if (c === 'KeyF' && !e.repeat) { bus.emit('input:fullscreen', {}); return; }
    if (!enabled) return;
    if (c === 'Escape') { if (!locked) pause(); return; }
    if (c === 'Tab') {
      e.preventDefault();
      if (!e.repeat && !tabDown) { tabDown = true; bus.emit('input:scoreboard', { down: true }); }
      return;
    }
    if (c === 'KeyQ') {
      if (!e.repeat) { setTouchMode(false); startDraw('key', -1); }
      return;
    }
    if (setKey(c, true)) e.preventDefault();
  });

  on(window, 'keyup', (e) => {
    const c = e.code;
    if (c === 'Tab') {
      if (tabDown) { tabDown = false; bus.emit('input:scoreboard', { down: false }); }
      if (enabled) e.preventDefault();
      return;
    }
    if (c === 'KeyQ') { if (drawSrc === 'key') finishDraw(false); return; }
    setKey(c, false);
  });

  function blurAll() {
    releaseKeys();
    dragging = false;
    if (state.drawing) finishDraw(true);
    releaseTouches();
  }
  on(window, 'blur', blurAll);
  on(document, 'visibilitychange', () => { if (document.hidden) blurAll(); });

  // ------------------------------------------------------------------ mouse

  const recentTouch = () => now() - lastTouchAt < EMULATED_MOUSE_MS;

  on(canvas, 'mousedown', (e) => {
    if (!enabled || recentTouch()) return;
    setTouchMode(false);
    e.preventDefault();
    canvas.focus({ preventScroll: true });
    if (e.button === 2) { startDraw('mouse', 2); return; }
    if (e.button !== 0) return;
    if (locked) { startDraw('mouse', 0); return; }
    dragging = true;
    requestLock();
  });

  on(window, 'mouseup', (e) => {
    if (e.button === 0) dragging = false;
    if (drawSrc === 'mouse' && e.button === drawBtn) finishDraw(false);
  });

  on(window, 'mousemove', (e) => {
    if (!enabled || recentTouch()) return;
    let dx = e.movementX || 0;
    let dy = e.movementY || 0;
    if (dx > 200) dx = 200; else if (dx < -200) dx = -200;
    if (dy > 200) dy = 200; else if (dy < -200) dy = -200;
    if (state.drawing && drawSrc !== 'touch') {
      const g = Math.min(2, Math.max(0.5, settings.sensitivity || 1)) * 1.35;
      curX = Math.min(window.innerWidth, Math.max(0, curX + dx * g));
      curY = Math.min(window.innerHeight, Math.max(0, curY + dy * g));
      gesture.addPoint(curX, curY);
      lastActivity = now();
      return;
    }
    if (locked || dragging) look(dx, dy, MOUSE_LOOK);
  });

  on(window, 'contextmenu', (e) => {
    if (enabled || e.target === canvas) e.preventDefault();
  });

  on(document, 'pointerlockchange', () => {
    const was = locked;
    locked = document.pointerLockElement === canvas;
    if (locked) { lockFailures = 0; dragging = false; }
    if (was && !locked) {
      const wasIntentional = intentionalUnlock;
      intentionalUnlock = false;
      if (state.drawing && drawSrc === 'mouse') finishDraw(true);
      if (enabled && !wasIntentional) pause();
    }
  });
  on(document, 'pointerlockerror', () => { lockFailures++; });

  // ------------------------------------------------------------------ touch

  function inMoveZone(x, y) {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const fx = settings.leftHanded ? (W - x) / W : x / W;
    return fx < 0.42 && y > H * 0.45;
  }

  function startJoy(t) {
    joyId = t.identifier;
    joyBX = joyX = t.clientX;
    joyBY = joyY = t.clientY;
    stickX = 0;
    stickY = 0;
    joyBase.style.transform = 'translate3d(' + joyBX + 'px,' + joyBY + 'px,0)';
    joyKnob.style.transform = 'translate3d(0,0,0)';
    joyBase.classList.add('on');
  }

  function moveJoy(t) {
    const R = joyBase.offsetWidth * 0.5 || 56;
    let dx = t.clientX - joyBX;
    let dy = t.clientY - joyBY;
    const d = Math.hypot(dx, dy);
    if (d > R) { dx = dx / d * R; dy = dy / d * R; }
    joyKnob.style.transform = 'translate3d(' + dx + 'px,' + dy + 'px,0)';
    stickX = dx / R;
    stickY = dy / R;
  }

  function endJoy() {
    joyId = -1;
    stickX = 0;
    stickY = 0;
    joyBase.classList.remove('on');
    joyKnob.style.transform = 'translate3d(0,0,0)';
  }

  on(canvas, 'touchstart', (e) => {
    if (!enabled) return;
    lastTouchAt = now();
    setTouchMode(true);
    e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (state.drawing) {
        if (inkId < 0) {
          inkId = t.identifier;
          castAt = 0;
          gesture.addPoint(t.clientX, t.clientY);
          lastActivity = now();
        }
        continue;
      }
      if (joyId < 0 && inMoveZone(t.clientX, t.clientY)) startJoy(t);
      else if (lookId < 0) { lookId = t.identifier; lookX = t.clientX; lookY = t.clientY; }
    }
  }, { passive: false });

  on(canvas, 'touchmove', (e) => {
    if (!enabled) return;
    e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      const id = t.identifier;
      if (id === joyId) moveJoy(t);
      else if (id === lookId) {
        look(t.clientX - lookX, t.clientY - lookY, TOUCH_LOOK * (state.drawing ? DRAW_LOOK_SCALE : 1));
        lookX = t.clientX;
        lookY = t.clientY;
      } else if (id === inkId) {
        gesture.addPoint(t.clientX, t.clientY);
        lastActivity = now();
      }
    }
  }, { passive: false });

  function touchEnd(e) {
    lastTouchAt = now();
    if (enabled) e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const id = e.changedTouches[i].identifier;
      if (id === joyId) endJoy();
      else if (id === lookId) lookId = -1;
      else if (id === inkId) {
        inkId = -1;
        gesture.penUp();
        lastActivity = now();
        if (castId < 0) castAt = now() + CAST_GRACE_MS;
      }
    }
  }
  on(canvas, 'touchend', touchEnd, { passive: false });
  on(canvas, 'touchcancel', touchEnd, { passive: false });

  // Cast button
  on(castBtn, 'touchstart', (e) => {
    e.preventDefault();
    e.stopPropagation();
    lastTouchAt = now();
    if (!enabled || castId >= 0) return;
    const t = e.changedTouches[0];
    castId = t.identifier;
    castDownAt = now();
    castBtn.classList.add('pressed');
    if (!state.drawing) {
      startDraw('touch', -1);
      castStartedDraw = true;
    } else {
      castSwallow = true;
      finishDraw(false);
    }
  }, { passive: false });

  function castRelease(e) {
    e.preventDefault();
    e.stopPropagation();
    lastTouchAt = now();
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier !== castId) continue;
      castId = -1;
      castBtn.classList.remove('pressed');
      if (!castSwallow && castStartedDraw && state.drawing && now() - castDownAt > HOLD_MS) finishDraw(false);
      castStartedDraw = false;
      castSwallow = false;
    }
  }
  on(castBtn, 'touchend', castRelease, { passive: false });
  on(castBtn, 'touchcancel', castRelease, { passive: false });

  // Jump button
  on(jumpBtn, 'touchstart', (e) => {
    e.preventDefault();
    e.stopPropagation();
    lastTouchAt = now();
    if (!enabled) return;
    jumpId = e.changedTouches[0].identifier;
    jumpBtn.classList.add('pressed');
  }, { passive: false });
  function jumpRelease(e) {
    e.preventDefault();
    e.stopPropagation();
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === jumpId) { jumpId = -1; jumpBtn.classList.remove('pressed'); }
    }
  }
  on(jumpBtn, 'touchend', jumpRelease, { passive: false });
  on(jumpBtn, 'touchcancel', jumpRelease, { passive: false });

  // no scroll / zoom / double-tap zoom / context menu on the game layers
  function blockIfGame(e) {
    const t = e.target;
    if (t === canvas || layer.contains(t)) e.preventDefault();
  }
  on(document, 'touchmove', blockIfGame, { passive: false });
  on(document, 'gesturestart', (e) => e.preventDefault(), { passive: false });
  on(document, 'gesturechange', (e) => e.preventDefault(), { passive: false });
  on(layer, 'contextmenu', (e) => e.preventDefault());

  subs.push(bus.on('settings:changed', (p) => { if (p && p.key === 'leftHanded') applyHanded(); }));

  // ------------------------------------------------------------------ public API

  function setEnabled(v) {
    v = !!v;
    if (v === enabled) return;
    enabled = v;
    if (!v) {
      if (state.drawing) finishDraw(true);
      releaseKeys();
      releaseTouches();
      dragging = false;
      exitLock();
      state.mx = 0;
      state.mz = 0;
      state.jump = false;
    }
    showTouchUi();
  }

  function setLook(yaw, pitch) {
    state.yaw = yaw;
    state.pitch = pitch;
    clampPitch();
  }

  function update() {
    if (!enabled) {
      state.mx = 0;
      state.mz = 0;
      state.jump = false;
      return;
    }
    let mx = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    let mz = (keys.fwd ? 1 : 0) - (keys.back ? 1 : 0);
    if (mx !== 0 && mz !== 0) { mx *= 0.7071; mz *= 0.7071; }
    if (joyId >= 0) {
      const m = Math.hypot(stickX, stickY);
      if (m > 0.12) {
        const k = Math.min(1, (m - 0.12) / 0.78) / m;
        mx = stickX * k;
        mz = -stickY * k;
      } else {
        mx = 0;
        mz = 0;
      }
    }
    state.mx = mx;
    state.mz = mz;
    state.jump = keys.space || jumpId >= 0;
    if (state.yaw > TAU || state.yaw < -TAU) state.yaw %= TAU;

    if (state.drawing && drawSrc === 'touch') {
      const t = now();
      if (castAt > 0 && t >= castAt && inkId < 0) {
        finishDraw(false);
      } else if (castAt === 0 && inkId < 0 && castId < 0 && !gesture.hasInk && t - lastActivity > IDLE_CANCEL_MS) {
        finishDraw(true);
      }
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    enabled = false;
    if (state.drawing) finishDraw(true);
    exitLock();
    for (let i = bound.length - 1; i >= 0; i--) {
      const b = bound[i];
      b.target.removeEventListener(b.type, b.fn, b.opts);
    }
    bound.length = 0;
    for (let i = 0; i < subs.length; i++) subs[i]();
    subs.length = 0;
    if (root.parentNode) root.parentNode.removeChild(root);
  }

  return {
    state,
    setEnabled,
    setLook,
    update,
    dispose,
    get isTouch() { return touchMode; },
    get enabled() { return enabled; },
  };
}
