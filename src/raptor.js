import * as THREE from 'three';

// The sculpt is drawn in profile. Coordinates in the tables are metres
// forward, height above ground, distance to the right. Forward is local -Z.
const xyz = ([forward, height, right = 0]) => new THREE.Vector3(right, height, -forward);
const { sin, cos, PI } = Math;
const { clamp, lerp, smoothstep } = THREE.MathUtils;
const TAU = 2 * PI;
const tailDrop = [-0.28, -0.02, 0.136, 0.058, 0];
const rigs = new WeakMap(), forms = new Map();

const colours = [
  // flanks, dorsal stripes, countershading, crest, lateral flash
  [0xc9823d, 0x321e21, 0xffdf9f, 0xd33719, 0xffad34],
  [0x448e82, 0x102b3a, 0xffedc1, 0xea4b14, 0xffbd59],
  [0xab4c39, 0x311c32, 0xeed598, 0xf89b24, 0xffcc75],
];
const pigment = hex => new THREE.Color(hex);
const black = pigment(0x120f16), horn = pigment(0x343036), keratin = pigment(0xb49369);
const ivory = pigment(0xfff1c6), gums = pigment(0x741d2d), palate = pigment(0x511928);
const tongue = pigment(0xea6370), iris = pigment(0xffab00), shine = pigment(0xffffff);
let material;

// A single tiled texture gives each scale both colour and relief. Teeth,
// pupils and other smooth regions sample an untextured spot at the origin.
function hideMaterial() {
  const size = 512;
  const data = new Uint8Array(size * size * 4).fill(255);
  const map = new THREE.DataTexture(data, size, size);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  if (typeof Image !== 'undefined') {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0, size, size);
      const pixels = ctx.getImageData(0, 0, size, size).data;
      for (let i = 0; i < data.length; i += 4) {
        const shade = clamp(49 + 0.35 * pixels[i] + 0.67 * pixels[i + 1] + 0.23 * pixels[i + 2], 80, 255);
        data[i] = data[i + 1] = data[i + 2] = shade;
      }
      for (const x of [0, size - 1]) for (const y of [0, size - 1]) {
        const start = 4 * (x + size * y);
        data.fill(255, start, start + 4);
      }
      map.needsUpdate = true;
    };
    const url = new URL('../assets/raptor-skin.webp', import.meta.url);
    url.search = new URL(import.meta.url).search;
    image.src = url.href;
  }
  return new THREE.MeshStandardMaterial({ vertexColors: true, map, bumpMap: map, bumpScale: 0.023, roughness: 0.74 });
}

// One indexed, skinned draw per animal. The template contains the bind pose
// and bone indices only. All instances of the same colour share its buffers.
class Sculpt {
  joints = [];
  positions = [];
  uvs = [];
  colour = [];
  weights = [];
  bones = [];
  indices = [];
  seams = [];

  joint(name, parent, point) {
    const id = this.joints.length;
    this.joints.push({ name, parent, point: xyz(point) });
    return id;
  }

  // Sweep elliptical cross sections down a centreline. Ring rows extend the
  // profile coordinates with half width, upper radius and optional lower radius.
  sweep(rows, joint, paint, sides = 10, fixed = false) {
    const centers = rows.map(xyz), start = this.positions.length / 3;
    const radius = Math.max(...rows.map(row => row[3]));
    const repeats = Math.max(1, Math.round(TAU * radius / 0.74));
    let distance = 0;
    for (let i = 0; i < rows.length; i++) {
      const [f, , , w, up, down = up] = rows[i];
      const center = centers[i];
      if (i) distance += center.distanceTo(centers[i - 1]);
      const tangent = fixed ? new THREE.Vector3(0, 0, -1)
        : new THREE.Vector3().subVectors(centers[i + 1] || center, centers[i - 1] || center).normalize();
      const top = new THREE.Vector3(1, 0, 0).cross(tangent).normalize();
      const right = new THREE.Vector3().crossVectors(tangent, top);
      const t = i / (rows.length - 1);
      const [a, b = 0, mix = 0] = typeof joint === 'function' ? joint(f, t) : [joint];
      const first = this.positions.length / 3;
      const pole = w < 1e-6 && up < 1e-6;
      this.seams.push([first, first + sides, pole ? 1 : sides]);
      for (let j = 0; j <= sides; j++) {
        const angle = j * TAU / sides, vertical = cos(angle), side = sin(angle);
        const p = center.clone().addScaledVector(right, w * side)
          .addScaledVector(top, vertical * (vertical < 0 ? down : up));
        const color = typeof paint === 'function' ? paint(t, vertical, f, side) : paint;
        this.positions.push(p.x, p.y, p.z);
        this.colour.push(color.r, color.g, color.b);
        this.bones.push(a, b, 0, 0);
        this.weights.push(1 - mix, mix, 0, 0);
        if (radius > 0.045) this.uvs.push(repeats * j / sides, distance / 0.74);
        else this.uvs.push(0, 0);
        if (i && j) {
          const d = start + i * (sides + 1) + j, c = d - sides - 1;
          this.indices.push(c - 1, c, d - 1, c, d, d - 1);
        }
      }
    }
  }

