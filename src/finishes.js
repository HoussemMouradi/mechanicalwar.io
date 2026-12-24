import * as THREE from 'three';

// Keep the procedural surface until the local artwork has decoded. Updating
// the existing texture also reaches cached meshes and their material clones.
export function applyFinish(texture, name) {
  const image = new Image();
  image.onload = () => {
    // WebGL2 allocates immutable storage on the first frame.
    const canvas = texture.image;
    const context = canvas.getContext('2d');
    context.resetTransform();
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    texture.needsUpdate = true;
  };
  const url = new URL(`../assets/${name}.webp`, import.meta.url);
  url.search = new URL(import.meta.url).search;
  image.src = url.href;
  return texture;
}

// Repeating cloth for straps, trim and webbing.
const base = document.createElement('canvas');
base.width = base.height = 768;
const ctx = base.getContext('2d');
ctx.fillStyle = '#ccc';
ctx.fillRect(0, 0, base.width, base.height);
export const ripstop = applyFinish(new THREE.CanvasTexture(base), 'fatigues');
ripstop.wrapS = ripstop.wrapT = THREE.RepeatWrapping;
ripstop.repeat.setScalar(0.5);
ripstop.anisotropy = 4;

// Top: cloth and webbing. Bottom: pouch and scarf.
const sheet = document.createElement('canvas');
sheet.width = sheet.height = 1024;
const fallback = sheet.getContext('2d');
fallback.fillStyle = '#bbb';
fallback.fillRect(0, 0, 1024, 1024);
export const fieldKit = applyFinish(new THREE.CanvasTexture(sheet), 'field-kit');
fieldKit.colorSpace = THREE.SRGBColorSpace;
fieldKit.anisotropy = 4;

export function kitUV(uv, index, tile, u, v) {
  const x = tile % 2, y = 1 - Math.floor(tile / 2);
  uv.setXY(index, x * 0.5 + 0.008 + 0.484 * u, y * 0.5 + 0.008 + 0.484 * v);
}
