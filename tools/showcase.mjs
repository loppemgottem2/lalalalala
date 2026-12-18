// Visual check of impacts: node tools/showcase.mjs <outdir> [quality]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const [outDir = '.', quality = 'high'] = process.argv.slice(2);
const url = process.env.URL || 'http://localhost:3000/';
const W = +(process.env.W || 1280), H = +(process.env.H || 720);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => { if (!m.text().includes('GPU stall') && !m.text().includes('[vite]')) logs.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}\n${e.stack}`));
const items = (process.env.ITEMS || 'tomato,pie,watermelon,anvil').split(',');
await page.addInitScript(([q, items, head]) => {
  localStorage.setItem('headtoss.save.v1', JSON.stringify({ v: 1, name: 'Tester', coins: 0, heads: ['foam', 'gel', 'wood', 'dummy', 'metal'], head, items: ['tomato', 'baseball', 'duck', 'brick', 'egg', 'basketball', 'mug', 'pie', 'wrench', 'watermelon', 'pan', 'bowling', 'anvil'], loadout: items, settings: { quality: q, arc: 'off' } }));
}, [quality, items, process.env.HEAD || 'foam']);
await page.goto(url);
await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 });
await page.click('[data-a="bots"]');
await page.click('[data-diff="easy"]');
await page.click('[data-a="start"]');
await page.evaluate(() => { window.__app.game.host.bots = []; window.__app.game.host.sim.roundTime = 999; });
await page.waitForFunction(() => window.__app.game.lastState?.phase === 2, null, { timeout: 90000 });
const throwAt = (id, power, dy) => page.evaluate(async ([id, power, dy]) => {
  const { solveLaunch } = await import('/src/shared/vec.js');
  const { throwerFrame, lerp } = await import('/src/shared/constants.js');
  const { getItem } = await import('/src/shared/items.js');
  const host = window.__app.game.host;
  const sim = host.sim;
  const it = getItem(id);
  const f = throwerFrame(0, 0);
  const target = sim.headAimPoint(1, dy);
  const dir = solveLaunch(f.hand, target, lerp(it.speed[0], it.speed[1], power));
  sim.players[0].cooldowns = {};
  return host.throw(id, dir, power);
}, [id, power, dy]);
await page.mouse.move(W / 2, H / 2 + 60);
let k = 0;
for (const id of items) {
  const ok = await throwAt(id, id === 'anvil' ? 0.5 : 0.8, id === 'pie' ? 0.04 : 0);
  console.log('throw', id, ok);
  if (id === 'anvil') {
    await page.waitForFunction(() => !!window.__app.game.koCam, null, { timeout: 30000 }).catch(() => console.log('no KO'));
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${outDir}/s_${k++}_${id}_ko.png` });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${outDir}/s_${k++}_${id}_ko2.png` });
  } else {
    await page.waitForTimeout(1800);
    await page.evaluate(() => { window.__app.input.zoomHeld = true; });
    await page.waitForTimeout(1600);
    await page.screenshot({ path: `${outDir}/s_${k++}_${id}.png` });
    await page.evaluate(() => { window.__app.input.zoomHeld = false; });
  }
}
console.log(logs.slice(-20).join('\n'));
await browser.close();