  oval(joint, paint, [f, h, x], [length, height, width], sides = 10, lift = 0) {
    const n = Math.ceil(sides * 0.56);
    const rings = Array.from({ length: n + 1 }, (_, i) => {
      const along = -cos(PI * i / n), r = sin(PI * i / n);
      return [f + length * along, h + lift * along, x, width * r, height * r];
    });
    this.sweep(rings, joint, paint, sides, true);
  }

  finish() {
    const g = new THREE.BufferGeometry();
    g.setIndex(this.indices);
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colour, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.bones, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.weights, 4));
    g.computeVertexNormals();
    // Join normals across the UV seam and around the poles of each sweep.
    const n = g.attributes.normal, sum = new THREE.Vector3(), v = new THREE.Vector3();
    for (const [first, last, step] of this.seams) {
      sum.set(0, 0, 0);
      for (let i = first; i <= last; i += step) sum.add(v.fromBufferAttribute(n, i));
      sum.normalize();
      for (let i = first; i <= last; i += step) n.setXYZ(i, sum.x, sum.y, sum.z);
    }
    return { geometry: g, joints: this.joints };
  }
}

// Catmull–Rom interpolation through each control ring. The interpolated
// profile still passes through every joint of the skeleton.
function soften(profile, steps) {
  const rings = [];
  for (let i = 0; i < profile.length - 1; i++) {
    const p0 = profile[i - 1] || profile[i], p1 = profile[i], p2 = profile[i + 1], p3 = profile[i + 2] || p2;
    for (let j = 0; j < steps; j++) {
      const t = j / steps;
      const row = p1.map((b, k) => {
        const a = p0[k], c = p2[k], d = p3[k];
        return b + t * 0.5 * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
      });
      rings.push(row);
    }
  }
  rings.push(profile[profile.length - 1]);
  return rings;
}


