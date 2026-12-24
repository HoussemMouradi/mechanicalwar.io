import * as THREE from 'three';
import { applyFinish } from './finishes.js';
import { boxGeo, planeGeo, trs } from './geometry.js';

// The stepped roof and the gameplay volume share these dimensions.
export const HALL = { x: 27, z: 13, top: 6.6 };

function glazing() {
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const ctx = c.getContext('2d');
  const sky = ctx.createLinearGradient(0, 0, 0, c.height);
  sky.addColorStop(0, '#5093c4');
  sky.addColorStop(0.65, '#aff0ff');
  sky.addColorStop(1, '#fff0d0');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.scale(c.width / 512, c.height / 256);
  for (let i = 0; i < 80; i++) {
    const x = 225 + 213 * Math.sin(i * 43), y = 116 + 38 * Math.sin(0.011 * x) + 32 * Math.cos(i * 3);
    const g = ctx.createRadialGradient(x, y, 0, x, y, 60);
    g.addColorStop(0, '#ffffff58'); g.addColorStop(1, '#ffffff00');
    ctx.fillStyle = g; ctx.fillRect(x - 60, y - 60, 120, 120);
  }
  const map = applyFinish(new THREE.CanvasTexture(c), 'sky');
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map, color: new THREE.Color(1.68, 1.74, 1.88) });
}

