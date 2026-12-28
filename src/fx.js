import * as THREE from 'three';
import { TEX } from './textures.js';
import { buildShell } from './weapons.js';
import { Debris } from './debris.js';
import { entryFraction } from './survival.js';

const UP = new THREE.Vector3(0, 1, 0);
const TAU = Math.PI * 2;
const MAX_BLASTS = 6;
const DUST_RAYS = 18;
const MAX_FIRES = 12;
const CLOUD = 0, GLOW = 1, WAVE = 2, FLAME = 3, POOL = 4, TONGUE = 5;
const scratch = new THREE.Vector3();
const trail = new THREE.Vector3();
const casing = new THREE.Vector3(0.68, 0.54, 0.68);

// Bake turbulent density, self-shading, a soft halo and a pressure ring into
// one small texture. All particles need just one texture sample per pixel.
function plumeTexture() {
  const size = 128;
  const density = new Float32Array(size * size);
  const pixels = new Uint8Array(size * size * 4);
  const smooth = t => t * t * (3 - 2 * t);
  const mix = THREE.MathUtils.lerp;
  for (let step = 32; step >= 2; step /= 2) {
    const stride = size / step + 1;
    const grid = Float32Array.from({ length: stride * stride }, () => Math.random() - 0.5);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = Math.floor(y / step) * stride + Math.floor(x / step);
        const u = smooth(x % step / step), v = smooth(y % step / step);
        const noise = mix(mix(grid[i], grid[i + 1], u), mix(grid[i + stride], grid[i + stride + 1], u), v);
        density[y * size + x] += noise * Math.sqrt(step / 32);
      }
    }
  }
  for (let i = 0; i < density.length; i++) {
    const x = (i % size + 0.5) / size * 2 - 1;
    const y = (Math.floor(i / size) + 0.5) / size * 2 - 1;
    const r = Math.hypot(x, y);
    const falloff = Math.max(0, 1 - r);
    const slope = density[Math.max(0, i - size)] - density[i];
    pixels[i * 4] = 255 * smooth(THREE.MathUtils.clamp(falloff * 1.7 + density[i] * 0.9 - 0.2, 0, 1)) * Math.min(1, falloff * 5);
    pixels[i * 4 + 1] = 255 * THREE.MathUtils.clamp(0.53 + slope * 0.9 + y * 0.25 + density[i] * 0.4, 0, 1);
    pixels[i * 4 + 2] = 255 * falloff ** 2.5;
    pixels[i * 4 + 3] = 255 * Math.max(0, 1 - Math.abs(r - 0.88 + density[i] * 0.04) * 13) ** 2;
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

// Repack only the live instances each frame. Billboards are expanded in view
// space, except for the pressure wave and pool which lie on the ground.
class Particles {
  constructor(scene, texture, capacity, additive) {
    const geo = new THREE.InstancedBufferGeometry();
    geo.setIndex([0, 1, 2, 2, 3, 0]);
    geo.setAttribute('position', new THREE.Float32BufferAttribute([
      -0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0,
    ], 3));
    this.data = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * 14), 14);
    this.data.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('center', new THREE.InterleavedBufferAttribute(this.data, 3, 0));
    geo.setAttribute('shape', new THREE.InterleavedBufferAttribute(this.data, 4, 3));
    geo.setAttribute('tint', new THREE.InterleavedBufferAttribute(this.data, 4, 7));
    geo.setAttribute('streak', new THREE.InterleavedBufferAttribute(this.data, 3, 11));
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { plume: { value: texture } },
      vertexShader: `
        attribute vec3 center;
        attribute vec4 shape;
        attribute vec4 tint;
        attribute vec3 streak;
        varying vec4 coord;
        varying vec4 colorScale;
        void main() {
          coord = vec4(position.xy + 0.5, shape.w, 1.);
          vec4 view = modelViewMatrix * vec4(center, 1.);
          vec2 p = position.xy * shape.xy;
          float c = cos(shape.z), s = sin(shape.z);
          p = mat2(c, s, -s, c) * p;
          if (shape.w == 2. || shape.w == 4.) {
            view += modelViewMatrix * vec4(p.x, 0., -p.y, 0.);
          } else {
            // Avoid rasterizing enormous overlapping quads inside a plume.
            float nearFade = smoothstep(0.04, 0.36, -view.z / max(1., shape.x));
            p *= nearFade;
            vec2 dir = (modelViewMatrix * vec4(streak, 0.)).xy;
            float len = length(dir);
            if (len > 0.0001) {
              dir /= len;
              p = mat2(dir.y, -dir.x, dir.x, dir.y) * (p + vec2(0., (position.y - 0.5) * len));
            }
            view.xy += p;
            // Fade through the ground plane without sampling scene depth.
            float height = center.y + dot(viewMatrix[1].xy, p);
            coord.w = height / clamp(shape.y * 0.16, 0.025, 0.45);
          }
          colorScale = tint;
          colorScale.a *= smoothstep(0.05, 0.32, -view.z);
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: `
        uniform sampler2D plume;
        varying vec4 coord;
        varying vec4 colorScale;
        void main() {
          vec2 sampleUV = coord.xy;
          if (coord.z > 4.5) {
            sampleUV.x = 0.5 + (sampleUV.x - 0.5) * (0.94 + 1.75 * sampleUV.y * sampleUV.y);
          }
          vec4 texel = texture2D(plume, sampleUV);
          vec4 color = colorScale;
          color.a *= smoothstep(0., 1., coord.w);
          if (coord.z < 0.5) {
            color.a *= texel.r;
            color.rgb *= 0.28 + texel.g * 1.4;
          } else if (coord.z < 1.5 || abs(coord.z - 4.) < 0.5) {
            color.a *= texel.b;
          } else if (coord.z < 2.5) {
            color.a *= texel.a;
          } else {
            color.a *= texel.r;
            float heat = texel.b + texel.g * texel.r * (1. - coord.y);
            color.rgb *= vec3(1. + heat, 0.12 + 1.5 * heat, heat * heat);
            // Direct rendering blends after ACES, unlike the HDR composer.
            #ifdef TONE_MAPPING
              color.a *= 0.66;
            #endif
          }
          gl_FragColor = color;
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 2 : 1;
    this.count = 0;
    this.flush();
    scene.add(this.mesh);
  }

  draw(pos, type, width, height, rotation, r, g, b, opacity, velocity = null) {
    if (opacity <= 0 || this.count >= this.data.count) return;
    const a = this.data.array;
    let i = this.count++ * this.data.stride;
    a[i++] = pos.x; a[i++] = pos.y; a[i++] = pos.z;
    a[i++] = width; a[i++] = height; a[i++] = rotation; a[i++] = type;
    a[i++] = r; a[i++] = g; a[i++] = b; a[i++] = opacity;
    a[i++] = velocity?.x ?? 0; a[i++] = velocity?.y ?? 0; a[i] = velocity?.z ?? 0;
  }

  flush() {
    this.mesh.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (this.count) {
      this.data.clearUpdateRanges();
      this.data.addUpdateRange(0, this.count * this.data.stride);
      this.data.needsUpdate = true;
    }
    this.count = 0;
  }
}

