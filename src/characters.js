import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { charById, TEAMS, PROPS } from './config.js';
import { buildWeapon, GRIPS } from './weapons.js';
import { buildPropMesh, carryPoints } from './props.js';
import { beveledBoxGeo } from './geometry.js';
import { fingerPose, makeExchange, remoteSlash } from './motion.js';
import { remoteFingers } from './gloves.js';
import { buildHead } from './heads.js';
import { ripstop, fieldKit, kitUV } from './finishes.js';

const HIP_Y = 0.9;
const BLACK = 0x171c22, WEBBING = 0x313942, TRIM = 0x48515b, STITCH = 0x868480;
const shade = (color, gain) => new THREE.Color(color).multiplyScalar(gain);

// One tile of woven ripstop. Linear values modulate the cloth tint and surface
// roughness together. UVs are in physical units so stitches stay the same size.
function fabricMaterial() {
  const n = 128, pixels = new Uint8Array(n * n * 4);
  let seed = 381;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const lint = seed >>> 27;
    const thread = ((y + x * 2) % 4 < 2 ? 11 : -11) + (x % 16 < 2 || y % 16 < 2 ? -24 : 0);
    const wear = 6 * Math.sin(x * Math.PI / 16 + y * Math.PI / 32) + 5 * Math.cos(x * Math.PI / 8);
    const v = Math.min(255, 213 + lint + thread + wear);
    pixels.set([v, v, v, 255], (y * n + x) * 4);
  }
  const weave = new THREE.DataTexture(pixels, n, n);
  weave.wrapS = weave.wrapT = THREE.RepeatWrapping;
  weave.generateMipmaps = true;
  weave.minFilter = THREE.LinearMipmapLinearFilter;
  weave.magFilter = THREE.LinearFilter;
  weave.needsUpdate = true;
  return new THREE.MeshStandardMaterial({
    vertexColors: true, map: weave, roughnessMap: weave, roughness: 0.93,
    bumpMap: weave, bumpScale: 0.0006,
  });
}

const fabric = fabricMaterial();
const combatCloth = fabric.clone();
combatCloth.map = ripstop;
combatCloth.envMapIntensity = 0.72;
const kit = new THREE.MeshStandardMaterial({
  map: fieldKit, bumpMap: fieldKit, bumpScale: 0.0016, roughness: 0.86,
  vertexColors: true, envMapIntensity: 0.59,
});
const leather = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.58, roughnessMap: fabric.map });
const hardware = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.78 });
const TILE = 0.128;
const panelShapes = new Map();
const signedPower = (n, exponent) => Math.sign(n) * Math.pow(Math.abs(n), exponent);

// Join a stack of elliptical sections into a tailored surface. Each row is
// [height, half width, half depth, fore/aft offset, shade, slope across fold].
// A smaller exponent squares off padded sections while keeping rounded corners.
function shaped(rows, exponent = 1, sides = 20, tile = null) {
  const pos = [], uv = [], tones = [], indices = [];
  const stride = sides + 1;
  const repeats = Math.ceil(2 * Math.PI * Math.max(...rows.map(row => row[1])) / TILE);
  for (let i = 0; i < rows.length; i++) {
    const [y, w, d, z = 0, tone = 1, fold = 0] = rows[i];
    for (let j = 0; j <= sides; j++) {
      const a = j / sides * 2 * Math.PI;
      const tilt = fold * (0.8 * Math.sin(a) + 0.2 * Math.cos(3 * a));
      const ripple = fold * (0.25 * Math.sin(a * 4 + i * 2.3) + 0.094 * Math.sin(a * 8 + i));
      pos.push((w + ripple) * signedPower(Math.sin(a), exponent), y + tilt,
        z + (d + ripple) * signedPower(Math.cos(a), exponent));
      uv.push(j / sides * repeats, (y + tilt) / TILE);
      tones.push(tone, tone, tone);
      if (i && j) {
        const k = i * stride + j;
        indices.push(k - stride - 1, k - stride, k - 1, k - 1, k - stride, k);
      }
    }
  }
  const last = (rows.length - 1) * stride;
  for (let i = 1; i + 1 < sides; i++) indices.push(0, i + 1, i, last, last + i, last + i + 1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (tile !== null) {
    const heights = rows.map(row => row[0]);
    const low = Math.min(...heights), span = Math.max(...heights) - low || 1;
    for (let i = 0; i < rows.length; i++) {
      for (let j = 0; j <= sides; j++) {
        kitUV(geo.attributes.uv, i * stride + j, tile, j / sides, (rows[i][0] - low) / span);
      }
    }
  }
  geo.setIndex(indices);
  geo.computeVertexNormals();
  // The duplicated vertex closing each texture seam shares one smooth normal.
  const normal = geo.attributes.normal, a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let i = 0; i <= last; i += stride) {
    a.fromBufferAttribute(normal, i).add(b.fromBufferAttribute(normal, i + sides)).normalize();
    normal.setXYZ(i, a.x, a.y, a.z);
    normal.setXYZ(i + sides, a.x, a.y, a.z);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(tones, 3));
  return geo;
}

// Batch the seams, panels and differently dyed fabrics of each animated joint
// together. Only parts with a different surface response need another draw.
class Garment {
  constructor() { this.pieces = []; }

  add(geo, tint, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const color = new THREE.Color(tint);
    const n = geo.attributes.position.count;
    const rgb = geo.attributes.color || new THREE.BufferAttribute(new Float32Array(n * 3), 3);
    for (let i = 0; i < n; i++) {
      const tone = geo.attributes.color ? rgb.getX(i) : 1;
      rgb.setXYZ(i, color.r * tone, color.g * tone, color.b * tone);
    }
    geo.setAttribute('color', rgb);
    if (rx || ry || rz) geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
    geo.translate(x, y, z);
    this.pieces.push(geo);
  }

  panel(tint, w, h, d, ...pose) {
    // Garments repeat the same few panel sizes. Keep the source untransformed.
    const key = [w, h, d].join(',');
    if (!panelShapes.has(key)) panelShapes.set(key, beveledBoxGeo(w, h, d, 0.006, TILE));
    this.add(panelShapes.get(key).clone(), tint, ...pose);
  }

