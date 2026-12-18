// The mannequin head, sculpted as a signed distance field in real-world
// centimetres (origin at the bottom of the neck, +Y up, +Z out of the face)
// and meshed with surface nets.

import { sdEllipsoid, sdRoundCone, smin, smax, surfaceNets } from './sdf.js';

export function headSDF(x, y, z) {
  const ax = Math.abs(x);
  // cranium and back of the skull
  let d = sdEllipsoid(x, y - 20.2, z + 1.1, 7.7, 9.4, 9.6);
  d = smin(d, sdEllipsoid(x, y - 19.2, z + 3.4, 7.2, 8.2, 8.2), 2.0);
  // forehead fullness
  d = smin(d, sdEllipsoid(x, y - 22.0, z - 3.4, 6.6, 6.2, 6.0), 2.0);
  // face block (maxilla + jaw)
  d = smin(d, sdEllipsoid(x, y - 14.0, z - 3.2, 5.7, 6.8, 6.0), 3.0);
  // jaw angles
  d = smin(d, sdEllipsoid(ax - 4.7, y - 11.9, z + 0.1, 1.8, 2.4, 2.7), 2.2);
  // chin
  d = smin(d, sdEllipsoid(x, y - 8.7, z - 6.15, 2.5, 1.9, 2.1), 1.8);
  // cheekbones
  d = smin(d, sdEllipsoid(ax - 3.9, y - 17.2, z - 5.9, 2.3, 1.6, 2.0), 1.6);
  // brow ridge
  d = smin(d, sdEllipsoid(x, y - 20.4, z - 7.6, 5.0, 1.3, 1.6), 1.4);
  // eye sockets
  d = smax(d, -sdEllipsoid(ax - 3.3, y - 18.6, z - 9.35, 2.2, 1.45, 1.65), 1.4);
  // closed eyelids
  d = smin(d, sdEllipsoid(ax - 3.25, y - 18.45, z - 7.15, 1.6, 1.1, 1.25), 0.5);
  // nose bridge and tip
  d = smin(d, sdRoundCone(x, y, z, 0, 19.4, 8.8, 0, 15.9, 10.6, 0.72, 1.05), 0.9);
  // nose wings
  d = smin(d, sdEllipsoid(ax - 1.15, y - 15.45, z - 9.55, 0.85, 0.75, 0.9), 0.6);
  // nostrils
  d = smax(d, -sdEllipsoid(ax - 0.68, y - 14.95, z - 10.25, 0.34, 0.24, 0.45), 0.25);
  // lips
  d = smin(d, sdEllipsoid(x, y - 13.55, z - 9.0, 2.35, 0.7, 1.0), 0.6);
  d = smin(d, sdEllipsoid(x, y - 12.55, z - 8.75, 1.95, 0.75, 0.95), 0.6);
  // mouth line
  d = smax(d, -sdEllipsoid(x, y - 13.05, z - 9.8, 2.2, 0.12, 0.9), 0.15);
  // philtrum dip
  d = smax(d, -sdEllipsoid(x, y - 14.3, z - 9.8, 0.35, 0.6, 0.25), 0.3);
  // ears
  {
    const ey = y - 17.0;
    const ez = z + 0.6;
    // tilt the ear back a little
    const c = Math.cos(0.25);
    const s = Math.sin(0.25);
    const ry = ey * c - ez * s;
    const rz = ey * s + ez * c;
    let ear = sdEllipsoid(ax - 7.45, ry, rz, 0.95, 3.0, 1.85);
    // ear bowl
    ear = smax(ear, -sdEllipsoid(ax - 8.45, ry + 0.3, rz - 0.15, 0.5, 1.7, 0.85), 0.35);
    d = smin(d, ear, 0.8);
  }
  // neck
  d = smin(d, sdRoundCone(x, y, z, 0, 0, -0.6, 0, 12.5, -0.9, 5.45, 5.0), 2.5);
  // flat bottom
  return Math.max(d, -y);
}

export const HEAD_BOUNDS = { min: [-9.6, -0.6, -12.8], max: [9.6, 30.6, 13.2] };

export function buildHeadMesh(cell = 0.3) {
  return surfaceNets(headSDF, HEAD_BOUNDS.min, HEAD_BOUNDS.max, cell, { project: 2, coarse: 4 });
}
