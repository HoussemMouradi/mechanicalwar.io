import { PROPS, WEAPONS } from './config.js';
import { clearSegment } from './survival.js';

const REBUILD = 120;
// Fraction of the original container span lost just before collapse.
export const DENT_TRAVEL = 0.36;
export const fleetSpots = [{ id: 'garage', kind: 'car', x: -34.5, z: 12, yaw: Math.PI }];
export const tankSpots = [];
for (const side of [-1, 1]) {
  ['loader', 'dozer', 'car'].forEach((kind, i) => fleetSpots.push({
    id: kind + side, kind, x: side * 47, z: (i - 1) * 18, yaw: side * Math.PI / 2,
  }));
  for (const end of [-1, 1]) {
    for (const [x, z] of [[57, 13], [61, 13], [26, 36]]) tankSpots.push({ id: 'tank' + tankSpots.length, x: side * x, z: end * z });
  }
}

export function propBox(p) {
  const [w, hy, d] = PROPS[p.type].half;
  const c = Math.abs(Math.cos(p.ry)), s = Math.abs(Math.sin(p.ry));
  return { propId: p.id, x: p.x, y: p.y, z: p.z, hx: c * w + s * d, hy, hz: s * w + c * d };
}

function distance([x, y, z], b) {
  return Math.hypot(Math.max(0, Math.abs(b.x - x) - b.hx), Math.max(0, Math.abs(b.y - y) - b.hy), Math.max(0, Math.abs(b.z - z) - b.hz));
}

// A stacked section needs at least one intact bearing surface. Door lintels
// span their jambs, and the frame (not the glass) carries the window header.
function supports(lower, upper) {
  const bottom = upper.y - upper.hy;
  if (bottom < 0.01 || lower.y >= upper.y) return false;
  const x = lower.hx + upper.hx - Math.abs(lower.x - upper.x);
  const z = lower.hz + upper.hz - Math.abs(lower.z - upper.z);
  if (x < -0.01 || z < -0.01) return false;
  const top = lower.y + lower.hy;
  if (Math.abs(bottom - top) < 0.01 && x > 0.01 && z > 0.01) return lower.kind !== 'glass';
  return Math.abs(top - upper.y - upper.hy) < 0.01 && Math.min(upper.hx, upper.hz) < 0.2 &&
    lower.y - lower.hy < 0.01 && Math.max(x, z) > 0.05;
}

// Snap a ray endpoint, blast centre or vehicle contact to the surface.
// The signed axis (±1, ±2, ±3) also distinguishes the two sides of a wall.
function strike(part, point, amount) {
  let gap = -Infinity, face;
  const position = ['x', 'y', 'z'].map((axis, i) => {
    const h = part['h' + axis], d = point[i] - part[axis];
    if (Math.abs(d) - h > gap) {
      gap = Math.abs(d) - h;
      face = (d < 0 ? -1 : 1) * (i + 1);
    }
    return part[axis] + Math.max(-h, Math.min(h, d));
  });
  const i = Math.abs(face) - 1;
  position[i] -= Math.sign(face) * Math.min(0, gap);
  return { point: position.map(x => Math.round(x * 1000) / 1000), face, amount };
}

export class Demolition {
  constructor(host) {
    this.host = host;
    this.parts = host.world.parts || [];
    this.above = this.parts.map(() => []);
    this.below = this.parts.map(part => {
      const ids = part.supports ?? this.parts.filter(lower => supports(lower, part)).map(lower => lower.id);
      for (const id of ids) this.above[id].push(part.id);
      return ids;
    });
    this.damage = new Map();
    this.broken = new Map();
    this.dents = new Map();
    this.dirtyDents = new Set();
    this.scars = new Map();
    this.dirtyScars = new Set();
    this.repairs = new Map();
    this.replacements = new Map();
    this.original = new Map([...host.props].map(([id, prop]) => [id, { ...prop }]));
    this.elapsed = 0;
    this.changes = [];
  }

  unsupported(id) {
    return this.below[id].length && this.below[id].every(base => this.broken.has(base));
  }

