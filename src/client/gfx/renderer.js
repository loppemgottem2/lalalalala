// WebGL renderer + post-processing chain with quality presets.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export const QUALITY = {
  low: { label: 'Low', pixelRatio: 1, shadowSize: 1024, ao: false, bloom: false, post: false, msaa: 0 },
  medium: { label: 'Medium', pixelRatio: 1.25, shadowSize: 1024, ao: false, bloom: true, post: true, msaa: 4 },
  high: { label: 'High', pixelRatio: 1.6, shadowSize: 2048, ao: true, bloom: true, post: true, msaa: 4 },
  ultra: { label: 'Ultra', pixelRatio: 2, shadowSize: 4096, ao: true, bloom: true, post: true, msaa: 4 },
};

export function defaultQuality() {
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1;
  return mobile ? 'medium' : 'high';
}

const FilmShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uVignette: { value: 0.9 },
    uGrain: { value: 0.025 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uVignette;
    uniform float uGrain;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 d = vUv - 0.5;
      c.rgb *= 1.0 - dot(d, d) * uVignette;
      float n = fract(sin(dot(vUv * vec2(12.9898, 78.233) + fract(uTime) * 7.0, vec2(12.9898, 78.233))) * 43758.5453);
      c.rgb += (n - 0.5) * uGrain;
      gl_FragColor = c;
    }
  `,
};

export class Renderer {
  constructor(container, qualityName = defaultQuality()) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
    });
    const r = this.renderer;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.AgXToneMapping;
    r.toneMappingExposure = 1.15;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(r.domElement);
    r.domElement.classList.add('game-canvas');

    const pmrem = new THREE.PMREMGenerator(r);
    this.envTexture = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
    pmrem.dispose();

    this.composer = null;
    this.scene = null;
    this.camera = null;
    this.qualityName = null;
    this.setQuality(qualityName);
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
  }

  get maxAnisotropy() {
    return this.renderer.capabilities.getMaxAnisotropy();
  }

  setQuality(name) {
    if (!QUALITY[name]) name = 'high';
    this.qualityName = name;
    this.quality = QUALITY[name];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.quality.pixelRatio));
    this._buildComposer();
    this.resize();
    if (this.onQualityChange) this.onQualityChange(this.quality);
  }

  setScene(scene, camera) {
    this.scene = scene;
    this.camera = camera;
    scene.environment = this.envTexture;
    this._buildComposer();
  }

  _buildComposer() {
    if (this.composer) {
      this.composer.dispose?.();
      this.composer = null;
    }
    const q = this.quality;
    if (!q.post || !this.scene) return;
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      samples: q.msaa,
    });
    const composer = new EffectComposer(this.renderer, rt);
    composer.addPass(new RenderPass(this.scene, this.camera));
    if (q.ao) {
      const ao = new GTAOPass(this.scene, this.camera, size.x, size.y);
      ao.output = GTAOPass.OUTPUT.Default;
      ao.blendIntensity = 0.85;
      ao.updateGtaoMaterial({ radius: 0.35, distanceExponent: 1.5, thickness: 1.2, scale: 1.0, samples: 12 });
      ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
      // Effects that are see-through (sprites, decals, trajectory dots) or
      // flagged noAO (the held object) must not act as occluders: the pass
      // draws its depth/normal buffer with an override material that ignores
      // transparency, which would turn them into dark rectangles.
      ao._overrideVisibility = function () {
        const cache = this._visibilityCache;
        this.scene.traverse((o) => {
          if (!o.visible) return;
          const m = o.material;
          if (
            o.isPoints ||
            o.isLine ||
            o.isLine2 ||
            o.isSprite ||
            o.userData.noAO ||
            (m && !Array.isArray(m) && m.transparent && !m.depthWrite)
          ) {
            o.visible = false;
            cache.push(o);
          }
        });
      };
      composer.addPass(ao);
      this.aoPass = ao;
    }
    if (q.bloom) {
      const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.12, 0.4, 1.6);
      composer.addPass(bloom);
      this.bloomPass = bloom;
    }
    composer.addPass(new OutputPass());
    this.filmPass = new ShaderPass(FilmShader);
    composer.addPass(this.filmPass);
    this.composer = composer;
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    if (this.camera) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    if (this.composer) {
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
      this.composer.setSize(w, h);
    }
  }

  render(dt = 0) {
    if (!this.scene || !this.camera) return;
    if (this.composer) {
      if (this.filmPass) this.filmPass.uniforms.uTime.value += dt;
      this.composer.render(dt);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}
