// Dev-only viewer: /tools/scene.html?mode=items | mode=arena&team=0
import * as THREE from 'three';
import { Renderer } from '../src/client/gfx/renderer.js';
import { createHead } from '../src/client/gfx/headModel.js';
import { createItemModel } from '../src/client/gfx/itemModels.js';
import { Arena } from '../src/client/gfx/arena.js';
import { ITEMS } from '../src/shared/items.js';
import { ARENA, podiumCenter, throwerFrame } from '../src/shared/constants.js';

const params = new URLSearchParams(location.search);
const mode = params.get('mode') || 'items';
const r = new Renderer(document.getElementById('app'), params.get('q') || 'high');
const scene = new THREE.Scene();
const cam = new THREE.PerspectiveCamera(Number(params.get('fov') || 30), innerWidth / innerHeight, 0.01, 80);
const t0 = performance.now();

if (mode === 'items') {
  scene.background = new THREE.Color(0x2b2e33);
  const only = params.get('ids');
  const list = only ? ITEMS.filter((i) => only.split(',').includes(i.id)) : ITEMS;
  const cols = Number(params.get('cols') || 5);
  const gap = Number(params.get('gap') || 0.42);
  list.forEach((it, i) => {
    const m = createItemModel(it.id, i);
    const box = new THREE.Box3().setFromObject(m);
    const cx = i % cols;
    const cz = Math.floor(i / cols);
    m.position.set((cx - (cols - 1) / 2) * gap, -box.min.y, (cz - 1) * gap);
    if (params.get('spin')) m.rotation.y = Number(params.get('spin'));
    scene.add(m);
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.6 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const key = new THREE.SpotLight(0xfff1e0, 30, 0, 0.7, 0.5, 2);
  key.position.set(1.5, 3, 2);
  key.target.position.set(0, 0, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0002;
  key.shadow.normalBias = 0.01;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(0xcfe0ff, 1.2);
  rim.position.set(-2, 1.5, -2);
  scene.add(rim);
  scene.environmentIntensity = 0.7;
  const yaw = Number(params.get('yaw') || 0);
  const dist = Number(params.get('dist') || 3.2);
  const up = Number(params.get('up') || 1.4);
  cam.position.set(Math.sin(yaw) * dist, up, Math.cos(yaw) * dist);
  cam.lookAt(0, 0.05, 0);
} else {
  const arena = new Arena(r);
  scene.add(arena.group);
  arena.setShadowQuality(r.quality.shadowSize);
  const types = (params.get('heads') || 'foam,foam').split(',');
  for (const team of [0, 1]) {
    const h = createHead(types[team]);
    const c = podiumCenter(team);
    h.root.position.set(c.x, ARENA.podiumHeight, c.z);
    if (team === 0) h.root.rotation.y = Math.PI;
    scene.add(h.root);
  }
  scene.background = new THREE.Color(0x101113);
  const team = Number(params.get('team') || 0);
  if (params.get('cam') === 'side') {
    cam.position.set(Number(params.get('cx') || 6), Number(params.get('cy') || 3), Number(params.get('cz') || 0));
    cam.lookAt(Number(params.get('lx') || 0), Number(params.get('ly') || 1), Number(params.get('lz') || 0));
    cam.fov = Number(params.get('fov') || 30);
    cam.updateProjectionMatrix();
  } else {
    const f = throwerFrame(team, 0);
    cam.fov = Number(params.get('fov') || 46);
    cam.position.set(f.cam.x, f.cam.y, f.cam.z);
    const target = podiumCenter(1 - team);
    cam.lookAt(target.x, ARENA.podiumHeight + 0.15, target.z);
    cam.updateProjectionMatrix();
  }
  arena.drawScoreboard({ score: [1, 2], time: '0:42', label: 'ROUND 3' });
}

r.setScene(scene, cam);
let frames = 0;
function loop() {
  r.render(1 / 60);
  if (++frames === 6) {
    window.__ready = true;
    console.log('build+6 frames ms', Math.round(performance.now() - t0));
  }
  requestAnimationFrame(loop);
}
loop();
