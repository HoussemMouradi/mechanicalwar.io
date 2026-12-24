import * as THREE from 'three';
import { CEILING, GRAVITY } from './props.js';

const MAX_BURSTS = 3;
const LIFETIME = 4.5;
const FADE = 0.85;
const UP = new THREE.Vector3(0, 1, 0);

// Read the current pose even before the first render of a temporary local rig.
// Leave the live rig's transform caches and parenting alone.
function localMatrix(node) {
  return node.matrixAutoUpdate
    ? new THREE.Matrix4().compose(node.position, node.quaternion, node.scale)
    : node.matrix.clone();
}

function snapshot(rig) {
  const joints = new Map([
    [rig.hips, 'torso'], [rig.head, 'head'], [rig.helmet, 'helmet'],
    [rig.armL.upper, 'armL'], [rig.armR.upper, 'armR'],
    [rig.legL.upper, 'legL'], [rig.legR.upper, 'legR'], [rig.hold, 'weapon'],
  ]);
  const pieces = [];
  const root = new THREE.Matrix4();
  for (let parent = rig.root; parent; parent = parent.parent) root.premultiply(localMatrix(parent));

  function capture(node, parentMatrix, piece) {
    // Carried furniture already gets its own flight from the host.
    if (!node.visible || (node === rig.hold && rig.propKey)) return;
    const world = localMatrix(node).premultiply(parentMatrix);
    if (joints.has(node)) {
      const group = new THREE.Group();
      group.name = joints.get(node);
      const frame = new THREE.Matrix4().extractRotation(world).copyPosition(world);
      piece = { group, frame, inverse: frame.clone().invert() };
      pieces.push(piece);
    }
    if (node.isMesh && piece) {
      const mesh = new THREE.Mesh(node.geometry, node.material);
      mesh.receiveShadow = node.receiveShadow;
      mesh.matrixAutoUpdate = false;
      mesh.matrix.multiplyMatrices(piece.inverse, world);
      piece.group.add(mesh);
    }
    for (const child of node.children) capture(child, world, piece);
  }
  capture(rig.body, root, null);
  return pieces.filter(piece => piece.group.children.length);
}

function launch({ group, frame }, origin) {
  // Measure once in joint space. The pivot follows the posed limb's centre,
  // even for bent knees or a rifle held across the chest.
  const bounds = new THREE.Box3().setFromObject(group, true);
  const center = bounds.getCenter(new THREE.Vector3());
  const half = bounds.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  const offset = new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z);
  for (const mesh of group.children) mesh.matrix.premultiply(offset);
  group.position.copy(center).applyMatrix4(frame);
  group.quaternion.setFromRotationMatrix(frame);

  const away = group.position.clone().sub(origin);
  const distance = away.length();
  const power = 1 - Math.min(distance, 7) * 0.06;
  const kick = group.name === 'torso' ? 0.72 : group.name === 'helmet' ? 1.25 : 1;
  const direction = Math.hypot(away.x, away.z) > 0.03
    ? Math.atan2(away.x, away.z) : Math.random() * Math.PI * 2;
  const angle = direction + (Math.random() - 0.5) * 1.2;
  const speed = kick * power * (6 + Math.random() * 4);
  const lift = 3 + Math.random() * 2 + 6 * away.y / Math.max(0.1, distance);
  const velocity = new THREE.Vector3(Math.sin(angle) * speed, lift * kick * power, Math.cos(angle) * speed);
  return {
    group, half, velocity, extent: new THREE.Vector3(),
    axis: new THREE.Vector3().randomDirection(), spin: kick * (7 + Math.random() * 9),
    rest: null, asleep: false,
  };
}

const rotation = new THREE.Matrix4();
const normal = new THREE.Vector3();
const previous = new THREE.Vector3();

// Project the rotating box onto the world axes so a rifle can lie flat.
function updateExtent({ group, half, extent }) {
  const m = rotation.makeRotationFromQuaternion(group.quaternion).elements;
  const { x, y, z } = half;
  extent.set(
    Math.abs(m[0]) * x + Math.abs(m[4]) * y + Math.abs(m[8]) * z,
    Math.abs(m[1]) * x + Math.abs(m[5]) * y + Math.abs(m[9]) * z,
    Math.abs(m[2]) * x + Math.abs(m[6]) * y + Math.abs(m[10]) * z,
  );
}

function flatPose({ group, half }) {
  // Tip the widest face down along the shorter arc, preserving the landing yaw.
  const thin = Math.min(half.x, half.y, half.z);
  if (half.x === thin) normal.set(1, 0, 0);
  else if (half.y === thin) normal.set(0, 1, 0);
  else normal.set(0, 0, 1);
  normal.applyQuaternion(group.quaternion);
  if (normal.y < 0) normal.negate();
  return new THREE.Quaternion().setFromUnitVectors(normal, UP).multiply(group.quaternion);
}

