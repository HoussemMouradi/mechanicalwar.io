import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { beveledBoxGeo, trs } from './geometry.js';
import { assemble, Bodywork, disposeSections, glazing } from './crash.js';

const PI = Math.PI;
const sides = [-1, 1];

// Each column in the small finish maps holds one material, from clean to
// charred. Sliding the UVs down all three maps burns the paint, dulls exposed
// metal and extinguishes lights without rebuilding a single vertex.
const finishes = {
  lacquer: [0xe52b21, 0.22, 0.46],
  yellow: [0xffb10c, 0.36, 0.34],
  orange: [0xf56312, 0.38, 0.28],
  graphite: [0x283039, 0.41, 0.52],
  glass: [0x355569, 0.145, 0.51, 0.17],
  black: [0x10141a, 0.56, 0.1],
  rubber: [0x202022, 0.91, 0],
  tread: [0x353436, 0.83, 0],
  steel: [0x59616a, 0.46, 0.77],
  nickel: [0x9fabb2, 0.31, 0.83],
  chrome: [0xd9e2e4, 0.2, 0.91],
  white: [0xfff4d4, 0.34, 0.1],
  headlight: [0xc7edff, 0.16, 0.24, 0.95],
  tail: [0xff1122, 0.2, 0.3, 0.76],
  amber: [0xff9109, 0.31, 0.2, 0.97],
};
const swatches = Object.keys(finishes);
const levels = 160, strip = 64;
let atlas;

function finishAtlas() {
  const width = swatches.length * strip;
  const maps = Array.from({ length: 3 }, () => new THREE.DataTexture(
    new Uint8Array(width * levels * 4), width, levels));
  const [albedo, surface, light] = maps.map(map => map.image.data);
  let seed = 1234;
  function grain() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  for (const [i, name] of swatches.entries()) {
    const [hex, rough, metal, glow = 0] = finishes[name];
    const { r, g, b } = new THREE.Color(hex).convertLinearToSRGB();
    const weather = ['yellow', 'orange', 'steel', 'tread'].includes(name);
    for (let y = 0; y < levels; y++) {
      const v = y / levels;
      const shade = name === 'glass' ? 0.56 + 1.2 * v : 0.94 + 0.06 * Math.cos((v - 0.22) * 8);
      const brush = weather ? 0.066 * grain() : 0;
      for (let x = 0; x < strip; x++) {
        const noise = grain();
        const soot = THREE.MathUtils.smoothstep(v + 0.075 * noise, 0.48, 0.64);
        const scratch = weather && noise < 0.013;
        const patina = brush + (weather ? noise * 0.118 : noise * 0.018);
        const value = 255 * (1 - soot) * shade * (1 - patina);
        const char = soot * (24 + 21 * noise);
        const offset = 4 * (width * y + i * strip + x);
        albedo[offset] = value * (scratch ? 0.7 : r) + char;
        albedo[offset + 1] = value * (scratch ? 0.58 : g) + char * 0.89;
        albedo[offset + 2] = value * (scratch ? 0.42 : b) + char * 0.84;
        surface[offset + 1] = 255 * THREE.MathUtils.lerp(Math.min(1, rough + patina), 0.95, soot);
        surface[offset + 2] = 255 * (scratch ? 0.52 : metal) * (1 - soot);
        const lit = 255 * glow * (1 - soot);
        light[offset] = lit * r;
        light[offset + 1] = lit * g;
        light[offset + 2] = lit * b;
        albedo[offset + 3] = surface[offset + 3] = light[offset + 3] = 255;
      }
    }
  }
  maps[0].colorSpace = THREE.SRGBColorSpace;
  maps[2].colorSpace = THREE.SRGBColorSpace;
  for (const map of maps) {
    map.magFilter = map.minFilter = THREE.LinearFilter;
    map.needsUpdate = true;
  }
  return maps;
}

function fleetMaterial() {
  atlas ||= finishAtlas();
  // Texture clones share Three's source (and GPU storage) but not UV transforms.
  const [map, surface, emissiveMap] = atlas.map(texture => texture.clone());
  return new THREE.MeshStandardMaterial({
    map, roughnessMap: surface, metalnessMap: surface, roughness: 1, metalness: 1,
    emissive: 0xffffff, emissiveIntensity: 2.4, emissiveMap,
  });
}

// Bake each rigid part into one indexed draw. The varying vertical UV also
// breaks up the burn front across neighbouring panels.
class Part {
  pieces = [];
  sections = [];

  section(name, zone, threshold) {
    const part = new Part();
    this.sections.push({ name, zone, threshold, part });
    return part;
  }

