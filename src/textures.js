import * as THREE from 'three';
import { applyFinish } from './finishes.js';

const cache = new Map();
let anisotropy = 8;
export const setAnisotropy = v => {
  anisotropy = v;
  // Materials are cached across matches; a quality change also updates existing maps.
  for (const texture of cache.values()) {
    if (texture.anisotropy !== v) { texture.anisotropy = v; texture.needsUpdate = true; }
  }
};

function rand(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function toTexture(canvas, { srgb = true, repeat = true } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = anisotropy;
  return t;
}

function cached(key, build) {
  if (!cache.has(key)) cache.set(key, build());
  return cache.get(key);
}

function noise(ctx, w, h, amount, seed = 1, mono = true) {
  const img = ctx.getImageData(0, 0, w, h), d = img.data, r = rand(seed);
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() - 0.5) * amount;
    const m = mono ? n : 0;
    d[i] += mono ? m : (r() - 0.5) * amount;
    d[i + 1] += mono ? m : (r() - 0.5) * amount;
    d[i + 2] += mono ? m : (r() - 0.5) * amount;
  }
  ctx.putImageData(img, 0, 0);
}

// Periodic value noise has no hard boundary when a material repeats across a
// floor or a desk. The small grids are only retained while building the maps.
function noiseField(size, cellsX, cellsY, seed) {
  const r = rand(seed), grid = new Float32Array(cellsX * cellsY);
  for (let i = 0; i < grid.length; i++) grid[i] = r();
  const result = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const gy = y / size * cellsY, iy = Math.floor(gy), fy = gy - iy;
    const sy = fy * fy * (3 - 2 * fy);
    for (let x = 0; x < size; x++) {
      const gx = x / size * cellsX, ix = Math.floor(gx), fx = gx - ix;
      const sx = fx * fx * (3 - 2 * fx);
      const a = grid[iy * cellsX + ix], b = grid[iy * cellsX + (ix + 1) % cellsX];
      const c = grid[(iy + 1) % cellsY * cellsX + ix], d = grid[(iy + 1) % cellsY * cellsX + (ix + 1) % cellsX];
      result[y * size + x] = (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
    }
  }
  return result;
}

const SURFACES = {
  carpet: { size: 512, meters: 2, color: [99, 109, 118], roughness: 0.96, relief: 0.005, seed: 7 },
  ceiling: { size: 256, meters: 1.2, color: [209, 217, 222], roughness: 0.94, relief: 0.003, seed: 11 },
  drywall: { size: 512, meters: 2.5, color: [216, 215, 206], roughness: 0.86, relief: 0.001, seed: 9 },
  paintBlue: { size: 256, meters: 2, color: [43, 64, 88], roughness: 0.76, relief: 0.0008, seed: 4 },
  wood: { size: 512, meters: 1.6, color: [181, 139, 95], roughness: 0.48, relief: 0.0015, seed: 21 },
  concrete: { size: 512, meters: 4, color: [139, 141, 143], roughness: 0.86, relief: 0.006, seed: 31 },
  tiles: { size: 512, meters: 1.2, color: [224, 223, 215], roughness: 0.3, relief: 0.004, seed: 41 },
  fabric: { size: 256, meters: 0.8, color: [91, 101, 115], roughness: 0.95, relief: 0.0018, seed: 51 },
  metal: { size: 256, meters: 1, color: [128, 136, 144], roughness: 0.38, relief: 0.001, seed: 61 },
};

