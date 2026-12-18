// Authoritative game simulation. Runs in the browser for games against bots
// and on the server for online matches, so both modes play identically.

import {
  DT,
  ARENA,
  MATCH,
  PHASE,
  HEAD_COLLIDERS,
  HEAD_CENTER_Y,
  podiumCenter,
  throwerFrame,
  clamp,
  lerp,
} from './constants.js';
import { ITEM_INDEX, getItem, DEFAULT_LOADOUT } from './items.js';
import { getHead } from './heads.js';
import { qRotate, qConj, qAxisAngle, qMul, qRandom, randomUnit } from './vec.js';

const ZERO = { x: 0, y: 0, z: 0 };
const r3 = (v) => Math.round(v * 1000) / 1000;
const arr3 = (v) => [r3(v.x), r3(v.y), r3(v.z)];

export class GameSim {
  /**
   * @param R Rapier module (already initialised)
   * @param opts.players [{id, name, team, slot, head, loadout, bot, difficulty}]
   */
  constructor(R, opts) {
    this.R = R;
    const { players, roundsToWin = MATCH.roundsToWin, roundTime = MATCH.roundTime, rng = Math.random } = opts;
    this.rng = rng;
    this.roundsToWin = roundsToWin;
    this.roundTime = roundTime;

    this.world = new R.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = DT;
    this.world.integrationParameters.numSolverIterations = 6;
    this.eventQueue = new R.EventQueue(true);
    this.colliderInfo = new Map();

    this.players = players.map((p, i) => ({
      id: p.id ?? i,
      name: p.name || `Player ${i + 1}`,
      team: p.team,
      slot: p.slot ?? 0,
      head: p.head || 'foam',
      loadout: (p.loadout && p.loadout.length ? p.loadout : DEFAULT_LOADOUT).filter((id) => getItem(id)).slice(0, 4),
      bot: !!p.bot,
      difficulty: p.difficulty || null,
      cooldowns: {},
      hits: 0,
      throws: 0,
      power: 0,
    }));
    this.teamHead = [0, 1].map((t) => {
      const cap =
        this.players.find((p) => p.team === t && p.slot === 0) || this.players.find((p) => p.team === t);
      return cap ? cap.head : 'foam';
    });

    this.heads = [null, null];
    this.projectiles = new Map();
    this.nextProjId = 1;
    this.clock = 0; // real seconds since the match started
    this.simTime = 0; // physics seconds (slower during slow motion)
    this.tick = 0;
    this.round = 1;
    this.score = [0, 0];
    this.timeScale = 1;
    this.slowMoUntil = 0;
    this.matchWinner = -1;
    this.events = [];
    this.lastHeadImpact = [0, 0];

    this._buildArena();
    this._createHead(0);
    this._createHead(1);
    this._setPhase(PHASE.COUNTDOWN, MATCH.countdown);
  }

  // ---------------------------------------------------------------- setup

  _buildArena() {
    const R = this.R;
    const w = this.world;
    const floor = w.createCollider(
      R.ColliderDesc.cuboid(ARENA.roomHalfWidth, 0.5, ARENA.roomHalfLength)
        .setTranslation(0, -0.5, 0)
        .setFriction(0.8)
        .setRestitution(0.25),
    );
    this.colliderInfo.set(floor.handle, { kind: 'floor' });

    const H = ARENA.roomHeight;
    const hw = ARENA.roomHalfWidth;
    const hl = ARENA.roomHalfLength;
    const walls = [
      [hw + 0.5, H / 2, 0, 0.5, H / 2, hl + 1],
      [-(hw + 0.5), H / 2, 0, 0.5, H / 2, hl + 1],
      [0, H / 2, hl + 0.5, hw + 1, H / 2, 0.5],
      [0, H / 2, -(hl + 0.5), hw + 1, H / 2, 0.5],
    ];
    for (const [x, y, z, hx, hy, hz] of walls) {
      const c = w.createCollider(
        R.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setFriction(0.6).setRestitution(0.3),
      );
      this.colliderInfo.set(c.handle, { kind: 'wall' });
    }

    for (const team of [0, 1]) {
      const c = podiumCenter(team);
      const col = w.createCollider(
        R.ColliderDesc.cylinder(ARENA.podiumHeight / 2, ARENA.podiumRadius)
          .setTranslation(c.x, ARENA.podiumHeight / 2, c.z)
          .setFriction(1.0)
          .setRestitution(0.1),
      );
      this.colliderInfo.set(col.handle, { kind: 'podium', team });
    }
  }

