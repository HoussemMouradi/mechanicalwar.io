import { DENT_TRAVEL, propBox } from './demolition.js';
import { buildYard } from './yard.js';
import * as THREE from 'three';
import { buildAtrium, hangingGarden, polishAisle, HALL } from './atrium.js';
import { dressOffice } from './studio.js';
import { overdrive } from './motors.js';
import { materials, TEX } from './textures.js';
import { StaticBatch, boxGeo, beveledBoxGeo, planeGeo, trs } from './geometry.js';
import { PROPS } from './config.js';

export const WALL_H = 3.4;
const DOOR_H = 2.3;
export const BOUNDS = { minX: -76, maxX: 76, minZ: -56, maxZ: 56 };
const DURABILITY = { glass: 24, wood: 70, prop: 110, metal: 110, concrete: 150 };

// Layout (top view, +x east, +z south):
//   west  x<-28 : AUTO spawn (automotive garage)      east x>28 : DJB spawn
//   north z<-15 : conference room | reception | CEO office
//   middle      : open-plan desks, pillars, cover
//   south z>15  : kitchen | print room | server room
export function buildWorld(scene, quality) {
  const M = materials();
  const xs = [-36, -31, -26, -20, -15, -10, -3, 3, 10, 15, 20, 26, 31, 36];
  const zs = [-25, -20, -10, -4, 4, 10, 20, 25];
  const parts = [];
  const batch = new StaticBatch(ownerAt);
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
  const parcel = TEX.artwork('parcel', 768, 768, '#b08850');
  const cardboard = new THREE.MeshStandardMaterial({ map: parcel, bumpMap: parcel, bumpScale: 0.003, roughness: 0.84 });
  const print = TEX.artwork('murals', 1536, 1024, '#384452');
  const mural = new THREE.MeshStandardMaterial({ map: print, emissiveMap: print, emissive: 0xffffff,
    emissiveIntensity: 0.43, roughness: 0.63 });
  const bookMats = [0x9d412f, 0x486b87, 0x527763, 0xd8c4a8, 0x334155, 0xa17126].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 }));

  // Baked contact occlusion remains visible with dynamic shadows disabled. It is
  // static, batched and confined to the floor, so low/mobile adds no light passes.
  function groundShadow(x, z, w, d, ry = 0, partId) {
    batch.add(planeGeo(w + 0.55, d + 0.55), M.contactShadow, trs(x, 0.012, z, -Math.PI / 2, 0, -ry), { cast: false, receive: false, partId });
  }

  // Snap decorative details to their supporting surface once at build time.
  // Floor inlays and remote scenery are permanent. Structural meshes, glass,
  // and fixtures spanning multiple supports can supply an explicit part ID.
  function ownerAt(x, y, z) {
    if (y < 0.01) return null;
    let best = 1.5 ** 2, owner = null;
    for (const p of colliders) {
      const dx = Math.max(0, Math.abs(p.x - x) - p.hx);
      const dz = Math.max(0, Math.abs(p.z - z) - p.hz);
      if (dx * dx + dz * dz >= best) continue;
      const dy = Math.max(0, Math.abs(p.y - y) - p.hy);
      const dist = dx * dx + dy * dy + dz * dz;
      if (dist >= best) continue;
      owner = p.partId ?? null;
      best = dist;
      if (!best) break;
    }
    return owner;
  }

  function collider(x, y, z, hx, hy, hz, opts = {}) {
    const c = { x, y, z, hx, hy, hz, ...opts };
    if (c.kind === 'glass') c.glass = true;
    if (!opts.indestructible && opts.partId == null) {
      const kind = opts.kind || (c.glass ? 'glass' : 'prop');
      c.partId = parts.length;
      parts.push({ id: c.partId, x, y, z, hx, hy, hz, kind, hp: opts.hp ?? DURABILITY[kind] });
      if (opts.supports) parts[c.partId].supports = opts.supports;
    }
    colliders.push(c);
    if (opts.radar !== false) radar.push({ x, z, hx, hz, tall: y + hy > 1.6, glass: !!c.glass, partId: c.partId });
    return opts.indestructible ? null : c.partId;
  }

  // A few extra vertices along painted walls support soft, baked light falloff.
  function plaster(w, h, d, meters) {
    const g = new THREE.BoxGeometry(w, h, d, Math.ceil(w / 0.72), Math.ceil(h / 0.42), Math.ceil(d / 0.72));
    const { normal, uv } = g.attributes;
    for (let i = 0; i < uv.count; i++) {
      const a = normal.getX(i) ? d : w, b = normal.getY(i) ? d : h;
      uv.setXY(i, uv.getX(i) * a / meters, uv.getY(i) * b / meters);
    }
    return g;
  }

  function carton(w, h, d) {
    const g = beveledBoxGeo(w, h, d, 0.014);
    const { position, normal, uv } = g.attributes;
    for (let i = 0; i < uv.count; i++) {
      const x = position.getX(i) / w, y = position.getY(i) / h, z = position.getZ(i) / d;
      const nx = normal.getX(i), nz = normal.getZ(i);
      // Keep the shipping label upright on both axes. The lid is plain tape.
      if (Math.abs(normal.getY(i)) > 0.5) uv.setXY(i, 0.16 + x * 0.28, 0.74 + z * 0.46);
      else uv.setXY(i, 0.5 + (nx ? -z * Math.sign(nx) : x * Math.sign(nz)), 0.5 + y);
    }
    return g;
  }

  // Box with bottom at y0; textures tile in world space.
  function solid(x, y0, z, w, h, d, mat, opts = {}) {
    const finishEdge = h <= 0.15 && h >= 0.025 && w > 1 && d > 0.4 && [M.wood, M.darkWood, stone].includes(mat);
    const geo = mat === cardboard ? carton(w, h, d)
      : mat === M.drywall ? plaster(w, h, d, mat.userData.meters) : finishEdge ? beveledBoxGeo(w, h, d, Math.min(0.012, h * 0.25), mat.userData.meters || 0) : boxGeo(w, h, d, mat.userData.meters || 0);
    let partId = opts.indestructible ? null : opts.partId;
    if (opts.collide !== false) {
      let kind = 'metal';
      if (mat === M.glass || opts.glass) kind = 'glass';
      else if ([M.drywall, M.concrete, stone, M.accentWall].includes(mat)) kind = 'concrete';
      else if ([M.wood, M.darkWood, cardboard, M.fabric, M.leather].includes(mat)) kind = 'wood';
      else if ([M.whitePlastic, M.blackPlastic, M.greyPlastic].includes(mat)) kind = 'prop';
      partId = collider(x, y0 + h / 2, z, w / 2, h / 2, d / 2, { kind, ...opts });
    }
    if (partId != null && opts.partId == null) {
      parts[partId].finish = mat;
      if (opts.container) parts[partId].container = true;
      if ([cardboard, M.leather, M.fabric].includes(mat)) parts[partId].soft = true;
    }
    batch.add(geo, mat, trs(x, y0 + h / 2, z, 0, opts.ry || 0, 0), { cast: opts.cast !== false, partId });
    if (y0 === 0 && h > 0.3 && Math.max(w, d) < 13) groundShadow(x, z, w, d, opts.ry || 0, partId);
    return partId;
  }

  function deco(geo, mat, matrix, cast = true, partId) { batch.add(geo, mat, matrix, { cast, partId }); }

  // All architectural trim goes straight into the static batch, outside the
  // collision, pickup and radar paths.
  function trim(mat, x, y, z, w, h, d, partId) {
    deco(boxGeo(w, h, d, mat.userData.meters || 0), mat, trs(x, y, z), false, partId);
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

  function panels(a, b, width = 2.5) {
    const count = Math.ceil((b - a) / width);
    const len = (b - a) / count;
    return Array.from({ length: count }, (_, i) => ({ mid: a + len * (i + 0.5), len }));
  }

  // axis 'x': wall runs along x at z=fixed. axis 'z': runs along z at x=fixed.
  function wall(axis, fixed, from, to, gaps = [], mat = M.drywall, t = 0.2, opts = {}) {
    const alongX = axis === 'x';
    for (const { a, b, gap } of segments(from, to, gaps)) {
      if (gap && opts.garage) continue;
      const width = gap || opts.indestructible ? b - a : 2.5;
      for (const { mid, len } of panels(a, b, width)) {
        const x = alongX ? mid : fixed, z = alongX ? fixed : mid;
        const w = alongX ? len : t, d = alongX ? t : len;
        if (gap) {
          const id = solid(x, DOOR_H, z, w, WALL_H - DOOR_H, d, mat, { ...opts, radar: false });
          trim(M.frame, x, DOOR_H - 0.03, z, alongX ? len : t + 0.05, 0.06, alongX ? t + 0.05 : len, id);
          for (const edge of [a, b]) {
            trim(M.frame, alongX ? edge : fixed, DOOR_H / 2, alongX ? fixed : edge,
              alongX ? 0.06 : t + 0.05, DOOR_H, alongX ? t + 0.05 : 0.06);
          }
          continue;
        }
        const id = solid(x, 0, z, w, WALL_H, d, mat, opts);
        trim(M.baseboard, x, 0.05, z, alongX ? len : t + 0.03, 0.1, alongX ? t + 0.03 : len, id);
        trim(M.greyPlastic, x, WALL_H - 0.055, z, alongX ? len : t + 0.10, 0.07, alongX ? t + 0.10 : len, id);
        if (opts.garage) {
          const side = Math.sign(fixed);
          trim(M.accentWall, side * 39.83, 0.57, z, 0.057, 0.92, len, id);
          trim(side < 0 ? M.orangeTrim : M.blueTrim, side * 39.83, 1.066, z, 0.068, 0.072, len, id);
        }
      }
    }
  }

  function glassWall(axis, fixed, from, to, gaps = []) {
    const alongX = axis === 'x';
    for (const { a, b, gap } of segments(from, to, gaps)) {
      for (const { mid, len } of panels(a, b, gap ? b - a : 1.8)) {
        const x = alongX ? mid : fixed, z = alongX ? fixed : mid;
        const w = alongX ? len : 0.08, d = alongX ? 0.08 : len;
        if (gap) {
          solid(x, DOOR_H, z, w, WALL_H - DOOR_H, d, M.drywall, { radar: false });
          continue;
        }
        const partId = collider(x, WALL_H / 2, z, w / 2, WALL_H / 2, d / 2, { glass: true });
        trim(M.frame, x, 0.05, z, w, 0.1, d, partId);
        trim(M.frame, x, WALL_H - 0.06, z, w, 0.12, d, partId);
        const pane = { cast: false, receive: false, partId };
        batch.add(planeGeo(len, WALL_H - 0.22), M.glass, trs(x, WALL_H / 2 - 0.01, z, 0, alongX ? 0 : Math.PI / 2), pane);
        batch.add(boxGeo(alongX ? len : 0.085, 0.3, alongX ? 0.085 : len), frost, trs(x, 1.25, z), pane);
        for (const side of [-1, 1]) {
          const edge = mid + side * (len / 2 - 0.0125);
          trim(M.frame, alongX ? edge : fixed, WALL_H / 2, alongX ? fixed : edge,
            alongX ? 0.025 : 0.1, WALL_H, alongX ? 0.1 : 0.025, partId);
        }
      }
    }
  }

  // Each exterior bay has an independently breakable sill, window and lintel.
  function windowWall(z, from, to, inward) {
    for (const { mid: x, len } of panels(from, to)) {
      const base = solid(x, 0, z, len, 0.95, 0.3, M.drywall);
      trim(M.baseboard, x, 0.05, z + inward * 0.16, len, 0.1, 0.03, base);
      solid(x, 0.93, z + inward * 0.2, len, 0.05, 0.22, stone, { radar: false, partId: base });
      const header = solid(x, 2.75, z, len, WALL_H - 2.75, 0.3, M.drywall, { radar: false, supports: [base] });
      trim(M.frame, x, 3.35, z + inward * 0.147, len, 0.099, 0.12, header);
      trim(M.greyPlastic, x, 2.71, z + inward * 0.14, len, 0.08, 0.12, header);
      const partId = collider(x, 1.85, z, len / 2, 0.9, 0.08, { glass: true });
      batch.add(planeGeo(len, 1.8), M.glass, trs(x, 1.85, z), { cast: false, receive: false, partId });
      for (const s of [-1, 1]) trim(M.frame, x + s * (len / 2 - 0.0225), 1.85, z, 0.045, 1.8, 0.16, partId);
      trim(M.frame, x, 1.8075, z, len, 0.055, 0.11, partId);
      for (let n = 0; n < 3 + Math.abs(Math.round(x / 2.5)) % 5; n++) {
        deco(boxGeo(len - 0.12, 0.022, 0.10), M.greyPlastic, trs(x, 2.61 - n * 0.08, z + inward * 0.13, inward * 0.2), false, partId);
      }
      if (inward < 0) {
        batch.add(planeGeo(2.32, 3.6), M.windowLight, trs(x - 0.7, 0.008, z - 2.6, -Math.PI / 2, 0, -0.2),
          { cast: false, receive: false, partId: header });
      }
    }
  }

  /* ---------- shell ---------- */
  const W = 80, D = 56;
  const floorMats = new Map();
  function floorFinish(source) {
    if (floorMats.has(source)) return floorMats.get(source);
    const mat = source.clone();
    mat.lightMap = TEX.bounce(false, xs, zs, W, D);
    mat.lightMapIntensity = 2.02;
    floorMats.set(source, mat);
    return mat;
  }
  deco(planeGeo(W, D, 2), floorFinish(M.carpet), trs(0, 0, 0, -Math.PI / 2), false);
  const ceiling = M.ceiling.clone();
  ceiling.lightMap = TEX.bounce(true, xs, zs, W, D);
  ceiling.lightMapIntensity = 3.1;
  const sides = buildAtrium(batch, M, ceiling, quality, collider);
  hangingGarden(batch, M, collider, sides);
  const floorPatch = (x0, x1, z0, z1, mat) => deco(planeGeo(x1 - x0, z1 - z0, mat.userData.meters), floorFinish(mat), trs((x0 + x1) / 2, 0.004, (z0 + z1) / 2, -Math.PI / 2), false);
  floorPatch(-40, -28, -28, 28, M.concrete);
  floorPatch(28, 40, -28, 28, carpetBlue);
  floorPatch(-24, -6, 15, 28, M.tiles);
  floorPatch(6, 24, 15, 28, M.concrete);
  floorPatch(-6, 6, -28, -15, M.wood);
  floorPatch(6, 24, -28, -15, carpetWarm);

  // The circulation path is a graphite inset, edged in each department's color.
  const runner = M.concrete.clone();
  runner.color.setHex(0x929eaf);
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

  // Full-height loading bays. Keep the jambs entirely outside the 5 m route.
  const bays = [-18, 0, 18];
  for (const s of [-1, 1]) {
    windowWall(s * 28, -40, -2.5, -s);
    windowWall(s * 28, 2.5, 40, -s);
    wall('z', s * 40, -28, 28, bays.map(z => [z - 2.5, z + 2.5]), M.drywall, 0.3, { garage: true });
    for (const edge of [-1, 1]) {
      const accent = edge < 0 ? M.orangeTrim : M.blueTrim;
      for (const z of bays) {
        const jamb = z + edge * 2.64;
        trim(M.frame, s * 40, 1.7, jamb, 0.42, WALL_H, 0.32);
        trim(s < 0 ? M.orangeTrim : M.blueTrim, s * 40, 1.8, jamb, 0.43, 2.9, 0.12);
        for (let i = 0; i < 5; i++) trim(M.lightPanel, s * 40, 0.44 + i * 0.24, jamb, 0.44, 0.06, 0.16);
      }
      trim(M.frame, edge * 2.64, 1.7, s * 28, 0.32, WALL_H, 0.42);
      trim(accent, edge * 2.64, 1.8, s * 28, 0.12, 2.9, 0.43);
    }
  }

  // Wrap the skyline all the way to the zenith, with its horizon at eye level.
  const dome = new THREE.SphereGeometry(220, 64, 32).scale(-1, 1, 1);
  const uv = dome.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 3, (uv.getY(i) - 0.5) * 1.4 + 0.31);
  deco(dome, M.city, trs(0, 1.6, 0), false, null);

  // Mid-distance rooftops give the skyline depth when strafing by a window.
  for (const side of [-1, 1]) {
    for (const [x, z, w, top] of [[-52, 53, 17, 12], [-25, 46, 13, 4], [-4, 61, 18, 9], [18, 47, 16, -1], [42, 57, 12, 16]]) {
      const cx = x * side, cz = side * (z + 16);
      deco(boxGeo(w, 26, 9, 24), M.facade, trs(cx, top - 13, cz), false);
      trim(M.greyPlastic, cx, top, cz, w + 0.25, 0.45, 9.3);
      trim(M.metal, cx + 2, top + 0.75, cz, w * 0.45, 1.5, 4);
      trim(M.frame, cx + 1.2, top + 2.7, cz, 0.12, 3.2, 0.12);
    }
  }

  // Crop large murals and boards to the wall seams. Each strip retains the
  // original UVs, so only the portion over a breached panel disappears.
  function wallPrint(mat, x, y, z, width, height, side, backing) {
    for (const p of parts) {
      if (p.x !== Math.round(x) || p.hy !== WALL_H / 2 || p.hx > 0.16) continue;
      const a = Math.max(p.z - p.hz, z - width / 2), b = Math.min(p.z + p.hz, z + width / 2);
      if (b <= a) continue;
      const mid = (a + b) / 2, len = b - a;
      const panel = planeGeo(len, height);
      const uv = panel.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setX(i, 0.5 - side * (mid - z) / width + (uv.getX(i) - 0.5) * len / width);
        if (mat === mural) uv.setY(i, (side < 0 ? 0.51 : 0.01) + uv.getY(i) * 0.48);
      }
      deco(panel, mat, trs(x, y, mid, 0, side * Math.PI / 2), false, p.id);
      if (backing) trim(backing, x - side * 0.024, y, mid, 0.042, height + 0.08, len, p.id);
      if (mat === mural) {
        trim(M.darkMetal, x + side * 0.035, 3.21, mid, 0.206, 0.084, len, p.id);
        trim(M.lightPanel, x + side * 0.082, 3.16, mid, 0.081, 0.022, len, p.id);
      }
    }
  }

  function gallery(x, z, side) {
    wallPrint(mural, x + side * 0.16, 2.12, z, 6.24, 2.03, side, M.frame);
    for (const sign of [-1, 1]) for (let i = 0; i < 5; i++) {
      trim(M.darkWood, x + side * 0.136, 2.12, z + sign * (3.32 + 0.18 * i), 0.065, 2.12, 0.106);
    }
  }

  /* ---------- spawn walls ---------- */
  const spawnGaps = [[-19, -15.5], [-2.5, 2.5], [15.5, 19]];
  wall('z', -28, -28, 28, spawnGaps);
  wall('z', 28, -28, 28, spawnGaps);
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
        for (const { mid: z, len: span } of panels(seg.a, seg.b)) {
          trim(M.accentWall, x, 0.55, z, 0.223, 0.9, span);
          trim(accent, x, 1, z, 0.24, 0.085, span);
          trim(M.metal, x, 0.2, z, 0.24, 0.035, span);
        }
        const count = Math.ceil(len / 1.6);
        for (let i = 1; i < count; i++) trim(M.greyPlastic, x, 2.18, seg.a + i * len / count, 0.205, 2.27, 0.014);
        for (const face of [-1, 1]) {
          if (face === side && len < 10) gallery(x, mid, side);
          else if (len > 10) {
            const board = Math.sign(mid) === face ? M.blueprint : M.notices;
            wallPrint(board, x + face * 0.145, 1.95, mid, 3.32, 1.59, face, M.darkWood);
          } else wallPrint(M.posters[side < 0 ? 1 : 2], x + face * 0.115, 2.09, mid, 1.4, 1.97, face);
        }
      }
    }
  }

  // Legible room signage and door thresholds help players identify routes.
  function roomSign(key, x, y, z, ry = 0) {
    deco(boxGeo(1.65, 0.44, 0.025), M.frame, trs(x, y, z, 0, ry), false);
    const outward = new THREE.Vector3(0, 0, 0.016).applyAxisAngle(new THREE.Vector3(0, 1, 0), ry);
    deco(planeGeo(1.58, 0.395), M.roomSigns[key], trs(x + outward.x, y, z + outward.z, 0, ry), false);
  }
  roomSign('garage', -27.87, 1.62, -3.91, Math.PI / 2);
  roomSign('lounge', 27.87, 1.62, 3.91, -Math.PI / 2);
  roomSign('reception', -4.1, 1.45, -26.02);
  roomSign('print', 3.9, 3.03, 27.82, Math.PI);
  for (const side of [-1, 1]) {
    const trimColor = side < 0 ? M.orangeTrim : M.blueTrim;
    for (const { mid, len } of panels(11, 18.5)) trim(trimColor, side * mid, 2.31, 15, len, 0.045, 0.231);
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
  collider(-15, 0.385, -21.5, 4.5, 0.385, 1.2, { kind: 'wood' });
  solid(-15, 0.72, -21.5, 9, 0.05, 2.4, M.darkWood, { collide: false });
  solid(-15, 0, -21.5, 7.6, 0.72, 1.2, M.darkMetal, { collide: false });
  [-18.3, -16.1, -13.9, -11.7].forEach((x, i) => {
    prop('chair', x, 0, -23.1, 0, i);
    prop('chair', x, 0, -19.9, Math.PI, i + 1);
  });
  prop('laptop', -17, 0.77, -21.8, 0.2, 1);
  prop('laptop', -12.5, 0.77, -21.2, Math.PI - 0.3, 4);
  prop('mug', -14.2, 0.77, -21.9, 0, 2);
  prop('mug', -15.8, 0.77, -21.1, 0, 0);
  gun('m4a4', -15, 0.77, -21.5);
  solid(-23.84, 1.1, -18, 0.06, 1.4, 2.5, M.blackPlastic, { collide: false });
  deco(new THREE.PlaneGeometry(2.4, 1.32), tv, trs(-23.8, 1.8, -18, 0, Math.PI / 2), false);
  wallPrint(M.whiteboard, -6.12, 1.6, -22, 3, 1.5, -1);
  prop('plant', -23.3, 0, -27.3);

  // Reception / lobby
  const reception = solid(0, 0, -20.6, 6, 1.05, 0.5, M.darkWood);
  solid(0, 1.05, -20.6, 6.3, 0.05, 0.8, stone, { radar: false, partId: reception });
  solid(-3.2, 0, -21.8, 0.5, 1.05, 2.4, M.darkWood);
  solid(3.2, 0, -21.8, 0.5, 1.05, 2.4, M.darkWood);
  solid(0, 0, -21.6, 5.9, 0.75, 0.7, M.wood);
  prop('monitor', -1.2, 0.75, -21.7, Math.PI, 5);
  prop('monitor', 1.2, 0.75, -21.7, Math.PI, 4);
  gun('rpg', 0, 1.1, -20.6);
  prop('phone', 2.2, 1.1, -20.5, 0.3);
  prop('stapler', -2, 1.1, -20.6, -0.4);
  for (const side of [-1, 1]) {
    solid(side * 4.1, 0, -26.2, 3.2, WALL_H, 0.3, M.accentWall);
    deco(planeGeo(2.5, 0.625), side < 0 ? M.logoAuto : M.logoDjb, trs(3.85 * side, 2.34, -26.04), false);
    for (let i = 0; i < 6; i++) trim(M.wood, side * (5.21 + 0.09 * i), 1.7, -25.996, 0.05, 3.35, 0.11);
  }
  for (let i = -28; i <= 28; i++) trim(M.wood, 0.104 * i, 0.56, -20.33, 0.066, 0.85, 0.067);
  trim(M.lightPanel, 0, 0.086, -20.334, 5.95, 0.018, 0.038);
  for (const x of [-4.2, 4.2]) {
    const seat = solid(x, 0, -16.6, 1.8, 0.45, 0.8, M.leather);
    solid(x, 0.45, -16.25, 1.8, 0.45, 0.12, M.leather, { radar: false, partId: seat });
  }
  prop('plant', -5.4, 0, -25.4, 0, 1);
  prop('plant', 5.4, 0, -25.4, 0, 2);

  // CEO office
  collider(15, 0.39, -22, 1.4, 0.39, 0.55, { kind: 'wood' });
  solid(15, 0.72, -22, 2.8, 0.06, 1.1, M.darkWood, { collide: false });
  solid(15, 0, -21.5, 2.8, 0.72, 0.08, M.darkWood, { collide: false });
  solid(13.7, 0, -22, 0.08, 0.72, 1.1, M.darkWood, { collide: false });
  solid(16.3, 0, -22, 0.08, 0.72, 1.1, M.darkWood, { collide: false });
  gun('awp', 15, 0.78, -22);
  prop('laptop', 14.2, 0.78, -22.1, Math.PI, 3);
  prop('phone', 16.1, 0.78, -22.2, Math.PI);
  prop('chair', 15, 0, -23.3, 0, 0);
  for (let z = -27.2; z <= -16; z += 1.1) {
    solid(23.7, 0, z, 0.4, 2.2, 1.0, M.darkWood);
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
  const sofa = solid(8.2, 0, -21, 0.9, 0.45, 2.2, M.leather);
  solid(7.85, 0.45, -21, 0.15, 0.45, 2.2, M.leather, { radar: false, partId: sofa });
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
  // Cabinets break in banks of three drawers, taking their worktops with them.
  const cabinets = [];
  for (const { mid, len } of panels(-22, -12)) {
    const partId = solid(mid, 0, 27.35, len, 0.88, 0.65, M.darkWood);
    solid(mid, 0.88, 27.35, len, 0.05, 0.7, stone, { radar: false, partId });
    cabinets.push(partId);
  }
  for (let i = 0; i < 12; i++) {
    const x = -22 + (i + 0.5) * 10 / 12;
    trim(M.wood, x, 0.48, 27.01, 0.822, 0.76, 0.04);
    trim(M.frame, x, 0.77, 26.97, 0.29, 0.024, 0.052);
  }
  deco(new THREE.TorusGeometry(0.13, 0.017, 8, 20, Math.PI), M.chrome, trs(-15, 1.11, 27.4, 0, Math.PI / 2));
  trim(M.chrome, -15, 1.02, 27.53, 0.034, 0.2, 0.034);
  solid(-15, 0.9, 27.35, 0.9, 0.04, 0.5, M.chrome, { collide: false });
  solid(-20, 0.93, 27.4, 0.5, 0.35, 0.4, M.blackPlastic, { partId: cabinets[0] });
  solid(-20, 1.28, 27.4, 0.5, 0.05, 0.4, M.chrome, { collide: false });
  solid(-12.5, 0.93, 27.4, 0.6, 0.35, 0.42, M.whitePlastic, { partId: cabinets[3] });
  solid(-12.5, 1.0, 27.19, 0.36, 0.22, 0.01, M.blackPlastic, { collide: false });
  solid(-23.3, 0, 16.2, 0.9, 1.95, 0.85, M.chrome);
  solid(-22.84, 0.9, 16.2, 0.02, 0.9, 0.05, M.darkMetal, { collide: false });
  solid(-7, 0, 27.1, 1.1, 1.95, 0.9, M.darkMetal);
  solid(-7, 0.35, 26.64, 0.9, 1.4, 0.02, vend, { collide: false });
  collider(-15, 0.39, 21.5, 2.1, 0.39, 0.55, { kind: 'wood' });
  solid(-15, 0.73, 21.5, 4.2, 0.05, 1.1, M.wood, { collide: false });
  solid(-15, 0, 21.5, 3.6, 0.73, 0.1, M.darkMetal, { collide: false });
  for (const x of [-16.5, -15, -13.5]) for (const z of [20.5, 22.5]) {
    collider(x, 0.3225, z, 0.2, 0.3225, 0.2, { radar: false, hp: 45 });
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
  const copier = solid(-4.4, 0, 26.9, 1.4, 1.1, 0.8, M.whitePlastic);
  solid(-4.4, 1.1, 26.9, 1.4, 0.12, 0.8, M.greyPlastic, { radar: false, partId: copier });
  solid(-4.4, 0.9, 26.49, 0.3, 0.12, 0.01, M.screens[3], { collide: false });
  for (const z of [17.5, 20.5, 23.5]) {
    solid(5.5, 0, z, 0.5, 1.9, 2.4, M.darkMetal, { collide: true });
    for (let s = 0; s < 3; s++) deco(carton(0.4, 0.28, 0.35), cardboard, trs(5.5, 0.35 + s * 0.6, z - 0.7 + (s % 2) * 0.5));
  }
  for (let z = 17; z < 25; z += 0.5) solid(-5.6, 0, z, 0.5, 1.95, 0.48, z % 1 === 0 ? M.frame : M.darkMetal);
  solid(4, 0, 26.9, 1.2, 0.75, 0.7, M.wood);
  prop('printer', 4, 0.75, 26.9, 0);
  prop('stapler', 3.55, 0.75, 26.9, 0.5);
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
  for (let x = 7; x < 24; x += 2) solid(x, 2.85, 21.5, 0.3, 0.05, 8, M.frame, { radar: false, cast: false });
  gun('m4a4', 14.2, 0, 21.5);
  prop('extinguisher', 6.6, 0, 26.8);
  prop('monitor', 23, 0, 16.2, -0.5, 2);
  prop('bin', 23.2, 0, 27.2);

  /* ---------- open plan ---------- */
  let podIndex = 0;
  function deskPod(cx, cz) {
    // Each bay is an independent piece of furniture. Only the acoustic
    // partition and its conduit stay fixed when the workstations move.
    for (const row of [-1, 1]) for (const side of [-0.8, 0.8]) {
      const x = cx + side, facing = row < 0 ? Math.PI : 0;
      const v = podIndex++;
      prop('desk', x, 0, cz + row * 0.43, facing, Number(cx > 0));
      prop('monitor', x - row * 0.3, 0.75, cz + row * 0.19, facing + 0.13, v);
      prop('monitor', x + row * 0.3, 0.75, cz + row * 0.19, facing - 0.13, v + 1);
      prop('keyboard', x, 0.757, cz + row * 0.62, facing, v);
      prop('disc', x + row * 0.57, 0.754, cz + row * 0.613, facing - 0.18);
      prop('succulent', x + row * 0.683, 0.75, cz + row * 0.292, v, v);
      if (v % 3 === 0) prop('phone', x - row * 0.534, 0.75, cz + row * 0.612, facing + 0.11);
      else prop('mug', x - row * 0.545, 0.75, cz + row * 0.615, facing + 0.42, v);
      prop('chair', x, 0, cz + row * 1.3, facing + Math.PI + Math.sin(v * 4.7) * 0.24, v);
    }
    solid(cx, 0, cz, 3.3, 1.3, 0.06, M.fabric);
    solid(cx, 1.3, cz, 3.34, 0.03, 0.08, M.frame, { collide: false });
    for (const s of [-1, 1]) trim(M.metal, cx + 1.625 * s, 0.658, cz, 0.03, 1.315, 0.072);
    trim(M.frame, cx, 0.059, cz, 3.32, 0.118, 0.081);
  }
  for (const x of [-18.5, -6, 6, 18.5]) for (const z of [-8, 8]) deskPod(x, z);

  for (const [x, z] of [[-12, 0], [12, 0], [-24, -8], [24, 8]]) {
    solid(x, 0, z, 0.8, WALL_H, 0.8, M.concrete, { collide: false });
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
  const podium = solid(0, 0, 0, 4.2, 1.1, 1.2, M.darkWood);
  solid(0, 1.1, 0, 4.3, 0.04, 1.3, stone, { radar: false, partId: podium });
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
  const marquee = collider(0, 3.85, 0, 1.1, 0.41, 1.1, { radar: false });
  for (const [y, r, mat] of [[4.13, 1.58, M.frame], [4.23, 1.58, gold], [4.32, 1.42, cyan], [4.01, 1.55, cyan]]) {
    deco(new THREE.TorusGeometry(r, mat === cyan ? 0.022 : 0.074, 8, 80), mat, trs(0, y, 0, Math.PI / 2), false);
  }
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2, x = Math.sin(a), z = Math.cos(a);
    trim(M.frame, x * 1.55, 5.34, z * 1.55, 0.027, 2.41, 0.027, marquee);
    deco(planeGeo(2, 0.5), overdrive(), trs(x * 1.1, 3.745, z * 1.1, 0, a), false);
    deco(boxGeo(2.18, 0.57, 0.069), M.frame, trs(x * 1.06, 3.745, z * 1.06, 0, a), false);
  }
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
    const counter = solid(x, 0, z, 0.79, 0.69, 2.45, M.frame);
    solid(x, 0.69, z, 0.82, 0.044, 2.49, M.darkWood, { radar: false, partId: counter });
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
    for (const z of [-10, 10]) {
      wallPrint(z < 0 ? M.notices : M.blueprint, sign * 39.82, 2.07, z, 3.4, 1.62, -sign);
    }
  }
  solid(-39.4, 0, -12, 0.8, 1.05, 1.6, M.red);
  for (let d = 0; d < 5; d++) solid(-39.0, 0.15 + d * 0.18, -12, 0.02, 0.02, 1.2, M.chrome, { collide: false });
  const engine = solid(-33, 0.14, -20, 0.9, 0.8, 0.7, M.darkMetal);
  solid(-33, 0, -20, 1.4, 0.14, 1.2, M.wood, { partId: engine, radar: false });
  deco(new THREE.CylinderGeometry(0.12, 0.12, 0.9, 12), M.chrome, trs(-33, 0.75, -20, 0, 0, Math.PI / 2));
  for (const z of [-4.5, 4.5]) {
    const x = -39.4, levels = [0.12, 0.66, 1.2, 1.74];
    for (const dx of [-0.32, 0.32]) for (const dz of [-1.47, 1.47]) solid(x + dx, 0, z + dz, 0.05, 2.2, 0.05, M.orangeTrim, { collide: false });
    for (const y of levels) {
      solid(x, y, z, 0.7, 0.04, 3, M.metal, { collide: false });
      for (let k = -1; k <= 1; k++) if ((k + y * 10 | 0) % 3) deco(carton(0.5, 0.34, 0.7), cardboard, trs(x, y + 0.21, z + k * 0.92, 0, (k * 0.13) % 0.2));
    }
    collider(x, 1.1, z, 0.35, 1.1, 1.5);
  }
  const cartons = solid(-31.5, 0, 22, 1.5, 1.2, 1.5, cardboard);
  solid(-31.5, 1.2, 22.2, 1, 0.8, 1, cardboard, { partId: cartons, radar: false });
  gun('mp5', -34, 0, 24);
  prop('extinguisher', -39.5, 0, 8.6);
  prop('bin', -29, 0, -26.8);
  prop('monitor', -33, 0.94, -20, 0.6, 3);

  /* ---------- DJB spawn: corporate lounge ---------- */
  collider(34, 0.38, 12, 1.37, 0.38, 0.76, { kind: 'wood' });
  solid(34, 0.72, 12, 2.74, 0.04, 1.52, new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 0.6 }), { collide: false });
  solid(34, 0.76, 12, 0.02, 0.15, 1.6, M.whitePlastic, { collide: false });
  solid(34, 0, 12, 2.4, 0.72, 1.2, M.darkMetal, { collide: false });
  for (const z of [-24, -14, -10]) {
    solid(39.4, 0, z, 0.7, 1.35, 1.8, M.greyPlastic);
    for (let d = 0; d < 3; d++) solid(39.04, 0.2 + d * 0.43, z, 0.02, 0.03, 0.3, M.chrome, { collide: false });
  }
  for (const [x, z] of [[31.5, -22], [33, 22], [31.5, 23.3]]) {
    const stack = solid(x, 0, z, 1.2, 1.2, 1.2, cardboard);
    solid(x + 0.1, 1.2, z, 0.8, 0.6, 0.8, cardboard, { radar: false, partId: stack });
  }
  const couch = solid(39.2, 0, 4.5, 0.9, 0.45, 3, M.leather);
  solid(39.55, 0.45, 4.5, 0.2, 0.5, 3, M.leather, { radar: false, partId: couch });
  deco(planeGeo(3.2, 4.4), new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 1 }), trs(37.6, 0.006, 5.2, -Math.PI / 2), false);
  solid(37.5, 0, 4.5, 0.8, 0.4, 1.5, M.darkWood);
  prop('mug', 37.4, 0.4, 4.1, 0, 1);
  prop('laptop', 37.6, 0.4, 4.9, Math.PI / 2, 0);
  const bench = solid(37.2, 0, 7.4, 2.6, 0.45, 0.9, M.leather);
  solid(37.2, 0.45, 7.75, 2.6, 0.5, 0.2, M.leather, { radar: false, partId: bench });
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
      for (const [x, w] of [[30.875, 5.25], [36.375, 5.75]]) {
        trim(accent, side * x, 3.06, z, w, 0.075, 0.12);
        trim(M.lightPanel, side * x, 3.015, z, w, 0.015, 0.049);
      }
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
      if (Math.abs(j) !== 3) {
        trim(M.frame, 28.174 * side, 1.67, z, 0.087, 3.32, 0.182);
        trim(accent, 28.226 * side, 1.7, z, 0.023, 1.8, 0.076);
        trim(M.lightPanel, 28.229 * side, 2.74, z, 0.023, 0.153, 0.076);
      }
      if (side < 0) for (const [x, w] of [[-30.875, 5.25], [-36.375, 5.75]]) {
        trim(M.frame, x, 3.139, z, w, 0.159, 0.173);
        trim(M.orangeTrim, x, 3.051, z, w, 0.018, 0.14);
      }
    }
    for (let z = -24.5; z < 28; z += 7) {
      for (let n = 0; n < 3; n++) {
        const x = -34 + side * (1.964 + 0.179 * n);
        deco(new THREE.CylinderGeometry(0.058, 0.058, 7, 10), [M.metal, M.orangeTrim, M.red][n], trs(x, 3.205, z, Math.PI / 2), false);
      }
      trim(M.darkWood, 34 + side * 1.98, 3.355, z, 2.2, 0.08, 7);
      for (let n = -5; n <= 5; n++) trim(Math.abs(n) === 4 ? M.lightPanel : M.wood, 34 + side * 1.98 + n * 0.195, 3.225, z, 0.089, 0.226, 7);
    }
  }
  /* ---------- ceiling lights ---------- */
  for (const [cx, width] of [[-17.375, 4.75], [-12.625, 4.75], [0, 6]]) {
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
  for (const x of [-39.81, 39.81]) for (const z of [-14, 14]) {
    const ry = x < 0 ? Math.PI / 2 : -Math.PI / 2;
    deco(planeGeo(1.1, 0.65), M.vent, trs(x, 2.58, z, 0, ry), false);
    deco(boxGeo(0.04, 1.25, 0.04), M.greyPlastic, trs(x, 1.67, z + 0.62), false);
    deco(boxGeo(0.055, 0.17, 0.11), M.red, trs(x, 1.03, z + 0.62), false);
  }

  dressOffice({ M, deco, trim, prop, trs, wallPrint });
  buildYard({ M, solid, trim, deco, prop, trs });
  const meshes = batch.build(root);
  function nearestDistance(lights, position) {
    let distance = Infinity;
    for (const light of lights) distance = Math.min(distance, Math.abs(position - light));
    return distance;
  }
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
        const edge = 0.27 + 0.73 * smoothstep(distance, 0, 0.82);
        const daylight = smoothstep(Math.abs(z), 19, 28);
        // Project soft cones from the nearest banks of downlights.
        const dx = nearestDistance(xs, x);
        const dz = nearestDistance(zs, z);
        const radius = 1.45 + (WALL_H - y) * 0.55;
        const pool = Math.exp(-(dx * dx + dz * dz) / (radius * radius)) * smoothstep(y, 0, 2.7);
        const base = edge * (0.43 + 0.57 * smoothstep(y, 0, 2.7));
        const warm = x < 0 ? 1.56 : 0.93, cool = x > 0 ? 1.45 : 0.78;
        tint.setXYZ(i, base + pool * warm + daylight * 0.25, base + pool * 1.14 + daylight * 0.5,
          base + pool * cool + daylight * 0.83);
      }
      m.geometry.setAttribute('color', tint);
    }

  }
  root.traverse(o => {
    if (o.material && o.material.envMapIntensity !== undefined && o.material !== M.glass && o.material !== M.chrome) o.material.envMapIntensity = 0.45;
  });

  const lights = addLights(scene, quality);
  // Keep the light count constant while extinguishing broken fixtures. Changing
  // visibility instead would rebuild the renderer's light-dependent shaders.
  const fixtures = lights.points.map(light => {
    const { x, z } = light.position;
    const y = Math.abs(x) < HALL.x && Math.abs(z) < HALL.z ? HALL.top : WALL_H;
    return { light, intensity: light.intensity, partId: ownerAt(x, y, z) };
  });
  // Update the same array used by movement, cover and thrown-object physics.
  // Resting furniture is solid. Nothing invisible stays behind when lifted.
  const fixed = colliders.slice(), footprints = radar.slice();
  let activeCount = colliders.length, broken = new Set();
  function setBroken(ids, dents = new Map(), sheets = []) {
    const next = new Set();
    for (const id of ids) if (Number.isInteger(id) && parts[id]) next.add(id);
    // A dent replaces the batched shell, but its remaining volume is still cover.
    const hidden = new Set([...next, ...dents.keys(), ...sheets]);
    const changed = [];
    for (const id of hidden) if (!broken.has(id)) changed.push(id);
    for (const id of broken) if (!hidden.has(id)) changed.push(id);
    broken = hidden;
    batch.updateParts(changed, hidden);
    function remaining(box) {
      const dent = dents.get(box.partId);
      if (!dent) return box;
      const { axis, sign, amount } = dent, half = 'h' + axis;
      const shift = box[half] * amount * DENT_TRAVEL;
      return { ...box, [axis]: box[axis] - sign * shift, [half]: box[half] - shift };
    }
    for (const { light, intensity, partId } of fixtures) light.intensity = next.has(partId) ? 0 : intensity;
    const dynamic = colliders.slice(activeCount);
    colliders.length = radar.length = 0;
    for (const c of fixed) if (!next.has(c.partId)) colliders.push(remaining(c));
    activeCount = colliders.length;
    colliders.push(...dynamic);
    for (const r of footprints) if (!next.has(r.partId)) radar.push(remaining(r));
    return true;
  }
  function syncFurniture(props, extra = []) {
    colliders.length = activeCount;
    for (const p of props.values()) {
      const { half, solid } = PROPS[p.type];
      if (!solid || p.state !== 'rest') continue;
      const box = propBox(p);
      if (p.type === 'chair') box.hx = box.hz = 0.27;
      box.hy = solid / 2;
      box.y = p.y - half[1] + box.hy;
      colliders.push(box);
    }
    colliders.push(...extra);
  }
  return { root, parts, setBroken, colliders, radar, wildlife: true, gunSpots, propSpots, bounds: BOUNDS, spawns: SPAWNS, lights, syncFurniture };
}

