// Small rendered pictures of every object and head for the HUD and the
// locker. Rendered once with a throwaway WebGL renderer, kept as data URLs.

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createItemModel } from './gfx/itemModels.js';
import { createHead } from './gfx/headModel.js';
import { ITEMS } from '../shared/items.js';
import { HEADS } from '../shared/heads.js';

const thumbs = new Map();

// how each object is posed for its picture
const POSE = {
  tomato: [0.35, 0.3, 0],
  baseball: [0.4, 0.8, 0.2],
  duck: [0.25, -0.6, 0],
  brick: [0.45, 0.6, 0.1],
  egg: [0.2, 0.4, 0.5],
  basketball: [0.3, 0.5, 0.1],
  mug: [0.25, -0.5, 0],
  pie: [0.75, 0.3, 0],
  wrench: [1.0, 0.4, 0.15],
  watermelon: [0.3, 0.7, 0.1],
  pan: [0.7, -0.4, 0],
  bowling: [0.5, 0.4, 0.2],
  anvil: [0.25, -0.65, 0],
};

export function getThumb(id) {
  return thumbs.get(id) || '';
}

/** Renders all thumbnails. Yields between items so the page stays responsive. */
export async function buildThumbs(onProgress) {
  const size = 192;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  } catch {
    return;
  }
  renderer.setSize(size, size, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.25;
  renderer.setClearColor(0x000000, 0);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
  pmrem.dispose();

  const scene = new THREE.Scene();
  scene.environment = env;
  const key = new THREE.DirectionalLight(0xfff2e6, 2.2);
  key.position.set(1.5, 2.5, 2);
  const rim = new THREE.DirectionalLight(0xcfe0ff, 1.4);
  rim.position.set(-2, 1, -1.5);
  scene.add(key, rim);
  const cam = new THREE.PerspectiveCamera(28, 1, 0.01, 20);

  const shoot = (obj, id, fill = 0.78) => {
    scene.add(obj);
    obj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(obj);
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const dist = sphere.radius / Math.sin(THREE.MathUtils.degToRad(cam.fov / 2)) / fill;
    cam.position.set(sphere.center.x, sphere.center.y + dist * 0.18, sphere.center.z + dist);
    cam.lookAt(sphere.center);
    renderer.render(scene, cam);
    thumbs.set(id, canvas.toDataURL('image/png'));
    scene.remove(obj);
  };

  const total = ITEMS.length + HEADS.length;
  let done = 0;
  for (const it of ITEMS) {
    const m = createItemModel(it.id, 1);
    const [rx, ry, rz] = POSE[it.id] || [0.3, 0.5, 0];
    m.rotation.set(rx, ry, rz);
    shoot(m, it.id);
    onProgress?.(++done / total);
    await new Promise((r) => setTimeout(r, 0));
  }
  for (const h of HEADS) {
    const head = createHead(h.id);
    head.root.rotation.y = 0.45;
    shoot(head.root, `head:${h.id}`, 0.86);
    onProgress?.(++done / total);
    await new Promise((r) => setTimeout(r, 0));
  }
  env.dispose();
  renderer.dispose();
  renderer.forceContextLoss?.();
}
