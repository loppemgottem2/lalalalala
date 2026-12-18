// Procedural, physically based models of every throwable. Each model is
// centred on its physics body origin and sized to match its collider.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { dataTex, fbmField, makeRng, normalFromHeight } from './textures.js';
import { surfaceNets, sdEllipsoid, sdSphere, sdRoundCone, smin, smax } from './sdf.js';

const cache = new Map();
const S = THREE.SRGBColorSpace;
const col = (r, g, b) => new THREE.Color().setRGB(r, g, b, S);

function shadowed(obj) {
  obj.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return obj;
}

// Paint an equirectangular texture for SphereGeometry by evaluating a function
// on the unit sphere: fn(x, y, z) -> {c:[r,g,b], h?, r?} (sRGB colour, height, roughness)
function paintSphere(w, h, fn) {
  const rgba = new Uint8Array(w * h * 4);
  const height = new Float32Array(w * h);
  const rough = new Uint8Array(w * h * 4);
  const coat = new Uint8Array(w * h * 4);
  let hasRough = false;
  let hasCoat = false;
  for (let j = 0; j < h; j++) {
    const theta = (1 - (j + 0.5) / h) * Math.PI; // uv.y = (j+.5)/h
    const st = Math.sin(theta);
    const y = Math.cos(theta);
    for (let i = 0; i < w; i++) {
      const phi = ((i + 0.5) / w) * Math.PI * 2;
      const x = -Math.cos(phi) * st;
      const z = Math.sin(phi) * st;
      const r = fn(x, y, z);
      const p = i + j * w;
      rgba[p * 4] = Math.max(0, Math.min(255, r.c[0] * 255));
      rgba[p * 4 + 1] = Math.max(0, Math.min(255, r.c[1] * 255));
      rgba[p * 4 + 2] = Math.max(0, Math.min(255, r.c[2] * 255));
      rgba[p * 4 + 3] = 255;
      height[p] = r.h || 0;
      if (r.r !== undefined) {
        hasRough = true;
        rough[p * 4] = rough[p * 4 + 1] = rough[p * 4 + 2] = Math.max(0, Math.min(255, r.r * 255));
        rough[p * 4 + 3] = 255;
      }
      if (r.k !== undefined) {
        hasCoat = true;
        coat[p * 4] = coat[p * 4 + 1] = coat[p * 4 + 2] = Math.max(0, Math.min(255, r.k * 255));
        coat[p * 4 + 3] = 255;
      }
    }
  }
  return {
    map: dataTex(rgba, w, h, { srgb: true }),
    height,
    roughnessMap: hasRough ? dataTex(rough, w, h) : null,
    coatMap: hasCoat ? dataTex(coat, w, h) : null,
  };
}

// 3D value noise for sphere painting (seamless, no poles issues)
function noise3(seed = 1) {
  const perm = new Uint8Array(512);
  const rng = makeRng(seed);
  const p = [...Array(256).keys()];
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const rnd = (x, y, z) => perm[(perm[(perm[x & 255] + y) & 255] + z) & 255] / 255;
  const n = (x, y, z) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const zi = Math.floor(z);
    const xf = x - xi;
    const yf = y - yi;
    const zf = z - zi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const w = zf * zf * (3 - 2 * zf);
    const l = (a, b, t) => a + (b - a) * t;
    return l(
      l(l(rnd(xi, yi, zi), rnd(xi + 1, yi, zi), u), l(rnd(xi, yi + 1, zi), rnd(xi + 1, yi + 1, zi), u), v),
      l(l(rnd(xi, yi, zi + 1), rnd(xi + 1, yi, zi + 1), u), l(rnd(xi, yi + 1, zi + 1), rnd(xi + 1, yi + 1, zi + 1), u), v),
      w,
    );
  };
  return (x, y, z, oct = 4) => {
    let a = 0.5;
    let s = 0;
    let f = 1;
    let norm = 0;
    for (let o = 0; o < oct; o++) {
      s += a * n(x * f + 31.7 * o, y * f, z * f);
      norm += a;
      a *= 0.5;
      f *= 2.03;
    }
    return s / norm;
  };
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// ------------------------------------------------------------------ tomato

