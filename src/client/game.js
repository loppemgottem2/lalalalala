// The match view: binds a host's state to the 3D scene, turns events into
// effects and sound, and handles aiming, the trajectory preview, the held
// object and the camera.

import * as THREE from 'three';
import { Arena } from './gfx/arena.js';
import { createHead } from './gfx/headModel.js';
import { createItemModel } from './gfx/itemModels.js';
import { Effects } from './gfx/effects.js';
import { audio } from './audio.js';
import { ITEMS, getItem } from '../shared/items.js';
import {
  ARENA,
  PHASE,
  DT,
  TEAM_COLORS,
  TEAM_NAMES,
  podiumCenter,
  throwerFrame,
  teamSign,
  clamp,
  lerp,
} from '../shared/constants.js';

const HW = ARENA.roomHalfWidth;
const HL = ARENA.roomHalfLength;
const G = -9.81;
const BASE_FOV = 46;
const ZOOM_FOV = 21;

// head wobble springs: natural frequency (Hz), damping ratio, kick per N*s/kg,
// and vertex jiggle amplitude (m per N*s)
const WOBBLE = {
  foam: { f: 6.5, z: 0.22, kick: 4.2, jig: 0.00045 },
  gel: { f: 3.6, z: 0.16, kick: 4.6, jig: 0.0022 },
  wood: { f: 8, z: 0.3, kick: 3.6, jig: 0 },
  dummy: { f: 6, z: 0.3, kick: 3.8, jig: 0.0002 },
  metal: { f: 9.5, z: 0.32, kick: 3.0, jig: 0 },
};

const HARD_ITEMS = new Set(['baseball', 'brick', 'mug', 'wrench', 'pan', 'bowling', 'anvil']);
const METAL_ITEMS = new Set(['wrench', 'pan', 'anvil']);
const HEAVY_ITEMS = new Set(['brick', 'watermelon', 'pan', 'bowling', 'anvil']);
const DENT_SIZE = { baseball: 0.045, brick: 0.075, mug: 0.055, wrench: 0.06, pan: 0.09, bowling: 0.1, anvil: 0.15 };

function itemRadius(it) {
  const s = it.shape;
  if (s.type === 'ball') return s.r;
  if (s.type === 'box') return Math.max(s.hx, s.hy, s.hz) * 0.6;
  if (s.type === 'cylinder') return Math.max(s.r, s.hh) * 0.75;
  return 0.12;
}

function makeLabel(text, color) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.font = '800 54px system-ui, Arial, sans-serif';
  const w = Math.min(500, ctx.measureText(text).width + 60);
  ctx.fillStyle = 'rgba(10,12,16,0.72)';
  const x0 = (512 - w) / 2;
  ctx.beginPath();
  ctx.roundRect(x0, 22, w, 84, 42);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillRect(x0 + 26, 50, 10, 28);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256 + 12, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sprite.scale.set(1.0, 0.25, 1);
  sprite.renderOrder = 5;
  return sprite;
}

export class Game {
  constructor(renderer, hud, input) {
    this.r = renderer;
    this.hud = hud;
    this.input = input;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0d0e10);
    this.camera = new THREE.PerspectiveCamera(BASE_FOV, innerWidth / innerHeight, 0.02, 70);
    this.scene.add(this.camera);
    this.arena = new Arena(renderer);
    this.scene.add(this.arena.group);
    this.arena.setShadowQuality(renderer.quality.shadowSize);
    this.effects = new Effects(this.scene, { surfaceY: (p) => this.surfaceY(p) });
    this.heads = [null, null];
    this.headFx = [null, null];
    this.projMeshes = new Map();
    this.host = null;
    this.mode = 'idle';
    this.time = 0;
    this.shake = 0;
    this.ledFlash = [0, 0];
    this.labels = [];
    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.camPos = new THREE.Vector3(0, 2.6, 8);
    this.camLook = new THREE.Vector3(0, 1.1, 0);
    this.fov = BASE_FOV;
    this.koCam = null;
    this.selected = 0;
    this.loadout = [];
    this.settings = { arc: 'full', autoSwitch: true };
    this.onMatchEnd = null;
    this._buildAimHelpers();
    this._buildViewModel();
    renderer.setScene(this.scene, this.camera);