  pouch(tint, w, h, d, ...pose) {
    const shell = beveledBoxGeo(w, h, d, 0.012);
    const { normal, position, uv } = shell.attributes;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i) / w, y = position.getY(i) / h, z = position.getZ(i) / d;
      if (Math.abs(normal.getZ(i)) > 0.5) kitUV(uv, i, 2, 0.5 + x, 0.5 + y);
      else kitUV(uv, i, 0, 0.5 + z, 0.5 + (normal.getX(i) ? y : x));
    }
    this.add(shell, tint, ...pose);
  }

  cord(tint, radius, points) {
    const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
    this.add(new THREE.TubeGeometry(curve, points.length * 2, radius, 5), tint);
  }

  fit(parent, material = fabric) {
    const mesh = new THREE.Mesh(mergeGeometries(this.pieces), material);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
  }
}

function joint(parent, name, x, y, z = 0) {
  const group = new THREE.Group();
  group.name = name;
  group.position.set(x, y, z);
  parent.add(group);
  return group;
}

function leg(hips, side, c) {
  const name = side > 0 ? 'legR' : 'legL';
  const upper = joint(hips, name, side * 0.098, -0.02);
  const lower = joint(upper, name + 'Lower', 0, -0.43);
  const foot = joint(lower, name + 'End', 0, -0.43);
  const thigh = new Garment(), shin = new Garment(), boot = new Garment();
  const canvas = shade(c.pants, 0.72);
  thigh.add(shaped([
    [-0.456, 0.062, 0.07, -0.004, 0.52], [-0.423, 0.075, 0.084, -0.007, 0.82],
    [-0.39, 0.08, 0.078, 0, 0.7, -0.011], [-0.368, 0.071, 0.076, 0, 0.5, 0.005],
    [-0.337, 0.086, 0.087, 0, 1, 0.017], [-0.303, 0.08, 0.086, 0, 0.82, -0.008],
    [-0.245, 0.088, 0.09, -0.004, 1, -0.02], [-0.184, 0.088, 0.098, 0.002, 0.76, 0.013],
    [-0.137, 0.095, 0.109, 0.002, 1.06, -0.012], [-0.117, 0.089, 0.104, 0.004, 0.77, -0.018],
    [-0.101, 0.092, 0.109, 0.003, 1.1, -0.014],
    [-0.06, 0.097, 0.119, 0.002, 0.88, 0.014], [0.031, 0.092, 0.112, 0.006, 0.65],
  ]), c.pants);
  // Gusseted cargo pocket, rolled flap and a small woven pull tab.
  thigh.panel(canvas, 0.04, 0.156, 0.119, side * 0.084, -0.217, -0.005, -0.12, 0, -0.08 * side);
  thigh.panel(c.pants, 0.022, 0.05, 0.124, side * 0.103, -0.165, -0.013, -0.12);
  thigh.panel(BLACK, 0.009, 0.047, 0.021, side * 0.115, -0.18, -0.037, -0.12);
  thigh.panel(shade(canvas, 0.8), 0.01, 0.065, 0.03, side * 0.102, -0.24, -0.006, -0.12);
  thigh.fit(upper, combatCloth);

  shin.add(shaped([
    [-0.365, 0.042, 0.043, 0, 0.48], [-0.318, 0.048, 0.051, 0.005, 0.65],
    [-0.297, 0.059, 0.063, 0.005, 0.56, 0.005], [-0.284, 0.071, 0.073, 0.008, 1.12, -0.005],
    [-0.26, 0.058, 0.062, 0.01, 0.66, -0.015], [-0.237, 0.074, 0.075, 0.012, 1.12, -0.008], [-0.16, 0.078, 0.086, 0.014],
    [-0.096, 0.075, 0.081, 0.008, 0.8, 0.012], [-0.074, 0.084, 0.088, 0.002, 1.07, -0.009],
    [-0.045, 0.071, 0.076, 0, 0.66, 0.009], [0.019, 0.069, 0.073, 0, 0.62],
  ]), c.pants);
  shin.add(shaped([[-0.123, 0.079, 0.086, 0.011], [-0.094, 0.079, 0.086, 0.009]]), BLACK);
  shin.add(shaped([[-0.115, 0.041, 0.009], [-0.087, 0.059, 0.021],
    [-0.014, 0.065, 0.026], [0.031, 0.05, 0.011]], 0.73), WEBBING, 0, 0, -0.077, -0.12);
  shin.panel(TRIM, 0.064, 0.036, 0.012, 0, -0.035, -0.1, -0.12);
  shin.fit(lower, combatCloth);

  const sole = c.id === 'vape' ? 0x948f83 : 0x14181b;
  boot.add(shaped([[-0.03, 0.063, 0.139, -0.057], [-0.011, 0.068, 0.146, -0.057],
    [0.011, 0.066, 0.145, -0.055]], 0.62, 16), sole);
  boot.add(shaped([[0.004, 0.064, 0.141, -0.055, 0.72], [0.043, 0.065, 0.14, -0.055],
    [0.062, 0.061, 0.11, -0.03], [0.096, 0.058, 0.078, 0.004],
    [0.122, 0.061, 0.067, 0.004], [0.134, 0.058, 0.064, 0.004, 0.55]], 0.7, 16), c.shoes);
  for (let i = 0; i < 4; i++)
    for (const s of [-1, 1])
      boot.panel(TRIM, 0.067, 0.006, 0.006, 0, 0.056 + i * 0.013, -0.145 + i * 0.019, 0, -0.24 * s, 0.14 * s);
  boot.add(shaped([[0.099, 0.059, 0.073, 0.006], [0.119, 0.064, 0.075, 0.005],
    [0.138, 0.061, 0.07, 0.005]], 0.85), WEBBING);
  boot.panel(WEBBING, 0.025, 0.065, 0.013, 0, 0.107, 0.07, -0.18);
  boot.fit(foot, leather);
}

