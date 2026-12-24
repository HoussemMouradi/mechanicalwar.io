import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fieldKit, kitUV } from './finishes.js';
import { StaticBatch, beveledBoxGeo, trs } from './geometry.js';

// Close-up cloth and leather. One tile for all pairs, with colour variation
// in red/blue and a slightly rougher textile thread in the green channel.
function weave() {
  const size = 128, data = new Uint8Array(size * size * 4);
  let seed = 2904;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const grain = (seed >>> 24) / 255;
    const thread = Math.cos((x + y) * Math.PI / 2) * 0.5 + Math.sin(y * Math.PI / 2) * 0.5;
    const c = 195 + 28 * thread + 32 * grain;
    data.set([c, c, c, 255], 4 * (y * size + x));
  }
  const map = new THREE.DataTexture(data, size, size);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

const grain = weave();
const textile = (color, roughness = 0.88) => new THREE.MeshStandardMaterial({
  color, roughness, map: grain, roughnessMap: grain, bumpMap: grain, bumpScale: 0.00032,
});
const leather = textile(0x373733, 0.61), suede = textile(0x675c49), rubber = textile(0x202527, 0.71);
const thread = new THREE.MeshStandardMaterial({ color: 0xbfa479, roughness: 0.84 });
const sleeveBase = textile(0xffffff), sleeves = new Map(), forms = new Map();
sleeveBase.map = sleeveBase.bumpMap = fieldKit;
sleeveBase.bumpScale = 0.0012;
sleeveBase.roughnessMap = null;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const fingerMaterial = textile(0xffffff, 0.78);
fingerMaterial.vertexColors = true;

// A sweep with tailored cross sections. The radius tapers between stations.
// Keep the artist coordinates in mm until the assembled hand is placed.
function sweep(batch, material, stations, width = 1, sides = 10, wrinkle = 0, rings = null) {
  const curve = new THREE.CatmullRomCurve3(stations.map(a => V(...a)), false, 'catmullrom');
  const count = 2 * (stations.length - 1);
  const geometry = new THREE.TubeGeometry(curve, count, 1, sides, false);
  const { position, uv } = geometry.attributes;
  const p = V();
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const center = curve.getPointAt(t);
    const u = curve.getUtoTmapping(t) * (stations.length - 1);
    if (rings) rings.push(u);
    const k = Math.min(stations.length - 2, Math.floor(u));
    const r = THREE.MathUtils.lerp(stations[k][3], stations[k + 1][3], u - k);
    for (let j = 0; j <= sides; j++) {
      const idx = i * (sides + 1) + j;
      const angle = j / sides * Math.PI * 2;
      const fold = wrinkle * (Math.sin(angle * 3 + i * 0.52) + Math.sin(angle * 5 - 0.6 * i));
      p.fromBufferAttribute(position, idx).sub(center).multiplyScalar(r + fold);
      p.y *= width;
      p.add(center);
      position.setXYZ(idx, p.x, p.y, p.z);
      // A constant circumference keeps the print continuous over the folds.
      if (material === sleeveBase) kitUV(uv, idx, 0, j / sides, t);
      else uv.setXY(idx, t * curve.getLength() / 82, j / sides * Math.max(1, Math.round(2 * Math.PI * r / 82)));
    }
  }
  // Seal the ends of the tubes so fingertip and cuff openings never
  // reveal the room behind them, even when the wrist bends toward camera.
  const indices = Array.from(geometry.index.array);
  const last = count * (sides + 1);
  for (let j = 1; j < sides - 1; j++) {
    indices.push(0, j, j + 1, last, last + j + 1, last + j);
  }
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  // The two UV islands share a smooth edge.
  const n = geometry.attributes.normal;
  for (let i = 0; i <= count; i++) {
    const a = i * (sides + 1), b = a + sides;
    p.fromBufferAttribute(n, a).add(V().fromBufferAttribute(n, b)).normalize();
    n.setXYZ(a, p.x, p.y, p.z);
    n.setXYZ(b, p.x, p.y, p.z);
  }
  if (batch) batch.add(geometry, material, trs(0, 0, 0));
  return geometry;
}

