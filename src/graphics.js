import * as THREE from 'three';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';

// Budget physical pixels, not CSS pixels. In particular, a 4K/retina display
// must not quietly allocate a second DPR multiplier in every postprocess pass.
export function renderPixelRatio(quality, width, height, dpr = 1) {
  return Math.min(dpr || 1, quality.pixelRatio, Math.sqrt(quality.maxPixels / Math.max(1, width * height)));
}

// A small, original reflection stage: long ceiling fixtures and cool window
// bands read as an office in brushed metal, glass and weapon highlights.
// Baked once at startup; no runtime cubemap captures or external HDR downloads.
export function createOfficeEnvironment(renderer) {
  const stage = new THREE.Scene();
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const finishes = [];
  function box(color, intensity, x, y, z, w, h, d) {
    const material = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
    material.color.multiplyScalar(intensity);
    finishes.push(material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z); mesh.scale.set(w, h, d);
    stage.add(mesh);
  }
  // Negative fill under the desk line, with a bright clerestory. Separate
  // panes and the dark frame between them give curved surfaces a clear edge.
  box(0xb7bbc2, 0.63, 0, 0, 0, 28, 8, 22);
  box(0x8e8375, 0.52, 0, -3.9, 0, 28, 0.1, 22);
  for (const z of [-10.9, 10.9]) {
    box(0x334052, 0.74, 0, 0.45, z, 27, 5.5, 0.04);
    for (let x = -12; x <= 12; x += 3) {
      box(0xb3dafa, z < 0 ? 3.9 : 1.65, x, 1.2, z * 0.99, 2.72, 2.4, 0.05);
      box(0xe9f6ff, 4.6, x, 2.71, z * 0.99, 2.72, 0.38, 0.05);
    }
  }
  for (const x of [-8, 0, 8]) for (const z of [-6, 0, 6]) {
    box(0xffefd8, 4.5, x, 3.85, z, 3.6, 0.05, 0.48);
  }
  box(0xffcf96, 4.7, 13.7, 1.1, -3, 0.12, 2.6, 4);
  box(0xaacded, 2.55, -13.7, 1.4, 0, 0.12, 3, 9);
  const generator = new THREE.PMREMGenerator(renderer);
  try {
    return generator.fromScene(stage, 0.035, 0.1, 80);
  } finally {
    geometry.dispose();
    finishes.forEach(material => material.dispose());
    generator.dispose();
  }
}

// Transparency is drawn after AO, against the original opaque depth buffer.
// Hiding materials (not parent objects) also preserves transparent child meshes
// and mixed-material models without changing multiplayer visibility state.
export class OfficeWorldPass extends RenderPass {
  constructor(scene, camera, transparent = false) {
    super(scene, camera);
    this.transparentOnly = transparent;
    this.clear = !transparent;
  }

  render(renderer, ...args) {
    const visibility = new Map(), background = this.scene.background;
    const shadowUpdate = renderer.shadowMap.autoUpdate;
    this.scene.traverse(object => {
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) if (material && !visibility.has(material)) {
        visibility.set(material, material.visible);
        material.visible = material.visible && material.transparent === this.transparentOnly;
      }
    });
    if (this.transparentOnly) {
      this.scene.background = null; // a Color background otherwise force-clears
      renderer.shadowMap.autoUpdate = false;
    }
    try {
      super.render(renderer, ...args);
    } finally {
      for (const [material, visible] of visibility) material.visible = visible;
      this.scene.background = background;
      renderer.shadowMap.autoUpdate = shadowUpdate;
    }
  }
}

