// Procedural textures (no image downloads): tileable noise, normal maps from
// height fields, and the material maps for the lab, the podiums and props.

import * as THREE from 'three';

// ------------------------------------------------------------------ noise

function hash3(x, y, s) {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

// Periodic value noise in [0,1]; period in lattice cells.
function valueNoise(x, y, period, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const x0 = ((xi % period) + period) % period;
  const y0 = ((yi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash3(x0, y0, seed);
  const b = hash3(x1, y0, seed);
  const c = hash3(x0, y1, seed);
  const d = hash3(x1, y1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Fractal tileable noise field (values ~0..1). */
export function fbmField(w, h, { scale = 8, octaves = 5, gain = 0.5, seed = 1 } = {}) {
  const out = new Float32Array(w * h);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      let amp = 1;
      let freq = scale;
      let sum = 0;
      let norm = 0;
      for (let o = 0; o < octaves; o++) {
        sum += amp * valueNoise((i / w) * freq, (j / h) * freq, freq, seed + o * 17);
        norm += amp;
        amp *= gain;
        freq *= 2;
      }
      out[i + j * w] = sum / norm;
    }
  return out;
}

export function makeRng(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ helpers

export function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function finish(tex, { srgb = false, repeat = null, aniso = 8 } = {}) {
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
  }
  tex.anisotropy = aniso;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export function dataTex(rgba, w, h, opts) {
  const t = new THREE.DataTexture(rgba, w, h, THREE.RGBAFormat);
  t.flipY = false;
  return finish(t, opts);
}

export function canvasTex(c, opts) {
  return finish(new THREE.CanvasTexture(c), opts);
}

/** Tileable normal map from a height field (0..1 values). */
export function normalFromHeight(hf, w, h, strength = 2, opts = {}) {
  const out = new Uint8Array(w * h * 4);
  const at = (i, j) => hf[((i + w) % w) + ((j + h) % h) * w];
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const dx = (at(i + 1, j) - at(i - 1, j)) * strength;
      const dy = (at(i, j + 1) - at(i, j - 1)) * strength;
      const l = Math.sqrt(dx * dx + dy * dy + 1);
      const o = (i + j * w) * 4;
      out[o] = (0.5 - (0.5 * dx) / l) * 255;
      out[o + 1] = (0.5 + (0.5 * dy) / l) * 255;
      out[o + 2] = (0.5 + 0.5 / l) * 255;
      out[o + 3] = 255;
    }
  return dataTex(out, w, h, opts);
}

function grayTex(values, w, h, map, opts) {
  const out = new Uint8Array(w * h * 4);
  for (let p = 0; p < w * h; p++) {
    const v = Math.max(0, Math.min(255, map(values[p], p) * 255));
    out[p * 4] = out[p * 4 + 1] = out[p * 4 + 2] = v;
    out[p * 4 + 3] = 255;
  }
  return dataTex(out, w, h, opts);
}

const mix = (a, b, t) => a + (b - a) * t;
const sat = (v) => Math.max(0, Math.min(1, v));

// ------------------------------------------------------------------ materials

/** Polished concrete floor: 1 texture tile = 3 m with saw-cut joints on its edges. */
export function concreteTextures() {
  const N = 1024;
  const big = fbmField(N, N, { scale: 4, octaves: 6, seed: 11 });
  const mid = fbmField(N, N, { scale: 24, octaves: 4, seed: 23 });
  const fine = fbmField(N, N, { scale: 160, octaves: 2, seed: 31 });
  const rng = makeRng(7);
  const albedo = new Uint8Array(N * N * 4);
  const rough = new Float32Array(N * N);
  const height = new Float32Array(N * N);
  // aggregate specks and pits
  const specks = new Float32Array(N * N);
  for (let s = 0; s < 9000; s++) {
    const x = Math.floor(rng() * N);
    const y = Math.floor(rng() * N);
    const r = rng() < 0.9 ? 1 : 2;
    const v = rng() < 0.6 ? -1 : 1;
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r + 0.5) continue;
        specks[((x + dx + N) % N) + ((y + dy + N) % N) * N] = v;
      }
  }
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const p = i + j * N;
      // saw-cut joint on tile border (both axes), ~4 px wide
      const ex = Math.min(i, N - 1 - i);
      const ey = Math.min(j, N - 1 - j);
      const e = Math.min(ex, ey);
      const joint = e < 2 ? 1 : e < 4 ? 0.4 : 0;
      const stain = sat((big[p] - 0.45) * 2.2);
      let g = 0.47 + (mid[p] - 0.5) * 0.09 + (fine[p] - 0.5) * 0.05 - stain * 0.09;
      g += specks[p] * 0.05;
      g -= joint * 0.22;
      const warm = (big[p] - 0.5) * 0.02;
      const o = p * 4;
      albedo[o] = sat(g + warm) * 255;
      albedo[o + 1] = sat(g + warm * 0.6) * 255;
      albedo[o + 2] = sat(g - warm * 0.4 + 0.01) * 255;
      albedo[o + 3] = 255;
      rough[p] = sat(0.38 + (mid[p] - 0.5) * 0.25 + stain * 0.22 + joint * 0.4 + Math.abs(specks[p]) * 0.1);
      height[p] = fine[p] * 0.35 + mid[p] * 0.15 + (specks[p] < 0 ? -0.6 : 0) - joint * 1.2;
    }
  return {
    map: dataTex(albedo, N, N, { srgb: true }),
    roughnessMap: grayTex(rough, N, N, (v) => v),
    normalMap: normalFromHeight(height, N, N, 1.6),
  };
}

/** Painted concrete masonry units. One tile = 2.0 m x 1.0 m (5 x 5 blocks). */
export function blockWallTextures(paint = [0.74, 0.76, 0.78]) {
  const W = 1024;
  const H = 512;
  const n1 = fbmField(W, H, { scale: 32, octaves: 4, seed: 5 });
  const n2 = fbmField(W, H, { scale: 200, octaves: 2, seed: 9 });
  const albedo = new Uint8Array(W * H * 4);
  const rough = new Float32Array(W * H);
  const height = new Float32Array(W * H);
  const rows = 5;
  const bw = W / 5;
  const bh = H / rows;
  const mortar = 5;
  for (let j = 0; j < H; j++) {
    const row = Math.floor(j / bh);
    const off = row % 2 ? bw / 2 : 0;
    for (let i = 0; i < W; i++) {
      const p = i + j * W;
      const lx = (((i + off) % bw) + bw) % bw;
      const ly = j % bh;
      const ed = Math.min(lx, bw - lx, ly, bh - ly);
      const inMortar = ed < mortar;
      const blockId = Math.floor((i + off) / bw) + row * 7;
      const tint = (hash3(blockId, row, 3) - 0.5) * 0.035;
      const pit = n2[p] < 0.28 ? (0.28 - n2[p]) * 1.5 : 0;
      let shade = 1 + (n1[p] - 0.5) * 0.08 + tint - pit * 0.35;
      if (inMortar) shade *= 0.9;
      const o = p * 4;
      albedo[o] = sat(paint[0] * shade) * 255;
      albedo[o + 1] = sat(paint[1] * shade) * 255;
      albedo[o + 2] = sat(paint[2] * shade) * 255;
      albedo[o + 3] = 255;
      rough[p] = inMortar ? 0.9 : 0.72 + (n1[p] - 0.5) * 0.12;
      const bevel = Math.min(1, ed / (mortar + 4));
      height[p] = (inMortar ? 0 : 0.6 + bevel * 0.4) + n2[p] * 0.25 - pit * 0.8;
    }
  }
  return {
    map: dataTex(albedo, W, H, { srgb: true }),
    roughnessMap: grayTex(rough, W, H, (v) => v),
    normalMap: normalFromHeight(height, W, H, 3.0),
  };
}

/** Ribbed rubber matting for podium tops. */
export function rubberTextures() {
  const N = 512;
  const n = fbmField(N, N, { scale: 64, octaves: 3, seed: 41 });
  const height = new Float32Array(N * N);
  const albedo = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const p = i + j * N;
      // coin-pattern (round studs)
      const cx = ((i % 32) - 16) / 16;
      const cy = ((j % 32) - 16) / 16;
      const r = Math.sqrt(cx * cx + cy * cy);
      const stud = r < 0.55 ? 1 : r < 0.7 ? (0.7 - r) / 0.15 : 0;
      height[p] = stud * 0.8 + n[p] * 0.2;
      const g = 0.085 + n[p] * 0.04 + stud * 0.01;
      const o = p * 4;
      albedo[o] = albedo[o + 1] = albedo[o + 2] = g * 255;
      albedo[o + 3] = 255;
    }
  return {
    map: dataTex(albedo, N, N, { srgb: true }),
    normalMap: normalFromHeight(height, N, N, 2.5),
  };
}