// Bake the open pose by unfolding the distal joint, middle joint, then
// knuckle. A single shared mesh has five independent morph weights, so
// repeated players and weapon switches need no per-joint draws or skinning.
class Glove extends StaticBatch {
  fingers = [];

  digit(index, path, axis, bends, color = suede.color, sides = 10) {
    const rings = [];
    const geo = sweep(null, null, path, 1, sides, 0, rings);
    const { position, normal } = geo.attributes;
    const tint = new THREE.BufferAttribute(new Float32Array(position.count * 3), 3);
    const open = position.clone(), facing = normal.clone();
    const p = V(), n = V(), rotation = new THREE.Quaternion();
    const joints = bends.map(([station, angle]) => ({
      pivot: V(...path[station]), angle, station,
    })).reverse();
    axis.normalize();
    for (let i = 0; i < position.count; i++) {
      const u = rings[Math.floor(i / (sides + 1))];
      p.fromBufferAttribute(position, i);
      n.fromBufferAttribute(normal, i);
      let light = 1;
      for (const { pivot, angle, station } of joints) {
        const weight = THREE.MathUtils.smoothstep(u, station - 0.72, station + 0.72);
        rotation.setFromAxisAngle(axis, weight * angle);
        p.sub(pivot).applyQuaternion(rotation).add(pivot);
        n.applyQuaternion(rotation);
        light -= 0.29 * Math.max(0, 1 - Math.abs(u - station) * 2.8);
      }
      tint.setXYZ(i, color.r * light, color.g * light, color.b * light);
      open.setXYZ(i, p.x, p.y, p.z);
      facing.setXYZ(i, n.x, n.y, n.z);
    }
    geo.setAttribute('color', tint);
    this.fingers.push({ index, geo, open, facing });
  }

  build(parent) {
    super.build(parent);
    const geometry = mergeGeometries(this.fingers.map(f => f.geo));
    const { position, normal } = geometry.attributes;
    const targets = geometry.morphAttributes;
    // Absolute targets keep the bounding sphere valid for all five poses.
    targets.position = Array.from({ length: 5 }, () => position.clone());
    targets.normal = Array.from({ length: 5 }, () => normal.clone());
    let offset = 0;
    for (const { index, open, facing } of this.fingers) {
      targets.position[index].array.set(open.array, offset);
      targets.normal[index].array.set(facing.array, offset);
      offset += open.array.length;
    }
    const fingers = new THREE.Mesh(geometry, fingerMaterial);
    fingers.name = 'digits';
    parent.add(fingers);
    return fingers;
  }
}

// A lighter version in the arm chain's local axes, with the fingertips
// folding toward -Z and the thumb opposing the other four fingers.
const remoteForms = new Map();
export function remoteFingers(side) {
  if (!remoteForms.has(side)) {
    const glove = new Glove(), color = new THREE.Color(0x394049);
    for (let i = 0; i < 4; i++) {
      const x = (i - 1.5) * side * 20, y = i === 3 ? -49 : -57;
      glove.digit(i, [[x, -32, 13, 10], [x, y, 13, 11], [x, y-17, 2, 10],
        [x, y-19, -19, 9], [x, y-9, -33, 8], [x, y+1, -35, 3]],
        V(-1, 0, 0.045 * side * (i-1.5)), [[1, 0.43], [2, 0.75], [3, 0.64]], color, 6);
    }
    glove.digit(4, [[-side*29, 1, -9, 14], [-side*39, -17, -24, 16],
      [-side*33, -36, -39, 13], [-side*12, -46, -43, 10], [-side*6, -47, -41, 3]],
      V(0.25, 0, -side), [[1, 0.54], [2, 0.47]], color, 6);
    const mesh = glove.build(new THREE.Group());
    mesh.scale.setScalar(0.001);
    remoteForms.set(side, mesh);
  }
  return remoteForms.get(side).clone();
}

