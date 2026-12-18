// Measures how far one perfect hit (power 0.8) pushes a head, per item.
// Prints the mass multiplier needed to reach the design target.
import { loadPhysics } from '../src/shared/physics.js';
import { GameSim } from '../src/shared/sim.js';
import { ITEMS } from '../src/shared/items.js';
import { PHASE, throwerFrame, lerp, podiumCenter } from '../src/shared/constants.js';
import { solveLaunch, qRotate } from '../src/shared/vec.js';
const R = await loadPhysics();
const TARGET = { tomato: 0.8, egg: 0.35, duck: 0.45, baseball: 1.6, basketball: 2.2, mug: 2.0, pie: 2.5, wrench: 2.2, brick: 5.5, pan: 5.0, watermelon: 7, bowling: 11, anvil: 35 };
const head = process.argv[2] || 'foam';
function once(item, power, seed) {
  let s = seed; const rng = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const sim = new GameSim(R, { players: [{ id: 0, team: 0, loadout: [item.id] }, { id: 1, team: 1, head, loadout: [] }], roundTime: 1e9, rng });
  while (sim.phase !== PHASE.PLAYING) sim.step();
  const frame = throwerFrame(0, 0);
  const target = sim.headAimPoint(1);
  const speed = lerp(item.speed[0], item.speed[1], power);
  const dir = solveLaunch(frame.hand, target, speed);
  if (!dir) return { d: NaN };
  sim.requestThrow(0, item.id, dir, power);
  let hit = false;
  for (let i = 0; i < 240; i++) { sim.step(); for (const e of sim.drainEvents()) if (e.type === 'hit' && e.team === 1) hit = true; }
  const t = sim.heads[1].body.translation(); const c = podiumCenter(1);
  const up = qRotate(sim.heads[1].body.rotation(), { x: 0, y: 1, z: 0 });
  return { d: Math.hypot(t.x - c.x, t.z - c.z) * 100, hit, tipped: up.y < 0.8, ko: sim.phase !== PHASE.PLAYING };
}
console.log('head', head);
for (const item of ITEMS) {
  const rs = [1, 2, 3, 4].map((k) => once(item, 0.8, 1234 + k * 999));
  const hits = rs.filter((r) => r.hit);
  const d = hits.reduce((a, r) => a + r.d, 0) / Math.max(1, hits.length);
  const tgt = TARGET[item.id];
  console.log(item.id.padEnd(11), 'hits', hits.length + '/4', 'push', d.toFixed(2).padStart(6), 'cm  target', String(tgt).padStart(5), ' tipped', rs.filter(r=>r.tipped).length, ' ko', rs.filter(r=>r.ko).length, ' massx', Math.sqrt(tgt / d).toFixed(3));
}