/** Brushed metal roughness/normal (streaks along U). */
export function brushedTextures(seed = 3) {
  const W = 512;
  const H = 512;
  const rng = makeRng(seed);
  const rowNoise = new Float32Array(H);
  for (let j = 0; j < H; j++) rowNoise[j] = rng();
  const height = new Float32Array(W * H);
  const rough = new Float32Array(W * H);
  const n = fbmField(W, H, { scale: 6, octaves: 3, seed: seed + 1 });
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const p = i + j * W;
      const streak = rowNoise[j] * 0.7 + rowNoise[(j + 1) % H] * 0.3;
      height[p] = streak;
      rough[p] = 0.28 + streak * 0.12 + (n[p] - 0.5) * 0.1;
    }
  return {
    roughnessMap: grayTex(rough, W, H, (v) => v),
    normalMap: normalFromHeight(height, W, H, 0.6),
  };
}

/** Rough plywood/OSB-like wood planks for crates and pallets. */
export function plankTextures(base = [0.62, 0.47, 0.3]) {
  const W = 512;
  const H = 512;
  const grain = fbmField(W, H, { scale: 6, octaves: 5, seed: 77 });
  const fine = fbmField(W, H, { scale: 90, octaves: 2, seed: 79 });
  const albedo = new Uint8Array(W * H * 4);
  const height = new Float32Array(W * H);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const p = i + j * W;
      const plank = Math.floor(j / 128);
      const gap = j % 128 < 3 ? 1 : 0;
      const g = grain[(i + ((j * 7) % W) * 0 + plank * 97) % W + j * W];
      const lines = Math.sin((j / H) * 220 + g * 22 + plank * 3) * 0.5 + 0.5;
      const t = 0.8 + lines * 0.18 + (fine[p] - 0.5) * 0.12 + (hash3(plank, 1, 5) - 0.5) * 0.15;
      const o = p * 4;
      const s = gap ? 0.35 : t;
      albedo[o] = sat(base[0] * s) * 255;
      albedo[o + 1] = sat(base[1] * s) * 255;
      albedo[o + 2] = sat(base[2] * s) * 255;
      albedo[o + 3] = 255;
      height[p] = gap ? 0 : 0.6 + lines * 0.2 + fine[p] * 0.2;
    }
  return {
    map: dataTex(albedo, W, H, { srgb: true }),
    normalMap: normalFromHeight(height, W, H, 1.5),
  };
}

