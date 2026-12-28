import * as THREE from 'three';
import { TEX } from './textures.js';

// One dynamic batch for the entire fleet. A soft footprint keeps even the
// low graphics preset grounded. Skids use the middle of the same alpha map.
const LIMIT = 384;
const LIFE = 11;
const capacity = LIMIT + 16;

export class TireMarks {
  constructor(scene) {
    const geometry = new THREE.BufferGeometry();
    const attribute = (name, size) => {
      const a = new THREE.BufferAttribute(new Float32Array(capacity * 4 * size), size);
      geometry.setAttribute(name, a.setUsage(THREE.DynamicDrawUsage));
      return a;
    };
    this.positions = attribute('position', 3);
    this.colors = attribute('color', 4);
    this.uv = attribute('uv', 2);
    const indices = [];
    for (let j = 0; j < capacity * 4; j += 4) indices.push(j, j + 1, j + 2, j, j + 2, j + 3);
    geometry.setIndex(indices);
    const material = new THREE.MeshBasicMaterial({
      map: TEX.contactShadow(), vertexColors: true, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, toneMapped: false,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    this.segments = [];
    this.previous = new Map();
    this.clear();
  }

  clear() {
    this.mesh.visible = false;
    this.segments.length = this.next = this.time = 0;
    this.previous.clear();
  }

  quad(x, z, dx, dz, halfWidth, opacity, skid) {
    const factor = halfWidth / Math.hypot(dx, dz);
    const wx = dz * factor, wz = -dx * factor;
    const j = this.count++ * 4;
    this.positions.setXYZ(j, x - dx - wx, 0.016, z - dz - wz);
    this.positions.setXYZ(j + 1, x + dx - wx, 0.016, z + dz - wz);
    this.positions.setXYZ(j + 2, x + dx + wx, 0.016, z + dz + wz);
    this.positions.setXYZ(j + 3, x - dx + wx, 0.016, z - dz + wz);
    for (let i = 0; i < 4; i++) {
      this.colors.setXYZW(j + i, 0, 0, 0, opacity);
      this.uv.setXY(j + i, i >= 2 ? 1 : 0, skid ? 0.5 : i === 1 || i === 2 ? 1 : 0);
    }
  }

  update(vehicles, dt) {
    this.time += dt;
    this.count = 0;
    for (const [id, v] of vehicles) {
      const { position: p, rotation } = v.mesh;
      const s = Math.sin(rotation.y), c = Math.cos(rotation.y);
      const car = v.kind === 'car', length = car ? 2.64 : 3.1;
      this.quad(p.x, p.z, length * s, length * c, car ? 1.22 : 1.64, 0.95, false);

      // Slip at the rear contact patch includes yaw, even with no throttle.
      const slip = Math.max(Math.abs(v.slide + 1.3 * v.spin), v.locked ? Math.abs(v.speed) : 0);
      if (!car || !v.health || !(slip > 2.3)) { this.previous.delete(id); continue; }
      const x = p.x + 1.3 * s, z = p.z + 1.3 * c;
      const prev = this.previous.get(id);
      if (prev) {
        const travel = Math.hypot(x - prev.x, z - prev.z);
        if (travel < 0.12) continue;
        if (travel < 3) for (const wheel of [-0.754, 0.754]) {
          const x0 = prev.x + wheel * prev.c, z0 = prev.z - wheel * prev.s;
          const dx = (x + wheel * c - x0) / 2, dz = (z - wheel * s - z0) / 2;
          if (dx * dx + dz * dz < 0.0001) continue;
          this.segments[this.next] = { x: x0 + dx, z: z0 + dz, dx, dz,
            opacity: Math.min(0.88, slip * 0.095), end: this.time + LIFE };
          this.next = (this.next + 1) % LIMIT;
        }
      }
      this.previous.set(id, { x, z, c, s });
    }
    for (const mark of this.segments) {
      const fade = Math.min(1, (mark.end - this.time) / 3);
      if (fade > 0) this.quad(mark.x, mark.z, mark.dx, mark.dz, 0.14, mark.opacity * fade, true);
    }
    this.mesh.visible = this.count > 0;
    this.mesh.geometry.setDrawRange(0, this.count * 6);
    for (const a of [this.positions, this.colors, this.uv]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * 4 * a.itemSize);
      a.needsUpdate = true;
    }
  }
}