function torso(s, skin, stripe, belly, crest, flash) {
  const hip = s.joint('hip', null, [0, 1.55]);
  const chest = s.joint('chest', hip, [0.12, 1.55]);
  const neck = s.joint('neck', chest, [0.95, 1.61]);
  const skull = s.joint('skull', neck, [1.65, 2.04]);
  let parent = hip;
  const spine = [[1.71, skull], [1.13, neck], [0.5, chest], [-0.18, hip]];
  for (let i = 0; i < 5; i++) {
    const f = -0.42 - 0.59 * i;
    parent = s.joint('tail' + i, parent, [f, 1.57 - 0.12 * i]);
    spine.push([f - 0.33, parent]);
  }
  function skinning(f) {
    for (let i = 1; i < spine.length; i++) {
      const [hi, first] = spine[i - 1], [lo, next] = spine[i];
      if (f >= lo) return [next, first, smoothstep(f, lo, hi)];
    }
    return [parent];
  }

  // Continuous tail, pelvis, rib cage, throat and nape. Cubic interpolation
  // preserves the S-shaped neck when the jaw lunges forward.
  const profile = [
    [-3.35, 1.07, 0, 0], [-3.03, 1.04, 0.034, 0.041], [-2.47, 1.08, 0.062, 0.082],
    [-1.82, 1.24, 0.102, 0.128], [-1.13, 1.43, 0.172, 0.213], [-0.62, 1.54, 0.26, 0.295],
    [-0.26, 1.565, 0.353, 0.377], [0.09, 1.52, 0.378, 0.426], [0.44, 1.48, 0.34, 0.46],
    [0.74, 1.48, 0.349, 0.414], [0.98, 1.53, 0.301, 0.354], [1.17, 1.65, 0.231, 0.278],
    [1.31, 1.88, 0.184, 0.235], [1.46, 2.053, 0.187, 0.232], [1.67, 2.107, 0.194, 0.218],
    [1.83, 2.11, 0, 0],
  ];
  const rings = soften(profile, 6).map(([f, h, w, r]) => [f, h, 0, w, r]);
  s.sweep(rings, skinning, (_, v, f, side) => {
    const band = sin(16 * f - 4 * v + 1.2 * sin(4.1 * f + side * 0.7)) + 0.35 * sin(32 * f + 3 * v);
    const dark = smoothstep(v, 0.45, 1) * 0.65 + smoothstep(band, 0.09, 0.64) * smoothstep(v, -0.5, 0.24);
    const scales = skin.clone().lerp(stripe, Math.min(1, dark));
    const rim = Math.abs(v + 0.09 + 0.12 * sin(f * 4.2));
    scales.lerp(flash, Math.max(0, 1 - 4.7 * rim) * 0.85);
    return scales.lerp(belly, smoothstep(-v + 0.065 * sin(22 * f), 0.27, 0.79));
  }, 32);

  // Swept backward scutes, tallest behind the head and tapering to the tail.
  for (let i = 12; i < 85; i += 2) {
    const [f, h, , , r] = rings[i];
    const [pf, ph] = rings[i - 1], [nf, nh] = rings[i + 1];
    const angle = Math.atan2(nh - ph, nf - pf);
    const base = f - sin(angle) * r, y = h + cos(angle) * r;
    const height = (0.045 + 0.059 * smoothstep(f, 0.4, 1.5)) * (i % 4 ? 1 : 1.48);
    s.sweep([[base + 0.04, y - 0.045, 0, 0.043, 0.052],
      [base - height * 0.32, y + height * 0.46, 0, 0.021, 0.038],
      [base - height * 1.2, y + height, 0, 0, 0]],
    skinning, t => stripe.clone().lerp(crest, t * smoothstep(f, -1.6, 0.95)), 6);
  }
  return { hip, chest, skull };
}