function arm(torso, side, shoulder, c, team) {
  const name = side > 0 ? 'armR' : 'armL';
  const upper = joint(torso, name, side * shoulder, 0.5);
  const lower = joint(upper, name + 'Lower', 0, -0.31);
  const hand = joint(lower, name + 'End', 0, -0.3);
  const sleeve = new Garment(), forearm = new Garment(), glove = new Garment();
  const jacket = new Garment();

  jacket.add(shaped([
    [-0.343, 0.049, 0.05, 0, 0.5], [-0.307, 0.067, 0.068, 0, 0.82, -0.006],
    [-0.286, 0.061, 0.062, 0, 0.52, 0.009], [-0.263, 0.071, 0.07, 0, 1, -0.006],
    [-0.242, 0.065, 0.065, 0, 0.74, -0.015], [-0.208, 0.072, 0.068, 0, 1, 0.009],
    [-0.117, 0.074, 0.077], [-0.068, 0.075, 0.079, 0, 0.87, 0.014],
    [-0.022, 0.087, 0.088], [0.017, 0.084, 0.081], [0.052, 0.065, 0.067], [0.07, 0.045, 0.048],
    [0.078, 0.022, 0.027, 0, 0.93],
  ], 0.94, 32, 0), c.sleeve);
  sleeve.add(new THREE.SphereGeometry(0.063, 12, 8), shade(c.sleeve, 0.81), 0, -0.31);
  sleeve.add(shaped([[-0.179, 0.076, 0.078], [-0.095, 0.078, 0.08]]), BLACK);
  sleeve.add(shaped([[-0.166, 0.078, 0.08], [-0.108, 0.08, 0.082]]), team);
  sleeve.add(shaped([[-0.103, 0.079, 0.081], [-0.099, 0.079, 0.081]]), STITCH);
  // A short double stripe woven into the department band.
  for (const dz of [-0.01, 0.01])
    sleeve.panel(BLACK, 0.01, 0.045, 0.009, side * 0.079, -0.138, dz, -0.39);
  jacket.pouch(shade(c.sleeve, 1.38), 0.114, 0.113, 0.046,
    side * 0.077, -0.03, -0.005, 0, side * 1.45, side * 0.11);
  jacket.fit(upper, kit);
  sleeve.cord(shade(c.shirt, 0.51), 0.0025, [[0, -0.173, -0.075], [side * 0.026, -0.204, -0.064],
    [side * 0.035, -0.248, -0.059], [side * 0.018, -0.311, -0.061]]);
  sleeve.fit(upper, combatCloth);

  const cuff = new Garment();
  cuff.add(shaped([
    [-0.26, 0.041, 0.043, 0, 0.7], [-0.232, 0.045, 0.046, 0, 0.82, 0.009],
    [-0.208, 0.055, 0.056, 0, 1, -0.009], [-0.189, 0.047, 0.05, 0, 0.66, -0.006],
    [-0.163, 0.054, 0.055, 0, 0.93, 0.015], [-0.09, 0.063, 0.063, 0, 1, -0.01],
    [-0.052, 0.058, 0.062, 0, 0.67, 0.012], [-0.031, 0.064, 0.065, 0, 1, 0.004],
    [0.016, 0.058, 0.059, 0, 0.51],
  ], 0.96, 28, 0), c.sleeve);
  cuff.fit(lower, kit);
  forearm.add(shaped([[-0.317, 0.041, 0.041], [-0.27, 0.046, 0.046],
    [-0.232, 0.049, 0.05]]), BLACK);
  forearm.add(shaped([[-0.28, 0.047, 0.048], [-0.245, 0.05, 0.051]]), WEBBING);
  forearm.panel(TRIM, 0.014, 0.028, 0.049, 0, -0.261, 0.047, 0, Math.PI / 2);
  for (const x of [-0.017, 0, 0.017]) forearm.panel(team, 0.009, 0.024, 0.004, x, -0.261, -0.046, 0, 0, -0.34);
  forearm.add(shaped([[-0.212, 0.05, 0.05], [-0.198, 0.051, 0.052]]), BLACK);
  forearm.fit(lower, combatCloth);
  if (side === 1 && c.id === 'sales') {
    const watch = new Garment(), gold = 0xdaac55;
    watch.add(shaped([[-0.27, 0.05, 0.051], [-0.244, 0.053, 0.054]]), gold);
    watch.add(new THREE.CylinderGeometry(0.029, 0.029, 0.013, 20), gold, 0.052, -0.257, 0, 0, 0, -Math.PI / 2);
    watch.add(new THREE.CylinderGeometry(0.024, 0.024, 0.005, 20), BLACK, 0.058, -0.257, 0, 0, 0, -Math.PI / 2);
    watch.fit(lower, hardware);
  }

  glove.add(shaped([[-0.064, 0.038, 0.027], [-0.046, 0.049, 0.034],
    [-0.013, 0.048, 0.04], [0.015, 0.039, 0.038]], 0.77), BLACK);
  glove.panel(WEBBING, 0.067, 0.034, 0.013, 0, -0.02, 0.034);
  for (let i = -1; i <= 1; i++)
    glove.panel(TRIM, 0.011, 0.018, 0.005, i * 0.017, -0.021, 0.042);
  glove.fit(hand, leather);
  hand.add(remoteFingers(side));
}

// Embroidered department panels remain readable from either side of the vest.
const labels = new Map();
function patch(torso, team, back = false, backpack = false) {
  if (!labels.has(team)) {
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 160;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#191f25';
    ctx.fillRect(0, 0, 512, 160);
    ctx.strokeStyle = '#86898b';
    ctx.lineWidth = 3; ctx.setLineDash([7, 5]);
    ctx.strokeRect(8, 8, 496, 144);
    ctx.fillStyle = TEAMS[team]?.color || '#d8b979';
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      const y = i * 32 + 37;
      ctx.moveTo(33, y + 18); ctx.lineTo(78, y); ctx.lineTo(123, y + 18);
      ctx.lineTo(123, y + 38); ctx.lineTo(78, y + 20); ctx.lineTo(33, y + 38);
      ctx.fill();
    }
    ctx.fillStyle = '#f4f1e7';
    ctx.font = '900 112px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(TEAMS[team]?.key || 'MW', 317, 120, 323);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;
    labels.set(team, new THREE.MeshStandardMaterial({ map, roughness: 0.85 }));
  }
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.198, 0.062), labels.get(team));
  mesh.rotation.y = back ? 0 : Math.PI;
  if (backpack) mesh.position.set(0, 0.378, 0.306);
  else mesh.position.set(0, 0.409, back ? 0.168 : -0.168);
  mesh.receiveShadow = true;
  torso.add(mesh);
}

