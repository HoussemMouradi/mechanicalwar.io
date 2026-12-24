import * as THREE from 'three';
import { beveledBoxGeo, boxGeo, planeGeo } from './geometry.js';

// Small shared painted surfaces for the workstations. The UVs on the disc
// stay Cartesian, so the lettering and concentric foil rings rotate together.
const finishes = new Map();
function paint(name, size, draw, params) {
  if (!finishes.has(name)) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    draw(canvas.getContext('2d'), size);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    finishes.set(name, new THREE.MeshStandardMaterial({ map, ...params }));
  }
  return finishes.get(name);
}

export function leafFinish(lime) {
  return paint('frond' + lime, 256, (c, n) => {
    const base = c.createLinearGradient(0, 0, n, 0);
    for (const [t, color] of [[0, '#9eae51'], [0.08, '#649244'], [0.48, '#336934'],
      [0.5, '#a0bf65'], [0.52, '#457438'], [0.97, '#73963d'], [1, '#b9c661']]) base.addColorStop(t, color);
    c.fillStyle = base; c.fillRect(0, 0, n, n);
    for (let i = 0; i < 36; i++) for (const side of [-1, 1]) {
      const y = 12 + i * 7.7;
      c.strokeStyle = i % 2 ? '#f5f69a55' : '#12291244';
      c.beginPath(); c.moveTo(128, y); c.quadraticCurveTo(128 + side * 81, y - 15, 128 + side * 136, y - 51); c.stroke();
    }
    const shade = c.createLinearGradient(0, 0, 0, n);
    shade.addColorStop(0.13, '#19362500'); shade.addColorStop(1, '#072922dc');
    c.fillStyle = shade; c.fillRect(0, 0, n, n);
  }, { color: lime ? 0xf2fcbd : 0xb9e8c1, side: THREE.DoubleSide, roughness: 0.53 });
}

export function compactDisc(g, M, part) {
  const foil = paint('overdrive', 512, c => {
    c.translate(256, 256);
    const rainbow = c.createConicGradient(-0.2, 0, 0);
    const colors = ['#d4fcff', '#958cfd', '#f798e8', '#ffec9c', '#9cffe0', '#bccffc', '#ecfbff'];
    for (let i = 0; i <= 18; i++) rainbow.addColorStop(i / 18, colors[i % 6]);
    c.fillStyle = rainbow; c.fillRect(-256, -256, 512, 512);
    for (let i = 52; i < 254; i += 2) {
      c.beginPath(); c.arc(0, 0, i, 0, 2 * Math.PI);
      c.strokeStyle = i % 10 ? '#ffffff31' : '#18295655'; c.stroke();
    }
    c.fillStyle = '#141f39';
    c.beginPath(); c.arc(0, 0, 233, Math.PI * 0.96, Math.PI * 2.04); c.fill();
    c.fillRect(-232, 21, 464, 7);
    c.fillStyle = '#ffae29'; c.font = 'italic 1000 91px Arial'; c.textAlign = 'center';
    c.fillText('206+', 0, -89);
    c.font = '900 23px Arial'; c.fillStyle = '#ffffff'; c.fillText('O V E R D R I V E', 0, -54);
    c.fillStyle = '#162437'; c.font = 'bold 22px monospace'; c.fillText('MW / VOL. 07', 0, 128);
    for (let i = 0; i < 43; i++) c.fillRect(-74 + 3.5 * i, 147, i % 3 + 0.65, 26);
  }, { metalness: 0.32, roughness: 0.22, side: THREE.DoubleSide, emissive: 0x121628 });
  const face = new THREE.RingGeometry(0.013, 0.067, 64);
  part(g, face, foil, 0, 0.0016, 0, -Math.PI / 2);
  part(g, new THREE.RingGeometry(0.008, 0.014, 48), M.chrome, 0, 0.00165, 0, -Math.PI / 2);
  part(g, new THREE.TorusGeometry(0.0664, 0.0017, 5, 48), M.chrome, 0, 0, 0, Math.PI / 2);
  part(g, new THREE.RingGeometry(0.008, 0.067, 48), M.metal, 0, -0.0016, 0, Math.PI / 2);
}

