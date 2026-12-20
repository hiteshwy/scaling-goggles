// Behaviour checks run inside dev/ui.html via: node scripts/shot.mjs "/dev/ui.html?screen=menu" .shots/t.png --eval-file dev/ui-test.js
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = [];
const ok = (name, cond) => out.push((cond ? 'PASS ' : 'FAIL ') + name);
const click = (sel) => { const e = document.querySelector(sel); if (!e) { out.push('MISSING ' + sel); return false; } e.click(); return true; };
const clickText = (text) => {
  const b = Array.from(document.querySelectorAll('.ui .btn, .ui .seg-b, .ui .dcard')).find((x) => x.textContent.trim().toLowerCase().indexOf(text.toLowerCase()) >= 0);
  if (!b) { out.push('MISSING button ' + text); return false; }
  b.click();
  return true;
};
const log = window.uiLog;
const baseline = window.bus.listenerCount();

clickText('Bot Match'); await sleep(350);
ok('botSetup opens', ui.screen === 'botSetup');
clickText('Free-for-All');
document.querySelector('.step-b[aria-label="More bots"]').click();
clickText('Hard');
clickText('Start Match');
ok('ui:start bots emitted', log.some((l) => l.indexOf('ui:start') === 0 && l.indexOf('"layout":"ffa"') > 0 && l.indexOf('"bots":3') > 0 && l.indexOf('"hard"') > 0));
window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await sleep(350);
ok('Esc returns to menu', ui.screen === 'menu');

click('.s-menu .btn:nth-child(6)'); await sleep(350);
ok('settings open from menu', ui.screen === 'settings');
const sens = document.querySelector('.s-settings .range');
sens.value = '2'; sens.dispatchEvent(new Event('input'));
ok('slider writes setting', save.settings.sensitivity === 2);
click('.s-settings .seg-b:nth-child(2)');
ok('quality segmented writes setting', save.settings.quality === 'low');
save.setSetting('quality', 'auto');
window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await sleep(350);
ok('settings returns to menu', ui.screen === 'menu');

ui.showScreen('pause'); await sleep(300);
clickText('Settings'); await sleep(350);
ui.closeOverlay(); await sleep(350);
ok('settings returns to pause', ui.screen === 'pause');
clickText('Resume'); await sleep(350);
ok('resume emits and closes', ui.screen === 'none' && log.some((l) => l.indexOf('ui:resume') === 0));

ui.showScreen('mpMenu'); await sleep(350);
const code = document.querySelector('.s-mpMenu .code');
code.value = 'a1b2cd3e'; code.dispatchEvent(new Event('input'));
ok('code input uppercases and filters letters', code.value === 'ABCD');
ok('connect requested on entry', log.some((l) => l.indexOf('"action":"connect"') > 0));
bus.emit('net:status', { state: 'error', message: 'Could not reach the multiplayer server.' });
ok('retry visible on error', !document.querySelector('.s-mpMenu .btn.small').classList.contains('gone'));
bus.emit('net:status', { state: 'connected', message: '' });
ok('quick enabled when connected', !document.querySelector('.s-mpMenu .btn.primary').disabled);
click('.s-mpMenu .btn.primary');
ok('quick emits', log.some((l) => l.indexOf('"action":"quick"') > 0));
bus.emit('net:lobby', { code: 'ABCD', hostId: 'a', selfId: 'a', mode: 'ffa', botFill: false, botDifficulty: 'easy',
  players: [{ id: 'a', name: 'Me', ready: false, team: 0, isBot: false, color: '#3f5bd8' }, { id: 'b', name: 'Bo', ready: true, team: 0, isBot: false, color: '#d8503f' }] });
await sleep(350);
ok('lobby opens on net:lobby', ui.screen === 'lobby');
ok('start disabled until host ready', document.querySelector('.s-lobby .p-foot .btn:last-child').disabled === true);
click('.s-lobby .p-foot .btn:nth-child(2)');
ok('ready emitted', log.some((l) => l.indexOf('"action":"ready","ready":true') > 0));
bus.emit('net:lobby', { code: 'ABCD', hostId: 'a', selfId: 'a', mode: 'teams', botFill: false, botDifficulty: 'easy',
  players: [{ id: 'a', name: 'Me', ready: true, team: 1, isBot: false, color: '#3f5bd8' }, { id: 'b', name: 'Bo', ready: true, team: 2, isBot: false, color: '#d8503f' }] });
ok('start enabled when all ready', document.querySelector('.s-lobby .p-foot .btn:last-child').disabled === false);
ok('team row in teams mode', !!document.querySelector('.s-lobby .team-row'));
click('.s-lobby .p-foot .btn:first-child'); await sleep(350);
ok('leave emits and returns to mpMenu', ui.screen === 'mpMenu' && log.some((l) => l.indexOf('"action":"leave"') > 0));
ui.showScreen('menu'); await sleep(350);

// grimoire + hints
ui.showScreen('grimoire'); await sleep(300);
ok('grimoire has 11 cards', document.querySelectorAll('.gcard').length === 11);
const unknownBefore = document.querySelectorAll('.gcard.unknown').length;
ui.setRevealAll(true);
ok('reveal-all shows every spell', document.querySelectorAll('.gcard.unknown').length === 0 && unknownBefore > 0);
ui.setRevealAll(false);
ui.closeOverlay(); await sleep(350);

ui.hud.show('bots');
for (let i = 0; i < 5; i++) bus.emit('gesture:result', { ok: false, runeId: null, score: 0.2 });
await sleep(100);
ok('hint toast after 5 fizzles', !!document.querySelector('.toast.hint'));
ui.celebrateDiscovery('blink'); await sleep(500);
ok('celebration card shows', !!document.querySelector('.celebrate.in'));
ui.hud.scoreboard([{ name: 'A', kills: 1, deaths: 0, color: '#fff', isLocal: true }, { name: 'B', kills: 0, deaths: 1, color: '#f00' }]);
ok('scoreboard on', document.querySelector('.scoreboard').classList.contains('on'));
ui.hud.scoreboard(null);
ui.training.show({ infiniteMana: true, noCooldowns: true, revealAll: false });
document.querySelector('.tr-body .tog:nth-child(3)').click();
ok('training toggle emits', log.some((l) => l.indexOf('"key":"revealAll","value":true') > 0));
ui.training.hide(); ui.hud.hide();
await sleep(3800);
ok('celebration auto-dismissed', !document.querySelector('.celebrate'));

// listener leak check: cycle every screen and compare listener counts
for (let n = 0; n < 5; n++) {
  for (const s of ['menu', 'botSetup', 'mpMenu', 'settings', 'grimoire', 'pause', 'results', 'lobby']) { ui.showScreen(s, s === 'lobby' ? undefined : undefined); await sleep(20); }
}
ui.showScreen('none'); await sleep(400);
ok('no leaked bus listeners (' + baseline + ' -> ' + bus.listenerCount() + ')', bus.listenerCount() <= baseline + 1);
ok('no screens left in DOM', document.querySelectorAll('.layer-screens > .screen').length === 0);
return out.join('\n');