function vest(torso, c, team, color, width) {
  const vest = new Garment(), carrier = new Garment();
  const canvas = new THREE.Color(team === 1 ? 0x827259 : 0x516175);
  const trim = canvas.clone().multiplyScalar(0.59);
  const binding = new THREE.Color(color).lerp(canvas, 0.8);
  // Contoured underlayer, cummerbund and hem.
  vest.add(shaped([[0.094, width - 0.023, 0.123], [0.124, width - 0.007, 0.136],
    [0.19, width, 0.141], [0.36, width - 0.002, 0.141],
    [0.47, width - 0.027, 0.136], [0.511, width - 0.058, 0.121]], 0.63, 20), BLACK);
  carrier.add(shaped([[0.124, width - 0.004, 0.144], [0.162, width + 0.006, 0.151],
    [0.335, width + 0.003, 0.154], [0.451, width - 0.02, 0.148],
    [0.497, width - 0.053, 0.136]], 0.62, 48, 1), canvas);
  vest.add(shaped([[0.151, width + 0.008, 0.154], [0.185, width + 0.009, 0.154]], 0.62, 20), trim);

  for (const side of [-1, 1]) {
    // The strap travels over the shoulder, beneath a buckle and down the back.
    const x = side * 0.127;
    // Padded yoke curves over the clavicle and joins the two strap ends.
    vest.add(shaped([[-0.138, 0.034, 0.016, 0.548], [-0.105, 0.042, 0.024, 0.58],
      [-0.066, 0.043, 0.026, 0.6], [0.01, 0.041, 0.027, 0.608],
      [0.076, 0.043, 0.025, 0.599], [0.135, 0.035, 0.021, 0.559]], 0.58), canvas,
      x, 0, 0, -Math.PI / 2);
    for (const dx of [-0.026, 0.026]) {
      vest.cord(STITCH, 0.0015, [[x + dx, 0.562, -0.145], [x + dx, 0.62, -0.068],
        [x + dx, 0.633, 0.01], [x + dx, 0.615, 0.085], [x + dx, 0.562, 0.145]]);
    }
    for (const face of [-1, 1]) {
      vest.panel(WEBBING, 0.066, 0.173, 0.044, x, 0.503, face * 0.121, -face * 0.4);
      vest.panel(binding, 0.046, 0.14, 0.013, x, 0.504, face * 0.144, -face * 0.4);
      vest.panel(BLACK, 0.062, 0.048, 0.02, x, 0.503, face * 0.152, -face * 0.4);
      vest.panel(TRIM, 0.045, 0.017, 0.008, x, 0.503, face * 0.163, -face * 0.4);
      for (const dx of [-0.017, 0.017])
        vest.panel(trim, 0.003, 0.133, 0.004, x + dx, 0.505, face * 0.15, -face * 0.4);
    }

    vest.panel(WEBBING, 0.02, 0.096, 0.133, side * (width + 0.003), 0.212, 0);
    for (const i of [-1, 1]) vest.panel(trim, 0.028, 0.019, 0.151, side * (width + 0.003), 0.212 + i * 0.026, 0);

    // Front and back ID plates, backed by stitched webbing.
    vest.panel(trim, 0.252, 0.099, 0.034, 0, 0.409, side * 0.139);
    vest.panel(BLACK, 0.209, 0.073, 0.018, 0, 0.409, side * 0.158);
    for (let i = 0; i < 3; i++) {
      const y = 0.34 - i * 0.052;
      vest.panel(trim, 0.306, 0.03, 0.025, 0, y, side * 0.147);
      for (const x of [-0.113, -0.057, 0, 0.057, 0.113])
        vest.panel(i ? canvas : binding, 0.047, 0.028, 0.006, x, y, side * 0.16);
    }
  }
  patch(torso, team);
  patch(torso, team, true, c.id === 'intern');

  for (const i of [-1, 0, 1]) {
    const x = i * 0.102, z = Math.abs(i) * 0.01;
    carrier.pouch(canvas, 0.099, 0.149, 0.071, x, 0.234, z - 0.191, 0.04, -i * 0.12, 0.023 * i);
  }
  carrier.pouch(trim, 0.128, 0.137, 0.064, width, 0.213, -0.029, 0, 1.26);
  carrier.fit(torso, kit);
  // Loop the radio cord into the left shoulder clip.
  vest.panel(BLACK, 0.062, 0.101, 0.043, -0.143, 0.37, -0.161, -0.07, 0.27, -0.16);
  for (let i = 0; i < 4; i++)
    vest.panel(TRIM, 0.042, 0.005, 0.005, -0.145, 0.354 + i * 0.011, -0.183, 0, 0.27, -0.16);
  vest.cord(BLACK, 0.006, [[-0.149, 0.408, -0.158], [-0.189, 0.468, -0.127],
    [-0.166, 0.57, -0.065], [-0.124, 0.599, -0.019], [-0.1, 0.589, 0.078], [-0.127, 0.493, 0.131]]);
  // Transceiver behind the shoulder, with a flexible whip and channel dial.
  vest.panel(BLACK, 0.088, 0.164, 0.059, 0.153, 0.494, 0.145, 0.1, 0.17, -0.12);
  vest.panel(trim, 0.101, 0.098, 0.077, 0.149, 0.455, 0.145, 0.1, 0.17, -0.12);
  for (let j = 0; j < 4; j++) vest.panel(TRIM, 0.068, 0.004, 0.01, 0.159, 0.519 + j * 0.01, 0.175, 0.1, 0.17, -0.12);
  vest.add(new THREE.CylinderGeometry(0.011, 0.013, 0.027, 12), TRIM, 0.142, 0.585, 0.155);
  vest.add(new THREE.CylinderGeometry(0.008, 0.012, 0.037, 12), BLACK, 0.184, 0.587, 0.15);
  vest.cord(BLACK, 0.004, [[0.184, 0.6, 0.15], [0.194, 0.68, 0.164], [0.201, 0.765, 0.187]]);
  const fittings = new Garment();
  for (const side of [-1, 1]) {
    vest.cord(STITCH, 0.0014, [[side * 0.144, 0.48, -0.165], [side * 0.155, 0.544, -0.13],
      [side * 0.149, 0.59, -0.069], [side * 0.148, 0.594, 0.058]]);
    for (const z of [-0.172, 0.172]) {
      fittings.panel(0x758087, 0.046, 0.012, 0.008, side * 0.128, 0.497, z);
      for (const x of [0.111, 0.144]) fittings.add(new THREE.SphereGeometry(0.0045, 6, 4), BLACK,
        side * x, 0.497, z + Math.sign(z) * 0.003);
    }
    for (let j = 0; j < 4; j++) {
      vest.panel(BLACK, 0.047, 0.027, 0.154, side * (width - 0.018), 0.242 + j * 0.038, 0);
      vest.panel(binding, 0.051, 0.013, 0.121, side * (width - 0.018), 0.242 + j * 0.038, 0);
    }
  }
  vest.cord(TRIM, 0.0028, Array.from({ length: 41 }, (_, i) =>
    [-0.193 - 0.007 * Math.sin(i * 1.48), 0.39 + 0.003 * i, -0.159 + i * 0.0014 + 0.007 * Math.cos(i * 1.48)]));
  fittings.fit(torso, hardware);
  vest.fit(torso, combatCloth);
}

