// Impact effects: splat/dent decals on heads and surfaces, droplets,
// debris chunks, sparks and dust puffs. Pure client-side visuals.

import * as THREE from 'three';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { splatTextures, dentTextures, puffTexture, glowTexture } from './textures.js';

const S = THREE.SRGBColorSpace;
const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

const SPLAT_COLORS = {
  tomato: [0xb3160b, 0xd8381a, 0xe6c46a],
  egg: [0xf6d23a, 0xf4f1e6],
  cream: [0xfbfaf4, 0xffffff],
  melon: [0xd8364a, 0x3b7a22, 0x1a1410],
  ceramic: [0xeeeeee],
  juice: [0xa1182a],
};

class ParticlePool {
  constructor(scene, geometry, material, capacity, { gravity = -9.8, drag = 0.4, bounce = 0.25 } = {}) {
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = false;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.capacity = capacity;
    this.gravity = gravity;
    this.drag = drag;
    this.bounce = bounce;
    this.p = [];
    const c = new THREE.Color();
    for (let i = 0; i < capacity; i++) this.mesh.setColorAt(i, c);
    scene.add(this.mesh);
  }

  spawn(pos, vel, { color = 0xffffff, size = 0.01, life = 1.5, spin = 10, stretch = 1, onLand = null } = {}) {
    if (this.p.length >= this.capacity) this.p.shift();
    this.p.push({
      pos: pos.clone(),
      vel: vel.clone(),
      color: new THREE.Color(color),
      size,
      life,
      max: life,
      rot: new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6),
      spin: new THREE.Vector3((Math.random() - 0.5) * spin, (Math.random() - 0.5) * spin, (Math.random() - 0.5) * spin),
      stretch,
      landed: false,
      onLand,
    });
  }

  update(dt, surfaceY) {
    const out = [];
    let n = 0;
    for (const q of this.p) {
      q.life -= dt;
      if (q.life <= 0) continue;
      if (!q.landed) {
        q.vel.y += this.gravity * dt;
        q.vel.multiplyScalar(Math.max(0, 1 - this.drag * dt));
        q.pos.addScaledVector(q.vel, dt);
        q.rot.x += q.spin.x * dt;
        q.rot.y += q.spin.y * dt;
        q.rot.z += q.spin.z * dt;
        const floor = surfaceY(q.pos);
        if (q.pos.y < floor + q.size * 0.5) {
          q.pos.y = floor + q.size * 0.5;
          if (q.onLand) {
            q.onLand(q);
            q.onLand = null;
          }
          if (Math.abs(q.vel.y) < 0.6 || this.bounce === 0) {
            q.landed = true;
            q.vel.set(0, 0, 0);
          } else {
            q.vel.y *= -this.bounce;
            q.vel.x *= 0.5;
            q.vel.z *= 0.5;
            q.spin.multiplyScalar(0.5);
          }
        }
      }
      out.push(q);
      const fade = Math.min(1, q.life / Math.min(0.4, q.max * 0.5));
      const s = q.size * fade;
      tmpQ.setFromEuler(q.rot);
      if (q.stretch !== 1 && !q.landed) {
        // stretch along the velocity (for sparks / streaks)
        const v = tmpV.copy(q.vel);
        const sp = v.length();
        if (sp > 0.01) tmpQ.setFromUnitVectors(UP, v.divideScalar(sp));
        tmpS.set(s, s * q.stretch * Math.min(1, sp / 6) + s, s);
      } else tmpS.set(s, s, s);
      tmpM.compose(q.pos, tmpQ, tmpS);
      this.mesh.setMatrixAt(n, tmpM);
      this.mesh.setColorAt(n, q.color);
      n++;
    }
    this.p = out;
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  clear() {
    this.p = [];
    this.mesh.count = 0;
  }
}