    input.onFire = (p) => this._fire(p);
    input.onSelect = (i) => {
      if (i < this.loadout.length) this.select(i);
    };
    input.onCycle = (d) => this.cycle(d);
    hud.onSlot = (i) => this.select(i);
  }

  surfaceY(p) {
    for (const team of [0, 1]) {
      const c = podiumCenter(team);
      if (Math.hypot(p.x - c.x, p.z - c.z) < ARENA.podiumRadius && p.y > ARENA.podiumHeight - 0.05) return ARENA.podiumHeight;
    }
    return 0;
  }

  setQuality(q) {
    this.arena.setShadowQuality(q.shadowSize);
  }

  // ---------------------------------------------------------------- setup

  _buildAimHelpers() {
    const dotMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.arcDots = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), dotMat, 64);
    this.arcDots.frustumCulled = false;
    this.arcDots.count = 0;
    this.arcDots.renderOrder = 4;
    for (let i = 0; i < 64; i++) this.arcDots.setColorAt(i, new THREE.Color(1, 1, 1));
    this.scene.add(this.arcDots);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.landing = new THREE.Mesh(new THREE.RingGeometry(0.075, 0.1, 48), ringMat);
    this.landing.renderOrder = 4;
    this.landing.visible = false;
    this.scene.add(this.landing);
  }

  _buildViewModel() {
    this.vm = new THREE.Group();
    this.camera.add(this.vm);
    this.vmState = { id: null, obj: null, out: 1, release: 0, spin: 0 };
    this.vmFit = new Map();
  }

  _setHeads(teamHead) {
    for (const team of [0, 1]) {
      if (this.heads[team]) {
        this.effects.clearHead(this.heads[team]);
        this.scene.remove(this.heads[team].root);
      }
      const h = createHead(teamHead[team]);
      this.scene.add(h.root);
      this.heads[team] = h;
      this.headFx[team] = {
        tilt: new THREE.Vector2(),
        tiltVel: new THREE.Vector2(),
        jig: 99,
        cfg: WOBBLE[teamHead[team]] || WOBBLE.foam,
        mass: 6,
      };
    }
  }

  _clearProjectiles() {
    for (const m of this.projMeshes.values()) this.scene.remove(m);
    this.projMeshes.clear();
  }

  _clearLabels() {
    for (const l of this.labels) {
      this.scene.remove(l);
      l.material.map.dispose();
      l.material.dispose();
    }
    this.labels = [];
  }

  /** Start showing a match. attract = background bots-only demo on the title screen. */
  start(host, { attract = false, settings } = {}) {
    if (this.host && this.host !== host) this.host.dispose?.();
    this.host = host;
    this.mode = attract ? 'attract' : 'match';
    if (settings) this.settings = settings;
    const info = host.info;
    this._setHeads(info.teamHead);
    this._clearProjectiles();
    this.effects.clearWorld();
    this.koCam = null;
    this.matchOver = false;
    this.stats = { hits: 0, throws: 0, kos: 0, roundsWon: 0 };
    this._countKey = null;
    this._clearLabels();
    const me = info.players.find((p) => p.id === info.you);
    this.loadout = me ? me.loadout.slice() : [];
    for (const p of info.players) {
      if (p.id === info.you || attract) continue;
      const f = throwerFrame(p.team, p.slot);
      const label = makeLabel(p.name, TEAM_COLORS[p.team]);
      label.position.set(f.cam.x, f.cam.y + 0.42, f.cam.z);
      this.scene.add(label);
      this.labels.push(label);
    }
    host.onRestart = () => this._onRestart();
    if (attract) {
      this.input.enabled = false;
      this.hud.hide();
      this.vm.visible = false;
    } else {
      this.input.enabled = true;
      this.hud.setup(info, this.loadout);
      this.hud.show();
      this.vm.visible = true;
      this.selected = -1;
      this.select(0);
      const f = throwerFrame(info.team, info.slot);
      this.camPos.set(f.cam.x, f.cam.y, f.cam.z);
      const ec = podiumCenter(1 - info.team);
      this.camLook.set(ec.x, ARENA.podiumHeight + 0.18, ec.z);
    }
    this.arena.setLedIntensity(0, 5);
    this.arena.setLedIntensity(1, 5);
  }

  stop() {
    if (this.host) this.host.dispose?.();
    this.host = null;
    this.mode = 'idle';
    this.input.enabled = false;
    this.input.cancel();
    this.hud.hide();
    this._clearProjectiles();
    this.arcDots.count = 0;
    this.landing.visible = false;
  }

  _onRestart() {
    this._clearProjectiles();
    this.effects.clearWorld();
    for (const h of this.heads) if (h) this.effects.clearHead(h);
    this.koCam = null;
    this.matchOver = false;
    this.stats = { hits: 0, throws: 0, kos: 0, roundsWon: 0 };
    if (this.mode === 'match') {
      this.hud.setup(this.host.info, this.loadout);
      this.input.enabled = true;
      this.select(0);
    }
  }

  get audible() {
    return this.mode === 'match';
  }

  // ---------------------------------------------------------------- items

  select(i) {
    if (!this.loadout.length) return;
    i = ((i % this.loadout.length) + this.loadout.length) % this.loadout.length;
    if (i === this.selected) return;
    this.selected = i;
    this.hud.select(i);
    if (this.mode === 'match') audio.click();
  }

  cycle(d) {
    this.select(this.selected + d);
  }

  _autoSwitch() {
    if (!this.settings.autoSwitch || !this.host) return;
    const n = this.loadout.length;
    for (let k = 1; k <= n; k++) {
      const i = (this.selected + k) % n;
      if (this.host.cooldownLeft(this.loadout[i]) <= 0.001) {
        this.select(i);
        return;
      }
    }
  }

  // ---------------------------------------------------------------- aiming

  _frame() {
    const info = this.host.info;
    return throwerFrame(info.team, info.slot);
  }

  /** Unit launch direction from the hand toward the point under the reticle. */
  aimDirection() {
    const info = this.host.info;
    const frame = this._frame();
    const rect = this.r.renderer.domElement.getBoundingClientRect();
    this.ndc.set(
      ((this.input.aim.x - rect.left) / rect.width) * 2 - 1,
      -((this.input.aim.y - rect.top) / rect.height) * 2 + 1,
    );
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const ray = this.raycaster.ray;
    const ez = podiumCenter(1 - info.team).z;
    let t = (ez - ray.origin.z) / ray.direction.z;
    if (!(t > 0.5) || !Number.isFinite(t)) t = 9;
    const P = ray.origin.clone().addScaledVector(ray.direction, t);
    const d = P.sub(new THREE.Vector3(frame.hand.x, frame.hand.y, frame.hand.z)).normalize();
    // never straight up or backwards: the server requires a forward throw
    const f = d.x * frame.fwd.x + d.z * frame.fwd.z;
    if (f < 0.3) {
      const h = Math.hypot(d.x, d.z) || 1;
      const hx = f <= 0 ? frame.fwd.x : d.x / h;
      const hz = f <= 0 ? frame.fwd.z : d.z / h;
      d.set(hx * 0.3, Math.sign(d.y || 1) * Math.sqrt(1 - 0.09), hz * 0.3);
    }
    return d;
  }

  /** Simulate a throw the way the physics does (semi-implicit Euler at 60 Hz). */
  _predict(item, dir, power, state) {
    const frame = this._frame();
    const speed = lerp(item.speed[0], item.speed[1], power);
    const p = new THREE.Vector3(frame.hand.x, frame.hand.y, frame.hand.z);
    const v = dir.clone().multiplyScalar(speed);
    const damp = 1 / (1 + DT * (item.drag || 0));
    const r = itemRadius(item);
    const pts = [p.clone()];
    const enemy = 1 - this.host.info.team;
    const hc = this.host.headAimPoint(enemy);
    let hit = null;
    for (let i = 0; i < 240 && !hit; i++) {
      v.y += G * DT;
      v.multiplyScalar(damp);
      p.addScaledVector(v, DT);
      pts.push(p.clone());
      // head (approximate sphere around the middle of the head)
      if (hc) {
        const dx = p.x - hc.x;
        const dy = p.y - (hc.y + 0.02);
        const dz = p.z - hc.z;
        if (dx * dx + dy * dy * 0.6 + dz * dz < (0.15 + r) ** 2) {
          hit = { pos: p.clone(), normal: new THREE.Vector3(dx, dy, dz).normalize(), head: true };
          break;
        }
      }
      for (const team of [0, 1]) {
        const c = podiumCenter(team);
        const rr = Math.hypot(p.x - c.x, p.z - c.z);
        if (rr < ARENA.podiumRadius + r && p.y < ARENA.podiumHeight + r) {
          const top = p.y > ARENA.podiumHeight - 0.02;
          hit = {
            pos: top ? new THREE.Vector3(p.x, ARENA.podiumHeight, p.z) : p.clone(),
            normal: top ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(p.x - c.x, 0, p.z - c.z).normalize(),
          };
        }
      }
      if (hit) break;
      if (p.y < r) hit = { pos: new THREE.Vector3(p.x, 0, p.z), normal: new THREE.Vector3(0, 1, 0) };
      else if (Math.abs(p.x) > HW - r) hit = { pos: p.clone(), normal: new THREE.Vector3(-Math.sign(p.x), 0, 0) };
      else if (Math.abs(p.z) > HL - r) hit = { pos: p.clone(), normal: new THREE.Vector3(0, 0, -Math.sign(p.z)) };
    }
    return { pts, hit };
  }

  _updateAim(s) {
    const show = this.mode === 'match' && this.settings.arc !== 'off' && s.phase !== PHASE.MATCH_OVER && !this.matchOver;
    const id = this.loadout[this.selected];
    if (!show || !id) {
      this.arcDots.count = 0;
      this.landing.visible = false;
      return;
    }
    const item = getItem(id);
    const charging = this.input.charging;
    const power = charging ? this.input.power() : 0.5;
    const dir = this.aimDirection();
    const { pts, hit } = this._predict(item, dir, power, s);
    // distribute dots along the path
    const short = this.settings.arc === 'short';
    let total = 0;
    const seg = [];
    for (let i = 1; i < pts.length; i++) {
      const l = pts[i].distanceTo(pts[i - 1]);
      seg.push(l);
      total += l;
    }
    const maxLen = short ? Math.min(total, 3.2) : total;
    const spacing = 0.28;
    let n = 0;
    let acc = 0.45; // skip the first bit near the hand
    let i = 0;
    let along = 0;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const col = new THREE.Color();
    const alpha = charging ? 1 : 0.45;
    while (acc < maxLen && n < 64 && i < seg.length) {
      while (i < seg.length && along + seg[i] < acc) {
        along += seg[i];
        i++;
      }
      if (i >= seg.length) break;
      const t = (acc - along) / seg[i];
      pos.copy(pts[i]).lerp(pts[i + 1], t);
      const fade = short ? 1 - acc / maxLen : 1 - 0.55 * (acc / maxLen);
      const size = 0.011 + 0.004 * (acc / Math.max(1, total));
      sc.setScalar(size);
      m.compose(pos, q, sc);
      this.arcDots.setMatrixAt(n, m);
      col.setScalar(fade * alpha * 0.85);
      this.arcDots.setColorAt(n, col);
      n++;
      acc += spacing;
    }
    this.arcDots.count = n;
    this.arcDots.instanceMatrix.needsUpdate = true;
    if (this.arcDots.instanceColor) this.arcDots.instanceColor.needsUpdate = true;
    if (hit && !short) {
      this.landing.visible = true;
      this.landing.position.copy(hit.pos).addScaledVector(hit.normal, 0.012);
      this.landing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), hit.normal);
      const pulse = 1 + Math.sin(this.time * 9) * 0.08;
      this.landing.scale.setScalar(hit.head ? 1.25 * pulse : pulse);
      this.landing.material.color.set(hit.head ? 0xff4a3d : 0xffffff);
      this.landing.material.opacity = charging ? 0.95 : 0.5;
    } else this.landing.visible = false;
  }

  _fire(power) {
    if (this.mode !== 'match' || !this.host || this.matchOver) return;
    const id = this.loadout[this.selected];
    if (!id) return;
    if (!this.host.canThrow()) {
      if (this.host.phase === PHASE.COUNTDOWN) this.hud.toast('Wait for it…', 900);
      return;
    }
    const left = this.host.cooldownLeft(id);
    if (left > 0.05) {
      this.hud.toast(`${getItem(id).name} ready in ${left.toFixed(1)}s`, 900);
      const slot = this.hud.slots[this.selected];
      if (slot) {
        slot.el.classList.remove('shake');
        void slot.el.offsetWidth;
        slot.el.classList.add('shake');
      }
      return;
    }
    const dir = this.aimDirection();
    if (this.host.throw(id, dir, power)) {
      this.vmState.release = 1;
      audio.whoosh(null, 0.6 + power * 0.6);
      setTimeout(() => this._autoSwitch(), 60);
    }
  }

  // ---------------------------------------------------------------- view model

  _updateViewModel(dt) {
    const st = this.vmState;
    const id = this.mode === 'match' ? this.loadout[this.selected] : null;
    if (id !== st.id) {
      if (st.obj) this.vm.remove(st.obj);
      st.obj = null;
      st.id = id;
      st.out = 1;
      if (id) {
        const model = createItemModel(id, 2);
        model.traverse((o) => {
          if (o.isMesh) {
            o.castShadow = false;
            o.receiveShadow = false;
          }
          o.userData.noAO = true;
        });
        let fit = this.vmFit.get(id);
        if (!fit) {
          const sphere = new THREE.Box3().setFromObject(model).getBoundingSphere(new THREE.Sphere());
          fit = { s: Math.min(1.15, 0.038 / sphere.radius), c: sphere.center.clone() };
          this.vmFit.set(id, fit);
        }
        const holder = new THREE.Group();
        model.position.copy(fit.c).multiplyScalar(-1);
        holder.add(model);
        holder.scale.setScalar(fit.s);
        st.obj = holder;
        this.vm.add(holder);
      }
    }
    if (!st.obj) return;
    const ready = this.host && this.host.cooldownLeft(id) <= 0.001 && st.release <= 0;
    const target = ready ? 0 : 1;
    st.out += (target - st.out) * Math.min(1, dt * (ready ? 9 : 14));
    if (st.release > 0) st.release = Math.max(0, st.release - dt * 5);
    const power = this.input.charging ? this.input.power() : 0;
    st.spin += dt * (0.6 + power * 2);
    const bob = Math.sin(this.time * 2.2) * 0.004;
    const pull = power * power;
    const swing = st.release > 0 ? 1 - st.release : 0;
    const zoomK = this.input.zoom ? 1 : 0;
    st.obj.position.set(
      0.2 + pull * 0.04 - swing * 0.1,
      -0.15 + bob + pull * 0.03 - st.out * 0.2 - swing * 0.05,
      -0.52 + pull * 0.07 - swing * 0.25,
    );
    st.obj.position.x += zoomK * 0.08;
    st.obj.position.y -= zoomK * 0.08;
    st.obj.rotation.set(0.35 + pull * 0.6, st.spin, 0.15 - pull * 0.3);
    st.obj.visible = st.out < 0.98;
  }

  // ---------------------------------------------------------------- frame

  update(dt) {
    this.time += dt;
    const host = this.host;
    if (!host) {
      this._idleCamera(dt);
      return;
    }
    host.update(dt);
    const s = host.state();
    if (!s) {
      this._idleCamera(dt);
      return;
    }
    this.lastState = s;

    for (const e of host.events()) this._onEvent(e, s);

    // heads
    for (const team of [0, 1]) {
      const h = this.heads[team];
      const hs = s.heads[team];
      if (!h || !hs) continue;
      h.root.position.set(hs[0], hs[1], hs[2]);
      h.root.quaternion.set(hs[3], hs[4], hs[5], hs[6]);
      this._wobble(team, dt * s.timeScale);
    }

    // projectiles
    const seen = new Set();
    for (const p of s.projs) {
      const id = p[0];
      seen.add(id);
      let m = this.projMeshes.get(id);
      if (!m) {
        const it = ITEMS[p[1]];
        if (!it) continue;
        m = createItemModel(it.id, id);
        this.scene.add(m);
        this.projMeshes.set(id, m);
      }
      m.position.set(p[2], p[3], p[4]);
      m.quaternion.set(p[5], p[6], p[7], p[8]);
    }
    for (const [id, m] of this.projMeshes) {
      if (!seen.has(id)) {
        this.scene.remove(m);
        this.projMeshes.delete(id);
      }
    }

    this.effects.update(dt * s.timeScale);

    // LEDs flash when a head is hit
    for (const team of [0, 1]) {
      this.ledFlash[team] = Math.max(0, this.ledFlash[team] - dt * 3);
      this.arena.setLedIntensity(team, 5 + this.ledFlash[team] * 18);
    }

    this._countdown(s);
    this._scoreboard(s);
    this._camera(dt, s);
    this._updateViewModel(dt);
    if (this.mode === 'match') {
      this._updateAim(s);
      const aiming = !this.matchOver && !this.koCam && (s.phase === PHASE.PLAYING || s.phase === PHASE.COUNTDOWN);
      this.hud.update(s, host, this.input, { showCross: aiming });
      this.vm.visible = aiming;
    } else {
      this.arcDots.count = 0;
      this.landing.visible = false;
    }
    audio.setListener(this.camera);
  }

  _wobble(team, dt) {
    const fx = this.headFx[team];
    const h = this.heads[team];
    if (!fx || !h) return;
    const w = 2 * Math.PI * fx.cfg.f;
    const steps = Math.max(1, Math.ceil(dt / 0.004));
    const sdt = dt / steps;
    for (let i = 0; i < steps; i++) {
      const ax = -w * w * fx.tilt.x - 2 * fx.cfg.z * w * fx.tiltVel.x;
      const ay = -w * w * fx.tilt.y - 2 * fx.cfg.z * w * fx.tiltVel.y;
      fx.tiltVel.x += ax * sdt;
      fx.tiltVel.y += ay * sdt;
      fx.tilt.x += fx.tiltVel.x * sdt;
      fx.tilt.y += fx.tiltVel.y * sdt;
    }
    const ang = Math.min(0.4, fx.tilt.length());
    if (ang > 1e-5) {
      // world axis = up x tilt; convert into the head's local frame
      const axis = new THREE.Vector3(fx.tilt.y, 0, -fx.tilt.x).normalize();
      axis.applyQuaternion(h.root.quaternion.clone().invert());
      h.pivot.quaternion.setFromAxisAngle(axis, ang);
    } else h.pivot.quaternion.identity();
    const u = h.material.userData.uniforms;
    if (u && u.uJiggle) {
      fx.jig += dt;
      u.uJiggle.value.w = fx.jig;
    }
  }

  _kickHead(team, dirWorld, strength, localPos) {
    const fx = this.headFx[team];
    const h = this.heads[team];
    if (!fx || !h) return;
    const hd = new THREE.Vector2(dirWorld.x, dirWorld.z);
    if (hd.lengthSq() < 1e-6) return;
    hd.normalize().multiplyScalar(strength * fx.cfg.kick);
    fx.tiltVel.add(hd);
    const u = h.material.userData.uniforms;
    if (u && u.uJiggle && fx.cfg.jig > 0) {
      const local = new THREE.Vector3(dirWorld.x, dirWorld.y * 0.3, dirWorld.z)
        .normalize()
        .applyQuaternion(h.root.quaternion.clone().invert());
      const amp = Math.min(0.02, fx.cfg.jig * strength * 6);
      u.uJiggle.value.set(local.x * amp, local.y * amp, local.z * amp, 0);
      if (localPos) u.uJiggleAt.value.fromArray(localPos);
      fx.jig = 0;
    }
  }

  // ---------------------------------------------------------------- events

  _onEvent(e, s) {
    const info = this.host.info;
    const loud = this.audible;
    const myTeam = info.team;
    switch (e.type) {
      case 'throw': {
        if (e.pid === info.you) this.stats.throws++;
        else if (loud) audio.whoosh(e.pos, 0.8);
        break;
      }
      case 'impact': {
        const it = getItem(e.item);
        if (!it) break;
        const bursts = (it.splat && e.speed >= it.splat.minSpeed) || (it.break && e.speed >= it.break.minSpeed);
        if (loud && !bursts) {
          if (e.first || e.speed > 3) audio.impact(e.item, e.on, e.pos, e.speed);
          else audio.bounce(e.item, e.pos, e.speed);
        }
        if (e.on === 'head') {
          const ht = info.teamHead[e.team];
          if (METAL_ITEMS.has(e.item) && (ht === 'metal' || ht === 'dummy') && e.speed > 4) this.effects.sparksAt(e.pos, e.n, 16);
          if (HARD_ITEMS.has(e.item) && e.speed > 5) {
            if (ht === 'foam') this.effects.crumbs(e.pos, e.n, 0xf4f2ec, Math.round(6 + it.mass * 4));
            else if (ht === 'wood') this.effects.crumbs(e.pos, e.n, 0x9a6a3a, 5);
          }
        } else if ((e.on === 'floor' || e.on === 'podium') && HEAVY_ITEMS.has(e.item) && e.speed > 3) {
          this.effects.dust(e.pos, Math.min(2, it.mass / 2));
          if (METAL_ITEMS.has(e.item) && e.speed > 6) this.effects.sparksAt(e.pos, e.n, 8);
        } else if (e.on === 'wall' && e.speed > 6 && HEAVY_ITEMS.has(e.item)) {
          this.effects.dust(e.pos, 0.8, 0xbfc3c8);
        }
        break;
      }
      case 'hit': {
        const it = getItem(e.item);
        const h = this.heads[e.team];
        if (!it || !h) break;
        const pr = this.projMeshes.get(e.id);
        const dir = new THREE.Vector3(-e.ln[0], -e.ln[1], -e.ln[2]).applyQuaternion(h.root.quaternion);
        if (pr) {
          // direction the object was travelling is better than the surface normal
          const toHead = h.root.position.clone().sub(pr.position);
          if (toHead.lengthSq() > 1e-6) dir.copy(toHead.normalize());
        }
        const ref = lerp(it.speed[0], it.speed[1], 0.8);
        const strength = (it.knock * clamp(e.speed / ref, 0.2, 1.5)) / 6;
        this._kickHead(e.team, dir, strength, e.lp);
        this.ledFlash[e.team] = Math.min(1, 0.4 + strength);
        const ht = info.teamHead[e.team];
        if (DENT_SIZE[e.item] && (ht === 'foam' || (ht === 'wood' && it.mass > 1)) && e.speed > 5) {
          this.effects.headDecal(h, e.lp, e.ln, 'dent', DENT_SIZE[e.item] * (ht === 'wood' ? 0.6 : 1));
        }
        if (this.mode === 'match') {
          if (e.by === info.you && e.team !== myTeam) {
            this.stats.hits++;
            const sp = this._toScreen(e.pos);
            if (sp) this.hud.hitMarker(sp.x, sp.y, strength > 0.9 ? 'SMASH!' : 'HIT', strength > 0.9 ? 'big' : 'hit');
            audio.hitConfirm();
          } else if (e.team === myTeam) {
            this.hud.hurt(strength);
            this.shake = Math.max(this.shake, 0.1 + strength * 0.25);
          }
        }
        break;
      }
      case 'splat': {
        this.effects.splash(e.kind, e.pos, e.n, e.vel, e.item === 'pie' ? 1.6 : e.item === 'egg' ? 0.7 : 1);
        if (e.on === 'head' && e.lp && this.heads[e.team]) {
          this.effects.headDecal(this.heads[e.team], e.lp, e.ln, e.kind, e.item === 'pie' ? 0.2 : e.item === 'egg' ? 0.09 : 0.13);
        } else if (e.on === 'floor' || e.on === 'wall' || e.on === 'podium') {
          this.effects.surfaceDecal(e.pos, e.n, e.kind, e.item === 'pie' ? 0.42 : e.item === 'egg' ? 0.2 : 0.3);
        }
        if (loud) audio.splat(e.item, e.pos, e.speed);
        break;
      }
      case 'break': {
        if (e.kind === 'melon') {
          this.effects.splash('melon', e.pos, e.n, e.vel, 2.2);
          if (e.on === 'head' && e.lp && this.heads[e.team]) this.effects.headDecal(this.heads[e.team], e.lp, e.ln, 'melon', 0.22);
          else if (e.on !== 'proj') this.effects.surfaceDecal(e.pos, e.n, 'melon', 0.55);
          if (loud) audio.splat('watermelon', e.pos, e.speed);
        } else {
          const color = e.item === 'mug' ? 0xf0eee8 : 0xdddddd;
          this.effects.shatter(e.pos, e.vel, color);
          if (loud) audio.shatter(e.pos, e.speed);
        }
        break;
      }
      case 'headImpact': {
        if (loud) audio.headSound(info.teamHead[e.team], e.pos, e.speed);
        if (e.on === 'floor' && e.speed > 1.5) this.effects.dust(e.pos, Math.min(2, e.speed / 3));
        if (e.speed > 1.2) this._kickHead(e.team, new THREE.Vector3(Math.random() - 0.5, 0, Math.random() - 0.5), 0.3);
        break;
      }
      case 'phase': {
        if (e.phase === PHASE.COUNTDOWN && this.mode === 'match') {
          this.hud.banner(`ROUND ${e.round}`, `First to ${info.roundsToWin}`, 'round', 1400);
        } else if (e.phase === PHASE.PLAYING && this.mode === 'match') {
          this.hud.banner('GO!', '', 'go', 700);
          if (loud) audio.beep(true);
        }
        break;
      }
      case 'round': {
        const lost = e.winner >= 0 ? 1 - e.winner : -1;
        if (e.reason === 'ko' && lost >= 0) {
          this.koCam = { team: lost, t: 0 };
          if (e.winner === myTeam) this.stats.kos++;
        }
        if (e.winner === myTeam) this.stats.roundsWon++;
        if (this.mode === 'match') {
          const who = e.winner < 0 ? 'DRAW' : e.winner === myTeam ? 'YOU WIN THE ROUND' : `${TEAM_NAMES[e.winner].toUpperCase()} WINS THE ROUND`;
          const title = e.reason === 'ko' ? 'KNOCKOUT!' : "TIME'S UP";
          const cls = e.winner === myTeam ? 'good' : e.winner < 0 ? '' : 'bad';
          this.hud.banner(title, who, cls, 3200);
          if (loud) audio.horn();
          if (lost === myTeam && e.reason === 'ko') this.shake = 0.5;
        }
        break;
      }
      case 'reset': {
        for (const h of this.heads) if (h) this.effects.clearHead(h);
        for (const fx of this.headFx) {
          if (!fx) continue;
          fx.tilt.set(0, 0);
          fx.tiltVel.set(0, 0);
        }
        this.koCam = null;
        if (this.mode === 'match') this._autoSwitch();
        break;
      }
      case 'match': {
        this.matchOver = true;
        this.input.cancel();
        if (this.mode === 'match') {
          const won = e.winner === myTeam;
          if (loud) (won ? audio.win() : audio.lose());
          this.hud.banner(won ? 'VICTORY' : 'DEFEAT', e.forfeit ? 'Opponent left the match' : `${e.score[0]} – ${e.score[1]}`, won ? 'good' : 'bad', 0);
          setTimeout(() => this.onMatchEnd?.(e, this.stats), e.forfeit ? 1200 : 2600);
        } else {
          // attract mode: start a new demo match
          setTimeout(() => this.host && this.mode === 'attract' && this.host.rematch(), 2500);
        }
        break;
      }
      default:
        break;
    }
  }

  _toScreen(pos) {
    const v = new THREE.Vector3().fromArray(pos).project(this.camera);
    if (v.z > 1) return null;
    const rect = this.r.renderer.domElement.getBoundingClientRect();
    return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
  }

  _countdown(s) {
    if (this.mode !== 'match' || s.phase !== PHASE.COUNTDOWN) {
      this._countKey = null;
      return;
    }
    const left = s.phaseEnd - s.clock;
    const n = Math.ceil(left);
    if (n >= 1 && n <= 3 && n !== this._countKey) {
      this._countKey = n;
      if (left < 2.95) {
        this.hud.banner(String(n), '', 'count', 800);
        if (this.audible) audio.beep(false);
      }
    }
  }

  _scoreboard(s) {
    let label = `ROUND ${s.round}`;
    let time = '0:00';
    if (s.phase === PHASE.PLAYING) {
      const t = Math.max(0, Math.ceil(s.phaseEnd - s.clock));
      time = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    } else if (s.phase === PHASE.COUNTDOWN) {
      time = String(Math.max(1, Math.ceil(s.phaseEnd - s.clock)));
      label = `ROUND ${s.round} · GET READY`;
    } else if (s.phase === PHASE.ROUND_OVER) {
      label = this.koCam ? 'KNOCKOUT' : "TIME'S UP";
    } else if (s.phase === PHASE.MATCH_OVER) {
      label = 'FINAL';
    }
    this.arena.drawScoreboard({ score: s.score, time, label });
  }

  // ---------------------------------------------------------------- camera

  _idleCamera(dt) {
    const a = this.time * 0.05;
    this.camera.position.set(Math.sin(a) * 7.5, 2.8, Math.cos(a) * 7.5);
    this.camera.lookAt(0, 1.05, 0);
  }

  _camera(dt, s) {
    const cam = this.camera;
    const k = 1 - Math.exp(-dt * 4);
    let fovTarget = BASE_FOV;
    if (this.mode === 'attract') {
      const a = this.time * 0.06;
      const target = new THREE.Vector3(Math.sin(a) * 6.8, 2.5 + Math.sin(a * 0.7) * 0.4, Math.cos(a) * 6.8);
      this.camPos.lerp(target, k);
      this.camLook.lerp(new THREE.Vector3(0, 1.05, 0), k);
      fovTarget = 50;
    } else if (this.koCam && s.phase === PHASE.ROUND_OVER) {
      const team = this.koCam.team;
      const c = podiumCenter(team);
      const sg = teamSign(team);
      const hs = s.heads[team];
      const side = this.host.info.team === team ? -1 : 1;
      const target = new THREE.Vector3(c.x + side * 2.1, 1.55, c.z + sg * 1.4);
      this.camPos.lerp(target, 1 - Math.exp(-dt * 2.5));
      this.camLook.lerp(new THREE.Vector3(hs[0], Math.max(0.3, hs[1] + 0.2), hs[2]), 1 - Math.exp(-dt * 6));
      fovTarget = 40;
    } else {
      const f = this._frame();
      const ec = podiumCenter(1 - this.host.info.team);
      const eh = s.heads[1 - this.host.info.team];
      const zoomed = this.input.zoom;
      const look = new THREE.Vector3(
        lerp(ec.x, eh[0], 0.5),
        ARENA.podiumHeight + (zoomed ? 0.26 : 0.18),
        lerp(ec.z, eh[2], 0.5),
      );
      // a little parallax toward the reticle so the view feels alive
      const rect = this.r.renderer.domElement.getBoundingClientRect();
      const nx = clamp(((this.input.aim.x - rect.left) / rect.width) * 2 - 1, -1, 1);
      const ny = clamp(-(((this.input.aim.y - rect.top) / rect.height) * 2 - 1), -1, 1);
      const z = zoomed ? 0.2 : 1;
      look.x += nx * 0.35 * teamSign(this.host.info.team) * z;
      look.y += ny * 0.22 * z;
      this.camPos.lerp(new THREE.Vector3(f.cam.x, f.cam.y, f.cam.z), 1 - Math.exp(-dt * 3));
      this.camLook.lerp(look, 1 - Math.exp(-dt * 5));
      fovTarget = this.input.zoom ? ZOOM_FOV : BASE_FOV;
    }
    this.fov += (fovTarget - this.fov) * (1 - Math.exp(-dt * 10));
    if (Math.abs(cam.fov - this.fov) > 0.01) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
    cam.position.copy(this.camPos);
    cam.lookAt(this.camLook);
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 1.6);
      const a = this.shake * this.shake * 0.06;
      cam.position.x += (Math.random() - 0.5) * a;
      cam.position.y += (Math.random() - 0.5) * a;
      cam.rotation.z += (Math.random() - 0.5) * a * 0.5;
    }
  }
}