  _headStartPose(team) {
    const c = podiumCenter(team);
    // team 0 stands at +z and looks toward -z, so its head is turned around
    const rot = team === 0 ? { x: 0, y: 1, z: 0, w: 0 } : { x: 0, y: 0, z: 0, w: 1 };
    return { pos: { x: c.x, y: c.y + 0.002, z: c.z }, rot };
  }

  _createHead(team) {
    const R = this.R;
    const def = getHead(this.teamHead[team]);
    const { pos, rot } = this._headStartPose(team);
    const body = this.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(pos.x, pos.y, pos.z)
        .setRotation(rot)
        .setLinearDamping(def.linDamp)
        .setAngularDamping(def.angDamp)
        .setCcdEnabled(true)
        .setSoftCcdPrediction(0.1)
        // Heads out-rank projectiles: objects bounce off them as if off something
        // solid, and the head's reaction comes from a tuned knockback impulse
        // (see _knockHead). This keeps pushes incremental instead of all-or-nothing.
        .setDominanceGroup(1)
        .setCanSleep(false),
    );
    for (const col of HEAD_COLLIDERS) {
      let desc;
      if (col.type === 'ball') desc = R.ColliderDesc.ball(col.r);
      else desc = R.ColliderDesc.roundCylinder(col.hh, col.r, col.border);
      desc
        .setTranslation(col.pos[0], col.pos[1], col.pos[2])
        .setMass(def.mass * col.massFrac)
        .setFriction(def.friction)
        .setFrictionCombineRule(R.CoefficientCombineRule.Multiply)
        .setRestitution(def.restitution)
        .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS);
      const collider = this.world.createCollider(desc, body);
      this.colliderInfo.set(collider.handle, { kind: 'head', team });
    }
    this.heads[team] = { team, def, body, pv: ZERO };
  }

  _resetHead(team) {
    const h = this.heads[team];
    const { pos, rot } = this._headStartPose(team);
    h.body.setTranslation(pos, true);
    h.body.setRotation(rot, true);
    h.body.setLinvel(ZERO, true);
    h.body.setAngvel(ZERO, true);
    h.pv = ZERO;
  }

  // ---------------------------------------------------------------- queries

  getPlayer(id) {
    return this.players.find((p) => p.id === id);
  }

  // World-space point at the middle of a team's head (useful for aiming).
  headAimPoint(team, heightOffset = 0) {
    const h = this.heads[team];
    const t = h.body.translation();
    const q = h.body.rotation();
    const up = qRotate(q, { x: 0, y: HEAD_CENTER_Y + heightOffset, z: 0.02 });
    return { x: t.x + up.x, y: t.y + up.y, z: t.z + up.z };
  }

  // How far a head has been pushed from the middle of its podium (plus a
  // penalty for being tipped over). Used to decide rounds that time out.
  headDisplacement(team) {
    const h = this.heads[team];
    const t = h.body.translation();
    const c = podiumCenter(team);
    const horiz = Math.hypot(t.x - c.x, t.z - c.z);
    const up = qRotate(h.body.rotation(), { x: 0, y: 1, z: 0 });
    return horiz + (1 - up.y) * 0.25 + Math.max(0, c.y - t.y);
  }

  cooldownLeft(playerId, itemId) {
    const p = this.getPlayer(playerId);
    if (!p) return 0;
    return Math.max(0, (p.cooldowns[itemId] || 0) - this.clock);
  }

  // ---------------------------------------------------------------- input

  /** Returns true when the throw was accepted. dir = {x,y,z}, power 0..1 */
  requestThrow(playerId, itemId, dir, power) {
    if (this.phase !== PHASE.PLAYING) return false;
    const p = this.getPlayer(playerId);
    if (!p || !p.loadout.includes(itemId)) return false;
    const item = getItem(itemId);
    if (!item) return false;
    // small tolerance so network jitter doesn't eat a throw
    if ((p.cooldowns[itemId] || 0) > this.clock + 0.08) return false;
    let x = Number(dir?.x);
    let y = Number(dir?.y);
    let z = Number(dir?.z);
    const l = Math.hypot(x, y, z);
    if (!(l > 1e-6) || !Number.isFinite(l)) return false;
    x /= l;
    y /= l;
    z /= l;
    const frame = throwerFrame(p.team, p.slot);
    if (x * frame.fwd.x + z * frame.fwd.z < 0.15) return false; // must throw forward
    power = clamp(Number(power) || 0, 0, 1);

    p.cooldowns[itemId] = this.clock + item.cooldown;
    p.throws++;
    const speed = lerp(item.speed[0], item.speed[1], power);
    this._spawnProjectile(p, item, frame.hand, { x: x * speed, y: y * speed, z: z * speed });
    return true;
  }

  _spawnProjectile(p, item, pos, vel) {
    const R = this.R;
    const rng = this.rng;
    const id = this.nextProjId++;
    let rot = qRandom(rng);
    const u = randomUnit(rng);
    let angvel = { x: u.x * item.spin, y: u.y * item.spin, z: u.z * item.spin };
    if (item.orient === 'flat') {
      const yaw = Math.atan2(vel.x, vel.z) + (rng() - 0.5) * 0.5;
      const tilt = qAxisAngle({ x: 1, y: 0, z: 0 }, (rng() - 0.5) * 0.25);
      rot = qMul(qAxisAngle({ x: 0, y: 1, z: 0 }, yaw), tilt);
    }
    if (item.spinAxis === 'y') {
      const s = item.spin * (0.8 + rng() * 0.4) * (rng() < 0.5 ? -1 : 1);
      angvel = qRotate(rot, { x: 0, y: s, z: 0 });
    }
    const body = this.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(pos.x, pos.y, pos.z)
        .setRotation(rot)
        .setLinvel(vel.x, vel.y, vel.z)
        .setAngvel(angvel)
        .setLinearDamping(item.drag || 0)
        .setAngularDamping(0.15)
        .setCcdEnabled(true)
        // hard CCD does not stop tunnelling through moving bodies (the heads),
        // soft CCD with a prediction distance of about one step of travel does
        .setSoftCcdPrediction(0.65),
    );
    const parts =
      item.shape.type === 'compound' ? item.shape.parts : [{ ...item.shape, pos: [0, 0, 0], massFrac: 1 }];
    const colliders = [];
    for (const part of parts) {
      let cd;
      if (part.type === 'ball') cd = R.ColliderDesc.ball(part.r);
      else if (part.type === 'box') cd = R.ColliderDesc.cuboid(part.hx, part.hy, part.hz);
      else cd = R.ColliderDesc.cylinder(part.hh, part.r);
      cd.setTranslation(part.pos[0], part.pos[1], part.pos[2])
        .setMass(item.mass * part.massFrac)
        .setFriction(item.friction)
        .setRestitution(item.restitution)
        .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS);
      const col = this.world.createCollider(cd, body);
      this.colliderInfo.set(col.handle, { kind: 'proj', id });
      colliders.push(col.handle);
    }
    const pr = {
      id,
      item,
      itemIndex: ITEM_INDEX[item.id],
      body,
      colliders,
      owner: p.id,
      team: p.team,
      born: this.clock,
      lastImpact: -1,
      impacts: 0,
      hitHeads: [false, false],
      pv: vel,
      remove: false,
    };
    this.projectiles.set(id, pr);
    this._emit({
      type: 'throw',
      id,
      item: item.id,
      pid: p.id,
      team: p.team,
      slot: p.slot,
      pos: arr3(pos),
      vel: arr3(vel),
    });
    return pr;
  }

  _removeProjectile(pr) {
    for (const h of pr.colliders) this.colliderInfo.delete(h);
    this.world.removeRigidBody(pr.body);
    this.projectiles.delete(pr.id);
  }

  // ---------------------------------------------------------------- stepping

  step() {
    const scale = this.clock < this.slowMoUntil ? MATCH.slowMoScale : 1;
    this.timeScale = scale;
    this.world.timestep = DT * scale;

    for (const pr of this.projectiles.values()) pr.pv = pr.body.linvel();
    for (const h of this.heads) h.pv = h.body.linvel();

    this.world.step(this.eventQueue);
    this.eventQueue.drainCollisionEvents((a, b, started) => {
      if (started) this._onContact(a, b);
    });

    this.clock += DT;
    this.simTime += DT * scale;
    this.tick++;

    for (const pr of [...this.projectiles.values()]) {
      if (pr.remove) {
        this._removeProjectile(pr);
        continue;
      }
      const t = pr.body.translation();
      if (
        this.clock - pr.born > MATCH.projectileLifetime ||
        t.y < -2 ||
        Math.abs(t.x) > ARENA.roomHalfWidth + 3 ||
        Math.abs(t.z) > ARENA.roomHalfLength + 3
      ) {
        this._removeProjectile(pr);
      }
    }
    if (this.projectiles.size > MATCH.maxProjectiles) {
      for (const pr of this.projectiles.values()) {
        if (this.projectiles.size <= MATCH.maxProjectiles) break;
        this._removeProjectile(pr);
      }
    }

    this._updatePhase();
  }

  _onContact(h1, h2) {
    const a = this.colliderInfo.get(h1);
    const b = this.colliderInfo.get(h2);
    if (!a || !b) return;
    if (a.kind === 'proj') this._projectileImpact(a, b, h1, h2);
    if (b.kind === 'proj') this._projectileImpact(b, a, h2, h1);
    if (a.kind === 'head' && (b.kind === 'floor' || b.kind === 'wall' || b.kind === 'podium'))
      this._headImpact(a.team, b, h1, h2);
    else if (b.kind === 'head' && (a.kind === 'floor' || a.kind === 'wall' || a.kind === 'podium'))
      this._headImpact(b.team, a, h2, h1);
  }

  _contactInfo(hSelf, hOther, fallbackPos, relVel) {
    let pos = fallbackPos;
    let normal = null; // surface normal of "other", pointing back at "self"
    const c1 = this.world.getCollider(hSelf);
    const c2 = this.world.getCollider(hOther);
    if (c1 && c2) {
      this.world.contactPair(c1, c2, (m, flipped) => {
        if (m.numSolverContacts() > 0) {
          const sp = m.solverContactPoint(0);
          if (sp) pos = { x: sp.x, y: sp.y, z: sp.z };
        }
        const n = m.normal();
        // manifold normal points from its first collider to its second
        normal = flipped ? { x: n.x, y: n.y, z: n.z } : { x: -n.x, y: -n.y, z: -n.z };
      });
    }
    if (!normal || !Number.isFinite(normal.x) || Math.hypot(normal.x, normal.y, normal.z) < 0.5) {
      const l = Math.hypot(relVel.x, relVel.y, relVel.z) || 1;
      normal = { x: -relVel.x / l, y: -relVel.y / l, z: -relVel.z / l };
    }
    return { pos, normal };
  }

  _toHeadLocal(team, pos, normal) {
    const h = this.heads[team];
    const t = h.body.translation();
    const inv = qConj(h.body.rotation());
    return {
      lp: arr3(qRotate(inv, { x: pos.x - t.x, y: pos.y - t.y, z: pos.z - t.z })),
      ln: arr3(qRotate(inv, normal)),
    };
  }

  _projectileImpact(info, other, hSelf, hOther) {
    const pr = this.projectiles.get(info.id);
    if (!pr || pr.remove) return;
    const v = pr.pv;
    let ov = ZERO;
    if (other.kind === 'head') ov = this.heads[other.team].pv;
    else if (other.kind === 'proj') {
      const o = this.projectiles.get(other.id);
      if (o) ov = o.pv;
    }
    const rel = { x: v.x - ov.x, y: v.y - ov.y, z: v.z - ov.z };
    const speed = Math.hypot(rel.x, rel.y, rel.z);
    if (speed < 0.6) return;
    const { pos, normal } = this._contactInfo(hSelf, hOther, pr.body.translation(), rel);
    const team = other.kind === 'head' || other.kind === 'podium' ? other.team : -1;
    let local = null;
    if (other.kind === 'head') local = this._toHeadLocal(other.team, pos, normal);

    if (this.clock - pr.lastImpact > 0.06) {
      pr.lastImpact = this.clock;
      pr.impacts++;
      this._emit({
        type: 'impact',
        id: pr.id,
        item: pr.item.id,
        on: other.kind,
        other: other.kind === 'proj' ? other.id : undefined,
        team,
        speed: Math.round(speed * 100) / 100,
        pos: arr3(pos),
        n: arr3(normal),
        first: pr.impacts === 1,
      });
    }

    if (other.kind === 'head' && !pr.hitHeads[other.team] && speed > 1.0) {
      pr.hitHeads[other.team] = true;
      this._knockHead(other.team, pr.item, rel, speed);
      const thrower = this.getPlayer(pr.owner);
      if (thrower && other.team !== pr.team) thrower.hits++;
      this._emit({
        type: 'hit',
        id: pr.id,
        item: pr.item.id,
        team: other.team,
        by: pr.owner,
        byTeam: pr.team,
        speed: Math.round(speed * 100) / 100,
        pos: arr3(pos),
        lp: local.lp,
        ln: local.ln,
        first: pr.impacts <= 1,
      });
    }

    const splat = pr.item.splat;
    const brk = pr.item.break;
    if ((splat && speed >= splat.minSpeed) || (brk && speed >= brk.minSpeed)) {
      pr.remove = true;
      this._emit({
        type: splat ? 'splat' : 'break',
        id: pr.id,
        item: pr.item.id,
        kind: (splat || brk).kind,
        on: other.kind,
        team,
        speed: Math.round(speed * 100) / 100,
        pos: arr3(pos),
        n: arr3(normal),
        vel: arr3(v),
        lp: local ? local.lp : undefined,
        ln: local ? local.ln : undefined,
      });
    }
  }

  // Push a head after a hit. A linear impulse through the centre of mass
  // slides the head a predictable distance, so pushes add up hit after hit.
  // (Rocking is drawn by the client; physical rocking makes the stand dig in
  // and turns pushes into an all-or-nothing topple.)
  _knockHead(team, item, rel, speed) {
    const head = this.heads[team];
    const ref = lerp(item.speed[0], item.speed[1], 0.8);
    const f = clamp(speed / ref, 0.2, 1.5);
    const J = (item.knock || 1) * f * (head.def.absorb ?? 1) * (0.92 + this.rng() * 0.16);
    // mostly horizontal: a downward component would only press into the podium
    const hx = rel.x;
    const hz = rel.z;
    const hl = Math.hypot(hx, hz) || 1;
    const l = Math.hypot(rel.x, rel.y, rel.z) || 1;
    const horiz = hl / l; // how much of the hit was sideways
    const Jh = J * (0.35 + 0.65 * horiz);
    head.body.applyImpulse({ x: (hx / hl) * Jh, y: Math.max(0, rel.y / l) * J * 0.2, z: (hz / hl) * Jh }, true);
  }

  _headImpact(team, other, hSelf, hOther) {
    const h = this.heads[team];
    const v = h.pv;
    const speed = Math.hypot(v.x, v.y, v.z);
    if (speed < 0.5 || this.clock - this.lastHeadImpact[team] < 0.15) return;
    this.lastHeadImpact[team] = this.clock;
    const { pos, normal } = this._contactInfo(hSelf, hOther, h.body.translation(), v);
    this._emit({
      type: 'headImpact',
      team,
      on: other.kind,
      speed: Math.round(speed * 100) / 100,
      pos: arr3(pos),
      n: arr3(normal),
    });
  }

  // ---------------------------------------------------------------- rounds

  _setPhase(phase, duration) {
    this.phase = phase;
    this.phaseEnd = this.clock + duration;
    this._emit({
      type: 'phase',
      phase,
      round: this.round,
      score: [...this.score],
      end: Math.round(this.phaseEnd * 1000) / 1000,
    });
  }

  _updatePhase() {
    switch (this.phase) {
      case PHASE.COUNTDOWN:
        if (this.clock >= this.phaseEnd) this._setPhase(PHASE.PLAYING, this.roundTime);
        break;
      case PHASE.PLAYING: {
        const ko = [0, 1].map((t) => {
          const y = this.heads[t].body.translation().y;
          return !(y >= MATCH.koHeight); // also catches NaN
        });
        if (ko[0] || ko[1]) {
          const winner = ko[0] && ko[1] ? -1 : ko[0] ? 1 : 0;
          this._endRound(winner, 'ko');
        } else if (this.clock >= this.phaseEnd) {
          const d = [this.headDisplacement(0), this.headDisplacement(1)];
          let winner = -1;
          if (Math.abs(d[0] - d[1]) > 0.01) winner = d[0] > d[1] ? 1 : 0;
          this._endRound(winner, 'time', d);
        }
        break;
      }
      case PHASE.ROUND_OVER:
        if (this.clock >= this.phaseEnd) {
          if (Math.max(this.score[0], this.score[1]) >= this.roundsToWin) {
            this.matchWinner = this.score[0] > this.score[1] ? 0 : 1;
            this._setPhase(PHASE.MATCH_OVER, 0);
            this._emit({
              type: 'match',
              winner: this.matchWinner,
              score: [...this.score],
              stats: this.players.map((p) => ({
                id: p.id,
                name: p.name,
                team: p.team,
                hits: p.hits,
                throws: p.throws,
                bot: p.bot,
              })),
            });
          } else {
            this.round++;
            this._resetRound();
            this._setPhase(PHASE.COUNTDOWN, MATCH.countdown);
          }
        }
        break;
      default:
        break;
    }
  }

  _endRound(winner, reason, displacement) {
    if (winner >= 0) this.score[winner]++;
    if (reason === 'ko') this.slowMoUntil = this.clock + MATCH.slowMoTime;
    this._emit({
      type: 'round',
      winner,
      reason,
      round: this.round,
      score: [...this.score],
      displacement: displacement ? displacement.map((d) => Math.round(d * 1000) / 1000) : undefined,
    });
    this._setPhase(PHASE.ROUND_OVER, MATCH.roundOverTime);
  }

  _resetRound() {
    for (const pr of [...this.projectiles.values()]) this._removeProjectile(pr);
    this._resetHead(0);
    this._resetHead(1);
    for (const p of this.players) p.cooldowns = {};
    this.slowMoUntil = 0;
    this._emit({ type: 'reset', round: this.round });
  }

  // Ends the match early (e.g. the opponent left).
  forfeit(losingTeam) {
    if (this.phase === PHASE.MATCH_OVER) return;
    this.matchWinner = 1 - losingTeam;
    this._setPhase(PHASE.MATCH_OVER, 0);
    this._emit({
      type: 'match',
      winner: this.matchWinner,
      score: [...this.score],
      forfeit: true,
      stats: this.players.map((p) => ({ id: p.id, name: p.name, team: p.team, hits: p.hits, throws: p.throws, bot: p.bot })),
    });
  }

  // ---------------------------------------------------------------- output

  _emit(ev) {
    ev.t = Math.round(this.clock * 1000) / 1000;
    this.events.push(ev);
  }

  drainEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }

  snapshot() {
    const heads = this.heads.map((h) => {
      const t = h.body.translation();
      const q = h.body.rotation();
      return [t.x, t.y, t.z, q.x, q.y, q.z, q.w];
    });
    const projs = [];
    for (const pr of this.projectiles.values()) {
      const t = pr.body.translation();
      const q = pr.body.rotation();
      projs.push([pr.id, pr.itemIndex, t.x, t.y, t.z, q.x, q.y, q.z, q.w]);
    }
    return {
      tick: this.tick,
      clock: this.clock,
      phase: this.phase,
      phaseEnd: this.phaseEnd,
      round: this.round,
      score: [this.score[0], this.score[1]],
      timeScale: this.timeScale,
      heads,
      projs,
    };
  }

  dispose() {
    this.eventQueue.free?.();
    this.world.free();
  }
}