// The origin is at mid-height and +Z is the seated side. All integrated
// parts share a transform, including the task light and its pool of light.
export function workstation(g, M, variant, part) {
  const accent = variant ? M.blueTrim : M.orangeTrim;
  const front = variant ? M.logoDjb : M.logoAuto;
  const wood = variant ? M.darkWood : M.wood;
  const block = (mat, w, h, d, x, y, z, bevel = 0, rz = 0) => {
    const geo = bevel ? beveledBoxGeo(w, h, d, bevel, mat.userData.meters) : boxGeo(w, h, d, mat.userData.meters);
    part(g, geo, mat, x, y - 0.375, z, 0, 0, rz);
  };
  const wire = (mat, path, r) => part(g, new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(path.map(([x, y, z]) => new THREE.Vector3(x, y - 0.375, z))), 14, r, 5), mat);
  block(wood, 1.59, 0.047, 0.794, 0, 0.7265, 0, 0.01);
  block(M.frame, 1.57, 0.024, 0.762, 0, 0.694, 0, 0.005);
  block(accent, 1.56, 0.006, 0.007, 0, 0.694, 0.382);
  block(M.frame, 1.48, 0.123, 0.064, 0, 0.61, -0.324);
  for (const s of [-1, 1]) {
    const x = s * 0.739;
    block(M.frame, 0.073, 0.042, 0.714, x, 0.046, 0, 0.009);
    block(M.frame, 0.074, 0.048, 0.715, x, 0.661, 0, 0.008);
    for (const z of [-0.243, 0.243]) {
      block(M.frame, 0.05, 0.595, 0.067, x, 0.353, z, 0.006);
      block(M.metal, 0.056, 0.187, 0.072, x, 0.16, z, 0.004);
      block(M.blackPlastic, 0.063, 0.028, 0.073, x, 0.014, z, 0.004);
    }
    block(accent, 0.026, 0.145, 0.004, x, 0.534, 0.277);
  }
  // Drawer pedestal, feet, recessed fronts and steel pulls.
  block(M.frame, 0.312, 0.542, 0.55, -0.532, 0.333, -0.002, 0.011);
  block(M.blackPlastic, 0.272, 0.063, 0.47, -0.532, 0.032, 0);
  for (let j = 0; j < 3; j++) {
    const y = 0.158 + j * 0.175;
    block(variant ? M.frame : M.greyPlastic, 0.303, 0.165, 0.019, -0.532, y, 0.281, 0.005);
    block(M.blackPlastic, 0.118, 0.023, 0.023, -0.531, y + 0.038, 0.3, 0.004);
    block(M.metal, 0.111, 0.009, 0.004, -0.531, y + 0.043, 0.312);
    block(accent, 0.022, 0.007, 0.003, -0.417, y + 0.041, 0.292);
  }
  block(M.blackPlastic, 0.224, 0.474, 0.465, 0.545, 0.254, 0.041, 0.012);
  block(M.frame, 0.197, 0.022, 0.379, 0.545, 0.011, 0.04);
  part(g, planeGeo(0.193, 0.43), M.vent, 0.545, -0.121, 0.275);
  block(accent, 0.005, 0.412, 0.007, 0.45, 0.253, 0.279);
  block(M.lightPanel, 0.021, 0.005, 0.006, 0.619, 0.454, 0.279);
  part(g, planeGeo(0.107, 0.02675), front, 0.55, -0.267, 0.278);
  block(M.leather, 0.768, 0.007, 0.364, 0.061, 0.7535, 0.184, 0.003);
  block(accent, 0.755, 0.001, 0.004, 0.061, 0.757, 0.357);
  part(g, new THREE.SphereGeometry(1, 16, 10), M.blackPlastic, 0.329, 0.387, 0.184, 0, 0.16).scale.set(0.039, 0.027, 0.061);
  block(accent, 0.005, 0.003, 0.021, 0.326, 0.788, 0.163);
  wire(M.blackPlastic, [[0.32, 0.766, 0.14], [0.359, 0.758, -0.036], [0.182, 0.756, -0.119], [0.103, 0.76, -0.252]], 0.003);
  part(g, planeGeo(0.234, 0.291), M.whitePlastic, 0.575, 0.376, 0.178, -Math.PI / 2, 0, 0.14);
  part(g, planeGeo(0.272, 0.204), M.blueprint, 0.58, 0.377, 0.184, -Math.PI / 2, 0, -0.255);
  // Articulated lamp with a shaded bulb, hinge pins and a warm bounce decal.
  part(g, new THREE.CylinderGeometry(0.064, 0.073, 0.021, 20), M.frame, -0.687, 0.386, -0.084);
  const links = [[-0.684, 0.762], [-0.741, 1.072], [-0.486, 1.251]];
  for (let i = 0; i < links.length; i++) {
    const [x, y] = links[i];
    part(g, new THREE.CylinderGeometry(0.02, 0.02, 0.046, 12), M.metal, x, y - 0.375, -0.084, Math.PI / 2);
    if (!i) continue;
    const [a, b] = links[i - 1];
    for (const d of [-0.012, 0.012]) block(M.frame, 0.012, Math.hypot(x - a, y - b), 0.009,
      (a + x) / 2, (b + y) / 2, d - 0.084, 0.002, Math.atan2(a - x, y - b));
  }
  part(g, new THREE.CylinderGeometry(0.036, 0.083, 0.084, 24), accent, -0.463, 0.839, -0.084, 0, 0, 0.52);
  part(g, new THREE.CylinderGeometry(0.079, 0.079, 0.006, 24), M.lightPanel, -0.441, 0.801, -0.084, 0, 0, 0.52);
  const glow = paint('pool', 128, c => {
    const gradient = c.createRadialGradient(64, 64, 1, 64, 64, 64);
    gradient.addColorStop(0, '#ffd89c9e'); gradient.addColorStop(1, '#ffbb6200');
    c.fillStyle = gradient; c.fillRect(0, 0, 128, 128);
  }, { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, roughness: 1 });
  part(g, planeGeo(0.89, 0.6), glow, -0.296, 0.383, 0.058, -Math.PI / 2);
}

