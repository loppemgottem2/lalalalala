// Two players online through the dev server: room code flow, then throws.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const [outDir = '.', url = 'http://localhost:3000/'] = process.argv.slice(2);
const W = 480, H = 270;
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const logs = [];
async function player(name) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (!m.text().includes('GPU stall') && !m.text().includes('[vite]')) logs.push(`${name} [${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`${name} [pageerror] ${e.message}\n${e.stack}`));
  await page.addInitScript((n) => localStorage.setItem('headtoss.save.v1', JSON.stringify({ v: 1, name: n, coins: 0, settings: { quality: 'low' } })), name);
  await page.goto(url);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 });
  return page;
}
const [a, b] = await Promise.all([player('Alice'), player('Bob')]);
await a.click('[data-a="online"]');
await b.click('[data-a="online"]');
await a.waitForSelector('.net-status .dot.ok');
await b.waitForSelector('.net-status .dot.ok');
await a.click('[data-a="create"]');
await a.waitForSelector('.room-code');
const code = await a.textContent('.room-code');
console.log('room code', code);
await b.fill('.code-input', code);
await b.click('[data-a="join"]');
await Promise.all([a, b].map((p) => p.waitForFunction(() => window.__app.state === 'playing', null, { timeout: 20000 })));
console.log('both in match');
await Promise.all([a, b].map((p) => p.waitForFunction(() => window.__app.game.lastState?.phase === 2, null, { timeout: 60000 })));
console.log('both playing');
const throwLoop = async (p) => {
  for (let i = 0; i < 8; i++) {
    await p.mouse.move(W / 2, H / 2 - 20);
    await p.mouse.down();
    await p.waitForTimeout(300);
    await p.mouse.up();
    await p.waitForTimeout(400);
  }
};
let maxProjs = 0;
const watch = setInterval(async () => {
  try { const n = await a.evaluate(() => window.__app.game.lastState.projs.length); maxProjs = Math.max(maxProjs, n); } catch {}
}, 300);
await Promise.all([throwLoop(a), throwLoop(b)]);
await a.waitForTimeout(1500);
clearInterval(watch);
for (const [n, p] of [['Alice', a], ['Bob', b]]) {
  const info = await p.evaluate(() => {
    const g = window.__app.game;
    return { team: g.host.info.team, you: g.host.info.you, stats: g.stats, phase: g.lastState.phase, score: g.lastState.score, rtt: Math.round(window.__app.net.rtt), snaps: g.host.snaps.length, players: g.host.info.players.map((x) => x.name + (x.bot ? '(bot)' : '')) };
  });
  console.log(n, JSON.stringify(info));
}
console.log('max projectiles seen by Alice', maxProjs);
await a.screenshot({ path: `${outDir}/o_alice.png` });
await b.screenshot({ path: `${outDir}/o_bob.png` });
// Bob leaves: Alice should get a toast and the match continues vs a bot (1v1 forfeit)
await b.keyboard.press('Escape');
await b.click('[data-a="quit"]');
await a.waitForTimeout(2500);
console.log('after Bob quit, Alice state:', await a.evaluate(() => ({ state: window.__app.state, toasts: [...document.querySelectorAll('.toast')].map((t) => t.textContent) })));
console.log(logs.slice(-20).join('\n'));
await browser.close();
