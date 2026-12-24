import * as THREE from 'three';
import { glovedHand, attachSleeves } from './gloves.js';
import { PROPS } from './config.js';
import { workstation, compactDisc, leafFinish } from './studio.js';
import { materials } from './textures.js';
import { StaticBatch, beveledBoxGeo, distantPickup } from './geometry.js';

export const GRAVITY = 20;

const matCache = new Map();
function pm(key, params) {
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial(params));
  return matCache.get(key);
}

function part(group, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = true;
  m.receiveShadow = true;
  group.add(m);
  return m;
}

// Build each distinct finish once. Every prop still has independent transforms,
// while repeated desk clusters and held copies share the same GPU buffers.
const templates = new Map();
const finishes = { desk: 2, succulent: 3, keyboard: 4, mug: 4, laptop: 6, monitor: 6, chair: 2, plant: 3 };
const batched = new WeakSet();
export function buildPropMesh(type, variant = 0) {
  const finish = variant % (finishes[type] || 1);
  const key = type + ':' + finish;
  if (!templates.has(key)) templates.set(key, compactProp(model(type, finish)));
  const instance = templates.get(key).clone();
  instance.userData.variant = finish;
  instance.userData.propType = type;
  batched.add(instance);
  return instance;
}

function lathe(profile, segments = 18) {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments);
}

// Each ring specifies height, half-width, half-depth and sweep. Flatten the
// circular profile into soft rectangular sections, rolling the edges forward.
function cushion(rings, wrap) {
  const count = 28;
  const geo = lathe(rings.map(([y]) => [1, y]), count);
  const { position, normal, uv } = geo.attributes;
  const curve = v => Math.sign(v) * Math.abs(v) ** 0.56;
  for (let i = 0; i <= count; i++) {
    const a = 2 * Math.PI * i / count;
    const x = curve(Math.sin(a)), z = curve(Math.cos(a));
    rings.forEach(([y, w, d, offset], j) => {
      const k = i * rings.length + j;
      position.setXYZ(k, x * w, y, z * d + offset + (w ? wrap * x * x : 0));
      if (wrap) uv.setXY(k, i / count * 2, y * 1.5 + z * d);
      else uv.setXY(k, x * w / 0.8, z * d / 0.8 + y * 0.1);
    });
  }
  geo.computeVertexNormals();
  // Join the lighting normals across the UV cut.
  const v = new THREE.Vector3();
  for (let j = 0; j < rings.length; j++) {
    const last = j + count * rings.length;
    v.fromBufferAttribute(normal, j).add(new THREE.Vector3().fromBufferAttribute(normal, last)).normalize();
    normal.setXYZ(j, v.x, v.y, v.z);
    normal.setXYZ(last, v.x, v.y, v.z);
  }
  return geo;
}