// Colour, relief and roughness describe the same physical features, but are not
// derived from one another. A dark tile is just as high as a light tile; polished
// ceramic is smooth while its grout is rough. No downloaded assets are needed.
function makeSurface(kind) {
  const p = SURFACES[kind], { size, meters } = p, tau = Math.PI * 2;
  const [canvas, ctx] = makeCanvas(size, size);
  const [heightCanvas, heightCtx] = makeCanvas(size, size);
  const [roughCanvas, roughCtx] = makeCanvas(size, size);
  const color = ctx.createImageData(size, size), height = heightCtx.createImageData(size, size);
  const rough = roughCtx.createImageData(size, size);
  const broad = noiseField(size, 8, 8, p.seed), fine = noiseField(size, 128, 128, p.seed + 1);
  const brush = kind === 'metal' || kind === 'wood' ? noiseField(size, 4, 128, p.seed + 2) : null;
  const r = rand(p.seed + 3);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const index = y * size + x, i = index * 4, u = x / size, v = y / size;
    const cloud = broad[index] - 0.5, grain = fine[index] - 0.5, speckle = r() - 0.5;
    let shade = cloud * 7 + speckle * 5, h = 0.5, roughness = p.roughness;
    let red = p.color[0], green = p.color[1], blue = p.color[2];
    if (kind === 'carpet') {
      const tileSize = size / 4, tx = Math.floor(x / tileSize), ty = Math.floor(y / tileSize);
      const quarterTurn = (tx + ty) % 2, across = quarterTurn ? y : x, along = quarterTurn ? x : y;
      const rib = Math.cos(across * tau / 4), loop = Math.sin(along * tau / 8 + rib * 0.7);
      const edge = Math.min(x % tileSize, tileSize - x % tileSize, y % tileSize, tileSize - y % tileSize);
      const seam = 1 - THREE.MathUtils.smoothstep(edge, 0, 1.5);
      const yarn = Math.sin(across * 0.53 + Math.cos(across * 0.13)) * 4 + Math.sin(across * 1.77) * 3;
      shade = cloud * 10 + grain * 12 + speckle * 21 + rib * 3 + yarn + quarterTurn * 9 - seam * 20;
      if (across % 128 < 5 || across % 128 === 10) shade -= 16;
      h = 0.56 + rib * 0.08 + loop * 0.04 + grain * 0.08 + speckle * 0.08 - seam * 0.2;
      roughness += cloud * 0.03 + grain * 0.02;
    } else if (kind === 'wood') {
      const warp = v + Math.sin(u * tau) * 0.009 + Math.sin((u * 3 + v) * tau) * 0.003;
      const growth = Math.sin(warp * tau * 42 + cloud * 2.4);
      const pore = Math.pow(Math.max(0, Math.sin(warp * tau * 86 + cloud * 3)), 12);
      const worn = Math.max(0, cloud + 0.1);
      shade = growth * 4 - pore * 12 + cloud * 13 + speckle * 5 + (brush[index] - 0.5) * 29;
      h = 0.58 - pore * 0.18 + grain * 0.04 + speckle * 0.025;
      roughness += pore * 0.045 + worn * 0.14 + grain * 0.025 - 0.025;
    } else if (kind === 'concrete') {
      const panel = size / 2, edge = Math.min(x % panel, panel - x % panel, y % panel, panel - y % panel);
      const joint = 1 - THREE.MathUtils.smoothstep(edge, 0, 2);
      const pore = Math.max(0, -grain - 0.17) * 2.5;
      shade = cloud * 22 + grain * 9 + speckle * 12 - joint * 23 - pore * 14;
      h = 0.58 + grain * 0.08 + speckle * 0.045 - pore * 0.3 - joint * 0.32;
      roughness += cloud * 0.08 + pore * 0.12 + joint * 0.07;
    } else if (kind === 'tiles') {
      const tileSize = size / 4, tx = Math.floor(x / tileSize), ty = Math.floor(y / tileSize);
      const edge = Math.min(x % tileSize, tileSize - x % tileSize, y % tileSize, tileSize - y % tileSize);
      const face = THREE.MathUtils.smoothstep(edge, 1.5, 4);
      const dark = (tx + ty) % 2 === 0, tileTone = Math.sin(tx * 7 + ty * 13) * 2;
      red = THREE.MathUtils.lerp(130, dark ? 76 : 224, face);
      green = THREE.MathUtils.lerp(134, dark ? 84 : 223, face);
      blue = THREE.MathUtils.lerp(131, dark ? 88 : 215, face);
      shade = cloud * 4 + speckle * (1 - face) * 11 + tileTone * face;
      h = 0.22 + face * 0.62 + speckle * 0.018 * (1 - face);
      roughness = THREE.MathUtils.lerp(0.88 + grain * 0.08, p.roughness + cloud * 0.055, face);
    } else if (kind === 'metal') {
      const brushed = brush[index] - 0.5;
      const scuff = Math.max(0, cloud - 0.16) * 2;
      shade = brushed * 13 + speckle * 3 + cloud * 4 + scuff * 3;
      h = 0.5 + brushed * 0.09 + speckle * 0.02;
      roughness += brushed * 0.16 + scuff * 0.16;
    } else if (kind === 'fabric') {
      const warp = Math.cos(x * tau / 4), weft = Math.cos(y * tau / 4);
      const over = (Math.floor(x / 4) + Math.floor(y / 4)) % 2;
      const weave = over ? warp * 0.7 + weft * 0.3 : warp * 0.3 + weft * 0.7;
      shade = weave * 4 + cloud * 6 + speckle * 9;
      h = 0.5 + weave * 0.13 + speckle * 0.045;
      roughness += grain * 0.035;
    } else if (kind === 'ceiling') {
      const panel = size / 2, edge = Math.min(x % panel, panel - x % panel, y % panel, panel - y % panel);
      const rail = 1 - THREE.MathUtils.smoothstep(edge, 2, 3.5);
      const pore = Math.max(0, -grain - 0.1) * 1.8;
      shade = cloud * 5 + speckle * 5 - pore * 36 - rail * 33 + (edge < 1 ? 19 : 0);
      h = 0.5 - pore * 0.25 + rail * 0.3 + speckle * 0.02;
      roughness -= rail * 0.14;
    } else {
      // Paint stipple is shallow; stains affect colour/roughness, not wall shape.
      h = 0.5 + grain * 0.16 + speckle * 0.05;
      roughness += cloud * 0.055 + grain * 0.035;
    }
    color.data[i] = red + shade; color.data[i + 1] = green + shade; color.data[i + 2] = blue + shade; color.data[i + 3] = 255;
    height.data[i] = height.data[i + 1] = height.data[i + 2] = THREE.MathUtils.clamp(h, 0, 1) * 255;
    rough.data[i] = rough.data[i + 1] = rough.data[i + 2] = THREE.MathUtils.clamp(roughness, 0.04, 1) * 255;
    height.data[i + 3] = rough.data[i + 3] = 255;
  }
  ctx.putImageData(color, 0, 0); heightCtx.putImageData(height, 0, 0); roughCtx.putImageData(rough, 0, 0);
  const t = toTexture(canvas), heightMap = toTexture(heightCanvas, { srgb: false }), roughMap = toTexture(roughCanvas, { srgb: false });
  t.userData = { meters, surface: kind, reliefMeters: p.relief, roughness: p.roughness };
  heightMap.userData.meters = roughMap.userData.meters = meters;
  cache.set('bump:' + t.uuid, heightMap);
  cache.set('surfaceRough:' + t.uuid, roughMap);
  return t;
}