export class Effects {
  constructor(scene, { surfaceY }) {
    this.scene = scene;
    this.surfaceY = surfaceY; // (pos) => height of the surface under pos
    this.worldDecals = [];
    this.headDecals = new Map(); // headObj -> [mesh]
    this.puffs = [];

    this.splatMats = {};
    for (const kind of ['tomato', 'egg', 'cream', 'melon', 'juice']) {
      this.splatMats[kind] = [1, 2, 3].map((seed) => {
        const t = splatTextures(kind, seed);
        return new THREE.MeshPhysicalMaterial({
          map: t.map,
          normalMap: t.normalMap,
          normalScale: new THREE.Vector2(1.2, 1.2),
          roughness: kind === 'cream' ? 0.5 : 0.18,
          clearcoat: kind === 'cream' ? 0.2 : 0.8,
          clearcoatRoughness: 0.15,
          transparent: true,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
        });
      });
    }
    const dent = dentTextures();
    this.dentTex = dent;
    this.dentMats = new Map();

    const drop = new THREE.SphereGeometry(1, 8, 6);
    this.drops = new ParticlePool(
      scene,
      drop,
      new THREE.MeshPhysicalMaterial({ roughness: 0.15, clearcoat: 0.8 }),
      500,
      { drag: 0.3, bounce: 0 },
    );
    this.chunks = new ParticlePool(
      scene,
      new THREE.IcosahedronGeometry(1, 0),
      new THREE.MeshStandardMaterial({ roughness: 0.7, flatShading: true }),
      300,
      { drag: 0.2, bounce: 0.3 },
    );
    this.shards = new ParticlePool(
      scene,
      (() => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0.1, 0.3, 0.3, 0.05, 1, 0, 0, 0, 0.3, 0.05, 1, 1, 0.1, 0.3], 3));
        g.computeVertexNormals();
        return g;
      })(),
      new THREE.MeshPhysicalMaterial({ roughness: 0.15, clearcoat: 1, side: THREE.DoubleSide }),
      200,
      { drag: 0.1, bounce: 0.35 },
    );
    this.sparks = new ParticlePool(
      scene,
      new THREE.BoxGeometry(0.25, 1, 0.25),
      new THREE.MeshBasicMaterial({ color: 0xffc070, toneMapped: false, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }),
      200,
      { gravity: -6, drag: 1.5, bounce: 0.2 },
    );
    this.sparks.mesh.castShadow = false;

    this.puffTex = puffTexture();
    this.glowTex = glowTexture();
  }

  // ---------------------------------------------------------------- decals

  _dentMaterial(head) {
    const key = head.type;
    if (!this.dentMats.has(key)) {
      const base = head.material;
      const m = new THREE.MeshPhysicalMaterial({
        color: base.color ? base.color.clone().multiplyScalar(0.94) : 0xffffff,
        roughness: Math.min(1, (base.roughness ?? 0.6) + 0.05),
        metalness: base.metalness ?? 0,
        map: this.dentTex.map,
        normalMap: this.dentTex.normalMap,
        normalScale: new THREE.Vector2(1.5, 1.5),
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      });
      if (head.type === 'gel') {
        m.color.set(0xd9a85a);
        m.opacity = 0.35;
      }
      this.dentMats.set(key, m);
    }
    return this.dentMats.get(key);
  }

  /** Decal in head-local space. kind: tomato|egg|cream|melon|juice|dent */
  headDecal(head, localPos, localNormal, kind, size = 0.09) {
    const geo = head.mesh.geometry;
    if (!this._proxy || this._proxy.geometry !== geo) {
      this._proxy = new THREE.Mesh(geo);
      this._proxy.updateMatrixWorld(true);
    }
    const p = new THREE.Vector3().fromArray(localPos);
    const n = new THREE.Vector3().fromArray(localNormal).normalize();
    // push the projector a little off the surface
    const helper = new THREE.Object3D();
    helper.position.copy(p);
    helper.lookAt(p.clone().add(n));
    helper.rotateZ(Math.random() * Math.PI * 2);
    const dsize = new THREE.Vector3(size, size, Math.max(0.06, size * 0.9));
    let dg;
    try {
      dg = new DecalGeometry(this._proxy, p, helper.rotation, dsize);
    } catch {
      return;
    }
    if (!dg.attributes.position || dg.attributes.position.count === 0) return;
    const mat =
      kind === 'dent' ? this._dentMaterial(head) : this.splatMats[kind][Math.floor(Math.random() * 3)];
    const m = new THREE.Mesh(dg, mat);
    m.receiveShadow = true;
    m.renderOrder = 2;
    head.mesh.add(m);
    let list = this.headDecals.get(head);
    if (!list) this.headDecals.set(head, (list = []));
    list.push(m);
    while (list.length > 22) {
      const old = list.shift();
      old.parent?.remove(old);
      old.geometry.dispose();
    }
  }

  clearHead(head) {
    const list = this.headDecals.get(head) || [];
    for (const m of list) {
      m.parent?.remove(m);
      m.geometry.dispose();
    }
    this.headDecals.set(head, []);
  }

  /** A flat decal on a world surface (floor, wall, podium top). */
  surfaceDecal(pos, normal, kind, size = 0.25) {
    const mats = this.splatMats[kind];
    if (!mats) return;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mats[Math.floor(Math.random() * 3)]);
    const n = new THREE.Vector3().fromArray(normal).normalize();
    m.position.fromArray(pos).addScaledVector(n, 0.003);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
    m.rotateZ(Math.random() * Math.PI * 2);
    m.receiveShadow = true;
    m.renderOrder = 1;
    this.scene.add(m);
    this.worldDecals.push({ mesh: m, born: performance.now() });
    while (this.worldDecals.length > 70) {
      const old = this.worldDecals.shift();
      this.scene.remove(old.mesh);
      old.mesh.geometry.dispose();
    }
  }

  clearWorld() {
    for (const d of this.worldDecals) {
      this.scene.remove(d.mesh);
      d.mesh.geometry.dispose();
    }
    this.worldDecals = [];
    this.drops.clear();
    this.chunks.clear();
    this.shards.clear();
  }

  // ---------------------------------------------------------------- bursts

  splash(kind, pos, normal, vel, intensity = 1) {
    const colors = SPLAT_COLORS[kind] || SPLAT_COLORS.tomato;
    const p = new THREE.Vector3().fromArray(pos);
    const n = new THREE.Vector3().fromArray(normal).normalize();
    const v = vel ? new THREE.Vector3().fromArray(vel) : n.clone().multiplyScalar(-3);
    const count = Math.round(18 * intensity);
    const reflect = v.clone().reflect(n).multiplyScalar(0.25);
    for (let i = 0; i < count; i++) {
      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)
        .normalize()
        .add(n.clone().multiplyScalar(0.9))
        .normalize();
      const speed = 0.8 + Math.random() * 2.8 * intensity;
      const c = colors[Math.floor(Math.random() * Math.min(2, colors.length))];
      this.drops.spawn(p, dir.multiplyScalar(speed).add(reflect), {
        color: c,
        size: 0.004 + Math.random() * 0.008,
        life: 2.5 + Math.random() * 2,
        onLand:
          Math.random() < 0.18
            ? (q) => this.surfaceDecal([q.pos.x, this.surfaceY(q.pos), q.pos.z], [0, 1, 0], kind === 'egg' ? 'egg' : kind === 'cream' ? 'cream' : 'juice', 0.05 + Math.random() * 0.05)
            : null,
      });
    }
    if (kind === 'tomato' || kind === 'melon') {
      // pulp chunks
      for (let i = 0; i < 6 * intensity; i++) {
        const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).add(n).normalize();
        this.chunks.spawn(p, dir.multiplyScalar(1 + Math.random() * 2.5), {
          color: kind === 'melon' ? (Math.random() < 0.7 ? 0xd8364a : 0x2f6a1c) : 0xc0200f,
          size: kind === 'melon' ? 0.012 + Math.random() * 0.02 : 0.006 + Math.random() * 0.006,
          life: 4 + Math.random() * 2,
        });
      }
    }
  }

  shatter(pos, vel, color = 0xeeeeee) {
    const p = new THREE.Vector3().fromArray(pos);
    const v = new THREE.Vector3().fromArray(vel || [0, 0, 0]).multiplyScalar(0.25);
    for (let i = 0; i < 22; i++) {
      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.9, Math.random() - 0.5).normalize();
      this.shards.spawn(p, dir.multiplyScalar(1 + Math.random() * 3).add(v), {
        color,
        size: 0.008 + Math.random() * 0.016,
        life: 5 + Math.random() * 3,
        spin: 25,
      });
    }
  }

  crumbs(pos, normal, color = 0xf2efe8, count = 10) {
    const p = new THREE.Vector3().fromArray(pos);
    const n = new THREE.Vector3().fromArray(normal);
    for (let i = 0; i < count; i++) {
      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.6, Math.random() - 0.5).add(n).normalize();
      this.chunks.spawn(p, dir.multiplyScalar(0.6 + Math.random() * 1.6), {
        color,
        size: 0.0025 + Math.random() * 0.004,
        life: 3 + Math.random() * 2,
      });
    }
  }

  sparksAt(pos, normal, count = 14) {
    const p = new THREE.Vector3().fromArray(pos);
    const n = new THREE.Vector3().fromArray(normal);
    for (let i = 0; i < count; i++) {
      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5).normalize().add(n).normalize();
      this.sparks.spawn(p, dir.multiplyScalar(2 + Math.random() * 5), {
        color: new THREE.Color().setHSL(0.08 + Math.random() * 0.05, 1, 0.6 + Math.random() * 0.3),
        size: 0.0025,
        life: 0.25 + Math.random() * 0.35,
        stretch: 12,
      });
    }
  }

  dust(pos, strength = 1, color = 0xcfc8bd) {
    const count = Math.round(3 + strength * 3);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.puffTex,
        color,
        transparent: true,
        depthWrite: false,
        opacity: 0.35,
      });
      const s = new THREE.Sprite(mat);
      s.position.fromArray(pos);
      s.position.x += (Math.random() - 0.5) * 0.15;
      s.position.z += (Math.random() - 0.5) * 0.15;
      s.position.y += 0.03;
      const size = 0.12 + Math.random() * 0.12 * strength;
      s.scale.setScalar(size);
      this.scene.add(s);
      this.puffs.push({
        s,
        life: 1.2 + Math.random() * 0.8,
        max: 2,
        grow: 0.35 + Math.random() * 0.4 * strength,
        vel: new THREE.Vector3((Math.random() - 0.5) * 0.6, 0.15 + Math.random() * 0.3, (Math.random() - 0.5) * 0.6),
      });
    }
  }

  update(dt) {
    this.drops.update(dt, this.surfaceY);
    this.chunks.update(dt, this.surfaceY);
    this.shards.update(dt, this.surfaceY);
    this.sparks.update(dt, this.surfaceY);
    this.puffs = this.puffs.filter((p) => {
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.s);
        p.s.material.dispose();
        return false;
      }
      p.s.position.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(1 - dt * 1.5);
      p.s.scale.multiplyScalar(1 + p.grow * dt);
      p.s.material.opacity = 0.35 * Math.min(1, p.life / 0.8);
      return true;
    });
  }
}