export function buildAtrium(batch, M, ceiling, quality) {
  const { top, x: X, z: Z } = HALL;
  const sky = glazing();
  const girder = new THREE.MeshStandardMaterial({ color: 0x384556, metalness: 0.58, roughness: 0.36 });
  const enamel = new THREE.MeshStandardMaterial({ color: 0xdee0d9, roughness: 0.46 });
  const amber = new THREE.MeshStandardMaterial({ color: 0xf39114, emissive: 0xff5800, emissiveIntensity: 0.28 });
  const strip = new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 3.6, 1.65) });
  const beam = (mat, x, y, z, w, h, d, cast = true, rx = 0) =>
    batch.add(boxGeo(w, h, d, mat.userData.meters), mat, trs(x, y, z, rx), { cast });
  const soffit = (x, z, w, d) => batch.add(planeGeo(w, d, 1.2), ceiling, trs(x, 3.4, z, Math.PI / 2));
  for (const s of [-1, 1]) {
    soffit(s * 33.5, 0, 13, 56);
    soffit(0, s * 20.5, 54, 15);
    beam(M.concrete, s * X, 5, 0, 0.24, 3.2, 26);
    beam(M.concrete, 0, 5, s * Z, 54, 3.2, 0.24);
    for (const y of [3.42, 5.94]) {
      beam(girder, s * 26.82, y, 0, 0.34, 0.21, 26);
      beam(girder, 0, y, s * 12.82, 54, 0.21, 0.34);
      beam(strip, 0, y + 0.12, s * 12.64, 54, 0.026, 0.05, false);
    }
    for (let x = -26.7; x <= 26.71; x += 0.3) {
      beam(M.wood, x, 4.68, s * 12.77, 0.11, 2.32, 0.25, false);
    }
    // Louvred service spine with suspended perimeter lighting.
    for (const z of [4.1, 11.6]) {
      beam(girder, 0, 5.87, s * z, 54, 0.28, 0.38);
      beam(M.metal, 0, 5.71, s * z, 54, 0.05, 0.52, false);
      beam(strip, 0, 5.675, s * z, 54, 0.022, 0.08, false);
    }
    for (let i = -4; i <= 4; i++) {
      const x = i * 6;
      beam(girder, x, 4.63, s * 12.49, 0.32, 2.66, 0.41);
      beam(amber, x, 4.63, s * 12.275, 0.12, 1.83, 0.022, false);
      beam(girder, x, 3.72, s * 7.9, 4.35, 0.14, 0.33, false);
      beam(M.lightPanel, x, 3.645, s * 7.9, 4.27, 0.015, 0.24, false);
      for (const dx of [-1.88, 1.88]) beam(girder, x + dx, 5.16, s * 7.9, 0.018, 2.8, 0.018, false);
    }
  }

  for (let x = -27; x <= 27; x += 6) {
    for (const y of [5.06, 5.97]) beam(girder, x, y, 0, 0.21, 0.18, 26);
    for (let i = 0; i < 16; i++) {
      const z = -13 + (i + 0.5) * 1.625;
      beam(girder, x, 5.52, z, 0.122, 0.108, 1.85, true, (i % 2 ? 1 : -1) * 0.502);
      if (quality.shadows) beam(M.metal, x, 5.065, z - 0.8, 0.242, 0.24, 0.24, false);
    }
    if (x === X) break;
    for (const z of [-8, 0, 8]) {
      // A single continuous cloud field spans all 27 sections of glazing.
      const pane = planeGeo(6, 6);
      const uv = pane.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, (x + X + uv.getX(i) * 6) / (2 * X), (z + Z - 3 + uv.getY(i) * 6) / (2 * Z));
      }
      batch.add(pane, sky, trs(x + 3, top, z, Math.PI / 2), { cast: false });
      for (let i = 0; i < 3; i++) {
        beam(enamel, x + i * 2, 6.44, z, i ? 0.075 : 0.42, 0.27, 6.05);
        beam(enamel, x + 3, 6.48, z - 3 + i * 2, 6, 0.115, 0.075);
      }
    }
  }
  for (const z of [-12, -4, 4, 12]) {
    beam(girder, 0, 6.38, z, 54, 0.42, 2);
    for (let i = -4; i <= 4; i++) beam(M.wood, 0, 6.11, z + i * 0.22, 54, 0.21, 0.10, false);
  }
  // The axis of the office is visible across the entire floor.
  for (const s of [-1, 1]) {
    beam(girder, 0, 3.86, s * 2.35, 54, 0.135, 0.23, false);
    for (let i = -4; i <= 4; i++) {
      beam(M.lightPanel, i * 6, 3.788, s * 2.35, 5.77, 0.017, 0.12, false);
      for (const dx of [-2.4, 2.4]) beam(M.frame, i * 6 + dx, 5.18, s * 2.35, 0.016, 2.6, 0.016, false);
    }
  }
  for (const [x, z] of [[-12, 0], [12, 0], [-24, -8], [24, 8]]) {
    beam(M.concrete, x, 4.97, z, 0.8, 3.21, 0.8);
    beam(girder, x, 5.94, z, 1.08, 0.32, 1.08);
    beam(amber, x, 3.63, z, 0.83, 0.115, 0.83);
  }
}


// Project the actual roof grid onto honed stone. Analytic filtering widens
// distant mullions without a second camera or screen-space edge dropouts.
export function polishAisle(material) {
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 vFloor;\n' + shader.vertexShader.replace(
      '#include <project_vertex>', '#include <project_vertex>\n vFloor = (modelMatrix * vec4(transformed, 1.)).xyz;');
    shader.fragmentShader = 'varying vec3 vFloor;\n' + shader.fragmentShader.replace(
      '#include <opaque_fragment>', `
        vec3 viewRay = normalize(vFloor - cameraPosition);
        vec3 nFloor = inverseTransformDirection(normal, viewMatrix);
        vec3 rFloor = reflect(viewRay, normalize(mix(vec3(0.,1.,0.), nFloor, 0.22)));
        vec2 roof = vFloor.xz + rFloor.xz * (6.6 / max(0.06, rFloor.y));
        float blur = 0.22 + 0.02 * length(roof - vFloor.xz);
        float bounds = (1. - smoothstep(25., 27., abs(roof.x))) * (1. - smoothstep(11., 13., abs(roof.y)));
        float panel = 1. - smoothstep(3. - blur, 3. + blur, abs(mod(roof.y + 4., 8.) - 4.));
        float rib = smoothstep(0., blur + .13, abs(mod(roof.x, 6.) - 3.));
        float glancing = pow(1. - abs(viewRay.y), 2.);
        vec2 lights = vFloor.xz + rFloor.xz * (3.8 / max(0.06, rFloor.y));
        float strip = 1. - smoothstep(0., blur * 0.75, abs(abs(lights.y) - 2.35));
        float grid = smoothstep(0., blur * .65, abs(mod(roof.x, 2.) - 1.));
        float shine = bounds * panel * (0.18 + 0.82 * rib) * (.54 + grid * .46) * (0.065 + glancing * 0.26);
        outgoingLight += vec3(.79,.91,1.) * shine + vec3(1.,.83,.56) * strip * 0.14 * (1. - smoothstep(24., 27., abs(lights.x)));
        #include <opaque_fragment>`);
  };
}

