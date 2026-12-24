import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// One half-circumference of enamel. Both sides carry the same hazard stencil.
function enamel() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const paint = ctx.createLinearGradient(0, 0, 0, 512);
  paint.addColorStop(0, '#8d1916');
  paint.addColorStop(0.22, '#e73120');
  paint.addColorStop(0.72, '#bf1d15');
  paint.addColorStop(1, '#611914');
  ctx.fillStyle = paint;
  ctx.fillRect(0, 0, 512, 512);
  for (const y of [128, 380]) {
    ctx.fillStyle = '#271f1b';
    ctx.fillRect(0, y, 512, 28);
    ctx.fillStyle = '#ffb524';
    for (let x = -32; x < 512; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 32, y);
      ctx.lineTo(x + 60, y + 28);
      ctx.lineTo(x + 28, y + 28);
      ctx.fill();
    }
  }

  ctx.save();
  ctx.translate(256, 237);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = '#f6ecd7';
  ctx.fillRect(-49, -49, 98, 98);
  ctx.strokeStyle = '#25221e';
  ctx.lineWidth = 3;
  ctx.strokeRect(-45, -45, 90, 90);
  ctx.restore();
  ctx.fillStyle = '#25221e';
  ctx.beginPath();
  ctx.moveTo(255, 195);
  ctx.bezierCurveTo(267, 203, 260, 224, 274, 228);
  ctx.lineTo(273, 215);
  ctx.bezierCurveTo(308, 265, 211, 272, 235, 221);
  ctx.lineTo(243, 230);
  ctx.bezierCurveTo(240, 215, 260, 211, 255, 195);
  ctx.fill();
  ctx.fillRect(227, 262, 58, 4);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff2d7';
  ctx.font = '900 44px sans-serif';
  ctx.fillText('FUEL', 256, 342);
  ctx.font = 'bold 15px monospace';
  ctx.fillText('FLAMMABLE GAS', 256, 363);
  ctx.font = 'bold 11px monospace';
  ctx.fillText('MW / 04   •   16 BAR', 256, 100);

  // Deterministic chips and scoring around the rolled seams.
  for (let i = 0; i < 2600; i++) {
    const x = 256 + 256 * Math.sin(i * 77.3);
    const y = 256 + 256 * Math.cos(i * 43.7);
    const seam = Math.abs(y - 113) < 7 || Math.abs(y - 425) < 7;
    ctx.fillStyle = i % 3 ? '#260f0b38' : '#fce2c14d';
    ctx.fillRect(x, y, seam ? 7 : 1 + i % 3, 1);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.repeat.x = 2;
  map.offset.x = 0.5;
  map.anisotropy = 4;
  return map;
}

function shell() {
  const profile = [
    [0, 0.06], [0.32, 0.06], [0.406, 0.11], [0.45, 0.17], [0.462, 0.225],
    [0.48, 0.241], [0.48, 0.27], [0.462, 0.286],
    [0.462, 1.138], [0.48, 1.154], [0.48, 1.185], [0.462, 1.201],
    [0.455, 1.27], [0.429, 1.333], [0.375, 1.397], [0.29, 1.45],
    [0.17, 1.48], [0, 1.49],
  ];
  const geometry = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 32);
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < uv.count; i++) uv.setY(i, position.getY(i) / 1.5);
  const map = enamel();
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    map, color: map ? 0xffffff : 0xcf2619, roughness: 0.39, metalness: 0.28,
  }));
}

// Bake the guard, regulator, pressure dial and foot into one draw call.
function hardware() {
  const pieces = [];
  const steel = 0x40454a, brass = 0xc89143, red = 0xb22319, yellow = 0xffb31e;
  function add(geometry, color, x, y, z) {
    geometry.translate(x, y, z);
    const tint = new THREE.Color(color);
    const count = geometry.attributes.position.count;
    const colors = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    for (let i = 0; i < count; i++) colors.setXYZ(i, tint.r, tint.g, tint.b);
    geometry.setAttribute('color', colors);
    pieces.push(geometry);
  }
  add(new THREE.CylinderGeometry(0.394, 0.407, 0.106, 32), steel, 0, 0.053, 0);
  add(new THREE.CylinderGeometry(0.407, 0.412, 0.027, 32), red, 0, 0.028, 0);
  for (const x of [-0.18, 0.18]) for (const z of [-0.18, 0.18]) {
    add(new THREE.BoxGeometry(0.055, 0.33, 0.055).rotateY(Math.PI / 4), red, x, 1.595, z);
  }
  add(new THREE.TorusGeometry(0.255, 0.032, 8, 24).rotateX(Math.PI / 2), red, 0, 1.768, 0);
  add(new THREE.CylinderGeometry(0.093, 0.12, 0.065, 16), steel, 0, 1.51, 0);
  add(new THREE.CylinderGeometry(0.053, 0.053, 0.17, 6), brass, 0, 1.602, 0);
  add(new THREE.CylinderGeometry(0.034, 0.034, 0.16, 12).rotateZ(Math.PI / 2), brass, -0.08, 1.594, 0);
  add(new THREE.CylinderGeometry(0.044, 0.044, 0.038, 6).rotateZ(Math.PI / 2), steel, -0.146, 1.594, 0);
  add(new THREE.TorusGeometry(0.095, 0.014, 5, 16).rotateX(Math.PI / 2), yellow, 0, 1.69, 0);
  for (const angle of [0, Math.PI / 2]) {
    add(new THREE.BoxGeometry(0.18, 0.015, 0.016).rotateY(angle), yellow, 0, 1.69, 0);
  }
  add(new THREE.CylinderGeometry(0.069, 0.069, 0.08, 16).rotateX(Math.PI / 2), steel, 0, 1.605, 0.078);
  add(new THREE.CylinderGeometry(0.057, 0.057, 0.005, 16).rotateX(Math.PI / 2), 0xece8d7, 0, 1.605, 0.12);
  add(new THREE.BoxGeometry(0.007, 0.057, 0.004).rotateZ(-0.71), red, 0.01, 1.617, 0.124);
  const geometry = mergeGeometries(pieces);
  for (const piece of pieces) piece.dispose();
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.34, metalness: 0.56,
  }));
}

let template;
const instances = new Set();

export function buildTank() {
  if (!template) {
    template = new THREE.Group();
    template.add(shell(), hardware());
    for (const part of template.children) part.castShadow = part.receiveShadow = true;
  }
  const root = template.clone();
  instances.add(root);
  return root;
}

export function disposeTank(root) {
  root.removeFromParent();
  if (!instances.delete(root) || instances.size) return;
  for (const part of template.children) {
    part.geometry.dispose();
    part.material.map?.dispose();
    part.material.dispose();
  }
  template = null;
}
