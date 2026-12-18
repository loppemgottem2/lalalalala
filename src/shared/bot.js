// Computer-controlled thrower. Works against the same API a human uses
// (GameSim.requestThrow), so bots can run locally or on the server.

import { PHASE, throwerFrame, clamp, lerp } from './constants.js';
import { getItem } from './items.js';
import { solveLaunch, gaussian, qAxisAngle, qRotate } from './vec.js';

export const BOT_DIFFICULTY = {
  easy: { label: 'Easy', aim: 0.05, speed: 0.08, think: [1.1, 2.2], heavyBias: 0.25, reward: 0.6 },
  normal: { label: 'Normal', aim: 0.028, speed: 0.045, think: [0.6, 1.25], heavyBias: 0.6, reward: 1 },
  hard: { label: 'Hard', aim: 0.021, speed: 0.03, think: [0.35, 0.75], heavyBias: 0.85, reward: 1.5 },
};

const BOT_NAMES = [
  'Crash Bot', 'Dr. Splat', 'Professor Bonk', 'Tess T. Dummy', 'Gel-O Matic', 'Lobster Lobber',
  'Captain Chuck', 'Yeetbot 3000', 'Madame Mallet', 'The Pitcher', 'Brick Wizard', 'Sir Tosses-a-Lot',
];

export function randomBotName(rng = Math.random) {
  return BOT_NAMES[Math.floor(rng() * BOT_NAMES.length)];
}

export class BotBrain {
  constructor(sim, playerId, difficulty = 'normal', rng = Math.random) {
    this.sim = sim;
    this.pid = playerId;
    this.cfg = BOT_DIFFICULTY[difficulty] || BOT_DIFFICULTY.normal;
    this.rng = rng;
    this.next = 0;
    this.wasPlaying = false;
  }

  update() {
    const sim = this.sim;
    const cfg = this.cfg;
    const rng = this.rng;
    if (sim.phase !== PHASE.PLAYING) {
      this.wasPlaying = false;
      return;
    }
    if (!this.wasPlaying) {
      // reaction time at the start of a round
      this.wasPlaying = true;
      this.next = sim.clock + lerp(0.25, 0.9, rng()) * (cfg.think[0] + 0.3);
    }
    if (sim.clock < this.next) return;

    const p = sim.getPlayer(this.pid);
    if (!p) return;
    const ready = p.loadout.filter((id) => (p.cooldowns[id] || 0) <= sim.clock);
    if (!ready.length) {
      this.next = sim.clock + 0.1;
      return;
    }

    // Prefer hard-hitting objects depending on difficulty, otherwise mix it up.
    let item;
    if (rng() < cfg.heavyBias) {
      item = ready
        .map(getItem)
        .sort((a, b) => b.mass * b.speed[1] - a.mass * a.speed[1])[0];
    } else {
      item = getItem(ready[Math.floor(rng() * ready.length)]);
    }

    const frame = throwerFrame(p.team, p.slot);
    const target = sim.headAimPoint(1 - p.team, (rng() - 0.5) * 0.08);
    let power = lerp(0.55, 1, rng());
    let dir = null;
    for (let tries = 0; tries < 6 && !dir; tries++) {
      const speed = lerp(item.speed[0], item.speed[1], power);
      dir = solveLaunch(frame.hand, target, speed);
      if (!dir) power = Math.min(1, power + 0.15);
    }
    if (!dir) {
      // out of range even at full power: lob at 40 degrees
      power = 1;
      const dx = target.x - frame.hand.x;
      const dz = target.z - frame.hand.z;
      const d = Math.hypot(dx, dz) || 1;
      dir = { x: (dx / d) * 0.766, y: 0.643, z: (dz / d) * 0.766 };
    }

    // human-like error: rotate around up (yaw) and around the side axis (pitch)
    const yawErr = gaussian(rng) * cfg.aim;
    const pitchErr = gaussian(rng) * cfg.aim * 0.8;
    let d = qRotate(qAxisAngle({ x: 0, y: 1, z: 0 }, yawErr), dir);
    const side = { x: d.z, y: 0, z: -d.x };
    const sl = Math.hypot(side.x, side.z) || 1;
    d = qRotate(qAxisAngle({ x: side.x / sl, y: 0, z: side.z / sl }, pitchErr), d);
    const speed = lerp(item.speed[0], item.speed[1], power) * (1 + gaussian(rng) * cfg.speed);
    power = clamp((speed - item.speed[0]) / (item.speed[1] - item.speed[0]), 0, 1);

    sim.requestThrow(this.pid, item.id, d, power);
    this.next = sim.clock + lerp(cfg.think[0], cfg.think[1], rng());
  }
}