// A daylight estimate for the separately rendered first-person scene. Match
// roof mullion spacing and the oblique sun vector in the world shadow map.
export function sunlight(pos) {
  const x = pos.x + (HALL.top - pos.y) * 46 / 52;
  const z = pos.z + (HALL.top - pos.y) * 33 / 52;
  const { smoothstep } = THREE.MathUtils;
  return (1 - smoothstep(Math.abs(x), 26.4, 27)) * (1 - smoothstep(Math.abs(z), 10.74, 11.36))
    * smoothstep(Math.abs((x + 30) % 6 - 3), 0.09, 0.51)
    * (1 - smoothstep(Math.abs((z + 20) % 8 - 4), 2.7, 3.1));
}

// Long hanging planters break up the acoustic slats. A folded strip gives
// each leaf a distinct tip, central rib and translucent-looking lighter side.
export function hangingGarden(batch, M) {
  const lime = new THREE.MeshStandardMaterial({ color: 0x94b348, roughness: 0.58, side: THREE.DoubleSide });
  const green = new THREE.MeshStandardMaterial({ color: 0x4c8638, roughness: 0.72, side: THREE.DoubleSide });
  const moss = [M.leafDark, green, M.leaf, lime];
  const shapes = Array.from({ length: 5 }, (_, i) => {
    const geo = new THREE.PlaneGeometry(1, 1, 2, 4), p = geo.attributes.position;
    for (let j = 0; j < p.count; j++) {
      const t = p.getY(j) + 0.5, u = p.getX(j) * 2;
      const radius = Math.pow(Math.sin(t * Math.PI), 0.74) * (0.045 + 0.009 * i);
      p.setXYZ(j, u * radius, t * (0.24 + i * 0.054) + Math.sin(t * Math.PI) * 0.11, t * t * 0.25 - radius * Math.abs(u) * 0.46);
    }
    geo.computeVertexNormals();
    return geo;
  });
  for (const sign of [-1, 1]) for (const cx of [-21, -9, 9, 21]) {
    const cz = sign * 12.21;
    batch.add(boxGeo(4.7, 0.29, 0.47), M.frame, trs(cx, 3.94, cz), { cast: false });
    batch.add(boxGeo(4.6, 0.027, 0.05), M.lightPanel, trs(cx, 3.82, cz - sign * 0.23), { cast: false });
    for (let i = 0; i < 136; i++) {
      const a = i * 2.399 + sign + cx;
      const x = cx + (i % 34 - 16.5) * 0.134;
      const y = 4.04 + Math.sin(i * 5.34) * 0.06;
      batch.add(shapes[i % 5], moss[i % 4], trs(x, y, cz - sign * 0.13, Math.sin(a) * 0.55, a, Math.cos(a) * 0.43), { cast: false });
      if (i % 5 === 0) batch.add(shapes[i % 4], moss[(i + 1) % 3],
        trs(x, y, cz - sign * 0.27, sign * 0.24, a, Math.PI + Math.cos(a) * 0.29), { cast: false });
    }
  }
}