function officeChair(g, M, variant) {
  const seat = variant ? M.fabricBlue : M.fabricOrange;
  const shell = M.blackPlastic;
  // In the office the unrotated chairs sit on the north side, facing +Z.
  part(g, cushion([
    [-0.068, 0, 0, 0], [-0.064, 0.207, 0.181, 0], [-0.047, 0.242, 0.229, 0],
    [-0.012, 0.248, 0.236, 0], [0.012, 0.221, 0.211, 0], [0.017, 0, 0, 0],
  ], 0), seat);
  part(g, cushion([
    [0.045, 0, 0, -0.211], [0.048, 0.142, 0.026, -0.211],
    [0.083, 0.195, 0.035, -0.207], [0.159, 0.211, 0.044, -0.19],
    [0.313, 0.204, 0.031, -0.224], [0.442, 0.226, 0.034, -0.259],
    [0.49, 0.198, 0.027, -0.268], [0.501, 0.142, 0.019, -0.27],
    [0.503, 0, 0, -0.27],
  ], 0.041), seat);

  // Swept aluminium yoke, adjustable lumbar pad and upholstered headrest.
  const spar = (mat, points, radius) => part(g, new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p))), 10, radius, 6), mat);
  for (const s of [-1, 1]) {
    spar(shell, [[s * 0.026, -0.07, -0.18], [s * 0.08, 0.06, -0.253],
      [s * 0.16, 0.168, -0.234], [s * 0.179, 0.34, -0.252], [s * 0.175, 0.462, -0.281]], 0.018);
    spar(M.metal, [[s * 0.051, 0.043, -0.245], [s * 0.143, 0.155, -0.248],
      [s * 0.162, 0.28, -0.265], [s * 0.176, 0.45, -0.294]], 0.006);
    part(g, beveledBoxGeo(0.018, 0.119, 0.026), M.metal, s * 0.077, 0.495, -0.276, -0.19);
    part(g, beveledBoxGeo(0.069, 0.014, 0.225, 0.005), seat, s * 0.265, 0.162, -0.006);
    part(g, new THREE.CylinderGeometry(0.016, 0.016, 0.029, 12), M.metal, s * 0.265, -0.046, -0.019, 0, 0, Math.PI / 2);
  }
  part(g, beveledBoxGeo(0.295, 0.115, 0.065, 0.028), shell, 0, 0.56, -0.269, -0.12);
  part(g, beveledBoxGeo(0.277, 0.107, 0.066, 0.028), seat, 0, 0.558, -0.246, -0.12);
  part(g, beveledBoxGeo(0.16, 0.04, 0.035), shell, 0, 0.477, -0.298);
  for (const x of [-0.038, 0, 0.038]) part(g, new THREE.BoxGeometry(0.016, 0.024, 0.004),
    variant ? M.blueTrim : M.orangeTrim, x, 0.477, -0.317, 0, 0, -0.37);
  for (let i = 0; i < 5; i++) part(g, beveledBoxGeo(0.254, 0.012, 0.023, 0.005),
    shell, 0, 0.116 + i * 0.019, -0.245);
  part(g, beveledBoxGeo(0.3, 0.04, 0.32, 0.009), shell, 0, -0.077, -0.037);
  part(g, beveledBoxGeo(0.073, 0.288, 0.042), shell, 0, 0.05, -0.224, -0.1);
  part(g, beveledBoxGeo(0.265, 0.057, 0.024), shell, 0, 0.159, -0.236);
  for (const s of [-1, 1]) {
    part(g, new THREE.BoxGeometry(0.126, 0.028, 0.049), shell, s * 0.205, -0.077, -0.023);
    part(g, new THREE.BoxGeometry(0.026, 0.23, 0.049), shell, s * 0.265, 0.027, -0.012, 0.1);
    part(g, beveledBoxGeo(0.063, 0.036, 0.253), shell, s * 0.265, 0.145, -0.006);
  }
  part(g, new THREE.CylinderGeometry(0.024, 0.024, 0.164, 10), M.chrome, 0, -0.166);
  part(g, new THREE.CylinderGeometry(0.034, 0.046, 0.164, 10), shell, 0, -0.296);
  for (let i = 0; i < 5; i++) {
    const a = 2 * Math.PI * i / 5;
    const x = Math.cos(a), z = Math.sin(a);
    part(g, new THREE.BoxGeometry(0.295, 0.032, 0.042), shell, x * 0.135, -0.37, z * 0.135, 0, -a, -0.26);
    part(g, new THREE.BoxGeometry(0.032, 0.061, 0.033), shell, x * 0.268, -0.427, z * 0.268);
    for (const s of [-1, 1]) {
      part(g, new THREE.CylinderGeometry(0.036, 0.036, 0.019, 12), shell,
        x * 0.268 - s * z * 0.02, -0.464, z * 0.268 + s * x * 0.02, Math.PI / 2, -a);
    }
  }
}

// Raised key rows retain a side silhouette. Bake individual keycaps, legends
// and contact shadows into a texture instead of adding 100 meshes per desk.
function keycaps(light, phone = false) {
  const id = phone ? 'dial' : light ? 'ivory' : 'graphite';
  if (matCache.has(id)) return matCache.get(id);
  const canvas = document.createElement('canvas');
  canvas.width = phone ? 144 : 768;
  canvas.height = phone ? 192 : 240;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#111419';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const rows = phone ? ['123', '456', '789', '*0#'] : [
    '`1234567890-=←  /*-', ' QWERTYUIOP[]   789', ' ASDFGHJKL;\'    456',
    '  ZXCVBNM,./ ↑  123', '            ←↓→ 0. ',
  ];
  const dx = canvas.width / (phone ? 3 : 19), dy = canvas.height / rows.length;
  const keyFace = (x, y, w, h, radius) => {
    if (!ctx.roundRect) return ctx.fillRect(x, y, w, h);
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
  };
  ctx.font = 'bold 16px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  rows.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) {
      const x = dx * i, y = dy * j;
      const space = !phone && j === 4 && i === 3;
      const w = dx * (space ? 6 : 1);
      if (!phone && i === 15) continue;
      ctx.fillStyle = light ? '#757d85' : '#26292d';
      keyFace(x + 1, y + 2, w - 3, dy - 4, 5);
      ctx.fillStyle = !phone && !i && !j ? '#d97134' : light ? '#d1d4cf' : '#444951';
      keyFace(x + 3, y + 2, w - 7, dy - 11, 4);
      ctx.fillStyle = light ? '#171c20' : '#d9dddf';
      ctx.fillText(row[i], x + dx / 2, y + dy * 0.41);
      if (space) i += 5;
    }
  });
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = Math.min(materials().fabric.map.anisotropy, 4);
  return pm(id, { map, roughness: 0.67 });
}