function head(s, skull, skin, stripe, belly, crest, flash) {
  const jaw = s.joint('jaw', skull, [1.676, 2.029]);
  // The snout is broad at the back, recessed below the brow and flares
  // around the nostrils. The flattened lower edge forms the gum line.
  const muzzle = [
    [1.505, 2.164, 0, 0, 0], [1.57, 2.163, 0, 0.163, 0.159, 0.135],
    [1.686, 2.167, 0, 0.224, 0.197, 0.18], [1.795, 2.175, 0, 0.235, 0.215, 0.164],
    [1.885, 2.168, 0, 0.217, 0.219, 0.146], [1.965, 2.161, 0, 0.192, 0.189, 0.134],
    [2.046, 2.148, 0, 0.179, 0.148, 0.123], [2.114, 2.143, 0, 0.164, 0.13, 0.122],
    [2.202, 2.131, 0, 0.152, 0.125, 0.12], [2.292, 2.128, 0, 0.146, 0.127, 0.118],
    [2.365, 2.134, 0, 0.134, 0.112, 0.113], [2.426, 2.135, 0, 0.097, 0.088, 0.088],
    [2.454, 2.133, 0, 0.042, 0.046, 0.062], [2.46, 2.129, 0, 0, 0],
  ];
  s.sweep(muzzle, skull, (_, v, f) => {
    const mask = smoothstep(v, -0.45, 0.05) * (1 - smoothstep(v, 0.45, 0.86));
    return skin.clone().lerp(stripe, mask * (1 - smoothstep(f, 1.99, 2.22)))
      .lerp(crest, smoothstep(v, 0.3, 1) * 0.66).lerp(belly, smoothstep(-v, 0.42, 0.72));
  }, 26, true);
  const lower = [
    [1.614, 1.987, 0, 0, 0], [1.71, 1.972, 0, 0.161, 0.106, 0.079],
    [1.796, 1.97, 0, 0.197, 0.097, 0.098], [1.91, 1.958, 0, 0.175, 0.072, 0.097],
    [2.034, 1.957, 0, 0.15, 0.061, 0.074], [2.18, 1.954, 0, 0.13, 0.053, 0.052],
    [2.269, 1.953, 0, 0.116, 0.047, 0.061], [2.351, 1.953, 0, 0.1, 0.055, 0.064],
    [2.412, 1.963, 0, 0.066, 0.051, 0.042], [2.437, 1.963, 0, 0, 0],
  ];
  s.sweep(lower, jaw, (_, v) => belly.clone().lerp(skin, 0.36 + 0.26 * v).lerp(palate, smoothstep(v, 0.44, 0.8)), 20, true);
  s.oval(skull, gums, [2.395, 2.06, 0], [0.032, 0.024, 0.064], 10);
  s.oval(skull, palate, [2.071, 2.062, 0], [0.332, 0.058, 0.151], 16);
  s.oval(jaw, tongue, [2.038, 2.007, 0], [0.302, 0.042, 0.086], 12, -0.018);

  for (const d of [-1, 1]) {
    // The fleshy hinge stays attached to both halves of the jaw.
    for (const side of [0.07, 0.136]) {
      s.sweep([[1.79, 2.085, d * side, 0.049, 0.151], [1.789, 2.033, d * side, 0.049, 0.143],
        [1.787, 1.985, d * side, 0.041, 0.13]], (_, t) => [skull, jaw, t], gums, 10);
    }
    // Jaw muscle and a pale stripe ending just behind the eye.
    s.oval(skull, skin, [1.762, 2.105, d * 0.191], [0.164, 0.119, 0.069], 12, 0.029);
    s.sweep([[1.5, 2.012, d * 0.184, 0, 0], [1.66, 2.072, d * 0.23, 0.021, 0.052],
      [1.782, 2.095, d * 0.252, 0.022, 0.044], [1.914, 2.152, d * 0.220, 0.014, 0.017],
      [2.0, 2.16, d * 0.18, 0, 0]], skull, flash, 8);
    // Dark socket, visible scleral rim and a forward-facing, slitted iris.
    s.oval(skull, black, [1.921, 2.248, d * 0.183], [0.099, 0.068, 0.04], 14, -0.018);
    s.oval(skull, iris, [1.938, 2.244, d * 0.207], [0.047, 0.045, 0.03], 16);
    s.oval(skull, black, [1.955, 2.244, d * 0.231], [0.013, 0.039, 0.011], 12, -0.003);
    s.oval(skull, shine, [1.963, 2.256, d * 0.238], [0.008, 0.008, 0.007], 8);
    s.sweep([[1.615, 2.362, d * 0.16, 0, 0], [1.751, 2.372, d * 0.175, 0.043, 0.071],
      [1.845, 2.354, d * 0.186, 0.056, 0.068], [1.938, 2.31, d * 0.194, 0.052, 0.044],
      [2.04, 2.262, d * 0.16, 0.04, 0.039], [2.234, 2.20, d * 0.104, 0, 0]],
    skull, (_, v) => crest.clone().lerp(stripe, smoothstep(-v, -0.07, 0.98)), 12);
    for (let i = 0; i < 4; i++) {
      const f = 1.727 + 0.066 * i, h = 2.401 - i * i * 0.009;
      s.sweep([[f, h - 0.036, d * 0.151, 0.042, 0.054],
        [f - 0.027, h + 0.022, d * 0.162, 0.032, 0.041],
        [f - 0.112 + i * 0.02, h + 0.116 - i * 0.023, d * 0.189, 0, 0]],
      skull, t => crest.clone().lerp(stripe, t ** 3), 8);
    }
    s.oval(skull, stripe, [2.326, 2.183, d * 0.129], [0.06, 0.032, 0.018], 10, -0.012);
    s.oval(skull, black, [2.334, 2.18, d * 0.14], [0.041, 0.019, 0.013], 10, -0.009);
    for (let i = 0; i < 6; i++) {
      const f = 2.035 + i * 0.057, w = 0.17 - i * 0.011;
      s.oval(skull, stripe, [f, 2.098 + 0.01 * sin(i * 3.7), d * w], [0.009, 0.008, 0.009], 6);
    }
    s.sweep([[2.405, 2.071, d * 0.019, 0.019, 0.018], [2.411, 2.014, d * 0.017, 0.014, 0.015],
      [2.39, 1.961, d * 0.015, 0, 0]], skull, ivory, 7);
    for (const upper of [true, false]) {
      const hinge = upper ? skull : jaw;
      const gum = [];
      for (let i = 0; i <= 12; i++) {
        const u = i / 12, f = 1.855 + u * (upper ? 0.543 : 0.51);
        const x = d * ((upper ? 0.167 : 0.135) - 0.051 * u - 0.070 * u ** 9);
        const h = upper ? 2.058 + 0.01 * sin(u * TAU) : 1.991 + 0.014 * cos(u * TAU);
        gum.push([f, h, x, 0.024, 0.023]);
        if (!i) continue;
        const l = (upper ? -1 : 0.69) * (0.077 + 0.029 * sin(1.86 * i) ** 2 + (i === 6 || i === 9 ? 0.032 : 0));
        const r = upper ? 0.024 : 0.019;
        s.sweep([[f, h, x * 0.956, r, r], [f - 0.006, h + l * 0.5, x * 0.961, r * 0.71, r * 0.68],
          [f - 0.028, h + l, x * 0.955, 0, 0]], hinge, t => ivory.clone().lerp(keratin, (1 - t) * 0.36), 7);
      }
      s.sweep(gum, hinge, gums, 7);
    }
  }
}