// Model the shirt collar separately so the visible neck flares toward the
// shoulders and stays shaded beneath the chin as the head turns.
function collar(top, c) {
  const dress = c.id === 'manager' || c.id === 'sales';
  const neck = shaped([[0.591, 0.094, 0.084, 0.012, 0.48], [0.63, 0.075, 0.068, 0.009, 0.6],
    [0.657, 0.065, 0.064, 0.008, 0.68], [0.686, 0.058, 0.06, 0.007, 0.49],
    [0.721, 0.061, 0.059, 0.006, 0.44], [0.753, 0.054, 0.051, 0, 0.4]], 1, 24);
  const pos = neck.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const a = Math.abs(pos.getX(i)) - 0.03 - (pos.getY(i) - 0.63) * 0.32;
    if (pos.getZ(i) < 0) pos.setZ(i, pos.getZ(i) - Math.exp(-8000 * a * a) * 0.005);
  }
  neck.computeVertexNormals();
  top.add(neck, shade(c.skin, 0.69));
  const lapel = shaped([[0.568, 0.109, 0.097, 0, 0.58], [0.607, 0.103, 0.092, 0, 0.85],
    [0.632, 0.093, 0.086, 0.004, 1], [0.641, 0.094, 0.088, 0.005, 0.73],
    [0.649, 0.088, 0.083, 0.006, 0.88], [0.647, 0.075, 0.068, 0.006, 0.53]], 1, 24);
  const p = lapel.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const dip = Math.pow(Math.max(0, -p.getZ(i) * 11), 3) * (dress ? 0.039 : 0.023);
    p.setY(i, p.getY(i) - dip);
  }
  lapel.computeVertexNormals();
  top.add(lapel, shade(c.shirt, dress ? 0.85 : 0.62));
}

function uniform(torso, c, color, width) {
  const top = new Garment();
  top.add(shaped([[0, width - 0.018, 0.113], [0.054, width - 0.01, 0.12],
    [0.09, width - 0.009, 0.121, 0, 0.75, -0.01], [0.128, width - 0.006, 0.123, 0, 0.7, 0.009],
    [0.377, width - 0.009, 0.128], [0.477, width + 0.01, 0.122],
    [0.528, width + 0.035, 0.106], [0.573, width - 0.002, 0.104], [0.599, width - 0.053, 0.094],
    [0.623, 0.086, 0.082, 0.007, 0.76]], 0.81, 16), c.shirt);
  collar(top, c);
  if (c.id === 'manager' || c.id === 'sales') {
    for (const side of [-1, 1]) {
      const flap = shaped([[0.535, 0.001, 0.002, -0.118, 0.62], [0.571, 0.023, 0.006, -0.11, 0.88],
        [0.599, 0.032, 0.009, -0.094], [0.633, 0.018, 0.006, -0.073, 0.74]], 0.66);
      const p = flap.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i) + side * (0.048 + (p.getY(i) - 0.571) * 0.25);
        p.setXYZ(i, x, p.getY(i), p.getZ(i) + x * x * 2.8);
      }
      flap.computeVertexNormals();
      top.add(flap, c.shirt);
    }
    const tie = c.id === 'manager' ? 0x841b2c : 0x0d1d34;
    top.add(shaped([[0.448, 0.024, 0.007, -0.149, 0.42], [0.5, 0.021, 0.008, -0.139, 0.81],
      [0.556, 0.013, 0.006, -0.12], [0.571, 0.009, 0.006, -0.116, 0.44],
      [0.578, 0.014, 0.009, -0.117, 0.73], [0.599, 0.023, 0.012, -0.105],
      [0.604, 0.016, 0.008, -0.099, 0.53]], 0.63), tie);
  } else if (c.id === 'vape') {
    top.add(shaped([[0.436, 0.096, 0.056, 0.155], [0.497, 0.141, 0.081, 0.132],
      [0.587, 0.143, 0.121, 0.058], [0.636, 0.112, 0.11, 0.035]], 0.79), c.shirt);
    for (const s of [-1, 1])
      top.cord(0xb1aea4, 0.003, [[s * 0.056, 0.591, -0.083], [s * 0.074, 0.496, -0.148], [s * 0.095, 0.406, -0.174]]);
  } else if (c.id === 'intern') {
    top.add(shaped([[0.099, 0.115, 0.051], [0.132, 0.147, 0.082],
      [0.373, 0.151, 0.089], [0.448, 0.116, 0.066], [0.466, 0.082, 0.041]], 0.65), 0x18376a, 0, 0, 0.206);
    top.panel(BLACK, 0.214, 0.077, 0.046, 0, 0.378, 0.282);
    top.panel(0x275187, 0.241, 0.162, 0.049, 0, 0.237, 0.297);
    top.panel(BLACK, 0.222, 0.013, 0.017, 0, 0.291, 0.319);
    top.panel(color, 0.149, 0.027, 0.01, 0, 0.204, 0.32);
    top.cord(0x254899, 0.005, [[-0.065, 0.609, -0.072], [-0.109, 0.466, -0.176],
      [-0.072, 0.329, -0.194], [0.081, 0.478, -0.163], [0.064, 0.609, -0.075]]);
    top.panel(0xf0ece1, 0.064, 0.09, 0.01, -0.073, 0.289, -0.238, 0, 0, -0.16);
    top.panel(0x1a3a6a, 0.062, 0.026, 0.008, -0.068, 0.315, -0.242, 0, 0, -0.16);
  } else if (c.id === 'coffee') {
    top.add(new THREE.CylinderGeometry(0.039, 0.029, 0.115, 16), 0xe8d8bb, -0.186, 0.2, -0.14);
    top.add(new THREE.CylinderGeometry(0.041, 0.042, 0.014, 16), BLACK, -0.186, 0.261, -0.14);
    top.add(new THREE.CylinderGeometry(0.038, 0.035, 0.046, 16), 0x8e4f27, -0.186, 0.201, -0.14);
  }
  top.fit(torso);
  if (c.id === 'manager' || c.id === 'sales') return;
  // Overlapping cloth ridges gather beneath the jaw and dip at the chest.
  const scarf = new Garment();
  const folds = shaped([
    [0.546, 0.095, 0.111, 0, 0.59, 0.016], [0.569, 0.109, 0.126, 0, 0.95, 0.012],
    [0.58, 0.106, 0.112, 0, 0.46, 0.014], [0.604, 0.11, 0.121, 0, 1, -0.016],
    [0.616, 0.104, 0.107, 0, 0.54, -0.014], [0.639, 0.106, 0.109, 0, 0.91, 0.009],
    [0.652, 0.095, 0.095, 0, 0.56, 0.01], [0.663, 0.096, 0.099, 0, 0.95, -0.008],
    [0.679, 0.081, 0.079, 0, 0.62], [0.677, 0.065, 0.066, 0, 0.35],
  ], 0.92, 48, 3);
  const positions = folds.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const z = positions.getZ(i);
    const front = Math.max(0, -z);
    const drape = 1 - THREE.MathUtils.smoothstep(positions.getY(i), 0.56, 0.665);
    positions.setZ(i, z * (1 + drape * 0.32));
    positions.setY(i, positions.getY(i) - 3.5 * front * front);
  }
  folds.computeVertexNormals();
  scarf.add(folds, c.id === 'intern' ? 0xb2a985 : 0x959492);
  scarf.fit(torso, kit);
}