function cuff(batch, wrist, side, support) {
  const axis = V(side * (support ? 0.78 : 0.50), support ? -0.43 : -0.52, 1).normalize();
  const at = (l, r) => [...wrist.clone().addScaledVector(axis, l).toArray(), r];
  const rings = (material, pairs, wrinkle) => sweep(batch, material, pairs.map(a => at(...a)), 1, 20, wrinkle);
  rings(leather, [[-31, 16], [-13, 33], [4, 34], [18, 32], [39, 34], [56, 29]]);
  rings(sleeveBase, [[36, 26], [42, 37], [52, 42], [62, 38], [73, 45], [82, 46], [92, 40]], 1.45);
  rings(rubber, [[6, 31], [9, 36], [16, 37], [36, 37], [40, 35], [44, 32]]);
  rings(suede, [[13, 36], [16, 38.5], [31, 38.5], [34, 36]]);
  for (const x of [17, 30]) rings(thread, [[x - 0.9, 37.5], [x, 39], [x + 0.9, 37.5]]);
  // Set the closure on top of the wrist, with a raised chevron and bar tacks.
  const normal = V(0, 1, 0).addScaledVector(axis, -axis.y).normalize();
  const frame = new THREE.Matrix4().makeBasis(normal.clone().cross(axis), normal, axis);
  frame.setPosition(wrist.clone().addScaledVector(axis, 23).addScaledVector(normal, 36));
  const tab = (material, x, y, z, w, h, d, angle = 0) => batch.add(
    beveledBoxGeo(w, h, d, 1.8), material, frame.clone().multiply(trs(x, y, z, 0, angle))
  );
  tab(rubber, 0, 0, 0, 37, 9, 23);
  tab(leather, 0, 4.1, 0, 31, 1.2, 19);
  for (let i = -4; i <= 4; i++) {
    for (const sign of [-1, 1]) tab(thread, i * 3.3, 4.82, sign * 8, 1.95, 0.49, 0.65);
  }
  for (const l of [58, 67]) {
    const center = wrist.clone().addScaledVector(axis, l);
    const seam = [];
    for (let i = 0; i <= 20; i++) {
      const t = Math.PI * i / 10;
      const tangent = normal.clone().cross(axis);
      const radius = l < 66 ? 40 : 42;
      const point = center.clone().addScaledVector(normal, radius * Math.cos(t)).addScaledVector(tangent, radius * Math.sin(t));
      seam.push([...point.toArray(), 1.36]);
    }
    sweep(batch, rubber, seam, 1, 5);
  }
  for (const sign of [-1, 1]) {
    tab(thread, sign * 4, 5.2, 0, 10, 1, 3.5, -sign * 0.5);
    for (let j = -2; j <= 2; j++) tab(suede, sign * 13, 4.5, j * 3, 2, 1, 1);
  }
}

