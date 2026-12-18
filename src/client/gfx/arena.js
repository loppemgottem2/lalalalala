// The impact-test lab: concrete floor, painted block walls, steel ceiling
// trusses with LED high-bays, two pedestal podiums and some lab clutter.

import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { ARENA, TEAM_COLORS, podiumCenter } from '../../shared/constants.js';
import {
  concreteTextures,
  blockWallTextures,
  rubberTextures,
  brushedTextures,
  plankTextures,
  signTexture,
  canvas,
  canvasTex,
} from './textures.js';

const HW = ARENA.roomHalfWidth;
const HL = ARENA.roomHalfLength;
const RH = ARENA.roomHeight;

function mesh(geo, mat, { cast = true, receive = true } = {}) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

function cloneTex(t, rx, ry) {
  const c = t.clone();
  c.wrapS = c.wrapT = THREE.RepeatWrapping;
  c.repeat.set(rx, ry);
  c.needsUpdate = true;
  return c;
}

export class Arena {
  constructor(renderer) {
    this.group = new THREE.Group();
    this.renderer = renderer;
    this.aniso = Math.min(8, renderer.maxAnisotropy || 4);
    this.ledMaterials = [];
    this.spots = [];
    RectAreaLightUniformsLib.init();
    this._floor();
    this._walls();
    this._ceiling();
    this._podiums();
    this._props();
    this._lights();
    this._scoreboards();
  }

  // ---------------------------------------------------------------- floor

