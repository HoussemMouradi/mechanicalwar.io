import * as THREE from 'three';
import { StaticBatch, beveledBoxGeo, boxGeo, planeGeo, trs } from './geometry.js';

// Vector lettering for the showroom, registration plates and cockpit displays.
function decal(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  draw(canvas.getContext('2d'));
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return new THREE.MeshBasicMaterial({ map });
}

function panel(ctx) {
  ctx.fillStyle = '#09131c'; ctx.fillRect(0, 0, 1024, 256);
  ctx.save();
  ctx.transform(1, 0, -0.21, 1, 46, 0);
  ctx.fillStyle = '#ffb511'; ctx.fillRect(0, 0, 447, 256);
  ctx.fillStyle = '#101822'; ctx.font = '1000 178px Arial'; ctx.fillText('206+', 18, 194);
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = ['#fa6621', '#ef3426', '#8e2930'][i]; ctx.fillRect(449 + i * 19, 0, 16, 256);
  }
  ctx.restore();
  ctx.fillStyle = '#ffb511'; ctx.font = 'bold 36px monospace'; ctx.fillText('P E U G E O T', 552, 68);
  ctx.fillStyle = 'white'; ctx.font = 'italic 1000 66px Arial'; ctx.fillText('OVERDRIVE', 546, 150);
  for (let i = 0; i < 22; i++) {
    ctx.fillStyle = i < 16 ? '#55f4f2' : '#f76630'; ctx.fillRect(552 + i * 20, 184, 16, 14);
  }
}

let badge;
export const overdrive = () => badge ||= decal(1024, 256, panel);
let car;

