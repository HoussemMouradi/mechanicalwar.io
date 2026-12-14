import * as THREE from 'three';
import { buildAtrium, hangingGarden, polishAisle, HALL } from './atrium.js';
import { hatchback, overdrive } from './motors.js';
import { materials, TEX } from './textures.js';
import { StaticBatch, boxGeo, beveledBoxGeo, planeGeo, trs } from './geometry.js';
import { buildPropMesh } from './props.js';
import { PROPS } from './config.js';

export const WALL_H = 3.4;
const DOOR_H = 2.3;
export const BOUNDS = { minX: -40, maxX: 40, minZ: -28, maxZ: 28 };

// Layout (top view, +x east, +z south):
//   west  x<-28 : AUTO spawn (automotive garage)      east x>28 : DJB spawn
//   north z<-15 : conference room | reception | CEO office
//   middle      : open-plan desks, pillars, cover
//   south z>15  : kitchen | print room | server room
export function buildWorld(scene, quality) {
  const M = materials();
  const xs = [-36, -31, -26, -20, -15, -10, -3, 3, 10, 15, 20, 26, 31, 36];
  const zs = [-25, -20, -10, -4, 4, 10, 20, 25];
  const batch = new StaticBatch();
  const colliders = [], radar = [], gunSpots = [], propSpots = [];
  const root = new THREE.Group();
  root.name = 'world';
  scene.add(root);

  const frost = new THREE.MeshStandardMaterial({ color: 0xd2ebf4, roughness: 0.6, transparent: true, opacity: 0.38, depthWrite: false });
  const carpetBlue = M.carpet.clone(); carpetBlue.color = new THREE.Color(0xa8b6b7); carpetBlue.userData.meters = 2;
  const carpetWarm = M.carpet.clone(); carpetWarm.color = new THREE.Color(0xc6bc9f); carpetWarm.userData.meters = 2;
  const stone = new THREE.MeshStandardMaterial({ color: 0xbab9ae, roughness: 0.31, normalMap: M.concrete.normalMap, normalScale: new THREE.Vector2(0.25, 0.25) });
  const tv = new THREE.MeshStandardMaterial({ map: M.screens[2].map, emissiveMap: M.screens[2].map, emissive: 0xffffff, emissiveIntensity: 0.7, roughness: 0.2 });
  const vend = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x9fd7ff, emissiveIntensity: 0.9, roughness: 0.3 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 });
  const cardboard = new THREE.MeshStandardMaterial({ color: 0xb08850, roughness: 0.95 });
  const bookMats = [0x9d412f, 0x486b87, 0x527763, 0xd8c4a8, 0x334155, 0xa17126].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 }));

  // Baked contact occlusion remains visible with dynamic shadows disabled. It is
  // static, batched and confined to the floor, so low/mobile adds no light passes.
  function groundShadow(x, z, w, d, ry = 0) {
    batch.add(planeGeo(w + 0.55, d + 0.55), M.contactShadow, trs(x, 0.012, z, -Math.PI / 2, 0, -ry), { cast: false, receive: false });
  }

  function collider(x, y, z, hx, hy, hz, opts = {}) {
    colliders.push({ x, y, z, hx, hy, hz, ...opts });
    if (opts.radar !== false) radar.push({ x, z, hx, hz, tall: y + hy > 1.6, glass: !!opts.glass });
  }

  // A few extra vertices along painted walls support soft, baked light falloff.
  function plaster(w, h, d, meters) {
    const g = new THREE.BoxGeometry(w, h, d, Math.ceil(w / 2.2), Math.ceil(h / 0.84), Math.ceil(d / 2.2));
    const { normal, uv } = g.attributes;
    for (let i = 0; i < uv.count; i++) {
      const a = normal.getX(i) ? d : w, b = normal.getY(i) ? d : h;
      uv.setXY(i, uv.getX(i) * a / meters, uv.getY(i) * b / meters);
    }
    return g;
  }

  // Box with bottom at y0; textures tile in world space.
  function solid(x, y0, z, w, h, d, mat, opts = {}) {
    const finishEdge = h <= 0.15 && h >= 0.025 && w > 1 && d > 0.4 && [M.wood, M.darkWood, stone].includes(mat);
    const geo = mat === M.drywall ? plaster(w, h, d, mat.userData.meters) : finishEdge ? beveledBoxGeo(w, h, d, Math.min(0.012, h * 0.25), mat.userData.meters || 0) : boxGeo(w, h, d, mat.userData.meters || 0);
    batch.add(geo, mat, trs(x, y0 + h / 2, z, 0, opts.ry || 0, 0), { cast: opts.cast !== false });
    if (opts.collide !== false) collider(x, y0 + h / 2, z, w / 2, h / 2, d / 2, opts);
    if (y0 === 0 && h > 0.3 && Math.max(w, d) < 13) groundShadow(x, z, w, d, opts.ry || 0);
  }

  function deco(geo, mat, matrix, cast = true) { batch.add(geo, mat, matrix, { cast }); }

  // All architectural trim goes straight into the static batch, outside the
  // collision, pickup and radar paths.
  function trim(mat, x, y, z, w, h, d) {
    deco(boxGeo(w, h, d, mat.userData.meters || 0), mat, trs(x, y, z), false);
  }

  // Stamps a prop-style group as static scenery (no physics).
  function stamp(group, x, y, z, ry = 0) {
    group.position.set(x, y, z);
    group.rotation.y = ry;
    group.updateMatrixWorld(true);
    group.traverse(o => { if (o.isMesh) batch.add(o.geometry, o.material, o.matrixWorld); });
  }

  function prop(type, x, surfaceY, z, ry = 0, variant = 0) {
    propSpots.push({ type, x, y: surfaceY + PROPS[type].half[1], z, ry, variant });
    // Movable props deliberately do not get baked silhouettes: their live
    // shadow must follow them when a player picks them up or throws them.
  }

  function gun(type, x, surfaceY, z) { gunSpots.push({ type, x, y: surfaceY + 0.06, z }); }

  function segments(from, to, gaps) {
    const out = [];
    let cur = from;
    for (const [a, b] of [...gaps].sort((p, q) => p[0] - q[0])) {
      if (a > cur) out.push({ a: cur, b: a, gap: false });
      out.push({ a, b, gap: true });
      cur = b;
    }
    if (cur < to) out.push({ a: cur, b: to, gap: false });
    return out;
  }

  // axis 'x': wall runs along x at z=fixed. axis 'z': runs along z at x=fixed.
  function wall(axis, fixed, from, to, gaps = [], mat = M.drywall, t = 0.2) {
    for (const s of segments(from, to, gaps)) {
      const len = s.b - s.a, mid = (s.a + s.b) / 2;
      const px = axis === 'x' ? mid : fixed, pz = axis === 'x' ? fixed : mid;
      const w = axis === 'x' ? len : t, d = axis === 'x' ? t : len;
      if (s.gap) {
        solid(px, DOOR_H, pz, w, WALL_H - DOOR_H, d, mat, { radar: false });
        for (const e of [s.a, s.b]) {
          const fx = axis === 'x' ? e : fixed, fz = axis === 'x' ? fixed : e;
          solid(fx, 0, fz, axis === 'x' ? 0.06 : t + 0.05, DOOR_H, axis === 'x' ? t + 0.05 : 0.06, M.frame, { collide: false });
        }
        solid(px, DOOR_H - 0.06, pz, axis === 'x' ? len : t + 0.05, 0.06, axis === 'x' ? t + 0.05 : len, M.frame, { collide: false });
      } else {
        solid(px, 0, pz, w, WALL_H, d, mat);
        solid(px, 0, pz, axis === 'x' ? len : t + 0.03, 0.1, axis === 'x' ? t + 0.03 : len, M.baseboard, { collide: false, cast: false });
        // A recessed ceiling perimeter and floor/wall contact strip gives long
        // corridors depth even on the low preset without changing collision.
        solid(px, WALL_H - 0.09, pz, axis === 'x' ? len : t + 0.10, 0.07, axis === 'x' ? t + 0.10 : len, M.greyPlastic, { collide: false, cast: false });
        if (len >= 13) groundShadow(px, pz, axis === 'x' ? len : 0.22, axis === 'x' ? 0.22 : len);
      }
    }
  }

  function glassWall(axis, fixed, from, to, gaps = []) {
    for (const s of segments(from, to, gaps)) {
      const len = s.b - s.a, mid = (s.a + s.b) / 2;
      const px = axis === 'x' ? mid : fixed, pz = axis === 'x' ? fixed : mid;
      const W = v => (axis === 'x' ? v : 0.08), D = v => (axis === 'x' ? 0.08 : v);
      if (s.gap) {
        solid(px, DOOR_H, pz, W(len), WALL_H - DOOR_H, D(len), M.drywall, { radar: false });
        continue;
      }
      solid(px, 0, pz, W(len), 0.1, D(len), M.frame, { collide: false });
      solid(px, WALL_H - 0.12, pz, W(len), 0.12, D(len), M.frame, { collide: false });
      // A single transparent surface avoids stacking the front/back faces of a
      // thin box, which previously made meeting-room glass look nearly opaque.
      batch.add(planeGeo(len, WALL_H - 0.22), M.glass, trs(px, WALL_H / 2 - 0.01, pz, 0, axis === 'x' ? 0 : Math.PI / 2), { cast: false, receive: false });
      batch.add(boxGeo(axis === 'x' ? len : 0.085, 0.3, axis === 'x' ? 0.085 : len), frost, trs(px, 1.25, pz), { cast: false, receive: false });
      const n = Math.max(1, Math.round(len / 1.6));
      for (let i = 0; i <= n; i++) {
        const e = s.a + (len * i) / n;
        solid(axis === 'x' ? e : fixed, 0, axis === 'x' ? fixed : e, axis === 'x' ? 0.05 : 0.1, WALL_H, axis === 'x' ? 0.1 : 0.05, M.frame, { collide: false });
      }
      collider(px, WALL_H / 2, pz, W(len) / 2, WALL_H / 2, D(len) / 2, { glass: true });
    }
  }

  // Exterior wall along x with a band of windows and a city view behind it.
  function windowWall(z, from, to, inward) {
    const len = to - from, mid = (from + to) / 2;
    trim(M.frame, mid, 3.35, z + inward * 0.147, len, 0.099, 0.12);
    solid(mid, 0, z, len, 0.95, 0.3, M.drywall, { collide: false });
    solid(mid, 2.75, z, len, WALL_H - 2.75, 0.3, M.drywall, { collide: false });
    solid(mid, 0.93, z + inward * 0.2, len, 0.05, 0.22, stone, { radar: false });
    batch.add(planeGeo(len, 1.8), M.glass, trs(mid, 1.85, z), { cast: false, receive: false });
    for (let x = from; x <= to + 0.01; x += 2.5) solid(x, 0.95, z, 0.09, 1.8, 0.16, M.frame, { collide: false });
    solid(mid, 1.78, z, len, 0.055, 0.11, M.frame, { collide: false });
    solid(mid, 2.71, z + inward * 0.14, len, 0.08, 0.12, M.greyPlastic, { collide: false });
    for (let x = from + 1.25; x < to; x += 2.5) {
      // Partially raised venetian blinds add real silhouette detail against daylight.
      for (let n = 0; n < 3 + Math.abs(Math.round(x / 2.5)) % 5; n++) {
        deco(boxGeo(2.38, 0.022, 0.10), M.greyPlastic, trs(x, 2.61 - n * 0.08, z + inward * 0.13, inward * 0.2), false);
      }
      if (inward < 0 && !quality.shadows) {
        batch.add(planeGeo(2.32, 3.6), M.windowLight, trs(x - 0.7, 0.008, z - 2.6, -Math.PI / 2, 0, -0.2), { cast: false, receive: false });
      }
    }
    solid(mid, 0, z + inward * 0.16, len, 0.1, 0.03, M.baseboard, { collide: false, cast: false });
    collider(mid, WALL_H / 2, z, len / 2, WALL_H / 2, 0.15);
  }

  /* ---------- shell ---------- */
  const W = BOUNDS.maxX - BOUNDS.minX, D = BOUNDS.maxZ - BOUNDS.minZ;
  const floorMats = new Map();
  function floorFinish(source) {
    if (floorMats.has(source)) return floorMats.get(source);
    const mat = source.clone();
    mat.lightMap = TEX.bounce(false, xs, zs, W, D);
    mat.lightMapIntensity = 2.45;
    floorMats.set(source, mat);
    return mat;
  }
  deco(planeGeo(W, D, 2), floorFinish(M.carpet), trs(0, 0, 0, -Math.PI / 2), false);
  const ceiling = M.ceiling.clone();
  ceiling.lightMap = TEX.bounce(true, xs, zs, W, D);
  ceiling.lightMapIntensity = 2.4;
  buildAtrium(batch, M, ceiling, quality);
  hangingGarden(batch, M);
  // Fill the service plenum above each side room. The higher central roof
  // is the only opening, including for airborne props and thrown items.
  for (const s of [-1, 1]) {
    collider(33.5 * s, 5, 0, 6.5, 1.6, 28, { radar: false });
    collider(0, 5, 20.5 * s, 27, 1.6, 7.5, { radar: false });
  }
  const floorPatch = (x0, x1, z0, z1, mat) => deco(planeGeo(x1 - x0, z1 - z0, mat.userData.meters), floorFinish(mat), trs((x0 + x1) / 2, 0.004, (z0 + z1) / 2, -Math.PI / 2), false);
  floorPatch(-40, -28, -28, 28, M.concrete);
  floorPatch(28, 40, -28, 28, carpetBlue);
  floorPatch(-24, -6, 15, 28, M.tiles);
  floorPatch(6, 24, 15, 28, M.concrete);
  floorPatch(-6, 6, -28, -15, M.wood);
  floorPatch(6, 24, -28, -15, carpetWarm);

  // The circulation path is a graphite inset, edged in each department's color.
  const runner = M.concrete.clone();
  runner.color.setHex(0x747f8f);
  runner.normalScale.setScalar(0.38);
  runner.roughness = 0.39;
  runner.metalness = 0.26;
  floorPatch(-28, 28, -2, 2, runner);
  if (quality.shadows) polishAisle(floorFinish(runner));
  for (const side of [-1, 1]) {
    const accent = side < 0 ? M.orangeTrim : M.blueTrim;
    for (const z of [-2, 2]) {
      for (let i = 0; i < 13; i++) {
        const x = side * (3 + 2 * i);
        trim(M.metal, x, 0.006, z * 0.881, 1.94, 0.002, 0.025);
        if (i % 3 === 0) for (let k = 0; k < 3; k++) deco(boxGeo(0.074, 0.002, 0.165),
          accent, trs(x - side * k * 0.13, 0.006, z * 0.934, 0, Math.sign(z) * side * 0.51), false);
      }
      trim(accent, side * 14, 0.006, z, 27.96, 0.002, 0.055);
      trim(M.frame, side * 14, 0.005, z * 1.04, 27.96, 0.002, 0.03);
      trim(accent, side * 34, 0.007, z, 11.95, 0.002, 0.08);
    }
  }

  windowWall(BOUNDS.minZ, BOUNDS.minX, BOUNDS.maxX, 1);
  windowWall(BOUNDS.maxZ, BOUNDS.minX, BOUNDS.maxX, -1);
  wall('z', BOUNDS.minX, BOUNDS.minZ, BOUNDS.maxZ, [], M.drywall, 0.3);
  wall('z', BOUNDS.maxX, BOUNDS.minZ, BOUNDS.maxZ, [], M.drywall, 0.3);

  const cityMat = M.city;
  for (const [z, ry] of [[-70, 0], [70, Math.PI]]) deco(new THREE.PlaneGeometry(260, 65), cityMat, trs(0, -8, z, 0, ry), false);
  for (const [x, ry] of [[-90, Math.PI / 2], [90, -Math.PI / 2]]) deco(new THREE.PlaneGeometry(200, 65), cityMat, trs(x, -8, 0, 0, ry), false);

  // Mid-distance rooftops give the skyline depth when strafing by a window.
  for (const side of [-1, 1]) {
    for (const [x, z, w, top] of [[-52, 53, 17, 12], [-25, 46, 13, 4], [-4, 61, 18, 9], [18, 47, 16, -1], [42, 57, 12, 16]]) {
      const cx = x * side, cz = side * z;
      deco(boxGeo(w, 26, 9, 24), M.facade, trs(cx, top - 13, cz), false);
      trim(M.greyPlastic, cx, top, cz, w + 0.25, 0.45, 9.3);
      trim(M.metal, cx + 2, top + 0.75, cz, w * 0.45, 1.5, 4);
      trim(M.frame, cx + 1.2, top + 2.7, cz, 0.12, 3.2, 0.12);
    }
  }

  /* ---------- spawn walls ---------- */
  const spawnGaps = [[-19, -15.5], [-2.5, 2.5], [15.5, 19]];
  wall('z', -28, BOUNDS.minZ, BOUNDS.maxZ, spawnGaps);
  wall('z', 28, BOUNDS.minZ, BOUNDS.maxZ, spawnGaps);
  // Portal cladding is split at the six openings. Both faces use the same
  // team stripe so a doorway reads clearly from the corridor and from spawn.
  for (const side of [-1, 1]) {
    const x = 28 * side, accent = side < 0 ? M.orangeTrim : M.blueTrim;
    const logo = side < 0 ? M.logoAuto : M.logoDjb;
    for (const seg of segments(-28, 28, spawnGaps)) {
      const len = seg.b - seg.a, mid = (seg.a + seg.b) / 2;
      if (seg.gap) {
        trim(M.accentWall, x, 2.83, mid, 0.265, 1.05, len + 0.5);
        trim(accent, x, 3.28, mid, 0.28, 0.13, len + 0.5);
        trim(M.lightPanel, x, 2.34, mid, 0.28, 0.035, len);
        trim(M.metal, x, 0.007, mid, 0.34, 0.003, len);
        for (const e of [seg.a - 0.125, seg.b + 0.125]) {
          trim(accent, x, 1.15, e, 0.27, 2.3, 0.23);
          trim(M.darkMetal, x, 0.25, e, 0.28, 0.5, 0.23);
        }
        for (const face of [-1, 1]) {
          const ry = face * Math.PI / 2;
          deco(planeGeo(2.94, 0.735), logo, trs(x + face * 0.14, 2.806, mid, 0, ry), false);
        }
      } else {
        trim(M.accentWall, x, 0.55, mid, 0.223, 0.9, len);
        trim(accent, x, 1, mid, 0.24, 0.085, len);
        trim(M.metal, x, 0.2, mid, 0.24, 0.035, len);
        const panels = Math.ceil(len / 1.6);
        for (let i = 1; i < panels; i++) trim(M.greyPlastic, x, 2.18, seg.a + i * len / panels, 0.205, 2.27, 0.014);
        for (const face of [-1, 1]) {
          const ry = face * Math.PI / 2;
          if (len > 10) {
            trim(M.darkWood, x + face * 0.12, 1.95, mid, 0.04, 1.73, 3.48);
            const board = Math.sign(mid) === face ? M.blueprint : M.notices;
            deco(planeGeo(3.32, 1.59), board, trs(x + face * 0.145, 1.95, mid, 0, ry), false);
          } else deco(planeGeo(1.4, 1.97), M.posters[side < 0 ? 1 : 2], trs(x + face * 0.115, 2.09, mid, 0, ry), false);
        }
      }
    }
    deco(planeGeo(6.4, 1.6), logo, trs(side * 39.83, 2.12, 0, 0, -side * Math.PI / 2), false);
  }

  // Legible room signage and door thresholds help players identify routes.
  function roomSign(key, x, y, z, ry = 0) {
    deco(boxGeo(1.65, 0.44, 0.025), M.frame, trs(x, y, z, 0, ry), false);
    const outward = new THREE.Vector3(0, 0, 0.016).applyAxisAngle(new THREE.Vector3(0, 1, 0), ry);
    deco(planeGeo(1.58, 0.395), M.roomSigns[key], trs(x + outward.x, y, z + outward.z, 0, ry), false);
  }
  roomSign('garage', -27.87, 1.62, -3.91, Math.PI / 2);
  roomSign('lounge', 27.87, 1.62, 3.91, -Math.PI / 2);
  roomSign('reception', 0, 1.45, -26.02);
  roomSign('print', 0, 3.03, 27.82, Math.PI);
  for (const side of [-1, 1]) {
    const trimColor = side < 0 ? M.orangeTrim : M.blueTrim;
    trim(trimColor, side * 15, 2.31, 15, 8, 0.045, 0.231);
    for (const x of [9.75, 19.75]) {
      roomSign(side < 0 ? 'kitchen' : 'server', side * x, 2.79, 14.88, Math.PI);
      for (const edge of [-1, 1]) trim(trimColor, side * x + edge * 1.32, 1.15, 15, 0.12, 2.3, 0.25);
    }
    for (const x of [9.6, 20.4]) {
      roomSign(side < 0 ? 'conference' : 'office', side * x, 2.79, -14.92);
      trim(trimColor, side * x, 2.31, -15, 2.2, 0.073, 0.135);
    }
  }

  /* ---------- north rooms ---------- */
  wall('z', -24, -28, -15, [[-24, -21]]);
  wall('z', -6, -28, -15, [[-20, -17.5]]);
  glassWall('x', -15, -24, -6, [[-21.5, -19.3], [-10.7, -8.5]]);
  wall('z', 6, -28, -15, [[-20, -17.5]]);
  wall('z', 24, -28, -15, [[-24, -21]]);
  glassWall('x', -15, 6, 24, [[8.5, 10.7], [19.3, 21.5]]);

  // Conference room
  solid(-15, 0.72, -21.5, 9, 0.05, 2.4, M.darkWood);
  solid(-15, 0, -21.5, 7.6, 0.72, 1.2, M.darkMetal, { collide: false });
  collider(-15, 0.385, -21.5, 4.5, 0.385, 1.2);
  [-18.3, -16.1, -13.9, -11.7].forEach((x, i) => {
    prop('chair', x, 0, -23.1, 0, i);
    prop('chair', x, 0, -19.9, Math.PI, i + 1);
  });
  prop('laptop', -17, 0.77, -21.8, 0.2, 1);
  prop('laptop', -12.5, 0.77, -21.2, Math.PI - 0.3, 4);
  prop('mug', -14.2, 0.77, -21.9, 0, 2);
  prop('mug', -15.8, 0.77, -21.1, 0, 0);
  gun('m4a4', -15, 0.77, -21.5);
  solid(-23.84, 1.1, -21.5, 0.06, 1.4, 2.5, M.blackPlastic, { collide: false });
  deco(new THREE.PlaneGeometry(2.4, 1.32), tv, trs(-23.8, 1.8, -21.5, 0, Math.PI / 2), false);
  deco(new THREE.PlaneGeometry(3, 1.5), M.whiteboard, trs(-6.12, 1.6, -22, 0, -Math.PI / 2), false);
  prop('plant', -23.3, 0, -27.3);

  // Reception / lobby
  solid(0, 0, -20.6, 6, 1.05, 0.5, M.darkWood);
  solid(0, 1.05, -20.6, 6.3, 0.05, 0.8, stone, { radar: false });
  solid(-3.2, 0, -21.8, 0.5, 1.05, 2.4, M.darkWood);
  solid(3.2, 0, -21.8, 0.5, 1.05, 2.4, M.darkWood);
  solid(0, 0, -21.6, 5.9, 0.75, 0.7, M.wood, { radar: false });
  stamp(buildPropMesh('monitor', 5), -1.2, 0.99, -21.7, Math.PI);
  stamp(buildPropMesh('monitor', 4), 1.2, 0.99, -21.7, Math.PI);
  gun('rpg', 0, 1.1, -20.6);
  prop('phone', 2.2, 1.1, -20.5, 0.3);
  prop('stapler', -2, 1.1, -20.6, -0.4);
  solid(0, 0, -26.2, 8, WALL_H, 0.3, M.accentWall);
  for (const side of [-1, 1]) {
    deco(planeGeo(3.25, 0.8125), side < 0 ? M.logoAuto : M.logoDjb, trs(1.82 * side, 2.34, -26.04), false);
    for (let i = 0; i < 6; i++) trim(M.wood, side * (3.49 + 0.09 * i), 1.7, -25.996, 0.05, 3.35, 0.11);
  }
  for (let i = -28; i <= 28; i++) trim(M.wood, 0.104 * i, 0.56, -20.33, 0.066, 0.85, 0.067);
  trim(M.lightPanel, 0, 0.086, -20.334, 5.95, 0.018, 0.038);
  for (const x of [-4.2, 4.2]) { solid(x, 0, -16.6, 1.8, 0.45, 0.8, M.leather); solid(x, 0.45, -16.25, 1.8, 0.45, 0.12, M.leather, { radar: false }); }
  prop('plant', -5.4, 0, -25.4, 0, 1);
  prop('plant', 5.4, 0, -25.4, 0, 2);

  // CEO office
  solid(15, 0.72, -22, 2.8, 0.06, 1.1, M.darkWood);
  solid(15, 0, -21.5, 2.8, 0.72, 0.08, M.darkWood, { collide: false });
  solid(13.7, 0, -22, 0.08, 0.72, 1.1, M.darkWood, { collide: false });
  solid(16.3, 0, -22, 0.08, 0.72, 1.1, M.darkWood, { collide: false });
  colliders.push({ x: 15, y: 0.39, z: -22, hx: 1.4, hy: 0.39, hz: 0.55 });
  radar.push({ x: 15, z: -22, hx: 1.4, hz: 0.55, tall: false });
  gun('awp', 15, 0.78, -22);
  prop('laptop', 14.2, 0.78, -22.1, Math.PI, 3);
  prop('phone', 16.1, 0.78, -22.2, Math.PI);
  prop('chair', 15, 0, -23.3, 0, 0);
  for (let z = -27.2; z <= -16; z += 1.1) {
    solid(23.7, 0, z, 0.4, 2.2, 1.0, M.darkWood, { collide: false });
    for (let shelf = 0; shelf < 4; shelf++) {
      trim(M.wood, 23.48, 0.18 + shelf * 0.52, z, 0.048, 0.034, 1.04);
      let cz = z - 0.42;
      while (cz < z + 0.4) {
        const w = 0.05 + ((cz * 97 + shelf * 13) % 1 + 1) % 1 * 0.05;
        // Only the spine is visible against the continuous shelf back.
        const h = 0.29 + (shelf % 2) * 0.05 + 0.036 * Math.sin(cz * 79);
        deco(planeGeo(w, h), bookMats[Math.abs(Math.floor(cz * 31 + shelf * 7)) % 6], trs(23.49, 0.2 + shelf * 0.52 + h / 2, cz + w / 2, 0, -Math.PI / 2), false);
        cz += w + 0.008;
      }
    }
  }
  collider(23.7, 1.1, -21.6, 0.2, 1.1, 5.8);
  solid(8.2, 0, -21, 0.9, 0.45, 2.2, M.leather);
  solid(7.85, 0.45, -21, 0.15, 0.45, 2.2, M.leather, { radar: false });
  solid(9.8, 0, -21, 0.7, 0.42, 1.2, M.darkWood);
  prop('mug', 9.8, 0.42, -21.2, 0, 3);
  prop('plant', 6.7, 0, -27.3, 0, 3);
  prop('plant', 22.9, 0, -15.7, 0, 4);
  deco(new THREE.PlaneGeometry(1.1, 1.55), M.posters[0], trs(6.12, 1.7, -24, 0, Math.PI / 2), false);

  /* ---------- south rooms ---------- */
  wall('z', -24, 15, 28, [[21, 24]]);
  wall('z', -6, 15, 28, [[17.5, 20]]);
  wall('x', 15, -24, -6, [[-21, -18.5], [-11, -8.5]]);
  wall('z', 6, 15, 28, [[17.5, 20]]);
  wall('z', 24, 15, 28, [[21, 24]]);
  wall('x', 15, 6, 24, [[8.5, 11], [18.5, 21]]);

  // Kitchen
  solid(-17, 0, 27.35, 10, 0.88, 0.65, M.darkWood);
  solid(-17, 0.88, 27.35, 10.1, 0.05, 0.7, stone, { radar: false });
  for (let i = 0; i < 12; i++) {
    const x = -22 + (i + 0.5) * 10 / 12;
    trim(M.wood, x, 0.48, 27.01, 0.822, 0.76, 0.04);
    trim(M.frame, x, 0.77, 26.97, 0.29, 0.024, 0.052);
  }
  deco(new THREE.TorusGeometry(0.13, 0.017, 8, 20, Math.PI), M.chrome, trs(-15, 1.11, 27.4, 0, Math.PI / 2));
  trim(M.chrome, -15, 1.02, 27.53, 0.034, 0.2, 0.034);
  solid(-15, 0.9, 27.35, 0.9, 0.04, 0.5, M.chrome, { collide: false });
  solid(-20, 0.93, 27.4, 0.5, 0.35, 0.4, M.blackPlastic);
  solid(-20, 1.28, 27.4, 0.5, 0.05, 0.4, M.chrome, { collide: false });
  solid(-12.5, 0.93, 27.4, 0.6, 0.35, 0.42, M.whitePlastic);
  solid(-12.5, 1.0, 27.19, 0.36, 0.22, 0.01, M.blackPlastic, { collide: false });
  solid(-23.3, 0, 16.2, 0.9, 1.95, 0.85, M.chrome);
  solid(-22.84, 0.9, 16.2, 0.02, 0.9, 0.05, M.darkMetal, { collide: false });
  solid(-7, 0, 27.1, 1.1, 1.95, 0.9, M.darkMetal);
  solid(-7, 0.35, 26.64, 0.9, 1.4, 0.02, vend, { collide: false });
  solid(-15, 0.73, 21.5, 4.2, 0.05, 1.1, M.wood);
  solid(-15, 0, 21.5, 3.6, 0.73, 0.1, M.darkMetal, { collide: false });
  colliders.push({ x: -15, y: 0.39, z: 21.5, hx: 2.1, hy: 0.39, hz: 0.55 });
  radar.push({ x: -15, z: 21.5, hx: 2.1, hz: 0.55, tall: false });
  for (const x of [-16.5, -15, -13.5]) for (const z of [20.5, 22.5]) {
    deco(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 16), M.fabricOrange, trs(x, 0.62, z));
    deco(new THREE.CylinderGeometry(0.025, 0.025, 0.6, 8), M.chrome, trs(x, 0.3, z));
    deco(new THREE.CylinderGeometry(0.18, 0.18, 0.02, 16), M.chrome, trs(x, 0.01, z));
  }
  gun('awp', -15, 0.78, 21.5);
  prop('mug', -18.5, 0.93, 27.3, 0, 1);
  prop('mug', -18, 0.93, 27.2, 0, 2);
  prop('mug', -14.2, 0.78, 21.2, 0, 3);
  prop('extinguisher', -23.6, 0, 18.3);
  prop('bin', -9.8, 0, 27.3);
  prop('bin', -8.3, 0, 16);
  deco(new THREE.PlaneGeometry(1.1, 1.55), M.posters[3], trs(-6.12, 1.7, 24.5, 0, -Math.PI / 2), false);

  // Print room
  solid(-4.4, 0, 26.9, 1.4, 1.1, 0.8, M.whitePlastic);
  solid(-4.4, 1.1, 26.9, 1.4, 0.12, 0.8, M.greyPlastic, { radar: false });
  solid(-4.4, 0.9, 26.49, 0.3, 0.12, 0.01, M.screens[3], { collide: false });
  for (const z of [17.5, 20.5, 23.5]) {
    solid(5.5, 0, z, 0.5, 1.9, 2.4, M.darkMetal, { collide: true });
    for (let s = 0; s < 3; s++) deco(boxGeo(0.4, 0.28, 0.35), cardboard, trs(5.5, 0.35 + s * 0.6, z - 0.7 + (s % 2) * 0.5));
  }
  for (let z = 17; z < 25; z += 0.5) solid(-5.6, 0, z, 0.5, 1.95, 0.48, z % 1 === 0 ? M.frame : M.darkMetal, { collide: false });
  collider(-5.6, 0.975, 20.75, 0.25, 0.975, 4.1);
  solid(1.5, 0, 26.9, 1.2, 0.75, 0.7, M.wood);
  prop('printer', 1.5, 0.75, 26.9, 0);
  prop('stapler', 0.7, 0.75, 26.9, 0.5);
  prop('printer', -2, 0, 20.5, 0.4);
  gun('nova', 0, 0, 22);

  // Server room
  for (const z of [18.2, 21.5, 24.8]) {
    for (const [x0, n] of [[8.2, 4], [15.5, 4]]) {
      const len = n * 0.62;
      const cx = x0 + len / 2;
      solid(cx, 0, z, len, 2.1, 1.0, M.darkMetal);
      for (const side of [-1, 1]) {
        for (let i = 0; i < n; i++) deco(new THREE.PlaneGeometry(0.56, 2.0), M.rack, trs(x0 + 0.31 + i * 0.62, 1.05, z + side * 0.505, 0, side > 0 ? 0 : Math.PI), false);
      }
      solid(cx, 2.1, z, len, 0.05, 1.05, M.frame, { collide: false });
    }
  }
  for (let x = 7; x < 24; x += 2) solid(x, 2.85, 21.5, 0.3, 0.05, 8, M.frame, { collide: false, cast: false });
  gun('m4a4', 14.2, 0, 21.5);
  prop('extinguisher', 6.6, 0, 26.8);
  prop('monitor', 23, 0, 16.2, -0.5, 2);
  prop('bin', 23.2, 0, 27.2);

  /* ---------- open plan ---------- */
  const podMonitorVariants = [0, 1, 2, 3, 4, 5];
  let podIndex = 0;
  function deskPod(cx, cz) {
    const TOP = 0.75;
    groundShadow(cx, cz, 3.15, 1.72);
    for (const row of [-1, 1]) {
      const rz = cz + row * 0.43;
      solid(cx, TOP - 0.04, rz, 3.2, 0.04, 0.8, M.wood, { radar: false });
      // Powder-coated beam frame, adjustable feet and hardwood edge band.
      for (const ex of [-1.57, 0, 1.57]) {
        trim(M.frame, cx + ex, 0.043, rz, 0.077, 0.047, 0.71);
        trim(M.frame, cx + ex, 0.68, rz, 0.082, 0.063, 0.69);
        for (const offset of [-0.235, 0.235]) {
          trim(M.frame, cx + ex, 0.37, rz + offset, 0.064, 0.64, 0.082);
          trim(M.metal, cx + ex, 0.19, rz + offset, 0.066, 0.19, 0.084);
          trim(M.blackPlastic, cx + ex, 0.016, rz + offset, 0.081, 0.032, 0.081);
        }
      }
      trim(M.darkWood, cx, 0.714, cz + row * 0.827, 3.19, 0.009, 0.012);
      trim(M.frame, cx, 0.601, cz + row * 0.204, 3.11, 0.14, 0.085);
      trim(cx < 0 ? M.orangeTrim : M.blueTrim, cx, 0.683, cz + row * 0.725, 3.07, 0.009, 0.032);
      colliders.push({ x: cx, y: TOP / 2, z: rz, hx: 1.6, hy: TOP / 2, hz: 0.4 });
      for (const side of [-0.8, 0.8]) {
        const dx = cx + side;
        const facing = row < 0 ? Math.PI : 0;
        const mz = cz + row * 0.12;
        const v = podMonitorVariants[(podIndex++) % 6];
        stamp(buildPropMesh('monitor', v), dx - 0.3, TOP + 0.24, mz, facing);
        stamp(buildPropMesh('monitor', v + 1), dx + 0.3, TOP + 0.24, mz, facing + (row < 0 ? 0.2 : -0.2));
        const accent = cx < 0 ? M.orangeTrim : M.blueTrim;
        const deskMat = podIndex % 3 ? M.leather : M.frame;
        deco(beveledBoxGeo(0.77, 0.006, 0.369, 0.002), deskMat, trs(dx + row * 0.067, TOP + 0.003, cz + row * 0.618), false);
        trim(accent, dx + row * 0.067, TOP + 0.0062, cz + row * 0.792, 0.75, 0.001, 0.003);
        const mouseX = dx + row * 0.325, mouseZ = cz + row * 0.626;
        deco(new THREE.SphereGeometry(1, 12, 8), M.blackPlastic, trs(mouseX, TOP + 0.012, mouseZ, 0, 0.14, 0, [0.038, 0.028, 0.06]));
        trim(accent, mouseX - 0.003, TOP + 0.039, mouseZ - row * 0.019, 0.004, 0.003, 0.024);
        const cable = new THREE.CatmullRomCurve3([[0.318, 0.77, 0.58], [0.358, 0.758, 0.394],
          [0.152, 0.757, 0.283], [0.087, 0.762, 0.145]].map(([x, y, z]) => new THREE.Vector3(x * row, y, z * row)));
        deco(new THREE.TubeGeometry(cable, 10, 0.0026, 4), M.blackPlastic, trs(dx, 0, cz), false);
        // Articulated task light, desk succulent and loose sticky notes.
        if (podIndex % 2) {
          const lx = dx - 0.687;
          deco(new THREE.CylinderGeometry(0.061, 0.072, 0.016, 16), M.frame, trs(lx, TOP + 0.011, cz + row * 0.274));
          for (const [x, y, angle, length] of [[-0.037, 0.923, 0.24, 0.34], [0.044, 1.193, -0.84, 0.32]]) {
            deco(boxGeo(0.017, length, 0.02), M.frame, trs(lx + x, y, cz + row * 0.274, 0, 0, angle));
          }
          deco(new THREE.CylinderGeometry(0.032, 0.073, 0.074, 16), accent, trs(lx + 0.188, 1.267, cz + row * 0.274, 0, 0, 0.55));
          deco(new THREE.CylinderGeometry(0.067, 0.067, 0.005, 16), M.lightPanel, trs(lx + 0.207, 1.236, cz + row * 0.274, 0, 0, 0.55), false);
        } else {
          const plant = buildPropMesh('plant', podIndex);
          plant.scale.setScalar(0.43);
          stamp(plant, dx + 0.685, TOP + 0.172, cz + row * 0.303, podIndex);
        }
        for (let n = 0; n < podIndex % 4; n++) {
          deco(planeGeo(0.069, 0.071), bookMats[(podIndex + n) % 6],
            trs(dx - 0.206 + n * 0.074, TOP + 0.297, mz + row * 0.03, -0.19 * row, facing, 0.12 * Math.sin(n + dx)), false);
        }
        // Scattered review sheets stay flat under the movable desk equipment.
        if (podIndex % 3 !== 0) {
          const shift = podIndex % 5 === 1 ? 0.56 : -0.56;
          deco(planeGeo(0.214, 0.291), M.whitePlastic, trs(dx + shift, TOP + 0.002, cz + row * 0.49, -Math.PI / 2, 0, 0.13), false);
          deco(planeGeo(0.297, 0.21), M.blueprint, trs(dx + shift, TOP + 0.003, cz + row * 0.56, -Math.PI / 2, 0, facing - 0.17), false);
        }
        prop('keyboard', dx, TOP + 0.006, cz + row * 0.62, facing, podIndex);
        if (podIndex % 3 === 0) prop('mug', dx + 0.55, TOP, cz + row * 0.6, 0, podIndex);
        if (podIndex % 5 === 1) prop('phone', dx - 0.6, TOP, cz + row * 0.58, row < 0 ? 0.3 : Math.PI - 0.3);
        const tower = dx + 0.558;
        deco(beveledBoxGeo(0.22, 0.457, 0.45), M.blackPlastic, trs(tower, 0.25, cz + row * 0.5));
        deco(planeGeo(0.196, 0.414), M.vent, trs(tower, 0.239, cz + row * 0.726, 0, facing), false);
        trim(accent, tower - 0.094, 0.235, cz + row * 0.727, 0.005, 0.391, 0.005);
        trim(M.lightPanel, tower + 0.079, 0.455, cz + row * 0.727, 0.016, 0.005, 0.005);
        const filing = dx - 0.55;
        deco(beveledBoxGeo(0.335, 0.55, 0.56), M.frame, trs(filing, 0.32, cz + row * 0.442));
        for (let n = 0; n < 3; n++) {
          const y = 0.145 + n * 0.18;
          deco(beveledBoxGeo(0.322, 0.17, 0.018, 0.006), M.greyPlastic, trs(filing, y, cz + row * 0.73));
          trim(M.frame, filing, y + 0.045, cz + row * 0.747, 0.117, 0.014, 0.027);
        }
        const chair = buildPropMesh('chair', podIndex);
        stamp(chair, dx, PROPS.chair.half[1], cz + row * 1.3, (row < 0 ? 0 : Math.PI) + Math.sin(podIndex * 4.7) * 0.24);
        groundShadow(dx, cz + row * 1.3, 0.45, 0.45);
        colliders.push({ x: dx, y: 0.25, z: cz + row * 1.3, hx: 0.27, hy: 0.25, hz: 0.27 });
      }
    }
    solid(cx, 0, cz, 3.3, 1.3, 0.06, M.fabric);
    solid(cx, 1.3, cz, 3.34, 0.03, 0.08, M.frame, { collide: false });
    // Cable tray and modest under-desk bracing give the desks construction detail.
    solid(cx, 0.47, cz, 3.06, 0.075, 0.19, M.darkMetal, { collide: false });
    radar.push({ x: cx, z: cz, hx: 1.6, hz: 0.83, tall: false });
  }
  for (const x of [-18.5, -6, 6, 18.5]) for (const z of [-8, 8]) deskPod(x, z);

  for (const [x, z] of [[-12, 0], [12, 0], [-24, -8], [24, 8]]) {
    solid(x, 0, z, 0.8, WALL_H, 0.8, M.concrete);
    solid(x, 0, z, 0.85, 0.13, 0.85, M.baseboard, { collide: false });
    solid(x, WALL_H - 0.12, z, 0.92, 0.1, 0.92, M.greyPlastic, { collide: false });
    const accent = x < 0 ? M.orangeTrim : M.blueTrim;
    trim(M.accentWall, x, 0.51, z, 0.822, 0.76, 0.822);
    trim(accent, x, 0.94, z, 0.824, 0.1, 0.824);
    trim(accent, x, 2.69, z, 0.828, 0.055, 0.828);
    trim(M.accentWall, x, 2.98, z, 0.833, 0.52, 0.833);
    for (const face of [-1, 1]) {
      deco(planeGeo(0.79, 0.198), x < 0 ? M.logoAuto : M.logoDjb, trs(x + face * 0.418, 2.99, z, 0, face * Math.PI / 2), false);
    }
    prop('plant', x + 0.75, 0, z + 0.75, 0, Math.abs(x | 0));
  }
  prop('extinguisher', -12.5, 0, -0.55);
  prop('extinguisher', 12.5, 0, 0.55);
  solid(0, 0, 0, 4.2, 1.1, 1.2, M.darkWood);
  solid(0, 1.1, 0, 4.3, 0.04, 1.3, stone, { radar: false });
  for (const side of [-1, 1]) {
    trim(M.frame, 0, 0.12, side * 0.608, 4.21, 0.24, 0.024);
    trim(M.lightPanel, 0, 1.035, side * 0.609, 4.12, 0.018, 0.024);
    for (let i = -9; i <= 9; i++) trim(M.wood, 0.21 * i, 0.61, side * 0.617, 0.174, 0.72, 0.047);
    trim(M.accentWall, side * 2.109, 0.558, 0, 0.033, 1.06, 1.202);
    deco(planeGeo(1.09, 0.2725), side < 0 ? M.logoAuto : M.logoDjb, trs(side * 2.13, 0.665, 0, 0, side * Math.PI / 2), false);
  }
  // Center showroom. The display is part of the only 206 Plus spawn.
  gun('plus', 0, 1.39, 0);
  const gold = new THREE.MeshStandardMaterial({ color: 0xffae0d, metalness: 0.5, roughness: 0.28 });
  const cyan = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.06, 3, 3.5) });
  for (const side of [-1, 1]) {
    const face = side === 1 ? 0 : Math.PI;
    trim(M.frame, 0, 0.63, side * 0.65, 2.72, 0.72, 0.04);
    deco(planeGeo(2.64, 0.66), overdrive(), trs(0, 0.63, side * 0.672, 0, face), false);
    for (let i = 0; i < 4; i++) for (const s of [-1, 1]) {
      deco(boxGeo(0.055, 0.43, 0.025), gold, trs(s * (1.51 + i * 0.129), 0.633, side * 0.655, 0, 0, s * 0.36));
    }
    trim(gold, side * 1.73, 1.148, 0, 0.62, 0.012, 1.22);
    trim(cyan, 0, 0.219, side * 0.626, 4.11, 0.022, 0.02);
  }
  for (const r of [0.48, 0.55]) deco(new THREE.TorusGeometry(r, 0.009, 5, 64), cyan, trs(0, 1.16, 0, Math.PI / 2), false);
  for (const [y, r, mat] of [[4.13, 1.58, M.frame], [4.23, 1.58, gold], [4.32, 1.42, cyan], [4.01, 1.55, cyan]]) {
    deco(new THREE.TorusGeometry(r, mat === cyan ? 0.022 : 0.074, 8, 80), mat, trs(0, y, 0, Math.PI / 2), false);
  }
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2, x = Math.sin(a), z = Math.cos(a);
    trim(M.frame, x * 1.55, 5.34, z * 1.55, 0.027, 2.41, 0.027);
    deco(planeGeo(2, 0.5), overdrive(), trs(x * 1.1, 3.745, z * 1.1, 0, a), false);
    deco(boxGeo(2.18, 0.57, 0.069), M.frame, trs(x * 1.06, 3.745, z * 1.06, 0, a), false);
  }
  collider(0, 3.85, 0, 1.1, 0.41, 1.1, { radar: false });
  prop('printer', -2.4, 0, -19.1);
  prop('mug', 1.2, 1.1, -20.5, 0, 1);
  solid(-12, 0, 8, 0.5, 2.0, 2.4, M.darkWood);
  solid(12, 0, -8, 0.5, 2.0, 2.4, M.darkWood);
  for (const [x, z] of [[-12, 8], [12, -8]]) for (let s = 0; s < 3; s++) {
    trim(M.wood, x, 0.23 + s * 0.6, z, 0.58, 0.045, 2.39);
    for (let k = -1.05; k < 1.05; k += 0.07) {
      const h = 0.34 + 0.08 * Math.sin(k * 49), mat = bookMats[Math.abs(Math.floor(k * 50 + s * 3 + x)) % 6];
      for (const side of [-1, 1]) deco(planeGeo(0.055, h), mat, trs(x + side * 0.26, 0.247 + s * 0.6 + h / 2, z + k, 0, side * Math.PI / 2), false);
    }
  }
  for (const [x, z] of [[-9, -12.5], [9, 12.5]]) solid(x, 0, z, 2.4, 1.25, 0.5, M.frame);
  gun('ak47', -26, 0, 8);
  gun('ak47', 26, 0, -8);
  gun('mp5', -12, 0, -3);
  gun('mp5', 12, 0, 3);
  gun('ump45', -19, 0, 3.5);
  gun('ump45', 19, 0, -3.5);
  // Symmetric resupply counters on the two outer routes.
  for (const side of [-1, 1]) {
    const x = 25.9 * side, z = 6.1 * side;
    const accent = side < 0 ? M.orangeTrim : M.blueTrim;
    solid(x, 0, z, 0.79, 0.69, 2.45, M.frame);
    solid(x, 0.69, z, 0.82, 0.044, 2.49, M.darkWood, { radar: false });
    for (const dz of [-1.12, 1.12]) trim(accent, x, 0.365, z + dz, 0.807, 0.65, 0.074);
    for (const s of [-1, 1]) {
      trim(M.lightPanel, x + 0.397 * s, 0.594, z, 0.009, 0.012, 2.12);
      for (let k = -1; k <= 1; k++) trim(M.metal, x + 0.4 * s, 0.37, z + 0.7 * k, 0.019, 0.047, 0.25);
    }
    gun('rpg', x, 0.734, z);
  }
  gun('scar', -2.5, 0, 18);
  gun('scar', 2.5, 0, -18);
  prop('bin', -9.5, 0, -12, 0);
  prop('bin', 9.5, 0, 12, 0);
  deco(new THREE.PlaneGeometry(0.64, 0.9), M.posters[1], trs(-23.59, 1.7, -8, 0, Math.PI / 2), false);
  deco(new THREE.PlaneGeometry(0.64, 0.9), M.posters[2], trs(23.59, 1.7, 8, 0, -Math.PI / 2), false);

  /* ---------- AUTO spawn: automotive garage ---------- */
  function car(cx, cz) {
    stamp(hatchback(), cx, 0, cz);
    groundShadow(cx, cz, 1.75, 4.1);
    colliders.push({ x: cx, y: 0.47, z: cz, hx: 0.93, hy: 0.47, hz: 2.15 });
    colliders.push({ x: cx, y: 1.22, z: cz - 0.2, hx: 0.8, hy: 0.28, hz: 1.05 });
    radar.push({ x: cx, z: cz, hx: 0.93, hz: 2.15, tall: false });
  }
  car(-34.5, 12);
  // Inspection bay with a suspended hexagonal light array, floor markings,
  // steel service rails and small recessed inspection gratings.
  for (const side of [-1, 1]) {
    const x = -34.5 + side * 1.65;
    trim(gold, x, 0.007, 12, 0.077, 0.003, 5.94);
    trim(M.frame, x - side * 0.88, 0.007, 12, 0.28, 0.003, 5.32);
    for (let i = -29; i <= 29; i++) trim(M.metal, x - side * 0.88, 0.009, 12 + i * 0.09, 0.25, 0.002, 0.025);
    for (let i = -11; i <= 11; i++) deco(boxGeo(0.083, 0.002, 0.27), gold, trs(x + side * 0.174, 0.007, 12 + i * 0.239, 0, 0.71), false);
    for (let i = -3; i <= 3; i++) {
      const px = -34.5 + side * (i % 2 ? 0.54 : 1.08), pz = 12 + i * 0.935;
      for (let j = 0; j < 6; j++) {
        const a = j * Math.PI / 3;
        const xx = px + 0.495 * Math.cos(a), zz = pz + 0.495 * Math.sin(a);
        deco(boxGeo(0.064, 0.07, 0.58), M.frame, trs(xx, 3.124, zz, 0, -a), false);
        deco(boxGeo(0.031, 0.011, 0.57), M.lightPanel, trs(xx, 3.085, zz, 0, -a), false);
      }
    }
  }
  function tires(x, z, n) {
    for (let i = 0; i < n; i++) deco(new THREE.TorusGeometry(0.3, 0.13, 10, 20), rubber, trs(x, 0.13 + i * 0.26, z, Math.PI / 2));
    collider(x, n * 0.13, z, 0.43, n * 0.13, 0.43);
    groundShadow(x, z, 0.7, 0.7);
  }
  tires(-38.8, -26.8, 4); tires(-37.9, -26.8, 3); tires(-38.8, 26.8, 5); tires(-31, -9, 3);
  for (const sign of [-1, 1]) {
    trim(M.accentWall, sign * 39.83, 0.57, 0, 0.057, 0.92, 55.6);
    trim(sign < 0 ? M.orangeTrim : M.blueTrim, sign * 39.83, 1.066, 0, 0.068, 0.072, 55.6);
    for (const z of [-10, 10]) {
      deco(planeGeo(3.4, 1.62), z < 0 ? M.notices : M.blueprint, trs(sign * 39.82, 2.07, z, 0, -sign * Math.PI / 2), false);
    }
  }
  solid(-39.4, 0, -12, 0.8, 1.05, 1.6, M.red);
  for (let d = 0; d < 5; d++) solid(-39.0, 0.15 + d * 0.18, -12, 0.02, 0.02, 1.2, M.chrome, { collide: false });
  solid(-33, 0, -20, 1.4, 0.14, 1.2, M.wood);
  solid(-33, 0.14, -20, 0.9, 0.8, 0.7, M.darkMetal);
  deco(new THREE.CylinderGeometry(0.12, 0.12, 0.9, 12), M.chrome, trs(-33, 0.75, -20, 0, 0, Math.PI / 2));
  for (const z of [-4.5, 4.5]) {
    const x = -39.4, levels = [0.12, 0.66, 1.2, 1.74];
    for (const dx of [-0.32, 0.32]) for (const dz of [-1.47, 1.47]) solid(x + dx, 0, z + dz, 0.05, 2.2, 0.05, M.orangeTrim, { collide: false });
    for (const y of levels) {
      solid(x, y, z, 0.7, 0.04, 3, M.metal, { collide: false });
      for (let k = -1; k <= 1; k++) if ((k + y * 10 | 0) % 3) deco(boxGeo(0.5, 0.34, 0.7), cardboard, trs(x, y + 0.21, z + k * 0.92, 0, (k * 0.13) % 0.2));
    }
    collider(x, 1.1, z, 0.35, 1.1, 1.5);
  }
  solid(-31.5, 0, 22, 1.5, 1.2, 1.5, cardboard);
  solid(-31.5, 1.2, 22.2, 1, 0.8, 1, cardboard);
  gun('mp5', -34, 0, 24);
  prop('extinguisher', -39.5, 0, 8.6);
  prop('bin', -29, 0, -26.8);
  prop('monitor', -33, 0.94, -20, 0.6, 3);

  /* ---------- DJB spawn: corporate lounge ---------- */
  solid(34, 0.72, 12, 2.74, 0.04, 1.52, new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 0.6 }));
  solid(34, 0.76, 12, 0.02, 0.15, 1.6, M.whitePlastic, { collide: false });
  solid(34, 0, 12, 2.4, 0.72, 1.2, M.darkMetal, { collide: false });
  colliders.push({ x: 34, y: 0.38, z: 12, hx: 1.37, hy: 0.38, hz: 0.76 });
  radar.push({ x: 34, z: 12, hx: 1.37, hz: 0.76, tall: false });
  for (const z of [-24, -20, -16]) {
    solid(39.4, 0, z, 0.7, 1.35, 1.8, M.greyPlastic);
    for (let d = 0; d < 3; d++) solid(39.04, 0.2 + d * 0.43, z, 0.02, 0.03, 0.3, M.chrome, { collide: false });
  }
  for (const [x, z] of [[31.5, -22], [33, 22], [31.5, 23.3]]) {
    solid(x, 0, z, 1.2, 1.2, 1.2, cardboard);
    solid(x + 0.1, 1.2, z, 0.8, 0.6, 0.8, cardboard, { radar: false });
  }
  solid(39.2, 0, 4.5, 0.9, 0.45, 3, M.leather);
  solid(39.55, 0.45, 4.5, 0.2, 0.5, 3, M.leather, { radar: false });
  deco(planeGeo(3.2, 4.4), new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 1 }), trs(37.6, 0.006, 5.2, -Math.PI / 2), false);
  solid(37.5, 0, 4.5, 0.8, 0.4, 1.5, M.darkWood);
  prop('mug', 37.4, 0.4, 4.1, 0, 1);
  prop('laptop', 37.6, 0.4, 4.9, Math.PI / 2, 0);
  solid(37.2, 0, 7.4, 2.6, 0.45, 0.9, M.leather);
  solid(37.2, 0.45, 7.75, 2.6, 0.5, 0.2, M.leather, { radar: false });
  for (const sx of [-1.35, 1.35]) solid(37.2 + sx, 0.45, 7.4, 0.12, 0.25, 0.9, M.leather, { radar: false, collide: false });
  solid(39.5, 0, -6, 0.4, 1.1, 0.4, M.whitePlastic);
  deco(new THREE.CylinderGeometry(0.15, 0.15, 0.4, 16), new THREE.MeshStandardMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.6, roughness: 0.1 }), trs(39.5, 1.3, -6), false);
  gun('mp5', 34, 0, -24);
  prop('extinguisher', 39.5, 0, -8.6);
  prop('bin', 29, 0, 26.8);
  prop('plant', 39.3, 0, 26.9, 0, 5);
  prop('plant', 39.3, 0, -26.9, 0, 6);

  // Distinct departure halls. Exposed orange services contrast with the
  // lounge's oak slat ceiling and blue cove lighting.
  for (const side of [-1, 1]) {
    const accent = side < 0 ? M.orangeTrim : M.blueTrim;
    for (const dz of [-1, 1]) {
      const z = dz * 4.6;
      trim(accent, side * 34, 3.06, z, 11.6, 0.075, 0.12);
      trim(M.lightPanel, side * 34, 3.015, z, 11.5, 0.015, 0.049);
      for (let i = 0; i < 7; i++) trim(M.frame, side * (29 + 1.64 * i), 3.222, z, 0.032, 0.29, 0.066);
      trim(M.frame, side * 34, 0.009, dz * 4.74, 11.95, 0.004, 0.108);
      trim(accent, side * 34, 0.009, dz * 4.82, 11.95, 0.004, 0.027);
      for (let i = 0; i < 5; i++) {
        const x = side * (29 + 1.76 * i);
        for (let k = -1; k <= 1; k++) deco(boxGeo(0.098, 0.003, 0.367),
          accent, trs(x + k * 0.181, 0.009, dz * 2.337, 0, dz * side * -0.62), false);
      }
    }
    for (let j = -4; j <= 4; j++) {
      const z = j * 5.8;
      if (j === 0) continue;
      trim(M.frame, 28.174 * side, 1.67, z, 0.087, 3.32, 0.182);
      trim(accent, 28.226 * side, 1.7, z, 0.023, 1.8, 0.076);
      trim(M.lightPanel, 28.229 * side, 2.74, z, 0.023, 0.153, 0.076);
      trim(M.frame, -34, 3.139, z, 11.55, 0.159, 0.173);
      trim(M.orangeTrim, -34, 3.051, z, 11.47, 0.018, 0.14);
    }
    for (let n = 0; n < 3; n++) {
      const x = -34 + side * (1.964 + 0.179 * n);
      deco(new THREE.CylinderGeometry(0.058, 0.058, 54, 10), [M.metal, M.orangeTrim, M.red][n], trs(x, 3.205, 0, Math.PI / 2), false);
    }
    trim(M.darkWood, 34 + side * 1.98, 3.355, 0, 2.2, 0.08, 55.8);
    for (let n = -5; n <= 5; n++) trim(Math.abs(n) === 4 ? M.lightPanel : M.wood, 34 + side * 1.98 + n * 0.195, 3.225, 0, 0.089, 0.226, 55.8);
  }
  /* ---------- ceiling lights ---------- */
  for (const cx of [-15, 0]) {
    const width = cx === 0 ? 6.5 : 9.5;
    trim(M.darkMetal, cx, 3.365, -21.5, width, 0.06, 2.35);
    for (let i = -6; i <= 6; i++) {
      const luminous = Math.abs(i) === 4;
      trim(luminous ? M.lightPanel : M.wood, cx, 3.24, -21.5 + i * 0.18, width, luminous ? 0.11 : 0.215, 0.08);
    }
  }

  for (const x of xs) for (const z of zs) {
    if (Math.abs(x) < HALL.x && Math.abs(z) < HALL.z) continue;
    if (x === -36 && z === 10) continue;
    deco(boxGeo(1.3, 0.075, 0.68), M.frame, trs(x, WALL_H - 0.045, z), false);
    deco(boxGeo(1.23, 0.025, 0.61), M.whitePlastic, trs(x, WALL_H - 0.088, z), false);
    deco(boxGeo(1.12, 0.015, 0.50), M.lightPanel, trs(x, WALL_H - 0.109, z), false);
    if (quality.shadows) for (let rib = -0.4; rib <= 0.4; rib += 0.2) {
      deco(boxGeo(0.014, 0.022, 0.51), M.greyPlastic, trs(x + rib, WALL_H - 0.124, z), false);
    }
  }
  for (const x of [-33, -18, 0, 18, 33]) for (const z of [-16, 0, 16]) {
    if (!z && Math.abs(x) < HALL.x) continue;
    deco(boxGeo(0.7, 0.045, 0.7), M.greyPlastic, trs(x, WALL_H - 0.03, z), false);
    deco(planeGeo(0.64, 0.64), M.vent, trs(x, WALL_H - 0.055, z, Math.PI / 2), false);
  }

  // Power outlets, conduits and AC return grilles provide familiar human-scale
  // reference along the office walls. They never obstruct the navigation mesh.
  for (const x of [-23.87, -6.13, 6.13, 23.87]) for (const z of [-25.5, 25.5]) {
    const sign = x < 0 ? 1 : -1;
    deco(boxGeo(0.028, 0.12, 0.21), M.whitePlastic, trs(x, 0.34, z), false);
    for (const dz of [-0.052, 0.052]) {
      deco(boxGeo(0.032, 0.012, 0.006), M.darkMetal, trs(x + sign * 0.007, 0.34, z + dz - 0.015), false);
      deco(boxGeo(0.032, 0.012, 0.006), M.darkMetal, trs(x + sign * 0.007, 0.34, z + dz + 0.015), false);
    }
  }
  for (const x of [-39.81, 39.81]) for (const z of [-18, 18]) {
    const ry = x < 0 ? Math.PI / 2 : -Math.PI / 2;
    deco(planeGeo(1.1, 0.65), M.vent, trs(x, 2.58, z, 0, ry), false);
    deco(boxGeo(0.04, 1.25, 0.04), M.greyPlastic, trs(x, 1.67, z + 0.62), false);
    deco(boxGeo(0.055, 0.17, 0.11), M.red, trs(x, 1.03, z + 0.62), false);
  }

  const meshes = batch.build(root);
  for (const m of meshes) {
    if (m.material === M.contactShadow || m.material === M.windowLight) {
      m.renderOrder = 1;
      continue;
    }
    const p = m.geometry.attributes.position;
    if (m.material.lightMap) {
      const uv1 = new THREE.BufferAttribute(new Float32Array(p.count * 2), 2);
      for (let i = 0; i < p.count; i++) uv1.setXY(i, 0.5 + p.getX(i) / W, 0.5 - p.getZ(i) / D);
      m.geometry.setAttribute('uv1', uv1);
    }
    if (m.material === M.drywall) {
      m.material = m.material.clone();
      m.material.vertexColors = true;
      const tint = new THREE.BufferAttribute(new Float32Array(p.count * 3), 3);
      const { smoothstep } = THREE.MathUtils;
      for (let i = 0; i < p.count; i++) {
        const y = p.getY(i), x = p.getX(i), z = p.getZ(i);
        const distance = Math.min(y, WALL_H - y);
        const edge = 0.52 + 0.48 * smoothstep(distance, 0, 0.78);
        const daylight = smoothstep(Math.abs(z), 19, 28);
        const rhythm = 1 + 0.21 * Math.cos((x + z) * Math.PI / 2.8);
        const light = edge * (0.63 + 0.78 * smoothstep(y, 0, 2.7)) * rhythm;
        tint.setXYZ(i, light + daylight * 0.36, light + daylight * 0.58, light + daylight * 0.87);
      }
      m.geometry.setAttribute('color', tint);
    }

  }
  root.traverse(o => {
    if (o.material && o.material.envMapIntensity !== undefined && o.material !== M.glass && o.material !== M.chrome) o.material.envMapIntensity = 0.45;
  });

  const lights = addLights(scene, quality);
  return { root, colliders, radar, gunSpots, propSpots, bounds: BOUNDS, spawns: SPAWNS, lights };
}

