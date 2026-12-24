import * as THREE from 'three';
import { applyFinish } from './finishes.js';
import { makeExchange } from './motion.js';
import { hatchback, overdrive } from './motors.js';
import { glovedHand, attachSleeves } from './gloves.js';
import { compactChildren, boxGeo, beveledBoxGeo } from './geometry.js';

// Original procedural game props. +Z faces the player. All finishes, including
// the print atlas, are shared across pickups, characters and first-person views.
let MAT = null;
const HALF_PI = Math.PI / 2;
const TILE = 0.125;
const SIDES = [-1, 1];

function finish(kind, seed) {
  const size = kind === 'metal' ? 768 : 512, polymer = kind === 'polymer', wood = kind === 'wood';
  const rng = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
  const base = document.createElement('canvas');
  base.width = base.height = size;
  const ctx = base.getContext('2d'), img = ctx.createImageData(size, size);
  // Thin axial folds and broad ripples in the laminate. The same UV scale is
  // used for every mesh, so adjoining panels have consistent feature sizes.
  for (let u = 0; u < size; u++) {
    const streak = rng() * 16;
    for (let v = 0; v < size; v++) {
      const i = (v * size + u) * 4, a = 2 * Math.PI * v / size;
      const ripple = Math.sin(a * 2) + Math.sin(a + u * 0.055);
      const grain = wood ? Math.sin(u * 0.47 + 1.8 * ripple) * 24 + Math.sin(u * 2.3 + ripple) * 12 : 0;
      const value = (wood ? 158 : 191) + (polymer ? 0 : streak) + (rng() - 0.5) * (polymer ? 110 : 51) + grain;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = value;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  if (!polymer) {
    for (let n = 0; n < 425; n++) {
      const x = rng() * size, y = rng() * size;
      ctx.strokeStyle = n % 3 ? '#ffffffb0' : '#16151677';
      ctx.lineWidth = 0.35 + rng() * 0.9;
      ctx.beginPath(); ctx.moveTo(x, y);
      ctx.lineTo(x + (rng() - 0.5) * 11, y + 1 + rng() ** 3 * 34); ctx.stroke();
    }
  }
  // Soft scuff clusters break up broad uniform patches without repeating
  // a harsh scratch at every UV seam.
  for (let j = 0; j < 26; j++) {
    const x = rng() * size, y = rng() * size, radius = 8 + rng() * 64;
    const mark = ctx.createRadialGradient(x, y, 0, x, y, radius);
    mark.addColorStop(0, j % 3 ? '#130e0b24' : '#faffec3a');
    mark.addColorStop(1, '#756b6400');
    ctx.fillStyle = mark;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  const map = new THREE.CanvasTexture(base);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;
  return map;
}

const editions = ['ARC', 'NIGHT', 'DELTA', 'DUNE', 'NOVA', 'CINDER', 'ION', 'RIDGE', 'ATLAS', 'FERRO'];

function printAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 128 * editions.length;
  const c = canvas.getContext('2d');
  editions.forEach((name, i) => {
    c.save(); c.translate(0, 128 * i);
    c.fillStyle = '#e0eaef';
    c.font = 'bold 56px sans-serif'; c.fillText(name, 135, 68);
    c.font = 'bold 27px monospace'; c.fillText('MW   /   ' + String(i + 1).padStart(2, '0'), 137, 101);
    for (let j = 0; j < 9; j++) c.fillRect(400 + j * 11, 28, 4 + (5 * j) % 6, 70);
    c.transform(1, 0, -0.34, 1, 33, 0);
    for (let j = 0; j < 3; j++) {
      c.fillStyle = j === 2 ? '#ffae47' : '#c7d2d4';
      c.fillRect(17 + j * 31, 27, 21, 73);
    }
    c.restore();
    c.fillStyle = ['#ffa648', '#64cbf4', '#61d8b8', '#efa332', '#ef7357'][i % 5];
    c.fillRect(22, i * 128 + 111, 474, 5);
  });
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map, alphaTest: 0.35, roughness: 0.52, metalness: 0.3 });
}

function mats() {
  if (MAT) return MAT;
  const steel = applyFinish(finish('metal', 3181), 'metal'), rubber = finish('polymer', 871);
  const coat = (color, roughness, metalness, map = steel) => new THREE.MeshStandardMaterial({
    vertexColors: true, envMapIntensity: map === rubber ? 0.72 : 1.23,
    color, roughness, metalness, map, roughnessMap: map, bumpMap: map, bumpScale: map === rubber ? 0.00035 : 0.00021,
  });
  MAT = {
    gunMetal: coat(0x68737c, 0.48, 0.75),
    blued: coat(0x34404e, 0.43, 0.74),
    polymer: coat(0x302f2d, 0.86, 0.04, rubber),
    steel: coat(0xa4b0b5, 0.33, 0.93),
    wood: coat(0xa4582f, 0.62, 0.08, finish('wood', 129)),
    bakelite: coat(0x763924, 0.58, 0.09, rubber),
    olive: coat(0x5c6945, 0.81, 0.16, rubber),
    tan: coat(0xa99676, 0.87, 0.08, rubber),
    anodizedTan: coat(0xb89766, 0.57, 0.67),
    recess: new THREE.MeshStandardMaterial({ color: 0x0c1014, roughness: 0.95 }),
    lens: new THREE.MeshPhysicalMaterial({ color: 0x105378, roughness: 0.12, metalness: 0.66, emissive: 0x062237, clearcoat: 1, clearcoatRoughness: 0.04, iridescence: 0.75 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x21a3ae, roughness: 0.08, metalness: 0.48, transparent: true, opacity: 0.46, depthWrite: false }),
    redDot: new THREE.MeshBasicMaterial({ color: 0xff4622 }),
    brass: coat(0xd9a054, 0.46, 0.84),
    warhead: coat(0x414c32, 0.65, 0.3),
    blade: coat(0xe1eaf0, 0.29, 0.8),
    print: printAtlas(),
  };
  return MAT;
}

function mesh(parent, geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
  parent.add(m);
  return m;
}

// Atlas on an independent, alpha-tested plane so it batches with other markings.
function stamp(parent, id, width, x, y, z) {
  const plane = new THREE.PlaneGeometry(width, width / 4);
  const uv = plane.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - (id + 1 - uv.getY(i)) / editions.length);
  mesh(parent, plane, MAT.print, x, y, z, 0, -HALF_PI);
}

function box(parent, w, h, d, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  return mesh(parent, boxGeo(w, h, d, TILE), mat, x, y, z, rx, ry, rz);
}

function bevelBox(parent, w, h, d, mat, x = 0, y = 0, z = 0, r = 0.002) {
  return mesh(parent, beveledBoxGeo(w, h, d, r, TILE), mat, x, y, z);
}

// A cut silhouette in the side plane gives cases, insets and pads deeper,
// shaped edges. Optional inner contours form true openings in optic shrouds.
function profile(parent, mat, depth, points, x = 0, bevel = 0.001, hole = null, face = false) {
  bevel = Math.min(bevel, depth * 0.4);
  const path = p => p.map(([u, v]) => new THREE.Vector2(u, v));
  const shape = new THREE.Shape(path(points));
  if (hole) shape.holes.push(new THREE.Path(path(hole)));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: depth - 2 * bevel, bevelEnabled: bevel > 0, bevelSegments: 1, bevelThickness: bevel, bevelSize: bevel,
  });
  g.translate(0, 0, bevel - depth / 2);
  if (!face) g.rotateY(-HALF_PI);
  const { position: p, normal: n, uv } = g.attributes;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(n.getX(i)), nz = Math.abs(n.getZ(i));
    const major = Math.max(nx, Math.abs(n.getY(i)), nz);
    uv.setXY(i, (major === nx ? p.getY(i) : p.getX(i)) / TILE, (major === nz && nx < nz ? p.getY(i) : p.getZ(i)) / TILE);
  }
  return mesh(parent, g, mat, face ? 0 : x, 0, face ? x : 0);
}

// Cylinder along Z, with a continuous axial brushed finish.
function cyl(parent, r1, r2, len, mat, x = 0, y = 0, z = 0, seg = 20) {
  const geo = new THREE.CylinderGeometry(r1, r2, len, seg);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (r1 + r2) * Math.PI / TILE, uv.getY(i) * len / TILE);
  return mesh(parent, geo, mat, x, y, z, HALF_PI);
}

function marker(parent, name, x, y, z) {
  const o = new THREE.Object3D();
  o.name = name; o.position.set(x, y, z);
  parent.add(o);
  return o;
}