// Small equipment variants attach to existing bones. They never alter hit
// volumes, and changing gear needs only visibility updates on the remote rig.
function equipment(body, color) {
  const carrier = new Garment();
  for (const s of [-1, 1]) {
    carrier.panel(0x667463, 0.105, 0.134, 0.058, s * 0.127, 0.333, -0.153, 0, -s * 0.1);
    carrier.panel(0x84917c, 0.081, 0.028, 0.011, s * 0.127, 0.377, -0.185);
    carrier.panel(color, 0.061, 0.008, 0.009, s * 0.127, 0.373, -0.193);
  }
  carrier.fit(joint(body, 'armor', 0, 0));
  const plate = new Garment();
  for (const s of [-1, 1]) {
    plate.panel(0x486078, 0.085, 0.11, 0.057, s * 0.205, 0.533, -0.024, 0, 0, -s * 0.36);
    plate.panel(color, 0.076, 0.022, 0.06, s * 0.205, 0.531, -0.025, 0, 0, -s * 0.36);
  }
  plate.fit(joint(body, 'heavy', 0, 0));
}

let helmetTemplate;
function helmet() {
  if (!helmetTemplate) {
    const shell = new Garment(), cover = new Garment();
    cover.add(shaped([[0.029, 0.122, 0.137], [0.042, 0.124, 0.141], [0.095, 0.108, 0.123],
      [0.136, 0.073, 0.086], [0.156, 0.036, 0.044], [0.159, 0.012, 0.014]], 0.88, 48, 0), 0x96a08c);
    shell.add(shaped([[0.017, 0.121, 0.135], [0.029, 0.125, 0.14], [0.041, 0.124, 0.143]], 0.88, 32), BLACK);
    for (const s of [-1, 1]) {
      shell.panel(WEBBING, 0.018, 0.054, 0.126, s * 0.115, 0.048, 0.007);
      shell.panel(BLACK, 0.014, 0.021, 0.097, s * 0.125, 0.046, -0.01);
      shell.cord(WEBBING, 0.009, [[s * 0.117, 0.021, -0.022], [s * 0.093, -0.065, -0.047],
        [s * 0.052, -0.113, -0.06], [0, -0.121, -0.084]]);
      for (let j = 0; j < 4; j++) shell.panel(TRIM, 0.011, 0.011, 0.007, s * 0.132, 0.046, j * 0.021 - 0.05);
    }
    shell.panel(BLACK, 0.075, 0.048, 0.023, 0, 0.052, -0.137);
    shell.panel(TRIM, 0.042, 0.032, 0.018, 0, 0.052, -0.153);
    helmetTemplate = new THREE.Group();
    cover.fit(helmetTemplate, kit);
    shell.fit(helmetTemplate);
  }
  return helmetTemplate.clone();
}

function makeBody(c, team) {
  const color = TEAMS[team]?.hex ?? 0xb5a280;
  const width = c.id === 'manager' ? 0.208 : c.id === 'coffee' ? 0.173 : 0.191;
  // Muted base textiles leave the saturated unit markings easy to pick out.
  const dye = hex => new THREE.Color(hex).lerp(new THREE.Color(0x5d605b), 0.52).multiplyScalar(0.96);
  c = { ...c, sleeve: dye(c.sleeve), shirt: dye(c.shirt), pants: dye(c.pants) };
  const body = new THREE.Group();
  const hips = joint(body, 'hips', 0, HIP_Y);
  const trousers = new Garment();
  trousers.add(shaped([[-0.086, 0.148, 0.092, 0.02, 0.55], [-0.042, 0.185, 0.12, 0.016],
    [0.026, 0.19, 0.133, 0.011], [0.096, 0.174, 0.12, 0, 0.73]], 0.82, 16), c.pants);
  trousers.add(shaped([[0.061, 0.195, 0.142], [0.115, 0.189, 0.139]], 0.77, 16), BLACK);
  trousers.panel(TRIM, 0.092, 0.055, 0.022, 0, 0.088, -0.142);
  trousers.panel(BLACK, 0.068, 0.029, 0.012, 0, 0.088, -0.153);
  for (const s of [-1, 1]) {
    trousers.panel(WEBBING, 0.054, 0.102, 0.081, s * 0.179, 0.071, -0.058, 0, s * 0.51);
    trousers.panel(TRIM, 0.022, 0.036, 0.085, s * 0.199, 0.09, -0.071, 0, s * 0.51);
  }
  trousers.panel(shade(c.pants, 0.65), 0.016, 0.098, 0.012, -0.01, 0.005, -0.119, -0.15);
  trousers.fit(hips, combatCloth);
  const torso = joint(hips, 'torso', 0, 0.08);
  uniform(torso, c, color, width);
  vest(torso, c, team, color, width);
  equipment(torso, color);
  for (const s of [-1, 1]) {
    leg(hips, s, c);
    arm(torso, s, width + 0.025, c, color);
  }
  return body;
}

