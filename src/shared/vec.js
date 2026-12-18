// Tiny allocation-light vector/quaternion helpers for the simulation
// (kept independent from three.js so the server can use them).

export function v3(x = 0, y = 0, z = 0) {
  return { x, y, z };
}

export function len3(v) {
  return Math.hypot(v.x, v.y, v.z);
}

export function norm3(v) {
  const l = len3(v) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

export function qRotate(q, v) {
  const { x: qx, y: qy, z: qz, w: qw } = q;
  const { x, y, z } = v;
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  return {
    x: x + qw * tx + (qy * tz - qz * ty),
    y: y + qw * ty + (qz * tx - qx * tz),
    z: z + qw * tz + (qx * ty - qy * tx),
  };
}

export function qConj(q) {
  return { x: -q.x, y: -q.y, z: -q.z, w: q.w };
}

export function qMul(a, b) {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

export function qAxisAngle(axis, angle) {
  const s = Math.sin(angle / 2);
  return { x: axis.x * s, y: axis.y * s, z: axis.z * s, w: Math.cos(angle / 2) };
}

export function qRandom(rng = Math.random) {
  const u1 = rng();
  const u2 = rng();
  const u3 = rng();
  const a = Math.sqrt(1 - u1);
  const b = Math.sqrt(u1);
  return {
    x: a * Math.sin(2 * Math.PI * u2),
    y: a * Math.cos(2 * Math.PI * u2),
    z: b * Math.sin(2 * Math.PI * u3),
    w: b * Math.cos(2 * Math.PI * u3),
  };
}

export function randomUnit(rng = Math.random) {
  const z = rng() * 2 - 1;
  const t = rng() * Math.PI * 2;
  const r = Math.sqrt(1 - z * z);
  return { x: r * Math.cos(t), y: r * Math.sin(t), z };
}

export function gaussian(rng = Math.random) {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// Direction to launch at `speed` from o to hit t under gravity g (no drag).
// Returns null when the target is out of range.
export function solveLaunch(o, t, speed, g = 9.81, high = false) {
  const dx = t.x - o.x;
  const dz = t.z - o.z;
  const dy = t.y - o.y;
  const d = Math.hypot(dx, dz);
  if (d < 1e-4) return null;
  const v2 = speed * speed;
  const disc = v2 * v2 - g * (g * d * d + 2 * dy * v2);
  if (disc < 0) return null;
  const root = Math.sqrt(disc);
  const ang = Math.atan((v2 + (high ? root : -root)) / (g * d));
  const c = Math.cos(ang);
  return { x: (dx / d) * c, y: Math.sin(ang), z: (dz / d) * c, angle: ang };
}