function limbs(s, { hip, chest }, d, skin, stripe, belly) {
  const upper = s.joint('arm' + d, chest, [0.879, 1.583, d * 0.292]);
  const lower = s.joint('wrist' + d, upper, [0.642, 1.17, d * 0.398]);
  const claw = t => horn.clone().lerp(keratin, t ** 2 * 0.87);
  const scales = (t, v) => skin.clone().lerp(stripe, 0.22 + 0.4 * sin(t * 16 + v) ** 4)
    .lerp(belly, smoothstep(-v, 0.18, 0.9) * 0.42);
  s.sweep(soften([
    [0.858, 1.763, d * 0.189, 0, 0], [0.881, 1.674, d * 0.261, 0.112, 0.136],
    [0.907, 1.568, d * 0.292, 0.137, 0.168], [0.797, 1.432, d * 0.35, 0.123, 0.142],
    [0.662, 1.263, d * 0.394, 0.085, 0.101], [0.652, 1.157, d * 0.398, 0.081, 0.091],
    [0.795, 1.09, d * 0.427, 0.082, 0.093], [0.955, 1.052, d * 0.429, 0.061, 0.069],
    [1.089, 1.036, d * 0.415, 0.051, 0.051], [1.199, 1.045, d * 0.405, 0.065, 0.09],
    [1.263, 1.028, d * 0.385, 0.044, 0.065], [1.292, 1.0, d * 0.386, 0, 0],
  ], 3), (_, t) => t < 0.35 ? [chest, upper, smoothstep(t, 0, 0.25)] : [upper, lower, smoothstep(t, 0.37, 0.52)], scales, 12);
  for (let i = -1; i <= 1; i++) {
    const h = 1.045 + 0.068 * i, x = d * (0.394 + 0.035 * i);
    const tip = i === 0 ? 1.436 : 1.371;
    s.sweep([[1.19, h, x, 0.035, 0.038], [1.284, h + 0.012, x, 0.04, 0.03],
      [tip, h - 0.029, x * 0.93, 0.031, 0.036], [tip + 0.032, h - 0.067, x * 0.917, 0.026, 0.021]],
    lower, scales, 8);
    s.sweep([[tip + 0.01, h - 0.049, x * 0.92, 0.028, 0.038],
      [tip + 0.074, h - 0.12, x * 0.81, 0.024, 0.029],
      [tip + 0.08, h - 0.184, x * 0.71, 0.014, 0.019],
      [tip + 0.039, h - 0.24, x * 0.641, 0, 0]], lower, claw, 8);
  }

  const x = d * 0.322;
  const thigh = s.joint('thigh' + d, hip, [0, 1.55, x]);
  const shin = s.joint('shin' + d, thigh, [rest.kneeF, rest.kneeH, x]);
  const ankle = s.joint('ankle' + d, shin, [rest.hockF, rest.hockH, x]);
  const foot = s.joint('foot' + d, ankle, [0.045, 0.108, x]);
  s.sweep(soften([
    [-0.112, 1.879, x * 0.75, 0, 0], [-0.072, 1.802, x * 0.82, 0.151, 0.232],
    [-0.022, 1.652, x * 0.955, 0.23, 0.348], [0.039, 1.491, x, 0.247, 0.381],
    [0.149, 1.32, x * 1.08, 0.237, 0.321], [0.294, 1.188, x * 1.14, 0.201, 0.26],
    [0.445, 1.054, x * 1.14, 0.155, 0.175], [0.487, 0.96, x * 1.08, 0.143, 0.139],
    [0.398, 0.874, x * 1.04, 0.131, 0.131], [0.274, 0.777, x, 0.142, 0.159],
    [0.099, 0.685, x, 0.117, 0.147], [-0.086, 0.595, x, 0.087, 0.108],
    [-0.183, 0.537, x, 0.081, 0.09], [-0.204, 0.49, x, 0.076, 0.087],
    [-0.153, 0.428, x, 0.073, 0.069], [-0.062, 0.291, x, 0.068, 0.063],
    [0.021, 0.157, x, 0.081, 0.087], [0.06, 0.092, x, 0.11, 0.068],
    [0.144, 0.069, x, 0.14, 0.068], [0.206, 0.077, x, 0, 0],
  ], 2), (_, t) => {
    const i = 19 * t;
    if (i < 3) return [hip, thigh, smoothstep(i, 0, 3)];
    if (i < 10) return [thigh, shin, smoothstep(i, 5.6, 8.4)];
    if (i < 15) return [shin, ankle, smoothstep(i, 11.3, 14)];
    return [ankle, foot, smoothstep(i, 15.8, 17.7)];
  }, (t, v) => {
    const band = smoothstep(cos(31 * t - 1.2 * v), 0.3, 0.87);
    return skin.clone().lerp(stripe, 0.1 + 0.84 * band).lerp(belly, smoothstep(v, 0.21, 1) * 0.36)
      .lerp(horn, smoothstep(t, 0.51, 0.92) * 0.68);
  }, 16);
  for (let i = 1; i < 5; i++) {
    const t = i / 5, h = lerp(0.46, 0.118, t), f = lerp(-0.12, 0.079, t);
    s.oval(ankle, i % 2 ? stripe : horn, [f, h, x], [0.054, 0.028, 0.074], 8, 0.027);
  }
  // Two load-bearing toes. The inner talon is held clear of the ground.
  for (const i of [-1, 0, 1]) {
    const raised = i === -1, tip = raised ? 0.224 : (i ? 0.298 : 0.372);
    const toe = x + d * i * 0.161, h = raised ? 0.191 : 0.065;
    s.sweep([[0.059, 0.092, x + d * i * 0.067, 0.055, 0.06],
      [0.152, 0.085, toe - d * i * 0.024, 0.063, 0.07],
      [tip - 0.05, h + 0.019, toe, 0.055, 0.051], [tip, h, toe, 0.046, 0.051]],
    foot, scales, 10);
    const l = raised ? 0.21 : 0.143;
    s.sweep([[tip - 0.015, h, toe, 0.042, 0.043], [tip + l * 0.27, h + l * 0.085, toe, 0.04, 0.047],
      [tip + l * 0.63, h, toe, 0.035, 0.037], [tip + l * 0.911, h * 0.52, toe, 0.022, 0.02],
      [tip + l, raised ? 0.04 : 0.009, toe, 0, 0]], foot, claw, 10);
  }
}

