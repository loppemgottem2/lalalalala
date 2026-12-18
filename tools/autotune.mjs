// Iteratively adjusts item knock values so a perfect power-0.8 hit pushes a foam
// head by the design target. Prints suggested masses.
import { loadPhysics } from '../src/shared/physics.js';
import { GameSim } from '../src/shared/sim.js';
import { ITEMS } from '../src/shared/items.js';
import { PHASE, throwerFrame, lerp, podiumCenter } from '../src/shared/constants.js';
import { solveLaunch } from '../src/shared/vec.js';
const R = await loadPhysics();
const TARGET = { tomato: 0.8, egg: 0.35, duck: 0.45, baseball: 1.6, basketball: 2.2, mug: 2.0, pie: 2.5, wrench: 2.2, brick: 5.5, pan: 5.0, watermelon: 7, bowling: 11, anvil: 35 };
const SEEDS = [11, 222, 3333, 44444, 555555, 6666666];
function once(item, power, seed, head='foam') {
  let s = seed; const rng = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const sim = new GameSim(R, { players: [{ id: 0, team: 0, loadout: [item.id] }, { id: 1, team: 1, head, loadout: [] }], roundTime: 1e9, rng });
  while (sim.phase !== PHASE.PLAYING) sim.step();
  const frame = throwerFrame(0, 0);
  const speed = lerp(item.speed[0], item.speed[1], power);
  const dir = solveLaunch(frame.hand, sim.headAimPoint(1), speed);
  if (!dir) return null;
  sim.requestThrow(0, item.id, dir, power);
  let hit = false, ko = false;
  for (let i = 0; i < 240; i++) { sim.step(); for (const e of sim.drainEvents()) { if (e.type === 'hit' && e.team === 1) hit = true; if (e.type==='round') ko = true; } }
  const t = sim.heads[1].body.translation(); const c = podiumCenter(1);
  sim.dispose();
  return hit ? { d: ko ? 60 : Math.hypot(t.x - c.x, t.z - c.z) * 100, ko } : null;
}
function measure(item, head) {
  const rs = SEEDS.map((sd) => once(item, 0.8, sd, head)).filter(Boolean);
  if (!rs.length) return NaN;
  // median is robust against the occasional freak tip-over
  const ds = rs.map((r) => r.d).sort((a, b) => a - b);
  return ds[Math.floor(ds.length / 2)];
}
const only = process.argv[2] ? process.argv[2].split(',') : null;
const result = {};
for (const item of ITEMS) {
  if (only && !only.includes(item.id)) continue;
  const tgt = TARGET[item.id];
  let d = 0;
  for (let it = 0; it < 8; it++) {
    d = measure(item, 'foam');
    if (!Number.isFinite(d)) { console.log(item.id, 'never hits'); break; }
    const ratio = tgt / Math.max(d, 0.01);
    if (Math.abs(Math.log(ratio)) < 0.15) break;
    const k = Math.min(2, Math.max(0.5, Math.pow(ratio, 0.5)));
    item.knock = Math.round(item.knock * k * 100) / 100;
  }
  result[item.id] = item.knock;
  console.log(item.id.padEnd(11), 'knock', String(item.knock).padStart(7), 'push', d.toFixed(2), 'target', tgt);
}
console.log(JSON.stringify(result));