function deviceLabel(kind) {
  if (matCache.has(kind)) return matCache.get(kind);
  const decal = kind === 'facilities';
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = decal ? 192 : 96;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = decal ? '#e1ded2' : '#132f38';
  ctx.fillRect(0, 0, 192, canvas.height);
  ctx.fillStyle = decal ? '#a4312b' : '#4b8386';
  ctx.fillRect(0, 0, 192, 30);
  ctx.font = 'bold 16px sans-serif';
  ctx.fillStyle = '#f4f4ef';
  ctx.fillText(decal ? 'MW   FACILITIES' : kind === 'call' ? 'EXT   0412' : 'COPY    /    A4', 12, 21);
  ctx.font = 'bold 26px monospace';
  ctx.fillStyle = decal ? '#24282c' : '#d4efde';
  ctx.fillText(decal ? 'FW-0418' : kind === 'call' ? '14:21' : 'Ready', 12, 70);
  if (decal) {
    for (let i = 0; i < 6; i++) ctx.fillRect(12, 82 + i * 9, 163 - (i % 3) * 9, 3);
    for (let i = 0; i < 33; i++) ctx.fillRect(12 + i * 5, 146, 1 + (i * 7 % 4), 32);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return pm(kind, { map, roughness: decal ? 0.56 : 0.31 });
}

function foliage(g, M, variant) {
  const y = -PROPS.plant.half[1];
  const glaze = pm('glaze' + variant, { color: [0xe3d3b9, 0x385063, 0xa96441][variant], roughness: 0.29 });
  part(g, lathe([[0, 0], [0.127, 0], [0.13, 0.008], [0.133, 0.028], [0.163, 0.289]], 48), glaze, 0, y);
  part(g, lathe([[0.163, 0.289], [0.17, 0.296], [0.17, 0.317], [0.167, 0.32],
    [0.153, 0.32], [0.15, 0.281]], 48), M.plantPot, 0, y);
  const soil = pm('soil', { color: 0x31271f, roughness: 1 });
  part(g, new THREE.CircleGeometry(0.156, 48), soil, 0, y + 0.297, 0, -Math.PI / 2);
  const stone = pm('soilStone', { color: 0x76604d, roughness: 0.91 });
  const pebble = new THREE.IcosahedronGeometry(1, 0);
  for (let i = 0; i < 46; i++) {
    const a = i * 2.4, r = Math.sqrt(i / 46) * 0.145;
    part(g, pebble, i % 4 ? soil : stone, r * Math.cos(a), y + 0.297, r * Math.sin(a), 0, a)
      .scale.set(0.009 + 0.004 * Math.cos(a), 0.006, 0.014);
  }
  for (const [h, r] of [[0.04, 0.135], [0.055, 0.137], [0.275, 0.162]]) {
    part(g, new THREE.TorusGeometry(r, 0.0025, 6, 48), M.metal, 0, y + h, 0, Math.PI / 2);
  }
  // Alternate tall centre leaves with outward, drooping fronds. Each strip
  // has a raised, twisting midrib and a pointed silhouette from both sides.
  for (let i = 0; i < 15; i++) {
    const a = i * 2.4 + variant;
    const height = 0.25 + i * 0.017 + 0.03 * Math.sin(a);
    const reach = 0.226 - 0.012 * i + 0.019 * Math.cos(a);
    const geo = new THREE.PlaneGeometry(1, 1, 2, 7);
    const pos = geo.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      const u = pos.getX(k) * 2, t = pos.getY(k) + 0.5;
      const blade = Math.sin(Math.PI * t) ** 0.82;
      const twist = u * (variant === 1 ? 0.043 : 0.066) * blade;
      pos.setXYZ(k, twist * Math.cos(t + a * 0.2),
        t * height + reach * Math.sin(t * Math.PI) * 0.75,
        0.026 + reach * t * t + (1 - Math.abs(u)) * 0.018 * blade + twist * Math.sin(t + a * 0.2));
    }
    geo.computeVertexNormals();
    part(g, geo, leafFinish(i % 3 === 0), 0, y + 0.29, 0, 0, a);
  }
}