// Each texture reports `meters`: the world size covered by one repeat, used by world-space UVs.
export const TEX = {
  carpet: () => cached('carpet', () => makeSurface('carpet')),
  ceiling: () => cached('ceiling', () => makeSurface('ceiling')),
  drywall: () => cached('drywall', () => makeSurface('drywall')),
  paintBlue: () => cached('paintBlue', () => makeSurface('paintBlue')),
  wood: () => cached('wood', () => makeSurface('wood')),
  darkWood: () => cached('darkWood', () => {
    const source = TEX.wood(), [c, x] = makeCanvas(512, 512);
    x.drawImage(source.image, 0, 0);
    x.fillStyle = 'rgba(40,18,8,.62)'; x.fillRect(0, 0, 512, 512);
    const t = toTexture(c); t.userData = { ...source.userData };
    // Dark stain changes the albedo, not the grain's shape or its finish.
    cache.set('bump:' + t.uuid, bumpOf(source));
    cache.set('surfaceRough:' + t.uuid, cache.get('surfaceRough:' + source.uuid));
    return t;
  }),
  concrete: () => cached('concrete', () => applyFinish(makeSurface('concrete'), 'stone')),
  tiles: () => cached('tiles', () => makeSurface('tiles')),
  fabric: () => cached('fabric', () => makeSurface('fabric')),
  metal: () => cached('metal', () => makeSurface('metal')),

  // Small, reusable surface details keep the office self-contained and inexpensive.
  lightLens: () => cached('lightLens', () => {
    const [c, x] = makeCanvas(256, 128);
    x.fillStyle = '#d8dbcb'; x.fillRect(0, 0, 256, 128);
    for (let y = 0; y < 128; y += 8) for (let px = 0; px < 256; px += 8) {
      x.fillStyle = '#fbf8df'; x.fillRect(px + 1, y + 1, 5, 5);
      x.fillStyle = '#bfc4b7'; x.fillRect(px + 6, y, 1, 8);
    }
    return toTexture(c, { repeat: false });
  }),

  vent: () => cached('vent', () => {
    const [c, x] = makeCanvas(256, 256);
    x.fillStyle = '#a7aba5'; x.fillRect(0, 0, 256, 256);
    for (let n = 0; n < 5; n++) {
      const p = 18 + n * 18;
      x.strokeStyle = '#555d59'; x.lineWidth = 6; x.strokeRect(p, p, 256 - p * 2, 256 - p * 2);
      x.strokeStyle = '#dadbd1'; x.lineWidth = 3; x.strokeRect(p + 4, p + 4, 248 - p * 2, 248 - p * 2);
    }
    noise(x, 256, 256, 8, 92);
    return toTexture(c, { repeat: false });
  }),

  sign: (label, number) => cached('sign:' + label, () => {
    const [c, x] = makeCanvas(512, 128);
    x.fillStyle = '#142733'; x.fillRect(0, 0, 512, 128);
    const west = number.startsWith('WEST') || ['01', '04'].includes(number.slice(-2));
    x.fillStyle = west ? '#ed863b' : '#4b9dea'; x.fillRect(0, 0, 110, 128);
    x.fillStyle = '#f5f8fc'; x.textAlign = 'center'; x.font = 'bold 62px Arial';
    x.fillText(number.startsWith('04') ? number.slice(-2) : west ? 'W' : 'E', 55, 86);
    x.textAlign = 'left'; x.fillStyle = '#aec4cb'; x.font = 'bold 18px Arial';
    x.fillText('LEVEL   04     /     ' + (number.startsWith('04') ? 'ROOM   ' + number.slice(-2) : number), 137, 41);
    x.fillStyle = '#f5f8fc'; x.font = 'bold 43px Arial'; x.fillText(label, 135, 97, 358);
    return toTexture(c, { repeat: false });
  }),

  contactShadow: () => cached('contactShadow', () => {
    const [c, x] = makeCanvas(128, 128);
    const img = x.createImageData(128, 128);
    for (let py = 0; py < 128; py++) for (let px = 0; px < 128; px++) {
      const edge = Math.max(Math.abs(px - 63.5), Math.abs(py - 63.5)) / 64;
      const a = 1 - THREE.MathUtils.smoothstep(edge, 0.45, 1);
      const i = (py * 128 + px) * 4;
      img.data[i + 3] = a * 128;
    }
    x.putImageData(img, 0, 0);
    return toTexture(c, { repeat: false });
  }),

  windowLight: () => cached('windowLight', () => {
    const [c, x] = makeCanvas(256, 256);
    const img = x.createImageData(256, 256);
    for (let py = 0; py < 256; py++) for (let px = 0; px < 256; px++) {
      const u = px / 255, v = py / 255;
      const edge = Math.min(u, 1 - u) * 24;
      const fade = Math.sin(v * Math.PI) ** 0.65;
      const mullion = Math.abs(u - 0.5) < 0.014 ? 0.12 : 1;
      const i = (py * 256 + px) * 4;
      img.data[i] = 235; img.data[i + 1] = 211; img.data[i + 2] = 159;
      img.data[i + 3] = Math.min(1, edge) * fade * mullion * 72;
    }
    x.putImageData(img, 0, 0);
    return toTexture(c, { repeat: false });
  }),

  // Bright atmospheric perspective behind the nearer, parallax-moving towers.
  city: () => cached('city', () => {
    const [c, x] = makeCanvas(2048, 1024), r = rand(71);
    x.translate(0, 512);
    const sky = x.createLinearGradient(0, -512, 0, 512);
    sky.addColorStop(0, '#2868ac'); sky.addColorStop(0.5, '#65aed9');
    sky.addColorStop(0.655, '#d2edfa');
    sky.addColorStop(0.695, '#fff1cf'); sky.addColorStop(1, '#8fafa9');
    x.fillStyle = sky; x.fillRect(0, -512, 2048, 1024);
    const clouds = rand(39);
    x.save();
    x.scale(1, 0.36);
    for (let i = 0; i < 16; i++) {
      const cx = clouds() * 2048, cy = clouds() * 1100 - 800;
      for (let j = 0; j < 28; j++) {
        const px = cx + clouds() * 230 - 115, py = cy + clouds() * 65, size = 28 + clouds() * 72;
        for (const u of [px, px - 2048, px + 2048]) {
          if (u + size < 0 || u - size > 2048) continue;
          const puff = x.createRadialGradient(u, py, 0, u, py, size);
          puff.addColorStop(0, 'rgba(255,252,245,.16)');
          puff.addColorStop(1, 'rgba(255,255,255,0)');
          x.fillStyle = puff;
          x.fillRect(u - size, py - size, size * 2, size * 2);
        }
      }
    }
    x.restore();
    // Stepped setbacks, rooftop equipment, sunlit edges and curtain walls.
    for (let layer = 0; layer < 3; layer++) {
      x.globalAlpha = [0.2, 0.35, 0.65][layer];
      for (let px = -8; px < 2048;) {
        const w = Math.floor(22 + r() * 64), top = Math.floor(170 + r() * 74 + layer * 32 - Math.pow(r(), 6) * 132);
        const stripe = Math.round(4 + layer * 3), side = Math.floor(w * 0.23);
        x.fillStyle = r() > 0.5 ? '#698599' : '#adc2c4';
        x.fillRect(px, top, w, 512 - top);
        x.fillRect(px + side, top - 6, w * 0.5, 7);
        if (r() > 0.51) x.fillRect(px + side * 1.6, top - 16, 1, 18);
        x.fillStyle = '#f5e0be'; x.fillRect(px, top, side, 512 - top);
        for (let y = top + 7; y < 512; y += stripe) {
          x.fillStyle = 'rgba(46,84,111,.52)';
          x.fillRect(px, y, w, stripe * 0.62);
          for (let j = px + 2; j < px + w - 5; j += 6) {
            if (r() < 0.12) { x.fillStyle = '#dce9f2'; x.fillRect(j, y, 4, stripe * 0.53); }
          }
        }
        px += w + r() * 40;
      }
    }
    x.globalAlpha = 1;
    const panorama = toTexture(c, { repeat: false });
    panorama.wrapS = THREE.RepeatWrapping;
    return panorama;
  }),

  facade: () => cached('facade', () => {
    const [c, x] = makeCanvas(512, 512), r = rand(880);
    for (let y = 0; y < 512; y += 64) {
      x.fillStyle = '#aec3d1'; x.fillRect(0, y, 512, 64);
      x.fillStyle = '#435c72'; x.fillRect(0, y, 512, 6);
      for (let i = 0; i < 512; i += 32) {
        x.fillStyle = r() > 0.45 ? '#567992' : '#6186a2'; x.fillRect(i + 2, y + 7, 29, 43);
        x.fillStyle = r() < 0.12 ? '#efdab8' : '#95afc0'; x.fillRect(i + 2, y + 7, 29, 38 * r() ** 2);
        x.fillStyle = '#48657a'; x.fillRect(i, y, 2, 52);
      }
      x.fillStyle = '#d3e2ec'; x.fillRect(0, y + 51, 512, 4);
    }
    return toTexture(c);
  }),

  artwork: (name, w, h, base) => cached(name, () => {
    const [canvas, context] = makeCanvas(w, h);
    context.fillStyle = base;
    context.fillRect(0, 0, w, h);
    return applyFinish(toTexture(canvas, { srgb: true, repeat: false }), name);
  }),

  // UV1 spans the complete floor plan. Its irradiance stays registered across
  // all the different albedo tilings and doesn't need extra per-pixel lights.
  bounce: (ceiling, xs, zs, w, d) => cached('bounce:' + ceiling, () => {
    const [c, x] = makeCanvas(1024, 768);
    x.fillStyle = ceiling ? '#142134' : '#00030b'; x.fillRect(0, 0, c.width, c.height);
    x.translate(c.width / 2, c.height / 2);
    x.scale(c.width / w, c.height / d);
    x.globalCompositeOperation = 'lighter';
    function pool(px, pz, rx, rz, color) {
      x.save(); x.translate(px, pz); x.scale(rx, rz);
      const g = x.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, color); g.addColorStop(1, 'transparent');
      x.fillStyle = g; x.fillRect(-1, -1, 2, 2); x.restore();
    }
    for (const px of xs) for (const pz of zs) {
      if (ceiling) {
        pool(px, pz, 3.5, 2.8, '#554630');
        pool(px, pz, 1.6, 1, '#ebd6ac');
      } else {
        pool(px, pz, 4.3, 3.8, px < 0 ? '#80664c' : '#536989');
        pool(px, pz, 2.5, 1.7, '#514b40');
      }
    }
    for (const side of [-1, 1]) {
      pool(0, side * d / 2, w, 10, side > 0 ? '#ffc887' : '#7bc5ff');
      if (ceiling) pool(0, side * 2.3, 51, 1.8, '#736c57');
      for (const pz of [-17.25, 0, 17.25]) pool(side * 28, pz, 3.5, 4, side < 0 ? '#9e4b1b' : '#215fb1');
    }
    const t = toTexture(c, { srgb: false, repeat: false });
    t.channel = 1;
    return t;
  }),

  // Six fixed workstation displays. Keep the typography, graph traces and
  // simulated software chrome in one mipmapped canvas per variant.
  screen: variant => cached('screen' + variant, () => {
    const [c, x] = makeCanvas(512, 288);
    const r = rand(100 + variant);
    const rect = (color, a, b, w, h) => { x.fillStyle = color; x.fillRect(a, b, w, h); };
    const label = (text, a, b, color = '#c4d4df', size = 10) => {
      x.fillStyle = color; x.font = size + 'px monospace'; x.fillText(text, a, b);
    };
    const shade = ['#4387a9', '#236758', '#42607c', '#245650', '#cc6a29', '#3477a6'][variant];
    const title = ['solver.py', 'Bill of materials', 'Assembly 014', 'Diagnostics', 'AUTO   /   Test bench', 'DJB   /   Waveforms'][variant];
    rect('#17202b', 0, 0, 512, 288);
    rect(shade, 0, 0, 512, 19);
    label(title, 10, 13, '#eef5fa', 11);
    label('–   □   ×', 445, 13);

    if (variant === 0 || variant === 3) {
      const log = variant === 3;
      rect('#0f171e', 0, 19, log ? 512 : 113, 255);
      if (!log) {
        ['PROJECT', ' + archive', ' - assembly', '   cover.step', '   mesh.inp', '   solver.py', '   view.py', ' + results'].forEach((s, i) =>
          label(s, 9, 38 + i * 15, i === 5 ? '#65d0ec' : '#8da2b7'));
      }
      const code = ['import numpy as np', 'from assembly import mesh', '', 'def solve(K, f):',
        '    return np.linalg.solve(K, f)', '', 'def run(model):', '    K = model.stiffness()',
        '    for case in model.loads:', '        u = solve(K, case.force)', '        case.export(u)',
        '    return model', '', 'if __name__ == "__main__":', '    run(mesh.read("mesh.inp"))'];
      for (let i = 0; i < 18; i++) {
        const y = 35 + i * 13.4;
        if (log) {
          label('14:20:' + (i + 11) + '.0' + i, 9, y, '#699495');
          label(i % 6 ? 'INFO' : 'SYNC', 115, y, '#65d6b5');
          label('node ' + (104 + i) + '    latency ' + (r() * 3).toFixed(3) + ' ms    channel ' + (i % 4), 171, y);
          label('PASS', 465, y, '#8ed88d');
        } else {
          label(i + 1, 121, y, '#768395');
          label(code[i] || '', 146, y, ['#83bedc', '#f1c58a', '#bfc9e2', '#b096e0'][i % 4], 12);
        }
      }
    } else if (variant === 1) {
      rect('#c9d1d0', 0, 19, 512, 256);
      const fields = ['Part', 'Revision', 'Qty', 'Mass', 'Stock', 'Tool', 'Line', 'Stage'];
      for (let i = 0; i < 15; i++) {
        for (let j = 0; j < fields.length; j++) {
          const a = 64 * j, b = 26 + i * 16;
          rect(i ? i % 2 ? '#ccdcd7' : '#dee3e1' : '#447d71', a, b, 63, 15);
          label(i ? Math.floor(100 + r() * 8000) : fields[j], a + 5, b + 11, i ? '#394f51' : '#f5ffff');
        }
      }
    } else if (variant === 2) {
      // A shaded isometric flange and a feature tree for the design team.
      rect('#72899b', 109, 19, 403, 255);
      ['MODEL', ' + Datum', ' - Housing', '   Sketch 1', '   Revolve', '   Pocket', '   Pattern', '   Fillet', ' + Views'].forEach((s, i) =>
        label(s, 9, 38 + i * 17, i === 6 ? '#ffbe68' : '#b2c4d3'));
      x.save(); x.translate(312, 136); x.rotate(-0.27);
      const disc = (a, b, radius, color) => {
        x.beginPath(); x.ellipse(a, b, radius, radius * 0.62, 0, 0, Math.PI * 2);
        x.fillStyle = color; x.fill(); x.strokeStyle = '#38495b'; x.stroke();
      };
      const steel = x.createLinearGradient(-120, 0, 120, 0);
      ['#515765', '#bdcbd2', '#e4edf0', '#637686', '#9ba9af'].forEach((s, i) => steel.addColorStop(i / 4, s));
      disc(0, 27, 128, steel);
      rect(steel, -128, 0, 256, 27);
      disc(0, 0, 128, '#c1cdd1');
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        disc(Math.cos(a) * 104, Math.sin(a) * 64, 9, '#4d5c6a');
      }
      disc(0, 0, 74, steel); rect(steel, -74, -39, 148, 39);
      disc(0, -39, 74, '#dce6e8'); disc(0, -39, 51, '#425363');
      x.restore();
      label('ISO     1 : 2', 415, 260, '#e8f1f9');
    } else {
      const auto = variant === 4, color = auto ? '#ffad61' : '#62c8ec';
      label(auto ? 'AUTO' : 'DJB', 18, 56, color, 24);
      label(auto ? 'Thermal cycle    /    02' : 'Signal capture   /   08', 162, 52, '#dae6ed', 14);
      rect('#101822', 18, 73, 476, 182);
      for (let i = 0; i < 12; i++) rect('#293745', 27 + i * 41, 75, 1, 177);
      for (let i = 0; i < 7; i++) rect('#293745', 20, 80 + i * 27, 472, 1);
      for (let k = 0; k < 3; k++) {
        x.beginPath(); x.strokeStyle = [color, '#6acdb3', '#a89ee5'][k]; x.lineWidth = 2;
        for (let i = 0; i <= 458; i++) {
          const v = auto ? Math.sin(i / 57 + k * 1.2) * 52 + r() * 7 : Math.sin(i / 12 + k * 2.094) * 65;
          x.lineTo(27 + i, 162 + v + (k - 1) * 8);
        }
        x.stroke();
      }
    }
    rect('#263b4b', 0, 274, 512, 14);
    label('Ready', 8, 284, '#adc9d2', 9);
    label('14:21', 470, 284, '#adc9d2', 9);
    return toTexture(c, { repeat: false });
  }),

  rack: () => cached('rack', () => {
    const [c, x] = makeCanvas(128, 512);
    x.fillStyle = '#0b0d10'; x.fillRect(0, 0, 128, 512);
    const r = rand(81);
    for (let y = 8; y < 504; y += 28) {
      x.fillStyle = '#1b1f26'; x.fillRect(6, y, 116, 24);
      x.fillStyle = '#0a0b0d';
      for (let vx = 12; vx < 80; vx += 5) x.fillRect(vx, y + 5, 3, 14);
      for (let k = 0; k < 4; k++) {
        x.fillStyle = r() > 0.3 ? ['#22c55e', '#22c55e', '#38bdf8', '#f59e0b'][r() * 4 | 0] : '#1f2937';
        x.fillRect(90 + k * 7, y + 9, 4, 4);
      }
    }
    return toTexture(c, { repeat: false });
  }),

  // Two original wall graphics double as tabletop working drawings.
  blueprint: () => cached('blueprint', () => {
    const [c, x] = makeCanvas(1024, 512);
    x.fillStyle = '#203e53'; x.fillRect(0, 0, 1024, 512);
    x.lineWidth = 1; x.strokeStyle = '#345368';
    for (let i = 0; i < 1024; i += 24) {
      x.strokeRect(i, 0, 24, 512); x.strokeRect(0, i, 1024, 24);
    }
    x.strokeStyle = '#d4edf0'; x.lineWidth = 2; x.strokeRect(19, 19, 986, 474);
    x.fillStyle = '#e9faff'; x.font = 'bold 27px monospace'; x.fillText('MW    /    DESIGN OFFICE', 46, 69);
    x.font = '18px monospace'; x.fillText('PLANETARY DRIVE     A04    REV 03', 620, 467);
    x.strokeRect(592, 424, 413, 69);
    function gear(cx, cy, r, teeth) {
      x.save(); x.translate(cx, cy);
      for (const scale of [0.38, 0.49, 0.83]) {
        x.beginPath(); x.arc(0, 0, r * scale, 0, Math.PI * 2); x.stroke();
      }
      x.beginPath();
      for (let i = 0; i < teeth * 4; i++) {
        const a = i * Math.PI / (teeth * 2), edge = i % 4 < 2 ? r : r - 8;
        x.lineTo(Math.cos(a) * edge, Math.sin(a) * edge);
      }
      x.closePath(); x.stroke(); x.restore();
    }
    gear(243, 273, 80, 26);
    for (let i = 0; i < 3; i++) gear(243 + 118 * Math.cos(i * 2.094), 273 + 118 * Math.sin(i * 2.094), 46, 14);
    gear(243, 273, 176, 60);
    x.save(); x.translate(652, 232); x.scale(0.58, 1); x.transform(1, -0.23, 0, 1, 0, 0);
    for (const shift of [0, 220, 460]) gear(shift, -shift * 0.12, 152 - shift * 0.23, 36);
    x.restore();
    x.setLineDash([20, 7, 3, 7]); x.strokeStyle = '#e1a570';
    x.beginPath(); x.moveTo(42, 273); x.lineTo(980, 216); x.moveTo(243, 85); x.lineTo(243, 474); x.stroke();
    return toTexture(c, { repeat: false });
  }),

  notices: () => cached('notices', () => {
    const [c, x] = makeCanvas(768, 384), r = rand(547);
    x.fillStyle = '#a88a6a'; x.fillRect(0, 0, 768, 384); noise(x, 768, 384, 39, 179);
    x.fillStyle = '#172e43'; x.fillRect(0, 0, 768, 53);
    x.font = 'bold 25px Arial'; x.fillStyle = '#fbf6e2'; x.fillText('PROJECTS      /      WEEKLY REVIEW', 24, 36);
    for (let i = 0; i < 6; i++) {
      x.save(); x.translate(80 + 121 * i, 80 + r() * 34); x.rotate(0.18 * r() - 0.09);
      x.fillStyle = '#735941'; x.fillRect(-48, 4, 104, 160);
      x.fillStyle = '#f6f1e7'; x.fillRect(-52, 0, 104, 160);
      x.fillStyle = i % 2 ? '#397c91' : '#ce7340'; x.fillRect(-44, 13, 84, 9);
      x.fillStyle = '#6e8189';
      for (let j = 0; j < 11; j++) x.fillRect(-43, 33 + 10 * j, 42 + r() * 42, 3);
      x.fillStyle = '#a02d28'; x.beginPath(); x.arc(0, 5, 4, 0, Math.PI * 2); x.fill();
      x.fillStyle = i % 2 ? '#f5db7b' : '#9bc7cc'; x.fillRect(-35, 166, 70, 70);
      x.restore();
    }
    return toTexture(c, { repeat: false });
  }),

  whiteboard: () => cached('whiteboard', () => {
    const [c, x] = makeCanvas(512, 256);
    x.fillStyle = '#f8fafc'; x.fillRect(0, 0, 512, 256);
    x.lineWidth = 4; x.lineCap = 'round';
    x.strokeStyle = '#1d4ed8'; x.font = 'bold 34px "Comic Sans MS", cursive'; x.fillStyle = '#1d4ed8';
    x.fillText('Q4 STRATEGY', 30, 50);
    x.strokeStyle = '#dc2626'; x.beginPath(); x.moveTo(40, 200); x.lineTo(140, 150); x.lineTo(220, 170); x.lineTo(330, 80); x.stroke();
    x.fillStyle = '#dc2626'; x.font = 'bold 26px "Comic Sans MS", cursive'; x.fillText('DESTROY DJB', 280, 220);
    x.fillStyle = '#111827'; x.font = '22px "Comic Sans MS", cursive'; x.fillText('- synergy', 40, 100); x.fillText('- more coffee', 40, 130);
    return toTexture(c, { repeat: false });
  }),

  poster: (text, bg, fg) => cached('poster' + text, () => {
    const [c, x] = makeCanvas(256, 360);
    x.fillStyle = bg; x.fillRect(0, 0, 256, 360);
    x.strokeStyle = fg; x.lineWidth = 6; x.strokeRect(14, 14, 228, 332);
    x.fillStyle = fg; x.textAlign = 'center';
    const lines = text.split('\n');
    x.font = 'bold 40px Impact, Arial';
    lines.forEach((l, i) => x.fillText(l, 128, 150 + i * 48 - (lines.length - 1) * 20));
    return toTexture(c, { repeat: false });
  }),

  logo: (text, color) => cached('logo' + text, () => {
    const [c, x] = makeCanvas(1024, 256);
    const west = text === 'AUTOMOTIVE';
    x.fillStyle = '#102331'; x.fillRect(0, 0, 1024, 256);
    x.fillStyle = color; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 3; i++) {
      x.fillStyle = i === 2 ? '#22313c' : '#fff';
      x.beginPath(); x.moveTo(24 + i * 51, 188); x.lineTo(71 + i * 51, 68);
      x.lineTo(109 + i * 51, 68); x.lineTo(62 + i * 51, 188); x.fill();
    }
    x.fillStyle = '#fff'; x.font = '900 119px Arial';
    x.fillText(west ? 'AUTO' : 'DJB', 308, 145);
    x.fillStyle = '#a4b9c4'; x.font = 'bold 30px Arial';
    x.fillText(west ? 'AUTOMOTIVE    /    WEST WING' : 'ENERGY SYSTEMS    /    EAST WING', 314, 203);
    x.fillStyle = color; x.fillRect(989, 47, 5, 162);
    return toTexture(c, { repeat: false });
  }),

  decal: () => cached('decal', () => {
    const [c, x] = makeCanvas(64, 64);
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 30);
    g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.22, 'rgba(10,10,10,.95)');
    g.addColorStop(0.35, 'rgba(40,36,30,.6)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    return toTexture(c, { repeat: false });
  }),

  soft: () => cached('soft', () => {
    const [c, x] = makeCanvas(128, 128);
    const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.4, 'rgba(255,255,255,.5)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
    return toTexture(c, { repeat: false });
  }),

  flash: () => cached('flash', () => {
    const [c, x] = makeCanvas(128, 128);
    x.translate(64, 64);
    for (let i = 0; i < 7; i++) {
      x.rotate(Math.PI * 2 / 7 + 0.3);
      const g = x.createLinearGradient(0, 0, 60, 0);
      g.addColorStop(0, 'rgba(255,250,210,1)'); g.addColorStop(1, 'rgba(255,140,20,0)');
      x.fillStyle = g; x.beginPath(); x.moveTo(0, -7); x.lineTo(62, 0); x.lineTo(0, 7); x.fill();
    }
    const g = x.createRadialGradient(0, 0, 0, 0, 0, 34);
    g.addColorStop(0, 'rgba(255,255,240,1)'); g.addColorStop(1, 'rgba(255,170,40,0)');
    x.fillStyle = g; x.beginPath(); x.arc(0, 0, 34, 0, 7); x.fill();
    return toTexture(c, { repeat: false });
  }),
};