// ------------------------------------------------------------------ decals

const SPLAT_STYLE = {
  tomato: { base: [0.62, 0.05, 0.03], hi: [0.86, 0.2, 0.08], seeds: [0.93, 0.8, 0.45], alpha: 0.95 },
  egg: { base: [0.97, 0.95, 0.88], hi: [0.98, 0.72, 0.1], seeds: null, alpha: 0.85, yolk: true },
  cream: { base: [0.98, 0.97, 0.93], hi: [1, 1, 1], seeds: null, alpha: 1 },
  melon: { base: [0.85, 0.2, 0.28], hi: [0.98, 0.42, 0.46], seeds: [0.08, 0.06, 0.05], alpha: 0.9 },
  juice: { base: [0.7, 0.12, 0.14], hi: [0.85, 0.3, 0.3], seeds: null, alpha: 0.6 },
};

/** Irregular splat with droplets. Returns {map, normalMap} on a 256 canvas. */
export function splatTextures(kind = 'tomato', seed = 1) {
  const st = SPLAT_STYLE[kind] || SPLAT_STYLE.tomato;
  const N = 256;
  const rng = makeRng(seed * 31 + kind.length);
  const field = new Float32Array(N * N);
  const blobs = [];
  blobs.push([0.5, 0.5, 0.2 + rng() * 0.05]);
  const arms = 7 + Math.floor(rng() * 6);
  for (let a = 0; a < arms; a++) {
    const ang = rng() * Math.PI * 2;
    const len = 0.12 + rng() * 0.25;
    const steps = 4;
    for (let s = 1; s <= steps; s++) {
      const t = (s / steps) * len;
      blobs.push([0.5 + Math.cos(ang) * t, 0.5 + Math.sin(ang) * t, (0.07 - t * 0.12) * (0.7 + rng() * 0.6)]);
    }
    if (rng() < 0.8)
      blobs.push([0.5 + Math.cos(ang) * (len + 0.05), 0.5 + Math.sin(ang) * (len + 0.05), 0.012 + rng() * 0.02]);
  }
  for (let d = 0; d < 26; d++) {
    const ang = rng() * Math.PI * 2;
    const r = 0.28 + rng() * 0.2;
    blobs.push([0.5 + Math.cos(ang) * r, 0.5 + Math.sin(ang) * r, 0.004 + rng() * 0.012]);
  }
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const x = i / N;
      const y = j / N;
      let f = 0;
      for (const [bx, by, br] of blobs) {
        if (br <= 0) continue;
        const dx = x - bx;
        const dy = y - by;
        f += (br * br) / (dx * dx + dy * dy + 1e-5);
      }
      field[i + j * N] = f;
    }
  const c = canvas(N, N);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(N, N);
  const height = new Float32Array(N * N);
  const noise = fbmField(N, N, { scale: 16, octaves: 3, seed: seed + 3 });
  for (let p = 0; p < N * N; p++) {
    const f = field[p];
    const edge = sat((f - 1.0) * 3);
    const thick = sat((f - 1.0) * 0.6);
    height[p] = thick * 0.8 + noise[p] * 0.2 * edge;
    const hi = sat(thick * 0.9 + (noise[p] - 0.5) * 0.6);
    let r = mix(st.base[0], st.hi[0], hi);
    let g = mix(st.base[1], st.hi[1], hi);
    let b = mix(st.base[2], st.hi[2], hi);
    if (st.yolk) {
      const x = (p % N) / N - 0.5;
      const y = Math.floor(p / N) / N - 0.5;
      const yolk = sat((0.1 - Math.sqrt(x * x + y * y)) * 40);
      r = mix(r, 0.98, yolk);
      g = mix(g, 0.66, yolk);
      b = mix(b, 0.08, yolk);
      height[p] += yolk * 0.8;
    }
    img.data[p * 4] = r * 255;
    img.data[p * 4 + 1] = g * 255;
    img.data[p * 4 + 2] = b * 255;
    img.data[p * 4 + 3] = edge * st.alpha * 255;
  }
  ctx.putImageData(img, 0, 0);
  if (st.seeds) {
    for (let s = 0; s < 30; s++) {
      const ang = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * 0.22;
      const x = (0.5 + Math.cos(ang) * r) * N;
      const y = (0.5 + Math.sin(ang) * r) * N;
      if (field[Math.floor(x) + Math.floor(y) * N] < 1.6) continue;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rng() * Math.PI);
      ctx.fillStyle = `rgba(${st.seeds.map((v) => Math.round(v * 255)).join(',')},0.95)`;
      ctx.beginPath();
      ctx.ellipse(0, 0, 3.2, 1.8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
  return {
    map: canvasTex(c, { srgb: true }),
    normalMap: normalFromHeight(height, N, N, 4),
  };
}

/** A concave dent: normal map + subtle darkening alpha. */
export function dentTextures() {
  const N = 128;
  const height = new Float32Array(N * N);
  const c = canvas(N, N);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(N, N);
  const noise = fbmField(N, N, { scale: 8, octaves: 3, seed: 91 });
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const x = (i / N - 0.5) * 2;
      const y = (j / N - 0.5) * 2;
      const r = Math.sqrt(x * x + y * y) * (0.9 + noise[i + j * N] * 0.2);
      const h = r < 1 ? -(Math.cos(r * Math.PI * 0.5) ** 2) : 0;
      height[i + j * N] = h;
      const p = (i + j * N) * 4;
      const a = r < 1 ? (1 - r) * 0.55 : 0;
      img.data[p] = img.data[p + 1] = img.data[p + 2] = 120;
      img.data[p + 3] = a * 255;
    }
  ctx.putImageData(img, 0, 0);
  return { map: canvasTex(c, { srgb: true }), normalMap: normalFromHeight(height, N, N, 6) };
}