// Fingers curl under a horizontal object, with a separate thumb above it.
// The knife reverses the hand and has a shallower palm.
function horizontal(batch, knife) {
  const side = knife ? 1 : -1, y = knife ? -4 : 0;
  const x = knife ? 24 : 40;
  const wrist = V(side * (x + 12), y - 18, 63);
  sweep(batch, leather, [[side*x, y-4, -51, 2], [side*x, y-4, -38, 16],
    [side*x, y, -7, 23], [side*x, y-6, 24, 26], [...wrist.toArray(), 32]], 1.16, 16);
  for (let i = 0; i < 4; i++) {
    const z = -32 + i * 21;
    const h = y - (knife ? 18 : 23) + (i === 3 ? 2 : 0);
    const tip = knife ? 18 : [30, 33, 31, 25][i];
    const length = [15, 20, 16, 11][i];
    batch.digit(i, [[side*(x+5), y+4, z, 9], [side*(x+7), h+10, z, 11],
      [side*(x-4), h-3, z, 10], [side*7, h-6, z, 9], [-side*11, h-4, z, 8.8],
      [-side*tip, h+6, z, 8.5], [-side*tip, h+length, z, 3]],
      V((1.5-i)*0.13, 0, side), [[1, 0.4], [2, 0.59], [4, 0.68]]);
    batch.add(beveledBoxGeo(9, 21, 16, 3), rubber, trs(side*(x+18), y-9, z, 0, 0, -side*0.25));
    for (let j = 0; j < 3; j++) batch.add(beveledBoxGeo(2, 2, 11, 0.6), leather,
      trs(side*(x+22+j), y-13+j*4, z, 0, 0, -side*0.25));
  }
  const top = knife ? 22 : 39;
  const lift = V(1, -side * 0.52, 0);
  batch.digit(4, [[side*(x+8), -12, 55, 20], [side*(x+9), 5, 31, 23],
    [side*(x+3), top-11, 8, 16], [side*(x-2), top, -13, 13],
    [side*(x-3), top+1, -42, 11], [side*(x-4), top, -51, 2]],
    lift, [[1, 0.23], [3, 0.26]], suede.color, 14);
  batch.digit(4, [[side*(x+10), 1, 33, 1], [side*(x+15), top-14, 11, 5],
    [side*(x+8), top+4, -13, 8], [side*(x+4), top+8, -34, 7], [side*(x+2), top+6, -45, 2]],
    lift, [[0, 0.23], [2, 0.26]], leather.color);
  cuff(batch, wrist, side, !knife);
}

function upright(batch, side, paired) {
  const outer = paired && side < 0;
  const x = outer ? 32 : 26;
  const wrist = V(side * (x + 8), -17, outer ? 53 : 60);
  sweep(batch, leather, [[side*x, -5, -33, 8], [side*x, -7, -13, 23],
    [side*x, -9, 12, 26], [side*x, -8, 36, 27], [...wrist.toArray(), 24]], 1.42, 16);
  for (let i = 0; i < 4; i++) {
    const trigger = side > 0 && i === 0;
    const y = 19 - i * 20, z = i * 4 - (trigger ? 49 : outer ? 43 : 32);
    const tip = trigger ? 12 : i === 3 ? 17 : 24;
    batch.digit(i, [[side*(x+8), y, 15, 10], [side*(x+10), y, z+17, 11],
      [side*(x-6), y, z, 10], [-side*4, y, z-1, 9], [-side*(tip-4), y, z+6, 8], [-side*tip, y, z+14, 3]],
      V((1.5-i)*0.1, -side, 0), [[1, 0.68], [2, 0.66], [3, 0.6]]);
    batch.add(beveledBoxGeo(9, 16, 25, 3), rubber, trs(side*(x+20), y, z+23, 0, -side*0.15));
  }
  const thumb = outer ? [[-36, -6, 44, 19], [-35, 16, 27, 22], [-26, 31, 0, 14], [-19, 36, -33, 11], [-19, 36, -42, 2]]
    : [[side*33, -8, 53, 23], [side*15, 13, 48, 21], [-side*13, 19, 36, 15], [-side*24, 21, 7, 13], [-side*27, 21, -16, 3]];
  const lift = outer ? V(1, 0.54, 0) : V(0.7, side * 0.42, -side);
  const bends = [[1, 0.28], [2, 0.26]];
  batch.digit(4, thumb, lift, bends, suede.color, 14);
  const padding = thumb.map(([x, y, z, r], i) => [x, y + r * 0.77, z + 2, i ? r * 0.6 : 1]);
  batch.digit(4, padding, lift, bends, rubber.color);
  for (let i = 0; i < 4; i++) {
    const z = i * 4 - (outer ? 20 : 9);
    for (let j = -1; j <= 1; j++) batch.add(beveledBoxGeo(2.2, 1.6, 14, 0.6), leather,
      trs(side * (x + 24), 19 - i * 20 + j * 3.7, z, 0, -side * 0.15));
  }
  batch.digit(4, padding.map(([x, y, z, r]) => [x - r * 0.62, y + r * 0.55, z, 0.55]), lift, bends, thread.color, 5);
  cuff(batch, wrist, side, false);
}

