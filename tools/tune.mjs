// Balance check: how many perfect hits of each object does it take to knock
// each head type off its podium, and how long do bot-vs-bot matches last?
// Run: node tools/tune.mjs
import { loadPhysics } from '../src/shared/physics.js';
import { GameSim } from '../src/shared/sim.js';
import { BotBrain } from '../src/shared/bot.js';
import { ITEMS } from '../src/shared/items.js';
import { HEADS } from '../src/shared/heads.js';
import { PHASE, throwerFrame, lerp } from '../src/shared/constants.js';
import { solveLaunch } from '../src/shared/vec.js';

const R = await loadPhysics();

function hitsToKO(headId, item, power = 0.8, maxThrows = 60) {
  const sim = new GameSim(R, {
    players: [
      { id: 0, team: 0, head: 'foam', loadout: [item.id] },
      { id: 1, team: 1, head: headId, loadout: [] },
    ],
    roundTime: 1e9,
  });
  // skip countdown
  while (sim.phase !== PHASE.PLAYING) sim.step();
  let throws = 0;
  let hits = 0;
  let t0 = sim.clock;
  while (throws < maxThrows) {
    const frame = throwerFrame(0, 0);
    const target = sim.headAimPoint(1);
    const speed = lerp(item.speed[0], item.speed[1], power);
    const dir = solveLaunch(frame.hand, target, speed) || { x: 0, y: 0.6, z: -0.8 };
    sim.players[0].cooldowns = {};
    sim.requestThrow(0, item.id, dir, power);
    throws++;
    // let it fly and settle a little
    for (let i = 0; i < 90; i++) {
      sim.step();
      for (const e of sim.drainEvents()) if (e.type === 'hit' && e.team === 1) hits++;
      if (sim.phase !== PHASE.PLAYING) return { throws, hits, time: sim.clock - t0 };
    }
  }
  return { throws: Infinity, hits, disp: sim.headDisplacement(1).toFixed(3) };
}

const items = process.argv[2] ? ITEMS.filter((i) => process.argv[2].split(',').includes(i.id)) : ITEMS;
console.log('hits to knock off (power 0.8, perfect aim):');
console.log('item'.padEnd(12) + HEADS.map((h) => h.id.padStart(8)).join(''));
for (const item of items) {
  let row = item.id.padEnd(12);
  for (const h of HEADS) {
    const r = hitsToKO(h.id, item);
    row += String(r.throws === Infinity ? `>${r.hits}` : r.hits).padStart(8);
  }
  console.log(row);
}

// bot vs bot
for (const diff of ['easy', 'normal', 'hard']) {
  const durations = [];
  const hitRates = [];
  for (let g = 0; g < 4; g++) {
    const sim = new GameSim(R, {
      players: [
        { id: 0, team: 0, head: 'foam', bot: true },
        { id: 1, team: 1, head: 'foam', bot: true },
      ],
    });
    const bots = [new BotBrain(sim, 0, diff), new BotBrain(sim, 1, diff)];
    let roundStart = 0;
    while (sim.phase !== PHASE.MATCH_OVER && sim.clock < 900) {
      bots.forEach((b) => b.update());
      sim.step();
      for (const e of sim.drainEvents()) {
        if (e.type === 'phase' && e.phase === PHASE.PLAYING) roundStart = sim.clock;
        if (e.type === 'round') durations.push(sim.clock - roundStart);
      }
    }
    for (const p of sim.players) hitRates.push(p.hits / Math.max(1, p.throws));
  }
  const avg = durations.reduce((a, b) => a + b, 0) / durations.length;
  const hr = hitRates.reduce((a, b) => a + b, 0) / hitRates.length;
  console.log(
    `${diff}: rounds=${durations.length} avg round ${avg.toFixed(1)}s, hit rate ${(hr * 100).toFixed(0)}%`,
  );
}