// Paint the room graphics at source resolution so the small lettering
// remains readable at close range and mipmaps naturally across the hall.
function roomPanel(kind) {
  return paint(kind, 1024, (c, n) => {
    c.scale(1, 2);
    const cafe = kind === 'coffee', club = kind === 'club', data = kind === 'data';
    const color = cafe ? '#ffa742' : data ? '#61ded9' : club ? '#55a7ff' : '#f57f3d';
    c.fillStyle = cafe ? '#173433' : '#101f32'; c.fillRect(0, 0, n, n / 2);
    c.fillStyle = color; c.fillRect(0, 0, n, 9);
    c.font = 'bold 22px monospace'; c.fillText('M W    /    O F F I C E      +      0' + (cafe ? 4 : data ? 6 : club ? 2 : 1), 49, 67);
    c.fillStyle = '#fff6db'; c.font = 'italic 1000 88px Arial';
    c.fillText(cafe ? 'PIT STOP' : data ? 'SERVER 06' : club ? 'DJB CLUB' : 'DESIGN LAB', 43, 171);
    c.strokeStyle = color; c.lineWidth = 2;
    c.beginPath(); c.moveTo(48, 202); c.lineTo(605, 202); c.stroke();
    if (cafe) {
      for (const [j, name] of ['Espresso', 'Cappuccino', 'Iced latte', 'Double boost'].entries()) {
        const y = 257 + j * 63;
        c.fillStyle = '#e3eadc'; c.font = 'bold 35px Arial'; c.fillText(name, 49, y);
        c.fillStyle = color; c.font = 'bold 26px monospace'; c.fillText(['2.00', '3.50', '4.00', '6.50'][j], 485, y);
      }
      c.lineWidth = 13;
      c.beginPath(); c.arc(891, 276, 54, -1.6, 1.6); c.stroke();
      c.fillStyle = '#fff6db'; c.beginPath(); c.moveTo(691, 222); c.lineTo(900, 222);
      c.arcTo(900, 369, 840, 369, 60); c.arcTo(691, 369, 691, 309, 60); c.fill();
      c.fillStyle = color; c.fillRect(652, 386, 289, 13);
      for (let i = 0; i < 3; i++) {
        const x = 746 + i * 44;
        c.beginPath(); c.moveTo(x, 190); c.bezierCurveTo(x + 33, 150, x - 33, 146, x, 94); c.stroke();
      }
    } else {
      c.font = 'bold 32px monospace';
      c.fillText(data ? 'Compute  /  Storage' : club ? 'Table tennis  /  Lounge' : 'Automotive  /  Research', 50, 261);
      c.fillStyle = color;
      for (let j = 0; j < 42; j++) c.fillRect(50 + j * 12, 405 - Math.sin(j * 0.3) * 29, 7, 42 + Math.sin(j * 0.3) * 29);
      c.save(); c.translate(793, 258); c.rotate(-0.4);
      for (let i = 0; i < 40; i++) {
        c.rotate(Math.PI / 20);
        c.fillStyle = i % 5 ? '#658297' : '#ffffee'; c.fillRect(0, -184, 4, i % 5 ? 13 : 32);
      }
      for (const r of [45, 70, 114, 139, 199]) {
        c.beginPath(); c.arc(0, 0, r, 0, 6.28);
        c.lineWidth = r === 114 ? 18 : 3; c.stroke();
      }
      c.restore();
    }
  }, { roughness: 0.45, emissive: 0x09131a });
}

