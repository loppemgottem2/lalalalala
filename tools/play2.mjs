// Full-flow test: match to results, rematch, locker, settings.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const [outDir = '.', url = 'http://localhost:3000/', quality = 'low'] = process.argv.slice(2);
const W = +(process.env.W || 1280), H = +(process.env.H || 720);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => { if (!m.text().includes('GPU stall') && !m.text().includes('[vite]')) logs.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}\n${e.stack}`));
await page.addInitScript((q) => {
  localStorage.setItem('headtoss.save.v1', JSON.stringify({ v: 1, name: 'Tester', coins: 900, settings: { quality: q, volume: 0.5, arc: 'full', autoSwitch: true, showFps: true } }));
}, quality);
await page.goto(url);
await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 });
await page.click('[data-a="bots"]');
await page.click('[data-diff="hard"]');
await page.click('[data-a="start"]');
await page.evaluate(() => { const s = window.__app.game.host.sim; s.roundTime = 7; s.roundsToWin = 2; });
const shots = new Set();
const t0 = Date.now();
let lastThrow = 0;
while (Date.now() - t0 < 150000) {
  const st = await page.evaluate(() => {
    const a = window.__app;
    const s = a.game.lastState;
    return { state: a.state, phase: s?.phase, score: s?.score, ko: !!a.game.koCam, round: s?.round };
  });
  if (st.state === 'results') break;
  if (!globalThis.__lastLog || Date.now() - globalThis.__lastLog > 10000) {
    globalThis.__lastLog = Date.now();
    const extra = await page.evaluate(() => { const s = window.__app.game.host.sim; return { clock: s.clock.toFixed(1), phase: s.phase, phaseEnd: s.phaseEnd.toFixed(1), score: s.score, fps: document.querySelector('.fps-stat')?.textContent, roundTime: s.roundTime, rtw: s.roundsToWin }; });
    console.log(((Date.now() - t0) / 1000).toFixed(0) + 's', JSON.stringify(st), JSON.stringify(extra));
  }
  if (st.ko && !shots.has('ko')) { shots.add('ko'); await page.waitForTimeout(400); await page.screenshot({ path: `${outDir}/f_kocam.png` }); }
  if (st.phase === 2 && Date.now() - lastThrow > 300) {
    lastThrow = Date.now();
    await page.mouse.move(W / 2 + (Math.random() - 0.5) * 30, H / 2 - 50 + (Math.random() - 0.5) * 30);
    await page.mouse.down();
    await page.waitForTimeout(200 + Math.random() * 400);
    await page.mouse.up();
    await page.keyboard.press(String(1 + Math.floor(Math.random() * 4)));
  } else await page.waitForTimeout(200);
}
await page.waitForTimeout(500);
await page.screenshot({ path: `${outDir}/f_results.png` });
console.log('after match:', JSON.stringify(await page.evaluate(() => ({ state: window.__app.state, coins: JSON.parse(localStorage.getItem('headtoss.save.v1')).coins, stats: window.__app.game.stats }))));
await page.click('[data-a="again"]');
await page.waitForTimeout(1500);
console.log('after rematch:', JSON.stringify(await page.evaluate(() => ({ state: window.__app.state, phase: window.__app.game.lastState.phase, score: window.__app.game.lastState.score }))));
await page.keyboard.press('Escape');
await page.waitForTimeout(400);
await page.screenshot({ path: `${outDir}/f_pause.png` });
await page.click('[data-a="quit"]');
await page.waitForTimeout(600);
await page.click('[data-a="locker"]');
await page.waitForTimeout(400);
await page.screenshot({ path: `${outDir}/f_locker_heads.png` });
await page.click('[data-buyhead="gel"]');
await page.waitForTimeout(300);
await page.click('[data-tab="items"]');
await page.waitForTimeout(300);
await page.screenshot({ path: `${outDir}/f_locker_items.png` });
await page.click('[data-a="back"]');
await page.click('[data-a="settings"]');
await page.waitForTimeout(300);
await page.screenshot({ path: `${outDir}/f_settings.png` });
console.log('save:', await page.evaluate(() => localStorage.getItem('headtoss.save.v1')));
console.log(logs.slice(-30).join('\n'));
await browser.close();