function tomato() {
  const n = noise3(3);
  const tex = paintSphere(512, 256, (x, y, z) => {
    const streak = n(x * 3, y * 9, z * 3, 3);
    const nearTop = clamp01((y - 0.55) * 3);
    let c = mixc([0.74, 0.07, 0.04], [0.88, 0.2, 0.07], streak * 0.8);
    c = mixc(c, [0.55, 0.42, 0.08], nearTop * 0.45);
    const speck = n(x * 60, y * 60, z * 60, 1) > 0.82 ? 1 : 0;
    c = mixc(c, [0.95, 0.75, 0.4], speck * 0.25);
    return { c, h: n(x * 20, y * 20, z * 20, 2) };
  });
  const geo = new THREE.SphereGeometry(0.042, 64, 40);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).divideScalar(0.042);
    const ang = Math.atan2(v.z, v.x);
    const lobe = 1 + 0.045 * Math.cos(ang * 5) * (1 - v.y * v.y);
    const flat = v.y > 0 ? 0.84 - 0.12 * Math.exp(-((v.x * v.x + v.z * v.z) * 14)) : 0.9;
    pos.setXYZ(i, v.x * 0.042 * lobe, v.y * 0.042 * flat, v.z * 0.042 * lobe);
  }
  geo.computeVertexNormals();
  const skin = new THREE.MeshPhysicalMaterial({
    map: tex.map,
    normalMap: normalFromHeight(tex.height, 512, 256, 0.6),
    roughness: 0.3,
    clearcoat: 0.55,
    clearcoatRoughness: 0.22,
  });
  const g = new THREE.Group();
  g.add(new THREE.Mesh(geo, skin));
  // calyx: star of sepals and a little stem
  const green = new THREE.MeshStandardMaterial({ color: col(0.22, 0.42, 0.12), roughness: 0.6, side: THREE.DoubleSide });
  const leafShape = new THREE.Shape();
  leafShape.moveTo(0, -0.003);
  leafShape.quadraticCurveTo(0.012, 0.0, 0.024, 0);
  leafShape.quadraticCurveTo(0.012, 0.003, 0, 0.003);
  const leafGeo = new THREE.ShapeGeometry(leafShape, 6);
  for (let k = 0; k < 6; k++) {
    const leaf = new THREE.Mesh(leafGeo, green);
    leaf.rotation.set(-Math.PI / 2, 0, (k / 6) * Math.PI * 2);
    leaf.position.y = 0.0345;
    const tilt = new THREE.Group();
    tilt.add(leaf);
    tilt.rotation.y = (k / 6) * Math.PI * 2 + 0.3;
    tilt.rotation.z = -0.15;
    g.add(tilt);
  }
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0032, 0.014, 8), green);
  stem.position.y = 0.04;
  stem.rotation.z = 0.25;
  g.add(stem);
  return g;
}

// ------------------------------------------------------------------ baseball

