// Head meshes: shared SDF geometry + one procedural material per head type.

import * as THREE from 'three';
import { buildHeadMesh } from './headShape.js';
import { HEAD_CM, HEAD_BASE } from '../../shared/constants.js';
import { NOISE_GLSL } from './glsl.js';

let headGeometry = null;
let standGeometry = null;
let standMaterial = null;

export function getHeadGeometry(cell = 0.32) {
  if (headGeometry) return headGeometry;
  const { positions, normals, indices } = buildHeadMesh(cell);
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] *= HEAD_CM;
    positions[i + 1] = positions[i + 1] * HEAD_CM + HEAD_BASE.h;
    positions[i + 2] *= HEAD_CM;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  g.setIndex(new THREE.BufferAttribute(indices, 1));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  headGeometry = g;
  return g;
}

function getStand() {
  if (!standGeometry) {
    const r = HEAD_BASE.r;
    const h = HEAD_BASE.h;
    const pts = [
      [0, 0],
      [r - 0.006, 0],
      [r - 0.001, 0.002],
      [r, 0.006],
      [r, h - 0.007],
      [r - 0.003, h - 0.002],
      [r - 0.008, h],
      [0.07, h],
      [0.066, h + 0.004],
      [0, h + 0.004],
    ].map(([x, y]) => new THREE.Vector2(x, y));
    standGeometry = new THREE.LatheGeometry(pts, 64);
    standMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x16171a,
      metalness: 0.55,
      roughness: 0.42,
      clearcoat: 0.6,
      clearcoatRoughness: 0.3,
    });
  }
  return { geometry: standGeometry, material: standMaterial };
}

// ------------------------------------------------------------------ materials