// yaw -PI/2 faces +x (towards the enemy), +PI/2 faces -x.
export const SPAWNS = {
  1: [[-36, -22], [-36, -10], [-36, 0], [-36, 10], [-36, 20], [-31, -5], [-31, 5], [-33, -15], [-33, 16]].map(([x, z]) => ({ x, z, yaw: -Math.PI / 2 })),
  2: [[36, -22], [36, -10], [36, 0], [36, 10], [36, 20], [31, -5], [31, 5], [33, -15], [33, 16]].map(([x, z]) => ({ x, z, yaw: Math.PI / 2 })),
};

function addLights(scene, quality) {
  const lights = [];
  scene.fog = new THREE.FogExp2(0x94b6d4, 0.009);
  scene.add(new THREE.HemisphereLight(0xb5daff, 0x9e7763, 0.46));

  const sun = new THREE.DirectionalLight(0xffdaac, quality.shadows ? 8.6 : 1.34);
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
  const overhead = new THREE.DirectionalLight(0xbcd9ff, quality.shadows ? 0.86 : 1.24);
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
    [-34, 0, 0xffd7a1, 9], [34, 0, 0xc5e0ed, 9], [15, 21.5, 0x78cdff, 23], [-15, -21.5, 0xfff1dc, 12], [15, -21.5, 0xffe0b0, 12],
    [-15, 21.5, 0xffaf68, 23], [0, -21, 0xfff1dc, 10], [-6, -8, 0xfff1dc, 10], [6, 8, 0xfff1dc, 10], [0, 22, 0xfff1dc, 10], [-34, 20, 0xffb070, 10],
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