function baseball() {
  // seam curve on the unit sphere (tennis-ball curve), A+B=1, C=sqrt(4AB)
  const A = 0.75;
  const B = 0.25;
  const C = Math.sqrt(4 * A * B);
  const seam = [];
  for (let k = 0; k < 720; k++) {
    const t = (k / 720) * Math.PI * 2;
    seam.push([A * Math.cos(t) + B * Math.cos(3 * t), C * Math.sin(2 * t), A * Math.sin(t) - B * Math.sin(3 * t)]);
  }
  const n = noise3(5);
  const W = 1024;
  const H = 512;
  // distance to seam is expensive per pixel; precompute a coarse lookup by brute force on a lower res sphere grid
  const tex = paintSphere(W, H, (x, y, z) => {
    let best = 9;
    let bk = 0;
    for (let k = 0; k < seam.length; k += 6) {
      const s = seam[k];
      const d = (x - s[0]) ** 2 + (y - s[1]) ** 2 + (z - s[2]) ** 2;
      if (d < best) {
        best = d;
        bk = k;
      }
    }
    for (let k = bk - 6; k <= bk + 6; k++) {
      const s = seam[(k + seam.length) % seam.length];
      const d = (x - s[0]) ** 2 + (y - s[1]) ** 2 + (z - s[2]) ** 2;
      if (d < best) {
        best = d;
        bk = (k + seam.length) % seam.length;
      }
    }
    const dist = Math.sqrt(best);
    // tangent along the seam -> stitch pattern
    const s0 = seam[bk];
    const s1 = seam[(bk + 1) % seam.length];
    const tx = s1[0] - s0[0];
    const ty = s1[1] - s0[1];
    const tz = s1[2] - s0[2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    const along = (bk / seam.length) * 108; // 108 stitches
    const frac = along - Math.floor(along);
    // which side of the seam (sign of (p-s) . (t x s))
    const bx = ty * s0[2] - tz * s0[1];
    const by = tz * s0[0] - tx * s0[2];
    const bz = tx * s0[1] - ty * s0[0];
    const side = ((x - s0[0]) * bx + (y - s0[1]) * by + (z - s0[2]) * bz) / tl;
    const sideAbs = Math.abs(side);
    // V-shaped stitches: each stitch is a short slanted line on both sides
    const vOffset = frac - 0.5 + (side > 0 ? 1 : -1) * (sideAbs * 4.0 - 0.12);
    const stitch = sideAbs > 0.012 && sideAbs < 0.07 && Math.abs(vOffset) < 0.16 ? 1 : 0;
    const groove = dist < 0.012 ? 1 : 0;
    const leather = n(x * 30, y * 30, z * 30, 3);
    let c = [0.93 - leather * 0.05, 0.91 - leather * 0.05, 0.85 - leather * 0.06];
    c = mixc(c, [0.72, 0.7, 0.65], groove * 0.5);
    c = mixc(c, [0.75, 0.06, 0.05], stitch);
    const scuff = n(x * 6 + 4, y * 6, z * 6, 3);
    c = mixc(c, [0.7, 0.66, 0.58], clamp01((scuff - 0.62) * 3) * 0.35);
    return { c, h: -groove * 0.8 + stitch * 0.6 + leather * 0.15 };
  });
  const mat = new THREE.MeshPhysicalMaterial({
    map: tex.map,
    normalMap: normalFromHeight(tex.height, W, H, 3),
    roughness: 0.62,
    sheen: 0.2,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(0.037, 48, 32), mat);
}

// ------------------------------------------------------------------ rubber duck

let duckGeo = null;
function duck() {
  if (!duckGeo) {
    // sculpted in cm, scaled to metres; facing +Z, sits on its belly
    const f = (x, y, z) => {
      let d = sdEllipsoid(x, y - 2.6, z + 0.4, 3.6, 2.6, 4.4);
      d = smin(d, sdRoundCone(x, y, z, 0, 3.4, -3.6, 0, 5.2, -5.0, 1.2, 0.35), 1.0); // tail
      d = smin(d, sdSphere(x, y - 6.0, z - 2.0, 2.35), 1.2); // head
      d = smax(d, -(y - 0.0), 0.4);
      return d;
    };
    const m = surfaceNets(f, [-4.5, -0.5, -6], [4.5, 8.8, 5.2], 0.22, { project: 2 });
    const g = new THREE.BufferGeometry();
    for (let i = 0; i < m.positions.length; i += 3) {
      m.positions[i] *= 0.01;
      m.positions[i + 1] = m.positions[i + 1] * 0.01 - 0.043;
      m.positions[i + 2] *= 0.01;
    }
    g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
    g.setIndex(new THREE.BufferAttribute(m.indices, 1));
    duckGeo = g;
  }
  const yellow = new THREE.MeshPhysicalMaterial({ color: col(1.0, 0.8, 0.05), roughness: 0.32, clearcoat: 0.5, clearcoatRoughness: 0.3 });
  const orange = new THREE.MeshPhysicalMaterial({ color: col(1.0, 0.42, 0.04), roughness: 0.35, clearcoat: 0.4 });
  const black = new THREE.MeshPhysicalMaterial({ color: 0x050505, roughness: 0.1, clearcoat: 1 });
  const g = new THREE.Group();
  g.add(new THREE.Mesh(duckGeo, yellow));
  const beak = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), orange);
  beak.scale.set(0.0115, 0.0055, 0.014);
  beak.position.set(0, 0.0125, 0.0395);
  g.add(beak);
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.0042, 12, 8), black);
    eye.position.set(s * 0.0142, 0.0246, 0.0352);
    g.add(eye);
  }
  return g;
}