  add(geometry, finish, transform) {
    if (transform) geometry.applyMatrix4(transform);
    const p = geometry.attributes.position;
    if (!geometry.index) geometry.setIndex(Array.from({ length: p.count }, (_, i) => i));
    const uv = new THREE.BufferAttribute(new Float32Array(2 * p.count), 2);
    const column = swatches.indexOf(finish) + 0.5;
    const glass = finish === 'glass';
    if (glass) geometry.computeBoundingBox();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const variation = Math.sin(x * 5 + y * 3) * Math.cos(z * 6) + 0.45 * Math.sin(z * 17 - x * 12);
      const u = column + 0.303 * Math.atan(x + 0.71 * z - 0.34 * y);
      const v = glass ? 0.09 + 0.3 * THREE.MathUtils.inverseLerp(geometry.boundingBox.min.y, geometry.boundingBox.max.y, y)
        : 0.237 + variation * 0.113 - Math.min(0.043, y * 0.026);
      uv.setXY(i, u / swatches.length, v);
    }
    geometry.setAttribute('uv', uv);
    if (glass) this.sections.push(...glazing(geometry));
    else this.pieces.push(geometry);
  }

  box(finish, w, h, d, ...pose) {
    this.add(new THREE.BoxGeometry(w, h, d), finish, trs(...pose));
  }

  panel(finish, w, h, d, ...pose) {
    this.add(beveledBoxGeo(w, h, d, 0.035), finish, trs(...pose));
  }

  // Side elevation drawn in (z, y), extruded across X.
  profile(finish, x, width, points) {
    const outline = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(-z, y)));
    const shape = new THREE.ExtrudeGeometry(outline, { depth: width, bevelEnabled: false });
    this.add(shape.rotateY(PI / 2).translate(x - width / 2, 0, 0), finish);
  }

  axle(finish, radius, width, x, y, z, segments = 16) {
    this.add(new THREE.CylinderGeometry(radius, radius, width, segments), finish, trs(x, y, z, 0, 0, PI / 2));
  }

  rod(finish, radius, start, end, segments = 8) {
    const a = new THREE.Vector3(...start), b = new THREE.Vector3(...end);
    const axis = b.clone().sub(a);
    const cylinder = new THREE.CylinderGeometry(radius, radius, axis.length(), segments);
    cylinder.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize()));
    this.add(cylinder.translate(...a.lerp(b, 0.5).toArray()), finish);
  }

  geometry() {
    if (!this.sections.length) return mergeGeometries(this.pieces);
    const sections = this.sections.map(({ part, ...info }) => part ? { ...info, geometry: part.geometry() } : info);
    return assemble(this.pieces, sections);
  }

  mount(parent, name, x = 0, y = 0, z = 0) {
    const mesh = new THREE.Mesh(this.geometry(), null);
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }
}

// Axle along X. The left pair mirror the same rim and tread geometry.
function wheels(root, heavy) {
  const tire = new Part();
  const radius = heavy ? 0.63 : 0.338;
  const half = heavy ? 0.244 : 0.114;
  const rim = heavy ? 0.31 : 0.229;
  const shoulder = heavy ? 0.568 : radius;
  const section = [[rim, -half], [shoulder * 0.85, -half], [shoulder, -0.77 * half],
    [shoulder, 0.77 * half], [shoulder * 0.85, half], [rim, half]];
  const casing = new THREE.LatheGeometry(section.map(([r, x]) => new THREE.Vector2(r, x)), 32);
  tire.add(casing.rotateZ(-PI / 2), 'rubber');
  tire.axle('graphite', rim, half * 1.75, 0, 0, 0, 32);
  tire.add(new THREE.TorusGeometry(rim, heavy ? 0.027 : 0.013, 6, 32),
    heavy ? 'yellow' : 'chrome', trs(half, 0, 0, 0, PI / 2));
  if (heavy) {
    for (let i = 0; i < 20; i++) {
      for (const side of sides) {
        const a = (i + side * 0.11) * PI / 10;
        const r = radius - 0.053;
        tire.box('tread', 0.26, 0.098, 0.091, side * 0.112, r * Math.cos(a), r * Math.sin(a), a, side * 0.4);
      }
    }
    tire.axle('yellow', 0.29, 0.04, 0.212, 0, 0, 24);
    tire.axle('graphite', 0.18, 0.05, 0.238, 0, 0);
  } else {
    for (let i = 0; i < 10; i++) {
      const a = i * PI / 5 + (i % 2 ? 0.12 : -0.12);
      tire.box('nickel', 0.035, 0.186, 0.033, half, 0.138 * Math.cos(a), 0.138 * Math.sin(a), a + 0.13);
    }
  }
  tire.axle(heavy ? 'orange' : 'steel', heavy ? 0.11 : 0.06, 0.048, half + 0.015, 0, 0);
  for (let i = 0; i < 8; i++) {
    const a = i * PI / 4, r = heavy ? 0.145 : 0.04;
    tire.axle('chrome', heavy ? 0.018 : 0.007, 0.023, half + 0.038, r * Math.cos(a), r * Math.sin(a), 6);
  }
  const geometry = tire.geometry();
  for (const z of sides) for (const x of sides) {
    const wheel = new THREE.Mesh(geometry, null);
    wheel.name = 'wheel';
    const axle = heavy ? (z > 0 ? 1.31 : -1.08) : z * 1.3;
    wheel.position.set(x * (heavy ? 0.97 : 0.754), radius, axle);
    wheel.rotation.order = 'YXZ';
    wheel.scale.x = x;
    wheel.castShadow = wheel.receiveShadow = true;
    root.add(wheel);
  }
}