function drawBlast(blast, smoke, light) {
  const { pos, age, scale, phase } = blast;
  if (age < 0.38) {
    const t = age / 0.38;
    const diameter = scale * (0.5 + 13 * t * (2 - t));
    scratch.copy(pos);
    scratch.y = Math.max(0.055, pos.y);
    light.draw(scratch, WAVE, diameter, diameter, phase, 1.7, 0.84, 0.42, (1 - t) ** 2);
    const flash = scale * (3.2 + 6 * t);
    light.draw(pos, GLOW, flash, flash, 0, 5, 2.1, 0.78, (1 - t) ** 3);
    light.draw(pos, GLOW, flash * 1.8, flash * 0.13, 0, 3, 2, 1, Math.max(0, 1 - 4 * t));
  }

  // A low rolling dust front. Each spoke stops at its first solid obstacle.
  if (age < 0.86 && blast.front) {
    const t = age / 0.86;
    for (const { x, z, length, angle } of blast.front) {
      const distance = Math.min(length, blast.reach * (1 - (1 - t) ** 4));
      const width = 0.35 + distance * 0.27 + t;
      scratch.set(pos.x + x * distance, 0.08 + t * width * 0.18, pos.z + z * distance);
      const opacity = 0.54 * Math.min(1, t * 14) * (1 - t) ** 1.6;
      smoke.draw(scratch, CLOUD, width, width * 0.58, angle + t, 0.49, 0.41, 0.32, opacity);
    }
  }

  // The same lobes rise and roll as their incandescent surfaces cool to soot.
  const expansion = 1 - Math.exp(-age * 5);
  for (let i = 0; i < 10; i++) {
    const angle = phase + i * 2.4;
    const life = 2.1 + i % 5 * 0.31;
    const t = age / life;
    if (t >= 1) continue;
    const radius = scale * (0.42 + i % 3 * 0.54) * expansion;
    const rise = age * (0.45 + i % 4 * 0.23) + expansion * (i % 4) * 0.23;
    scratch.set(Math.cos(angle) * radius + t * 0.45, rise * scale, Math.sin(angle) * radius).add(pos);
    const diameter = scale * (0.65 + expansion * 1.7 + t * 1.55);
    const spin = angle + age * (i % 2 ? 0.6 : -0.6);
    const heat = Math.max(0, 1 - age / (0.48 + i % 4 * 0.11));
    smoke.draw(scratch, CLOUD, diameter, diameter, spin,
      0.085 + heat * 0.76, 0.075 + heat * 0.11, 0.07, (1 - t) ** 1.4 * (1 - heat));
    if (heat > 0) {
      light.draw(scratch, FLAME, diameter, diameter, spin, 2.5, 0.62 * heat, 0.19 * heat, heat);
    }
  }

  // Analytic, drag-limited trails, stretched along their projected velocity.
  if (age > 1.15) return;
  const drag = Math.exp(-2.6 * age);
  for (let i = 0; i < (scale > 1 ? 42 : 30); i++) {
    const fade = 1 - age / (0.45 + i % 8 * 0.1);
    if (fade <= 0) continue;
    const angle = phase + i * 2.4;
    const speed = (5 + i % 7 * 2.8) * scale;
    trail.set(Math.cos(angle) * speed, (i % 9 - 1) * 1.65, Math.sin(angle) * speed);
    scratch.copy(pos).addScaledVector(trail, (1 - drag) / 2.6);
    scratch.y -= 5 * age * age;
    if (scratch.y < 0) continue;
    trail.multiplyScalar(drag);
    trail.y -= 10 * age;
    trail.multiplyScalar(0.065);
    light.draw(scratch, GLOW, 0.052 + fade * 0.065, 0.12, 0, 5, 1.45 * fade, 0.16, fade, trail);
  }
}