// ------------------------------------------------------------------ brick

let brickMats = null;
function brick() {
  if (!brickMats) {
    const W = 512;
    const H = 256;
    const a = fbmField(W, H, { scale: 6, octaves: 5, seed: 101 });
    const b = fbmField(W, H, { scale: 64, octaves: 3, seed: 103 });
    const rng = makeRng(9);
    const rgba = new Uint8Array(W * H * 4);
    const height = new Float32Array(W * H);
    for (let p = 0; p < W * H; p++) {
      const t = a[p];
      let c = mixc([0.55, 0.2, 0.12], [0.72, 0.33, 0.2], t);
      c = mixc(c, [0.35, 0.13, 0.08], clamp01((0.35 - t) * 3));
      const speck = rng();
      if (speck > 0.985) c = mixc(c, [0.85, 0.78, 0.65], 0.6);
      else if (speck < 0.012) c = mixc(c, [0.12, 0.08, 0.06], 0.6);
      c = mixc(c, [0.62, 0.55, 0.48], clamp01((b[p] - 0.7) * 4) * 0.4); // mortar/soot
      rgba[p * 4] = c[0] * 255;
      rgba[p * 4 + 1] = c[1] * 255;
      rgba[p * 4 + 2] = c[2] * 255;
      rgba[p * 4 + 3] = 255;
      height[p] = b[p] * 0.6 + (speck < 0.03 ? -0.6 : 0);
    }
    brickMats = new THREE.MeshStandardMaterial({
      map: dataTex(rgba, W, H, { srgb: true }),
      normalMap: normalFromHeight(height, W, H, 3),
      roughness: 0.93,
    });
  }
  return new THREE.Mesh(new RoundedBoxGeometry(0.215, 0.065, 0.1025, 2, 0.005), brickMats);
}

// ------------------------------------------------------------------ egg

function egg() {
  const pts = [];
  for (let i = 0; i <= 32; i++) {
    const t = i / 32;
    const y = -1 + 2 * t;
    // egg profile: wider bottom
    const r = Math.sqrt(Math.max(0, 1 - y * y)) * (1 - 0.18 * y) * 0.72;
    pts.push(new THREE.Vector2(Math.max(r, 1e-4), y));
  }
  const geo = new THREE.LatheGeometry(pts, 40);
  geo.scale(0.029, 0.029, 0.029);
  const n = noise3(13);
  const tex = paintSphere(256, 128, (x, y, z) => {
    const s = n(x * 40, y * 40, z * 40, 2);
    let c = mixc([0.86, 0.68, 0.5], [0.9, 0.75, 0.58], n(x * 3, y * 3, z * 3, 3));
    if (s > 0.78) c = mixc(c, [0.62, 0.42, 0.28], 0.5);
    return { c };
  });
  const mat = new THREE.MeshPhysicalMaterial({ map: tex.map, roughness: 0.55, sheen: 0.3, sheenRoughness: 0.6 });
  return new THREE.Mesh(geo, mat);
}

// ------------------------------------------------------------------ basketball