// Loft rounded transverse sections. On the lower panels the sill follows
// the two wheel wells, fading into the fender creases above the arches.
function shell(body, finish, sections, count = 64) {
  const positions = [], indices = [];
  for (const [y, width, nose, tail, arch = 0] of sections) {
    for (let i = 0; i < count; i++) {
      const a = i * 2 * PI / count;
      const u = Math.sin(a), v = Math.cos(a);
      const scale = (u ** 8 + v ** 8) ** (-1 / 8);
      const z = (tail + nose + (tail - nose) * scale * v) / 2;
      const offset = Math.abs(Math.abs(z) - 1.3);
      const lift = offset < 0.4 ? 0.17 + Math.sqrt(0.16 - offset * offset) : 0;
      positions.push(width * u * scale, y + arch * lift, z);
    }
  }
  const last = positions.length / 3 - count;
  for (let i = 0; i < last; i++) {
    const j = (i + 1) % count ? i + 1 : i + 1 - count;
    indices.push(i, j, i + count, i + count, j, j + count);
  }
  for (let i = 1; i < count - 1; i++) indices.push(0, i + 1, i, last, last + i, last + i + 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  body.add(geometry, finish);
}

function coupe(root) {
  const body = new Part();
  shell(body, 'lacquer', [
    [0.165, 0.837, -2.06, 2.02, 1], [0.24, 0.885, -2.116, 2.1, 0.9],
    [0.59, 0.886, -2.105, 2.103, 0.31], [0.72, 0.898, -2.008, 2.07, 0.1],
    [0.787, 0.884, -1.884, 2.04, 0.03], [0.858, 0.841, -1.42, 1.98],
    [0.918, 0.795, -0.957, 1.72],
  ], 144);
  shell(body, 'glass', [[0.899, 0.808, -1.034, 1.751], [1.022, 0.778, -0.861, 1.559],
    [1.381, 0.667, -0.296, 1.015], [1.421, 0.647, -0.19, 0.9]]);
  shell(body, 'lacquer', [[1.364, 0.688, -0.341, 1.067], [1.445, 0.638, -0.197, 0.93],
    [1.485, 0.531, -0.035, 0.77], [1.5, 0.362, 0.104, 0.61]]);
  // The loft alone has no vertex rows across the bonnet to hold a crease.
  const hood = new THREE.BoxGeometry(1.36, 0.018, 0.96, 12, 1, 16);
  const p = hood.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    p.setXYZ(i, x, p.getY(i) + 0.86 + 0.145 * z - 0.014 * x * x, z - 1.455);
  }
  hood.computeVertexNormals();
  body.add(hood, 'lacquer');
  body.add(new THREE.BoxGeometry(1.374, 0.044, 2.3, 8, 1, 12), 'graphite', trs(0, 0.918, 0.333));
  body.panel('black', 1.24, 0.116, 0.29, 0, 0.956, -0.645);
  for (const s of sides) {
    body.panel('graphite', 0.483, 0.29, 0.159, s * 0.352, 1.032, 0.282, 0.15);
    body.panel('black', 0.231, 0.144, 0.145, s * 0.352, 1.222, 0.307);
  }
  body.panel('black', 1.302, 0.47, 3.95, 0, 0.388, 0);
  // Leave the dark radiator and lamp recesses exposed after a hard hit.
  body.add(new THREE.BoxGeometry(0.926, 0.261, 0.048, 10, 2, 1), 'graphite', trs(0, 0.413, -2.101));
  const bumper = body.section('bumper', 'front', 0.69);
  bumper.panel('graphite', 1.62, 0.077, 0.264, 0, 0.192, -2.018);
  const grille = body.section('grille', 'front', 0.37);
  grille.panel('black', 0.982, 0.314, 0.159, 0, 0.422, -2.063);
  for (let i = 0; i < 5; i++) grille.box('steel', 0.88, 0.012, 0.02, 0, 0.305 + i * 0.052, -2.139);
  grille.box('chrome', 0.085, 0.085, 0.018, 0, 0.62, -2.103, 0, 0, PI / 4);
  body.panel('black', 1.53, 0.206, 0.12, 0, 0.664, 2.046);
  const diffuser = body.section('diffuser', 'rear', 0.68);
  diffuser.panel('graphite', 1.59, 0.173, 0.29, 0, 0.247, 1.99);
  const spoiler = body.section('spoiler', 'rear', 0.54);
  spoiler.panel('graphite', 1.648, 0.046, 0.202, 0, 1.018, 1.941, -0.1);
  body.box('tail', 0.65, 0.018, 0.05, 0, 0.697, 2.096);
  const plate = body.section('plate', 'rear', 0.28);
  plate.panel('black', 0.495, 0.169, 0.049, 0, 0.444, 2.1);
  plate.box('white', 0.414, 0.126, 0.014, 0, 0.444, 2.126);
  // Stencilled 404 plate and diffuser vanes.
  for (const x of [-0.11, 0, 0.11]) {
    plate.box('black', 0.016, 0.095, 0.004, x + 0.031, 0.444, 2.135);
    plate.box('black', 0.016, x ? 0.048 : 0.095, 0.004, x - 0.031, x ? 0.467 : 0.444, 2.135);
    plate.box('black', 0.063, 0.014, 0.004, x, x ? 0.445 : 0.404, 2.135);
    if (!x) plate.box('black', 0.063, 0.014, 0.004, 0, 0.484, 2.135);
  }
  for (let i = -2; i <= 2; i++) diffuser.box('black', 0.022, 0.138, 0.215, i * 0.158, 0.212, 2.029, -0.16);
  for (const s of sides) {
    body.rod('lacquer', 0.044, [s * 0.735, 0.909, -0.79], [s * 0.593, 1.389, -0.181]);
    body.rod('lacquer', 0.081, [s * 0.717, 0.899, 1.4], [s * 0.57, 1.362, 0.865]);
    body.rod('nickel', 0.012, [s * 0.8, 0.913, -0.638], [s * 0.8, 0.913, 1.214]);
    body.rod('nickel', 0.012, [s * 0.8, 0.913, -0.638], [s * 0.735, 0.913, -0.794]);
    body.rod('nickel', 0.012, [s * 0.8, 0.913, 1.214], [s * 0.718, 0.913, 1.411]);
    body.box('black', 0.04, 0.524, 0.11, s * 0.738, 1.152, 0.417, -0.17, 0, s * 0.295);
    const mirror = body.section('mirror', s < 0 ? 'left' : 'right', 0.29);
    mirror.panel('graphite', 0.15, 0.096, 0.143, s * 0.85, 1.006, -0.536, 0, s * -0.1);
    mirror.box('nickel', 0.115, 0.065, 0.015, s * 0.85, 1.006, -0.462, 0, s * -0.1);
    body.box('black', 0.029, 0.048, 0.168, s * 0.881, 0.774, 0.333);
    const skirt = body.section('skirt', s < 0 ? 'left' : 'right', 0.72);
    skirt.box('graphite', 0.075, 0.079, 1.78, s * 0.862, 0.194, 0);
    skirt.box('graphite', 0.011, 0.09, 1.728, s * 0.887, 0.301, 0);
    skirt.box('nickel', 0.011, 0.012, 1.728, s * 0.887, 0.371, 0);
    for (const z of [-1.3, 1.3]) {
      const arch = new THREE.TorusGeometry(0.397, 0.02, 5, 18, PI);
      body.add(arch, 'graphite', trs(s * 0.88, 0.338, z, 0, PI / 2));
    }
    for (const z of [-0.72, 0.51]) {
      body.rod('black', 0.006, [s * 0.89, 0.219, z], [s * 0.899, 0.732, z + 0.049], 5);
    }
    body.panel('black', 0.211, 0.224, 0.196, s * 0.653, 0.406, -1.993, 0, s * -0.275);
    for (let i = 0; i < 3; i++) {
      body.box('steel', 0.134, 0.012, 0.021, s * 0.68, 0.349 + 0.053 * i, -2.091, 0, s * -0.275);
    }
    body.panel('graphite', 0.38, 0.116, 0.091, s * 0.567, 0.632, -2.019, 0, s * -0.218);
    const lamp = body.section('lamp', 'front', s < 0 ? 0.53 : 0.84);
    lamp.panel('black', 0.45, 0.143, 0.177, s * 0.561, 0.642, -2.003, 0, s * -0.218);
    for (const y of [0.621, 0.668]) {
      lamp.box('headlight', 0.286, 0.022, 0.014, s * 0.532, y, -2.103, 0, s * -0.218);
    }
    lamp.box('amber', 0.031, 0.076, 0.018, s * 0.725, 0.645, -2.061, 0, -s * 0.218);
    body.add(new THREE.BoxGeometry(0.182, 0.022, 0.358, 2, 1, 7), 'black', trs(s * 0.504, 0.855, -1.518, -0.145));
    for (let i = 0; i < 5; i++) {
      body.box('steel', 0.147, 0.014, 0.026, s * 0.504, 0.853 + i * 0.009, -1.642 + i * 0.061, -0.3);
    }
    spoiler.box('graphite', 0.057, 0.196, 0.096, s * 0.517, 0.935, 1.93, 0.35);
    for (let i = 0; i < 4; i++) {
      body.box('tail', 0.062, 0.116, 0.04, s * (0.387 + 0.094 * i), 0.664, 2.098, 0, 0, s * -0.28);
    }
    body.rod('chrome', 0.066, [s * 0.62, 0.236, 2.04], [s * 0.62, 0.236, 2.146], 16);
    body.rod('black', 0.052, [s * 0.62, 0.236, 2.14], [s * 0.62, 0.236, 2.15], 16);
  }
  body.mount(root, 'chassis');
  wheels(root, false);
}

