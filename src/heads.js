import * as THREE from 'three';
import { applyFinish } from './finishes.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const heads = new Map();
const TAU = 2 * Math.PI;
const hairColor = {
  manager: 0x948d85, vape: 0x261b16, intern: 0x66381e,
  it: 0x372118, sales: 0x1d1716, coffee: 0x231719,
};

// Head-local measurements below are in millimetres. Paint in the same frontal
// projection used to sculpt the face, so the eyelids follow the eye sockets.
function complexion(c) {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 512;
  const sx = canvas.width / 320, sy = canvas.height / 256;
  const ctx = canvas.getContext('2d');
  const lady = c.id === 'coffee', older = c.id === 'manager';
  const ink = '#' + hairColor[c.id].toString(16);
  ctx.fillStyle = '#' + c.skin.toString(16);
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(sx, 0, 0, -sy, canvas.width / 2, canvas.height / 2);
  const fill = (path, color) => {
    ctx.fillStyle = color;
    ctx.fill(new Path2D(path));
  };
  function stroke(path, color, width) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke(new Path2D(path));
  }
  function shade(x, y, w, h, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(w, h);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, color);
    g.addColorStop(1, color.slice(0, 7) + '00');
    ctx.fillStyle = g;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  shade(0, -116, 130, 45, '#50251f90');
  for (const x of [-92, 92]) shade(x, 4, 39, 111, '#4716104d');
  shade(0, 47, 60, 33, '#fff3e725');
  if (!older) shade(0, c.id === 'vape' ? 29 : 82, 172, 38, '#46240c7d');
  shade(0, -34, 26, 10, '#41131388');
  shade(0, -27, 18, 11, '#b3382b4d');
  shade(0, -50, 6, 11, '#3d100d45');
  shade(0, -81, 21, 7, '#501b175a');
  shade(0, -96, 24, 13, '#ffe1ce38');
  if (c.id === 'it' || older) shade(0, -54, 35, 9, '#25090496');
  if (older) {
    for (let i = 0; i < 3; i++) {
      const y = 38 + 8 * i;
      stroke(`M-42 ${y} q17 -3 37 -1 t47 0`, '#5a25183d', 1.3);
    }
  }
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    shade(56, -26, 41, 24, '#b332293c');
    shade(67, -47, 31, 26, '#4821164a');
    shade(37, 7, 36, 20, '#371710b5');
    shade(35, -4, 23, 10, '#58291a62');
    shade(75, -4, 20, 33, '#68321e36');
    shade(63, 38, 30, 40, '#4a200f3a');
    shade(13, -15, 8, 22, '#54190e40');
    shade(11, -35, 8, 3.8, '#230606e8');
    shade(29, -67, 6, 7, '#41151488');
    stroke('M19 -37 Q34 -52 34 -68', older ? '#62281950' : '#62281922', 1.6);
    // The iris and catchlight are clipped by the lids from all viewing angles.
    const eye = new Path2D(lady
      ? 'M18 6 C28 16 43 16 54 10 Q40 -2 18 6'
      : 'M18 6 C27 14 42 15 53 9 Q40 0 18 6');
    ctx.save();
    ctx.clip(eye);
    ctx.fillStyle = '#d1c1b1';
    ctx.fillRect(15, -5, 42, 28);
    shade(35, 8, 11, 11, '#ffffff87');
    for (const [r, col] of [[7.4, '#1f1715'], [6, c.id === 'intern' ? '#52614d' : '#5b3420'], [3.6, '#140e0d']]) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(35, 8, r, 0, TAU);
      ctx.fill();
    }
    shade(35, 14, 31, 8, '#080303cc');
    shade(35 + side * 2, 9, 2.2, 2.2, '#ffffff');
    ctx.restore();
    stroke('M17 6 Q31 21 55 10', '#2b15149c', 1.2);
    stroke('M18 6 Q35 18 53 9', '#1f1210', lady ? 3.1 : 1.9);
    stroke('M21 4 Q40 -3 54 8', '#4b241d66', 1.3);
    if (older) {
      stroke('M23 -2 Q43 -12 55 3 M54 8 l10 2 M54 7 l9 -5', '#5f30265a', 1.1);
    }
    fill(lady ? 'M13 21 Q44 38 61 22 Q43 31 16 17Z'
      : 'M11 22 Q13 18 23 19 Q48 27 59 20 Q51 30 36 28Z', older ? '#645446' : ink);
    ctx.restore();
  }
  fill('M-29 -66 Q-6 -58 0 -61 Q7 -58 29 -66 Q1 -70 -29 -66', lady ? '#8f292a' : '#964d41a3');
  fill('M-29 -66 Q0 -68 29 -66 Q6 -82 -15 -73Z', lady ? '#a13737' : '#af5c5099');
  stroke('M-30 -66 Q-10 -65 0 -67 Q9 -65 30 -66', '#3a1816ce', 1.65);
  shade(0, -71, 13, 2, '#fbd7cc80');

  // Fixed grain, including a short beard shadow below the cheekbones.
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let seed = c.skin;
  const beard = c.id === 'it', stubble = c.id === 'vape' || c.id === 'sales';
  for (let row = 0; row < canvas.height; row++) {
    const y = 128 - row / sy;
    for (let col = 0; col < canvas.width; col++) {
      const i = (row * canvas.width + col) * 4;
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      const n = seed / 4294967296 - .5;
      let density = 0;
      if ((beard || stubble) && y < 27) {
        const x = Math.abs(col / sx - 160);
        const jaw = Math.max(-80 - .09 * x, x * 1.24 - 111) - y;
        const moustache = Math.min(34 - x, -43 - x * .24 - y, y + 63);
        const depth = Math.min(109 - x, Math.max(jaw, moustache, beard ? Math.min(x - 29, -56 - y) : -100));
        density = THREE.MathUtils.smoothstep(depth + 6 * n, -5, 6) * (beard ? .94 : .25);
      }
      for (let k = 0; k < 3; k++) {
        const base = pixels.data[i + k];
        pixels.data[i + k] = base + n * 16 + (43 - k * 10 - base + n * 52) * density;
      }
    }
  }
  ctx.putImageData(pixels, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return applyFinish(map, c.id + '-face');
}