// Each source has one continuous clock. Golden-angle spacing distributes
// tongues over the pool without storing an emitter for each animated strand.
function drawFire(fire, smoke, light) {
  const { pos, radius, age, phase } = fire;
  const vent = radius < 1;
  const extent = vent ? 0.095 : radius;
  const height = vent ? 1.45 : Math.min(2.15, 0.9 + radius * 0.43);
  const flicker = 0.92 + 0.08 * Math.sin(age * 16 + phase) + 0.06 * Math.sin(age * 27);
  const flames = vent ? 7 : 22;

  scratch.copy(pos);
  if (vent) {
    scratch.y += 0.17;
    light.draw(scratch, GLOW, 0.29, 0.86, 0, 0.36, 0.88, 2.8, flicker);
  } else {
    scratch.y += 0.045;
    const diameter = radius * 2.55;
    light.draw(scratch, POOL, diameter, diameter, phase, 1.8, 0.27, 0.015, flicker);
  }
  scratch.y += height * 0.23;
  const aura = vent ? 0.9 : radius * 2.1;
  light.draw(scratch, GLOW, aura, height * 1.7, 0, 1.35, 0.19, 0.012, flicker * 0.55);

  for (let i = 0; i < flames; i++) {
    const angle = phase + i * 2.4;
    const cycle = age * (1.45 + 0.21 * (i % 4)) * (vent ? 1.85 : 1) + i * 0.618;
    const t = cycle % 1;
    const distance = extent * Math.sqrt((i + 0.5) / flames);
    const sway = Math.sin(angle + age * 7);
    const x = Math.cos(angle) * distance + t * (0.17 + sway * 0.15);
    const z = Math.sin(angle) * distance + t * Math.cos(angle - age * 5) * 0.08;
    const h = height * (0.72 + 0.16 * sway + 0.23 * Math.sin(angle)) * flicker;
    const width = (vent ? 0.39 : radius * 0.73) * (1 - 0.58 * t);
    scratch.set(x, h * (0.09 + t * 0.91), z).add(pos);
    const intensity = (1 - t) * Math.min(1, t * 10);
    light.draw(scratch, TONGUE, width, h * (1.28 - 0.35 * t), -0.16 - sway * 0.22,
      2.1, 0.48 * (1 - t), 0.09 * (1 - t), intensity);
  }

  for (let i = 0; i < 10; i++) {
    const t = (age * (0.59 + 0.18 * (i % 3)) + i * 0.71 + phase) % 1;
    const angle = phase + 2.4 * i;
    const distance = extent * 0.73 + t * 0.31;
    scratch.set(Math.cos(angle + t) * distance + t * 0.44, t * height * 1.88, Math.sin(angle) * distance).add(pos);
    light.draw(scratch, GLOW, 0.055, 0.13, Math.sin(angle + age) * 0.35, 3.2, 0.97, 0.08, 1 - t);
  }

  for (let i = 0; i < 7; i++) {
    const t = (age * 0.36 + i / 7 + phase) % 1;
    const angle = phase + i * 2.4;
    const distance = extent * 0.41 + 0.22 * t;
    const diameter = (vent ? 0.51 : 0.72 + radius * 0.47) * (0.71 + t);
    scratch.set(Math.cos(angle) * distance + t * 0.86, height * (0.48 + t * 1.89), Math.sin(angle) * distance).add(pos);
    const opacity = (vent ? 0.29 : 0.54) * Math.sin(t * Math.PI);
    smoke.draw(scratch, CLOUD, diameter, diameter, angle + t * 1.5, 0.13, 0.11, 0.1, opacity);
  }
  return flicker;
}

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.items = [];
    this.decals = [];
    this.decalGeo = new THREE.PlaneGeometry(0.09, 0.09);
    this.decalMat = new THREE.MeshStandardMaterial({
      map: TEX.decal(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 1,
    });
    this.flashLight = new THREE.PointLight(0xffc36b, 0, 9, 2);
    scene.add(this.flashLight);
    this.flashT = 0;
    this.blasts = [];
    this.dust = [];
    this.fires = new Map();
    const texture = plumeTexture();
    this.smoke = new Particles(scene, texture, MAX_BLASTS * (10 + DUST_RAYS) + MAX_FIRES * 7 + 48, false);
    // At most 55 flash, flame and spark instances per blast, 34 per pool,
    // plus a halo for each glowing piece of sheet metal.
    this.light = new Particles(scene, texture, MAX_BLASTS * 55 + MAX_FIRES * 34 + 48, true);
    this.colliders = [];
    this.debris = new Debris(scene);
    this.glowShard = (pos, size, heat) => {
      const diameter = size * 3.6;
      this.light.draw(pos, GLOW, diameter, diameter, 0, 2, 0.41 * heat, 0.035, Math.min(1, heat));
    };
    this.tracerGeo = new THREE.CylinderGeometry(0.006, 0.006, 1, 4, 1, true);
    this.tracerGeo.translate(0, 0.5, 0);
    this.tracerMat = new THREE.MeshBasicMaterial({ color: 0xffe7a0, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
  }

  sprite(tex, color, opts = {}) {
    const m = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, color, transparent: true, depthWrite: false,
      blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending, opacity: opts.opacity ?? 1,
    }));
    return m;
  }

  add(obj, life, update) {
    this.scene.add(obj);
    this.items.push({ obj, life, max: life, update });
  }

  muzzleLight(pos) {
    if (this.blasts.at(-1)?.age < 0.28) return;
    this.flashLight.position.copy(pos);
    this.flashLight.distance = 9;
    this.flashLight.color.setHex(0xffc36b);
    this.flashLight.intensity = 6;
    this.flashT = 0.05;
  }

  // Flash attached to a muzzle marker (viewmodel or third-person model).
  muzzleFlash(parent, big = false) {
    if (!parent) return;
    const s = this.sprite(TEX.flash(), 0xffffff, { additive: true });
    const size = big ? 0.5 : 0.22;
    s.scale.set(size, size, size);
    s.material.rotation = Math.random() * Math.PI;
    parent.add(s);
    const item = { obj: s, life: 0.045, max: 0.045, attached: parent };
    this.items.push(item);
  }

  tracer(from, to) {
    const len = from.distanceTo(to);
    if (len < 1.5) return;
    const m = new THREE.Mesh(this.tracerGeo, this.tracerMat.clone());
    const dir = to.clone().sub(from).normalize();
    m.quaternion.setFromUnitVectors(UP, dir);
    const seg = Math.min(4, len * 0.4);
    m.scale.set(1, seg, 1);
    const speed = 260;
    let travelled = 0.8;
    m.position.copy(from).addScaledVector(dir, travelled);
    this.add(m, len / speed + 0.02, (dt, it) => {
      travelled += speed * dt;
      if (travelled + seg > len) { it.life = 0; return; }
      m.position.copy(from).addScaledVector(dir, travelled);
    });
  }

  impact(point, normal, kind = 'wall') {
    if (kind === 'wall' || kind === 'metal') {
      const d = new THREE.Mesh(this.decalGeo, this.decalMat);
      d.position.copy(point).addScaledVector(normal, 0.004);
      d.lookAt(point.clone().add(normal));
      d.rotation.z = Math.random() * Math.PI * 2;
      d.scale.setScalar(0.7 + Math.random() * 0.5);
      this.scene.add(d);
      this.decals.push(d);
      if (this.decals.length > 140) this.scene.remove(this.decals.shift());
      // Panel sparks come from the host's material-specific strike event.
      if (kind === 'metal') for (let i = 0; i < 5; i++) this.spark(point, normal);
      this.puff(point.clone().addScaledVector(normal, 0.05), 0xbdb6aa, 0.25, 0.5);
    } else {
      for (let i = 0; i < 3; i++) this.puff(point, 0x8a0e0e, 0.18 + Math.random() * 0.15, 0.35, new THREE.Vector3((Math.random() - 0.5) * 1.5, Math.random(), (Math.random() - 0.5) * 1.5));
    }
  }

  spark(point, normal) {
    const s = this.sprite(TEX.soft(), 0xffc14d, { additive: true });
    s.scale.setScalar(0.035);
    s.position.copy(point);
    const v = normal.clone().multiplyScalar(2 + Math.random() * 3).add(new THREE.Vector3((Math.random() - 0.5) * 3, Math.random() * 2, (Math.random() - 0.5) * 3));
    this.add(s, 0.25, (dt, it) => {
      v.y -= 12 * dt;
      s.position.addScaledVector(v, dt);
      s.material.opacity = it.life / it.max;
    });
  }

  puff(point, color, size, life, vel = null) {
    const s = this.sprite(TEX.soft(), color, { opacity: 0.8 });
    s.position.copy(point);
    s.scale.setScalar(size);
    const v = vel || new THREE.Vector3(0, 0.3, 0);
    this.add(s, life, (dt, it) => {
      const k = 1 - it.life / it.max;
      s.position.addScaledVector(v, dt);
      s.scale.setScalar(size * (1 + k * 1.8));
      s.material.opacity = 0.8 * (1 - k);
    });
  }

  shell(pos, dir) {
    const m = buildShell();
    m.userData.sharedMaterial = true;
    m.position.copy(pos);
    const v = dir.clone().multiplyScalar(1.6 + Math.random()).add(new THREE.Vector3(0, 1.8 + Math.random(), 0));
    const spin = new THREE.Vector3(Math.random() * 20, Math.random() * 20, Math.random() * 20);
    this.add(m, 1.4, (dt) => {
      v.y -= 14 * dt;
      m.position.addScaledVector(v, dt);
      if (m.position.y < 0.01) { m.position.y = 0.01; v.set(v.x * 0.4, Math.abs(v.y) * 0.3, v.z * 0.4); spin.multiplyScalar(0.5); }
      m.rotation.x += spin.x * dt; m.rotation.y += spin.y * dt; m.rotation.z += spin.z * dt;
    });
  }

  plume(pos, direction) {
    const glow = this.sprite(TEX.soft(), 0xffab3d, { additive: true });
    glow.position.copy(pos).addScaledVector(direction, -0.21);
    this.add(glow, 0.125, (dt, it) => {
      glow.scale.setScalar(0.61 * it.life / it.max);
      glow.material.opacity = it.life / it.max;
    });
  }

  clearDecals(box) {
    for (let i = this.decals.length - 1; i >= 0; i--) {
      const { x, y, z } = this.decals[i].position;
      if (Math.abs(x - box.x) > box.hx + 0.02 || Math.abs(y - box.y) > box.hy + 0.02 ||
          Math.abs(z - box.z) > box.hz + 0.02) continue;
      this.scene.remove(this.decals[i]);
      this.decals.splice(i, 1);
    }
  }

  strike({ point, face, amount }, kind) {
    const normal = new THREE.Vector3().setComponent(Math.abs(face) - 1, Math.sign(face));
    const pos = new THREE.Vector3(...point).addScaledVector(normal, 0.04);
    if (kind === 'metal') {
      for (let i = 0; i < 3 + amount * 6; i++) this.spark(pos, normal);
      return;
    }
    const span = 0.11 + amount * 0.27;
    this.debris.fracture(pos, new THREE.Vector3(span, span, span), kind, pos.clone().addScaledVector(normal, -0.16));
    this.puff(pos, 0xb8afa2, span * 2.6, 0.68, normal.multiplyScalar(0.75));
  }

  fracture(pos, size, kind, origin) {
    this.debris.fracture(pos, size, kind, origin);
    if (kind === 'glass' || kind === 'metal' || size.length() < 0.9) return;
    // Start a low dust front along the footprint. Reuse the blast particle
    // batch so a chain collapse does not add a draw call for every panel.
    if (this.dust.length === 8) this.dust.shift();
    this.dust.push({ pos, size, phase: Math.random() * TAU, age: 0 });
  }

  burn(id, pos, radius) {
    let fire = this.fires.get(id);
    if (!fire) {
      if (this.fires.size >= MAX_FIRES) return;
      fire = { pos: new THREE.Vector3(), age: 0, phase: Math.random() * TAU };
      this.fires.set(id, fire);
    }
    fire.pos.copy(pos);
    fire.radius = radius;
  }

  extinguish(id) {
    this.fires.delete(id);
  }

  explosion(pos, crash = false, wave) {
    if (wave) this.debris.blast(wave);
    // Nearby objects can detonate together. Coalesce the overlapping flashes
    // while letting a vehicle upgrade a smaller blast in the same frame.
    const recent = this.blasts.find(b => b.age < 0.07 && b.pos.distanceToSquared(pos) < 0.36);
    if (recent) {
      if (crash) recent.scale = 1.5;
      return;
    }
    const blast = this.blasts.length < MAX_BLASTS ? { pos: new THREE.Vector3() } : this.blasts.shift();
    blast.pos.copy(pos);
    blast.age = 0;
    blast.scale = crash ? 1.5 : 1;
    blast.phase = Math.random() * TAU;
    blast.front = null;
    if (wave && pos.y < wave.radius * 0.6) {
      // Precompute once, keeping the dust in the existing smoke draw call.
      blast.reach = Math.sqrt(wave.radius ** 2 - pos.y ** 2) * 0.84;
      blast.front = [];
      for (let i = 0; i < DUST_RAYS; i++) {
        const angle = blast.phase + i * TAU / DUST_RAYS;
        const x = Math.cos(angle), z = Math.sin(angle);
        const end = [pos.x + x * blast.reach, 0.08, pos.z + z * blast.reach];
        let fraction = 1;
        for (const c of wave.cover) fraction = Math.min(fraction, entryFraction(wave.origin, end, c, 0));
        const length = fraction * blast.reach;
        if (length > 0.45) blast.front.push({ x, z, length, angle });
      }
    }
    this.blasts.push(blast);
    this.debris.fracture(pos, casing, 'metal', pos, true);
    this.lightBlast(blast);
  }

  lightBlast(blast) {
    this.flashLight.position.copy(blast.pos);
    this.flashLight.position.y += 0.42;
    this.flashLight.distance = 14 * blast.scale;
    this.flashLight.intensity = 114 * blast.scale ** 2 * Math.exp(-10 * blast.age);
    this.flashLight.color.setHex(blast.age < 0.065 ? 0xffe0a0 : 0xff762c);
  }

  vapor(pos, dir, big = false) {
    const n = big ? 16 : 5;
    for (let i = 0; i < n; i++) {
      const v = dir.clone().multiplyScalar(big ? 1.4 + Math.random() : 0.6).add(new THREE.Vector3((Math.random() - 0.5) * 0.5, 0.25 + Math.random() * 0.2, (Math.random() - 0.5) * 0.5));
      const s = this.sprite(TEX.soft(), 0xf1f5f9, { opacity: 0.7 });
      s.position.copy(pos);
      const size = big ? 0.35 : 0.18;
      s.scale.setScalar(size);
      const life = big ? 3 + Math.random() * 1.5 : 1.6;
      this.add(s, life, (dt, it) => {
        const k = 1 - it.life / it.max;
        v.multiplyScalar(Math.pow(0.4, dt));
        s.position.addScaledVector(v, dt);
        s.scale.setScalar(size * (1 + k * (big ? 6 : 4)));
        s.material.opacity = 0.65 * (1 - k);
      });
    }
  }

  update(dt) {
    this.flashT = Math.max(0, this.flashT - dt);
    for (let i = this.blasts.length - 1; i >= 0; i--) {
      const blast = this.blasts[i];
      blast.age += dt;
      if (blast.age >= 3.34) this.blasts.splice(i, 1);
      else drawBlast(blast, this.smoke, this.light);
    }
    let brightest;
    for (const fire of this.fires.values()) {
      fire.age += dt;
      fire.flicker = drawFire(fire, this.smoke, this.light);
      if (!brightest || fire.radius > brightest.radius) brightest = fire;
    }
    // Keep the existing point light count stable across shader variants.
    const latest = this.blasts.at(-1);
    this.debris.update(dt, this.colliders, this.glowShard);
    if (latest?.age < 0.28) this.lightBlast(latest);
    else if (!this.flashT && brightest) {
      this.flashLight.position.copy(brightest.pos);
      this.flashLight.position.y += 0.61;
      this.flashLight.color.setHex(0xff7823);
      this.flashLight.distance = 5 + brightest.radius;
      this.flashLight.intensity = (4 + brightest.radius * 6) * brightest.flicker;
    } else if (!this.flashT) {
      this.flashLight.intensity = 0;
      this.flashLight.distance = 9;
    }
    for (let i = this.dust.length - 1; i >= 0; i--) {
      const cloud = this.dust[i], { pos, size, phase } = cloud;
      cloud.age += dt;
      const t = cloud.age / 1.35;
      if (t >= 1) { this.dust.splice(i, 1); continue; }
      const radius = Math.min(1.6, size.length() * 0.44) * (0.5 + t);
      for (let j = 0; j < 6; j++) {
        const angle = phase + j * TAU / 6;
        scratch.set(pos.x + Math.cos(angle) * (size.x * 0.42 + t),
          pos.y - size.y * 0.48 + t * (0.48 + j * 0.09), pos.z + Math.sin(angle) * (size.z * 0.42 + t));
        this.smoke.draw(scratch, CLOUD, radius * 1.5, radius, angle + t, 0.54, 0.46, 0.37, 0.46 * (1 - t) ** 2);
      }
    }
    this.smoke.flush();
    this.light.flush();
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.life -= dt;
      if (it.life > 0 && it.update) it.update(dt, it);
      if (it.life <= 0) {
        this.release(it);
        this.items.splice(i, 1);
      }
    }
  }

  release(it) {
    (it.attached || this.scene).remove(it.obj);
    if (!it.obj.userData.sharedMaterial && it.obj.material) it.obj.material.dispose();
    if (it.obj.isMesh && it.obj.geometry !== this.tracerGeo) it.obj.geometry.dispose();
  }

  clear() {
    this.blasts.length = this.dust.length = 0;
    this.fires.clear();
    this.debris.clear();
    this.smoke.flush();
    this.light.flush();
    this.flashT = 0;
    this.flashLight.intensity = 0;
    this.flashLight.distance = 9;
    for (const it of this.items) this.release(it);
    this.items = [];
    for (const d of this.decals) this.scene.remove(d);
    this.decals = [];
  }
}
