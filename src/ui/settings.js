// Settings screen: every control reads from and writes through save.setSetting.
import { h, btn, framedPanel, segmented, toggle, slider, makeScope } from './dom.js';

export function createSettings(ctx) {
  const { save, settings, ui, bus } = ctx;
  const sc = makeScope(bus);
  const el = h('div', 'screen s-settings');
  const f = framedPanel('wide', 'Settings', () => ui.closeOverlay());
  const set = (k) => (v) => save.setSetting(k, v);
  const pct = (v) => Math.round(v * 100) + '%';
  const controls = {};

  controls.sensitivity = slider('Look sensitivity', 0.2, 3, 0.05, settings.sensitivity, (v) => v.toFixed(2) + '×', set('sensitivity'));
  controls.fov = slider('Field of view', 60, 110, 1, settings.fov, (v) => v + '°', set('fov'));
  controls.master = slider('Master volume', 0, 1, 0.01, settings.master, pct, set('master'));
  controls.music = slider('Music', 0, 1, 0.01, settings.music, pct, set('music'));
  controls.sfx = slider('Effects', 0, 1, 0.01, settings.sfx, pct, set('sfx'));
  controls.muted = toggle('Mute all sound', settings.muted, set('muted'));
  controls.showFps = toggle('Show FPS counter', settings.showFps, set('showFps'));
  controls.haptics = toggle('Haptics (vibration)', settings.haptics, set('haptics'));
  controls.leftHanded = toggle('Left-handed touch layout', settings.leftHanded, set('leftHanded'));
  const quality = segmented([
    { value: 'auto', label: 'Auto' }, { value: 'low', label: 'Low' }, { value: 'medium', label: 'Med' }, { value: 'high', label: 'High' },
  ], settings.quality, set('quality'));
  controls.quality = quality;

  const fsT = toggle('Fullscreen', !!document.fullscreenElement, () => ctx.emit('ui:fullscreen'));
  sc.on(document, 'fullscreenchange', () => fsT.set(!!document.fullscreenElement));

  const group = (title, ...kids) => h('section', 'set-group', null, h('h3', 'set-h', { text: title }), ...kids);
  f.body.appendChild(h('div', 'set-grid', null,
    group('Controls', controls.sensitivity.el, controls.fov.el, controls.leftHanded.el, controls.haptics.el),
    group('Sound', controls.master.el, controls.music.el, controls.sfx.el, controls.muted.el),
    group('Graphics', h('div', 'row col', null, h('span', 'row-l', { text: 'Quality' }), quality.el), controls.showFps.el, fsT.el)));

  // Reset progress with an inline confirmation.
  const resetRow = h('div', 'reset-row');
  const showReset = () => {
    resetRow.textContent = '';
    resetRow.appendChild(btn('Reset progress', 'danger small', showConfirm));
  };
  const showConfirm = () => {
    resetRow.textContent = '';
    resetRow.appendChild(h('span', 'reset-q', { text: 'Forget discovered spells and tutorial progress?' }));
    resetRow.appendChild(btn('Yes, reset', 'danger small', () => { save.resetProgress(); ui.toast('Progress reset', 'info'); showReset(); }));
    resetRow.appendChild(btn('Keep it', 'ghost small', showReset));
  };
  showReset();
  f.body.appendChild(resetRow);
  f.foot.appendChild(btn('Done', 'primary', () => ui.closeOverlay()));
  el.appendChild(f.el);

  // Reflect changes made elsewhere (e.g. mute hotkeys).
  sc.bus.on('settings:changed', (e) => {
    const c = controls[e.key];
    if (c) c.set(e.value);
  });
  return { el, destroy() { sc.dispose(); } };
}