// Solve the thigh and shin in the sagittal plane after placing the heel.
// Joint rotations are relative to the sculpted rest pose, not straight limbs.
function leg(hipF, hipH, footF, footH, tilt) {
  const hockF = footF - 0.47 * sin(tilt), hockH = footH + 0.47 * cos(tilt);
  const dx = hockF - hipF, dy = hipH - hockH, distance = Math.max(0.15, Math.hypot(dx, dy));
  const angle = Math.atan2(dx, dy) + Math.acos(clamp((distance ** 2 + 0.77 ** 2 - 0.83 ** 2) / (1.54 * distance), -1, 1));
  const kneeF = hipF + 0.77 * sin(angle), kneeH = hipH - 0.77 * cos(angle);
  const bend = Math.atan2(hockF - kneeF, kneeH - hockH);
  return { kneeF, kneeH, hockF, hockH, angle, bend, tilt };
}
const rest = leg(0, 1.55, 0.045, 0.108, 0.55);

export function createRaptor(variant = 0) {
  const id = Math.abs(variant | 0) % colours.length;
  if (!forms.has(id)) {
    const s = new Sculpt(), colors = colours[id].map(pigment);
    const body = torso(s, ...colors);
    head(s, body.skull, ...colors);
    for (const d of [-1, 1]) limbs(s, body, d, ...colors);
    forms.set(id, { ...s.finish(), users: 0 });
  }
  const form = forms.get(id);
  form.users++;
  const root = new THREE.Group(), bones = {}, list = [];
  material ||= hideMaterial();
  const mesh = new THREE.SkinnedMesh(form.geometry, material);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.25, 0), 4.2);
  root.add(mesh);
  for (const { name, parent, point } of form.joints) {
    const bone = new THREE.Bone();
    bone.name = name;
    bone.position.copy(point);
    if (parent !== null) bone.position.sub(form.joints[parent].point);
    (list[parent] || mesh).add(bone);
    bones[name] = bone;
    list.push(bone);
  }
  mesh.bind(new THREE.Skeleton(list));
  rigs.set(root, { bones, mesh, id, last: 0, cycle: 0, phase: variant * 2.39 });
  animateRaptor(root, { time: 0 });
  return root;
}