function model(type, variant) {
  const M = materials(), g = new THREE.Group();
  const box = (mat, w, h, d, x, y, z, bevel, rx = 0, rz = 0) =>
    part(g, bevel ? beveledBoxGeo(w, h, d, bevel) : new THREE.BoxGeometry(w, h, d), mat, x, y, z, rx, 0, rz);
  const black = M.blackPlastic;
  switch (type) {
    case 'desk': workstation(g, M, variant, part); break;
    case 'disc': compactDisc(g, M, part); break;
    case 'succulent':
      foliage(g, M, variant);
      g.scale.setScalar(0.43);
      break;
    case 'keyboard': {
      box(black, 0.46, 0.026, 0.16, 0, -0.012, 0, 0.005);
      for (let i = 0; i < 5; i++) {
        box(black, 0.438, 0.012, 0.026, 0, 0.007, (i - 2) * 0.028);
      }
      part(g, new THREE.PlaneGeometry(0.434, 0.138), keycaps(variant % 2), 0, 0.0132, 0, -Math.PI / 2);
      for (let j = 0; j < 3; j++) box(j === 0 ? M.lightPanel : M.metal, 0.008, 0.0016, 0.003, 0.18 + j * 0.014, 0.002, -0.074);
      box(variant % 2 ? M.orangeTrim : M.blueTrim, 0.433, 0.002, 0.002, 0, -0.006, 0.08);
      break;
    }
    case 'mug': {
      const porcelain = pm('mug' + variant, { color: [0xe8e4db, 0xb54e23, 0x265788, 0x356b60][variant], roughness: 0.22 });
      part(g, lathe([[0, -0.055], [0.034, -0.055], [0.039, -0.052], [0.042, -0.043],
        [0.045, 0.053], [0.043, 0.055], [0.041, 0.053], [0.039, 0.023]], 20), porcelain);
      part(g, new THREE.CircleGeometry(0.041, 20), pm('coffee', { color: 0x341e12, roughness: 0.1 }), 0, 0.038, 0, -Math.PI / 2);
      for (const h of [-0.037, -0.031]) part(g, new THREE.TorusGeometry(0.042, 0.0013, 5, 28), M.metal, 0, h, 0, Math.PI / 2);
      part(g, new THREE.CylinderGeometry(0.0441, 0.0435, 0.024, 24, 1, true, -1.02, 2.04), variant % 2 ? M.logoAuto : M.logoDjb, 0, 0.009);
      part(g, new THREE.TorusGeometry(0.03, 0.007, 7, 14, Math.PI), porcelain, 0.041, 0, 0, 0, 0, -Math.PI / 2);
      break;
    }
    case 'stapler': {
      box(black, 0.18, 0.021, 0.05, 0, -0.029, 0, 0.004);
      box(M.chrome, 0.15, 0.012, 0.031, 0, 0, 0, 0.002, 0, 0.12);
      box(M.red, 0.168, 0.023, 0.045, 0, 0.015, 0, 0.005, 0, 0.12);
      box(black, 0.03, 0.028, 0.039, -0.066, -0.009, 0, 0.004);
      break;
    }
    case 'phone': {
      box(black, 0.216, 0.035, 0.186, 0, -0.017, 0, 0.008, 0.143);
      box(black, 0.042, 0.025, 0.155, -0.069, 0.03, 0, 0.006, 0.14);
      for (const s of [-1, 1]) box(black, 0.052, 0.042, 0.048, -0.069, 0.02 - s * 0.009, s * 0.063, 0.008, 0.14);
      part(g, new THREE.PlaneGeometry(0.119, 0.052), deviceLabel('call'), 0.031, 0.009, -0.054, -Math.PI / 2 + 0.143);
      part(g, new THREE.PlaneGeometry(0.077, 0.097), keycaps(false, true), 0.031, -0.003, 0.031, -Math.PI / 2 + 0.143);
      break;
    }
    case 'laptop': {
      box(M.metal, 0.34, 0.017, 0.24, 0, -0.016, 0.018, 0.004);
      box(M.greyPlastic, 0.108, 0.002, 0.058, 0, -0.007, 0.099, 0.0006);
      part(g, new THREE.PlaneGeometry(0.312, 0.131), keycaps(false), 0, -0.0069, -0.006, -Math.PI / 2);
      for (const x of [-0.12, 0.12]) part(g, new THREE.CylinderGeometry(0.006, 0.006, 0.063, 10), M.chrome, x, -0.006, -0.094, 0, 0, Math.PI / 2);
      box(M.lightPanel, 0.012, 0.0018, 0.001, 0.136, -0.015, 0.138);
      // Rotate the lid upwards around its rear hinge, display toward +Z.
      const lid = new THREE.Group();
      lid.position.set(0, -0.006, -0.095);
      lid.rotation.x = 1.32;
      part(lid, beveledBoxGeo(0.34, 0.012, 0.22, 0.002), black, 0, 0, -0.11);
      part(lid, new THREE.PlaneGeometry(0.321, 0.191), M.screens[variant], 0, 0.0065, -0.114, -Math.PI / 2);
      g.add(lid);
      break;
    }
    case 'monitor': {
      box(black, 0.584, 0.347, 0.022, 0, 0.062, 0, 0.004);
      box(black, 0.341, 0.201, 0.024, 0, 0.045, -0.019, 0.005);
      part(g, new THREE.PlaneGeometry(0.57, 0.321), M.screens[variant], 0, 0.067, 0.0114);
      box(M.darkMetal, 0.062, 0.29, 0.033, 0, -0.086, -0.045, 0.004);
      box(M.darkMetal, 0.23, 0.014, 0.167, 0, -0.233, 0, 0.003);
      box(M.metal, 0.572, 0.005, 0.003, 0, -0.11, 0.0115);
      box(M.lightPanel, 0.008, 0.0026, 0.002, 0.253, -0.102, 0.0115);
      box(black, 0.044, 0.017, 0.023, 0, 0.24, 0, 0.004);
      part(g, new THREE.CylinderGeometry(0.005, 0.005, 0.004, 12), M.chrome, 0, 0.24, 0.012, Math.PI / 2);
      part(g, new THREE.PlaneGeometry(0.069, 0.017), variant % 2 ? M.logoAuto : M.logoDjb, 0, -0.101, 0.0119);
      for (const x of [-0.105, 0.105]) part(g, new THREE.PlaneGeometry(0.076, 0.127), M.vent, x, 0.04, -0.0312, 0, Math.PI);
      part(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.08, -0.036, -0.02), new THREE.Vector3(0.065, -0.17, -0.055),
        new THREE.Vector3(0.005, -0.19, -0.047)]), 9, 0.003, 5), black);
      break;
    }
    case 'extinguisher': {
      const red = pm('extRed', { color: 0xb31a12, roughness: 0.34, metalness: 0.25 });
      part(g, lathe([[0, -0.326], [0.074, -0.326], [0.085, -0.304], [0.085, 0.19],
        [0.079, 0.219], [0.062, 0.242], [0.034, 0.258], [0.025, 0.258]]), red);
      part(g, new THREE.CylinderGeometry(0.086, 0.086, 0.136, 12, 1, true, -0.77, 1.54), deviceLabel('facilities'), 0, 0.056);
      part(g, new THREE.CylinderGeometry(0.026, 0.03, 0.055, 10), M.chrome, 0, 0.281);
      part(g, new THREE.CylinderGeometry(0.084, 0.084, 0.028, 16), black, 0, -0.316);
      box(M.darkMetal, 0.125, 0.017, 0.03, 0.038, 0.309, 0, 0.004, 0, 0.12);
      const hose = new THREE.CatmullRomCurve3([[0, 0.29], [-0.074, 0.291], [-0.11, 0.189], [-0.095, -0.092]].map(([x, y]) => new THREE.Vector3(x, y, 0)));
      part(g, new THREE.TubeGeometry(hose, 10, 0.011, 7), black);
      break;
    }
    case 'plant': foliage(g, M, variant); break;
    case 'bin': {
      const bin = pm('bin', { color: 0x3f4650, roughness: 0.5, metalness: 0.6, side: THREE.DoubleSide });
      part(g, lathe([[0, -0.2], [0.131, -0.2], [0.14, -0.189], [0.167, 0.181],
        [0.171, 0.185], [0.171, 0.198], [0.165, 0.2], [0.163, 0.181]]), bin);
      for (let i = 0; i < 3; i++) part(g, new THREE.DodecahedronGeometry(0.069), M.whitePlastic,
        Math.cos(i * 2) * 0.081, 0.129 - i * 0.017, Math.sin(i * 2) * 0.081, i, i * 2);
      break;
    }
    case 'chair': officeChair(g, M, variant); break;
    case 'printer': {
      box(M.whitePlastic, 0.58, 0.29, 0.48, 0, -0.055, 0, 0.013);
      box(M.greyPlastic, 0.58, 0.08, 0.48, 0, 0.134, 0, 0.013);
      box(black, 0.54, 0.009, 0.453, 0, 0.092, 0);
      box(black, 0.36, 0.1, 0.016, -0.056, 0.022, 0.239, 0.003);
      box(M.greyPlastic, 0.34, 0.014, 0.043, -0.056, -0.02, 0.257, 0.003);
      box(M.whitePlastic, 0.4, 0.01, 0.2, 0, 0.179, -0.08);
      box(M.greyPlastic, 0.55, 0.078, 0.014, 0, -0.139, 0.243, 0.005);
      box(black, 0.163, 0.018, 0.016, 0, -0.12, 0.25, 0.004);
      part(g, new THREE.PlaneGeometry(0.191, 0.112), M.blueprint, -0.046, -0.011, 0.256, -Math.PI / 2);
      for (let i = 0; i < 4; i++) box(i ? black : M.lightPanel, 0.013, 0.011, 0.005, 0.147 + i * 0.023, 0.089, 0.241);
      part(g, new THREE.PlaneGeometry(0.1, 0.05), deviceLabel('printer'), 0.18, 0.134, 0.241);
      break;
    }
  }
  return g;
}