// The nose faces +Z. One shared, clear-coated shell serves the garage,
// the little dashboard model, the floating prize and the flying car.
function coachwork() {
  const b = new StaticBatch(), root = new THREE.Group();
  const finish = (color, roughness, metalness) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const paint = new THREE.MeshPhysicalMaterial({ color: 0xff9b09, roughness: 0.26, metalness: 0.46, clearcoat: 1, clearcoatRoughness: 0.095 });
  const glass = finish(0x102336, 0.1, 0.72), seal = finish(0x0b1118, 0.54, 0.12);
  const alloy = finish(0xc9d2db, 0.22, 0.91), tire = finish(0x121418, 0.84, 0);
  const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.76, 2.15, 2.31) });
  const red = new THREE.MeshStandardMaterial({ color: 0xc50210, emissive: 0xc00400, emissiveIntensity: 1.65, roughness: 0.23 });
  const add = (geo, mat, ...pose) => b.add(geo, mat, trs(...pose));
  const box = (mat, w, h, d, ...pose) => add(beveledBoxGeo(w, h, d, 0.014), mat, ...pose);
  const curve = (mat, points, r, segments = 10) => add(new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p))), segments, r, 6), mat, 0, 0, 0);
  // Sections run from the hatch to the front bumper. Fit the bottom edge
  // around the tyres and progressively ease the flare into the belt line.
  const axles = [-1.235, 1.205];
  function shell(mat, rows, arches = false) {
    const pos = [], ix = [], n = arches ? 176 : 80;
    for (const [y, w, rear, front, round, flare = 0] of rows) {
      for (let j = 0; j < n; j++) {
        const a = (j / n) * 2 * Math.PI, u = Math.sin(a), v = Math.cos(a);
        // Project radial samples onto the superellipse. The power form alone
        // leaves almost no points along the sill between the wheel arches.
        const power = 2 / round;
        const radius = (Math.abs(u) ** power + Math.abs(v) ** power) ** (-1 / power);
        const z = (front + rear) / 2 + (front - rear) * 0.5 * v * radius;
        const delta = Math.min(...axles.map(c => Math.abs(z - c)));
        const arch = arches && delta < 0.354 ? Math.sqrt(0.354 ** 2 - delta ** 2) + 0.123 : 0;
        const x = (w + 0.044 * flare * Math.max(0, 1 - delta / 0.56)) * u * radius;
        pos.push(x, y + arch * flare, z);
      }
    }
    const last = pos.length / 3 - n;
    for (let i = 0; i < last; i++) {
      const j = (i + 1) % n ? i + 1 : i + 1 - n;
      ix.push(i, j, i + n, i + n, j, j + n);
    }
    for (let i = 1; i < n - 1; i++) ix.push(0, i + 1, i, last, last + i, last + i + 1);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(ix); geo.computeVertexNormals();
    add(geo, mat, 0, 0, 0);
  }
  const panels = [
    [0.166, 0.76, -1.86, 1.83, 0.22, 1], [0.202, 0.805, -1.915, 1.89, 0.215, 1],
    [0.255, 0.816, -1.95, 1.93, 0.22, 0.94], [0.47, 0.835, -1.962, 1.955, 0.222, 0.53],
    [0.62, 0.842, -1.942, 1.929, 0.22, 0.26], [0.735, 0.837, -1.903, 1.81, 0.23, 0.09],
    [0.83, 0.825, -1.875, 1.51, 0.25], [0.915, 0.791, -1.845, 1.13, 0.275],
    [0.945, 0.765, -1.8, 0.983, 0.29],
  ];
  shell(paint, panels, true);
  shell(glass, [[0.915, 0.792, -1.843, 1.135, 0.275], [1.035, 0.764, -1.794, 0.897, 0.27],
    [1.288, 0.701, -1.626, 0.449, 0.3], [1.391, 0.658, -1.535, 0.217, 0.32]]);
  shell(paint, [[1.373, 0.672, -1.571, 0.26, 0.325], [1.416, 0.649, -1.529, 0.19, 0.35],
    [1.448, 0.576, -1.448, 0.05, 0.39], [1.462, 0.435, -1.32, -0.185, 0.49]]);
  box(seal, 1.44, 0.175, 3.48, 0, 0.271, 0);
  // Project lamp lenses and bonnet seams onto the curved nose. Each cross
  // section has its own width and radius of curvature.
  function nose(x, y, depth = 0) {
    const j = panels.findIndex(row => row[0] >= y);
    const at = ([, w, rear, front, round]) => {
      const n = 2 / round;
      const t = Math.max(0, 1 - (x / w) ** n) ** (1 / n);
      return (front + rear + (front - rear) * t) * 0.5;
    };
    const lo = panels[j - 1], hi = panels[j];
    return [x, y, THREE.MathUtils.lerp(at(lo), at(hi), (y - lo[0]) / (hi[0] - lo[0])) + depth];
  }
  for (const s of [-1, 1]) {
    const line = (mat, pts, r) => curve(mat, pts.map(([x, y, z]) => [s * x, y, z]), r);
    line(paint, [[0.731, 0.91, 0.825], [0.674, 1.16, 0.466], [0.6, 1.377, 0.077], [0.58, 1.401, -0.32]], 0.037);
    line(paint, [[0.724, 0.924, -1.458], [0.668, 1.178, -1.369], [0.574, 1.391, -1.264]], 0.096);
    line(alloy, [[0.745, 0.967, -1.485], [0.792, 0.924, -0.8], [0.792, 0.917, 0.22], [0.748, 0.916, 0.796]], 0.011);
    box(seal, 0.028, 0.494, 0.113, s * 0.743, 1.144, -0.321, -0.11, 0, s * 0.265);
    box(seal, 0.14, 0.048, 0.093, s * 0.814, 0.988, 0.628);
    box(paint, 0.171, 0.1, 0.123, s * 0.91, 1.021, 0.646, 0, s * 0.22);
    box(alloy, 0.146, 0.074, 0.009, s * 0.91, 1.02, 0.583, 0, s * 0.22);
    for (const z of [-0.28, 0.716]) line(seal, [[0.784, 0.924, z], [0.832, 0.789, z + 0.036], [0.84, 0.54, z + 0.04], [0.816, 0.254, z + 0.033]], 0.004);
    line(seal, [[0.78, 0.94, -1.273], [0.822, 0.795, -1.218], [0.843, 0.675, -1.01], [0.825, 0.26, -0.815]], 0.005);
    for (const z of [-1.057, -0.129]) box(seal, 0.024, 0.029, 0.148, s * 0.834, 0.779, z);
    box(seal, 0.024, 0.054, 1.822, s * 0.839, 0.542, -0.012);
    box(seal, 0.027, 0.036, 1.69, s * 0.81, 0.218, 0);
    // Swept lamps wrap onto the bonnet. The red clusters climb the hatch.
    const levels = [[0.238, 0.645, 0.659], [0.314, 0.603, 0.695], [0.446, 0.586, 0.731],
      [0.574, 0.593, 0.772], [0.655, 0.632, 0.795], [0.716, 0.699, 0.819], [0.752, 0.803, 0.828]];
    const upper = levels.map(([x, , high]) => nose(x, high, 0.019));
    const lower = levels.map(([x, low]) => nose(x, low, 0.019));
    line(seal, upper, 0.014); line(seal, lower, 0.016);
    const lens = [], indices = [];
    for (const [i, [x, low, high]] of levels.entries()) {
      for (let k = 0; k <= 6; k++) {
        const [px, y, z] = nose(x, THREE.MathUtils.lerp(low, high, k / 6), 0.018 + 0.026 * Math.sin(Math.PI * k / 6));
        lens.push(s * px, y, z);
        if (!i || !k) continue;
        const a = i * 7 + k;
        indices.push(...(s > 0 ? [a - 8, a - 1, a, a, a - 7, a - 8] : [a - 8, a - 7, a, a, a - 1, a - 8]));
      }
    }
    const lensGeo = new THREE.BufferGeometry();
    lensGeo.setAttribute('position', new THREE.Float32BufferAttribute(lens, 3));
    lensGeo.setIndex(indices); lensGeo.computeVertexNormals();
    add(lensGeo, alloy, 0, 0, 0);
    for (const [x, y, r] of [[0.409, 0.655, 0.052], [0.566, 0.671, 0.064]]) {
      const [, , z] = nose(x, y, 0.045);
      add(new THREE.TorusGeometry(r, 0.012, 6, 24), seal, s * x, y, z, -0.75, s * 0.32);
      add(new THREE.SphereGeometry(r, 16, 8), lamp, s * x, y, z, -0.75, s * 0.32, 0, [0.82, 1, 0.64]);
    }
    line(lamp, levels.slice(1, 6).map(([x, low]) => nose(x, low + 0.013, 0.039)), 0.009);
    line(seal, [nose(0.237, 0.662, 0.01), nose(0.419, 0.741, 0.006), nose(0.62, 0.86, 0.01),
      [0.67, 0.931, 1.08]], 0.005);
    add(new THREE.SphereGeometry(0.112, 16, 12), seal, s * 0.657, 0.387, 1.871, 0, s * 0.55, 0, [1.32, 0.88, 0.55]);
    add(new THREE.TorusGeometry(0.062, 0.012, 6, 24), alloy, s * 0.683, 0.387, 1.927, 0, s * 0.55);
    add(new THREE.SphereGeometry(0.054, 16, 8), lamp, s * 0.683, 0.387, 1.93, 0, s * 0.55, 0, [1, 1, 0.49]);
    line(red, [[0.489, 0.763, -1.894], [0.665, 0.79, -1.837], [0.731, 0.858, -1.741], [0.724, 0.976, -1.628]], 0.076);
    line(lamp, [[0.505, 0.75, -1.969], [0.631, 0.765, -1.94], [0.692, 0.788, -1.905]], 0.013);
    for (const z of axles) {
      const hub = (mat, r, x, d) => add(new THREE.CylinderGeometry(r, r, d, 32), mat, x * s, 0.308, z, 0, 0, Math.PI / 2);
      hub(seal, 0.35, 0.71, 0.154);
      hub(tire, 0.308, 0.747, 0.201);
      hub(seal, 0.214, 0.85, 0.012);
      hub(alloy, 0.053, 0.863, 0.033);
      add(new THREE.TorusGeometry(0.214, 0.012, 6, 36), alloy, s * 0.851, 0.308, z, 0, Math.PI / 2);
      for (let j = 0; j < 10; j++) {
        const a = j * Math.PI / 5 + (j % 2 ? 0.17 : -0.17);
        add(boxGeo(0.023, 0.177, 0.026), alloy, s * 0.863, 0.308 + Math.cos(a) * 0.129, z + Math.sin(a) * 0.129, a + 0.095);
      }
    }
  }
  shell(seal, [[0.266, 0.344, 1.74, 1.959, 0.45], [0.288, 0.415, 1.74, 1.977, 0.44],
    [0.352, 0.48, 1.72, 1.987, 0.4], [0.528, 0.556, 1.72, 1.985, 0.4],
    [0.562, 0.534, 1.72, 1.976, 0.43], [0.565, 0.453, 1.72, 1.961, 0.45]]);
  for (let i = 0; i < 6; i++) {
    const x = 0.372 + i * 0.024, y = 0.306 + i * 0.046;
    curve(alloy, [[-x, y, 1.966], [0, y, 2.005], [x, y, 1.966]], 0.007);
  }
  box(seal, 0.525, 0.14, 0.04, 0, 0.449, 1.993);
  box(seal, 0.143, 0.097, 0.105, 0, 0.676, 1.866, -0.54);
  curve(alloy, [[-0.051, 0.721, 1.913], [-0.047, 0.659, 1.941], [0, 0.629, 1.949],
    [0.047, 0.659, 1.941], [0.051, 0.721, 1.913]], 0.009);
  box(alloy, 0.039, 0.057, 0.024, 0, 0.685, 1.939, -0.54);
  box(seal, 1.46, 0.103, 0.09, 0, 0.292, -1.91);
  box(seal, 1.42, 0.047, 0.091, 0, 0.598, -1.91);
  box(alloy, 0.079, 0.095, 0.042, 0, 0.831, -1.877);
  box(paint, 1.24, 0.041, 0.19, 0, 1.389, -1.551);
  box(red, 0.507, 0.021, 0.013, 0, 1.379, -1.651);
  curve(seal, [[0, 0.968, -1.86], [0.17, 1.03, -1.805], [0.43, 1.08, -1.745]], 0.014);
  curve(seal, [[0, 1.44, -1.14], [0, 1.58, -1.3], [0, 1.68, -1.43]], 0.009);
  const plate = decal(512, 128, ctx => {
    ctx.fillStyle = '#fff6db'; ctx.fillRect(0, 0, 512, 128);
    ctx.fillStyle = '#1f4daf'; ctx.fillRect(0, 0, 46, 128);
    ctx.fillStyle = '#070d14'; ctx.font = 'bold 92px monospace'; ctx.fillText('MW 206+', 79, 97);
  });
  for (const s of [-1, 1]) add(planeGeo(0.483, 0.121), plate, 0, s > 0 ? 0.449 : 0.466, s > 0 ? 2.017 : -1.981, 0, s > 0 ? 0 : Math.PI);
  b.build(root);
  return root;
}

export function hatchback(scale = 1) {
  car ||= coachwork();
  const copy = car.clone();
  copy.scale.setScalar(scale);
  return copy;
}
