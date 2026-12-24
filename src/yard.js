import * as THREE from 'three';
import { boxGeo, planeGeo } from './geometry.js';
import { applyFinish } from './finishes.js';

const HALF_PI = Math.PI / 2;
const SIDES = [-1, 1];
let finishes;

// Keep a single set of maps across match restarts. Use the same local, versioned
// image loader as the office, including a usable base colour during decoding.
function yardFinishes() {
  if (finishes) return finishes;
  function texture(name, width, height, base, color = true) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    if (base) {
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, width, height);
    }
    const map = applyFinish(new THREE.CanvasTexture(canvas), 'yard/' + name);
    if (color) map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = 4;
    return map;
  }
  function relief(name, strength) {
    return {
      normalMap: texture(name + '-normal', 512, 512, '#8080ff', false),
      normalScale: new THREE.Vector2(strength, strength),
      roughnessMap: texture(name + '-rough', 256, 256, '#bbb', false),
    };
  }
  const metal = { ...relief('steel', 0.83), metalness: 0.31 };
  function panel(name, width, height, base, options = {}) {
    return new THREE.MeshStandardMaterial({ map: texture(name, width, height, base), ...options });
  }
  function sign(name, base) {
    const map = texture(name, 1024, 192, base);
    return new THREE.MeshStandardMaterial({
      map, metalness: 0.24, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0.35,
    });
  }
  const roof = panel('steel', 512, 512, '#ccc', { ...metal, color: 0x536374 });
  roof.userData.meters = 2;
  // Blending keeps the wire mesh visible as it shrinks below a pixel.
  const fence = panel('fence', 768, 384, null, { transparent: true, depthWrite: false });
  fence.userData.meters = 1;
  fence.map.repeat.set(1 / 6, 1 / 3);
  const paint = { roughness: 0.92, polygonOffset: true, polygonOffsetUnits: -2 };
  finishes = {
    asphalt: panel('asphalt', 1024, 1024, '#888', { color: 0xb2bdc9, ...relief('asphalt', 1.1) }),
    fence,
    roof,
    siding: panel('siding', 512, 448, '#ccc', metal),
    window: panel('clerestory', 512, 192, null, { transparent: true, depthWrite: false, roughness: 0.2 }),
    freight: panel('freight', 1024, 512, '#c84e24', metal),
    marine: panel('marine', 1024, 512, '#207194', metal),
    fabrication: sign('fabrication', '#f69827'),
    dispatch: sign('dispatch', '#32b3d1'),
    crate: panel('crate', 512, 512, '#bd945d'),
    barrier: panel('barricade', 512, 160, '#b7ab92'),
    yellow: new THREE.MeshStandardMaterial({ color: 0xffbd33, ...paint }),
    white: new THREE.MeshStandardMaterial({ color: 0xe1dac8, ...paint }),
    markings: panel('stencils', 1024, 768, null, {
      ...paint, transparent: true, depthWrite: false, polygonOffsetUnits: -3,
    }),
  };
  return finishes;
}