// Only the world receives AO: the viewmodel and HUD are composed afterwards.
// Half-resolution High and bounded Ultra avoid paying full 4K SSAO cost.
export class OfficeAOPass extends SSAOPass {
  constructor(scene, camera, quality) {
    super(scene, camera, 1, 1, quality.aoSamples);
    this.resolutionScale = quality.aoScale;
    this.needsSwap = false;
    this.maxDimension = 1600;
    this.kernelRadius = 0.65; // metres: contact detail, not a dark room-sized halo
    this.minDistance = 0.008 / (camera.far - camera.near);
    this.maxDistance = 1.1 / (camera.far - camera.near);
    // Integrate sunlight along the visible segment of each camera ray. The
    // sun's orthographic shadow map already contains the trusses and blinds.
    // Share AO's reduced resolution and blur, with scattering in green.
    Object.assign(this.ssaoMaterial.uniforms, {
      sunDepth: { value: null },
      viewToSun: { value: new THREE.Matrix4() },
      sunDirection: { value: new THREE.Vector3() },
    });
    this.ssaoMaterial.fragmentShader = this.ssaoMaterial.fragmentShader
      .replace('void main()', `
        uniform sampler2D sunDepth;
        uniform mat4 viewToSun;
        uniform vec3 sunDirection;

        float scatter(vec3 endpoint) {
          if (dot(sunDirection, sunDirection) < .5) return 0.;
          float distanceToSurface = length(endpoint);
          vec3 direction = endpoint / max(distanceToSurface, .001);
          float stride = min(distanceToSurface, 24.) / 12.;
          float jitter = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711, .00584))));
          vec3 stepSun = mat3(viewToSun) * direction * stride;
          vec3 sampleSun = viewToSun[3].xyz + stepSun * jitter;
          float lit = 0.;
          for (int i = 0; i < 12; i++) {
            float blocker = unpackRGBAToDepth(texture2D(sunDepth, sampleSun.xy));
            if (all(greaterThanEqual(sampleSun, vec3(0.))) && all(lessThanEqual(sampleSun, vec3(1.)))) {
              lit += step(sampleSun.z, blocker);
            }
            sampleSun += stepSun;
          }
          float forward = max(0., dot(direction, sunDirection));
          return lit * stride * (.005 + .032 * pow(forward, 4.));
        }

        void main()`)
      .replace('vec4( 1.0 ); // don\'t influence background', 'vec4(1., 0., 0., 1.);')
      .replace('vec3( 1.0 - occlusion )', 'vec3(1. - occlusion * .78, scatter(viewPosition), 0.)');
    this.blurMaterial.fragmentShader = this.blurMaterial.fragmentShader
      .replace('float result = 0.0;', 'vec3 result = vec3(0.);')
      .replace('vUv + offset ).r;', 'vUv + offset ).rgb;');
    // Fixed-function blending gives scatter + opaque * AO without another
    // render target or a read from the current framebuffer.
    this.copyMaterial.blendSrc = THREE.OneFactor;
    this.copyMaterial.blendDst = THREE.SrcAlphaFactor;
    this.copyMaterial.blendSrcAlpha = THREE.ZeroFactor;
    this.copyMaterial.blendDstAlpha = THREE.OneFactor;
    this.copyMaterial.fragmentShader = this.copyMaterial.fragmentShader.replace(
      'opacity * texel', 'vec4(vec3(1., .78, .49) * texel.g, texel.r)'
    );
  }

  setSize(width, height) {
    const scale = Math.min(this.resolutionScale || 0.5, (this.maxDimension || 1600) / Math.max(width, height));
    super.setSize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  }

  overrideVisibility() {
    // Glass, baked shadow decals and grenade smoke must never turn into opaque
    // silhouettes in the normal/depth pass. Preserve hidden players as hidden.
    this.scene.traverse(object => {
      this._visibilityCache.set(object, object.visible);
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      if (object.isPoints || object.isLine || object.isSprite || materials.some(material => material?.transparent)) object.visible = false;
    });
  }

  render(renderer, writeBuffer, readBuffer, ...args) {
    // FOV also changes when scoping, not just on window resize.
    this.ssaoMaterial.uniforms.cameraProjectionMatrix.value.copy(this.camera.projectionMatrix);
    this.ssaoMaterial.uniforms.cameraInverseProjectionMatrix.value.copy(this.camera.projectionMatrixInverse);
    const uniforms = this.ssaoMaterial.uniforms;
    if (this.sun?.shadow.map) {
      uniforms.sunDepth.value = this.sun.shadow.map.texture;
      uniforms.viewToSun.value.multiplyMatrices(this.sun.shadow.matrix, this.camera.matrixWorld);
      uniforms.sunDirection.value.subVectors(this.sun.position, this.sun.target.position)
        .transformDirection(this.camera.matrixWorldInverse);
    } else {
      uniforms.sunDirection.value.set(0, 0, 0);
      uniforms.sunDepth.value = null;
    }
    // The world pass already updated dynamic shadows. Don't draw them twice.
    const autoUpdate = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    this.beautyTexture = readBuffer.texture;
    try {
      // Composite AO and sunlight into the opaque color buffer, preserving its depth
      // for the subsequent transparent-world pass. No sampling of this buffer.
      super.render(renderer, readBuffer, readBuffer, ...args);
    } finally {
      this.beautyTexture = null;
      renderer.shadowMap.autoUpdate = autoUpdate;
      if (this._visibilityCache.size) this.restoreVisibility();
      this.scene.overrideMaterial = null;
    }
  }

  renderPass(renderer, material, target, ...args) {
    // Default SSAOPass first copies beauty to a second target. Skip that copy:
    // the destination already contains beauty, and self-sampling is invalid.
    if (material === this.copyMaterial && material.uniforms.tDiffuse.value === this.beautyTexture) return;
    super.renderPass(renderer, material, target, ...args);
  }

  dispose() {
    super.dispose();
    // Three r160's SSAOPass does not release these two resources itself.
    this.ssaoMaterial.dispose();
    this.noiseTexture.dispose();
  }
}
