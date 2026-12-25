import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const { smoothstep } = THREE.MathUtils;
const zones = ['front', 'rear', 'left', 'right'];
const sections = new WeakMap();

// Preserve the curved glazing and its UVs. Divide the shell at the pillars
// by the horizontal facing of each triangle, excluding the floor and roof.
export function glazing(geometry) {
  const faces = { front: [], rear: [], left: [], right: [] };
  const p = geometry.attributes.position, indices = geometry.index.array;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < indices.length; i += 3) {
    a.fromBufferAttribute(p, indices[i]);
    b.fromBufferAttribute(p, indices[i + 1]);
    c.fromBufferAttribute(p, indices[i + 2]);
    THREE.Triangle.getNormal(a, b, c, n);
    if (Math.abs(n.y) > 0.99) continue;
    const zone = Math.abs(n.x) > Math.abs(n.z) ? (n.x > 0 ? 'right' : 'left') : (n.z > 0 ? 'rear' : 'front');
    faces[zone].push(indices[i], indices[i + 1], indices[i + 2]);
  }
  return zones.map(zone => {
    // Inner faces remain visible through a broken neighbouring window.
    const indices = faces[zone];
    const pane = geometry.clone().setIndex(indices.concat(indices.slice().reverse())).toNonIndexed();
    pane.setIndex(Array.from({ length: pane.attributes.position.count }, (_, i) => i));
    pane.computeVertexNormals();
    return { name: 'glass', zone, threshold: 0.45, geometry: pane };
  });
}

// Bake breakable sections into the same draw as the body. Keep their index
// ranges and centred originals for when they become independent rigid bodies.
export function assemble(pieces, parts) {
  const source = mergeGeometries([...pieces, ...parts.map(part => part.geometry)]);
  let start = pieces.reduce((sum, piece) => sum + piece.index.count, 0);
  for (const part of parts) {
    const { geometry } = part;
    part.start = start;
    start += geometry.index.count;
    geometry.computeBoundingBox();
    part.center = geometry.boundingBox.getCenter(new THREE.Vector3());
    part.size = geometry.boundingBox.getSize(new THREE.Vector3());
    geometry.center();
  }
  sections.set(source, parts);
  return source;
}

export function disposeSections(source) {
  for (const part of sections.get(source) || []) part.geometry.dispose();
}

// Always sample the pristine mesh, so receiving one combined snapshot gives
// the same folds as seeing every impact. Leave wheels and hydraulic pivots alone.
function deform(source, target, kind, tool, { front = 0, rear = 0, left = 0, right = 0 }) {
  const p = source.attributes.position, out = target.attributes.position;
  const car = kind === 'car';
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const side = x < 0 ? left : right;
    if (tool) {
      const edge = front * smoothstep(-z, 0, kind === 'loader' ? 0.8 : 0.44);
      const twist = edge * (0.13 + 0.055 * x);
      out.setXYZ(i, x * (1 - 0.1 * side), y + twist, z + twist * 1.35);
      continue;
    }
    const nose = front * smoothstep(-z, car ? 1 : 0.48, car ? 2.12 : 1.5);
    const tail = rear * smoothstep(z, car ? 1.32 : 1.48, car ? 2.1 : 2.6);
    const door = side * smoothstep(Math.abs(x), 0.24, 0.73) *
      (car ? 1 - smoothstep(Math.abs(z), 0.35, 1.15) : smoothstep(y, 0.95, 1.6));
    // Pinch the metal towards the middle of the impact face.
    const pinch = Math.max(0, 1 - 3.7 * Math.abs(x - 0.2 * y + 0.12));
    const ripple = 0.62 * Math.sin(8 * x + 2 * y) + 0.88 * pinch;
    // Hinge the bonnet at the windscreen and buckle it along a diagonal ridge.
    const ridge = Math.max(0, 1 - Math.abs(z + 1.51 + 0.11 * x) * 1.9);
    const hood = car ? front * ridge * smoothstep(y, 0.64, 0.82) * (1 - smoothstep(Math.abs(x), 0.61, 0.9)) : 0;
    const fold = (nose + tail) * (0.08 + 0.044 * ripple);
    out.setXYZ(i,
      x * (1 - 0.077 * (nose + tail) - door * (0.17 + 0.043 * Math.cos(z * 9 + y * 5))),
      y + fold + hood * (0.37 + 0.049 * ripple - 0.085 * pinch) + door * 0.054 * Math.sin(z * 7),
      z + (nose - tail) * ((car ? 0.37 : 0.23) + 0.029 * ripple + 0.06 * pinch));
  }
  out.needsUpdate = true;
  target.computeVertexNormals();
  target.computeBoundingBox();
  target.computeBoundingSphere();
}

export class Bodywork {
  constructor(kind, chassis, tool) {
    this.kind = kind;
    this.remaining = 0;
    this.panels = [chassis, tool].filter(Boolean).map(mesh => ({ mesh, source: mesh.geometry }));
    this.levels = {};
  }

  restore() {
    this.remaining = 0;
    for (const panel of this.panels) {
      const { mesh, source } = panel;
      panel.end = null;
      if (mesh.geometry !== source) mesh.geometry.dispose();
      mesh.geometry = source;
    }
    this.levels = {};
  }

  sync(levels = {}, detach) {
    if (!detach && this.remaining) this.update(this.remaining);
    if (zones.every(zone => this.levels[zone] === levels[zone])) return;
    if (!zones.some(zone => levels[zone])) return this.restore();
    this.remaining = detach ? 0.12 : 0;
    for (const panel of this.panels) {
      const { mesh, source } = panel;
      if (mesh.geometry === source) mesh.geometry = source.clone();
      const target = mesh.geometry;
      // Compact visible triangles in place without reallocating GPU buffers.
      const parts = sections.get(source);
      let end = parts[0].start;
      for (const part of parts) {
        const { start, zone, threshold, geometry } = part;
        if (levels[zone] >= threshold) {
          if ((this.levels[zone] || 0) < threshold) detach?.(mesh, part, levels[zone]);
          continue;
        }
        target.index.array.set(source.index.array.subarray(start, start + geometry.index.count), end);
        end += geometry.index.count;
      }
      target.index.array.fill(0, end); // Exclude missing parts from normal computation too.
      target.index.needsUpdate = true;
      target.setDrawRange(0, end);
      // Compute the final shape once. A second impact can start from any
      // intermediate frame. Welcome snapshots apply the final pose at once.
      const position = target.attributes.position;
      const current = this.remaining ? position.array.slice() : null;
      deform(source, target, this.kind, mesh.name === 'tool', levels);
      panel.end = current && position.array;
      if (current) position.array = current;
    }
    this.levels = { ...levels };
  }

  update(dt) {
    if (!this.remaining || dt <= 0) return;
    const next = Math.max(0, this.remaining - dt);
    const blend = 1 - (next / this.remaining) ** 2;
    for (const panel of this.panels) {
      const p = panel.mesh.geometry.attributes.position;
      if (next) {
        for (let i = 0; i < p.array.length; i++) p.array[i] += (panel.end[i] - p.array[i]) * blend;
      } else {
        p.array = panel.end;
        panel.end = null;
      }
      p.needsUpdate = true;
    }
    this.remaining = next;
  }
}