// Object-local contact points are shared by both the first-person gloves
// and the remote rig. Wide items are held at their near edge, small ones
// in the right hand, so the center of the screen stays usable.
const carry = {
  // camera-space center, pitch, yaw, right grip, optional left grip
  desk: [[0, -0.544, -1.535], 0.19, -0.05, [0.255, 0.348, 0.376], [-0.255, 0.348, 0.376]],
  chair: [[0.195, -0.28, -1.05], 0.15, -1.22, [0.263, 0.134, 0.035], [-0.263, 0.134, 0.035]],
  plant: [[0.283, -0.092, -0.947], 0.2, -0.23, [0.148, -0.236, 0.013], [-0.148, -0.236, 0.013]],
  succulent: [[0.17, -0.081, -0.499], 0.19, 0, [0.062, -0.111, 0]],
  disc: [[0.126, -0.081, -0.374], 0.64, -0.13, [0.053, 0, 0.006]],
  keyboard: [[0.012, -0.172, -0.551], 0.38, -0.119, [0.211, -0.012, 0.027], [-0.211, -0.012, 0.027]],
  laptop: [[0.092, -0.235, -0.637], 0.125, -0.26, [0.158, -0.022, 0.069], [-0.158, -0.022, 0.069]],
  monitor: [[0.125, -0.296, -0.827], -0.11, -0.27, [0.281, -0.067, 0], [-0.281, -0.067, 0]],
  printer: [[0.012, -0.254, -0.933], 0.09, -0.22, [0.278, -0.028, 0.171], [-0.278, -0.028, 0.171]],
  mug: [[0.144, -0.112, -0.376], 0.13, -0.38, [0.044, 0, 0.012]],
  bin: [[0.026, -0.268, -0.76], 0.33, -0.23, [0.153, 0.083, 0.021], [-0.153, 0.083, 0.021]],
  extinguisher: [[0.171, -0.195, -0.695], 0.15, -0.54, [0.067, -0.011, 0], [-0.061, 0.125, 0.011]],
  phone: [[0.11, -0.124, -0.462], 0.35, -0.29, [0.088, -0.021, 0.035], [-0.094, -0.021, 0.035]],
  stapler: [[0.125, -0.104, -0.383], 0.27, 0.35, [0.033, -0.006, 0]],
};