function patchMaterial(material, key, { uniforms = {}, vertexMain = '', fragColor = '', fragRough = '', fragNormal = '' }) {
  material.userData.uniforms = uniforms;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    const uniformDecl = Object.entries(uniforms)
      .map(([name, u]) => {
        const v = u.value;
        const type = typeof v === 'number' ? 'float' : v.isVector4 ? 'vec4' : v.isVector3 ? 'vec3' : v.isColor ? 'vec3' : 'vec2';
        return `uniform ${type} ${name};`;
      })
      .join('\n');
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vObjPos;\n${uniformDecl}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${vertexMain}\nvObjPos = transformed;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vObjPos;\n${uniformDecl}\n${NOISE_GLSL}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${fragColor}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${fragRough}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${fragNormal}`);
  };
  material.customProgramCacheKey = () => key;
  return material;
}

const JIGGLE_VERTEX = /* glsl */ `
{
  float hgt = clamp((transformed.y - 0.04) / 0.34, 0.0, 1.0);
  float t = uJiggle.w;
  float wob = exp(-t * uJiggleDamp) * sin(t * 30.0);
  float ripple = exp(-t * uJiggleDamp * 1.4) * sin(t * 46.0 - length(transformed - uJiggleAt) * 90.0);
  transformed += uJiggle.xyz * (wob * hgt * hgt + ripple * 0.25 * hgt);
}
`;

export function createHeadMaterial(type) {
  const jiggle = {
    uJiggle: { value: new THREE.Vector4(0, 0, 0, 99) },
    uJiggleAt: { value: new THREE.Vector3(0, 0.25, 0.1) },
    uJiggleDamp: { value: 6.0 },
  };
  switch (type) {
    case 'gel': {
      const m = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(1.0, 0.92, 0.72),
        roughness: 0.06,
        metalness: 0,
        transmission: 1,
        thickness: 0.16,
        ior: 1.36,
        attenuationColor: new THREE.Color(0.98, 0.74, 0.36),
        attenuationDistance: 0.32,
        specularIntensity: 1,
      });
      jiggle.uJiggleDamp.value = 3.2;
      return patchMaterial(m, 'head-gel', {
        uniforms: jiggle,
        vertexMain: JIGGLE_VERTEX,
        fragNormal: /* glsl */ `
          float gn = ht_vnoise(vObjPos * 160.0);
          normal = ht_bump(-vViewPosition, normal, gn * 0.00012);
        `,
      });
    }
    case 'wood': {
      const m = new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        roughness: 0.5,
        clearcoat: 0.45,
        clearcoatRoughness: 0.28,
      });
      return patchMaterial(m, 'head-wood', {
        uniforms: jiggle,
        vertexMain: JIGGLE_VERTEX,
        fragColor: /* glsl */ `
          float wr = length(vObjPos.xz - vec2(0.035, -0.06)) * 230.0 + ht_fbm(vObjPos * vec3(9.0, 2.5, 9.0)) * 6.0;
          float ring = fract(wr);
          float late = smoothstep(0.0, 0.2, ring) * (1.0 - smoothstep(0.6, 1.0, ring));
          vec3 lightW = vec3(0.6, 0.36, 0.17);
          vec3 darkW = vec3(0.42, 0.23, 0.1);
          float grainW = ht_vnoise(vec3(vObjPos.x * 700.0, vObjPos.y * 22.0, vObjPos.z * 700.0));
          vec3 woodCol = mix(darkW, lightW, late) * (0.84 + grainW * 0.26);
          woodCol *= 0.92 + ht_fbm(vObjPos * 30.0) * 0.16;
          diffuseColor.rgb = woodCol;
        `,
        fragRough: /* glsl */ `
          roughnessFactor = 0.42 + (1.0 - late) * 0.18;
        `,
        fragNormal: /* glsl */ `
          normal = ht_bump(-vViewPosition, normal, (grainW * 0.00006 + late * 0.00003));
        `,
      });
    }
    case 'dummy': {
      const m = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color().setRGB(0.95, 0.66, 0.05, THREE.SRGBColorSpace),
        roughness: 0.42,
        clearcoat: 0.3,
        clearcoatRoughness: 0.35,
      });
      return patchMaterial(m, 'head-dummy', {
        uniforms: jiggle,
        vertexMain: JIGGLE_VERTEX,
        fragColor: /* glsl */ `
          vec2 dq = vec2(vObjPos.y - 0.282, vObjPos.z + 0.012);
          float drr = length(dq);
          float side = smoothstep(0.06, 0.075, abs(vObjPos.x));
          float inC = 1.0 - smoothstep(0.0262, 0.0274, drr);
          float quadrant = step(0.0, dq.x * dq.y);
          float ringD = smoothstep(0.0262, 0.0272, drr) * (1.0 - smoothstep(0.0292, 0.0302, drr));
          float blackD = side * max(inC * quadrant, ringD);
          // a thin seam line over the top of the head
          float seam = (1.0 - smoothstep(0.0012, 0.0024, abs(vObjPos.x))) * smoothstep(0.2, 0.26, vObjPos.y) * step(vObjPos.z, 0.06);
          float grime = ht_fbm(vObjPos * 22.0);
          diffuseColor.rgb *= 0.9 + grime * 0.16;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.015), max(blackD, seam * 0.85));
        `,
        fragRough: /* glsl */ `
          roughnessFactor = clamp(roughnessFactor + (grime - 0.5) * 0.2, 0.2, 0.9);
        `,
      });
    }
    case 'metal': {
      const m = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color().setRGB(0.86, 0.87, 0.88, THREE.SRGBColorSpace),
        metalness: 1,
        roughness: 0.13,
      });
      return patchMaterial(m, 'head-metal', {
        uniforms: jiggle,
        vertexMain: JIGGLE_VERTEX,
        fragRough: /* glsl */ `
          float sm = ht_fbm(vObjPos * 26.0);
          float smudge = smoothstep(0.55, 0.75, ht_fbm(vObjPos * 9.0 + 3.0));
          roughnessFactor = clamp(roughnessFactor + (sm - 0.5) * 0.08 + smudge * 0.12, 0.05, 1.0);
        `,
        fragNormal: /* glsl */ `
          float mpol = ht_vnoise(vObjPos * 400.0);
          normal = ht_bump(-vViewPosition, normal, mpol * 0.000015);
        `,
      });
    }
    case 'foam':
    default: {
      const m = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color().setRGB(0.95, 0.94, 0.91, THREE.SRGBColorSpace),
        roughness: 0.88,
        metalness: 0,
        sheen: 0.5,
        sheenRoughness: 0.85,
        sheenColor: new THREE.Color(1, 1, 1),
      });
      return patchMaterial(m, 'head-foam', {
        uniforms: jiggle,
        vertexMain: JIGGLE_VERTEX,
        fragColor: /* glsl */ `
          float fn = ht_fbm(vObjPos * 38.0);
          diffuseColor.rgb *= 0.955 + fn * 0.07;
          // a faint yellowing toward the neck, like real aged styrofoam
          diffuseColor.rgb *= mix(vec3(0.97, 0.95, 0.9), vec3(1.0), smoothstep(0.03, 0.2, vObjPos.y));
        `,
        fragNormal: /* glsl */ `
          float beadScale = 1.0 / 0.0048;
          vec2 F = ht_cellular(vObjPos * beadScale);
          float bead = smoothstep(0.0, 0.25, F.y - F.x);
          float fw = length(fwidth(vObjPos)) * beadScale;
          float aa = 1.0 - smoothstep(0.2, 0.65, fw);
          float hb = (bead * 0.00022 + ht_vnoise(vObjPos * 1100.0) * 0.00005) * aa;
          normal = ht_bump(-vViewPosition, normal, hb);
        `,
      });
    }
  }
}

/**
 * A head ready for the scene. `root` follows the physics body; `pivot` is
 * rotated by the client-side wobble; `mesh` is the sculpted head.
 */
export function createHead(type) {
  const root = new THREE.Group();
  const pivot = new THREE.Group();
  root.add(pivot);
  const material = createHeadMaterial(type);
  const mesh = new THREE.Mesh(getHeadGeometry(), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  pivot.add(mesh);
  const s = getStand();
  const stand = new THREE.Mesh(s.geometry, s.material);
  stand.castShadow = true;
  stand.receiveShadow = true;
  pivot.add(stand);
  return { root, pivot, mesh, stand, material, type };
}