function cab(body, loader, paint) {
  const center = loader ? 0.19 : 0.74;
  const front = center - 0.63, rear = center + 0.63;
  const roof = loader ? 2.68 : 2.63;
  body.panel('graphite', 1.51, 0.26, 1.445, 0, 1.299, center);
  body.profile('glass', 0, 1.345, [[front + 0.103, 1.4], [front - 0.018, roof],
    [rear - 0.028, roof], [rear + 0.008, 1.4]]);
  body.panel('black', 0.61, 0.19, 0.59, 0, 1.514, center);
  body.panel('graphite', 0.59, 0.705, 0.156, 0, 1.883, center + 0.265, 0.13);
  body.panel('black', 0.339, 0.211, 0.137, 0, 2.286, center + 0.322);
  body.panel('black', 1.53, 0.089, 1.448, 0, roof - 0.035, center);
  body.panel(paint, 1.576, 0.084, 1.499, 0, roof + 0.034, center);
  for (let i = -2; i <= 2; i++) body.box(paint, 0.026, 0.019, 1.106, i * 0.17, roof + 0.078, center);
  body.rod('black', 0.101, [0.44, roof + 0.069, center], [0.44, roof + 0.113, center]);
  body.rod('amber', 0.077, [0.44, roof + 0.111, center], [0.44, roof + 0.22, center], 12);
  body.rod('black', 0.015, [-0.32, 1.43, front + 0.066], [0.22, 2.11, front - 0.008]);
  body.rod('black', 0.018, [0.15, 1.76, front + 0.022], [0.296, 2.389, front - 0.04]);
  body.box('black', 1.31, 0.062, 0.053, 0, 1.468, rear + 0.018);
  body.rod('black', 0.017, [-0.313, roof - 0.08, rear + 0.008], [0.119, 2.115, rear + 0.019]);
  body.rod('black', 0.021, [-0.072, 1.945, rear + 0.026], [0.337, 2.327, rear + 0.026]);
  for (const s of sides) {
    const x = s * 0.656;
    body.panel('graphite', 0.113, 1.27, 0.122, x, roof - 0.63, front + 0.048, -0.102);
    body.panel('graphite', 0.139, 1.28, 0.152, x, roof - 0.633, rear - 0.035);
    body.box('black', 0.044, 1.19, 0.067, s * 0.673, roof - 0.65, center + 0.243);
    body.box('black', 0.048, 0.053, 1.18, s * 0.672, 1.882, center);
    body.panel(paint, 0.08, 0.238, 0.777, s * 0.681, 1.491, center - 0.173);
    body.box('black', 0.051, 0.045, 0.151, s * 0.718, 1.53, center + 0.094);
    const mirror = body.section('mirror', s < 0 ? 'left' : 'right', 0.32);
    mirror.rod('graphite', 0.026, [x, roof - 0.174, front], [s * 0.957, roof - 0.215, front - 0.084]);
    mirror.panel('black', 0.178, 0.289, 0.081, s * 0.979, roof - 0.286, front - 0.084, 0, s * 0.29);
    mirror.box('nickel', 0.136, 0.239, 0.024, s * 0.993, roof - 0.286, front - 0.043, 0, s * 0.29);
    for (const face of sides) {
      const light = body.section('light', face < 0 ? 'front' : 'rear', s < 0 ? 0.58 : 0.86);
      light.panel('graphite', 0.26, 0.143, 0.157, s * 0.523, roof - 0.081, center + face * 0.711);
      light.box('headlight', 0.199, 0.077, 0.018, s * 0.523, roof - 0.084, center + face * 0.793);
    }
  }
}