function basketball() {
  const n = noise3(21);
  const W = 1024;
  const H = 512;
  const tex = paintSphere(W, H, (x, y, z) => {
    const w = 0.019;
    const l1 = Math.abs(x) < w;
    const l2 = Math.abs(y) < w;
    const l3 = Math.abs(Math.abs(z) - 0.72 + 0.12 * x * x) < w;
    const line = l1 || l2 || l3 ? 1 : 0;
    // pebbles
    const peb = n(x * 140, y * 140, z * 140, 1);
    const pebble = peb > 0.55 ? 1 : 0;
    const grime = n(x * 4, y * 4, z * 4, 3);
    let c = mixc([0.78, 0.31, 0.09], [0.86, 0.38, 0.12], grime);
    c = mixc(c, [0.05, 0.04, 0.04], line);
    return { c, h: line ? -0.8 : pebble * 0.5 + peb * 0.2, r: line ? 0.6 : 0.72 + pebble * 0.08 };
  });
  const mat = new THREE.MeshStandardMaterial({
    map: tex.map,
    normalMap: normalFromHeight(tex.height, W, H, 1.6),
    roughnessMap: tex.roughnessMap,
    roughness: 1,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(0.12, 64, 40), mat);
}

// ------------------------------------------------------------------ mug

const MUG_COLORS = [
  [0.93, 0.92, 0.9],
  [0.1, 0.2, 0.42],
  [0.55, 0.12, 0.1],
  [0.16, 0.35, 0.22],
];
function mug(variant = 0) {
  const pts = [
    [0, -0.05],
    [0.036, -0.05],
    [0.041, -0.046],
    [0.042, -0.04],
    [0.042, 0.046],
    [0.0405, 0.05],
    [0.0375, 0.05],
    [0.0368, 0.045],
    [0.0368, -0.038],
    [0.034, -0.042],
    [0, -0.042],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const c = MUG_COLORS[variant % MUG_COLORS.length];
  const glaze = new THREE.MeshPhysicalMaterial({ color: col(...c), roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05 });
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.LatheGeometry(pts, 48), glaze));
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.0055, 12, 32, Math.PI * 1.15), glaze);
  handle.rotation.z = -Math.PI * 0.575;
  handle.position.set(0.04, 0.002, 0);
  g.add(handle);
  // coffee stain inside
  const coffee = new THREE.Mesh(
    new THREE.CircleGeometry(0.0335, 32),
    new THREE.MeshPhysicalMaterial({ color: col(0.16, 0.08, 0.03), roughness: 0.15, clearcoat: 1 }),
  );
  coffee.rotation.x = -Math.PI / 2;
  coffee.position.y = -0.041;
  g.add(coffee);
  return g;
}

// ------------------------------------------------------------------ pie