  _floor() {
    const t = concreteTextures();
    const rx = (HW * 2) / 3;
    const ry = (HL * 2) / 3;
    for (const k of ['map', 'roughnessMap', 'normalMap']) t[k].anisotropy = this.aniso;
    const mat = new THREE.MeshStandardMaterial({
      map: cloneTex(t.map, rx, ry),
      roughnessMap: cloneTex(t.roughnessMap, rx, ry),
      normalMap: cloneTex(t.normalMap, rx, ry),
      normalScale: new THREE.Vector2(0.6, 0.6),
      roughness: 1,
      metalness: 0,
      envMapIntensity: 0.9,
    });
    const floor = mesh(new THREE.PlaneGeometry(HW * 2, HL * 2), mat, { cast: false });
    floor.rotation.x = -Math.PI / 2;
    this.group.add(floor);
    this.floor = floor;

    // safety paint: yellow boxes around each podium and a dashed centre line
    const paint = new THREE.MeshStandardMaterial({
      color: new THREE.Color().setRGB(0.95, 0.72, 0.05, THREE.SRGBColorSpace),
      roughness: 0.55,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const line = (x, z, w, d) => {
      const m = mesh(new THREE.PlaneGeometry(w, d), paint, { cast: false });
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, 0.002, z);
      this.group.add(m);
    };
    for (const team of [0, 1]) {
      const c = podiumCenter(team);
      const s = 1.1;
      line(c.x, c.z - s, s * 2, 0.08);
      line(c.x, c.z + s, s * 2, 0.08);
      line(c.x - s, c.z, 0.08, s * 2);
      line(c.x + s, c.z, 0.08, s * 2);
      // thrower box
      const tz = c.z + (team === 0 ? 2.4 : -2.4);
      line(0, tz, 3.4, 0.06);
    }
    for (let x = -HW + 0.5; x < HW; x += 1) line(x + 0.25, 0, 0.5, 0.06);
  }

  // ---------------------------------------------------------------- walls

  _walls() {
    const lower = blockWallTextures([0.72, 0.75, 0.78]);
    const upper = blockWallTextures([0.42, 0.44, 0.47]);
    const band = new THREE.MeshStandardMaterial({
      color: new THREE.Color().setRGB(0.08, 0.2, 0.45, THREE.SRGBColorSpace),
      roughness: 0.6,
    });
    const lowH = 3.2;
    const wallMat = (t, w, h) =>
      new THREE.MeshStandardMaterial({
        map: cloneTex(t.map, w / 2, h / 1),
        roughnessMap: cloneTex(t.roughnessMap, w / 2, h / 1),
        normalMap: cloneTex(t.normalMap, w / 2, h / 1),
        roughness: 1,
        envMapIntensity: 0.6,
      });
    const addWall = (len, pos, rotY) => {
      const g = new THREE.Group();
      const lo = mesh(new THREE.PlaneGeometry(len, lowH), wallMat(lower, len, lowH), { cast: false });
      lo.position.y = lowH / 2;
      const up = mesh(new THREE.PlaneGeometry(len, RH - lowH), wallMat(upper, len, RH - lowH), { cast: false });
      up.position.y = lowH + (RH - lowH) / 2;
      const stripe = mesh(new THREE.PlaneGeometry(len, 0.18), band, { cast: false });
      stripe.position.set(0, 1.15, 0.004);
      g.add(lo, up, stripe);
      g.position.copy(pos);
      g.rotation.y = rotY;
      this.group.add(g);
      return g;
    };
    addWall(HL * 2, new THREE.Vector3(-HW, 0, 0), Math.PI / 2);
    addWall(HL * 2, new THREE.Vector3(HW, 0, 0), -Math.PI / 2);
    this.endWalls = [
      addWall(HW * 2, new THREE.Vector3(0, 0, -HL), 0),
      addWall(HW * 2, new THREE.Vector3(0, 0, HL), Math.PI),
    ];

    // skirting / kick plates
    const kick = new THREE.MeshStandardMaterial({ color: 0x2b2d31, roughness: 0.7 });
    const sk = (len, x, z, ry) => {
      const m = mesh(new THREE.BoxGeometry(len, 0.12, 0.02), kick, { cast: false });
      m.position.set(x, 0.06, z);
      m.rotation.y = ry;
      this.group.add(m);
    };
    sk(HL * 2, -HW + 0.01, 0, Math.PI / 2);
    sk(HL * 2, HW - 0.01, 0, Math.PI / 2);
    sk(HW * 2, 0, -HL + 0.01, 0);
    sk(HW * 2, 0, HL - 0.01, 0);
  }

  // ---------------------------------------------------------------- ceiling

  _ceiling() {
    const ceilMat = new THREE.MeshStandardMaterial({ color: 0x1e2024, roughness: 0.9 });
    const ceil = mesh(new THREE.PlaneGeometry(HW * 2, HL * 2), ceilMat, { cast: false });
    ceil.rotation.x = Math.PI / 2;
    ceil.position.y = RH;
    this.group.add(ceil);

    const steel = new THREE.MeshStandardMaterial({ color: 0x3c4148, roughness: 0.55, metalness: 0.6 });
    // I-beams across the room
    for (let z = -HL + 2; z <= HL - 2; z += 4) {
      const web = mesh(new THREE.BoxGeometry(HW * 2, 0.45, 0.02), steel);
      web.position.set(0, RH - 0.35, z);
      const f1 = mesh(new THREE.BoxGeometry(HW * 2, 0.025, 0.22), steel);
      f1.position.set(0, RH - 0.12, z);
      const f2 = f1.clone();
      f2.position.y = RH - 0.58;
      this.group.add(web, f1, f2);
    }

    // LED high-bay fixtures (emissive) in two rows
    const housing = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.4, metalness: 0.7 });
    const diffuser = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(1, 0.97, 0.92),
      emissiveIntensity: 7,
      roughness: 0.5,
    });
    this.fixtures = [];
    for (const x of [-3.2, 3.2])
      for (let z = -HL + 4; z <= HL - 4; z += 4) {
        const g = new THREE.Group();
        const box = mesh(new THREE.BoxGeometry(0.4, 0.08, 1.3), housing, { cast: false });
        const lamp = mesh(new THREE.PlaneGeometry(0.34, 1.22), diffuser, { cast: false, receive: false });
        lamp.rotation.x = Math.PI / 2;
        lamp.position.y = -0.041;
        const rod1 = mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.8), housing, { cast: false });
        rod1.position.set(0, 0.42, 0.5);
        const rod2 = rod1.clone();
        rod2.position.z = -0.5;
        g.add(box, lamp, rod1, rod2);
        g.position.set(x, RH - 1.2, z);
        this.group.add(g);
        this.fixtures.push(g);
      }
  }

  // ---------------------------------------------------------------- podiums

  _podiums() {
    const rubber = rubberTextures();
    rubber.map.wrapS = rubber.map.wrapT = THREE.RepeatWrapping;
    rubber.normalMap.wrapS = rubber.normalMap.wrapT = THREE.RepeatWrapping;
    rubber.map.repeat.set(3, 3);
    rubber.normalMap.repeat.set(3, 3);
    const brushed = brushedTextures(5);
    const R = ARENA.podiumRadius;
    const H = ARENA.podiumHeight;
    this.podiums = [];
    for (const team of [0, 1]) {
      const c = podiumCenter(team);
      const g = new THREE.Group();
      g.position.set(c.x, 0, c.z);

      // column: satin white powder-coat, slight taper, a plinth and a steel cap
      const columnMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color().setRGB(0.88, 0.89, 0.9, THREE.SRGBColorSpace),
        roughness: 0.32,
        clearcoat: 0.5,
        clearcoatRoughness: 0.25,
      });
      const profile = [
        [0, 0],
        [R + 0.11, 0],
        [R + 0.11, 0.05],
        [R + 0.09, 0.07],
        [R - 0.02, 0.08],
        [R - 0.025, 0.12],
        [R - 0.04, H - 0.14],
        [R - 0.02, H - 0.1],
        [R - 0.02, H - 0.07],
        [0, H - 0.07],
      ].map(([x, y]) => new THREE.Vector2(x, y));
      const column = mesh(new THREE.LatheGeometry(profile, 96), columnMat);
      g.add(column);

      // steel cap ring
      const capMat = new THREE.MeshStandardMaterial({
        color: 0xb8bcc2,
        metalness: 1,
        roughness: 0.35,
        roughnessMap: brushed.roughnessMap,
        normalMap: brushed.normalMap,
      });
      const capProfile = [
        [R - 0.03, H - 0.07],
        [R + 0.002, H - 0.066],
        [R + 0.008, H - 0.055],
        [R + 0.008, H - 0.012],
        [R + 0.002, H - 0.002],
        [R - 0.01, H],
        [R - 0.03, H],
      ].map(([x, y]) => new THREE.Vector2(x, y));
      g.add(mesh(new THREE.LatheGeometry(capProfile, 96), capMat));

      // LED ring in the team colour
      const led = new THREE.MeshStandardMaterial({
        color: 0x111111,
        emissive: new THREE.Color(TEAM_COLORS[team]),
        emissiveIntensity: 5,
        roughness: 0.4,
      });
      this.ledMaterials[team] = led;
      const ring = mesh(new THREE.TorusGeometry(R - 0.022, 0.009, 12, 96), led, { cast: false });
      ring.rotation.x = Math.PI / 2;
      ring.position.y = H - 0.095;
      g.add(ring);
      // base glow ring
      const ring2 = mesh(new THREE.TorusGeometry(R + 0.1, 0.006, 10, 96), led, { cast: false });
      ring2.rotation.x = Math.PI / 2;
      ring2.position.y = 0.052;
      g.add(ring2);

      // rubber mat
      const mat = new THREE.MeshStandardMaterial({
        map: rubber.map,
        normalMap: rubber.normalMap,
        roughness: 0.85,
      });
      const top = mesh(new THREE.CylinderGeometry(R - 0.012, R - 0.012, 0.006, 96), mat);
      top.position.y = H - 0.003;
      g.add(top);

      // small engraved team plate on the front of the column
      const plateCanvas = canvas(512, 128);
      const ctx = plateCanvas.getContext('2d');
      ctx.fillStyle = '#20242a';
      ctx.fillRect(0, 0, 512, 128);
      ctx.fillStyle = TEAM_COLORS[team];
      ctx.font = '900 70px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(team === 0 ? 'BLUE' : 'RED', 256, 66);
      const plate = mesh(
        new THREE.PlaneGeometry(0.3, 0.075),
        new THREE.MeshStandardMaterial({
          map: canvasTex(plateCanvas, { srgb: true }),
          emissiveMap: canvasTex(plateCanvas, { srgb: true }),
          emissive: 0xffffff,
          emissiveIntensity: 0.6,
          roughness: 0.4,
          metalness: 0.3,
        }),
        { cast: false },
      );
      // face the plate toward the other team
      const facing = team === 0 ? -1 : 1;
      plate.position.set(0, H - 0.3, facing * (R - 0.035));
      plate.rotation.y = team === 0 ? Math.PI : 0;
      g.add(plate);

      this.group.add(g);
      this.podiums.push(g);
    }
  }

  // ---------------------------------------------------------------- props

  _props() {
    const planks = plankTextures();
    const crateMat = new THREE.MeshStandardMaterial({ map: planks.map, normalMap: planks.normalMap, roughness: 0.85 });
    const cardboard = new THREE.MeshStandardMaterial({
      color: new THREE.Color().setRGB(0.62, 0.46, 0.3, THREE.SRGBColorSpace),
      roughness: 0.92,
    });
    const steelShelf = new THREE.MeshStandardMaterial({ color: 0x2f5d8a, roughness: 0.5, metalness: 0.4 });
    const shelfBoard = new THREE.MeshStandardMaterial({ color: 0x8a7a63, roughness: 0.85 });
    const orange = new THREE.MeshStandardMaterial({ color: 0xe5550f, roughness: 0.6 });

    const crate = (x, z, s = 0.7, ry = 0) => {
      const m = mesh(new RoundedBoxGeometry(s, s, s, 2, 0.012), crateMat);
      m.position.set(x, s / 2, z);
      m.rotation.y = ry;
      this.group.add(m);
      return m;
    };
    const shelf = (x, z, ry) => {
      const g = new THREE.Group();
      const w = 2.2;
      const d = 0.6;
      const h = 2.4;
      for (const px of [-w / 2, w / 2])
        for (const pz of [-d / 2, d / 2]) {
          const post = mesh(new THREE.BoxGeometry(0.06, h, 0.06), steelShelf);
          post.position.set(px, h / 2, pz);
          g.add(post);
        }
      for (const y of [0.15, 0.9, 1.65, 2.35]) {
        const b = mesh(new THREE.BoxGeometry(w, 0.03, d), shelfBoard);
        b.position.y = y;
        g.add(b);
        // boxes on the shelf
        let cx = -w / 2 + 0.2;
        while (cx < w / 2 - 0.3) {
          const bw = 0.3 + ((cx * 13.7) % 0.25);
          const bh = 0.25 + ((cx * 7.3 + y) % 0.3);
          if (y < 2.3) {
            const box = mesh(new RoundedBoxGeometry(bw, bh, 0.45, 1, 0.01), cardboard);
            box.position.set(cx + bw / 2, y + 0.015 + bh / 2, 0);
            box.rotation.y = ((cx * 3.1) % 0.2) - 0.1;
            g.add(box);
          }
          cx += bw + 0.08;
        }
      }
      g.position.set(x, 0, z);
      g.rotation.y = ry;
      this.group.add(g);
    };
    shelf(-HW + 0.4, -7.5, Math.PI / 2);
    shelf(-HW + 0.4, 7.5, Math.PI / 2);
    shelf(HW - 0.4, -1.5, -Math.PI / 2);
    shelf(HW - 0.4, 1.5, -Math.PI / 2);

    // crates stacked at the far ends (visible behind the opposing podium)
    for (const s of [1, -1]) {
      crate(-6.4, s * (HL - 1.0), 0.8, 0.1);
      crate(-5.5, s * (HL - 0.9), 0.7, -0.15);
      crate(-6.0, s * (HL - 1.0), 0.6, 0.3).position.y = 0.8 + 0.3;
      crate(6.3, s * (HL - 1.3), 0.75, 0.25);
    }

    // traffic cones
    const coneProfile = [
      [0, 0],
      [0.19, 0],
      [0.19, 0.03],
      [0.13, 0.035],
      [0.03, 0.7],
      [0, 0.7],
    ].map(([x, y]) => new THREE.Vector2(x, y));
    const coneGeo = new THREE.LatheGeometry(coneProfile, 32);
    const white = new THREE.MeshStandardMaterial({ color: 0xf0f0f0, roughness: 0.5 });
    for (const [x, z] of [
      [-2.6, 2.2],
      [2.6, -2.2],
      [-2.6, -4.6],
      [2.6, 4.6],
    ]) {
      const c = mesh(coneGeo, orange);
      c.position.set(x, 0, z);
      const band = mesh(new THREE.CylinderGeometry(0.083, 0.098, 0.1, 32, 1, true), white);
      band.position.set(x, 0.42, z);
      this.group.add(c, band);
    }

    // high-speed camera on a tripod, aimed at the action from the side
    const tripod = new THREE.Group();
    const dark = new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.45, metalness: 0.5 });
    const top = new THREE.Vector3(0, 1.38, 0);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.5;
      const foot = new THREE.Vector3(Math.cos(a) * 0.42, 0, Math.sin(a) * 0.42);
      const d = top.clone().sub(foot);
      const leg = mesh(new THREE.CylinderGeometry(0.011, 0.015, d.length(), 10), dark);
      leg.position.copy(foot).addScaledVector(d, 0.5);
      leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
      tripod.add(leg);
    }
    const head = mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.08, 16), dark);
    head.position.y = 1.4;
    tripod.add(head);
    const body = mesh(new RoundedBoxGeometry(0.22, 0.2, 0.32, 2, 0.02), dark);
    body.position.y = 1.54;
    const lens = mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.22, 32), dark);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(0, 1.54, 0.26);
    const glass = mesh(
      new THREE.CircleGeometry(0.052, 32),
      new THREE.MeshPhysicalMaterial({ color: 0x050608, roughness: 0.05, metalness: 0.2, clearcoat: 1 }),
    );
    glass.position.set(0, 1.54, 0.372);
    const tally = mesh(
      new THREE.SphereGeometry(0.01, 12, 8),
      new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff2010, emissiveIntensity: 6 }),
      { cast: false },
    );
    tripod.add(body, lens, glass, tally);
    tally.position.set(0.08, 1.66, 0.1);
    tripod.position.set(-4.2, 0, 0);
    tripod.rotation.y = Math.PI / 2;
    this.group.add(tripod);

    // signs on the end walls
    const signs = [
      ['IMPACT TESTING', 'IN PROGRESS'],
      ['SAFETY GLASSES', 'REQUIRED'],
    ];
    for (const [k, wall] of this.endWalls.entries()) {
      const sign = mesh(
        new THREE.PlaneGeometry(1.6, 0.8),
        new THREE.MeshStandardMaterial({ map: signTexture(signs[k]), roughness: 0.55 }),
        { cast: false },
      );
      sign.position.set(-4.2, 2.2, 0.01);
      wall.add(sign);
      const sign2 = mesh(
        new THREE.PlaneGeometry(1.2, 0.6),
        new THREE.MeshStandardMaterial({
          map: signTexture(['LAB 3', 'HEAD TOSS'], { bg: '#f4f4f4', fg: '#163a7a', stripe: false }),
          roughness: 0.5,
        }),
        { cast: false },
      );
      sign2.position.set(4.6, 2.0, 0.01);
      wall.add(sign2);
      // steel door
      const door = mesh(
        new THREE.BoxGeometry(1.0, 2.1, 0.05),
        new THREE.MeshStandardMaterial({ color: 0x55606b, roughness: 0.45, metalness: 0.5 }),
      );
      door.position.set(6.8, 1.05, 0.03);
      wall.add(door);
      const handle = mesh(new THREE.BoxGeometry(0.14, 0.03, 0.04), dark);
      handle.position.set(6.45, 1.02, 0.07);
      wall.add(handle);
    }
  }

  // ---------------------------------------------------------------- lights

  _lights() {
    const hemi = new THREE.HemisphereLight(0xdfe8ff, 0x2a2622, 0.25);
    this.group.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff4e8, 0.85);
    sun.position.set(3.5, RH + 3, 2);
    sun.target.position.set(0, 0, 0);
    sun.castShadow = true;
    const sc = sun.shadow.camera;
    sc.left = -HW;
    sc.right = HW;
    sc.top = HL;
    sc.bottom = -HL;
    sc.near = 1;
    sc.far = 30;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    sun.shadow.radius = 3;
    this.group.add(sun, sun.target);
    this.sun = sun;

    // spotlights over each podium
    for (const team of [0, 1]) {
      const c = podiumCenter(team);
      const s = team === 0 ? 1 : -1;
      const spot = new THREE.SpotLight(0xfff0dc, 95, 0, 0.36, 0.6, 2);
      spot.position.set(1.4, 5.6, c.z + s * 1.2);
      spot.target.position.set(0, 1.25, c.z);
      spot.castShadow = true;
      spot.shadow.bias = -0.00015;
      spot.shadow.normalBias = 0.015;
      spot.shadow.radius = 2;
      spot.shadow.camera.near = 1;
      spot.shadow.camera.far = 12;
      this.group.add(spot, spot.target);
      this.spots.push(spot);
    }

    // soft area light from the ceiling fixtures (no shadows)
    this.areaLights = [];
    for (const x of [-3.2, 3.2])
      for (const z of [-4.5, 4.5]) {
        const ra = new THREE.RectAreaLight(0xfff6ea, 6, 0.6, 3.0);
        ra.position.set(x, RH - 1.25, z);
        ra.lookAt(x, 0, z);
        this.group.add(ra);
        this.areaLights.push(ra);
      }
  }

  setShadowQuality(size) {
    this.sun.shadow.mapSize.set(size, size);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    for (const s of this.spots) {
      const ss = Math.min(2048, size);
      s.shadow.mapSize.set(ss, ss);
      s.shadow.map?.dispose();
      s.shadow.map = null;
    }
  }

  // ---------------------------------------------------------------- scoreboard

  _scoreboards() {
    this.scoreCanvas = canvas(1024, 384);
    this.scoreTex = canvasTex(this.scoreCanvas, { srgb: true });
    const mat = new THREE.MeshStandardMaterial({
      color: 0x000000,
      emissive: 0xffffff,
      emissiveMap: this.scoreTex,
      emissiveIntensity: 1.6,
      roughness: 0.3,
    });
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x111215, roughness: 0.4, metalness: 0.6 });
    for (const wall of this.endWalls) {
      const frame = mesh(new THREE.BoxGeometry(3.3, 1.3, 0.12), frameMat, { cast: false });
      frame.position.set(0, 4.3, 0.07);
      const screen = mesh(new THREE.PlaneGeometry(3.1, 1.1625), mat, { cast: false });
      screen.position.set(0, 4.3, 0.135);
      wall.add(frame, screen);
    }
    this.drawScoreboard({ score: [0, 0], time: '0:00', label: 'HEAD TOSS' });
  }

  drawScoreboard({ score, time, label }) {
    const key = `${score[0]}|${score[1]}|${time}|${label}`;
    if (key === this._scoreKey) return;
    this._scoreKey = key;
    const c = this.scoreCanvas;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#050607';
    ctx.fillRect(0, 0, c.width, c.height);
    // LED dot grid texture
    ctx.fillStyle = 'rgba(255,255,255,0.025)';
    for (let y = 2; y < c.height; y += 6) for (let x = 2; x < c.width; x += 6) ctx.fillRect(x, y, 3, 3);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.font = '900 200px "Arial Black", Arial, sans-serif';
    ctx.fillStyle = TEAM_COLORS[0];
    ctx.fillText(String(score[0]), 210, 205);
    ctx.fillStyle = TEAM_COLORS[1];
    ctx.fillText(String(score[1]), 814, 205);
    ctx.fillStyle = '#ffd34a';
    ctx.font = '900 110px "Arial Black", Arial, sans-serif';
    ctx.fillText(time, 512, 215);
    ctx.font = '700 46px Arial, sans-serif';
    ctx.fillStyle = '#cfd6df';
    ctx.fillText(label, 512, 62);
    ctx.font = '800 40px Arial, sans-serif';
    ctx.fillStyle = TEAM_COLORS[0];
    ctx.fillText('BLUE', 210, 340);
    ctx.fillStyle = TEAM_COLORS[1];
    ctx.fillText('RED', 814, 340);
    this.scoreTex.needsUpdate = true;
  }

  setLedIntensity(team, v) {
    if (this.ledMaterials[team]) this.ledMaterials[team].emissiveIntensity = v;
  }
}
