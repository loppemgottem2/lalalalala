// Dev-only viewer for sculpt/material checks: /tools/view.html?types=foam,gel&yaw=0.5
import * as THREE from 'three';
import { Renderer } from '../src/client/gfx/renderer.js';
import { createHead } from '../src/client/gfx/headModel.js';
const params = new URLSearchParams(location.search);
const types = (params.get('types') || 'foam').split(',');
const r = new Renderer(document.getElementById('app'), params.get('q') || 'high');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2b2e33);
const cam = new THREE.PerspectiveCamera(Number(params.get('fov') || 26), innerWidth / innerHeight, 0.01, 50);
const yaw = Number(params.get('yaw') || 0.35);
const dist = Number(params.get('dist') || 1.6);
const width = (types.length - 1) * 0.34;
cam.position.set(Math.sin(yaw) * dist, 0.32 + Number(params.get('up') || 0.08), Math.cos(yaw) * dist);
cam.lookAt(0, 0.22, 0);
types.forEach((t, i) => {
  const h = createHead(t);
  h.root.position.x = i * 0.34 - width / 2;
  scene.add(h.root);
});
const floor = new THREE.Mesh(new THREE.CircleGeometry(3, 64), new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.6 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);
const key = new THREE.SpotLight(0xfff1e0, 14, 0, 0.6, 0.5, 2);
key.position.set(1.2, 2.2, 1.6);
key.target.position.set(0, 0.2, 0);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.bias = -0.0002;
key.shadow.normalBias = 0.01;
scene.add(key, key.target);
const rim = new THREE.DirectionalLight(0xcfe0ff, 1.2);
rim.position.set(-2, 1.5, -2);
scene.add(rim);
scene.environmentIntensity = 0.6;
r.setScene(scene, cam);
let frames = 0;
function loop() {
  r.render(1 / 60);
  if (++frames === 6) window.__ready = true;
  requestAnimationFrame(loop);
}
loop();
