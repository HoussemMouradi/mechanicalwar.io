import * as THREE from 'three';
import { Body, Box, ContactMaterial, Material, Plane, SAPBroadphase, Vec3, World } from 'cannon-es';
import { furniturePieces, GRAVITY } from './props.js';
import { buckleSteel, fractureConcrete, splitTimber } from './fracture.js';

// Large local fragments collide and stack. The host owns cover and damage,
// so optional detail on a slow client cannot change a shot or a score.
const LIMIT = 36;
const VEHICLE = 2;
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
    this.ground = new Material('ground');
    this.stone = new Material('concrete');
    this.steel = new Material('steel');
    this.timber = new Material('timber');
    for (const [material, friction, restitution] of [[this.stone, 0.84, 0.07], [this.steel, 0.38, 0.24], [this.timber, 0.6, 0.19]]) {
      for (const other of [this.ground, material]) {
        this.world.addContactMaterial(new ContactMaterial(material, other, { friction, restitution }));
      }
    }
    const floor = new Body({ shape: new Plane(), material: this.ground });
    floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this.world.addBody(floor);
  }

  structure(box, origin, impulse, impact, marks) {
    const concrete = box.kind === 'concrete';
    const wood = box.kind === 'wood';
    const pieces = concrete ? fractureConcrete(box, impact, marks)
      : wood ? splitTimber(box, impact) : [buckleSteel(box, impact, marks)];
    const material = concrete ? this.stone : wood ? this.timber : this.steel;
    const point = new THREE.Vector3(...impact.point);
    const force = impact.force;
    const direction = impulse ? new THREE.Vector3(...impulse).normalize()
      : point.clone().sub(origin).normalize();
    if (!direction.lengthSq()) direction.setComponent(Math.abs(impact.face) - 1, -Math.sign(impact.face));
    for (const { mesh, pos, mass, shape, fold } of pieces) {
      // Blast pressure and a blade transfer most momentum near the strike.
      // Unsupported members fall, without an extra upward kick.
      const radial = pos.clone().sub(point);
      const transfer = 1 / (1 + radial.length() * 0.73);
      const speed = force ? Math.min(12, (impulse ? Math.hypot(...impulse) : 3 + 3 * force) * transfer) : 0;
      const push = direction.clone().multiplyScalar(speed);
      if (concrete) push.addScaledVector(radial.normalize(), 0.62 * speed);
      push.y += speed * (concrete ? 0.49 : 0.24);
      mesh.castShadow = mesh.receiveShadow = true;
      this.launch(mesh, pos, null, push, { mass, shape, material, speed, fold });
    }
  }

  break(box, prop, origin, impulse, impact, marks) {
    if (impact) return this.structure(box, origin, impulse, impact, marks);
    if (!prop) return;
    const center = new THREE.Vector3(box.x, box.y, box.z);
    const push = impulse ? new THREE.Vector3(...impulse)
      : center.clone().sub(origin).normalize().multiplyScalar(3.5);
    const rotation = new THREE.Quaternion().setFromEuler(prop.mesh.rotation);
    for (const part of furniturePieces(prop.type, prop.variant)) {
      const pos = part.center.clone().applyQuaternion(rotation).add(center);
      const mesh = part.mesh.clone();
      mesh.quaternion.copy(rotation);
      this.launch(mesh, pos, part.size, push);
    }
  }

  launch(mesh, pos, size, push, { fromVehicle = false, shape, mass, material, speed, fold } = {}) {
    if (this.pieces.length >= LIMIT) this.remove(this.pieces.shift());
    const fragment = !!shape;
    if (!shape) {
      const half = size.clone().multiplyScalar(0.46).clampScalar(0.025, 5);
      shape = new Box(new Vec3(half.x, half.y, half.z));
      mass = THREE.MathUtils.clamp(size.x * size.y * size.z * 130, 0.6, 140);
    }
    const body = new Body({
      // Bodywork starts inside a moving vehicle's coarse obstacle box.
      // Let it clear the hull without disabling floor, wall or debris contacts.
      collisionFilterMask: fromVehicle ? ~VEHICLE : -1,
      mass, shape, material,
      angularDamping: 0.26, linearDamping: 0.17, sleepSpeedLimit: 0.32, sleepTimeLimit: 0.4,
    });
    body.position.copy(pos);
    body.quaternion.copy(mesh.quaternion);
    const kick = fragment ? Math.min(1.35, 7 / Math.sqrt(mass)) : Math.min(1.4, 3 / Math.sqrt(mass));
    const spin = fragment ? kick * Math.min(1, speed / 4) : kick;
    body.velocity.copy(push);
    body.velocity.scale(kick, body.velocity);
    body.velocity.x += random() * spin;
    body.velocity.y += Math.random() * 2 * spin;
    body.velocity.z += random() * spin;
    body.angularVelocity.set(random() * 6 * spin, random() * 5 * spin, random() * 6 * spin);
    this.world.addBody(body);
    mesh.position.copy(pos);
    this.scene.add(mesh);
    this.pieces.push({ body, mesh, fragment, fold, life: 9 + Math.random() * 3, scale: mesh.scale.clone(), clearance: fromVehicle ? 0.35 : 0 });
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
      const body = new Body({ shape: new Box(new Vec3(box.hx, box.hy, box.hz)), material: this.ground });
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

  blast(wave) {
    for (const { body } of this.pieces) {
      const speed = Math.min(13, 28 / Math.sqrt(body.mass));
      const kick = wave.fragment(body.position, speed);
      if (!kick) continue;
      // Apply below centre so boards roll and slabs tip. Limit the lever arm
      // on long, thin shards that have very little inertia about one axis.
      const impulse = new Vec3(...kick);
      impulse.scale(body.mass, impulse);
      body.wakeUp();
      body.applyImpulse(impulse, new Vec3(0, -Math.min(0.12, body.boundingRadius * 0.12), 0));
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
      if (piece.fold) {
        const { to, remaining } = piece.fold;
        const next = Math.max(0, remaining - dt);
        const blend = 1 - (next / remaining) ** 2;
        const p = mesh.geometry.attributes.position;
        for (let j = 0; j < p.array.length; j++) p.array[j] += (to[j] - p.array[j]) * blend;
        p.needsUpdate = true;
        mesh.geometry.computeVertexNormals();
        mesh.geometry.computeBoundingSphere();
        if (next) piece.fold.remaining = next;
        else piece.fold = null;
      }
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

  remove({ body, mesh, fragment }) {
    if (fragment) mesh.geometry.dispose();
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