// yaw -PI/2 faces +x (towards the enemy), +PI/2 faces -x.
export const SPAWNS = {
  1: [[-36, -22], [-36, -10], [-36, 0], [-36, 10], [-36, 20], [-31, -5], [-31, 5], [-33, -15], [-33, 16]].map(([x, z]) => ({ x, z, yaw: -Math.PI / 2 })),
  2: [[36, -22], [36, -10], [36, 0], [36, 10], [36, 20], [31, -5], [31, 5], [33, -15], [33, 16]].map(([x, z]) => ({ x, z, yaw: Math.PI / 2 })),
};

function addLights(scene, quality) {
  const lights = [];
  scene.fog = new THREE.FogExp2(0x97b1c9, 0.0078);
  scene.add(new THREE.HemisphereLight(0xc3deff, 0x92725e, 0.75));

  const sun = new THREE.DirectionalLight(0xffdeb0, quality.shadows ? 5.1 : 1.14);
  sun.position.set(46, 52, 33);
  sun.target.position.set(0, 0, 0);
  scene.add(sun, sun.target);
  if (quality.shadows) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(quality.shadowSize, quality.shadowSize);
    Object.assign(sun.shadow.camera, { left: -55, right: 55, top: 45, bottom: -45, near: 10, far: 160 });
    sun.shadow.bias = -0.00014;
    sun.shadow.normalBias = 0.03;
  }

  // Three r160 uses the viewing camera's layers for both shadow passes.
  // Clip away everything above the lamps using the vertical key's near plane.
  const overhead = new THREE.DirectionalLight(0xc8dcff, quality.shadows ? 1.24 : 1.32);
  overhead.position.set(0, 40, 0);
  overhead.target.position.set(0, 0, 0);
  scene.add(overhead, overhead.target);
  if (quality.shadows) {
    overhead.castShadow = true;
    overhead.shadow.mapSize.set(quality.shadowSize, quality.shadowSize);
    Object.assign(overhead.shadow.camera, { left: -42, right: 42, top: 30, bottom: -30, near: 36.82, far: 41 });
    overhead.shadow.camera.up.set(0, 0, -1);
    overhead.shadow.bias = -0.0012;
    overhead.shadow.normalBias = 0.022;
    overhead.shadow.radius = 2.5;
  }

  const spots = [
    [0, 0, 0x7dffff, 18], [-18.5, -8, 0xfff1dc, 12], [18.5, 8, 0xe3edee, 12], [-18.5, 8, 0xfff1dc, 12], [18.5, -8, 0xe3edee, 12],
    [-34, 0, 0xffd7a1, 9], [34, 0, 0xc5e0ed, 9], [15, 21.5, 0xa6cdda, 14], [-15, -21.5, 0xfff1dc, 12], [15, -21.5, 0xffe0b0, 12],
    [-15, 21.5, 0xfff1dc, 12], [0, -21, 0xfff1dc, 10], [-6, -8, 0xfff1dc, 10], [6, 8, 0xfff1dc, 10], [0, 22, 0xfff1dc, 10], [-34, 20, 0xffb070, 10],
  ];
  for (const [x, z, color, power] of spots.slice(0, quality.lights)) {
    const l = new THREE.SpotLight(color, power * (Math.abs(z) < 13 && Math.abs(x) < 27 ? 1.35 : 2.25), 14, 1.2, 0.85, 1.3);
    l.position.set(x, WALL_H - 0.05, z);
    l.target.position.set(x, 0, z);
    scene.add(l, l.target);
    lights.push(l);
  }
  return { sun, overhead, points: lights };
}