function impact(piece, axis, side, surface) {
  const { group, velocity, extent } = piece;
  group.position[axis] = surface + side * extent[axis];
  if (velocity[axis] * side >= 0) return;
  piece.spin *= 0.7;
  if (axis === 'y' && side > 0) {
    if (velocity.y > -1.8) {
      velocity.y = 0;
      return;
    }
    velocity.x *= 0.74;
    velocity.z *= 0.74;
    piece.axis.set(velocity.z, piece.axis.y, -velocity.x).normalize();
  }
  velocity[axis] *= -0.34;
}

function step(piece, dt, colliders) {
  const { group, velocity, extent, rest } = piece;
  const p = group.position;
  previous.copy(p);
  const bottom = p.y - extent.y;
  if (rest) group.quaternion.rotateTowards(rest, 8 * dt);
  else group.rotateOnWorldAxis(piece.axis, piece.spin * dt);
  updateExtent(piece);
  if (rest) p.y = bottom + extent.y;
  velocity.y -= GRAVITY * dt;
  p.addScaledVector(velocity, dt);

  for (const b of colliders) {
    if (b.noProps) continue;
    // Also catch a thin piece (e.g. the knife) crossing an entire glass pane
    // between steps. Resolve it back onto the face it approached.
    const dx = p.x - b.x, overlapX = b.hx + extent.x - Math.abs(dx);
    if (overlapX <= 0 && dx * (previous.x - b.x) >= 0) continue;
    const dz = p.z - b.z, overlapZ = b.hz + extent.z - Math.abs(dz);
    if (overlapZ <= 0 && dz * (previous.z - b.z) >= 0) continue;
    const dy = p.y - b.y, overlapY = b.hy + extent.y - Math.abs(dy);
    if (overlapY <= 0 && dy * (previous.y - b.y) >= 0) continue;
    // Resolve the shallowest overlap, favouring the top when landing on an edge.
    const onTop = bottom >= b.y + b.hy - 0.0001;
    let axis = overlapX < overlapZ ? 'x' : 'z';
    if (onTop || (overlapY <= overlapX && overlapY <= overlapZ)) axis = 'y';
    const side = previous[axis] >= b[axis] ? 1 : -1;
    const radius = axis === 'y' ? b.hy : axis === 'x' ? b.hx : b.hz;
    impact(piece, axis, side, b[axis] + side * radius);
  }
  if (p.y < extent.y) impact(piece, 'y', 1, 0);
  if (p.y > CEILING - extent.y) impact(piece, 'y', -1, CEILING);

  if (velocity.y !== 0) {
    piece.rest = null;
    return;
  }
  piece.rest = rest || flatPose(piece);
  velocity.multiplyScalar(Math.exp(-7 * dt));
  if (velocity.lengthSq() < 0.0025 && group.quaternion.angleTo(piece.rest) < 0.001) {
    velocity.set(0, 0, 0);
    // An elevated support can be destroyed while the pieces are still visible.
    piece.asleep = p.y === extent.y;
  }
}

function fade(burst, opacity) {
  // Keep the live character's materials until the last fraction of a second.
  // Only the per-burst fade copies need disposal. Textures stay shared.
  if (!burst.materials.size) {
    for (const piece of burst.pieces) {
      for (const mesh of piece.group.children) {
        const source = mesh.material;
        if (!burst.materials.has(source)) {
          const copy = source.clone();
          copy.transparent = true;
          copy.depthWrite = false;
          burst.materials.set(source, copy);
        }
        mesh.material = burst.materials.get(source);
      }
    }
  }
  for (const [source, copy] of burst.materials) copy.opacity = source.opacity * opacity;
}

export class Breakaway {
  constructor(scene, colliders) {
    this.scene = scene;
    this.colliders = colliders;
    this.bursts = [];
  }

  explode(rig, origin) {
    const pieces = snapshot(rig).map(piece => launch(piece, origin));
    if (!pieces.length) return;
    if (this.bursts.length === MAX_BURSTS) this.remove(this.bursts.shift());
    for (const piece of pieces) {
      updateExtent(piece);
      this.scene.add(piece.group);
    }
    this.bursts.push({ pieces, age: 0, materials: new Map() });
  }

  update(dt) {
    if (dt <= 0 || !this.bursts.length) return;
    // Keep fast pieces from skipping glass at low frame rates. Age in real
    // time but cap catch-up work after a background tab resumes.
    const elapsed = Math.min(dt, 0.1);
    const steps = Math.ceil(elapsed * 120);
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const burst = this.bursts[i];
      burst.age += dt;
      if (burst.age >= LIFETIME) {
        this.remove(burst);
        this.bursts.splice(i, 1);
        continue;
      }
      for (const piece of burst.pieces) {
        for (let j = 0; j < steps && !piece.asleep; j++) step(piece, elapsed / steps, this.colliders);
      }
      if (burst.age > LIFETIME - FADE) fade(burst, (LIFETIME - burst.age) / FADE);
    }
  }

  remove(burst) {
    for (const piece of burst.pieces) this.scene.remove(piece.group);
    for (const material of burst.materials.values()) material.dispose();
  }

  clear() {
    for (const burst of this.bursts) this.remove(burst);
    this.bursts.length = 0;
  }
}