// Steel corner guards, service covers, radiator and exhaust.
function powerUnit(body, loader, paint) {
  const direction = loader ? 1 : -1;
  const end = loader ? 2.615 : -1.473;
  const center = loader ? 1.73 : -0.732;
  const top = loader ? 1.724 : 1.642;
  body.panel(paint, 1.397, 0.784, 2 * Math.abs(end - center), 0, top - 0.412, center);
  body.panel('graphite', 1.21, 0.117, 1.244, 0, top - 0.015, center);
  body.panel('graphite', 1.28, 0.703, 0.112, 0, top - 0.416, end);
  body.box('black', 1.133, 0.579, 0.037, 0, top - 0.416, end + direction * 0.058);
  for (let i = 0; i < 9; i++) {
    body.box('steel', 1.107, 0.029, 0.027, 0, top - 0.164 - i * 0.063, end + direction * 0.075, 0.31);
  }
  for (const s of sides) {
    body.panel(paint, 0.128, 0.756, 0.169, 0.658 * s, top - 0.41, end - direction * 0.043);
    body.panel('black', 0.037, 0.407, 0.693, s * 0.702, top - 0.338, center + direction * 0.137);
    for (let i = 0; i < 7; i++) {
      body.box('steel', 0.03, 0.34, 0.033, s * 0.725, top - 0.34, center + direction * (i * 0.085 - 0.119), -direction * 0.281);
    }
    body.box('white', 0.039, 0.053, 0.244, s * 0.703, top - 0.201, center - direction * 0.418);
    body.box('black', 0.039, 0.114, 0.244, s * 0.703, top - 0.298, center - direction * 0.418);
  }
  const pipe = center - direction * 0.346;
  const exhaust = body.section('exhaust', loader ? 'rear' : 'front', 0.75);
  exhaust.rod('steel', 0.108, [-0.492, top, pipe], [-0.492, top + 0.441, pipe], 12);
  for (let i = 0; i < 3; i++) {
    const y = top + 0.105 + i * 0.131;
    exhaust.rod('black', 0.112, [-0.492, y, pipe], [-0.492, y + 0.029, pipe], 12);
  }
  exhaust.rod('black', 0.068, [-0.492, top + 0.418, pipe], [-0.492, 2.399, pipe], 12);
  exhaust.rod('black', 0.068, [-0.492, 2.363, pipe], [-0.492, 2.485, pipe + 0.141], 12);
  body.rod('graphite', 0.061, [0.482, top, pipe], [0.482, top + 0.217, pipe]);
  body.rod('black', 0.121, [0.482, top + 0.175, pipe], [0.482, top + 0.269, pipe], 12);
}

function counterweight(body, loader, paint) {
  const z = loader ? 2.55 : 2.35;
  body.panel('graphite', 1.938, 0.519, 0.49, 0, 0.722, z);
  body.box('black', 1.758, 0.221, 0.028, 0, 0.676, z + 0.234);
  body.panel(paint, 0.415, 0.214, 0.062, 0, 0.668, z + 0.219);
  for (const s of sides) {
    const taillight = body.section('taillight', 'rear', s < 0 ? 0.38 : 0.7);
    taillight.panel('black', 0.311, 0.14, 0.08, s * 0.714, 0.89, z + 0.206);
    taillight.box('tail', 0.171, 0.079, 0.035, s * 0.668, 0.894, z + 0.232);
    taillight.box('amber', 0.059, 0.079, 0.035, s * 0.796, 0.894, z + 0.232);
    for (let i = 0; i < 4; i++) {
      body.box('yellow', 0.083, 0.221, 0.016, s * (0.306 + i * 0.165), 0.676, z + 0.241, 0, 0, s * 0.531);
    }
  }
  body.add(new THREE.TorusGeometry(0.084, 0.027, 6, 14), 'orange', trs(0, 0.518, z + 0.203));
}

const trackX = 0.884, trackFront = -1.1, trackRear = 1.724, trackRadius = 0.424, trackHeight = 0.49;
const straight = trackRear - trackFront, turn = trackRadius * PI;
const beltLength = 2 * (straight + turn), shoes = 46;

function crawler(root, body) {
  body.panel('yellow', 1.393, 0.691, 0.917, 0, 1.128, 1.859);
  body.panel('graphite', 1.219, 0.071, 0.717, 0, 1.499, 1.887);
  body.panel('graphite', 1.19, 0.326, 0.036, 0, 1.248, 2.317);
  for (let i = 0; i < 4; i++) body.box('steel', 1.101, 0.021, 0.032, 0, 1.148 + i * 0.063, 2.344, 0.32);
  for (const s of sides) {
    const x = s * trackX;
    body.panel('graphite', 0.39, 0.657, 2.91, x, trackHeight, 0.312);
    body.panel('steel', 0.441, 0.313, 2.67, x, trackHeight, 0.312);
    for (const z of [trackFront, trackRear]) {
      body.axle('black', 0.397, 0.415, x, trackHeight, z, 20);
      body.axle('yellow', 0.319, 0.068, s * 1.077, trackHeight, z);
      body.axle('graphite', 0.221, 0.061, s * 1.097, trackHeight, z);
      body.axle('steel', 0.109, 0.049, s * 1.122, trackHeight, z, 8);
    }
    for (let i = 0; i < 5; i++) {
      const z = -0.525 + i * 0.421;
      body.axle('black', 0.204, 0.419, x, 0.292, z, 12);
      body.axle('steel', 0.131, 0.067, s * 1.075, 0.292, z, 10);
      body.axle('yellow', 0.055, 0.049, s * 1.097, 0.292, z, 6);
    }
    body.panel('yellow', 0.485, 0.135, 3.05, x, 1.052, 0.338);
    body.box('black', 0.328, 0.042, 1.58, x, 1.135, 0.688);
    for (let i = 0; i < 16; i++) body.box('steel', 0.313, 0.016, 0.041, x, 1.156, -0.034 + 0.096 * i);
    for (const z of [0.076, 1.452]) {
      body.rod('yellow', 0.027, [s * 1.042, 1.093, z], [s * 1.042, 1.833, z]);
    }
    body.rod('yellow', 0.027, [s * 1.042, 1.816, 0.076], [s * 1.042, 1.816, 1.452]);
  }
  const shoe = new Part();
  shoe.box('graphite', 0.514, 0.068, 0.172, 0, 0, 0);
  shoe.box('steel', 0.526, 0.026, 0.054, 0, 0.045, 0);
  const links = new THREE.InstancedMesh(shoe.geometry(), null, 2 * shoes);
  links.name = 'tracks';
  links.castShadow = links.receiveShadow = true;
  links.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  root.add(links);
}

