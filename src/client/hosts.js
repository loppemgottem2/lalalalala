// A "host" runs or mirrors a match for the game view. Both kinds expose the
// same interface: update(dt), state(), events(), throw(), cooldownLeft() ...
//  - LocalHost runs the authoritative GameSim and bots right in the browser.
//  - RemoteHost mirrors a server match from snapshots, ~0.1 s behind, and
//    predicts the local player's cooldowns so throwing feels instant.

import { GameSim } from '../shared/sim.js';
import { BotBrain } from '../shared/bot.js';
import { DT, PHASE } from '../shared/constants.js';
import { getItem } from '../shared/items.js';
import { MSG } from '../shared/protocol.js';
import { qRotate } from '../shared/vec.js';

const INTERP = 0.1;

function nlerpQuat(a, b, t, out, o) {
  let bx = b[o];
  let by = b[o + 1];
  let bz = b[o + 2];
  let bw = b[o + 3];
  if (a[o] * bx + a[o + 1] * by + a[o + 2] * bz + a[o + 3] * bw < 0) {
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  const x = a[o] + (bx - a[o]) * t;
  const y = a[o + 1] + (by - a[o + 1]) * t;
  const z = a[o + 2] + (bz - a[o + 2]) * t;
  const w = a[o + 3] + (bw - a[o + 3]) * t;
  const l = Math.hypot(x, y, z, w) || 1;
  out[o] = x / l;
  out[o + 1] = y / l;
  out[o + 2] = z / l;
  out[o + 3] = w / l;
}

/** Interpolate two snapshots (as produced by GameSim.snapshot / decodeSnapshot). */
function lerpSnapshots(a, b, t) {
  const heads = b.heads.map((hb, i) => {
    const ha = a.heads[i] || hb;
    const out = hb.slice();
    for (let k = 0; k < 3; k++) out[k] = ha[k] + (hb[k] - ha[k]) * t;
    nlerpQuat(ha, hb, t, out, 3);
    return out;
  });
  const prev = new Map();
  for (const p of a.projs) prev.set(p[0], p);
  const projs = b.projs.map((pb) => {
    const pa = prev.get(pb[0]);
    if (!pa) return pb;
    const out = pb.slice();
    for (let k = 2; k < 5; k++) out[k] = pa[k] + (pb[k] - pa[k]) * t;
    nlerpQuat(pa, pb, t, out, 5);
    return out;
  });
  return {
    clock: a.clock + (b.clock - a.clock) * t,
    phase: b.phase,
    phaseEnd: b.phaseEnd,
    round: b.round,
    score: b.score,
    timeScale: b.timeScale,
    heads,
    projs,
  };
}

function playerInfo(p) {
  return { id: p.id, name: p.name, team: p.team, slot: p.slot, head: p.head, loadout: p.loadout, bot: p.bot };
}

// ------------------------------------------------------------------ local

export class LocalHost {
  /**
   * @param R Rapier
   * @param players GameSim players (bots need bot:true + difficulty)
   * @param you id of the human player, or null for a bots-only (attract) match
   */
  constructor(R, { players, you = null }) {
    this.mode = 'local';
    this.R = R;
    this.players = players;
    this.paused = false;
    this._start();
    const me = this.sim.getPlayer(you);
    this.info = {
      you,
      team: me ? me.team : 0,
      slot: me ? me.slot : 0,
      players: this.sim.players.map(playerInfo),
      teamHead: [...this.sim.teamHead],
      roundsToWin: this.sim.roundsToWin,
      roundTime: this.sim.roundTime,
    };
  }

  _start() {
    if (this.sim) this.sim.dispose();
    this.sim = new GameSim(this.R, { players: this.players });
    this.bots = this.sim.players
      .filter((p) => p.bot)
      .map((p) => new BotBrain(this.sim, p.id, p.difficulty || 'normal'));
    this.acc = 0;
    this.prev = this.sim.snapshot();
    this.cur = this.prev;
    this.queue = this.sim.drainEvents();
  }

  update(dt) {
    if (this.paused) return;
    this.acc += Math.min(dt, 0.1);
    let n = 0;
    while (this.acc >= DT && n < 8) {
      this.acc -= DT;
      n++;
      for (const b of this.bots) b.update();
      this.sim.step();
      const ev = this.sim.drainEvents();
      if (ev.length) this.queue.push(...ev);
      this.prev = this.cur;
      this.cur = this.sim.snapshot();
    }
  }

  state() {
    return lerpSnapshots(this.prev, this.cur, Math.min(1, this.acc / DT));
  }

  events() {
    const e = this.queue;
    this.queue = [];
    return e;
  }

  get phase() {
    return this.sim.phase;
  }

  canThrow() {
    return this.sim.phase === PHASE.PLAYING && !this.paused;
  }

  throw(itemId, dir, power) {
    if (this.paused || this.info.you === null) return false;
    return this.sim.requestThrow(this.info.you, itemId, dir, power);
  }

  cooldownLeft(itemId) {
    if (this.info.you === null) return 0;
    return this.sim.cooldownLeft(this.info.you, itemId);
  }

  headAimPoint(team) {
    return this.sim.headAimPoint(team);
  }

  rematch() {
    this._start();
    this.onRestart?.();
  }

  leave() {
    this.dispose();
  }

  dispose() {
    if (this.sim) this.sim.dispose();
    this.sim = null;
  }
}

// ------------------------------------------------------------------ remote

export class RemoteHost {
  constructor(net, m) {
    this.mode = 'online';
    this.net = net;
    this.info = {
      you: m.you,
      team: m.team,
      slot: m.slot,
      players: m.players.map(playerInfo),
      teamHead: m.teamHead,
      roundsToWin: m.roundsToWin,
      roundTime: m.roundTime,
      code: m.code,
      roomMode: m.mode,
    };
    this.snaps = [];
    this.evq = [];
    this.offset = null;
    this.renderClock = 0;
    this.cd = {};
    this.seq = 0;
    this.paused = false;
    this._last = null;
    this._snapFn = (s) => this._onSnap(s);
    this._evFn = (msg) => {
      for (const e of msg.ev) this.evq.push(e);
    };
    this._rejFn = (msg) => {
      this.cd[msg.item] = this.serverNow() + (Number(msg.left) || 0);
      this.onReject?.(msg);
    };
    net.onSnapshot = this._snapFn;
    net.on(MSG.EVENTS, this._evFn);
    net.on(MSG.REJECT, this._rejFn);
  }

  _onSnap(s) {
    const now = performance.now() / 1000;
    const sample = s.clock - now;
    if (this.offset === null || sample > this.offset + 0.3 || sample < this.offset - 1) this.offset = sample;
    else if (sample > this.offset) this.offset += (sample - this.offset) * 0.25;
    else this.offset += (sample - this.offset) * 0.02;
    const last = this.snaps[this.snaps.length - 1];
    if (last && s.clock <= last.clock) return;
    this.snaps.push(s);
    if (this.snaps.length > 40) this.snaps.shift();
  }

  serverNow() {
    return performance.now() / 1000 + (this.offset ?? 0);
  }

  update() {
    if (this.offset !== null) this.renderClock = this.serverNow() - INTERP;
  }

  state() {
    const S = this.snaps;
    if (!S.length) return null;
    const rc = this.renderClock;
    let k = S.length - 1;
    while (k > 0 && S[k].clock > rc) k--;
    let st;
    if (S[k].clock > rc || k === S.length - 1) st = lerpSnapshots(S[k], S[k], 0);
    else {
      const a = S[k];
      const b = S[k + 1];
      st = lerpSnapshots(a, b, Math.min(1, (rc - a.clock) / Math.max(1e-4, b.clock - a.clock)));
    }
    st.clock = Math.max(st.clock, Math.min(rc, S[S.length - 1].clock));
    this._last = st;
    return st;
  }

  events() {
    const out = [];
    if (this.offset === null) return out;
    while (this.evq.length && this.evq[0].t <= this.renderClock + 1e-4) {
      const e = this.evq.shift();
      if (e.type === 'reset') this.cd = {};
      out.push(e);
    }
    return out;
  }

  get phase() {
    return this._last ? this._last.phase : PHASE.WAITING;
  }

  canThrow() {
    return this.phase === PHASE.PLAYING;
  }

  throw(itemId, dir, power) {
    if (!this.canThrow()) return false;
    const now = this.serverNow();
    if ((this.cd[itemId] || 0) > now + 0.05) return false;
    const item = getItem(itemId);
    if (!item) return false;
    this.cd[itemId] = now + item.cooldown;
    this.net.send({
      t: MSG.THROW,
      item: itemId,
      dir: [dir.x, dir.y, dir.z],
      power,
      seq: ++this.seq,
    });
    return true;
  }

  cooldownLeft(itemId) {
    return Math.max(0, (this.cd[itemId] || 0) - this.serverNow());
  }

  headAimPoint(team) {
    // from the last rendered state: middle of the head
    const s = this._last;
    if (!s) return null;
    const h = s.heads[team];
    const o = qRotate({ x: h[3], y: h[4], z: h[5], w: h[6] }, { x: 0, y: 0.25, z: 0.02 });
    return { x: h[0] + o.x, y: h[1] + o.y, z: h[2] + o.z };
  }

  rematch() {
    this.net.send({ t: MSG.REMATCH });
  }

  leave() {
    this.net.send({ t: MSG.LEAVE });
    this.dispose();
  }

  dispose() {
    // only unhook our own handlers: a rematch may already have installed new ones
    if (this.net.onSnapshot === this._snapFn) this.net.onSnapshot = null;
    if (this.net.handlers.get(MSG.EVENTS) === this._evFn) this.net.off(MSG.EVENTS);
    if (this.net.handlers.get(MSG.REJECT) === this._rejFn) this.net.off(MSG.REJECT);
  }
}