// Height, normal and roughness maps are linear data, never sRGB colour. The
// grayscale fallback keeps bumpOf useful for non-surface textures and decals.
export function bumpOf(tex) {
  return cached('bump:' + tex.uuid, () => {
    const [c, ctx] = makeCanvas(tex.image.width, tex.image.height);
    ctx.drawImage(tex.image, 0, 0);
    const img = ctx.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < img.data.length; i += 4) {
      const value = img.data[i] * 0.2126 + img.data[i + 1] * 0.7152 + img.data[i + 2] * 0.0722;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = value;
    }
    ctx.putImageData(img, 0, 0);
    const t = toTexture(c, { srgb: false, repeat: tex.wrapS === THREE.RepeatWrapping });
    t.userData.meters = tex.userData.meters;
    return t;
  });
}

export function normalOf(tex) {
  return cached('normal:' + tex.uuid, () => {
    const height = bumpOf(tex).image, w = height.width, h = height.height;
    const data = height.getContext('2d').getImageData(0, 0, w, h).data;
    const [c, ctx] = makeCanvas(w, h), img = ctx.createImageData(w, h);
    const repeat = tex.wrapS === THREE.RepeatWrapping;
    const relief = tex.userData.reliefMeters ?? 0.001;
    const scaleX = relief * w / (tex.userData.meters || 1) / 2;
    const scaleY = relief * h / (tex.userData.meters || 1) / 2;
    const sample = (x, y) => {
      const sx = repeat ? (x + w) % w : THREE.MathUtils.clamp(x, 0, w - 1);
      const sy = repeat ? (y + h) % h : THREE.MathUtils.clamp(y, 0, h - 1);
      return data[(sy * w + sx) * 4] / 255;
    };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const dx = (sample(x + 1, y) - sample(x - 1, y)) * scaleX;
      const dy = (sample(x, y + 1) - sample(x, y - 1)) * scaleY;
      const length = Math.hypot(dx, dy, 1), i = (y * w + x) * 4;
      // Canvas Y runs downwards; the flipped texture's tangent V runs up.
      img.data[i] = (0.5 - dx / length * 0.5) * 255;
      img.data[i + 1] = (0.5 + dy / length * 0.5) * 255;
      img.data[i + 2] = (0.5 + 1 / length * 0.5) * 255;
      img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const t = toTexture(c, { srgb: false, repeat });
    t.userData.meters = tex.userData.meters;
    return t;
  });
}