// Arc length along the top run, rear sprocket, lower run and front idler.
// Adjacent shoes advance by a constant distance, including on the bends.
const linkMatrix = new THREE.Matrix4();
function moveTrack(links, side, distance) {
  const offset = side < 0 ? 0 : shoes;
  for (let i = 0; i < shoes; i++) {
    const d = THREE.MathUtils.euclideanModulo(i * beltLength / shoes - distance, beltLength);
    const second = d >= straight + turn;
    const run = second ? d - straight - turn : d;
    const angle = (second ? PI : 0) + Math.max(0, run - straight) / trackRadius;
    const z = second ? trackRear - Math.min(run, straight) : trackFront + Math.min(run, straight);
    linkMatrix.makeRotationX(angle);
    linkMatrix.setPosition(side * trackX, trackHeight + trackRadius * Math.cos(angle), z + trackRadius * Math.sin(angle));
    links.setMatrixAt(offset + i, linkMatrix);
  }
  links.instanceMatrix.needsUpdate = true;
}

function loaderDeck(root, body) {
  wheels(root, true);
  for (const s of sides) {
    body.panel('graphite', 0.588, 0.123, 1.328, s * 0.965, 1.319, 1.394);
    body.box('white', 0.024, 0.048, 0.234, s * 1.256, 1.317, 1.881);
    body.box('black', 0.538, 0.319, 0.056, s * 0.972, 1.146, 2.037, -0.12);
    body.panel('orange', 0.486, 0.156, 0.929, s * 0.891, 1.141, 0);
    for (let i = 0; i < 3; i++) {
      const x = s * (1.152 - i * 0.074);
      body.box('steel', 0.175, 0.076, 0.642, x, 0.399 + i * 0.277, 0.103);
      body.box('white', 0.036, 0.053, 0.538, x + s * 0.078, 0.399 + i * 0.277, 0.103);
    }
    for (const z of [-0.187, 0.383]) {
      body.rod('graphite', 0.046, [s * 1.155, 0.36, z], [s * 0.924, 1.169, z]);
      body.rod('orange', 0.029, [s * 0.993, 1.197, z], [s * 0.852, 2.021, z]);
    }
    body.rod('orange', 0.029, [s * 0.852, 2.006, -0.187], [s * 0.852, 2.006, 0.383]);
    body.axle('graphite', 0.176, 0.29, s * 0.62, 0.627, -1.08);
  }
  body.panel('graphite', 1.077, 0.385, 0.166, 0, 0.753, -1.456);
  body.axle('steel', 0.097, 1.103, 0, 0.756, -1.543);
  for (const s of sides) {
    body.panel('orange', 0.181, 0.282, 0.248, s * 0.39, 0.748, -1.511);
  }
}

// Mounts in chassis space (z, y). Both tools rotate about their wrist pins
// independently of the lift arms. The cylinder eyes follow the moving arm.
const linkages = {
  dozer: {
    pivot: [0.31, 0.616], wrist: [-2.116, 0.508], travel: 0.367, curl: 0.113,
    base: [-1.13, 1.394], eye: [-2.061, 0.523], spacing: 0.779, barrel: 0.704,
  },
  loader: {
    pivot: [-0.431, 1.491], wrist: [-1.928, 0.354], travel: 0.91, curl: 0.251,
    base: [-0.412, 0.616], eye: [-1.35, 1.251], spacing: 0.65, barrel: 0.942,
  },
};

function blade() {
  const tool = new Part();
  // Concave mouldboard, cutting edge and bolted wear strip.
  tool.profile('yellow', 0, 2.8, [[-0.392, -0.425], [-0.222, -0.179], [-0.166, 0.069],
    [-0.172, 0.302], [-0.244, 0.597], [-0.083, 0.597], [0.017, 0.215], [0, -0.132], [-0.198, -0.422]]);
  tool.profile('steel', 0, 2.8, [[-0.484, -0.483], [-0.352, -0.33], [-0.191, -0.386], [-0.326, -0.483]]);
  tool.box('nickel', 2.796, 0.038, 0.041, 0, -0.462, -0.454, -0.7);
  const guard = tool.section('guard', 'front', 0.79);
  guard.panel('graphite', 2.785, 0.108, 0.165, 0, 0.612, -0.178);
  for (let i = -6; i <= 6; i++) {
    tool.rod('nickel', 0.027, [i * 0.212, -0.412, -0.442], [i * 0.212, -0.392, -0.406], 6);
  }
  for (const s of sides) {
    tool.profile('yellow', s * 1.342, 0.107, [[-0.426, -0.399], [-0.386, 0.592],
      [-0.126, 0.592], [-0.043, -0.202], [-0.161, -0.399]]);
    guard.box('black', 0.652, 0.103, 0.028, s * 0.991, 0.611, -0.258);
    for (let i = 0; i < 5; i++) {
      guard.box('yellow', 0.058, 0.113, 0.029, s * (0.736 + i * 0.125), 0.611, -0.262, 0, 0, s * 0.53);
    }
    for (const x of [0.426, 0.777, 1.187]) {
      tool.profile('yellow', s * x, 0.096, [[-0.148, -0.308], [0.117, -0.132],
        [0.133, 0.145], [-0.102, 0.588], [-0.104, 0.118]]);
    }
  }
  return tool;
}

