import * as THREE from 'three';
import { Body, Box, Plane, SAPBroadphase, Vec3, World } from 'cannon-es';
import { furniturePieces, GRAVITY } from './props.js';
import { beveledBoxGeo } from './geometry.js';

// Large local fragments collide and stack. The host owns cover and damage,
// so optional detail on a slow client cannot change a shot or a score.
const LIMIT = 36;
const VEHICLE = 2;
const block = beveledBoxGeo(1, 1, 1, 0.035);
const fallback = new THREE.MeshStandardMaterial({ color: 0x999693, roughness: 0.91 });
const random = () => Math.random() * 2 - 1;

export class Rubble {
  constructor(scene, colliders) {
    this.scene = scene;
    this.colliders = colliders;
    this.pieces = [];
    this.obstacles = new Map();
    this.world = new World({ gravity: new Vec3(0, -GRAVITY, 0), allowSleep: true });
    this.world.broadphase = new SAPBroadphase(this.world);
    this.world.defaultContactMaterial.friction = 0.55;
    this.world.defaultContactMaterial.restitution = 0.16;
    const floor = new Body({ shape: new Plane() });
    floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this.world.addBody(floor);
  }

  break(box, prop, origin, impulse) {
    if (box.container || box.kind === 'glass') return;
    const center = new THREE.Vector3(box.x, box.y, box.z);
    const push = impulse ? new THREE.Vector3(...impulse)
      : center.clone().sub(origin).normalize().multiplyScalar(3.5);
    if (prop) {
      const rotation = new THREE.Quaternion().setFromEuler(prop.mesh.rotation);
      for (const part of furniturePieces(prop.type, prop.variant)) {
        const pos = part.center.clone().applyQuaternion(rotation).add(center);
        const mesh = part.mesh.clone();
        mesh.quaternion.copy(rotation);
        this.launch(mesh, pos, part.size, push);
      }
      return;
    }
    // Preserve the panel's thickness, texture and position. Split in its
    // largest two dimensions so the pieces carry the original silhouette.
    const size = new THREE.Vector3(2 * box.hx, 2 * box.hy, 2 * box.hz);
    const [a, b] = ['x', 'y', 'z'].sort((i, j) => size[j] - size[i]);
    if (size[a] < 0.6 || size[b] < 0.18 || size[a] > 10) return;
    const cols = Math.min(3, Math.ceil(size[a] / 1.15)), rows = size[b] > 1 ? 2 : 1;
    size[a] /= cols;
    size[b] /= rows;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const pos = center.clone();
      pos[a] += (i + 0.5 - cols / 2) * size[a];
      pos[b] += (j + 0.5 - rows / 2) * size[b];
      const mesh = new THREE.Mesh(block, box.finish || fallback);
      mesh.receiveShadow = true;
      mesh.scale.copy(size).multiplyScalar(0.97);
      this.launch(mesh, pos, size, push);
    }
  }

  launch(mesh, pos, size, push, fromVehicle = false) {
    if (this.pieces.length >= LIMIT) this.remove(this.pieces.shift());
    const half = size.clone().multiplyScalar(0.46).clampScalar(0.025, 5);
    const mass = THREE.MathUtils.clamp(size.x * size.y * size.z * 130, 0.6, 140);
    const body = new Body({
      // Bodywork starts inside a moving vehicle's coarse obstacle box.
      // Let it clear the hull without disabling floor, wall or debris contacts.
      collisionFilterMask: fromVehicle ? ~VEHICLE : -1,
      mass, shape: new Box(new Vec3(half.x, half.y, half.z)),
      angularDamping: 0.26, linearDamping: 0.17, sleepSpeedLimit: 0.32, sleepTimeLimit: 0.4,
    });
    body.position.copy(pos);
    body.quaternion.copy(mesh.quaternion);
    const kick = Math.min(1.4, 3 / Math.sqrt(mass));
    body.velocity.set(push.x + random(), push.y + Math.random() * 2, push.z + random());
    body.velocity.scale(kick, body.velocity);
    body.angularVelocity.set(random() * 6 * kick, random() * 5 * kick, random() * 6 * kick);
    this.world.addBody(body);
    mesh.position.copy(pos);
    this.scene.add(mesh);
    this.pieces.push({ body, mesh, life: 9 + Math.random() * 3, scale: mesh.scale.clone(), clearance: fromVehicle ? 0.35 : 0 });
    this.refresh = 0;
  }

  // Keep a small moving neighbourhood in the solver, not the entire map.
  // Furniture and vehicle AABBs are rebuilt with each network snapshot.
  syncObstacles() {
    const live = new Set();
    for (const box of this.colliders) {
      if (box.noProps || box.y + box.hy <= 0) continue;
      const nearby = this.pieces.some(({ body: { position: p } }) =>
        Math.abs(p.x - box.x) < box.hx + 2.5 && Math.abs(p.z - box.z) < box.hz + 2.5 &&
        Math.abs(p.y - box.y) < box.hy + 2.5);
      if (!nearby) continue;
      const key = box.vehicleId ?? box.propId ?? box;
      live.add(key);
      const previous = this.obstacles.get(key);
      if (previous && previous.position.almostEquals(box) &&
          previous.shapes[0].halfExtents.almostEquals({ x: box.hx, y: box.hy, z: box.hz })) continue;
      if (previous) this.world.removeBody(previous);
      const body = new Body({ shape: new Box(new Vec3(box.hx, box.hy, box.hz)) });
      if (box.vehicleId != null) body.collisionFilterGroup = VEHICLE;
      body.position.copy(box);
      this.world.addBody(body);
      this.obstacles.set(key, body);
    }
    for (const [key, body] of this.obstacles) if (!live.has(key)) {
      this.world.removeBody(body);
      this.obstacles.delete(key);
      for (const piece of this.pieces) piece.body.wakeUp();
    }
  }

  update(dt) {
    if (!this.pieces.length || dt <= 0) return;
    this.refresh -= dt;
    if (this.refresh <= 0) {
      this.syncObstacles();
      this.refresh = 0.1;
    }
    this.world.step(1 / 60, Math.min(dt, 0.1), 6);
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const piece = this.pieces[i], { mesh, body, scale } = piece;
      if (piece.clearance > 0) {
        piece.clearance -= Math.min(0.1, dt);
        if (piece.clearance <= 0) body.collisionFilterMask = -1;
      }
      piece.life -= dt;
      if (piece.life <= 0) {
        this.remove(piece);
        this.pieces.splice(i, 1);
        continue;
      }
      mesh.position.copy(body.interpolatedPosition);
      mesh.quaternion.copy(body.interpolatedQuaternion);
      mesh.scale.copy(scale).multiplyScalar(Math.min(1, piece.life));
    }
    if (!this.pieces.length) this.clear();
  }

  remove({ body, mesh }) {
    this.world.removeBody(body);
    mesh.removeFromParent();
  }

  clear() {
    for (const piece of this.pieces) this.remove(piece);
    this.pieces.length = 0;
    for (const body of this.obstacles.values()) this.world.removeBody(body);
    this.obstacles.clear();
  }
}