/** Soft dust/smoke puff for sprites. */
export function puffTexture() {
  const N = 128;
  const c = canvas(N, N);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(N, N);
  const noise = fbmField(N, N, { scale: 4, octaves: 4, seed: 61 });
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const x = (i / N - 0.5) * 2;
      const y = (j / N - 0.5) * 2;
      const r = Math.sqrt(x * x + y * y);
      const a = sat(1 - r) ** 1.6 * (0.55 + noise[i + j * N] * 0.6);
      const p = (i + j * N) * 4;
      img.data[p] = img.data[p + 1] = img.data[p + 2] = 255;
      img.data[p + 3] = sat(a) * 255;
    }
  ctx.putImageData(img, 0, 0);
  return canvasTex(c, { srgb: true });
}

/** Glow sprite for sparks and lights. */
export function glowTexture() {
  const N = 64;
  const c = canvas(N, N);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,240,200,0.6)');
  g.addColorStop(1, 'rgba(255,200,120,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, N, N);
  return canvasTex(c, { srgb: true });
}

/** Printed safety sign. */
export function signTexture(lines, { bg = '#f2c200', fg = '#111', w = 1024, h = 512, stripe = true } = {}) {
  const c = canvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  if (stripe) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, 56);
    ctx.rect(0, h - 56, w, 56);
    ctx.clip();
    for (let x = -h; x < w + h; x += 64) {
      ctx.fillStyle = '#111';
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 32, 0);
      ctx.lineTo(x + 32 + h, h);
      ctx.lineTo(x + h, h);
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lh = (h - 140) / lines.length;
  lines.forEach((line, i) => {
    const size = Math.min(lh * 0.72, (w * 1.6) / Math.max(6, line.length));
    ctx.font = `900 ${size}px Arial, Helvetica, sans-serif`;
    ctx.fillText(line, w / 2, 70 + lh * (i + 0.5));
  });
  // wear
  const rng = makeRng(lines.join('').length);
  for (let s = 0; s < 400; s++) {
    ctx.fillStyle = `rgba(255,255,255,${rng() * 0.12})`;
    ctx.fillRect(rng() * w, rng() * h, rng() * 4, rng() * 4);
  }
  return canvasTex(c, { srgb: true });
}
