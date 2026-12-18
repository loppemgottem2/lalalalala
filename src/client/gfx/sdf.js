// Signed distance helpers and a surface-nets mesher. Used to sculpt organic
// shapes (the mannequin head, the rubber duck) procedurally at load time.

export function sdEllipsoid(px, py, pz, rx, ry, rz) {
  const k0 = Math.sqrt((px / rx) ** 2 + (py / ry) ** 2 + (pz / rz) ** 2);
  const k1 = Math.sqrt((px / (rx * rx)) ** 2 + (py / (ry * ry)) ** 2 + (pz / (rz * rz)) ** 2);
  return k1 === 0 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
}

export function sdSphere(px, py, pz, r) {
  return Math.sqrt(px * px + py * py + pz * pz) - r;
}

// Inigo Quilez' round cone between points a and b with radii r1, r2
export function sdRoundCone(px, py, pz, ax, ay, az, bx, by, bz, r1, r2) {
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const l2 = bax * bax + bay * bay + baz * baz;
  const rr = r1 - r2;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const y = pax * bax + pay * bay + paz * baz;
  const z = y - l2;
  const xx = pax * l2 - bax * y;
  const xy = pay * l2 - bay * y;
  const xz = paz * l2 - baz * y;
  const x2 = xx * xx + xy * xy + xz * xz;
  const y2 = y * y * l2;
  const z2 = z * z * l2;
  const k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
  if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
  return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}

export function smin(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

export function smax(a, b, k) {
  return -smin(-a, -b, k);
}

/**
 * Surface nets over a regular grid.
 * @param f signed distance function (x,y,z) => number
 * @param min [x,y,z] lower corner, max [x,y,z] upper corner, cell size
 * @returns {positions: Float32Array, normals: Float32Array, indices: Uint32Array}
 */
export function surfaceNets(f, min, max, cell, { project = 2, coarse = 4 } = {}) {
  const nx = Math.ceil((max[0] - min[0]) / cell) + 1;
  const ny = Math.ceil((max[1] - min[1]) / cell) + 1;
  const nz = Math.ceil((max[2] - min[2]) / cell) + 1;
  const grid = new Float32Array(nx * ny * nz);
  const idx = (i, j, k) => i + nx * (j + ny * k);

  // Coarse pass: values far from the surface only need their sign.
  const cnx = Math.ceil((nx - 1) / coarse) + 1;
  const cny = Math.ceil((ny - 1) / coarse) + 1;
  const cnz = Math.ceil((nz - 1) / coarse) + 1;
  const cg = new Float32Array(cnx * cny * cnz);
  for (let k = 0; k < cnz; k++)
    for (let j = 0; j < cny; j++)
      for (let i = 0; i < cnx; i++) {
        cg[i + cnx * (j + cny * k)] = f(
          min[0] + Math.min(i * coarse, nx - 1) * cell,
          min[1] + Math.min(j * coarse, ny - 1) * cell,
          min[2] + Math.min(k * coarse, nz - 1) * cell,
        );
      }
  const margin = coarse * cell * 1.9;
  for (let k = 0; k < nz; k++) {
    const ck = Math.round(k / coarse);
    for (let j = 0; j < ny; j++) {
      const cj = Math.round(j / coarse);
      for (let i = 0; i < nx; i++) {
        const ci = Math.round(i / coarse);
        const cv = cg[Math.min(ci, cnx - 1) + cnx * (Math.min(cj, cny - 1) + cny * Math.min(ck, cnz - 1))];
        grid[idx(i, j, k)] =
          Math.abs(cv) > margin ? cv : f(min[0] + i * cell, min[1] + j * cell, min[2] + k * cell);
      }
    }
  }

  // One vertex per cell that the surface passes through.
  const cellVert = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const cidx = (i, j, k) => i + (nx - 1) * (j + (ny - 1) * k);
  const pos = [];
  const corners = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
    [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
  ];
  const edges = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  const v = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const [a, b, d] = corners[c];
          v[c] = grid[idx(i + a, j + b, k + d)];
          if (v[c] < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let n = 0;
        for (const [e0, e1] of edges) {
          const a0 = v[e0];
          const a1 = v[e1];
          if (a0 < 0 === a1 < 0) continue;
          const t = a0 / (a0 - a1);
          const c0 = corners[e0];
          const c1 = corners[e1];
          sx += c0[0] + (c1[0] - c0[0]) * t;
          sy += c0[1] + (c1[1] - c0[1]) * t;
          sz += c0[2] + (c1[2] - c0[2]) * t;
          n++;
        }
        cellVert[cidx(i, j, k)] = pos.length / 3;
        pos.push(min[0] + (i + sx / n) * cell, min[1] + (j + sy / n) * cell, min[2] + (k + sz / n) * cell);
      }

  // Quads across every grid edge with a sign change.
  const indices = [];
  const quad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) indices.push(a, c, b, a, d, c);
    else indices.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const a0 = grid[idx(i, j, k)] < 0;
        if (a0 === grid[idx(i + 1, j, k)] < 0) continue;
        quad(cellVert[cidx(i, j - 1, k - 1)], cellVert[cidx(i, j, k - 1)], cellVert[cidx(i, j, k)], cellVert[cidx(i, j - 1, k)], !a0);
      }
  for (let k = 1; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const a0 = grid[idx(i, j, k)] < 0;
        if (a0 === grid[idx(i, j + 1, k)] < 0) continue;
        quad(cellVert[cidx(i - 1, j, k - 1)], cellVert[cidx(i - 1, j, k)], cellVert[cidx(i, j, k)], cellVert[cidx(i, j, k - 1)], !a0);
      }
  for (let k = 0; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const a0 = grid[idx(i, j, k)] < 0;
        if (a0 === grid[idx(i, j, k + 1)] < 0) continue;
        quad(cellVert[cidx(i - 1, j - 1, k)], cellVert[cidx(i, j - 1, k)], cellVert[cidx(i, j, k)], cellVert[cidx(i - 1, j, k)], !a0);
      }

  // Snap vertices onto the true surface and take normals from the gradient.
  const positions = new Float32Array(pos);
  const normals = new Float32Array(pos.length);
  const h = cell * 0.25;
  for (let p = 0; p < positions.length; p += 3) {
    let x = positions[p];
    let y = positions[p + 1];
    let z = positions[p + 2];
    let gx = 0;
    let gy = 0;
    let gz = 0;
    for (let it = 0; it <= project; it++) {
      gx = f(x + h, y, z) - f(x - h, y, z);
      gy = f(x, y + h, z) - f(x, y - h, z);
      gz = f(x, y, z + h) - f(x, y, z - h);
      const gl = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
      gx /= gl;
      gy /= gl;
      gz /= gl;
      if (it === project) break;
      const d = f(x, y, z);
      const step = Math.max(-cell, Math.min(cell, d));
      x -= gx * step;
      y -= gy * step;
      z -= gz * step;
    }
    positions[p] = x;
    positions[p + 1] = y;
    positions[p + 2] = z;
    normals[p] = gx;
    normals[p + 1] = gy;
    normals[p + 2] = gz;
  }
  return { positions, normals, indices: new Uint32Array(indices) };
}