function sidePin(parent, x, y, z, M, radius = 0.0035) {
  const sign = Math.sign(x);
  // Only the outward faces of the washer and inset are visible.
  mesh(parent, new THREE.CircleGeometry(radius * 1.2, 12), M.recess, x + sign * 0.0003, y, z, 0, sign * HALF_PI);
  cyl(parent, radius, radius, 0.0018, M.gunMetal, x + sign * 0.0003, y, z, 10).rotation.set(0, 0, HALF_PI);
  mesh(parent, new THREE.CircleGeometry(radius * 0.47, 6), M.recess, x + sign * 0.0014, y, z, 0, sign * HALF_PI);
}

function hoop(parent, mat, x, y, z, r, thickness) {
  return mesh(parent, new THREE.TorusGeometry(r, thickness, 6, 22), mat, x, y, z);
}

function ironSight(parent, z, y, M, front = false) {
  bevelBox(parent, 0.028, 0.012, 0.023, M.gunMetal, 0, y - 0.019, z);
  bevelBox(parent, 0.012, 0.012, 0.014, M.blued, 0, y - 0.013, z);
  hoop(parent, M.blued, 0, y, z, front ? 0.012 : 0.008, 0.0026);
  if (front) box(parent, 0.0025, 0.013, 0.003, M.gunMetal, 0, y - 0.007, z);
  else for (const side of SIDES) {
    bevelBox(parent, 0.004, 0.023, 0.019, M.gunMetal, side * 0.012, y - 0.004, z);
    sidePin(parent, side * 0.014, y - 0.006, z, M);
  }
}

function rail(parent, len, x, y, z, M) {
  bevelBox(parent, 0.022, 0.008, len, M.blued, x, y, z);
  const tooth = beveledBoxGeo(0.025, 0.006, 0.005, 0.00085, TILE);
  for (let i = 0; i < Math.floor(len / 0.01); i++) {
    mesh(parent, tooth, M.gunMetal, x, y + 0.006, z - len / 2 + i * 0.01 + 0.005);
  }
}

// A continuous curved outline replaces the stack of rectangular blocks. The
// stamped ribs and end cap remain in the existing animation group's space.
function curvedMag(parent, M, mat, segs, w, h, d, curve, x, y, z) {
  const mag = new THREE.Group();
  mag.position.set(x, y, z);
  const ribbon = (depth, offset, width, material, px, bevel) => {
    const edge = sign => Array.from({ length: segs + 1 }, (_, i) => {
      const t = Math.max(0, i - 0.5);
      return [offset + sign * width / 2 - t * t * curve, h * (0.5 - i)];
    });
    profile(mag, material, depth, [...edge(-1), ...edge(1).reverse()], px, bevel);
  };
  ribbon(w, 0, d, mat, 0, 0.0015);
  for (const side of SIDES) for (const offset of [-0.24, 0.24]) {
    ribbon(0.002, offset * d, d * 0.09, M.blued, side * w / 2, 0.0005);
  }
  bevelBox(mag, w + 0.005, 0.012, d + 0.01, M.gunMetal, 0, -(segs - 0.5) * h, -((segs - 0.5) ** 2) * curve);
  parent.add(mag);
  return mag;
}

function optic(g, M, y, z, wide) {
  const half = wide ? 0.023 : 0.021;
  const frame = (w, h, c) => [
    [-w, y - h], [w, y - h], [w, y + h - c], [w - c, y + h], [c - w, y + h], [-w, y + h - c],
  ];
  const inner = frame(half - 0.004, 0.017, 0.006);
  profile(g, M.blued, 0.047, frame(half, 0.022, 0.009), z, 0.0008, inner, true);
  profile(g, M.gunMetal, 0.006, frame(half + 0.0015, 0.0235, 0.009), z + 0.022, 0.0006, inner, true);
  profile(g, M.glass, 0.001, inner, z - 0.005, 0, null, true);
  bevelBox(g, 0.049, 0.013, 0.082, M.gunMetal, 0, y - 0.025, z);
  bevelBox(g, 0.042, 0.016, 0.027, M.blued, 0, y - 0.015, z - 0.036);
  for (const side of SIDES) {
    bevelBox(g, 0.006, 0.015, 0.052, M.polymer, side * 0.024, y - 0.021, z - 0.002);
    for (const dz of [-0.018, 0.012]) sidePin(g, side * 0.027, y - 0.021, z + dz, M, 0.004);
  }
  // Recessed battery cap, windage screw and torque markings.
  for (const side of SIDES) {
    const x = side * (half + 0.003);
    cyl(g, 0.011, 0.011, 0.008, M.gunMetal, x, y, z, 16).rotation.set(0, 0, HALF_PI);
    cyl(g, 0.009, 0.009, 0.002, M.blued, x + side * 0.004, y, z, 16).rotation.set(0, 0, HALF_PI);
    box(g, 0.001, 0.002, 0.012, M.steel, x + side * 0.005, y, z, -0.6);
    for (let i = 0; i < 4; i++) box(g, 0.001, 0.003, 0.0015, M.steel, x, y + 0.011, z - 0.006 + i * 0.004);
  }
  mesh(g, new THREE.CircleGeometry(0.0011, 12), M.redDot, 0, y, z - 0.004);
  if (wide) mesh(g, new THREE.RingGeometry(0.0045, 0.005, 24), M.redDot, 0, y, z - 0.004);
}

// Reflective face with stepped rings and a curved, tinted inset.
function eyepiece(g, M, x, y, z, r) {
  cyl(g, r, r * 0.96, 0.012, M.blued, x, y, z - 0.006, 32);
  cyl(g, r * 0.84, r * 0.84, 0.002, M.recess, x, y, z, 32);
  hoop(g, M.gunMetal, x, y, z, r * 0.92, r * 0.068);
  hoop(g, M.blued, x, y, z + 0.001, r * 0.75, r * 0.058);
  const lens = mesh(g, new THREE.SphereGeometry(r * 0.715, 24, 10, 0, Math.PI * 2, 0, HALF_PI), M.lens, x, y, z + 0.0013, HALF_PI);
  lens.scale.y = 0.24;
}

function sleeve(parent, mat, y, z, radius, length, n = 18) {
  for (let i = 0; i < n; i++) {
    const a = i * Math.PI * 2 / n;
    box(parent, 0.002, radius * 2.7 / n, length, mat, Math.cos(a) * radius, y + Math.sin(a) * radius, z, 0, 0, a);
  }
}

function foot(parent, M, z, y, height, width) {
  bevelBox(parent, width, height, 0.018, M.polymer, 0, y, z, 0.004);
  for (let i = -4; i <= 4; i++) box(parent, width - 0.005, 0.004, 0.004, M.recess, 0, y + height * 0.10 * i, z + 0.009);
}