// All structural pieces use the same solid() path as the office. Artwork on
// destructible surfaces belongs to the piece itself, including the bay headers.
export function buildYard({ M, solid, trim, deco, prop, trs }) {
  const Y = yardFinishes();
  function floor(mat, x, z, w, d, y = 0.007) {
    deco(planeGeo(w, d, mat.userData.meters), mat, trs(x, y, z, -HALF_PI), false);
  }
  function apron(x, z, w, d) {
    // Match UVs at the four corners of the office cut-out.
    const g = planeGeo(w, d, 4.04);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) + (x - w / 2) / 4.04, uv.getY(i) - (z + d / 2) / 4.04);
    }
    deco(g, Y.asphalt, trs(x, 0, z, -HALF_PI), false);
  }

  const STOP = 0, ARROWS = 1, HATCH = 2, TYRES = 3, DRAIN = 4, OIL = 5;
  function stencil(tile, x, z, w, d, rotation = 0) {
    const g = planeGeo(w, d);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, (uv.getX(i) + tile % 2) / 2, (uv.getY(i) + 2 - Math.floor(tile / 2)) / 3);
    }
    deco(g, Y.markings, trs(x, 0.009, z, -HALF_PI, 0, rotation), false);
  }

  // Ten-metre carriageway centred on x = ±48 and z = ±45. The straight
  // sections meet tangent quarter circles with a nine-metre turning radius.
  function roads() {
    for (const s of SIDES) {
      apron(58 * s, 0, 36, 56);
      apron(0, 42 * s, 152, 28);
      floor(Y.white, 0, 50 * s, 78, 0.13);
      for (const end of SIDES) {
        floor(Y.white, 21.5 * end, 40 * s, 35, 0.13);
        for (const x of [43, 53]) {
          for (const [start, stop] of [[4, 14], [22, 36]]) {
            floor(Y.white, x * s, end * (start + stop) / 2, 0.13, stop - start);
          }
        }
        const angle = Math.atan2(-end, s) - Math.PI / 4;
        for (const r of [4, 9, 14]) {
          const arc = new THREE.RingGeometry(r - 0.07, r + 0.07, 16, 1, angle, HALF_PI);
          deco(arc, r === 9 ? Y.yellow : Y.white, trs(39 * s, 0.007, 36 * end, -HALF_PI), false);
        }
        for (let p = 6; p <= 36; p += 6) {
          floor(Y.yellow, p * end, 45 * s, 3, 0.15);
          if (p !== 18 && p < 36) floor(Y.yellow, 48 * s, p * end, 0.15, 3);
        }
        stencil(ARROWS, 24 * end, 47.5 * s, 3.7, 1.7, s < 0 ? 0 : Math.PI);
        stencil(ARROWS, 24 * end, 42.5 * s, 3.7, 1.7, s > 0 ? 0 : Math.PI);
        stencil(ARROWS, 50.5 * s, 28 * end, 3.7, 1.7, -s * HALF_PI);
        stencil(ARROWS, 45.5 * s, 28 * end, 3.7, 1.7, s * HALF_PI);
        stencil(TYRES, 46.8 * s, 40.2 * end, 7, 2.9, s * end * 0.84);
        stencil(DRAIN, 52.3 * s, 10 * end, 1.6, 0.78, HALF_PI);
        stencil(DRAIN, 36 * end, 49.3 * s, 1.6, 0.78);
        stencil(OIL, 47 * s, 18 * end, 4.8, 2.7, end * 1.3);
        stencil(OIL, 14 * end, 43 * s, 3.2, 1.7, s * 0.4);
        // Keep the flammable tank pads free of cover.
        stencil(HATCH, 57 * s, 13 * end, 5.4, 4.3, HALF_PI);
        stencil(HATCH, 26 * s, 36 * end, 5.4, 4.3);
      }
      // Stop bars and zebra crossings at the four office exits.
      for (let i = -4; i <= 4; i++) {
        floor(Y.white, 48 * s + i, 0, 0.5, 2.7);
        floor(Y.white, 0, 45 * s + i, 2.7, 0.5);
      }
      for (const direction of SIDES) {
        const laneX = 48 * s - 2.5 * direction;
        const laneZ = 45 * s + 2.5 * direction;
        floor(Y.white, laneX, direction * 2.4, 4.5, 0.28);
        floor(Y.white, direction * 2.4, laneZ, 0.28, 4.5);
        stencil(STOP, laneX, direction * 4.1, 3.2, 1.7, direction > 0 ? 0 : Math.PI);
        stencil(STOP, direction * 4.1, laneZ, 3.2, 1.7, direction * HALF_PI);
      }
    }
  }

  function perimeter() {
    const fence = { kind: 'concrete', indestructible: true, cast: false };
    for (const s of SIDES) {
      solid(75.85 * s, 0, 0, 0.3, 3, 111.4, Y.fence, fence);
      solid(0, 0, 55.85 * s, 152, 3, 0.3, Y.fence, fence);
      for (const x of [-66, -44, -22, 0, 22, 44, 66]) {
        floodlight(x, 55.85 * s, true);
      }
      for (const z of [-44, -22, 0, 22, 44]) floodlight(75.85 * s, z, false);
      towerCrane(s);
    }
  }

  function floodlight(x, z, alongX) {
    trim(M.frame, x, 4.1, z, 0.24, 8.2, 0.24);
    trim(M.orangeTrim, x, 2.4, z, 0.27, 0.48, 0.27);
    trim(M.frame, x, 8.2, z, alongX ? 2.5 : 0.25, 0.78, alongX ? 0.25 : 2.5);
    const dx = alongX ? 0 : -Math.sign(x) * 0.135;
    const dz = alongX ? -Math.sign(z) * 0.135 : 0;
    for (const offset of [-0.79, 0, 0.79]) {
      trim(M.lightPanel, x + dx + (alongX ? offset : 0), 8.2, z + dz + (alongX ? 0 : offset),
        alongX ? 0.68 : 0.03, 0.56, alongX ? 0.03 : 0.68);
    }
  }

  // Skyline landmarks just beyond the end fences. The jibs run parallel
  // to the fence so even the suspended hooks stay outside the play area.
  function towerCrane(s) {
    const x = 77.6 * s;
    const z = 23 * s;
    const paint = M.orangeTrim;
    function brace(dx, start, bottom, end, top, gauge, mat = paint) {
      const dz = s * (end - start), dy = top - bottom;
      const beam = boxGeo(gauge, gauge, Math.hypot(dz, dy));
      deco(beam, mat, trs(x + dx, (bottom + top) / 2, z + s * (start + end) / 2, -Math.atan2(dy, dz)), false);
    }
    for (const edge of SIDES) {
      const dx = edge * 0.87;
      for (const dz of SIDES) trim(paint, x + dx, 9, z + dz, 0.18, 18, 0.18);
      for (let i = 0; i < 9; i++) {
        const start = i % 2 ? 1 : -1;
        brace(dx, start, i * 2, -start, i * 2 + 2, 0.13);
        trim(paint, x + dx, i * 2, z, 0.13, 0.13, 2.1);
      }
      trim(paint, x + dx, 18, z - 12 * s, 0.16, 0.23, 40);
      trim(paint, x + dx, 19.5, z - 12 * s, 0.13, 0.13, 40);
      for (let i = -16; i < 4; i++) {
        brace(dx, i * 2, i % 2 ? 19.5 : 18, i * 2 + 2, i % 2 ? 18 : 19.5, 0.12);
      }
      brace(dx, -1.45, 19.5, 0, 24, 0.21);
      brace(dx, 1.45, 19.5, 0, 24, 0.21);
      for (const tie of [-28, -13, 7]) brace(dx, tie, 19.5, 0, 24, 0.115, M.frame);
      trim(M.frame, x, 13.7, z - s * (21 + 0.24 * edge), 0.12, 8.4, 0.12);
    }
    trim(M.frame, x, 17.8, z - s * 21, 1.98, 0.46, 1.1);
    trim(paint, x, 9.4, z - s * 21, 0.55, 0.84, 0.75);
    trim(M.frame, x, 8.87, z - s * 21, 0.24, 0.34, 0.23);
    trim(M.frame, x, 17.5, z, 2.5, 0.82, 3.7);
    trim(M.concrete, x, 17.56, z + s * 6.6, 2.2, 2.7, 2.36);
    trim(M.greyPlastic, x, 16.45, z - s * 2.2, 1.94, 0.68, 2.15);
    trim(M.frame, x, 17.33, z - s * 2.2, 1.91, 1.09, 2.12);
    trim(M.lightPanel, x, 24, z, 1.92, 0.16, 0.23);
  }

  function crate(x, z, stacked = false) {
    solid(x, 0, z, 1.48, 1.2, 1.36, Y.crate, { kind: 'wood' });
    if (stacked) solid(x, 1.2, z, 1.24, 1, 1.22, Y.crate, { kind: 'wood', radar: false });
  }
  function container(x, z, alongX, stacked, blue) {
    const w = alongX ? 6.1 : 2.44;
    const d = alongX ? 2.44 : 6.1;
    const shell = { kind: 'metal', hp: 210, container: true };
    const base = solid(x, 0, z, w, 2.6, d, blue ? Y.marine : Y.freight, shell);
    if (stacked) {
      solid(x, 2.6, z, w, 2.6, d, blue ? Y.freight : Y.marine, { ...shell, radar: false, supports: [base] });
    }
  }
  function barricade(x, z, alongX) {
    solid(x, 0, z, alongX ? 3.3 : 0.53, 1.03, alongX ? 0.53 : 3.3, Y.barrier, { kind: 'concrete' });
  }

  function warehouse(s) {
    const cx = 65 * s;
    const header = s < 0 ? Y.fabrication : Y.dispatch;
    const accent = s < 0 ? M.orangeTrim : M.blueTrim;
    const bearings = [];
    floor(M.concrete, cx, 0, 16.8, 16.8, 0.003);

    // Three loading gates per shed. The clerestory breaks independently
    // from the metal siding and the knee wall below it.
    function wallPanel(x, z, w, d) {
      solid(x, 0, z, w, 1.05, d, M.concrete, { kind: 'concrete' });
      const id = solid(x, 1.05, z, w, 3.35, d, Y.siding, { kind: 'metal', radar: false });
      bearings.push({ id, x, z });
      solid(x, 4.4, z, w, 1.4, d, Y.window, { kind: 'glass', glass: true, cast: false, radar: false });
    }
    for (const end of SIDES) {
      wallPanel(57 * s, 6.06 * end, 0.26, 3.88);
      wallPanel(73 * s, 6 * end, 0.26, 4);
      wallPanel(73 * s, 2 * end, 0.26, 4);
      for (const dx of SIDES) {
        wallPanel(cx + 5.995 * dx, 8 * end, 3.75, 0.26);
        const x = cx + dx * 4, z = 8 * end;
        const id = solid(x, 0, z, 0.24, 5.8, 0.38, accent, { kind: 'metal' });
        bearings.push({ id, x, z });
      }
      solid(57 * s, 0, 4 * end, 0.38, 5.8, 0.24, accent, { kind: 'metal' });
      solid(cx, 4.4, 8 * end, 7.76, 1.4, 0.29, header, { kind: 'metal', radar: false });
      stencil(HATCH, cx, 8.7 * end, 8.4, 1.35);
      stencil(TYRES, cx, 4.6 * end, 7, 2.8, HALF_PI);
      floor(Y.yellow, cx + end * 3.65, 0, 0.1, 15.8);
      crate(71.6 * s, 5.95 * end, end === s);
      crate(70 * s, 5.95 * end);
      prop('extinguisher', 58 * s, 0, 5 * end);
    }
    solid(57 * s, 4.4, 0, 0.29, 1.4, 7.76, header, { kind: 'metal', radar: false });
    stencil(HATCH, 56.3 * s, 0, 8.4, 1.35, HALF_PI);
    stencil(OIL, cx, 0, 5.8, 3.1, -0.47 * s);
    for (const dx of [-6.3, -2.1, 2.1, 6.3]) {
      for (const end of SIDES) {
        const x = cx + dx;
        const supports = bearings.filter(b => b.z * end > 0 && Math.abs(b.x - x) < 2.5).map(b => b.id);
        solid(x, 5.8, 4.2 * end, 4.2, 0.3, 8.4, Y.roof, { kind: 'metal', radar: false, supports });
      }
    }
  }

  function freightYard(x, z) {
    const highStack = x === z;
    // Low cover between exits, outside the lane stripes and spawn circles.
    barricade(41.4 * x, 9 * z, false);
    barricade(41.4 * x, 25.5 * z, false);
    barricade(6.8 * x, 32 * z, true);
    barricade(34 * x, 37 * z, true);
    container(14 * x, 34 * z, true, highStack, x > 0);
    crate(18.7 * x, 34.3 * z);
    crate(18.7 * x, 32.8 * z, !highStack);

    // Opposite corners alternate long and crosswise stacks, leaving an
    // open service lane from the shed to the far edge of the apron.
    container(57 * x, 27 * z, false, highStack, x < 0);
    container(71 * x, 23 * z, true, !highStack, x > 0);
    container(71 * x, 26 * z, true, false, x < 0);
    barricade(59 * x, 22.3 * z, true);
    crate(69.8 * x, 12 * z, highStack);
    crate(71.4 * x, 12 * z);
    crate(57 * x, 31.6 * z, !highStack);
    if (highStack) {
      container(63 * x, 41 * z, true, true, false);
      container(70 * x, 44 * z, false, false, true);
      crate(60 * x, 43.4 * z);
    } else {
      container(68 * x, 40 * z, false, true, true);
      barricade(61 * x, 38 * z, true);
      for (const dx of [59, 60.6, 62.2]) crate(dx * x, 41 * z, dx === 59);
    }
    stencil(TYRES, 63 * x, 30 * z, 10, 3.2, HALF_PI);
    stencil(OIL, 62 * x, 23 * z, 4.8, 3.2, 0.4 * z);
    stencil(DRAIN, 67 * x, 33 * z, 2.4, 1.05);
    stencil(HATCH, 63 * x, 50 * z, 12, 1.6);
    for (const dx of [55, 60, 65, 70]) floor(Y.white, dx * x, 52.8 * z, 0.12, 5);
    container(30 * x, 53 * z, true, false, !highStack);
    barricade(13 * x, 52 * z, true);
  }

  roads();
  perimeter();
  for (const x of SIDES) {
    warehouse(x);
    for (const z of SIDES) freightYard(x, z);
  }
}