// Cache only immutable clothing meshes. Every player has independent joint
// transforms, inventory attachments and animation state, even on the same team.
const outfits = new Map();
function outfit(c, team) {
  const department = TEAMS[team]?.id || 0;
  const key = c.id + department;
  if (!outfits.has(key)) outfits.set(key, makeBody(c, department));
  return outfits.get(key).clone();
}

function chain(body, name) {
  const upper = body.getObjectByName(name);
  const lower = upper.getObjectByName(name + 'Lower');
  const end = lower.getObjectByName(name + 'End');
  return { upper, lower, end, upperLen: -lower.position.y, lowerLen: -end.position.y };
}

const _d = new THREE.Vector3(), _q = new THREE.Vector3(), _u = new THREE.Vector3(), _w = new THREE.Vector3(),
  _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _e = new THREE.Vector3(), _m = new THREE.Matrix4();

// Two-bone IK in the parent's space: puts the chain end on `target` with the elbow bending towards `pole`.
// Limbs hang along -Y and bend by rotating the lower bone around +X (forearm swings to local -Z).
function reach(chain, target, pole, handOffset = 0.02) {
  const a = chain.upperLen, b = chain.lowerLen + handOffset;
  _d.subVectors(target, chain.upper.position);
  const D = Math.min(Math.max(_d.length(), Math.abs(a - b) + 1e-3), (a + b) * 0.999);
  _d.normalize();
  _q.copy(pole).addScaledVector(_d, -pole.dot(_d)).normalize();
  const alpha = Math.acos(THREE.MathUtils.clamp((a * a + D * D - b * b) / (2 * a * D), -1, 1));
  const beta = Math.PI - Math.acos(THREE.MathUtils.clamp((a * a + b * b - D * D) / (2 * a * b), -1, 1));
  _u.copy(_d).multiplyScalar(Math.cos(alpha)).addScaledVector(_q, Math.sin(alpha)).normalize();
  _e.copy(chain.upper.position).addScaledVector(_u, a);
  _w.copy(_d).multiplyScalar(D).add(chain.upper.position).sub(_e).normalize();
  _w.addScaledVector(_u, -_w.dot(_u)).normalize();
  _y.copy(_u).negate();
  _z.copy(_w).negate();
  _x.crossVectors(_y, _z);
  _m.makeBasis(_x, _y, _z);
  chain.upper.quaternion.setFromRotationMatrix(_m);
  chain.lower.rotation.set(beta, 0, 0);
  chain.end.rotation.set(0, 0, 0);
}

const POLE_R = new THREE.Vector3(0.7, -1, 0.25), POLE_L = new THREE.Vector3(-0.7, -1, 0.25);

// A small soft contact shadow grounds remote players on all presets. It
// stays with the feet, disappears in the air and inherits smoke visibility.
let shadowTemplate;
function footShadow() {
  if (!shadowTemplate) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d');
    const falloff = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    falloff.addColorStop(0, '#07101cb0');
    falloff.addColorStop(0.5, '#07101c62');
    falloff.addColorStop(1, '#07101c00');
    ctx.fillStyle = falloff;
    ctx.fillRect(0, 0, 64, 64);
    shadowTemplate = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.78), new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false, toneMapped: false,
    }));
    shadowTemplate.rotation.x = -Math.PI / 2;
    shadowTemplate.position.y = 0.014;
  }
  return shadowTemplate.clone();
}

export class CharacterRig {
  constructor(charId, team) {
    this.char = charById(charId);
    this.team = team;
    this.root = new THREE.Group();
    this.body = outfit(this.char, team);
    this.root.add(this.body);
    this.contact = footShadow();
    this.root.add(this.contact);
    this.hips = this.body.getObjectByName('hips');
    this.torso = this.body.getObjectByName('torso');
    for (const name of ['legL', 'legR', 'armL', 'armR']) this[name] = chain(this.body, name);
    for (const arm of [this.armL, this.armR]) {
      arm.digits = arm.end.getObjectByName('digits').morphTargetInfluences;
    }

    // Keep the original head pivot: castPlayers also uses it for hit testing.
    this.neck = joint(this.torso, 'neck', 0, 0.58);
    this.head = joint(this.neck, 'head', 0, 0.2);
    const skin = new THREE.MeshStandardMaterial({ color: this.char.skin, roughness: 0.65 });
    const def = {};
    buildHead(this.head, this.char, skin, def);
    this.vapeOrigin = def.vapeOrigin || null;
    this.helmet = helmet();
    this.head.add(this.helmet);
    this.armor = this.torso.getObjectByName('armor');
    this.heavy = this.torso.getObjectByName('heavy');
    this.helmet.visible = this.armor.visible = this.heavy.visible = false;

    this.hold = new THREE.Group();
    this.hold.position.set(0.1, 0.36, -0.28);
    this.torso.add(this.hold);

    this.phase = Math.random() * 6;
    this.deadT = 0;
    this.weaponType = null;
    this.propKey = null;
    this.poseArms(null, null);
    this.root.traverse(o => { if (o.isMesh) { o.castShadow = !o.material.transparent; o.receiveShadow = true; } });
  }

  // Hands go to the held item's grip points (hold-local), or hang relaxed when nothing is held.
  poseArms(right, left) {
    this.armR.free = !right;
    this.armL.free = !left;
    this.hold.updateMatrix();
    const toTorso = p => p && new THREE.Vector3(...p).applyMatrix4(this.hold.matrix);
    const sx = this.armR.upper.position.x;
    reach(this.armR, toTorso(right) || new THREE.Vector3(sx + 0.04, -0.05, -0.06), POLE_R);
    reach(this.armL, toTorso(left) || new THREE.Vector3(-sx - 0.04, -0.05, -0.06), POLE_L);
  }