  // A container compresses from the first struck face towards the far rail.
  // Preserve that axis so a second hit never expands cover into a player.
  dent(part, amount, origin, point) {
    const { id, x, z, hx, hz } = part;
    const dx = (origin[0] - x) / hx, dz = (origin[2] - z) / hz;
    const axis = Math.abs(dx) > Math.abs(dz) ? 'x' : 'z';
    const offset = axis === 'x' ? (point[2] - z) / hz : (point[0] - x) / hx;
    const previous = this.dents.get(id);
    const height = (point[1] - part.y + part.hy) / (2 * part.hy);
    const face = previous || { axis, sign: Math.sign(axis === 'x' ? dx : dz) || 1,
      offset: Math.max(-1, Math.min(1, offset)), height: Math.max(0.1, Math.min(0.9, height)) };
    this.dents.set(id, { ...face, amount: Math.min(1, amount) });
    this.dirtyDents.add(id);
    if (amount < 1) this.repairs.set(id, this.elapsed + REBUILD);
    else this.repairs.delete(id);
  }

  // Merge nearby strikes and bound the snapshot to three sites per panel.
  mark(part, impact) {
    const hits = this.scars.get(part.id) || [];
    const close = h => h.face === impact.face &&
      Math.hypot(...h.point.map((v, i) => v - impact.point[i])) < 0.32;
    const previous = hits.find(close);
    const mark = previous ? { ...previous, amount: impact.amount } : impact;
    this.scars.set(part.id, [...hits.filter(h => h !== previous).slice(-2), mark]);
    this.dirtyScars.add(part.id);
    this.repairs.set(part.id, this.elapsed + REBUILD);
  }

  clearMarks(id) {
    if (this.scars.delete(id)) this.dirtyScars.add(id);
    this.repairs.delete(id);
  }

  hit(box, damage, attacker, origin, impulse, point = origin) {
    const { partId, propId, vehicleId, tankId } = box;
    if (vehicleId) return this.host.driving.hit(vehicleId, damage, attacker);
    if (tankId) return this.host.fuel.hit(tankId, damage, attacker);
    const part = this.parts[partId], prop = this.host.props.get(propId);
    if (part && this.broken.has(partId)) return true;
    if (prop?.state === 'broken') return true;
    if (!part && (!prop || prop.state === 'held')) return false;
    const key = partId ?? propId;
    const total = (this.damage.get(key) || 0) + damage;
    const structural = part && !part.container && (part.kind === 'concrete' || part.kind === 'metal');
    const impact = structural && strike(part, point, Math.min(1, total / part.hp));
    if (part?.container) this.dent(part, total / part.hp, origin, point);
    if (total < (part ? part.hp : prop.type === 'desk' ? 75 : prop.type === 'chair' ? 38 : 15)) {
      this.damage.set(key, total);
      if (impact && impact.amount >= 0.08) this.mark(part, impact);
      return false;
    }
    this.damage.delete(key);
    if (part) this.broken.set(partId, this.elapsed + REBUILD);
    else {
      prop.state = 'broken';
      this.replacements.set(propId, this.elapsed + REBUILD);
      this.host.releaseStack(prop, attacker?.id, impulse);
    }
    const change = [key, origin, null, impulse];
    if (impact || (part?.kind === 'wood' && !part.soft)) {
      this.clearMarks(partId);
      // Losing a support releases a panel under gravity without a second blast.
      const contact = impact || strike(part, point, 1);
      change.push({ ...contact, force: this.unsupported(partId) ? 0 : Math.min(2, damage / part.hp) });
    }
    this.changes.push(change);
    if (part) for (const id of this.above[partId]) {
      if (this.unsupported(id)) this.hit({ partId: id }, this.parts[id].hp, attacker, origin, [0, -1, 0]);
    }
    return true;
  }