export function disposeRaptor(root) {
  const rig = rigs.get(root);
  if (!rig) return;
  const form = forms.get(rig.id);
  rig.mesh.skeleton.dispose();
  rigs.delete(root);
  root.removeFromParent();
  if (--form.users === 0) {
    form.geometry.dispose();
    forms.delete(rig.id);
  }
  if (!forms.size) {
    material.map.dispose();
    material.dispose();
    material = null;
  }
}

export function animateRaptor(root, { time, speed = 0, attack = 0, hurt = 0, dead = 0, turn = 0 }) {
  const rig = rigs.get(root);
  if (!rig) return 0;
  const { bones: b, phase } = rig;
  const pace = clamp(speed, 0, 9), run = pace / 8, moving = smoothstep(pace, 0, 1.6);
  const hz = Math.min(pace * 0.59, 1.18 + (pace - 2) * 0.17);
  // Each half-cycle starts with a foot plant. Surface effects use the same
  // clock so they stay aligned as the gait changes or frames are skipped.
  const next = rig.cycle + Math.max(0, time - rig.last) * hz;
  const planted = Math.floor(next * 2) > Math.floor(rig.cycle * 2);
  rig.cycle = next % 1;
  rig.last = time;
  const step = rig.cycle * TAU, sway = sin(step) * moving;
  const breath = sin(time * 3.56 + phase), look = sin(time * 1.74 + phase);
  const fall = smoothstep(dead, 0, 0.87), alive = 1 - fall;
  const bend = clamp(turn, -3, 3) * alive;
  const strike = smoothstep(attack, 0.19, 0.59) * (1 - smoothstep(attack, 0.63, 0.95)) * alive;
  const rear = sin(PI * smoothstep(attack, 0, 0.39)) * alive;
  const opening = smoothstep(attack, 0, 0.25) * (1 - smoothstep(attack, 0.45, 0.6));
  const close = smoothstep(attack, 0.49, 0.6) * (1 - smoothstep(attack, 0.65, 0.9));
  const hipF = (0.34 * strike - 0.112 * rear - hurt * 0.055) * alive;
  const hipH = 1.55 + 0.036 * cos(2 * step) * moving - 0.07 * run - 0.14 * strike - hurt * 0.045;
  // Roll around the grounded outside foot, then let the weight settle on
  // the haunch and fold the neck and tail down along the floor.
  const roll = fall * PI / 2;
  const height = hipH * cos(roll) + 0.489 * sin(roll) + 0.074 * fall ** 5;
  b.hip.position.set((0.014 * look + 0.037 * sway) * alive, height, -hipF);
  b.hip.rotation.z = roll;
  b.chest.rotation.x = (0.02 * breath - 0.04 * run - 0.11 * strike + 0.065 * rear + hurt * 0.06) * alive;
  b.chest.rotation.y = (-0.048 * sway + 0.043 * bend) * alive;
  b.neck.rotation.x = (0.029 * look - 0.06 * run - 0.335 * strike + 0.13 * rear + hurt * 0.15) * alive - 0.38 * fall;
  b.neck.rotation.y = ((1 - moving) * 0.104 * look + 0.063 * bend) * alive + 0.344 * fall;
  b.skull.rotation.x = (0.18 * strike + 0.055 * rear - 0.024 * breath + hurt * 0.18) * alive;
  b.skull.rotation.y = (0.054 * sway + 0.045 * sin(time * 2.56 + phase)) * alive - 0.113 * fall;
  b.skull.rotation.z = 0.04 * look * alive + 0.14 * hurt;
  b.jaw.rotation.x = -lerp((0.143 + 0.044 * breath + 0.14 * run + 0.57 * opening + hurt * 0.09) * (1 - close), 0.21, fall);

  for (let i = 0; i < 5; i++) {
    const bone = b['tail' + i];
    bone.rotation.y = (0.066 * sin(time * 2.5 + phase - 0.6 * i)
      + 0.081 * sin(step - 0.58 * i) * moving - 0.079 * bend) * alive + tailDrop[i] * fall;
    bone.rotation.x = (0.035 * sin(time * 3.6 - 0.68 * i) - 0.035 * run - 0.068 * strike) * alive + 0.049 * fall;
  }

  // During stance the foot travels backward at world speed. A cubic return
  // keeps that velocity at both ends of swing, then clears the toes.
  for (const d of [-1, 1]) {
    const t = (rig.cycle + (d === 1 ? 0.5 : 0)) % 1;
    const stance = 0.559 - 0.201 * run, swing = clamp((t - stance) / (1 - stance), 0, 1);
    const length = hz ? pace / hz : 0;
    const travel = length * (stance * 0.5 - t + smoothstep(swing, 0, 1)) * moving * alive;
    const lift = sin(PI * swing) * moving * alive;
    const footF = 0.045 + travel + d * (1 - moving) * 0.145;
    const footH = 0.108 + (0.15 + 0.197 * run) * lift;
    const tilt = 0.55 + 0.235 * travel + 0.332 * lift;
    const pos = leg(hipF, hipH, footF, footH, tilt);
    const thigh = pos.angle - rest.angle, shin = pos.bend - rest.bend, heel = pos.tilt - rest.tilt;
    b['thigh' + d].rotation.x = lerp(thigh, 0.36 + 0.26 * d, fall);
    b['shin' + d].rotation.x = lerp(shin - thigh, -0.39 - 0.24 * d, fall);
    b['ankle' + d].rotation.x = lerp(heel - shin, 0.18, fall);
    b['foot' + d].rotation.x = lerp(-heel - 0.38 * lift * cos(PI * swing), -0.41, fall);
    b['arm' + d].rotation.x = (d * 0.341 * sway + 0.071 * breath + strike * 0.89) * alive - fall * 0.28;
    b['arm' + d].rotation.z = d * (0.086 * moving + 0.27 * rear) * alive - 0.1 * fall;
    b['wrist' + d].rotation.x = (0.088 * look - d * 0.142 * sway - 0.31 * strike) * alive;
  }
  return planted && !dead ? (rig.cycle < 0.5 ? -1 : 1) : 0;
}