function bucket() {
  const tool = new Part();
  tool.profile('graphite', 0, 2.582, [[-0.772, -0.254], [-0.247, -0.185], [-0.177, -0.044],
    [-0.102, 0.522], [-0.015, 0.517], [-0.095, -0.096], [-0.162, -0.275], [-0.772, -0.315]]);
  tool.panel('orange', 2.6, 0.101, 0.154, 0, 0.539, -0.055);
  tool.box('steel', 2.536, 0.065, 0.161, 0, -0.277, -0.707, -0.1);
  for (const s of sides) {
    tool.profile('steel', s * 1.248, 0.103, [[-0.785, -0.314], [-0.71, -0.127],
      [-0.396, 0.063], [-0.098, 0.576], [0.162, 0.558], [0.119, -0.087], [-0.061, -0.276]]);
    tool.profile('orange', s * 1.27, 0.06, [[-0.535, -0.102], [-0.254, 0.076],
      [-0.066, 0.434], [0.079, 0.428], [0.042, -0.064], [-0.107, -0.191]]);
    for (const x of [0.414, 0.645]) {
      tool.profile('orange', s * x, 0.078, [[-0.117, -0.122], [0.174, -0.078], [0.174, 0.081],
        [0.039, 0.467], [-0.062, 0.467]]);
    }
  }
  for (let i = -4; i <= 4; i++) {
    const tooth = tool.section('tooth', 'front', 0.49 + Math.abs(i) * 0.12);
    tooth.profile('nickel', i * 0.278, 0.134, [[-0.872, -0.33], [-0.676, -0.21],
      [-0.53, -0.209], [-0.559, -0.314]]);
  }
  return tool;
}

function machinery(root, kind) {
  const loader = kind === 'loader';
  const paint = loader ? 'orange' : 'yellow';
  const body = new Part();
  body.panel('graphite', 1.354, 0.657, 3.648, 0, 0.785, 0.397);
  cab(body, loader, paint);
  powerUnit(body, loader, paint);
  counterweight(body, loader, paint);
  if (loader) loaderDeck(root, body);
  else crawler(root, body);

  const spec = linkages[kind];
  const { pivot, wrist, eye, base, spacing, barrel } = spec;
  const arms = new Part(), sleeves = new Part(), rods = new Part();
  const armX = loader ? 0.526 : 1.215;
  const endZ = wrist[0] - pivot[0], endY = wrist[1] - pivot[1];
  for (const s of sides) {
    if (loader) {
      body.profile(paint, s * 0.518, 0.202, [[-0.711, 0.906], [-0.622, 1.528], [-0.291, 1.601],
        [-0.207, 1.331], [-0.119, 0.921]]);
      arms.profile(paint, s * armX, 0.167, [[0.079, 0.116], [-0.944, -0.052], [-1.104, -0.17],
        [endZ - 0.093, endY + 0.055], [endZ + 0.091, endY - 0.057], [-0.81, -0.402], [0.085, -0.13]]);
      arms.box('graphite', 0.192, 0.083, 0.569, s * armX, -0.084, -0.526, -0.167);
    } else {
      arms.panel('yellow', 0.145, 0.184, 2.488, s * armX, -0.052, -1.193, -0.044);
      arms.axle('graphite', 0.101, 0.432, s * 1.085, 0, 0);
    }
    arms.axle('steel', 0.14, 0.204, s * armX, 0, 0);
    arms.axle('nickel', 0.075, 0.244, s * armX, 0, 0, 8);
    arms.axle('graphite', 0.104, 0.267, s * armX, endY, endZ);
    arms.axle('nickel', 0.059, 0.292, s * armX, endY, endZ, 8);

    const x = s * spacing;
    body.axle('graphite', 0.134, 0.39, x * 0.88, base[1], base[0]);
    body.axle('nickel', 0.074, 0.43, x * 0.88, base[1], base[0], 8);
    arms.axle('steel', 0.109, 0.216, x, eye[1] - pivot[1], eye[0] - pivot[0]);
    sleeves.rod(paint, 0.079, [x, 0, 0], [x, barrel, 0], 12);
    sleeves.rod('graphite', 0.092, [x, barrel - 0.107, 0], [x, barrel - 0.033, 0], 12);
    sleeves.rod('nickel', 0.088, [x, barrel - 0.033, 0], [x, barrel, 0], 12);
    sleeves.rod('steel', 0.014, [x, 0.109, 0.103], [x, barrel - 0.071, 0.103], 6);
    for (const y of [0.109, barrel - 0.071]) {
      sleeves.rod('graphite', 0.027, [x, y, 0.071], [x, y, 0.116], 6);
    }
    rods.rod('chrome', 0.049, [x, -barrel * 0.952, 0], [x, 0, 0], 12);
  }
  arms.axle('graphite', 0.078, armX * 2, 0, endY, endZ);
  if (loader) arms.axle('orange', 0.101, 1.069, 0, -0.241, -0.918);
  const chassis = body.mount(root, 'chassis');
  const boom = arms.mount(chassis, 'boom', 0, pivot[1], pivot[0]);
  (loader ? bucket() : blade()).mount(boom, 'tool', 0, endY, endZ);
  sleeves.mount(chassis, 'sleeves', 0, base[1], base[0]);
  rods.mount(chassis, 'pistons');
}

function lift(rig, fraction) {
  const { spec, boom, tool, sleeves, pistons } = rig;
  const { pivot, eye } = spec;
  const angle = spec.travel * fraction;
  boom.rotation.x = angle;
  tool.rotation.x = spec.curl * fraction - angle;
  const y = eye[1] - pivot[1], z = eye[0] - pivot[0];
  pistons.position.set(0, pivot[1] + y * Math.cos(angle) - z * Math.sin(angle),
    pivot[0] + z * Math.cos(angle) + y * Math.sin(angle));
  const tilt = Math.atan2(pistons.position.z - sleeves.position.z, pistons.position.y - sleeves.position.y);
  sleeves.rotation.x = pistons.rotation.x = tilt;
}