// Grip a thin edge between thumb and fingers. The fingertips stay on the
// underside across the whole charge motion because the disc owns this pose.
function pinch(batch) {
  sweep(batch, leather, [[41, -9, -42, 4], [42, -7, -22, 21], [45, -8, 8, 27],
    [47, -11, 34, 29], [52, -18, 63, 32]], 1, 16);
  for (let i = 0; i < 4; i++) {
    const z = i * 19 - 32;
    batch.digit(i, [[50, -8, z, 9], [34, -13, z, 12], [13, -14, z, 10],
      [-9, -11, z, 9], [-23 + i * 3, -10, z, 8], [-31 + i * 3, -11, z, 2]],
      V(0, (i-1.5)*0.16, 1), [[1, 0.28], [2, 0.32], [3, 0.12]]);
    batch.add(beveledBoxGeo(12, 19, 16, 3), rubber, trs(56, -9, z));
  }
  batch.digit(4, [[44, -3, 47, 17], [40, 11, 26, 19], [19, 17, 7, 14],
    [-2, 14, -3, 12], [-16, 12, -9, 10], [-23, 12, -11, 3]],
    V(1, 0, -1), [[1, 0.23], [2, 0.2]], suede.color, 14);
  batch.digit(4, [[46, 14, 30, 5], [25, 26, 10, 9], [5, 23, -2, 7],
    [-13, 20, -8, 5], [-19, 18, -10, 1]], V(1, 0, -1), [[0, 0.23], [1, 0.2]], leather.color);
  cuff(batch, V(52, -18, 63), 1, true);
}

// The palms press against the sides of the planter. Fingers wrap behind
// the pot and the thumbs rest on its front, with a tighter curl on small pots.
function cradle(batch, small) {
  const bend = small ? 1 : 0;
  sweep(batch, leather, [[24, 0, -40, 6], [22, -1, -22, 21], [24, -4, 11, 24],
    [30, -10, 37, 27], [34, -17, 60, 29]], 1.48, 16);
  for (let i = 0; i < 4; i++) {
    const y = 27 - i * 19;
    batch.digit(i, [[27, y, 4, 9], [19, y, -20, 12], [4, y, -40, 10],
      [-2 - 12 * bend, y, -54, 9], [-8 - 19 * bend, y, -65, 8], [-12 - 23 * bend, y, -70, 2]],
      V((1.5-i)*0.16, -1, 0), [[1, 0.46], [2, 0.35], [3, 0.24]]);
    batch.add(beveledBoxGeo(8, 15, 22, 3), rubber, trs(42, y, -5, 0, -0.22));
  }
  batch.digit(4, [[33, -10, 48, 17], [16, 9, 42, 20], [3, 24, 48, 14],
    [-8 - 15 * bend, 39, 59, 12], [-15 - 19 * bend, 48, 64, 4]],
    V(0.1, 1, -1), [[1, 0.37], [2, 0.19]], suede.color, 14);
  batch.digit(4, [[31, 4, 54, 6], [10, 27, 55, 9], [-6 - 15 * bend, 43, 67, 7],
    [-13 - 19 * bend, 48, 67, 2]], V(0.1, 1, -1), [[0, 0.37], [1, 0.19]], rubber.color);
  cuff(batch, V(34, -17, 60), 1, false);
}