  // Resolve an impact against the host's live cover, never a client-supplied part or damage value.
  shoot(p, msg) {
    const w = WEAPONS[msg.w];
    if (!w || w.rocket || w.car || (w.slot === 1 && p.primary !== msg.w) || !Array.isArray(msg.e)) return;
    const time = performance.now();
    if (time < p.nextImpact) return;
    p.nextImpact = time + w.rate * 750;
    const start = [p.x, p.y + (p.cr ? 1.12 : 1.64), p.z];
    const { colliders } = this.host.world;
    const boxes = colliders.filter(b => !b.propId);
    for (const prop of this.host.props.values()) if (prop.state === 'rest') boxes.push(propBox(prop));
    for (const end of msg.e.slice(0, w.pellets || 1)) {
      if (!Array.isArray(end) || end.length !== 3 || !end.every(Number.isFinite)) continue;
      if (Math.hypot(...end.map((x, i) => x - start[i])) > w.range + 0.65) continue;
      const box = boxes.find(b => distance(end, b) < 0.025);
      if (!box || !clearSegment(start, end, colliders.filter(c => c !== box && (!box.propId || c.propId !== box.propId)))) continue;
      this.hit(box, w.dmg, p, start, undefined, end);
    }
  }

  area(origin, radius, power, attacker, fire = false) {
    const { world, props } = this.host;
    const falloff = b => Math.max(0, 1 - distance(origin, b) / radius);
    for (const part of this.parts) {
      if (this.broken.has(part.id)) continue;
      const strength = falloff(part);
      if (!strength || (fire && part.kind !== 'wood')) continue;
      this.hit({ partId: part.id }, power * strength, attacker, origin);
    }
    const vehicles = new Set();
    for (const c of world.colliders.slice()) {
      if (!c.vehicleId && (!c.tankId || fire)) continue;
      const strength = falloff(c);
      if (!strength || (c.vehicleId && vehicles.has(c.vehicleId))) continue;
      if (c.vehicleId) vehicles.add(c.vehicleId);
      this.hit(c, power * strength * 0.55, attacker, origin);
    }
    for (const p of props.values()) {
      if (p.state !== 'rest' && p.state !== 'fly') continue;
      const box = propBox(p), strength = falloff(box);
      if (!strength) continue;
      if (this.hit(box, power * strength ** 2, attacker, origin) || fire || p.state !== 'rest') continue;
      const dx = p.x - origin[0], dz = p.z - origin[2];
      const impulse = strength * (PROPS[p.type].heavy ? 9 : 18) / Math.max(0.4, Math.hypot(dx, dz));
      this.host.launch(p, attacker?.id, [p.x, p.y, p.z], [dx * impulse, 2 + strength * 6, dz * impulse], 4 + strength * 12, false);
    }
  }

  occupied(b) {
    for (const p of this.host.players.values()) {
      if (p.alive && distance([p.x, p.y + 0.9, p.z], b) < 0.95) return true;
    }
    for (const v of this.host.driving.vehicles.values()) {
      if (v.height > b.y - b.hy && Math.abs(v.x - b.x) < v.ax + b.hx && Math.abs(v.z - b.z) < v.az + b.hz) return true;
    }
    return false;
  }

  step(dt) {
    this.elapsed += dt;
    for (const [id, deadline] of this.repairs) {
      if (deadline > this.elapsed || this.occupied(this.parts[id])) continue;
      this.clearMarks(id);
      this.damage.delete(id);
      if (this.dents.delete(id)) this.dirtyDents.add(id);
    }
    for (const [id, deadline] of this.broken) {
      if (deadline > this.elapsed || this.unsupported(id) || this.occupied(this.parts[id])) continue;
      this.broken.delete(id);
      if (this.dents.delete(id)) this.dirtyDents.add(id);
      this.changes.push([id, null]);
    }
    for (const [id, deadline] of this.replacements) {
      const p = this.original.get(id);
      if (deadline > this.elapsed || !p || this.occupied(propBox(p))) continue;
      this.replacements.delete(id);
      this.host.props.set(id, { ...p });
      this.changes.push([id, null, [p.x, p.y, p.z, p.ry]]);
    }
    if (this.changes.length || this.dirtyDents.size || this.dirtyScars.size) {
      const dents = [...this.dirtyDents].map(id => [id, this.dents.get(id) || null]);
      const scars = [...this.dirtyScars].map(id => [id, this.scars.get(id) || null]);
      this.host.emit({ type: 'demolition', changes: this.changes, dents, scars });
      this.dirtyScars.clear();
      this.dirtyDents.clear();
      this.changes = [];
    }
  }
}
