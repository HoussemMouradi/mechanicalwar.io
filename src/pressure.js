import { entryFraction } from './survival.js';

const clamp = (value, half) => Math.max(-half, Math.min(half, value));

// Work in the target's local space. A hit beside a bumper should spin a car
// and a hit in the empty corner of its world-aligned bounds should miss it.
function closest([x, y, z], box) {
  const { cos = 1, sin = 0, hx, hz } = box.hull || box;
  const dx = x - box.x, dz = z - box.z;
  const u = clamp(dx * cos - dz * sin, hx), v = clamp(dx * sin + dz * cos, hz);
  return [box.x + u * cos + v * sin, box.y + clamp(y - box.y, box.hy), box.z - u * sin + v * cos];
}

function sameTarget(c, target) {
  return c === target || (c.partId != null && c.partId === target.partId) ||
    (c.propId && c.propId === target.propId) || (c.vehicleId && c.vehicleId === target.vehicleId) ||
    (c.tankId && c.tankId === target.tankId);
}

// One short-lived cover snapshot per blast. Breaking the first wall or
// launching a desk cannot expose the people behind it to the very same hit.
export class Pressure {
  constructor(origin, radius, colliders, source) {
    this.origin = origin;
    this.radius = radius;
    this.cover = colliders.filter(c => Math.abs(c.x - origin[0]) <= radius + c.hx &&
      Math.abs(c.z - origin[2]) <= radius + c.hz && Math.abs(c.y - origin[1]) <= radius + c.hy &&
      !(source && (c.vehicleId === source || c.tankId === source)));
  }

  transmission(point, target) {
    let factor = 1;
    for (const c of this.cover) {
      if (target && sameTarget(c, target)) continue;
      if (entryFraction(this.origin, point, c, 0, 0.005) > 1) continue;
      if (c.partId == null) return 0;
      if (c.glass || c.kind === 'glass') factor *= 0.72;
      else if (c.kind === 'wood') factor *= 0.28;
      else return 0;
    }
    return factor;
  }

  // Sample the feet, torso and head independently for low or overhead cover.
  player(player) {
    const { x, y, z, cr } = player;
    const h = cr ? 1.25 : 1.8;
    const exposure = [0.17, 0.5, 0.88].reduce((sum, f) =>
      sum + this.transmission([x, y + h * f, z]), 0) / 3;
    return exposure;
  }

  surface(box) {
    const point = closest(this.origin, box);
    const distance = Math.hypot(point[0] - this.origin[0], point[1] - this.origin[1], point[2] - this.origin[2]);
    if (distance >= this.radius) return null;
    const exposure = this.transmission(point, box);
    if (!exposure) return null;
    const strength = (1 - distance / this.radius) * exposure;
    return { point, strength };
  }

  // Local fragments carry no damage authority. Both debris pools can sample
  // the same shadow and radial falloff without sending bodies over the wire.
  fragment({ x, y, z }, speed) {
    const point = [x, y, z];
    const range = Math.hypot(x - this.origin[0], y - this.origin[1], z - this.origin[2]);
    if (range >= this.radius) return null;
    const strength = (1 - range / this.radius) * this.transmission(point);
    return strength > 0.03 ? this.kick(point, speed * strength, 0.72) : null;
  }

  // Keep some lift for ground-level detonations and limit the response
  // very close to the centre where the radial direction is ambiguous.
  kick([x, y, z], speed, lift = 0.32) {
    const dx = x - this.origin[0], dy = y - this.origin[1], dz = z - this.origin[2];
    const scale = speed / Math.max(0.2, Math.hypot(dx, dy, dz));
    return [dx * scale, dy * scale * 0.55 + lift * speed, dz * scale];
  }
}
