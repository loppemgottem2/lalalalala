// Automated playtest: node tools/play.mjs <outdir> [url]
// Boots the game, takes screenshots of the title, a vs-bots match and the HUD.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const [outDir = '.', url = 'http://localhost:3000/'] = process.argv.slice(2);
const W = 1280, H = 720;
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => { if (!m.text().includes('GPU stall') && !m.text().includes('[vite]')) logs.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}\n${e.stack}`));
const t0 = Date.now();
await page.goto(url);
try { await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 }); } catch { logs.push('timeout waiting for __ready'); }
console.log('boot ms', Date.now() - t0);
await page.waitForTimeout(1500);
await page.screenshot({ path: `${outDir}/p_title.png` });
const step = process.env.STEP || 'match';
if (step === 'match') {
  await page.click('[data-a="bots"]');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${outDir}/p_bots.png` });
  await page.click('[data-a="start"]');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${outDir}/p_countdown.png` });
  await page.waitForFunction(() => window.__app.game.lastState?.phase === 2, null, { timeout: 60000 });
  await page.waitForTimeout(300);
  // aim slightly above the enemy head and throw a few times
  const aimX = W / 2 - 10, aimY = H / 2 - 40;
  await page.mouse.move(aimX, aimY);
  for (let i = 0; i < 6; i++) {
    await page.mouse.down();
    await page.waitForTimeout(450);
    if (i === 1) await page.screenshot({ path: `${outDir}/p_charging.png` });
    await page.mouse.up();
    await page.waitForTimeout(700);
  }
  await page.screenshot({ path: `${outDir}/p_after.png` });
  const info = await page.evaluate(() => {
    const g = window.__app.game;
    const s = g.lastState;
    return { phase: s.phase, score: s.score, stats: g.stats, projs: s.projs.length, round: s.round };
  });
  console.log(JSON.stringify(info));
}
console.log(logs.slice(-30).join('\n'));
await browser.close();
