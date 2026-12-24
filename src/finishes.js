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

// Shared between the first-person sleeves and all six animated outfits.
const base = document.createElement('canvas');
base.width = base.height = 768;
const ctx = base.getContext('2d');
ctx.fillStyle = '#ccc';
ctx.fillRect(0, 0, base.width, base.height);
export const ripstop = applyFinish(new THREE.CanvasTexture(base), 'fatigues');
ripstop.wrapS = ripstop.wrapT = THREE.RepeatWrapping;
ripstop.repeat.setScalar(0.5);
ripstop.anisotropy = 4;