// A switch clones transforms, never the buffers.
// Changing the operative swaps only the fabric material on the sleeve.
export function glovedHand(type, left, sleeveColor) {
  const paired = type === 'glock', knife = type === 'knife';
  const pot = type === 'plant' || type === 'succulent';
  const horizontalGrip = type === 'disc' || knife || (left && !paired && type !== 'rpg');
  const key = pot || type === 'disc' ? type : knife ? 'knife' : horizontalGrip ? 'support' : !left ? 'right' : paired ? 'paired' : 'left';
  if (!forms.has(key)) {
    const batch = new Glove(), group = new THREE.Group();
    if (type === 'disc') pinch(batch);
    else if (pot) cradle(batch, type === 'succulent');
    else if (horizontalGrip) horizontal(batch, knife);
    else upright(batch, left ? -1 : 1, paired);
    batch.build(group);
    group.scale.setScalar(0.001);
    forms.set(key, group);
  }
  if (!sleeves.has(sleeveColor)) {
    const material = sleeveBase.clone();
    material.color.set(sleeveColor).lerp(new THREE.Color(0x655e4d), 0.32).multiplyScalar(0.68);
    sleeves.set(sleeveColor, material);
  }
  const hand = forms.get(key).clone();
  hand.userData.digits = hand.getObjectByName('digits').morphTargetInfluences;
  for (const mesh of hand.children) if (mesh.material === sleeveBase) mesh.material = sleeves.get(sleeveColor);
  const sign = left ? -1 : 1;
  const wrist = horizontalGrip ? V(sign * (knife ? 36 : 52), knife ? -22 : -18, 63)
    : left && paired ? V(-40, -17, 53) : V(sign * 34, -17, 60);
  const support = horizontalGrip && !knife;
  const axis = V(sign * (support ? 0.78 : 0.5), support ? -0.43 : -0.52, 1).normalize();
  hand.userData.wrist = wrist.addScaledVector(axis, 65);
  hand.userData.side = sign;
  hand.userData.cloth = sleeves.get(sleeveColor);
  return hand;
}

// The cuff follows the palm, but the elbow stays below the camera. Fit the
// fabric to both endpoints after the pose is final, even during a cancelled draw.
let sleeveGeometry;
const forward = V(0, 0, 1), toElbow = V(), inverse = new THREE.Matrix4();

export function attachSleeves(holder, hands) {
  if (!sleeveGeometry) {
    const b = new StaticBatch();
    sweep(b, sleeveBase, [[0, 0, -26, 22], [0, 0, 0, 37], [0, 0, 16, 43],
      [0, 0, 27, 46], [0, 0, 42, 42], [0, 0, 58, 47], [0, 0, 70, 43],
      [0, 0, 93, 49], [0, 0, 136, 49], [0, 0, 152, 47], [0, 0, 172, 52],
      [0, 0, 192, 49], [0, 0, 224, 54], [0, 0, 262, 55], [0, 0, 320, 52]], 1, 24, 1.85);
    sleeveGeometry = b.build(new THREE.Group())[0].geometry;
  }
  holder.userData.arms = hands.map(hand => {
    const { cloth, side } = hand.userData;
    const arm = new THREE.Mesh(sleeveGeometry, cloth);
    arm.castShadow = arm.receiveShadow = true;
    arm.frustumCulled = false;
    holder.add(arm);
    return { hand, arm, elbow: V(side * 0.32, -0.39, -0.058) };
  });
  fitSleeves(holder);
}

export function fitSleeves(holder) {
  if (!holder.userData.arms) return;
  holder.updateMatrix();
  inverse.copy(holder.matrix).invert();
  for (const { arm, hand, elbow } of holder.userData.arms) {
    arm.position.copy(hand.userData.wrist);
    for (let node = hand; node !== holder; node = node.parent) {
      node.updateMatrix();
      arm.position.applyMatrix4(node.matrix);
    }
    toElbow.copy(elbow).applyMatrix4(inverse).sub(arm.position);
    arm.scale.set(0.001, 0.001, toElbow.length() / 320);
    arm.quaternion.setFromUnitVectors(forward, toElbow.normalize());
  }
}