// Each vehicle has independent suspension, UV offsets and link transforms.
// The large geometry buffers live until the last vehicle of a kind despawns.
const templates = new Map();
const rigs = new WeakMap();

export function buildVehicle(kind) {
  let entry = templates.get(kind);
  if (!entry) {
    const model = new THREE.Group();
    model.name = kind;
    if (kind === 'car') coupe(model);
    else machinery(model, kind);
    entry = { model, users: 0 };
    templates.set(kind, entry);
  }
  entry.users++;
  const root = entry.model.clone();
  const material = fleetMaterial();
  root.traverse(node => {
    if (node.isMesh) node.material = material;
  });
  const tracks = root.getObjectByName('tracks');
  if (tracks) {
    for (const side of sides) moveTrack(tracks, side, 0);
  }
  const rig = {
    kind, material, maps: [material.map, material.roughnessMap, material.emissiveMap],
    chassis: root.getObjectByName('chassis'), wheels: root.children.filter(node => node.name === 'wheel'),
    tracks, left: 0, right: 0, speed: 0, distance: 0, pitch: 0, roll: 0,
    spec: linkages[kind], boom: root.getObjectByName('boom'), tool: root.getObjectByName('tool'),
    sleeves: root.getObjectByName('sleeves'), pistons: root.getObjectByName('pistons'),
  };
  rig.bodywork = new Bodywork(kind, rig.chassis, rig.tool);
  if (rig.spec) lift(rig, 0);
  rigs.set(root, rig);
  return root;
}

export function updateBodywork(root, levels, detach) {
  rigs.get(root).bodywork.sync(levels, detach);
}

export function animateVehicle(root, state, dt = 0) {
  const rig = rigs.get(root);
  if (!rig) return;
  const { chassis, tracks, kind } = rig;
  const speed = state.speed ?? 0;
  const steer = THREE.MathUtils.clamp(state.steer ?? 0, -1, 1);
  const damage = 1 - THREE.MathUtils.clamp(state.health ?? 1, 0, 1);
  const raise = THREE.MathUtils.clamp(state.tool ?? 0, 0, 1);
  const travel = speed * dt, spin = state.spin ?? 0;
  const car = kind === 'car';
  // Track speeds follow the host's actual yaw rate, including pivot turns
  // at rest where the belts are moving in opposite directions.
  if (tracks && (travel || spin)) {
    rig.left = (rig.left + travel - trackX * spin * dt) % beltLength;
    rig.right = (rig.right + travel + trackX * spin * dt) % beltLength;
    moveTrack(tracks, -1, rig.left);
    moveTrack(tracks, 1, rig.right);
  }
  for (const wheel of rig.wheels) {
    // The loader steers at the rear, the car at the front.
    const front = wheel.position.z < 0;
    wheel.rotation.y = front === car ? steer * (car ? 0.419 : -0.282) : 0;
    const distance = !front && state.locked ? 0 : travel + wheel.position.x * spin * dt;
    wheel.rotation.x = (wheel.rotation.x - distance / wheel.position.y) % (2 * PI);
  }
  if (rig.spec) lift(rig, raise);
  rig.bodywork.update(dt);
  // Keep the folds readable on a battered runner. Only a wreck burns black.
  for (const map of rig.maps) map.offset.y = damage === 1 ? 0.595 : damage * 0.29;
  rig.material.emissiveIntensity = 2.4 * (1 - damage * damage);

  // Approximate sprung-mass lag from speed changes and steering load. Keep
  // tire contact, the caller's world transform and collision hull independent.
  const moving = Math.min(1, Math.abs(speed) / 5);
  rig.distance = (rig.distance + travel) % (20 * PI);
  const vibration = Math.sin(4 * rig.distance) + 0.43 * Math.sin(7.7 * rig.distance);
  const load = THREE.MathUtils.clamp(speed - rig.speed, -3, 3);
  rig.speed = THREE.MathUtils.damp(rig.speed, speed, 6, dt);
  rig.pitch = THREE.MathUtils.damp(rig.pitch, load * (car ? 0.009 : 0.003), 11, dt);
  const cornering = THREE.MathUtils.clamp(speed * spin / (car ? 20 : 13), -1.25, 1.25);
  rig.roll = THREE.MathUtils.damp(rig.roll, -cornering * (car ? 0.047 : 0.015), 8, dt);
  chassis.position.y = moving * vibration * (car ? 0.011 : 0.006) - (car ? damage * 0.038 : 0);
  chassis.rotation.x = rig.pitch + moving * vibration * 0.002;
  chassis.rotation.z = rig.roll - damage * (car ? 0.021 : 0.006);
  if (!car) {
    // Limit compression when the cutting edge is already against the ground.
    const clearance = 0.017 + 0.9 * raise;
    const drop = 1.4 * Math.abs(chassis.rotation.z) - 2.8 * chassis.rotation.x;
    chassis.position.y = Math.max(chassis.position.y, drop - clearance);
  }
}

export function disposeVehicle(root) {
  const rig = rigs.get(root);
  if (!rig) return;
  rigs.delete(root);
  rig.bodywork.restore();
  for (const map of rig.maps) map.dispose();
  rig.material.dispose();
  rig.tracks?.dispose();
  const entry = templates.get(rig.kind);
  if (--entry.users === 0) {
    const geometries = new Set();
    entry.model.traverse(node => {
      if (node.isMesh) geometries.add(node.geometry);
    });
    for (const geometry of geometries) {
      disposeSections(geometry);
      geometry.dispose();
    }
    templates.delete(rig.kind);
    if (!templates.size) atlas = null;
  }
  root.removeFromParent();
}