function roughnessOf(tex, base, variation = 0.15) {
  const profile = cache.get('surfaceRough:' + tex.uuid);
  if (profile && base === tex.userData.roughness) return profile;
  return cached(`rough:${tex.uuid}:${base}:${variation}`, () => {
    const [c, ctx] = makeCanvas(tex.image.width, tex.image.height);
    ctx.drawImage((profile || bumpOf(tex)).image, 0, 0);
    const img = ctx.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < img.data.length; i += 4) {
      const sampled = img.data[i] / 255;
      const value = THREE.MathUtils.clamp(profile ? sampled + base - tex.userData.roughness : base + (sampled - 0.5) * variation, 0.04, 1) * 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = value;
    }
    ctx.putImageData(img, 0, 0);
    const t = toTexture(c, { srgb: false, repeat: tex.wrapS === THREE.RepeatWrapping });
    t.userData.meters = tex.userData.meters;
    return t;
  });
}

let lib = null;
export function materials() {
  if (lib) return lib;
  const std = (o) => new THREE.MeshStandardMaterial(o);
  const tex = (t, o = {}) => {
    const m = std({ map: t, normalMap: o.normalMap || normalOf(t), ...o, roughnessMap: roughnessOf(t, o.roughness ?? 0.8), roughness: 1 });
    m.userData.meters = t.userData.meters || 1;
    return m;
  };
  lib = {
    carpet: tex(TEX.carpet(), { roughness: 0.96 }),
    ceiling: tex(TEX.ceiling(), { roughness: 0.94 }),
    drywall: tex(TEX.drywall(), { roughness: 0.86 }),
    accentWall: tex(TEX.paintBlue(), { roughness: 0.76 }),
    wood: tex(TEX.wood(), { roughness: 0.48, metalness: 0 }),
    darkWood: tex(TEX.darkWood(), { roughness: 0.46, normalMap: normalOf(TEX.wood()) }),
    concrete: tex(TEX.concrete(), { roughness: 0.86 }),
    tiles: tex(TEX.tiles(), { roughness: 0.3 }),
    fabric: tex(TEX.fabric(), { roughness: 0.95 }),
    fabricOrange: tex(TEX.fabric(), { roughness: 1, color: 0xffb070 }),
    fabricBlue: tex(TEX.fabric(), { roughness: 1, color: 0x9cc3ff }),
    metal: tex(TEX.metal(), { roughness: 0.38, metalness: 0.85 }),
    darkMetal: std({ color: 0x343b3b, roughness: 1, metalness: 0.6, normalMap: normalOf(TEX.metal()), roughnessMap: roughnessOf(TEX.metal(), 0.53) }),
    blackPlastic: std({ color: 0x15171b, roughness: 0.55, metalness: 0.05 }),
    greyPlastic: std({ color: 0x9aa0a8, roughness: 0.6, metalness: 0.05 }),
    whitePlastic: std({ color: 0xe8e8e4, roughness: 0.5, metalness: 0 }),
    chrome: std({ color: 0xd8dde3, roughness: 0.15, metalness: 1 }),
    frame: std({ color: 0x3a3f47, roughness: 0.4, metalness: 0.8 }),
    baseboard: std({ color: 0x2a2d33, roughness: 0.6 }),
    leather: std({ color: 0x1c1a19, roughness: 0.45 }),
    red: std({ color: 0xb91c1c, roughness: 0.4, metalness: 0.2 }),
    plantPot: std({ color: 0x3b3b3b, roughness: 0.8 }),
    leaf: std({ color: 0x2f7a34, roughness: 0.75, side: THREE.DoubleSide }),
    leafDark: std({ color: 0x1e5a25, roughness: 0.8, side: THREE.DoubleSide }),
    lightPanel: std({ map: TEX.lightLens(), emissiveMap: TEX.lightLens(), color: 0xffffff, emissive: 0xf2f8ff, emissiveIntensity: 2.9, roughness: 0.42 }),
    vent: std({ map: TEX.vent(), roughness: 0.64, metalness: 0.28 }),
    contactShadow: new THREE.MeshBasicMaterial({ map: TEX.contactShadow(), transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, toneMapped: false }),
    windowLight: new THREE.MeshBasicMaterial({ map: TEX.windowLight(), transparent: true, opacity: 0.72, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -1, toneMapped: false }),
    roomSigns: Object.fromEntries([
      ['conference', 'CONFERENCE', '04 / 01'], ['reception', 'RECEPTION', '04 / 02'], ['office', 'DIRECTOR', '04 / 03'],
      ['kitchen', 'BREAK ROOM', '04 / 04'], ['print', 'PRINT & COPY', '04 / 05'], ['server', 'SERVER ACCESS', '04 / 06'],
      ['garage', 'AUTOMOTIVE', 'WEST / SERVICE'], ['lounge', 'DJB OFFICES', 'EAST / OPERATIONS'],
    ].map(([key, label, number]) => [key, std({ map: TEX.sign(label, number), roughness: 0.55, emissive: 0xffffff, emissiveMap: TEX.sign(label, number), emissiveIntensity: 0.45 })])),
    glass: new THREE.MeshPhysicalMaterial({
      color: 0xc8d9d4, roughness: 0.08, metalness: 0, transparent: true, opacity: 0.13,
      envMapIntensity: 1.0, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    }),
    facade: new THREE.MeshBasicMaterial({ map: TEX.facade(), toneMapped: false }),
    city: new THREE.MeshBasicMaterial({ map: TEX.city(), toneMapped: false, fog: false }),
    rack: std({ map: TEX.rack(), emissiveMap: TEX.rack(), emissive: 0xffffff, emissiveIntensity: 0.55, roughness: 0.5, metalness: 0.4 }),
    blueprint: std({ map: TEX.blueprint(), roughness: 0.73 }),
    notices: std({ map: TEX.notices(), roughness: 0.82 }),
    whiteboard: std({ map: TEX.whiteboard(), roughness: 0.25 }),
    screens: Array.from({ length: 6 }, (_, i) => std({
      map: TEX.screen(i), emissiveMap: TEX.screen(i), emissive: 0xffffff, emissiveIntensity: 0.48, roughness: 0.25,
    })),
    posters: [
      std({ map: TEX.poster('SYNERGY\nOR DEATH', '#0f172a', '#fbbf24'), roughness: 0.6 }),
      std({ map: TEX.poster('HANG IN\nTHERE', '#1e3a8a', '#f8fafc'), roughness: 0.6 }),
      std({ map: TEX.poster('RH IS\nWATCHING', '#7f1d1d', '#fecaca'), roughness: 0.6 }),
      std({ map: TEX.poster('Q4 OR\nDIE', '#14532d', '#bbf7d0'), roughness: 0.6 }),
    ],
    logoAuto: new THREE.MeshStandardMaterial({ map: TEX.logo('AUTOMOTIVE', '#ff7a1a'), roughness: 0.5, emissive: 0xffffff, emissiveIntensity: 0.6, emissiveMap: TEX.logo('AUTOMOTIVE', '#ff7a1a') }),
    logoDjb: new THREE.MeshStandardMaterial({ map: TEX.logo('DJB', '#2f8cff'), roughness: 0.5, emissive: 0xffffff, emissiveIntensity: 0.6, emissiveMap: TEX.logo('DJB', '#2f8cff') }),
    orangeTrim: std({ color: 0xe26a23, roughness: 0.58 }),
    blueTrim: std({ color: 0x246da8, roughness: 0.58 }),
  };
  return lib;
}