const builders = {
  glock(g, M) {
    const slide = new THREE.Group(); slide.name = 'slide'; g.add(slide);
    const cut = [[-0.015, 0.037], [0.015, 0.037], [0.015, 0.058], [0.009, 0.068], [-0.009, 0.068], [-0.015, 0.058]];
    profile(slide, M.gunMetal, 0.191, cut, -0.035, 0.0013, null, true);
    bevelBox(slide, 0.015, 0.002, 0.041, M.blued, 0, 0.069, -0.012);
    bevelBox(slide, 0.011, 0.0018, 0.034, M.steel, 0, 0.0697, -0.012);
    for (const side of SIDES) {
      for (const start of [-0.124, 0.018]) for (let i = 0; i < 6; i++) {
        const z = start + i * 0.006;
        bevelBox(slide, 0.003, 0.020, 0.0034, M.blued, side * 0.016, 0.049, z, 0.0005).rotation.x = 0.23;
      }
      bevelBox(slide, 0.008, 0.009, 0.010, M.blued, side * 0.008, 0.073, 0.052, 0.0015);
      cyl(slide, 0.00155, 0.00155, 0.001, M.steel, side * 0.008, 0.073, 0.057, 12);
      sidePin(g, side * 0.016, 0.023, 0.001, M);
    }
    for (let i = 0; i < 3; i++) {
      const z = -0.097 + i * 0.021;
      bevelBox(slide, 0.013, 0.0014, 0.012, M.recess, 0, 0.068, z);
      bevelBox(slide, 0.009, 0.001, 0.009, M.brass, 0, 0.0684, z);
    }
    stamp(slide, 0, 0.063, -0.0165, 0.049, -0.042);
    bevelBox(slide, 0.005, 0.008, 0.011, M.blued, 0, 0.073, -0.12, 0.0009);
    cyl(slide, 0.00125, 0.00125, 0.001, M.redDot, 0, 0.0735, -0.1144, 10);
    bevelBox(slide, 0.023, 0.022, 0.003, M.recess, 0, 0.048, 0.061);
    bevelBox(slide, 0.020, 0.019, 0.002, M.blued, 0, 0.048, 0.0624);
    for (let i = 0; i < 4; i++) box(slide, 0.016, 0.001, 0.001, M.gunMetal, 0, 0.042 + i * 0.0023, 0.0635);
    cyl(slide, 0.0027, 0.0027, 0.002, M.brass, 0, 0.054, 0.063, 12);
    cyl(g, 0.008, 0.008, 0.020, M.blued, 0, 0.054, -0.13);
    cyl(g, 0.005, 0.005, 0.001, M.recess, 0, 0.054, -0.14);
    bevelBox(g, 0.027, 0.008, 0.169, M.blued, 0, 0.034, -0.034);
    profile(g, M.polymer, 0.032, [
      [-0.128, 0.032], [0.048, 0.032], [0.061, 0.025], [0.052, 0.014], [0.077, -0.085],
      [0.028, -0.090], [0.004, 0.002], [-0.049, 0.012], [-0.108, 0.012], [-0.128, 0.018],
    ], 0, 0.002);
    for (const side of SIDES) {
      bevelBox(g, 0.003, 0.081, 0.037, M.blued, side * 0.016, -0.041, 0.040).rotation.x = -0.24;
      bevelBox(g, 0.004, 0.007, 0.020, M.gunMetal, side * 0.017, 0.028, 0.024);
    }
    profile(g, M.polymer, 0.011, [[-0.057, 0.014], [-0.05, -0.013], [0.014, -0.014], [0.014, 0.014]],
      0, 0.001, [[-0.049, 0.008], [-0.044, -0.007], [0.006, -0.008], [0.006, 0.008]]);
    box(g, 0.005, 0.018, 0.005, M.blued, 0, 0.002, -0.014, 0.3);
    const mag = new THREE.Group(); mag.name = 'mag'; g.add(mag);
    // A solid silhouette for the separate animated pieces during the exchange.
    bevelBox(mag, 0.023, 0.087, 0.034, M.gunMetal, 0, -0.052, 0.044, 0.003).rotation.x = -0.22;
    bevelBox(mag, 0.033, 0.004, 0.049, M.brass, 0, -0.087, 0.053).rotation.x = -0.07;
    bevelBox(mag, 0.036, 0.014, 0.056, M.blued, 0, -0.094, 0.053, 0.003).rotation.x = -0.07;
    marker(g, 'muzzle', 0, 0.055, -0.14);
    marker(g, 'eject', 0.02, 0.06, -0.01);
  },

  mp5(g, M) {
    bevelBox(g, 0.043, 0.052, 0.29, M.gunMetal, 0, 0.029, -0.05, 0.005);
    cyl(g, 0.022, 0.022, 0.29, M.blued, 0, 0.055, -0.05);
    cyl(g, 0.026, 0.026, 0.277, M.gunMetal, 0, 0.045, -0.33, 24);
    cyl(g, 0.027, 0.026, 0.015, M.blued, 0, 0.045, -0.47, 24);
    cyl(g, 0.012, 0.012, 0.002, M.recess, 0, 0.045, -0.478);
    for (const z of [-0.447, -0.431, -0.363, -0.351]) cyl(g, 0.027, 0.027, 0.003, M.blued, 0, 0.045, z);
    sleeve(g, M.blued, 0.045, -0.393, 0.026, 0.046);
    profile(g, M.polymer, 0.056, [[-0.332, 0.042], [-0.315, 0.052], [-0.193, 0.051], [-0.171, -0.006], [-0.329, -0.011]], 0, 0.004);
    for (let i = 0; i < 10; i++) bevelBox(g, 0.060, 0.050, 0.006, M.blued, 0, 0.018, -0.322 + i * 0.013);
    ironSight(g, -0.196, 0.098, M, true);
    ironSight(g, 0.058, 0.101, M);
    for (const side of SIDES) {
      bevelBox(g, 0.003, 0.008, 0.221, M.blued, side * 0.022, 0.039, -0.052);
      for (const z of [-0.082, 0.072]) sidePin(g, side * 0.022, 0.021, z, M);
    }
    stamp(g, 1, 0.071, -0.0218, 0.022, -0.018);
    bevelBox(g, 0.007, 0.009, 0.081, M.blued, -0.025, 0.059, -0.155);
    bevelBox(g, 0.022, 0.012, 0.021, M.gunMetal, -0.036, 0.059, -0.139);
    profile(g, M.polymer, 0.035, [[-0.081, 0.012], [0.067, 0.012], [0.091, -0.088], [0.047, -0.092], [0.028, -0.012], [-0.081, -0.012]], 0, 0.0025);
    profile(g, M.polymer, 0.013, [[-0.034, 0], [-0.029, -0.037], [0.041, -0.037], [0.033, 0]],
      0, 0.001, [[-0.025, -0.008], [-0.021, -0.029], [0.033, -0.029], [0.025, -0.008]]);
    for (const side of SIDES) cyl(g, 0.006, 0.006, 0.16, M.gunMetal, side * 0.015, 0.030, 0.17, 10);
    bevelBox(g, 0.048, 0.079, 0.029, M.blued, 0, 0.016, 0.097, 0.005);
    bevelBox(g, 0.045, 0.095, 0.031, M.polymer, 0, 0.01, 0.26, 0.005);
    foot(g, M, 0.279, 0.01, 0.103, 0.046);
    curvedMag(g, M, M.gunMetal, 5, 0.022, 0.032, 0.038, 0.003, 0, -0.01, -0.06).name = 'mag';
    marker(g, 'muzzle', 0, 0.045, -0.48);
    marker(g, 'eject', 0.025, 0.06, -0.06);
  },

  ump45(g, M) {
    // Slab-sided polymer receiver, straight .45 magazine and open folding stock
    // give the UMP a different silhouette from the MP5, even as a ground pickup.
    bevelBox(g, 0.054, 0.073, 0.31, M.polymer, 0, 0.037, -0.035, 0.003);
    bevelBox(g, 0.049, 0.036, 0.135, M.polymer, 0, -0.01, 0.015);
    bevelBox(g, 0.055, 0.065, 0.11, M.polymer, 0, 0.025, -0.245);
    bevelBox(g, 0.042, 0.027, 0.063, M.polymer, 0, -0.01, -0.086);
    rail(g, 0.29, 0, 0.078, -0.053, M);
    rail(g, 0.11, 0, -0.013, -0.242, M);
    for (const side of SIDES) {
      for (let i = 0; i < 4; i++) {
        box(g, 0.002, 0.012, 0.012, M.recess, side * 0.028, 0.046, -0.286 + i * 0.026);
      }
      box(g, 0.002, 0.006, 0.185, M.gunMetal, side * 0.028, 0.005, -0.087);
      sidePin(g, side * 0.028, 0.026, 0.072, M);
      sidePin(g, side * 0.029, 0.018, -0.2, M);
    }
    profile(g, M.blued, 0.003, [[-0.071, 0.015], [0.046, 0.015], [0.072, 0.048], [0.072, 0.061], [-0.056, 0.061]], -0.028);
    stamp(g, 2, 0.091, -0.0299, 0.038, -0.006);
    for (let i = 0; i < 5; i++) {
      bevelBox(g, 0.004, 0.036, 0.004, M.gunMetal, -0.027, 0.04, 0.076 + i * 0.008).rotation.x = 0.38;
    }
    for (const side of SIDES) sidePin(g, side * 0.026, 0.048, 0.137, M, 0.006);
    bevelBox(g, 0.042, 0.009, 0.023, M.blued, 0, 0.066, 0.134);
    for (const z of [0.128, 0.137]) box(g, 0.033, 0.002, 0.003, M.gunMetal, 0, 0.071, z);
    // Charging slot and ejector stay on opposite sides of the receiver.
    box(g, 0.002, 0.011, 0.107, M.recess, -0.028, 0.055, -0.143);
    box(g, 0.016, 0.008, 0.018, M.gunMetal, -0.034, 0.055, -0.17);
    box(g, 0.002, 0.018, 0.073, M.recess, 0.028, 0.047, -0.045);
    box(g, 0.0022, 0.009, 0.049, M.steel, 0.029, 0.047, -0.035);
    cyl(g, 0.013, 0.013, 0.102, M.blued, 0, 0.04, -0.33, 16);
    cyl(g, 0.018, 0.018, 0.038, M.gunMetal, 0, 0.04, -0.386, 12);
    cyl(g, 0.01, 0.01, 0.001, M.recess, 0, 0.04, -0.406, 14);
    for (let i = 0; i < 3; i++) box(g, 0.037, 0.005, 0.004, M.recess, 0, 0.04, -0.378 - i * 0.009);
    bevelBox(g, 0.02, 0.044, 0.021, M.gunMetal, 0, 0.074, -0.265);
    ironSight(g, -0.265, 0.113, M, true);
    ironSight(g, 0.069, 0.109, M);

    const grip = bevelBox(g, 0.032, 0.099, 0.044, M.polymer, 0, -0.056, 0.054, 0.003);
    grip.rotation.x = -0.23;
    for (let i = 0; i < 4; i++) box(g, 0.033, 0.003, 0.045, M.gunMetal, 0, -0.028 - i * 0.02, 0.048 + i * 0.0045, -0.23);
    box(g, 0.008, 0.007, 0.064, M.polymer, 0, -0.037, -0.006);
    box(g, 0.008, 0.03, 0.007, M.polymer, 0, -0.022, -0.034);
    box(g, 0.004, 0.024, 0.005, M.blued, 0, -0.023, 0.007, 0.28);
    box(g, 0.004, 0.007, 0.023, M.gunMetal, -0.029, 0.012, 0.036, 0.4);

    bevelBox(g, 0.05, 0.077, 0.031, M.gunMetal, 0, 0.026, 0.135);
    bevelBox(g, 0.041, 0.027, 0.215, M.polymer, 0, 0.05, 0.256);
    const strut = bevelBox(g, 0.027, 0.018, 0.202, M.polymer, 0, -0.016, 0.249);
    strut.rotation.x = 0.18;
    bevelBox(g, 0.043, 0.103, 0.032, M.polymer, 0, 0.007, 0.366, 0.004);
    box(g, 0.046, 0.105, 0.007, M.recess, 0, 0.007, 0.383);
    for (let i = 0; i < 5; i++) box(g, 0.047, 0.004, 0.002, M.gunMetal, 0, -0.03 + i * 0.018, 0.388);

    const mag = new THREE.Group(); mag.name = 'mag'; mag.position.set(0, -0.018, -0.086); g.add(mag);
    bevelBox(mag, 0.027, 0.198, 0.043, M.polymer, 0, -0.088, 0, 0.002);
    for (const side of SIDES) {
      box(mag, 0.002, 0.148, 0.006, M.recess, side * 0.014, -0.095, -0.009);
      box(mag, 0.002, 0.148, 0.006, M.recess, side * 0.014, -0.095, 0.009);
    }
    bevelBox(mag, 0.033, 0.014, 0.051, M.gunMetal, 0, -0.187, 0, 0.001);
    marker(g, 'muzzle', 0, 0.04, -0.409);
    marker(g, 'eject', 0.033, 0.047, -0.045);
  },

  scar(g, M) {
    // Two-tone anodized upper, folding adjustable stock and uninterrupted rail.
    bevelBox(g, 0.056, 0.063, 0.435, M.anodizedTan, 0, 0.039, -0.098, 0.0035);
    bevelBox(g, 0.05, 0.043, 0.196, M.tan, 0, -0.013, 0.009, 0.003);
    bevelBox(g, 0.051, 0.047, 0.08, M.tan, 0, -0.035, -0.075);
    rail(g, 0.43, 0, 0.075, -0.098, M);
    rail(g, 0.133, 0, 0.002, -0.247, M);
    for (const side of SIDES) {
      box(g, 0.006, 0.017, 0.122, M.gunMetal, side * 0.03, 0.022, -0.247);
      for (let i = 0; i < 8; i++) box(g, 0.008, 0.024, 0.005, M.blued, side * 0.033, 0.022, -0.3 + i * 0.015);
      for (let i = 0; i < 5; i++) box(g, 0.002, 0.01, 0.014, M.recess, side * 0.029, 0.054, -0.283 + i * 0.029);
      for (const z of [-0.293, -0.179, 0.066]) sidePin(g, side * 0.029, 0.018, z, M);
    }
    box(g, 0.002, 0.013, 0.153, M.recess, -0.029, 0.044, -0.069);
    box(g, 0.019, 0.009, 0.021, M.gunMetal, -0.038, 0.044, -0.065);
    box(g, 0.002, 0.019, 0.083, M.recess, 0.029, 0.04, -0.033);
    box(g, 0.0022, 0.009, 0.052, M.blued, 0.03, 0.039, -0.019);
    cyl(g, 0.011, 0.011, 0.218, M.blued, 0, 0.032, -0.404, 16);
    bevelBox(g, 0.027, 0.029, 0.044, M.gunMetal, 0, 0.043, -0.337);
    cyl(g, 0.017, 0.017, 0.056, M.gunMetal, 0, 0.032, -0.536, 12);
    for (let i = 0; i < 3; i++) box(g, 0.035, 0.008, 0.005, M.recess, 0, 0.032, -0.524 - i * 0.013);
    cyl(g, 0.008, 0.008, 0.001, M.recess, 0, 0.032, -0.565, 12);
    ironSight(g, -0.297, 0.108, M, true);
    ironSight(g, 0.089, 0.108, M);

    optic(g, M, 0.113, -0.05, true);
    bevelBox(g, 0.002, 0.022, 0.089, M.blued, -0.0283, 0.048, 0.062);
    stamp(g, 3, 0.078, -0.0295, 0.048, 0.062);
    for (const side of SIDES) {
      bevelBox(g, 0.005, 0.005, 0.176, M.tan, side * 0.028, 0.027, 0.005);
      bevelBox(g, 0.005, 0.030, 0.018, M.anodizedTan, side * 0.028, 0.035, 0.136);
      for (const z of [-0.127, -0.093, 0.098]) sidePin(g, side * 0.029, 0.017, z, M);
    }
    bevelBox(g, 0.044, 0.005, 0.02, M.anodizedTan, 0, 0.067, 0.135);
    for (let i = 0; i < 5; i++) bevelBox(g, 0.054, 0.003, 0.006, M.recess, 0, 0.084, 0.202 + i * 0.012);

    const grip = bevelBox(g, 0.032, 0.101, 0.047, M.polymer, 0, -0.065, 0.065, 0.003);
    grip.rotation.x = -0.28;
    for (let i = 0; i < 4; i++) box(g, 0.034, 0.003, 0.045, M.recess, 0, -0.038 - i * 0.018, 0.058 + i * 0.005, -0.28);
    box(g, 0.008, 0.006, 0.063, M.tan, 0, -0.039, 0.0);
    box(g, 0.008, 0.027, 0.007, M.tan, 0, -0.025, -0.031);
    box(g, 0.004, 0.025, 0.005, M.blued, 0, -0.023, 0.008, 0.32);
    box(g, 0.005, 0.009, 0.027, M.gunMetal, -0.028, -0.006, 0.049, 0.4);
    bevelBox(g, 0.058, 0.072, 0.032, M.tan, 0, 0.03, 0.137, 0.003);
    bevelBox(g, 0.047, 0.039, 0.186, M.tan, 0, 0.043, 0.239, 0.004);
    bevelBox(g, 0.053, 0.028, 0.12, M.polymer, 0, 0.071, 0.242, 0.004);
    const lowerStock = bevelBox(g, 0.037, 0.039, 0.135, M.tan, 0, -0.003, 0.281, 0.004);
    lowerStock.rotation.x = 0.15;
    bevelBox(g, 0.054, 0.122, 0.047, M.tan, 0, 0.014, 0.352, 0.005);
    bevelBox(g, 0.057, 0.126, 0.015, M.polymer, 0, 0.014, 0.382, 0.003);
    for (let i = 0; i < 4; i++) box(g, 0.058, 0.003, 0.018, M.recess, 0, -0.025 + i * 0.023, 0.382);
    sidePin(g, -0.03, 0.038, 0.141, M, 0.008);
    sidePin(g, 0.03, 0.038, 0.141, M, 0.008);

    const mag = curvedMag(g, M, M.gunMetal, 8, 0.027, 0.021, 0.064, 0.0007, 0, -0.04, -0.076);
    mag.name = 'mag';
    marker(g, 'muzzle', 0, 0.032, -0.568);
    marker(g, 'eject', 0.033, 0.04, -0.033);
  },

  nova(g, M) {
    profile(g, M.gunMetal, 0.046, [
      [-0.13, -0.001], [0.068, -0.001], [0.102, 0.022], [0.085, 0.046],
      [0.062, 0.059], [-0.13, 0.059],
    ], 0, 0.003);
    cyl(g, 0.017, 0.017, 0.205, M.blued, 0, 0.05, -0.032);
    cyl(g, 0.014, 0.014, 0.52, M.blued, 0, 0.05, -0.39, 24);
    cyl(g, 0.013, 0.013, 0.42, M.gunMetal, 0, 0.018, -0.33);
    for (const z of [-0.537, -0.156]) bevelBox(g, 0.035, 0.057, 0.015, M.gunMetal, 0, 0.033, z, 0.006);
    for (const z of [-0.647, -0.632]) cyl(g, 0.015, 0.015, 0.006, M.gunMetal, 0, 0.05, z);
    bevelBox(g, 0.009, 0.005, 0.592, M.gunMetal, 0, 0.066, -0.348);
    bevelBox(g, 0.004, 0.006, 0.012, M.redDot, 0, 0.071, -0.632);
    for (let i = 0; i < 14; i++) box(g, 0.011, 0.005, 0.009, M.blued, 0, 0.065, -0.611 + i * 0.037);
    rail(g, 0.106, 0, 0.071, -0.022, M);
    for (const side of SIDES) {
      for (const z of [-0.106, 0.053]) sidePin(g, side * 0.0235, 0.032, z, M, 0.005);
      bevelBox(g, 0.003, 0.006, 0.162, M.blued, side * 0.023, 0.012, -0.027);
    }
    stamp(g, 4, 0.094, -0.0234, 0.037, -0.036);
    const pump = new THREE.Group(); pump.name = 'pump'; g.add(pump);
    cyl(pump, 0.026, 0.026, 0.169, M.polymer, 0, 0.019, -0.3);
    for (let i = 0; i < 12; i++) cyl(pump, 0.028, 0.028, 0.006, M.blued, 0, 0.019, -0.369 + i * 0.0125, 16);
    for (const z of [-0.376, -0.222]) cyl(pump, 0.028, 0.028, 0.004, M.brass, 0, 0.019, z);
    profile(g, M.polymer, 0.045, [
      [0.070, 0.045], [0.123, 0.014], [0.18, 0.023], [0.421, 0.013], [0.421, -0.080],
      [0.219, -0.035], [0.145, -0.048], [0.065, -0.004],
    ], 0, 0.0035);
    for (const side of SIDES) {
      profile(g, M.blued, 0.004, [[0.185, 0.012], [0.389, 0.003], [0.376, -0.042], [0.204, -0.023]], side * 0.023);
    }
    profile(g, M.blued, 0.014, [[0.011, 0.002], [0.027, -0.035], [0.091, -0.032], [0.091, 0.002]],
      0, 0.001, [[0.022, -0.003], [0.031, -0.027], [0.084, -0.025], [0.081, -0.003]]);
    foot(g, M, 0.428, -0.033, 0.102, 0.05);
    const mag = new THREE.Group(); mag.name = 'mag'; g.add(mag);
    cyl(mag, 0.01, 0.01, 0.06, M.bakelite, 0, -0.005, 0.02, 10);
    cyl(mag, 0.0105, 0.0105, 0.012, M.brass, 0, -0.005, 0.055, 10);
    marker(g, 'muzzle', 0, 0.05, -0.66);
    marker(g, 'eject', 0.026, 0.05, -0.02);
  },

  ak47(g, M) {
    bevelBox(g, 0.045, 0.064, 0.323, M.gunMetal, 0, 0.022, -0.02, 0.004);
    cyl(g, 0.021, 0.021, 0.30, M.blued, 0, 0.052, 0.005, 28);
    for (const z of [-0.084, -0.047, 0.035, 0.081, 0.135]) {
      cyl(g, 0.022, 0.022, 0.005, M.gunMetal, 0, 0.052, z, 24);
    }
    cyl(g, 0.018, 0.020, 0.006, M.gunMetal, 0, 0.052, 0.156);
    bevelBox(g, 0.016, 0.012, 0.012, M.blued, 0, 0.056, 0.162);
    bevelBox(g, 0.011, 0.006, 0.006, M.gunMetal, 0, 0.056, 0.168);
    for (const side of SIDES) {
      bevelBox(g, 0.004, 0.007, 0.262, M.blued, side * 0.022, 0.042, 0.008);
      for (const z of [-0.151, -0.128, -0.058, 0.066, 0.12]) sidePin(g, side * 0.023, 0.024, z, M, 0.004);
      bevelBox(g, 0.003, 0.012, 0.047, M.blued, side * 0.022, 0.008, -0.078);
    }
    stamp(g, 5, 0.086, -0.0228, 0.021, 0.002);
    cyl(g, 0.012, 0.011, 0.44, M.blued, 0, 0.035, -0.39);
    cyl(g, 0.012, 0.012, 0.26, M.gunMetal, 0, 0.065, -0.298);
    cyl(g, 0.019, 0.019, 0.201, M.wood, 0, 0.063, -0.261, 24);
    profile(g, M.wood, 0.054, [
      [-0.373, 0.041], [-0.169, 0.041], [-0.17, -0.006], [-0.270, -0.010], [-0.37, 0.002],
    ], 0, 0.004);
    for (const z of [-0.365, -0.176]) {
      bevelBox(g, 0.058, 0.052, 0.015, M.blued, 0, 0.020, z);
      cyl(g, 0.021, 0.021, 0.015, M.blued, 0, 0.063, z);
    }
    for (const side of SIDES) {
      bevelBox(g, 0.003, 0.010, 0.129, M.bakelite, side * 0.0265, 0.016, -0.27);
      for (let i = 0; i < 5; i++) bevelBox(g, 0.003, 0.006, 0.017, M.blued, side * 0.025, 0.041, -0.323 + i * 0.03);
    }
    profile(g, M.gunMetal, 0.021, [[-0.462, 0.034], [-0.425, 0.072], [-0.411, 0.068], [-0.414, 0.035]]);
    for (const z of [-0.432, -0.553, -0.584]) cyl(g, 0.015, 0.015, 0.012, M.gunMetal, 0, 0.035, z);
    bevelBox(g, 0.015, 0.043, 0.023, M.gunMetal, 0, 0.060, -0.552);
    ironSight(g, -0.552, 0.096, M, true);
    cyl(g, 0.016, 0.014, 0.06, M.gunMetal, 0, 0.035, -0.64);
    bevelBox(g, 0.032, 0.017, 0.066, M.gunMetal, 0, 0.078, -0.12);
    for (const side of SIDES) {
      bevelBox(g, 0.010, 0.011, 0.016, M.blued, side * 0.010, 0.089, -0.098);
      for (let i = 0; i < 5; i++) box(g, 0.006, 0.001, 0.002, M.steel, side * 0.009, 0.0866, -0.14 + 0.006 * i);
    }
    bevelBox(g, 0.012, 0.012, 0.03, M.steel, 0.028, 0.035, -0.07);
    bevelBox(g, 0.004, 0.018, 0.14, M.gunMetal, 0.024, 0.025, 0.03);
    bevelBox(g, 0.034, 0.1, 0.045, M.bakelite, 0, -0.04, 0.07, 0.006).rotation.x = -0.32;
    profile(g, M.blued, 0.012, [[-0.023, 0], [-0.018, -0.032], [0.051, -0.034], [0.048, 0]],
      0, 0.001, [[-0.016, -0.004], [-0.010, -0.025], [0.041, -0.026], [0.041, -0.004]]);
    box(g, 0.004, 0.022, 0.004, M.blued, 0, -0.012, 0.005, 0.3);
    profile(g, M.wood, 0.043, [
      [0.127, 0.040], [0.205, 0.021], [0.236, 0.036], [0.405, 0.031],
      [0.405, -0.068], [0.204, -0.022], [0.127, -0.008],
    ], 0, 0.004);
    bevelBox(g, 0.048, 0.051, 0.017, M.blued, 0, 0.016, 0.144);
    foot(g, M, 0.413, -0.018, 0.106, 0.046);
    const mag = curvedMag(g, M, M.bakelite, 6, 0.028, 0.033, 0.07, 0.0031, 0, -0.022, -0.07);
    mag.name = 'mag';
    marker(g, 'muzzle', 0, 0.035, -0.68);
    marker(g, 'eject', 0.026, 0.05, -0.04);
  },

  m4a4(g, M) {
    bevelBox(g, 0.043, 0.055, 0.25, M.gunMetal, 0, 0.035, -0.04, 0.007);
    profile(g, M.blued, 0.042, [
      [-0.124, 0.019], [0.084, 0.019], [0.087, -0.014], [0.024, -0.026],
      [-0.029, -0.026], [-0.035, -0.057], [-0.096, -0.063], [-0.119, -0.022],
    ], 0, 0.003);
    rail(g, 0.249, 0, 0.066, -0.040, M);
    cyl(g, 0.030, 0.030, 0.242, M.gunMetal, 0, 0.03, -0.28, 12);
    rail(g, 0.24, 0, 0.062, -0.28, M);
    for (const side of SIDES) {
      bevelBox(g, 0.008, 0.018, 0.219, M.blued, side * 0.029, 0.030, -0.28);
      for (let i = 0; i < 8; i++) {
        const z = -0.372 + i * 0.026;
        bevelBox(g, 0.003, 0.009, 0.018, M.recess, side * 0.033, 0.030, z);
        box(g, 0.003, 0.012, 0.016, M.recess, side * 0.021, 0.0505, z, 0, 0, side * 0.785);
      }
      for (const z of [-0.134, -0.105, 0.055]) sidePin(g, side * 0.022, 0.033, z, M);
      bevelBox(g, 0.003, 0.008, 0.160, M.blued, side * 0.021, 0.010, -0.045);
      bevelBox(g, 0.010, 0.012, 0.019, M.gunMetal, side * 0.024, 0.006, 0.026).rotation.x = -0.47;
    }
    for (const z of [-0.394, -0.178, -0.164]) cyl(g, 0.032, 0.032, 0.009, M.blued, 0, 0.030, z);
    // Oxide receiver, sand-coloured furniture and matching witness stripes.
    for (const side of SIDES) {
      bevelBox(g, 0.006, 0.031, 0.074, M.tan, side * 0.022, -0.028, -0.072, 0.003);
      for (let i = 0; i < 3; i++) {
        box(g, 0.003, 0.018, 0.005, M.blued, side * 0.025, -0.028, -0.091 + i * 0.01, -0.36);
      }
      bevelBox(g, 0.007, 0.021, 0.082, M.tan, side * 0.033, 0.03, -0.23);
      for (let i = 0; i < 9; i++) {
        bevelBox(g, 0.004, 0.018, 0.004, M.polymer, side * 0.036, 0.03, -0.263 + i * 0.008);
      }
      sidePin(g, side * 0.023, 0.021, -0.012, M, 0.006);
      bevelBox(g, 0.006, 0.009, 0.031, M.steel, side * 0.025, 0.017, 0.002).rotation.x = -0.3;
    }
    bevelBox(g, 0.05, 0.026, 0.15, M.tan, 0, 0.045, 0.253, 0.009);
    for (const z of [0.203, 0.216]) bevelBox(g, 0.052, 0.029, 0.007, M.blued, 0, 0.045, z);
    stamp(g, 6, 0.083, -0.0218, 0.035, -0.027);
    cyl(g, 0.012, 0.011, 0.16, M.blued, 0, 0.03, -0.47);
    cyl(g, 0.016, 0.016, 0.055, M.gunMetal, 0, 0.03, -0.56);
    sleeve(g, M.blued, 0.030, -0.565, 0.016, 0.032, 10);
    optic(g, M, 0.104, -0.023, false);
    bevelBox(g, 0.034, 0.106, 0.045, M.polymer, 0, -0.054, 0.061, 0.005).rotation.x = -0.30;
    box(g, 0.004, 0.022, 0.004, M.steel, 0, -0.025, 0.01, 0.3);
    box(g, 0.006, 0.006, 0.063, M.gunMetal, 0, -0.040, 0.006);
    cyl(g, 0.019, 0.019, 0.2, M.blued, 0, 0.03, 0.18);
    for (const z of [0.094, 0.115]) cyl(g, 0.023, 0.023, 0.012, M.gunMetal, 0, 0.030, z);
    sleeve(g, M.blued, 0.030, 0.104, 0.023, 0.012);
    profile(g, M.polymer, 0.045, [[0.18, 0.053], [0.35, 0.050], [0.35, -0.045], [0.308, -0.041], [0.178, 0.009]],
      0, 0.003, [[0.267, 0.004], [0.325, 0.005], [0.326, -0.021]]);
    foot(g, M, 0.358, 0.002, 0.105, 0.05);
    bevelBox(g, 0.072, 0.013, 0.016, M.gunMetal, 0, 0.058, 0.081);
    bevelBox(g, 0.014, 0.013, 0.026, M.blued, -0.031, 0.058, 0.073);
    const mag = curvedMag(g, M, M.gunMetal, 5, 0.025, 0.036, 0.065, 0.0022, 0, -0.035, -0.075);
    mag.name = 'mag';
    marker(g, 'muzzle', 0, 0.03, -0.59);
    marker(g, 'eject', 0.022, 0.04, -0.04);
  },

  awp(g, M) {
    cyl(g, 0.022, 0.022, 0.26, M.gunMetal, 0, 0.04, -0.05, 24);
    cyl(g, 0.013, 0.011, 0.6, M.gunMetal, 0, 0.04, -0.48);
    cyl(g, 0.018, 0.018, 0.07, M.blued, 0, 0.04, -0.8);
    for (let i = 0; i < 3; i++) bevelBox(g, 0.038, 0.006, 0.008, M.recess, 0, 0.04, -0.78 - i * 0.02);
    for (const z of [-0.747, -0.475, -0.274]) cyl(g, 0.016, 0.016, 0.015, M.blued, 0, 0.04, z);
    profile(g, M.olive, 0.055, [
      [-0.449, 0.034], [0.079, 0.034], [0.085, -0.010], [-0.026, -0.020],
      [-0.042, -0.036], [-0.136, -0.036], [-0.149, -0.018], [-0.433, -0.008],
    ], 0, 0.004);
    bevelBox(g, 0.063, 0.045, 0.017, M.polymer, 0, 0.014, -0.450);
    for (const side of SIDES) {
      for (let i = 0; i < 7; i++) bevelBox(g, 0.004, 0.009, 0.018, M.blued, side * 0.027, 0.021, -0.421 + i * 0.031);
      for (const z of [-0.176, -0.104, 0.056, 0.178, 0.372]) sidePin(g, side * 0.028, 0.008, z, M, 0.005);
    }
    stamp(g, 7, 0.10, -0.0278, 0.007, -0.031);
    profile(g, M.polymer, 0.018, [[-0.029, -0.008], [-0.018, -0.052], [0.085, -0.050], [0.085, -0.006]],
      0, 0.001, [[-0.018, -0.011], [-0.009, -0.042], [0.076, -0.041], [0.075, -0.010]]);
    profile(g, M.olive, 0.054, [
      [0.049, 0.021], [0.101, 0.034], [0.446, 0.029], [0.446, -0.062], [0.205, -0.026],
      [0.146, -0.045], [0.134, -0.094], [0.081, -0.096],
    ], 0, 0.004, [[0.116, 0.010], [0.149, 0.012], [0.185, -0.010], [0.138, -0.028]]);
    bevelBox(g, 0.060, 0.044, 0.138, M.polymer, 0, 0.044, 0.28, 0.008);
    foot(g, M, 0.453, -0.014, 0.099, 0.057);
    bevelBox(g, 0.036, 0.060, 0.1, M.gunMetal, 0, -0.02, -0.08);
    cyl(g, 0.016, 0.016, 0.011, M.blued, 0, 0.044, 0.082);
    bevelBox(g, 0.033, 0.008, 0.177, M.blued, 0, 0.063, -0.066);
    const y = 0.104;
    cyl(g, 0.017, 0.017, 0.26, M.blued, 0, y, -0.06, 28);
    cyl(g, 0.017, 0.035, 0.060, M.gunMetal, 0, y, -0.188, 28);
    cyl(g, 0.035, 0.035, 0.050, M.blued, 0, y, -0.243, 32);
    cyl(g, 0.031, 0.031, 0.002, M.lens, 0, y, -0.269, 28);
    cyl(g, 0.026, 0.017, 0.043, M.gunMetal, 0, y, 0.045, 28);
    cyl(g, 0.026, 0.026, 0.039, M.blued, 0, y, 0.086, 28);
    sleeve(g, M.gunMetal, y, 0.079, 0.026, 0.024, 28);
    for (const z of [0.061, 0.095]) cyl(g, 0.0268, 0.0268, 0.0025, M.brass, 0, y, z, 28);
    for (const z of [-0.260, -0.233]) cyl(g, 0.036, 0.036, 0.003, M.gunMetal, 0, y, z, 32);
    eyepiece(g, M, 0, y, 0.112, 0.027);
    for (const z of [-0.12, 0.005]) {
      bevelBox(g, 0.035, 0.029, 0.020, M.gunMetal, 0, 0.076, z);
      cyl(g, 0.022, 0.022, 0.016, M.gunMetal, 0, y, z, 24);
      bevelBox(g, 0.057, 0.008, 0.020, M.blued, 0, y, z);
      for (const side of SIDES) cyl(g, 0.003, 0.003, 0.003, M.gunMetal, side * 0.024, y + 0.005, z, 8).rotation.x = 0;
    }
    for (const angle of [0, HALF_PI]) {
      const dial = new THREE.Group();
      dial.rotation.z = -angle; dial.position.set(0, y, -0.06);
      cyl(dial, 0.015, 0.015, 0.022, M.gunMetal, 0, 0.022, 0, 24).rotation.x = 0;
      cyl(dial, 0.016, 0.016, 0.006, M.blued, 0, 0.032, 0, 24).rotation.x = 0;
      for (let i = 0; i < 24; i++) {
        const a = i * Math.PI / 12;
        box(dial, 0.001, i % 4 ? 0.003 : 0.007, 0.0006, M.steel, 0.015 * Math.sin(a), 0.023, 0.015 * Math.cos(a), 0, a);
      }
      // Bake dial orientation now so these static details can batch with the body.
      dial.updateMatrix();
      for (const m of [...dial.children]) { m.applyMatrix4(dial.matrix); g.add(m); }
    }
    const bolt = new THREE.Group(); bolt.name = 'bolt'; g.add(bolt);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.05, 8), M.steel);
    arm.rotation.z = Math.PI / 2; arm.position.set(0.035, 0.04, 0.03); bolt.add(arm);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.01, 10, 8), M.steel);
    ball.position.set(0.06, 0.04, 0.03); bolt.add(ball);
    const mag = new THREE.Group(); mag.name = 'mag'; g.add(mag);
    bevelBox(mag, 0.033, 0.045, 0.085, M.gunMetal, 0, -0.07, -0.08);
    bevelBox(mag, 0.037, 0.009, 0.091, M.blued, 0, -0.092, -0.08);
    marker(g, 'muzzle', 0, 0.04, -0.84);
    marker(g, 'eject', 0.025, 0.05, -0.02);
  },

  rpg(g, M) {
    cyl(g, 0.034, 0.034, 0.95, M.gunMetal, 0, 0.06, -0.08, 28);
    cyl(g, 0.074, 0.034, 0.2, M.blued, 0, 0.06, 0.48, 28);
    cyl(g, 0.065, 0.065, 0.001, M.recess, 0, 0.06, 0.581, 28);
    cyl(g, 0.043, 0.043, 0.22, M.wood, 0, 0.06, -0.08, 24);
    cyl(g, 0.043, 0.043, 0.08, M.wood, 0, 0.06, 0.12, 24);
    sleeve(g, M.bakelite, 0.060, -0.08, 0.0426, 0.219, 14);
    for (const z of [-0.193, -0.061, 0.027, 0.084, 0.158]) cyl(g, 0.045, 0.045, 0.016, M.blued, 0, 0.060, z, 28);
    for (const z of [-0.529, -0.454, -0.31, 0.313, 0.368]) cyl(g, 0.037, 0.037, 0.023, M.blued, 0, 0.060, z, 28);
    for (const z of [-0.504, -0.297]) cyl(g, 0.035, 0.035, 0.006, M.brass, 0, 0.060, z, 28);
    for (const z of [0, -0.18]) bevelBox(g, 0.033, 0.101, 0.042, M.polymer, 0, -0.02, z, 0.006).rotation.x = -0.17;
    bevelBox(g, 0.043, 0.060, 0.12, M.olive, -0.044, 0.093, 0.044, 0.006);
    for (const z of [0.002, 0.089]) sidePin(g, -0.066, 0.083, z, M, 0.005);
    stamp(g, 8, 0.079, -0.066, 0.105, 0.044);
    cyl(g, 0.020, 0.020, 0.168, M.blued, -0.044, 0.118, 0.043);
    eyepiece(g, M, -0.044, 0.118, 0.136, 0.022);
    ironSight(g, -0.500, 0.118, M, true);
    const rocket = new THREE.Group(); rocket.name = 'rocket'; g.add(rocket);
    cyl(rocket, 0.034, 0.05, 0.10, M.warhead, 0, 0.06, -0.6, 28);
    cyl(rocket, 0.05, 0.012, 0.2, M.warhead, 0, 0.06, -0.75, 28);
    cyl(rocket, 0.051, 0.051, 0.008, M.blued, 0, 0.06, -0.65, 28);
    cyl(rocket, 0.046, 0.048, 0.012, M.brass, 0, 0.06, -0.617, 28);
    cyl(rocket, 0.012, 0.010, 0.04, M.steel, 0, 0.06, -0.87, 16);
    rocket.userData.isMag = true;
    marker(g, 'muzzle', 0, 0.06, -0.62);
    marker(g, 'eject', 0, 0.06, 0.58);
  },

  plus(g, M) {
    const taxi = new THREE.MeshPhysicalMaterial({ color: 0xff9f09, roughness: 0.3, metalness: 0.49, clearcoat: 0.8 });
    const arc = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.08, 2.85, 3.2) });
    const ring = (parent, material, z, radius, width, end = Math.PI * 2) =>
      mesh(parent, new THREE.TorusGeometry(radius, width, 8, 48, end), material, 0, 0.065, z);
    bevelBox(g, 0.147, 0.123, 0.4, M.blued, 0, 0.023, -0.085, 0.021);
    bevelBox(g, 0.041, 0.12, 0.05, M.polymer, 0, -0.059, 0.024);
    bevelBox(g, 0.122, 0.059, 0.225, taxi, 0, 0.065, 0.042, 0.013);
    bevelBox(g, 0.126, 0.058, 0.014, M.recess, 0, 0.067, 0.16);
    mesh(g, new THREE.PlaneGeometry(0.117, 0.02925), overdrive(), 0, 0.07, 0.168);
    for (let i = 0; i < 10; i++) box(g, 0.008, 0.003, 0.002, i > 7 ? M.redDot : arc, (i - 4.5) * 0.011, 0.047, 0.168);
    for (const s of SIDES) {
      bevelBox(g, 0.041, 0.071, 0.457, taxi, s * 0.079, 0.041, -0.148, 0.009);
      bevelBox(g, 0.012, 0.012, 0.33, arc, s * 0.079, 0.075, -0.154);
      for (let i = 0; i < 6; i++) box(g, 0.003, 0.058, 0.013, M.polymer, s * 0.1, 0.041, -0.1 + 0.024 * i, -0.41);
      for (const z of [-0.263, 0.051]) sidePin(g, s * 0.102, 0.035, z, M, 0.007);
      const pipe = [[0.065, 0.069, 0.081], [0.124, 0.106, 0.02], [0.136, 0.051, -0.139], [0.114, 0.044, -0.36]]
        .map(([x, y, z]) => new THREE.Vector3(s * x, y, z));
      mesh(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pipe), 20, 0.009, 10), M.brass, 0, 0, 0);
    }
    const turbine = new THREE.Group(); turbine.name = 'turbine';
    turbine.position.y = 0.065; g.add(turbine);
    for (const z of [-0.395, -0.49, -0.585]) {
      ring(g, M.gunMetal, z, 0.119, 0.021);
      ring(g, arc, z + 0.012, 0.109, 0.006);
      ring(g, M.steel, z + 0.02, 0.124, 0.004);
    }
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      for (const [radius, width, z, mat] of [[0.141, 0.058, -0.49, taxi], [0.154, 0.036, -0.486, M.polymer], [0.161, 0.015, -0.486, arc]]) {
        box(turbine, width, 0.016, mat === taxi ? 0.224 : 0.152, mat, -Math.sin(a) * radius, Math.cos(a) * radius, z, 0, 0, a);
      }
    }
    const mag = new THREE.Group(); mag.name = 'mag'; g.add(mag);
    mag.position.set(0, -0.043, -0.088);
    bevelBox(mag, 0.091, 0.123, 0.093, M.gunMetal, 0, -0.043, 0, 0.012);
    for (let i = 0; i < 4; i++) bevelBox(mag, 0.093, 0.008, 0.095, arc, 0, -0.027 - i * 0.015, 0);
    bevelBox(mag, 0.098, 0.026, 0.101, taxi, 0, -0.102, 0);
    const model = hatchback(0.046);
    model.name = 'payload'; model.rotation.y = Math.PI; model.position.set(0, 0.102, -0.185);
    g.add(model);
    marker(g, 'muzzle', 0, 0.065, -0.6);
  },

  knife(g, M) {
    profile(g, M.blade, 0.004, [
      [-0.035, 0], [-0.173, 0], [-0.2, 0.004], [-0.234, 0.020], [-0.177, 0.034], [-0.035, 0.034],
    ], 0, 0.0009);
    profile(g, M.gunMetal, 0.005, [
      [-0.035, 0.009], [-0.168, 0.009], [-0.21, 0.019], [-0.167, 0.033], [-0.035, 0.033],
    ], 0, 0.0006);
    for (const side of SIDES) {
      bevelBox(g, 0.001, 0.006, 0.063, M.blued, side * 0.0026, 0.024, -0.146);
      for (let i = 0; i < 7; i++) box(g, 0.001, 0.008, 0.003, M.blued, side * 0.0026, 0.015, -0.121 - 0.007 * i, 0.41);
    }
    stamp(g, 9, 0.061, -0.0028, 0.021, -0.078);
    bevelBox(g, 0.024, 0.058, 0.012, M.gunMetal, 0, 0.017, -0.03);
    bevelBox(g, 0.026, 0.034, 0.115, M.polymer, 0, 0.017, 0.032, 0.006);
    for (let i = 0; i < 7; i++) bevelBox(g, 0.028, 0.036, 0.006, M.blued, 0, 0.017, -0.008 + i * 0.013, 0.002).rotation.x = 0.17;
    for (const z of [-0.019, 0.083]) bevelBox(g, 0.028, 0.036, 0.004, M.brass, 0, 0.017, z);
    bevelBox(g, 0.029, 0.037, 0.012, M.gunMetal, 0, 0.017, 0.09);
    marker(g, 'muzzle', 0, 0.017, -0.24);
    marker(g, 'eject', 0, 0, 0);
  },
};

