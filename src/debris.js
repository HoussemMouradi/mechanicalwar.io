import * as THREE from 'three';

// Dimensions are ratios of a fragment's long axis. Local Y is the thin axis,
// so splinters and sheet metal can settle flat after tumbling.
const TYPES = {
  glass:    { batch: 'glass', colors: [0xa4e9ff, 0xd9faff], width: 0.64, thickness: 0.055, speed: 8, bounce: 0.37, friction: 0.72 },
  metal:    { batch: 'plate', colors: [0x43566b, 0xb6b9bb], width: 0.59, thickness: 0.12, speed: 7, bounce: 0.48, friction: 0.71 },
  tank:     { batch: 'plate', colors: [0xb92b12, 0x5f6261], width: 0.79, thickness: 0.16, speed: 11, bounce: 0.43, friction: 0.65 },
  wood:     { batch: 'sliver', colors: [0x97582d, 0xe4b674], width: 0.23, thickness: 0.13, speed: 6, bounce: 0.29, friction: 0.53 },
  prop:     { batch: 'sliver', colors: [0x303945, 0xac9c83], width: 0.54, thickness: 0.32, speed: 6, bounce: 0.38, friction: 0.56 },
  concrete: { batch: 'stone', colors: [0x818282, 0xcac3b8], width: 0.85, thickness: 0.67, speed: 5, bounce: 0.23, friction: 0.51 },
};

const transform = new THREE.Object3D();
const tint = new THREE.Color();
const hot = new THREE.Color(4, 0.4, 0.018);
const axes = ['x', 'y', 'z'];
const extents = ['hx', 'hy', 'hz'];
const random = () => Math.random() * 2 - 1;

function brokenBox(metal) {
  const geometry = new THREE.BoxGeometry(1, 1, 1, metal ? 3 : 1, 1, 1);
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (metal) {
      // Fold along the centre crease, with a sheared leading edge.
      p.setXYZ(i, x + 0.33 * z, y + (Math.abs(x + z * 0.23) - 0.25) * 3.5, z * (0.74 - 0.78 * x));
    } else {
      p.setXYZ(i, x + 0.22 * z + 0.08 * y, y, z * (0.7 - 0.56 * x));
    }
  }
  geometry.computeVertexNormals();
  return geometry;
}

function makeBatch(scene, capacity, geometry, finish) {
  const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial(finish), capacity);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.count = 0;
  scene.add(mesh);
  const pieces = Array.from({ length: capacity }, () => ({
    pos: new THREE.Vector3(), velocity: new THREE.Vector3(), spin: new THREE.Vector3(),
    rotation: new THREE.Euler(0, 0, 0, 'YXZ'), scale: new THREE.Vector3(),
    color: new THREE.Color(), life: 0,
  }));
  return { mesh, pieces, next: 0 };
}

// Sweep the fragment centre against expanded world AABBs. A segment test
// catches thin windows and panels even during a slow frame. Ignore boxes
// containing the starting point, e.g. the source wall during a network tick.
function advance(piece, dt, colliders) {
  const { pos, velocity, scale, type } = piece;
  const halfY = scale.y * 0.5;
  const radius = scale.z * 0.4;
  const dx = velocity.x * dt, dy = velocity.y * dt, dz = velocity.z * dt;
  const midX = pos.x + dx * 0.5, midY = pos.y + dy * 0.5, midZ = pos.z + dz * 0.5;
  const reachX = Math.abs(dx) * 0.5 + radius;
  const reachY = Math.abs(dy) * 0.5 + halfY;
  const reachZ = Math.abs(dz) * 0.5 + radius;
  let time = dt, normal = -1, surface = null;
  if (pos.y + dy <= halfY && velocity.y < 0) {
    time = Math.max(0, (halfY - pos.y) / velocity.y);
    normal = 1;
  }
  for (const box of colliders) {
    if (Math.abs(midX - box.x) > box.hx + reachX || Math.abs(midZ - box.z) > box.hz + reachZ ||
        Math.abs(midY - box.y) > box.hy + reachY || box.noProps) continue;
    let entry = -Infinity, exit = time, face = -1;
    for (let i = 0; i < 3; i++) {
      const axis = axes[i], speed = velocity[axis];
      const offset = box[axis] - pos[axis];
      const extent = box[extents[i]] + (i === 1 ? halfY : radius);
      if (Math.abs(speed) < 1e-7) {
        if (Math.abs(offset) > extent) { face = -1; break; }
        continue;
      }
      const approach = offset / speed;
      const span = extent / Math.abs(speed);
      if (approach - span > entry) {
        entry = approach - span;
        face = i;
      }
      exit = Math.min(exit, approach + span);
    }
    if (face >= 0 && entry >= -1e-7 && entry <= exit) {
      time = Math.max(0, entry);
      normal = face;
      surface = box;
    }
  }
  pos.addScaledVector(velocity, time);
  if (normal < 0) return;
  const axis = axes[normal], incoming = velocity[axis];
  pos[axis] -= Math.sign(incoming) * 0.0001;
  velocity.multiplyScalar(type.friction);
  velocity[axis] = -incoming * type.bounce;
  piece.spin.multiplyScalar(0.62);
  if (axis === 'y' && incoming < 0 && velocity.y < 0.85) {
    velocity.y = 0;
    // Keep sliding tangentially until friction arrests the piece.
    pos.addScaledVector(velocity, dt - time);
    if (velocity.lengthSq() < 0.09) {
      piece.sleeping = true;
      piece.support = surface;
      piece.rotation.x = piece.rotation.z = 0;
      velocity.setScalar(0);
    }
  }
}

