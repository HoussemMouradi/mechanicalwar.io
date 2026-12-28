import * as THREE from 'three';
import { DENT_TRAVEL, fallTime, FLAT_HEIGHT, FOLD_TIME } from './demolition.js';

// Only damaged containers leave the static batch. Sample the original surface
// on every update so shared edges stay welded and repeated dents don't drift.
function fold(shell) {
  const { part, mesh, original, dent, compression, collapse } = shell;
  const { axis, sign, offset } = dent;
  const alongX = axis === 'x';
  const half = alongX ? part.hx : part.hz;
  const cross = alongX ? part.hz : part.hx;
  const position = mesh.geometry.attributes.position;
  for (let i = 0; i < position.count; i++) {
    const x = original.getX(i), y = original.getY(i), z = original.getZ(i);
    const depth = (alongX ? x : z) * sign / half;
    const lateral = (alongX ? z : x) / cross;
    const height = (y / part.hy + 1) / 2;
    const near = (depth + 1) / 2;
    const focus = Math.max(0, 1 - Math.abs(lateral - offset) * 1.4);
    const buckle = Math.sin(Math.PI * height);
    const strike = height - (dent.height ?? 0.5);
    const seam = strike + 0.135 * Math.abs(lateral - offset) + 0.032 * Math.sin(9 * lateral);
    // Narrow creases gather around the blade or round. At full collapse the
    // rails kink and gather instead of leaving a rectangular metal mat.
    const ridge = Math.max(0, 1 - Math.abs(seam) * 6.5);
    const pleat = 1 - 2 * Math.abs(Math.sin(9 * seam + 0.85 * depth));
    const kink = Math.abs(Math.sin(6 * lateral - 3 * depth));
    // Keep the far rail anchored. Accordion folds gather around the strike,
    // with a shallow depression through the roof above the point of contact.
    const crush = compression * (DENT_TRAVEL + 0.22 * collapse);
    const indent = near * compression * (buckle * (0.22 * focus + 0.085 * (1 + pleat))
      + 0.46 * focus * ridge + collapse * (0.16 + 0.27 * kink));
    const u = sign * (half * (depth - 2 * near * crush) - indent);
    const w = lateral * (cross - compression * buckle * (0.095 + 0.075 * pleat)
      - collapse * (0.09 + 0.23 * kink + 0.1 * Math.sin(7 * depth)));
    const ripple = Math.sin(11 * depth + 4 * lateral) + 0.6 * Math.sin(18 * lateral - 6 * depth);
    const h = height * (2 * part.hy * (1 - collapse) + collapse * (FLAT_HEIGHT + 0.052 * ripple)
      - compression * (1 - collapse) * near * (0.11 + 0.43 * focus + 0.065 * ripple
        + buckle * (0.13 * pleat - 0.21 * ridge * focus)));
    position.setXYZ(i, alongX ? u : w, h, alongX ? w : u);
  }
  position.needsUpdate = true;
  mesh.geometry.computeVertexNormals();
  mesh.geometry.computeBoundingSphere();
}

export class Crumple {
  constructor(world) {
    this.world = world;
    this.shells = new Map();
  }

  sync(dents, instant = false) {
    for (const [id, shell] of this.shells) if (!dents.has(id)) {
      shell.mesh.removeFromParent();
      shell.mesh.geometry.dispose();
      this.shells.delete(id);
    }
    for (const [id, dent] of dents) {
      const part = this.world.parts[id];
      let shell = this.shells.get(id);
      if (!shell) {
        const geometry = new THREE.BoxGeometry(2 * part.hx, 2 * part.hy, 2 * part.hz,
          Math.ceil(part.hx * 9), 16, Math.ceil(part.hz * 9));
        const mesh = new THREE.Mesh(geometry, part.finish);
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.position.set(part.x, part.y - part.hy, part.z);
        this.world.root.add(mesh);
        shell = { mesh, part, original: geometry.attributes.position.clone(), compression: 0, collapse: 0, elapsed: 0 };
        this.shells.set(id, shell);
      }
      const support = part.supports?.[0];
      const floor = dents.get(support)?.amount === 1 ? FLAT_HEIGHT : part.y - part.hy;
      if (!instant && shell.dent === dent && shell.floor === floor) continue;
      shell.dent = dent;
      shell.floor = floor;
      if (instant || shell.mesh.position.y < shell.floor) shell.mesh.position.y = shell.floor;
      shell.start = shell.mesh.position.y;
      shell.airtime = fallTime(shell.start - floor);
      shell.elapsed = 0;
      if (instant) {
        shell.compression = dent.amount;
        shell.collapse = dent.amount === 1 ? 1 : 0;
      }
      fold(shell);
    }
  }

  update(dt) {
    for (const shell of this.shells.values()) {
      const { mesh, dent } = shell;
      let remaining = dt;
      if (mesh.position.y > shell.floor) {
        // Ballistic drop followed by folding. Split the landing frame so
        // both phases finish on the same schedule as the host obstruction.
        shell.elapsed += dt;
        if (shell.elapsed < shell.airtime) {
          mesh.position.y = shell.start - (shell.start - shell.floor) * (shell.elapsed / shell.airtime) ** 2;
          continue;
        }
        mesh.position.y = shell.floor;
        remaining = shell.elapsed - shell.airtime;
      }
      const collapsing = dent.amount === 1 && mesh.position.y === shell.floor;
      if (shell.compression === dent.amount && (!collapsing || shell.collapse === 1)) continue;
      shell.compression = Math.min(dent.amount, shell.compression + remaining * 4);
      if (collapsing) shell.collapse = Math.min(1, shell.collapse + remaining / FOLD_TIME);
      fold(shell);
    }
  }
}