function pie() {
  const g = new THREE.Group();
  const tinPts = [
    [0, -0.022],
    [0.095, -0.022],
    [0.112, 0.006],
    [0.124, 0.008],
    [0.124, 0.011],
    [0.11, 0.009],
    [0.093, -0.019],
    [0, -0.019],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const tinGeo = new THREE.LatheGeometry(tinPts, 72);
  // fluted wall
  const p = tinGeo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    const r = Math.hypot(x, z);
    if (r > 0.096 && r < 0.12) {
      const a = Math.atan2(z, x);
      const k = 1 + 0.025 * Math.sin(a * 48);
      p.setX(i, x * k);
      p.setZ(i, z * k);
    }
  }
  tinGeo.computeVertexNormals();
  const tin = new THREE.MeshStandardMaterial({ color: 0xc9ccd0, metalness: 1, roughness: 0.32, side: THREE.DoubleSide });
  g.add(new THREE.Mesh(tinGeo, tin));
  // crust rim
  const crustGeo = new THREE.TorusGeometry(0.104, 0.012, 12, 72);
  const cp = crustGeo.attributes.position;
  const nn = noise3(31);
  for (let i = 0; i < cp.count; i++) {
    const x = cp.getX(i);
    const y = cp.getY(i);
    const z = cp.getZ(i);
    const k = 1 + (nn(x * 60, y * 60, z * 60, 2) - 0.5) * 0.12;
    cp.setXYZ(i, x * (0.98 + 0.02 * k), y * k, z * k);
  }
  crustGeo.computeVertexNormals();
  const crust = new THREE.Mesh(
    crustGeo,
    new THREE.MeshStandardMaterial({ color: col(0.78, 0.53, 0.25), roughness: 0.75 }),
  );
  crust.rotation.x = Math.PI / 2;
  crust.position.y = 0.004;
  g.add(crust);
  // whipped cream dome + swirls
  const cream = new THREE.MeshPhysicalMaterial({ color: col(0.99, 0.98, 0.95), roughness: 0.42, sheen: 0.4, sheenRoughness: 0.5 });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.1, 48, 16, 0, Math.PI * 2, 0, Math.PI / 2), cream);
  dome.scale.set(1, 0.24, 1);
  dome.position.y = 0.0;
  g.add(dome);
  const swirlPts = [];
  const RH = 0.017;
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const r = 0.0155 * Math.sqrt(Math.max(0, 1 - t * t)) * (1 - 0.3 * t);
    swirlPts.push(new THREE.Vector2(Math.max(r, 0.0004), t * RH));
  }
  const swirlGeo = new THREE.LatheGeometry(swirlPts, 40);
  const sp = swirlGeo.attributes.position;
  for (let i = 0; i < sp.count; i++) {
    const x = sp.getX(i);
    const z = sp.getZ(i);
    const t = sp.getY(i) / RH;
    const a = Math.atan2(z, x);
    // piped-star ridges that twist as they rise
    const r = Math.hypot(x, z) * (1 + 0.1 * Math.cos(a * 7 + t * 5.5) * (1 - t * 0.6));
    sp.setX(i, Math.cos(a) * r);
    sp.setZ(i, Math.sin(a) * r);
  }
  swirlGeo.computeVertexNormals();
  for (let k = 0; k < 9; k++) {
    const s = new THREE.Mesh(swirlGeo, cream);
    const a = (k / 9) * Math.PI * 2;
    s.position.set(Math.cos(a) * 0.082, 0.012, Math.sin(a) * 0.082);
    g.add(s);
  }
  const top = new THREE.Mesh(swirlGeo, cream);
  top.position.y = 0.022;
  top.scale.setScalar(1.3);
  g.add(top);
  return g;
}

// ------------------------------------------------------------------ wrench

function wrench() {
  const shape = new THREE.Shape();
  // handle along X from -0.085 to 0.085, open jaw at +X, ring at -X
  const hw = 0.0105;
  shape.moveTo(-0.085, -hw);
  shape.lineTo(0.08, -hw * 0.85);
  shape.absarc(0.105, 0, 0.028, Math.PI * 1.15, Math.PI * 2.62, false);
  shape.lineTo(0.08, hw * 0.85);
  shape.lineTo(-0.085, hw);
  shape.absarc(-0.105, 0, 0.024, Math.PI * 0.2, Math.PI * 1.8, false);
  shape.lineTo(-0.085, -hw);
  const ringHole = new THREE.Path();
  ringHole.absarc(-0.105, 0, 0.0135, 0, Math.PI * 2, true);
  shape.holes.push(ringHole);
  const jaw = new THREE.Path();
  jaw.moveTo(0.1, -0.0115);
  jaw.lineTo(0.14, -0.0115);
  jaw.lineTo(0.14, 0.0115);
  jaw.lineTo(0.1, 0.0115);
  jaw.lineTo(0.1, -0.0115);
  shape.holes.push(jaw);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.009,
    bevelEnabled: true,
    bevelThickness: 0.0025,
    bevelSize: 0.002,
    bevelSegments: 3,
    curveSegments: 24,
  });
  geo.translate(0, 0, -0.0045);
  geo.rotateX(Math.PI / 2); // flat in XZ plane, thickness along Y
  const chrome = new THREE.MeshPhysicalMaterial({ color: 0xdfe3e8, metalness: 1, roughness: 0.16, clearcoat: 0.3 });
  return new THREE.Mesh(geo, chrome);
}

// ------------------------------------------------------------------ watermelon