export function carryPoints(type) {
  const [, , , right, left] = carry[type];
  return { right, left };
}

export function carryView(type, variant, sleeve) {
  const vm = new THREE.Group(), item = buildPropMesh(type, variant);
  const [offset, pitch, yaw, right, left] = carry[type];
  item.rotation.set(pitch, yaw, 0);
  vm.add(item);
  // Compress the view-only depth of oversized objects while keeping the
  // gloves life-size. Their geometry and impact volume in the room are unchanged.
  const scale = type === 'desk' ? 0.61 : PROPS[type].heavy || type === 'plant' ? 0.81 : 1;
  item.scale.setScalar(scale);
  vm.position.set(...offset).multiplyScalar(scale);
  vm.userData.base = vm.position.clone();
  vm.userData.weapon = item;
  const hands = [];
  for (const point of [right, left]) {
    if (!point) continue;
    const shaped = type === 'disc' || type === 'plant' || type === 'succulent';
    const hand = glovedHand(shaped ? type : 'support', !shaped, sleeve);
    const side = point === right ? 1 : -1;
    if (hand.userData.side !== side) hand.scale.x *= -1;
    hand.userData.side = side;
    hand.scale.divideScalar(scale);
    hand.position.set(...point);
    hand.rotation.x = shaped ? 0 : -pitch * 0.67;
    item.add(hand);
    hands.push(hand);
  }
  attachSleeves(vm, hands);
  return vm;
}

// Group the original model by breakable joints before its materials are
// merged. Templates share buffers with all later copies of the same finish.
const assemblies = new Map();
export function furniturePieces(type, variant) {
  if (type !== 'chair' && type !== 'desk') return [];
  const key = type + ':' + (variant % finishes[type]);
  if (!assemblies.has(key)) {
    const groups = new Map();
    const source = model(type, variant % finishes[type]);
    for (const child of [...source.children]) {
      const { x, y, z } = new THREE.Box3().setFromObject(child).getCenter(new THREE.Vector3());
      let joint;
      if (type === 'desk') {
        if (y > 0.42) joint = 'lamp';
        else if (y > 0.295 || Math.abs(x) < 0.35) joint = 'worktop';
        else if (Math.abs(x) > 0.69) joint = x < 0 ? 'left-leg' : 'right-leg';
        else joint = x < 0 ? 'drawers' : 'tower';
      } else {
        joint = y < -0.11 ? 'base' : z < -0.17 && y > 0 ? 'back' : 'seat';
      }
      if (!groups.has(joint)) groups.set(joint, new THREE.Group());
      groups.get(joint).add(child);
    }
    const pieces = [];
    for (const [name, group] of groups) {
      const mesh = compactProp(group);
      mesh.name = name;
      const box = new THREE.Box3().setFromObject(mesh, true);
      const center = box.getCenter(new THREE.Vector3());
      for (const child of mesh.children) child.position.sub(center);
      pieces.push({ mesh, center, size: box.getSize(new THREE.Vector3()) });
    }
    assemblies.set(key, pieces);
  }
  return assemblies.get(key);
}

// Merges a prop's parts into one mesh per material to keep draw calls low.
export function compactProp(group) {
  if (batched.has(group)) return group;
  const batch = new StaticBatch(), out = new THREE.Group();
  group.updateMatrixWorld(true);
  group.traverse(o => { if (o.isMesh) batch.add(o.geometry, o.material, o.matrixWorld); });
  for (const m of batch.build(out)) {
    m.matrixAutoUpdate = true;
    if (m.material.transparent) m.castShadow = false;
  }
  return out;
}

