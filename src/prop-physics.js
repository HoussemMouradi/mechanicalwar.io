import { firstContact } from './contacts.js';
import { PROPS } from './config.js';

export const GRAVITY = 20;

const round = new Set(['disc', 'extinguisher', 'mug', 'bin', 'plant', 'succulent', 'chair']);

// Restitution and tangential friction. Casters coast, a heavy workstation
// digs in, and a spinning disc can skip several times before it slides.
const handling = {
  desk: { bounce: 0.14, friction: 0.62 },
  chair: { bounce: 0.24, friction: 0.14 },
  printer: { bounce: 0.16, friction: 0.54 },
  disc: { bounce: 0.49, friction: 0.30 },
  extinguisher: { bounce: 0.36, friction: 0.28 },
  bin: { bounce: 0.39, friction: 0.32 },
  plant: { bounce: 0.18, friction: 0.57 },
  default: { bounce: 0.29, friction: 0.44 },
};
const surfaces = {
  metal: { rebound: 1.16, grip: 0.72 },
  concrete: { rebound: 1, grip: 1.12 },
  glass: { rebound: 0.48, grip: 0.56 },
  wood: { rebound: 0.76, grip: 0.88 },
  prop: { rebound: 0.65, grip: 0.94 },
};

// Project the mesh's XYZ Euler rotation onto the world axes at each pose.
// A cylinder uses its tilted centerline and the projected circular end caps.
function extents(p) {
  const [w, h, d] = PROPS[p.type].half;
  const cx = Math.cos(p.rx), sx = Math.sin(p.rx);
  const cy = Math.cos(p.ry), sy = Math.sin(p.ry);
  const cz = Math.cos(p.rz), sz = Math.sin(p.rz);
  const ux = -cy * sz, uy = cx * cz - sx * sy * sz, uz = sx * cz + cx * sy * sz;
  const cylinder = round.has(p.type);
  const radius = u => h * Math.abs(u) + w * Math.sqrt(Math.max(0, 1 - u * u));
  const x = cylinder ? radius(ux) : w * Math.abs(cy * cz) + h * Math.abs(ux) + d * Math.abs(sy);
  const y = cylinder ? radius(uy) : w * Math.abs(cx * sz + sx * sy * cz) + h * Math.abs(uy) + d * Math.abs(sx * cy);
  const z = cylinder ? radius(uz) : w * Math.abs(sx * sz - cx * sy * cz) + h * Math.abs(uz) + d * Math.abs(cx * cy);
  // Leave room for the upright pickup pose on narrow landings.
  const width = cylinder ? w : w * Math.abs(cy) + d * Math.abs(sy);
  const depth = cylinder ? w : w * Math.abs(sy) + d * Math.abs(cy);
  return { x: Math.max(width, x), y, z: Math.max(depth, z), width, depth };
}

// A sliver of shelf cannot balance an object whose center is past the edge.
// Include other coplanar supports under the footprint before tipping a bridge.
function overhang(p, h, base, colliders) {
  let left = base.x - base.hx, right = base.x + base.hx;
  let back = base.z - base.hz, front = base.z + base.hz;
  if (p.x >= left && p.x <= right && p.z >= back && p.z <= front) return null;
  for (const b of colliders) {
    if (b === base || b.noProps || (b.propId != null && b.propId === p.id) ||
        Math.abs(b.y + b.hy - base.y - base.hy) > 0.002 ||
        Math.abs(p.x - b.x) >= h.x + b.hx || Math.abs(p.z - b.z) >= h.z + b.hz) continue;
    left = Math.min(left, b.x - b.hx); right = Math.max(right, b.x + b.hx);
    back = Math.min(back, b.z - b.hz); front = Math.max(front, b.z + b.hz);
  }
  const x = p.x - Math.max(left, Math.min(right, p.x));
  const z = p.z - Math.max(back, Math.min(front, p.z));
  return Math.hypot(x, z) > 0.002 ? { x, z } : null;
}