function simulate(piece, dt, colliders) {
  // A shelf or wall under settled debris can itself be destroyed.
  if (piece.sleeping) {
    if (!piece.support || colliders.includes(piece.support)) return;
    piece.sleeping = false;
    piece.support = null;
  }
  const { spin, rotation, velocity } = piece;
  rotation.x += spin.x * dt;
  rotation.y += spin.y * dt;
  rotation.z += spin.z * dt;
  velocity.y -= 16 * dt;
  advance(piece, dt, colliders);
}

export class Debris {
  constructor(scene) {
    this.batches = {
      stone: makeBatch(scene, 64, new THREE.IcosahedronGeometry(0.56), { roughness: 0.96, flatShading: true }),
      sliver: makeBatch(scene, 48, brokenBox(false), { roughness: 0.81 }),
      plate: makeBatch(scene, 48, brokenBox(true), { metalness: 0.66, roughness: 0.31, flatShading: true }),
      glass: makeBatch(scene, 48, new THREE.CylinderGeometry(0.6, 0.55, 1, 3), {
        roughness: 0.08, metalness: 0.34, transparent: true, depthWrite: false, opacity: 0.68, flatShading: true,
      }),
    };
    this.groups = Object.values(this.batches);
  }

  fracture(pos, size, kind, origin = pos, heated = kind === 'tank') {
    const type = TYPES[kind] ?? TYPES.prop;
    const batch = this.batches[type.batch];
    const span = size.length();
    const count = Math.min(24, Math.ceil(5 + span * (kind === 'glass' ? 6 : 4)));
    const length = THREE.MathUtils.clamp(span * 0.16, 0.04, kind === 'concrete' ? 0.21 : kind === 'metal' ? 0.19 : 0.34);
    for (let i = 0; i < count; i++) {
      const p = batch.pieces[batch.next];
      batch.next = (batch.next + 1) % batch.pieces.length;
      p.type = type;
      p.sleeping = false;
      p.support = null;
      p.life = 5 + Math.random() * 3;
      p.heat = heated ? 0.65 + Math.random() * 0.8 : 0;
      p.color.setHex(type.colors[i % 2]).multiplyScalar(0.82 + random() * 0.24);
      const scale = length * (0.7 + random() * 0.41);
      p.scale.set(scale, scale * type.thickness, scale * type.width * (1 + random() * 0.32));
      p.pos.set(random() * size.x, random() * size.y, random() * size.z).multiplyScalar(0.47).add(pos);
      p.pos.y = Math.max(p.scale.y * 0.5, p.pos.y);
      p.rotation.set(random() * Math.PI, random() * Math.PI, random() * Math.PI);
      p.spin.set(random(), random(), random()).multiplyScalar(15 + random() * 6);
      p.velocity.subVectors(p.pos, origin).normalize();
      p.velocity.x += random() * 0.48;
      p.velocity.z += random() * 0.48;
      p.velocity.y = p.velocity.y * 0.52 + Math.random() * 0.64;
      p.velocity.multiplyScalar(type.speed * (0.82 + random() * 0.34));
    }
  }

  blast(wave) {
    for (const { pieces } of this.groups) for (const p of pieces) {
      if (p.life <= 0) continue;
      const kick = wave.fragment(p.pos, 15);
      if (!kick) continue;
      p.sleeping = false;
      p.support = null;
      p.velocity.x += kick[0]; p.velocity.y += kick[1]; p.velocity.z += kick[2];
      p.spin.x += kick[2]; p.spin.z -= kick[0];
    }
  }

  update(dt, colliders, glow) {
    for (const { mesh, pieces } of this.groups) {
      mesh.count = 0;
      for (const piece of pieces) {
        if (piece.life <= 0) continue;
        piece.life -= dt;
        if (piece.life <= 0) continue;
        simulate(piece, dt, colliders);
        transform.position.copy(piece.pos);
        transform.rotation.copy(piece.rotation);
        transform.scale.copy(piece.scale).multiplyScalar(Math.min(1, piece.life * 2));
        transform.updateMatrix();
        tint.copy(piece.color);
        if (piece.heat > 0) {
          piece.heat = Math.max(0, piece.heat - dt);
          tint.lerp(hot, Math.min(1, piece.heat));
          glow(piece.pos, piece.scale.x, piece.heat);
        }
        mesh.setMatrixAt(mesh.count, transform.matrix);
        mesh.setColorAt(mesh.count, tint);
        mesh.count++;
      }
      mesh.visible = mesh.count > 0;
      if (mesh.visible) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  clear() {
    for (const batch of this.groups) {
      batch.mesh.count = batch.next = 0;
      batch.mesh.visible = false;
      for (const piece of batch.pieces) {
        piece.life = 0;
        piece.support = null;
      }
    }
  }
}