// Distant silhouettes use one vertex-coloured draw per finish. Keep the
// illuminated displays, upholstery and desk edges legible across the room.
const proxies = new Map();
function farProp(item) {
  const { propType: type, variant: v } = item.userData;
  const key = type + ':' + v;
  if (proxies.has(key)) return proxies.get(key);
  const g = new THREE.Group();
  const box = (color, w, h, d, x = 0, y = 0, z = 0) =>
    part(g, new THREE.BoxGeometry(w, h, d), pm('lod' + color, { color }), x, y, z);
  const black = 0x242b35, metal = 0x65727e;
  if (type === 'chair') {
    const fabric = v ? 0x435786 : 0x915e3a;
    box(fabric, 0.49, 0.08, 0.46, 0, -0.02);
    box(fabric, 0.424, 0.457, 0.076, 0, 0.262, -0.212).rotation.x = -0.14;
    box(black, 0.281, 0.119, 0.065, 0, 0.551, -0.267);
    box(black, 0.065, 0.394, 0.065, 0, -0.248);
    box(black, 0.51, 0.063, 0.059, 0, -0.451);
    box(black, 0.059, 0.063, 0.51, 0, -0.451);
    for (const x of [-0.26, 0.26]) box(black, 0.055, 0.042, 0.226, x, 0.141);
  } else if (type === 'desk') {
    box(v ? 0x694930 : 0xb99068, 1.59, 0.055, 0.794, 0, 0.347);
    box(black, 0.23, 0.49, 0.47, 0.545, -0.135, 0.041);
    box(v ? black : 0x8c939b, 0.313, 0.55, 0.55, -0.53, -0.06);
    for (const x of [-0.74, 0.74]) for (const z of [-0.24, 0.24]) box(black, 0.064, 0.7, 0.067, x, -0.02, z);
    box(black, 0.77, 0.007, 0.36, 0.061, 0.379, 0.184);
    box(metal, 0.026, 0.42, 0.021, -0.641, 0.577, -0.084).rotation.z = -0.37;
    box(v ? 0x347bd6 : 0xf37421, 0.14, 0.093, 0.126, -0.468, 0.837, -0.084);
    box(0xffecc9, 0.13, 0.026, 0.115, -0.468, 0.785, -0.084);
  } else if (type === 'monitor') {
    box(black, 0.584, 0.347, 0.026, 0, 0.062);
    box([0x647586, 0x384353, 0x233440, 0xb1babc, 0x7d8f9a, 0x414459][v], 0.57, 0.32, 0.003, 0, 0.067, 0.014);
    box(black, 0.061, 0.24, 0.036, 0, -0.115, -0.024);
    box(black, 0.224, 0.014, 0.16, 0, -0.232);
  } else if (type === 'plant' || type === 'succulent') {
    const k = type === 'plant' ? 1 : 0.43;
    part(g, new THREE.CylinderGeometry(0.165*k, 0.13*k, 0.317*k, 9), materials().greyPlastic, 0, -0.241*k);
    for (let j = 0; j < 5; j++) {
      const a = j * 2.4;
      part(g, new THREE.ConeGeometry(0.079*k, 0.449*k, 4), materials().leaf,
        0.086*k*Math.sin(a), 0.122*k, 0.086*k*Math.cos(a), 0.385*Math.cos(a), 0, -0.385*Math.sin(a));
    }
  } else {
    const [x, y, z] = PROPS[type].half;
    if (['mug', 'bin', 'extinguisher', 'disc'].includes(type)) {
      const color = { mug: v % 2 ? 0xb55327 : 0x34669a, bin: black, extinguisher: 0xb31a12, disc: 0xcecee3 }[type];
      part(g, new THREE.CylinderGeometry(x, x, y * 2, 16), pm('lod' + color, { color }));
    } else {
      box(type === 'printer' || (type === 'keyboard' && v % 2) ? 0xbcc4c5 : black, x*2, y*2, z*2);
      if (type === 'laptop') box(metal, x*2, 0.22, 0.009, 0, 0.115, -z).rotation.x = -0.15;
    }
  }
  const proxy = distantPickup(g, key);
  proxies.set(key, proxy);
  return proxy;
}

// Repeated desk items share one draw per finish, including in the depth and
// shadow passes. The simulation still owns one independent transform per item.
const contactPlane = new THREE.PlaneGeometry(1, 1), contact = new THREE.Object3D();
export class PropInstances extends THREE.Group {
  constructor() {
    super();
    this.batches = [];
    this.clip = new THREE.Matrix4();
    this.frustum = new THREE.Frustum();
    this.bounds = new THREE.Sphere();
  }

  reset() {
    for (const mesh of this.children) mesh.dispose(); // release instance buffers only
    this.clear();
    this.batches.length = 0;
    this.contacts = null;
  }

  rebuild(props) {
    this.reset();
    const groups = new Map();
    for (const { mesh } of props.values()) {
      // compactProp bakes all local offsets into its template's geometry.
      const key = mesh.children[0].geometry;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(mesh);
    }
    for (const items of groups.values()) {
      const parts = items[0].children.map(part => {
        const mesh = new THREE.InstancedMesh(part.geometry, part.material, items.length);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.castShadow = part.castShadow;
        mesh.receiveShadow = part.receiveShadow;
        mesh.frustumCulled = false; // individual instances culled below
        mesh.count = 0;
        this.add(mesh);
        return mesh;
      });
      const far = farProp(items[0]);
      const proxy = new THREE.InstancedMesh(far.geometry, far.material, items.length);
      proxy.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      proxy.frustumCulled = false;
      proxy.castShadow = proxy.receiveShadow = true;
      this.add(proxy);
      const type = items[0].userData.propType;
      const threshold = type === 'desk' || type === 'monitor' ? 15 : type === 'chair' ? 12 : 7;
      this.batches.push({ items, parts, proxy, threshold });
    }
    const shadows = new THREE.InstancedMesh(contactPlane, materials().contactShadow, props.size ?? props.length);
    shadows.frustumCulled = false;
    shadows.renderOrder = 1;
    this.add(shadows);
    this.contacts = shadows;
    this.syncContacts(props);
  }