function watermelon() {
  const n = noise3(41);
  const W = 1024;
  const H = 512;
  const tex = paintSphere(W, H, (x, y, z) => {
    // stripes run pole to pole around the long (X) axis -> angle in YZ plane
    const ang = Math.atan2(z, y);
    const warp = n(x * 3, y * 3, z * 3, 3) * 3.5;
    const stripe = Math.sin(ang * 8 + warp + x * 1.5);
    const s = stripe > 0.2 ? 1 : stripe > -0.1 ? (stripe + 0.1) / 0.3 : 0;
    const fine = n(x * 30, y * 30, z * 30, 2);
    let c = mixc([0.45, 0.6, 0.26], [0.11, 0.27, 0.08], s * (0.85 + fine * 0.3));
    // field spot where it rested on the ground
    const spot = clamp01(((-y) - 0.82) * 6) * clamp01(1 - Math.abs(x) * 2);
    c = mixc(c, [0.86, 0.8, 0.45], spot * 0.85);
    return { c, h: fine * 0.4, r: 0.38 + fine * 0.1 };
  });
  const mat = new THREE.MeshPhysicalMaterial({
    map: tex.map,
    normalMap: normalFromHeight(tex.height, W, H, 0.5),
    roughnessMap: tex.roughnessMap,
    roughness: 1,
    clearcoat: 0.35,
    clearcoatRoughness: 0.4,
  });
  const geo = new THREE.SphereGeometry(0.125, 64, 40);
  geo.scale(1.17, 1, 1);
  return new THREE.Mesh(geo, mat);
}

// ------------------------------------------------------------------ pan

function pan() {
  const pts = [
    [0, -0.022],
    [0.105, -0.022],
    [0.118, -0.018],
    [0.128, 0.0],
    [0.133, 0.02],
    [0.127, 0.021],
    [0.121, 0.002],
    [0.112, -0.014],
    [0.1, -0.017],
    [0, -0.017],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const n = fbmField(256, 256, { scale: 16, octaves: 4, seed: 51 });
  const rough = new Uint8Array(256 * 256 * 4);
  for (let p = 0; p < 256 * 256; p++) {
    const v = (0.45 + (n[p] - 0.5) * 0.3) * 255;
    rough[p * 4] = rough[p * 4 + 1] = rough[p * 4 + 2] = v;
    rough[p * 4 + 3] = 255;
  }
  const iron = new THREE.MeshStandardMaterial({
    color: col(0.16, 0.16, 0.17),
    metalness: 0.75,
    roughness: 1,
    roughnessMap: dataTex(rough, 256, 256),
    normalMap: normalFromHeight(n, 256, 256, 2),
  });
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.LatheGeometry(pts, 72), iron));
  const handle = new THREE.Mesh(new RoundedBoxGeometry(0.19, 0.016, 0.03, 2, 0.006), iron);
  handle.position.set(0.215, 0.012, 0);
  handle.rotation.z = 0.12;
  g.add(handle);
  const hole = new THREE.Mesh(
    new THREE.TorusGeometry(0.008, 0.002, 8, 16),
    iron,
  );
  hole.rotation.x = Math.PI / 2;
  hole.position.set(0.29, 0.022, 0);
  g.add(hole);
  return g;
}

// ------------------------------------------------------------------ bowling ball