// Rows are height, half breadth, front and back. The change in depth behind
// the chin creates the underside of the jaw instead of a spherical lower face.
const skull = [
  [-119, 14, -94, -73], [-116, 30, -100, -51], [-110, 45, -103, -31],
  [-98, 60, -105, 4], [-86, 68, -101, 28], [-79, 72, -101, 36],
  [-72, 76, -105, 45], [-67, 77, -104, 50], [-61, 79, -106, 56],
  [-51, 81, -104, 62], [-42, 83, -102, 67], [-37, 85, -100, 70],
  [-33, 86, -99, 73], [-28, 87, -98, 76], [-23, 89, -98, 80],
  [-13, 90, -98, 86], [-3, 90, -98, 94], [3, 89, -97, 99],
  [8, 89, -97, 102], [13, 89, -98, 105], [18, 90, -99, 108],
  [24, 91, -100, 110], [35, 93, -98, 112], [53, 93, -94, 110],
  [71, 89, -87, 104], [88, 81, -77, 94], [103, 67, -64, 81],
  [115, 47, -43, 58], [122, 29, -22, 40], [126, 8, 1, 19],
];

function faceGeometry(c) {
  const positions = [], uvs = [], indices = [];
  const front = 72, rear = 12, sides = front + rear * 2 + 1;
  for (const [row, [y, radius, z, back]] of skull.entries()) {
    const mid = (z + back) / 2;
    const jaw = THREE.MathUtils.clamp(-y / 100, 0, 1);
    const width = radius * (c.id === 'coffee' ? .98 - .15 * jaw : c.id === 'manager' ? 1 + .1 * jaw : 1);
    for (let i = -rear; i <= front + rear; i++) {
      const t = i / front - .5;
      const isFace = i >= 0 && i <= front;
      const a = isFace ? Math.PI * t * (.74 + 1.04 * t * t)
        : Math.PI * (Math.sign(i) * .5 + (i < 0 ? i : i - front) / (2 * rear));
      const x = Math.sin(a) * width;
      let depth = mid - Math.cos(a) * (back - z) / 2;
      if (isFace) {
        const relief = (cx, cy, w, h) => Math.exp(-(((Math.abs(x) - cx) / w) ** 2 + ((y - cy) / h) ** 2));
        depth -= (1 - Math.cos(a)) * Math.cos(a) * (mid - z) * .49;
        depth += 10 * relief(36, 9, 28, 14) - 5 * relief(34, 7, 14, 7)
          - 6 * relief(37, 23, 25, 10) - 7 * relief(53, -19, 20, 16)
          + 5 * relief(55, -55, 19, 22) + 3 * relief(30, -66, 7, 8);
        const nose = 13 * relief(0, -10, 11, 29) + 19 * relief(0, -27, 12, 11)
          + 10 * relief(14, -31, 6, 6) - 3 * relief(11, -35, 4, 3);
        // Upper/lower lid rolls, lip volume and a crease beneath the mouth.
        depth -= 1.7 * relief(34, 13, 16, 3) + 1.1 * relief(33, 3, 15, 3);
        depth -= 2.1 * relief(8, -61, 13, 4) + 2.7 * relief(0, -72, 21, 4);
        depth += 1.9 * relief(0, -79, 20, 5);
        depth -= nose * (c.id === 'coffee' || c.id === 'intern' ? .8 : 1);
      }
      if (c.id === 'it' && y < -46) depth -= 13 * THREE.MathUtils.smoothstep(-y, 46, 110);
      positions.push(x, y, depth);
      // Blend to cylindrical mapping beyond the temples to avoid stretching the grain.
      const lateral = THREE.MathUtils.smoothstep(Math.abs(a), .77, 1.65);
      const u = THREE.MathUtils.lerp(x, Math.sign(a) * (48 + 112 * (Math.abs(a) - .65) / (Math.PI - .65)), lateral);
      uvs.push(.5 + u / 320, .5 + y / 256);
      if (row && i < front + rear) {
        const j = row * sides + i + rear, k = j + 1;
        indices.push(j - sides, j, k, j - sides, k, k - sides);
      }
    }
  }
  const last = (skull.length - 1) * sides;
  for (let i = 1; i < sides - 2; i++) indices.push(0, i, i + 1, last, last + i + 1, last + i);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  // Average normals across the split UV seam behind the head.
  const normal = g.attributes.normal;
  for (let j = 0; j <= last; j += sides) {
    const k = j + sides - 1;
    const n = new THREE.Vector3().fromBufferAttribute(normal, j)
      .add(new THREE.Vector3().fromBufferAttribute(normal, k)).normalize();
    normal.setXYZ(j, n.x, n.y, n.z);
    normal.setXYZ(k, n.x, n.y, n.z);
  }
  return g;
}