// A tapered, translucent strip of reflected light. Its X axis spans the
// tip's displacement during the shutter interval, in blade-local space.
let blurTemplate;
function bladeBlur() {
  if (!blurTemplate) {
    const geometry = new THREE.BufferGeometry();
    const positions = [], colors = [], indices = [];
    for (let i = 0; i <= 4; i++) {
      const t = i / 4, fade = (1 - t) ** 2;
      for (const [radius, width, alpha] of [[0.048, 0.25, 0], [0.19, 0.92, 0.13], [0.234, 1, 0.22]]) {
        positions.push(t * width, 0, -radius);
        colors.push(0.79, 0.89, 1, fade * alpha);
      }
      if (i) for (let j = 0; j < 2; j++) {
        const a = i * 3 + j;
        indices.push(a - 3, a, a + 1, a - 3, a + 1, a - 2);
      }
    }
    geometry.setIndex(indices);
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
    const material = new THREE.MeshBasicMaterial({
      vertexColors: true, side: THREE.DoubleSide, transparent: true, depthWrite: false,
    });
    material.forceSinglePass = true;
    blurTemplate = new THREE.Mesh(geometry, material);
    blurTemplate.visible = false;
    blurTemplate.matrixAutoUpdate = false;
  }
  return blurTemplate.clone();
}