function bowling() {
  const n = noise3(61);
  const W = 1024;
  const H = 512;
  const holes = [
    [0, 1, 0, 0.12],
    [0.22, 0.95, 0.2, 0.1],
    [-0.22, 0.95, 0.2, 0.1],
  ].map(([x, y, z, r]) => {
    const l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l, r];
  });
  // move thumb hole
  holes[0] = [0, 0.94, -0.34, 0.12];
  {
    const l = Math.hypot(holes[0][0], holes[0][1], holes[0][2]);
    holes[0] = [holes[0][0] / l, holes[0][1] / l, holes[0][2] / l, 0.12];
  }
  const tex = paintSphere(W, H, (x, y, z) => {
    const w1 = n(x * 1.6, y * 1.6, z * 1.6, 3);
    const w2 = n(x * 1.8 + w1 * 2.2, y * 1.8 + w1 * 2.2, z * 1.8, 3);
    const sw = Math.sin((w2 * 3.4 + x * 0.8) * Math.PI);
    let c = mixc([0.05, 0.01, 0.13], [0.36, 0.05, 0.44], clamp01(sw * 0.5 + 0.5));
    c = mixc(c, [0.06, 0.2, 0.52], clamp01((w1 - 0.58) * 3.5));
    let h = 0;
    let k = 1;
    for (const [hx, hy, hz, hr] of holes) {
      const d = Math.hypot(x - hx, y - hy, z - hz);
      if (d < hr) {
        const t = d / hr;
        c = mixc([0.004, 0.004, 0.005], c, t > 0.84 ? (t - 0.84) / 0.16 : 0);
        h = t > 0.8 ? -(t - 0.8) * 4 : -0.8;
        k = t > 0.88 ? (t - 0.88) / 0.12 : 0;
      }
    }
    return { c, h, k, r: k > 0.5 ? 0.22 : 0.7 };
  });
  const mat = new THREE.MeshPhysicalMaterial({
    map: tex.map,
    normalMap: normalFromHeight(tex.height, W, H, 2),
    roughnessMap: tex.roughnessMap,
    roughness: 1,
    clearcoat: 1,
    clearcoatMap: tex.coatMap,
    clearcoatRoughness: 0.05,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(0.109, 64, 40), mat);
}

// ------------------------------------------------------------------ anvil

function anvil() {
  const s = new THREE.Shape();
  // side profile in XY (metres), centred roughly on the collider box
  s.moveTo(-0.13, -0.085);
  s.lineTo(0.13, -0.085);
  s.lineTo(0.12, -0.065);
  s.lineTo(0.07, -0.05);
  s.lineTo(0.06, 0.03);
  s.lineTo(0.12, 0.045);
  s.lineTo(0.15, 0.085);
  s.lineTo(-0.11, 0.085);
  s.quadraticCurveTo(-0.17, 0.08, -0.25, 0.06);
  s.quadraticCurveTo(-0.17, 0.035, -0.1, 0.03);
  s.lineTo(-0.065, 0.03);
  s.lineTo(-0.07, -0.05);
  s.lineTo(-0.12, -0.065);
  s.lineTo(-0.13, -0.085);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.12,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.006,
    bevelSegments: 2,
    curveSegments: 16,
  });
  geo.translate(0.03, 0, -0.06);
  const n = fbmField(256, 256, { scale: 12, octaves: 4, seed: 71 });
  const steel = new THREE.MeshStandardMaterial({
    color: col(0.22, 0.23, 0.24),
    metalness: 0.85,
    roughness: 0.48,
    normalMap: normalFromHeight(n, 256, 256, 1.5),
  });
  const g = new THREE.Group();
  g.add(new THREE.Mesh(geo, steel));
  // polished working face on top
  const face = new THREE.Mesh(
    new THREE.BoxGeometry(0.255, 0.004, 0.13),
    new THREE.MeshStandardMaterial({ color: col(0.6, 0.62, 0.64), metalness: 1, roughness: 0.22 }),
  );
  face.position.set(0.045, 0.093, 0);
  g.add(face);
  return g;
}

// ------------------------------------------------------------------ registry

const BUILDERS = {
  tomato,
  baseball,
  duck,
  brick,
  egg,
  basketball,
  mug,
  pie,
  wrench,
  watermelon,
  pan,
  bowling,
  anvil,
};

/** Build (once) and return a fresh instance of an item model. */
export function createItemModel(id, variant = 0) {
  const key = id === 'mug' ? `${id}:${variant % MUG_COLORS.length}` : id;
  if (!cache.has(key)) {
    const b = BUILDERS[id];
    if (!b) throw new Error(`no model for ${id}`);
    const proto = shadowed(id === 'mug' ? b(variant) : b());
    proto.traverse((o) => {
      if (o.isMesh && o.geometry && !o.geometry.attributes.normal) o.geometry.computeVertexNormals();
    });
    cache.set(key, proto);
  }
  return cache.get(key).clone();
}

export function prebuildItemModels(ids) {
  for (const id of ids) createItemModel(id);
}

export { mergeVertices };