function resolve(p, h, hit, profile, edge, dt) {
  const { axis, side, box, normal } = hit;
  const nx = normal ? normal.x : axis === 'x' ? side : 0;
  const ny = normal ? normal.y : axis === 'y' ? side : 0;
  const nz = normal ? normal.z : axis === 'z' ? side : 0;
  if (normal) {
    p.x += nx * hit.depth; p.y += ny * hit.depth; p.z += nz * hit.depth;
  } else p[axis] = hit.position;
  const speed = -(nx * p.vx + ny * p.vy + nz * p.vz);
  if (speed <= 1e-9) return;
  const material = box?.glass ? 'glass' : box?.vehicleId ? 'metal' : box?.propId ? 'prop' : box?.kind;
  const surface = surfaces[material] || surfaces.concrete;
  const rebound = speed * profile.bounce * surface.rebound;
  const outgoing = rebound > 0.6 ? rebound : 0;
  const { vx, vy, vz } = p;
  const sx = vx + nx * speed, sy = vy + ny * speed, sz = vz + nz * speed;
  // Coulomb friction caps the tangential impulse by the normal impulse.
  // On a supported prop the latter is just gravity times the substep.
  const slip = Math.hypot(sx, sy, sz);
  const impulse = edge && !outgoing ? Math.max(0, speed - GRAVITY * dt) : speed + outgoing;
  const drag = slip ? Math.max(0, 1 - profile.friction * surface.grip * impulse / slip) : 0;
  p.vx = sx * drag + nx * outgoing;
  p.vy = sy * drag + ny * outgoing;
  p.vz = sz * drag + nz * outgoing;
  if (speed < 0.5) return;

  p.bounced = true;
  p.impactSpeed = Math.max(speed, p.impactSpeed);
  const [x, y, z] = hit.point || ['x', 'y', 'z'].map(a => {
    if (box) return Math.max(box[a] - box['h' + a], Math.min(box[a] + box['h' + a], p[a]));
    return p[a] - (a === axis ? side * h[a] : 0);
  });
  const jx = p.vx - vx, jy = p.vy - vy, jz = p.vz - vz;
  if (box && speed > p.contactSpeed) {
    p.contact = box;
    p.contactSpeed = speed;
    p.contactPoint = [x, y, z];
    const transfer = Math.min(PROPS[p.type].heavy ? 0.45 : 0.24, 10 / Math.hypot(jx, jy, jz));
    p.contactImpulse = [-jx * transfer, -jy * transfer, -jz * transfer];
  }

  // Project the angular impulse r × J onto the roll axis. The wire format
  // carries one spin rate, so keep it aligned to the new direction of travel.
  const travel = Math.hypot(p.vx, p.vz), incoming = Math.hypot(vx, vz);
  if (travel > 0.1 && incoming > 0 && p.type !== 'disc') {
    const tx = (y - p.y) * jz - (z - p.z) * jy;
    const tz = (x - p.x) * jy - (y - p.y) * jx;
    const inertia = (h.x * h.x + h.y * h.y + h.z * h.z) / 3;
    const turn = (tx * p.vz - tz * p.vx) / (travel * inertia);
    const alignment = (vx * p.vx + vz * p.vz) / (travel * incoming);
    p.spin = Math.max(-28, Math.min(28, p.spin * alignment * 0.72 + turn));
  } else p.spin *= 0.74;
}

// Host and client run identical bounded substeps. Only the strongest strike
// in each step is reported for damage, separately from floor/boundary audio.
export function stepProp(p, dt, colliders, bounds) {
  p.contact = p.contactPoint = p.contactImpulse = null;
  p.bounced = false;
  p.contactSpeed = p.impactSpeed = 0;
  if (dt <= 0) return false;
  const h = extents(p), profile = handling[p.type] || handling.default;
  const disc = p.type === 'disc';
  const lift = disc ? Math.min(0.66, Math.hypot(p.vx, p.vz) * 0.032) * Math.min(1, Math.abs(p.spin) / 18) : 0;
  p.vy -= GRAVITY * (1 - lift) * dt;

  let remaining = dt, supported = false, edge = null;
  // Spend the rest of the step after each rebound. Bound work in tight gaps.
  for (let i = 0; i < 5 && remaining > 0; i++) {
    const hit = firstContact(p, h, remaining, colliders, bounds);
    if (i > 1 && hit?.t === 0 && hit.axis !== 'y' && (h.x > h.width || h.z > h.depth) &&
        (hit.depth ?? Math.abs(p[hit.axis] - hit.position)) > 1e-7) {
      // Opposing contacts can cage a rotating corner. Dampen the tumble
      // and use the guaranteed upright clearance for the remaining motion.
      h.x = h.width; h.z = h.depth;
      p.spin *= 0.5;
      continue;
    }
    const travel = hit ? hit.t : remaining;
    p.x += p.vx * travel; p.y += p.vy * travel; p.z += p.vz * travel;
    if (!hit) break;
    remaining -= travel;
    const top = hit.axis === 'y' && hit.side > 0;
    if (top) edge = hit.box && overhang(p, h, hit.box, colliders);
    resolve(p, h, hit, profile, top && edge, dt);
    if (top && !p.vy) {
      supported = true;
      if (edge) {
        // Gravity acting about the lip. Approximate the pivot with a lateral
        // velocity until the footprint clears, then carry its spin into freefall.
        const inertia = (h.x * h.x + h.y * h.y + h.z * h.z) / 3;
        const drift = GRAVITY * h.y * dt / (inertia + h.y * h.y + edge.x * edge.x + edge.z * edge.z);
        p.vx += edge.x * drift; p.vz += edge.z * drift;
      }
    }
  }

  if (disc) p.ry += p.spin * dt;
  if (supported) {
    const drag = Math.exp(-0.35 * dt);
    p.vx *= drag; p.vz *= drag;
    if (p.type === 'chair') p.ry += p.spin * dt;
    p.spin *= Math.exp(-(p.type === 'chair' ? 4 : 8) * dt);
    // Keep the base on the support while recovering the upright pickup pose.
    const recover = angle => Math.atan2(Math.sin(angle), Math.cos(angle)) * Math.exp(-14 * dt);
    p.rx = recover(p.rx); p.rz = recover(p.rz);
    const speed = Math.hypot(p.vx, p.vz);
    if (edge) p.spin = Math.min(8, speed / h.y);
    const rest = (edge ? !speed : speed < 0.1) && Math.abs(p.spin) < 0.2 && Math.hypot(p.rx, p.rz) < 0.01;
    if (rest) p.vx = p.vz = p.spin = p.rx = p.rz = 0;
    p.y += extents(p).y - h.y;
    return rest;
  }

  if (disc) {
    p.rx = Math.sin(p.ry) * 0.065;
    p.rz = Math.cos(p.ry) * 0.095;
  } else {
    const speed = Math.hypot(p.vx, p.vz);
    p.rx += p.spin * dt * (speed ? p.vz / speed : 1);
    p.rz -= p.spin * dt * (speed ? p.vx / speed : 0);
  }
  return false;
}