const protoCache = new Map();
export function buildWeapon(type) {
  if (!protoCache.has(type)) {
    const g = new THREE.Group();
    builders[type](g, mats());
    g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    compactChildren(g);
    // Pick out the fine chamfers with a worn satin finish. Tint is baked
    // once into shared geometry, including the animated submeshes.
    g.traverse(o => {
      if (!o.isMesh || !o.material.vertexColors) return;
      const { normal, position } = o.geometry.attributes;
      const tint = new THREE.BufferAttribute(new Float32Array(normal.count * 3), 3);
      for (let i = 0; i < normal.count; i++) {
        const [x, y, z] = [normal.getX(i), normal.getY(i), normal.getZ(i)];
        const chamfer = 1 - THREE.MathUtils.smoothstep(Math.abs(Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) - 0.707), 0.005, 0.038);
        const wear = 0.53 + 0.27 * Math.cos(position.getZ(i) * 616) + 0.2 * Math.sin(position.getX(i) * 435);
        const light = 0.86 + 0.18 * y + chamfer * wear * (0.51 + 2.3 * o.material.metalness);
        tint.setXYZ(i, light, light, light);
      }
      o.geometry.setAttribute('color', tint);
    });
    protoCache.set(type, g);
  }
  const clone = protoCache.get(type).clone(true);
  const parts = {};
  clone.traverse(o => { if (o.name) parts[o.name] = o; });
  if (type === 'knife') {
    parts.blur = bladeBlur();
    clone.add(parts.blur);
  }
  clone.userData.parts = parts;
  return clone;
}