export function dressOffice({ M, deco, trim, prop, trs, wallPrint }) {
  const panel = (mat, x, y, z, w, h, angle = 0) => {
    const dx = Math.sin(angle), dz = Math.cos(angle);
    deco(beveledBoxGeo(w + 0.072, h + 0.072, 0.042, 0.014), M.frame, trs(x, y, z, 0, angle), false);
    deco(planeGeo(w, h), mat, trs(x + dx * 0.024, y, z + dz * 0.024, 0, angle), false);
  };
  const amber = new THREE.MeshStandardMaterial({ color: 0xffcd86, emissive: 0xffb05e, emissiveIntensity: 3.2 });
  const ice = new THREE.MeshStandardMaterial({ color: 0xbafaff, emissive: 0x48ceff, emissiveIntensity: 2.7 });
  // Timber and warm pendants under the cafe canopy.
  for (let j = -21; j <= 21; j++) trim(j % 3 ? M.wood : M.darkWood, -14.75 + j * 0.148, 1.69, 15.14, 0.094, 3.24, 0.09);
  panel(roomPanel('coffee'), -14.75, 1.783, 15.222, 3.56, 1.78);
  for (const y of [0.263, 3.082]) for (const dx of [-2.2, 0, 2.2]) {
    trim(amber, -14.75 + dx, y, 15.195, dx ? 1.9 : 2.5, 0.016, 0.016);
  }
  for (const x of [-16.3, -13.7]) {
    trim(M.darkWood, x, 3.325, 21.5, 2.6, 0.13, 1.74);
    for (let j = -6; j <= 6; j++) trim(M.wood, x, 3.234, 21.5 + j * 0.132, 2.6, 0.119, 0.062);
  }
  for (const x of [-16.5, -15, -13.5]) {
    trim(M.blackPlastic, x, 2.804, 21.5, 0.018, 0.75, 0.018);
    deco(new THREE.CylinderGeometry(0.073, 0.255, 0.205, 24), M.frame, trs(x, 2.39, 21.5), false);
    deco(new THREE.CylinderGeometry(0.242, 0.247, 0.02, 24), amber, trs(x, 2.284, 21.5), false);
    for (const z of [20.5, 22.5]) {
      deco(new THREE.TorusGeometry(0.151, 0.012, 8, 24), M.chrome, trs(x, 0.232, z, Math.PI / 2), false);
      deco(new THREE.CylinderGeometry(0.19, 0.15, 0.056, 20), M.darkMetal, trs(x, 0.571, z), false);
    }
  }
  for (let i = 0; i < 5; i++) {
    const x = -17.48 + i * 1.35;
    trim(M.darkWood, x, 0.543, 15.221, 1.27, 0.134, 0.158);
    trim(M.frame, x, 0.484, 15.259, 1.24, 0.032, 0.13);
  }
  for (const x of [-16.58, -13.48]) prop('succulent', x, 0.78, 21.5, 0.3);
  prop('disc', -15.75, 0.78, 21.808, Math.PI);
  // Individual cans, selection strips and collection hatch.
  trim(M.frame, -7, 1.064, 26.611, 0.881, 1.37, 0.047);
  for (let j = 0; j < 5; j++) {
    for (let i = 0; i < 6; i++) {
      const x = -7.34 + 0.117 * i, y = 0.616 + 0.222 * j;
      deco(new THREE.CylinderGeometry(0.048, 0.048, 0.165, 12), [M.red, M.blueTrim, M.orangeTrim, M.leaf][(i + j) % 4], trs(x, y, 26.571), false);
      deco(new THREE.CylinderGeometry(0.0485, 0.0485, 0.034, 12), M.whitePlastic, trs(x, y + 0.009, 26.571), false);
    }
    trim(M.blackPlastic, -7.042, 0.512 + 0.222 * j, 26.565, 0.74, 0.034, 0.135);
    trim(ice, -7.042, 0.487 + 0.222 * j, 26.514, 0.73, 0.007, 0.022);
  }
  trim(M.blackPlastic, -7, 0.244, 26.616, 0.729, 0.157, 0.087);
  trim(M.chrome, -7, 0.325, 26.563, 0.71, 0.022, 0.033);
  trim(ice, -6.618, 1.384, 26.565, 0.063, 0.104, 0.054);
  // Cable ladders and alternating rack status lights in the server suite.
  panel(roomPanel('data'), 14.75, 1.72, 15.148, 3.86, 1.93);
  for (const x of [9.44, 16.74]) {
    for (let j = 0; j < 4; j++) trim(j % 2 ? M.orangeTrim : M.blueTrim, x - 0.244 + j * 0.162, 2.716, 21.5, 0.066, 0.059, 8.19);
    for (const z of [18.2, 21.5, 24.8]) {
      trim(M.frame, x, 2.407, z, 0.44, 0.555, 0.22);
      for (let k = 0; k < 4; k++) for (const s of [-1, 1]) {
        const dx = x - 0.93 + 0.62 * k;
        trim(M.metal, dx - 0.296, 1.044, z + s * 0.504, 0.017, 2.067, 0.022);
        trim(M.blackPlastic, dx + 0.222, 1.141, z + s * 0.526, 0.022, 0.312, 0.036);
        for (let n = 0; n < 4; n++) trim(n === k ? amber : ice, dx - 0.213 + n * 0.043, 1.927, z + s * 0.511, 0.024, 0.011, 0.018);
      }
    }
  }
  // Wayfinding and repeating pin lights across both sides of the atrium.
  for (const s of [-1, 1]) {
    const x = s * 14.75, accent = s < 0 ? M.orangeTrim : M.blueTrim;
    for (const dx of [-2.365, 0, 2.365]) {
      const w = dx ? 2.23 : 2.5;
      trim(M.accentWall, x + dx, 1.664, 14.853, w, 3.127, 0.081);
      trim(s < 0 ? amber : ice, x + dx, 2.939, 14.711, w, 0.024, 0.034);
      trim(accent, x + dx, 0.266, 14.712, w, 0.042, 0.044);
    }
    for (let j = -18; j <= 18; j++) trim(M.frame, x + 0.18 * j, 1.7, 14.77, 0.066, 3.014, 0.11);
    panel(roomPanel(s < 0 ? 'coffee' : 'data'), x, 1.774, 14.669, 3.42, 1.71, Math.PI);
    for (const z of [-23, 23]) {
      wallPrint(roomPanel(s < 0 ? 'lab' : 'club'), s * 39.775, 2.144, z, 3.274, 1.637, -s, M.frame);
    }
    for (let j = -4; j <= 4; j++) {
      const x = j * 6;
      for (const d of [-1.4, 1.4]) {
        const z = s * 12.421;
        deco(new THREE.CylinderGeometry(0.076, 0.076, 0.204, 12), M.frame, trs(x + d, 5.644, z), false);
        deco(new THREE.CylinderGeometry(0.061, 0.061, 0.021, 12), amber, trs(x + d, 5.543, z), false);
        trim(M.frame, x + d, 5.711, z + s * 0.157, 0.038, 0.033, 0.34);
      }
    }
    for (let j = 0; j < 5; j++) {
      const x = s * (2.96 + 0.445 * j);
      trim(M.greyPlastic, x, 0.478, 27.786, 0.418, 0.877, 0.096);
      trim(accent, x, 0.867, 27.722, 0.345, 0.043, 0.055);
      trim(M.darkMetal, x, 0.733, 27.712, 0.124, 0.035, 0.055);
    }
    // Light strips, glass safety markings and conference equipment.
    for (const dz of [-1, 1]) {
      const z = -15 + 0.052 * dz;
      for (let i = -10; i <= 10; i++) deco(planeGeo(0.124, 0.047), i % 4 ? M.whitePlastic : accent,
        trs(s * 15 + i * 0.359, 1.241, z, 0, dz === 1 ? 0 : Math.PI), false);
    }
    trim(M.frame, -15 + s * 2.5, 0.785, -21.5, 1.42, 0.02, 0.135);
    for (let i = -3; i <= 3; i++) trim(M.metal, -15 + s * 2.5 + i * 0.184, 0.796, -21.5, 0.134, 0.005, 0.097);
    const z = 12 + s * 0.738;
    trim(M.whitePlastic, 34, 0.761, z, 2.74, 0.003, 0.024);
    trim(M.whitePlastic, 34 + s * 1.345, 0.761, 12, 0.024, 0.003, 1.484);
    trim(M.chrome, 34, 0.834, 12 + s * 0.796, 0.027, 0.184, 0.028);
    if (s > 0) for (let j = -2; j <= 2; j++) {
      deco(beveledBoxGeo(0.711, 0.105, 0.563, 0.046), j % 2 ? M.fabricBlue : M.fabric,
        trs(39.15, 0.453, 4.5 + j * 0.588));
    }
  }
}