  syncContacts(props) {
    if (!this.contacts) return;
    let n = 0;
    for (const p of props.values()) {
      if (p.state !== 'rest') continue;
      const [x, y, z] = PROPS[p.type].half;
      contact.position.set(p.x, p.y - y + (p.y - y < 0.01 ? 0.011 : 0.001), p.z);
      contact.rotation.set(-Math.PI / 2, 0, -p.ry);
      contact.scale.set(x * 2.65 + 0.045, z * 2.65 + 0.045, 1);
      contact.updateMatrix();
      this.contacts.setMatrixAt(n++, contact.matrix);
    }
    this.contacts.count = n;
    this.contacts.instanceMatrix.needsUpdate = true;
  }

  update(camera, shadows) {
    camera.updateMatrixWorld();
    this.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.clip);
    this.bounds.radius = shadows ? 4 : 1.4;
    for (const { items, parts, proxy, threshold } of this.batches) {
      let count = 0, farCount = 0;
      for (const item of items) {
        if (!item.visible) continue;
        this.bounds.center.copy(item.position);
        if (!this.frustum.intersectsSphere(this.bounds)) continue;
        item.updateMatrix();
        const range = threshold + (item.userData.far ? -0.45 : 0.45);
        item.userData.far = item.position.distanceToSquared(camera.position) > range * range;
        if (item.userData.far) {
          proxy.setMatrixAt(farCount++, item.matrix);
          continue;
        }
        for (const part of parts) part.setMatrixAt(count, item.matrix);
        count++;
      }
      proxy.count = farCount;
      proxy.visible = farCount > 0;
      if (farCount) proxy.instanceMatrix.needsUpdate = true;
      for (const part of parts) {
        part.count = count;
        part.visible = count > 0;
        if (count) part.instanceMatrix.needsUpdate = true;
      }
    }
  }
}

function overlapsBox(px, py, pz, hx, hy, hz, b) {
  // A resting face must not become a side impact due to floating-point rounding.
  return Math.abs(px - b.x) < hx + b.hx - 1e-6 && Math.abs(py - b.y) < hy + b.hy - 1e-6 &&
    Math.abs(pz - b.z) < hz + b.hz - 1e-6;
}

// Axis-separated AABB physics. Props tumble visually but collide as upright boxes.
export function stepProp(p, dt, colliders, bounds) {
  const [hx0, hy, hz0] = PROPS[p.type].half;
  const c = Math.abs(Math.cos(p.ry)), s = Math.abs(Math.sin(p.ry));
  const hx = p.type === 'disc' ? hx0 : hx0 * c + hz0 * s;
  const hz = p.type === 'disc' ? hz0 : hz0 * c + hx0 * s;
  let grounded = false;
  const disc = p.type === 'disc';
  const glide = disc ? Math.min(0.66, Math.hypot(p.vx, p.vz) * 0.032) : 0;
  p.vy -= GRAVITY * (1 - glide) * dt;

  p.x += p.vx * dt;
  for (const b of colliders) {
    if (b.noProps || !overlapsBox(p.x, p.y, p.z, hx, hy, hz, b)) continue;
    p.x = b.x + Math.sign(p.x - b.x || 1) * (b.hx + hx + 0.001);
    p.vx *= -0.35; p.vz *= 0.8;
    p.bounced = true;
    p.contact = b;
  }
  p.z += p.vz * dt;
  for (const b of colliders) {
    if (b.noProps || !overlapsBox(p.x, p.y, p.z, hx, hy, hz, b)) continue;
    p.z = b.z + Math.sign(p.z - b.z || 1) * (b.hz + hz + 0.001);
    p.vz *= -0.35; p.vx *= 0.8;
    p.bounced = true;
    p.contact = b;
  }
  p.y += p.vy * dt;
  for (const b of colliders) {
    if (b.noProps || !overlapsBox(p.x, p.y, p.z, hx, hy, hz, b)) continue;
    if (p.vy <= 0 && p.y > b.y) { p.y = b.y + b.hy + hy; grounded = true; }
    else { p.y = b.y - b.hy - hy - 0.001; }
    p.vy = Math.abs(p.vy) > 2.5 ? -p.vy * 0.28 : 0;
  }
  if (p.y - hy <= 0) {
    p.y = hy;
    p.vy = Math.abs(p.vy) > 2.5 ? -p.vy * 0.28 : 0;
    grounded = true;
  }
  p.x = Math.max(bounds.minX + hx, Math.min(bounds.maxX - hx, p.x));
  p.z = Math.max(bounds.minZ + hz, Math.min(bounds.maxZ - hz, p.z));

  if (grounded) {
    const f = Math.pow(0.02, dt);
    p.vx *= f; p.vz *= f;
    p.spin *= f;
  }
  if (disc) {
    p.ry += p.spin * dt;
    p.rx = Math.sin(p.ry) * 0.065;
    p.rz = Math.cos(p.ry) * 0.095;
  } else {
    p.rx += p.spin * dt;
    p.rz += p.spin * 0.6 * dt;
  }
  if (grounded && Math.hypot(p.vx, p.vy, p.vz) < 0.5) {
    p.vx = p.vy = p.vz = 0;
    p.spin = 0; p.rx = 0; p.rz = 0;
    return true;
  }
  return false;
}