// Where hands hold each weapon (weapon-local space) and where it sits in the view.
export const GRIPS = {
  knife: { r: [0, 0.017, 0.035], l: null, view: [0.16, -0.15, -0.395], vr: [0.16, 0.38, 0.30] },
  glock: { r: [0, -0.03, 0.04], l: [-0.012, -0.04, 0.03], view: [0.129, -0.132, -0.383], vr: [0.033, 0.192, -0.1] },
  mp5: { r: [0, -0.035, 0.055], l: [0, 0.0, -0.25], view: [0.15, -0.16, -0.4], vr: [0.006, 0.103, -0.045] },
  ump45: { r: [0, -0.051, 0.057], l: [0, -0.003, -0.242], view: [0.15, -0.17, -0.4], vr: [0.006, 0.103, -0.045] },
  scar: { r: [0, -0.051, 0.07], l: [0, 0.005, -0.254], view: [0.16, -0.18, -0.42], vr: [0.006, 0.103, -0.045] },
  nova: { r: [0, -0.035, 0.12], l: [0, 0.0, -0.3], view: [0.16, -0.17, -0.38], vr: [0.006, 0.103, -0.045] },
  ak47: { r: [0, -0.035, 0.075], l: [0, 0.0, -0.27], view: [0.16, -0.17, -0.42], vr: [0.006, 0.103, -0.045] },
  m4a4: { r: [0, -0.04, 0.075], l: [0, 0.01, -0.3], view: [0.16, -0.17, -0.42], vr: [0.006, 0.103, -0.045] },
  awp: { r: [0, -0.035, 0.1], l: [0, -0.005, -0.3], view: [0.16, -0.18, -0.4], vr: [0.006, 0.103, -0.045] },
  plus: { r: [0, -0.056, 0.024], l: [0, -0.015, -0.283], view: [0.221, -0.235, -0.55], vr: [0.004, 0.101, -0.052] },
  rpg: { r: [0, -0.02, 0.0], l: [0, -0.02, -0.18], view: [0.205, -0.21, -0.39], vr: [0, 0.105, 0] },
};

export function buildViewmodel(type, sleeveColor) {
  const holder = new THREE.Group();
  const weapon = buildWeapon(type);
  makeExchange(weapon);
  const grip = GRIPS[type];
  holder.add(weapon);
  const right = glovedHand(type, false, sleeveColor);
  right.position.set(...grip.r);
  weapon.add(right);
  if (grip.l) {
    const left = glovedHand(type, true, sleeveColor);
    left.position.set(...grip.l);
    weapon.add(left);
    left.userData.base = left.position.clone();
    weapon.userData.parts.leftHand = left;
  }
  holder.position.set(...grip.view);
  weapon.rotation.set(...grip.vr);
  holder.userData.base = new THREE.Vector3(...grip.view);
  holder.userData.weapon = weapon;
  attachSleeves(holder, [right, weapon.userData.parts.leftHand].filter(Boolean));
  holder.traverse(o => { if (o.isMesh) { o.castShadow = !o.material.transparent; o.receiveShadow = true; o.frustumCulled = false; } });
  return holder;
}

export function buildShell() {
  return new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.02, 6), mats().brass);
}