  setWeapon(type) {
    if (this.weaponType === type && !this.propKey) return;
    this.slashing = false;
    this.weaponType = type;
    this.propKey = null;
    this.hold.clear();
    this.muzzle = null;
    if (!type) { this.poseArms(null, null); return; }
    const w = buildWeapon(type);
    makeExchange(w);
    w.traverse(o => { if (o.isMesh) o.castShadow = !o.material.transparent; });
    this.hold.add(w);
    this.muzzle = w.userData.parts.muzzle;
    const g = this.grip = GRIPS[type];
    if (type === 'knife') {
      this.hold.position.set(0.24, 0.12, -0.3);
      this.hold.rotation.set(0.5, 0, 0);
      this.poseArms(g.r, null);
    } else if (type === 'glock') {
      this.hold.position.set(0.02, 0.4, -0.44);
      this.hold.rotation.set(0, 0.06, 0);
      this.poseArms(g.r, g.l);
    } else if (type === 'rpg') {
      this.hold.position.set(0.17, 0.62, -0.22);
      this.hold.rotation.set(0, 0, 0);
      this.poseArms(g.r, g.l);
    } else {
      this.hold.position.set(0.1, 0.44, -0.2);
      this.hold.rotation.set(0, 0.12, 0);
      this.poseArms(g.r, g.l);
    }
  }

  // Lobby only. Angle the item across the torso and retarget both hands.
  setPreviewWeapon(type) {
    this.setWeapon(type);
    if (!type) return;
    if (type === 'knife') {
      this.hold.position.set(0.156, 0.321, -0.32);
      this.hold.rotation.set(0.9, 0.51, -0.24);
    } else if (type === 'glock') {
      this.hold.position.set(0.04, 0.33, -0.409);
      this.hold.rotation.set(0.36, 0.65, -0.15);
    } else if (type === 'rpg') {
      this.hold.position.set(0.112, 0.236, -0.313);
      this.hold.rotation.set(-0.46, 0.71, -0.08);
    } else {
      this.hold.position.set(0.118, 0.328, -0.272);
      this.hold.rotation.set(-0.59, 0.9, -0.17);
    }
    const { r, l } = GRIPS[type];
    this.poseArms(r, l);
  }

  setProp(type, variant = 0) {
    const key = type + variant;
    if (this.propKey === key) return;
    this.propKey = key;
    this.weaponType = null;
    this.hold.clear();
    const half = PROPS[type]?.half || [0.15, 0.15, 0.15];
    const p = buildPropMesh(type, variant);
    const { right, left } = carryPoints(type);
    this.hold.position.set(left ? 0 : 0.175, 0.352 - right[1], -0.28 - Math.max(half[2], right[2]));
    this.hold.rotation.set(0, 0, 0);
    this.hold.add(p);
    this.muzzle = null;
    this.poseArms(right, left);
  }

  // state: { speed, crouch, pitch, alive, onGround, slashT?, slashSide? }
  update(dt, st) {
    this.helmet.visible = st.helmet?.hp > 0;
    this.armor.visible = st.armor?.hp > 0;
    this.heavy.visible = this.armor.visible && st.armor.tier === 2;
    this.contact.visible = st.onGround && st.alive;
    if (!st.alive) {
      if (this.slashing && this.weaponType === 'knife') {
        remoteSlash(this, 0, 1);
        this.slashing = false;
      }
      this.deadT = Math.min(1, this.deadT + dt * 2.6);
      const e = 1 - Math.pow(1 - this.deadT, 3);
      this.body.rotation.x = e * 1.5;
      this.body.position.y = e * 0.12;
      this.body.position.z = e * 0.7;
      return;
    }
    this.deadT = 0;
    this.body.rotation.x = 0;
    this.body.position.set(0, 0, 0);
    const moving = st.speed > 0.4;
    this.phase += dt * (moving ? 3 + st.speed * 1.3 : 1.2);
    let pressure = 0;
    if (this.weaponType === 'knife' && (st.slashT > 0 || this.slashing)) {
      pressure = remoteSlash(this, st.slashT || 0, st.slashSide);
      this.slashing = st.slashT > 0;
    }
    fingerPose(this.armR.digits, this.phase, this.weaponType, false, 0, pressure);
    fingerPose(this.armL.digits, this.phase, this.weaponType, true, 0, 0);
    // Empty hands hang open. The offhand closes into a guard for a strike.
    if (this.armL.free || this.armR.free) {
      for (let i = 0; i < 5; i++) {
        const relaxed = 0.5 - 0.054 * i;
        if (this.armL.free) this.armL.digits[i] += relaxed * (1 - pressure);
        if (this.armR.free) this.armR.digits[i] += relaxed;
      }
    }
    const swing = moving ? Math.sin(this.phase) * Math.min(0.75, st.speed * 0.14) : 0;
    const crouch = st.crouch ? 1 : 0;
    this.hips.position.y = HIP_Y - crouch * 0.34 + (moving ? Math.abs(Math.cos(this.phase)) * 0.03 : Math.sin(this.phase) * 0.005);
    // Stagger the boots in the idle stance without moving the head pivot.
    const rest = st.onGround && !crouch ? Math.max(0, 1 - (st.speed || 0) / 2) : 0;
    this.legL.upper.rotation.z = -0.097 * rest;
    this.legR.upper.rotation.z = 0.113 * rest;
    this.legL.end.rotation.z = -this.legL.upper.rotation.z;
    this.legR.end.rotation.z = -this.legR.upper.rotation.z;
    this.legL.end.rotation.y = 0.09 * rest;
    this.legR.end.rotation.y = -0.2 * rest;
    this.legL.upper.rotation.x = swing + crouch * 1.1 + rest * 0.15;
    this.legR.upper.rotation.x = -swing + crouch * 1.1 + rest * 0.012;
    this.legL.lower.rotation.x = -Math.max(0, -swing) * 1.1 - crouch * 1.9 - rest * 0.131;
    this.legR.lower.rotation.x = -Math.max(0, swing) * 1.1 - crouch * 1.9 - rest * 0.131;
    this.legL.end.rotation.x = crouch * 0.8 - rest * 0.019;
    this.legR.end.rotation.x = crouch * 0.8 + rest * 0.119;
    if (!st.onGround) { this.legL.upper.rotation.x = 0.6; this.legL.lower.rotation.x = -1.0; this.legR.upper.rotation.x = -0.2; this.legR.lower.rotation.x = -0.4; }
    this.torso.rotation.x = -crouch * 0.2 + st.pitch * 0.45;
    this.head.rotation.x = st.pitch * 0.45;
  }
}