// Clipped, swept hair follows each skull section all the way around to the
// nape. Vary both strand value and cross-section to break up specular bands.
function hairline(id) {
  const manager = id === 'manager', cap = id === 'vape', slick = id === 'sales', messy = id === 'intern';
  const hair = new THREE.Color(hairColor[id]);
  const positions = [], indices = [], colors = [], uvs = [];
  const sides = 112, rows = 15;
  for (let i = 0; i <= sides; i++) {
    const t = i / sides;
    const angle = manager ? 1.06 + (TAU - 2.12) * t : TAU * t;
    const c = Math.cos(angle);
    const front = THREE.MathUtils.smoothstep(c, .24, .8);
    const widow = slick ? -11 * Math.exp(19 * (Math.cos(angle - .2) - 1)) : id === 'coffee' ? -8 * front : 0;
    const bottom = 15 + (messy ? 39 + 7 * Math.sin(angle * 9) : 48) * front + widow - 60 * Math.max(0, -c)
      - 24 * Math.exp(-(((c - .26) / .12) ** 2)) + Math.sin(angle * 12) * 2;
    const crown = manager ? 57 + 9 * c + 4 * Math.sin(angle * 8) : 126;
    for (let j = 0; j <= rows; j++) {
      const f = Math.max(0, (j - 1) / (rows - 1));
      const lift = Math.sin(f * Math.PI / 2);
      let y = THREE.MathUtils.lerp(bottom, crown, lift);
      const k = skull.findIndex(p => p[0] >= y);
      const [ya, ra, fa, ba] = skull[k - 1], [yb, rb, fb, bb] = skull[k];
      const r = (y - ya) / (yb - ya);
      const radius = THREE.MathUtils.lerp(ra, rb, r);
      const z0 = THREE.MathUtils.lerp(fa, fb, r), z1 = THREE.MathUtils.lerp(ba, bb, r);
      const a = angle + (slick ? .64 : id === 'coffee' ? -.37 : .17) * f;
      const z = Math.cos(a), mid = (z0 + z1) / 2;
      const strand = Math.cos(angle * 23 + f) + .56 * Math.sin(43 * angle - 2 * f);
      const fringe = messy ? 3 * Math.sin(angle * 9 + 2 * f) + strand : strand;
      const edge = !j || (manager && (j === rows || !i || i === sides));
      const volume = edge ? -5 : (manager || cap ? 3 : messy ? 11 : 7) + fringe;
      const x = (radius + volume) * Math.sin(a);
      let depth = mid - (mid - z0 + volume) * z;
      if (z > 0) depth -= (1 - z) * z * (mid - z0) * .49;
      if (!manager && !cap) {
        y += lift * (slick || messy ? 19 : 10) + Math.sin(f * Math.PI) * fringe * (messy ? 2 : .8);
        if (slick) depth += 8 * f;
      }
      if (!manager && j === rows) positions.push(0, slick || messy ? 145 : 138, 13);
      else positions.push(x, y, depth);
      uvs.push(4 * t, f);
      const tint = hair.clone().multiplyScalar((edge ? .48 : 1.25 + strand * .21) * (.76 + .35 * lift));
      colors.push(tint.r, tint.g, tint.b);
      if (i && j) {
        const n = i * (rows + 1) + j;
        if (manager || j < rows) indices.push(n - rows - 2, n - rows - 1, n);
        indices.push(n - rows - 2, n, n - 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  if (!manager) {
    for (let i = 0; i <= sides; i++) geo.attributes.normal.setXYZ(i * (rows + 1) + rows, 0, 1, 0);
  }
  return geo;
}

// Shared directional grain. Geometry carries the broad highlights, this small
// linear texture carries the fine strands and is mipmapped at play distance.
let grain;
function hairMap() {
  if (grain) return grain;
  const w = 512, h = 256;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (x + w * y) * 4;
      const a = x * TAU / w + .041 * Math.sin(y * .024 + x * .025);
      const v = THREE.MathUtils.clamp(148 + 39 * Math.cos(a * 47) + 45 * Math.sin(a * 105)
        + 31 * Math.cos(a * 11 - y * .03) + 23 * Math.sin(a * 205 + y * .01), 30, 255);
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  grain = new THREE.DataTexture(data, w, h);
  grain.wrapS = THREE.RepeatWrapping;
  grain.generateMipmaps = true;
  grain.minFilter = THREE.LinearMipmapLinearFilter;
  grain.magFilter = THREE.LinearFilter;
  grain.needsUpdate = true;
  return grain;
}

// Accessories share one vertex-tinted mesh per finish, including all the
// curves in the eyeglass frames, headset cable and folds of the ears.
function accessories(template, c, skin) {
  const strands = [hairline(c.id)], matte = [], metal = [], lenses = [];
  function add(geo, color, bucket = matte) {
    const tint = new THREE.Color(color);
    const rgb = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < rgb.length; i += 3) tint.toArray(rgb, i);
    geo.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    if (bucket !== strands) geo.deleteAttribute('uv');
    bucket.push(geo);
  }
  function lock(from, control, to, radius, color) {
    const curve = new THREE.QuadraticBezierCurve3(...[from, control, to].map(p => new THREE.Vector3(...p)));
    const g = new THREE.SphereGeometry(1, 8, 7);
    const p = g.attributes.position;
    const right = new THREE.Vector3(), up = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      const f = (1 + p.getY(i)) / 2;
      const axis = curve.getTangent(f);
      right.set(0, 0, -1).cross(axis).normalize();
      up.crossVectors(right, axis);
      const r = radius * (1.25 - .9 * f);
      const point = curve.getPoint(f).addScaledVector(right, r * p.getX(i)).addScaledVector(up, r * p.getZ(i));
      p.setXYZ(i, point.x, point.y, point.z);
    }
    g.computeVertexNormals();
    add(g, color, strands);
  }
  function oval(x, y, z, w, h, d, color, rz = 0, rx = 0, bucket = matte) {
    const g = new THREE.SphereGeometry(1, 10, 7);
    add(g.scale(w, h, d).rotateX(rx).rotateZ(rz).translate(x, y, z), color, bucket);
  }
  function ribbon(points, radius, color, bucket = matte, closed = false) {
    const path = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)), closed);
    add(new THREE.TubeGeometry(path, points.length * 2, radius, 5, closed), color, bucket);
  }
  const lady = c.id === 'coffee', manager = c.id === 'manager';
  const dark = 0x20212a, gold = 0xd6a64c, hair = hairColor[c.id];
  for (const s of [-1, 1]) {
    const x = (lady ? 87 : 90) * s;
    const shadow = skin.color.clone().multiply(new THREE.Color(0xc8917c));
    const ear = skin.color.clone().multiplyScalar(.68);
    oval(x, -9, 0, 13, 30, 17, ear, -.16 * s, .18);
    oval(x + 9 * s, -5, -4, 5, 20, 10, shadow, -.13 * s);
    ribbon([[x + 14 * s, 4, -7], [x + 14 * s, -3, 2], [x + 13 * s, -17, 1]], 2.2, ear);
    ribbon([[x, -14, -14], [x + 8 * s, 7, -12], [x + 13 * s, 12, 4],
      [x + 15 * s, -1, 10], [x + 7 * s, -25, 2]], 3.7, ear);
    if (lady) {
      oval(x, -35, -10, 5, 6, 5, gold, 0, 0, metal);
      const ring = new THREE.TorusGeometry(10, 2, 5, 14);
      add(ring.rotateY(s * .72).translate(x, -45, -8), gold, metal);
    }
    if (manager || c.id === 'sales') {
      const frame = manager ? dark : 0x514430;
      const outline = manager ? [[10, 15], [24, 24], [60, 24], [72, 18], [65, -8], [43, -16], [22, -10]]
        : [[10, 18], [25, 23], [62, 24], [75, 21], [67, -12], [45, -17], [22, -10]];
      const rim = outline.map(([u, v]) => [s * u, v, -113 + .29 * u]);
      ribbon(rim, manager ? 2.4 : 2.9, frame, metal, true);
      ribbon([[s * 71, 16, -92], [s * 88, 16, -68], [s * 96, 19, 0], [s * 91, 3, 23]], 2.6, frame, metal);
      const shape = new THREE.Shape(rim.map(([u, v]) => new THREE.Vector2(u, v)));
      const lens = new THREE.ShapeGeometry(shape);
      const p = lens.attributes.position;
      for (let j = 0; j < p.count; j++) p.setZ(j, -113 + .29 * Math.abs(p.getX(j)));
      lens.computeVertexNormals();
      if (manager) {
        lenses.push(lens);
      } else {
        add(lens, 0x18313d, metal);
        const highlight = new THREE.Color();
        for (let j = 0; j < p.count; j++) {
          const scale = THREE.MathUtils.lerp(.2, 2.2, (p.getY(j) + 18) / 44);
          highlight.set(0x18313d).multiplyScalar(scale).toArray(lens.attributes.color.array, j * 3);
        }
      }
    }
  }
  if (manager || lady || c.id === 'sales') {
    ribbon([[101, -9, -8], [105, 14, -7], [98, 19, 18], [96, -19, 19], [80, -43, 28]], 3, dark);
    oval(104, -8, -6, 9, 16, 12, dark, -.1, .23);
    oval(112, -6, -8, 3, 10, 9, 0x596167, 0, 0, metal);
    ribbon([[107, -14, -11], [98, -35, -55], [72, -56, -91], [46, -61, -107]], 2.4, dark, metal);
    oval(45, -61, -108, 11, 6, 7, dark, -.19);
  }
  if (lenses.length) {
    const glass = new THREE.MeshStandardMaterial({ color: 0xa8cada, roughness: .11, metalness: .22,
      transparent: true, opacity: .18, depthWrite: false, side: THREE.DoubleSide });
    template.add(new THREE.Mesh(mergeGeometries(lenses), glass));
  }
  if (manager || c.id === 'sales') {
    ribbon([[-12, 13, -110], [0, 17, -110], [12, 13, -110]], 2.4, dark, metal);
  }
  if (c.id === 'vape') {
    const shell = new THREE.SphereGeometry(1, 28, 10, 0, TAU, 0, Math.PI / 2);
    add(shell.scale(110, 113, 124).translate(0, 32, 8), 0x841c18);
    add(new THREE.CylinderGeometry(1, 1, 14, 28).scale(110, 1, 124).translate(0, 31, 8), 0x822220);
    oval(0, 32, 141, 94, 9, 63, 0xa7201e);
    oval(0, 145, 8, 9, 5, 9, 0x6e1415);
    for (let i = 0; i < 6; i++) {
      const a = i * TAU / 6;
      const seam = Array.from({ length: 7 }, (_, n) => {
        const q = Math.PI * n / 12;
        return [110 * Math.cos(a) * Math.sin(q), 32 + 113 * Math.cos(q), 8 + 124 * Math.sin(a) * Math.sin(q)];
      });
      ribbon(seam, 1.1, 0x822220);
    }
    ribbon([[-42, 33, -107], [0, 33, -117], [42, 33, -107]], 5.6, dark);
    for (let i = -2; i <= 2; i++) oval(i * 9, 33, -122 + i * i * .6, 1.8, 1.8, 1.8, 0x999087);
    ribbon([[16, -66, -100], [19, -66, -122], [25, -69, -175]], 6, dark, metal);
    ribbon([[24, -69, -168], [25, -69, -175]], 6.6, 0x30c7c5, metal);
    oval(25, -69, -175, 6, 6, 2, 0x17818c, 0, 0, metal);
    const origin = new THREE.Object3D();
    origin.name = 'vapeOrigin';
    origin.position.set(25, -69, -175);
    template.add(origin);
  } else if (c.id === 'intern') {
    for (let i = 0; i < 32; i++) {
      const x = i * 4.2 - 65, z = -98 + x * x * .005;
      const strand = new THREE.Color(hair).multiplyScalar(.65 + (i % 5) * .18);
      const curl = 12 * Math.cos(i * 2.31);
      lock([x * .85, 104, z + 43], [x + 7, 81 + curl, z - 6],
        [x - 14 + curl, 48 + 16 * Math.cos(i * 2.6), z - 7], 5 + (i % 4), strand);
    }
  } else if (c.id === 'it') {
    oval(0, -5, 121, 31, 40, 30, hair, 0, 0, strands);
    oval(0, -70, 146, 26, 74, 23, hair, -.05, -.27, strands);
    oval(0, -27, 133, 27, 12, 25, dark);
    ribbon([[-114, 2, 7], [-93, 90, 17], [-54, 133, 20], [0, 148, 22],
      [54, 133, 20], [93, 90, 17], [114, 2, 7]], 9, dark);
    for (const s of [-1, 1]) {
      oval(s * 105, -2, 0, 24, 49, 41, dark);
      oval(s * 121, -3, 0, 15, 40, 34, 0x434647, 0, 0, metal);
      oval(s * 133, -3, 0, 5, 22, 20, dark);
      const bezel = new THREE.TorusGeometry(24, 2, 6, 24);
      add(bezel.rotateY(s * Math.PI / 2).translate(s * 133, -3, 0), 0x78cad6, metal);
      for (let i = -1; i <= 1; i++) ribbon([[s * 138, -11, i * 7 - 3], [s * 138, 5, i * 7 + 4]], 1.6, 0xc3b9a2, metal);
    }
    ribbon([[-122, -11, -12], [-111, -40, -70], [-83, -56, -109], [-44, -62, -124]], 3.3, dark, metal);
    oval(-42, -62, -124, 14, 8, 9, dark);
  } else if (lady) {
    oval(0, 118, 87, 56, 53, 53, hair, 0, 0, strands);
    for (const s of [-1, 1]) {
      lock([60 * s, 70, -68], [92 * s, 32, -56], [82 * s, -36, -43], 8, hair);
      lock([79 * s, 52, -25], [88 * s, 7, -50], [90 * s, -17, -28], 5, hair);
    }
    for (let i = 0; i < 5; i++) {
      const a = i * TAU / 5;
      oval(30 * Math.cos(a), 118 + 27 * Math.sin(a), 93, 28, 31, 36, hair, a, 0, strands);
    }
  }

  for (const batch of [matte, metal, strands]) {
    if (!batch.length) continue;
    const polished = batch === metal;
    template.add(new THREE.Mesh(mergeGeometries(batch), new THREE.MeshStandardMaterial({
      map: batch === strands ? hairMap() : null,
      bumpMap: batch === strands ? hairMap() : null, bumpScale: .00048,
      vertexColors: true, roughness: polished ? .26 : .78, metalness: polished ? .66 : 0,
      side: polished ? THREE.DoubleSide : THREE.FrontSide,
    })));
  }
}

function makeHead(c, skin) {
  const template = new THREE.Group();
  // Give the profiles a small readability boost at match distance.
  template.scale.set(.00097, .001, .001);
  const skinMap = complexion(c);
  template.add(new THREE.Mesh(faceGeometry(c), new THREE.MeshStandardMaterial({
    map: skinMap, roughness: .69, bumpMap: skinMap, bumpScale: .00038, envMapIntensity: .48,
  })));
  accessories(template, c, skin);
  return template;
}

export function buildHead(head, c, skin, def) {
  if (!heads.has(c.id)) heads.set(c.id, makeHead(c, skin));
  const copy = heads.get(c.id).clone();
  head.add(copy);
  if (c.id === 'vape') def.vapeOrigin = copy.getObjectByName('vapeOrigin');
}
