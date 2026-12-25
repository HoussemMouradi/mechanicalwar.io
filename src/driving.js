// Metres, seconds and tonnes. +yaw turns the nose (-Z) to the left.
const TYPES = {
  car:    { hx: 0.93, hz: 2.15, height: 1.5,  mass: 1.4, hp: 240, top: 24, accel: 10, turn: 1.55 },
  dozer:  { hx: 1.4,  hz: 2.6,  height: 2.85, mass: 10,  hp: 620, top: 9,  accel: 6,  turn: 1.1 },
  loader: { hx: 1.3,  hz: 2.8,  height: 2.9,  mass: 6,   hp: 480, top: 14, accel: 8,  turn: 1.35 },
};
// Fraction of impact speed that loads the body when cover gives way.
const HARDNESS = { concrete: 0.8, metal: 0.65, wood: 0.35 };
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const axis = n => Number.isFinite(n) ? clamp(n, -1, 1) : 0;
const round = n => Math.round(n * 1000) / 1000 || 0;
const forward = v => -v.sin * v.vx - v.cos * v.vz;
const moving = v => v.vx || v.vz || v.spin;

function orient(v, yaw) {
  v.yaw = yaw;
  v.cos = Math.cos(yaw);
  v.sin = Math.sin(yaw);
  v.ax = Math.abs(v.cos) * v.hx + Math.abs(v.sin) * v.hz;
  v.az = Math.abs(v.sin) * v.hx + Math.abs(v.cos) * v.hz;
}

// Share the exact vehicle footprint with client-side movement. The enclosing
// AABB alone would push players clear of a diagonal hit before it registers.
export function footprint({ kind, x, z, yaw }) {
  const { hx, hz, height } = TYPES[kind];
  const box = { x, z, hx, hz, height };
  orient(box, yaw);
  return box;
}

function create(spot) {
  const { id, kind, x, z, yaw } = spot;
  const v = {
    id, kind, x, z, spot, ...TYPES[kind], health: 1, driver: null, owner: null,
    speed: 0, vx: 0, vz: 0, spin: 0, steer: 0, tool: 0, controls: null,
    crush: {}, crashAt: 0, replaceAt: 0, hits: new Set(),
  };
  orient(v, yaw);
  return v;
}

// Separating axes of two rectangles. World colliders have zero yaw. Return
// the shortest translation normal pointing out of b, preserving tangent speed.
export function contact(a, b) {
  const dx = a.x - b.x, dz = a.z - b.z;
  if (Math.abs(dx) >= a.ax + (b.ax ?? b.hx) || Math.abs(dz) >= a.az + (b.az ?? b.hz)) return null;
  const cos = b.cos ?? 1, sin = b.sin ?? 0;
  const c = Math.abs(a.cos * cos + a.sin * sin), s = Math.abs(a.sin * cos - a.cos * sin);
  const bx = dx * cos - dz * sin, bz = dx * sin + dz * cos;
  const px = b.hx + c * a.hx + s * a.hz - Math.abs(bx);
  const pz = b.hz + s * a.hx + c * a.hz - Math.abs(bz);
  if (px <= 0 || pz <= 0) return null;
  const ax = dx * a.cos - dz * a.sin, az = dx * a.sin + dz * a.cos;
  const side = a.hx + c * b.hx + s * b.hz - Math.abs(ax);
  const end = a.hz + s * b.hx + c * b.hz - Math.abs(az);
  const depth = Math.min(px, pz, side, end);
  if (depth <= 0) return null;
  if (depth === px) return { depth, x: bx < 0 ? -cos : cos, z: bx < 0 ? sin : -sin };
  if (depth === pz) return { depth, x: bz < 0 ? -sin : sin, z: bz < 0 ? -cos : cos };
  if (depth === side) return { depth, x: ax < 0 ? -a.cos : a.cos, z: ax < 0 ? a.sin : -a.sin };
  return { depth, x: az < 0 ? -a.sin : a.sin, z: az < 0 ? -a.cos : a.cos };
}

function sync(p, v) {
  p.x = v.x; p.y = 0; p.z = v.z; p.yaw = v.yaw;
  p.pitch = p.cr = p.mv = p.reload = 0;
  p.g = 1;
}

function drive(v, dt) {
  const { gas = 0, steer = 0, brake, tool } = v.controls || {};
  v.steer += clamp(steer - v.steer, -5 * dt, 5 * dt);
  if (v.kind !== 'car') v.tool = clamp(v.tool + (tool ? 1.5 : -1.2) * dt, 0, 1);

  // Rotate the chassis independently of momentum. A handbrake turn keeps
  // lateral slip until traction returns. The tracked dozer can pivot in place.
  const speed = forward(v);
  const turn = v.kind === 'dozer' ? 1 : clamp(speed / 5, -1, 1);
  const yawRate = v.spin + v.steer * v.turn * turn * (brake ? 1.3 : 1);
  v.yawRate = yawRate;
  orient(v, v.yaw + yawRate * dt);
  v.spin *= Math.exp(-4 * dt);
  if (Math.abs(v.spin) < 0.01) v.spin = 0;
  let along = forward(v);
  const grip = v.kind !== 'car' ? 14 : brake ? 1.5 : 8;
  let slide = (v.vx * v.cos - v.vz * v.sin) * Math.exp(-grip * dt);
  const target = brake ? 0 : gas * v.top * (gas < 0 ? 0.47 : 1);
  let accel = v.accel;
  if (brake) accel = 15;
  else if (!gas) accel = 2.6;
  else if (along * gas < 0) accel = 14;
  along += clamp(target - along, -accel * dt, accel * dt);
  if (Math.abs(slide) < 0.01) slide = 0;
  v.vx = slide * v.cos - along * v.sin;
  v.vz = -slide * v.sin - along * v.cos;
  v.x += v.vx * dt;
  v.z += v.vz * dt;
  v.speed = along;
}

export class Driving {
  constructor(host, spots) {
    this.host = host;
    this.time = 0;
    this.vehicles = new Map(spots.map(spot => [spot.id, create(spot)]));
    this.cleared = new Set();
  }

  list() {
    return Array.from(this.vehicles.values(), v => ({
      id: v.id, kind: v.kind, x: round(v.x), z: round(v.z), yaw: round(v.yaw),
      speed: round(v.speed), driver: v.driver, steer: round(v.steer), tool: round(v.tool),
      crush: { ...v.crush },
      health: v.health ? Math.max(0.001, round(v.health)) : 0,
    }));
  }

  // Test the whole path to the seat so a thin wall cannot be bypassed by
  // entering or dismounting. Vehicle colliders are synced separately by Host.
  reachable(v, x, z) {
    const dx = x - v.x, dz = z - v.z;
    const path = { x: v.x + dx / 2, z: v.z + dz / 2, hx: 0.05, hz: Math.hypot(dx, dz) / 2 };
    orient(path, Math.atan2(dx, dz));
    for (const c of this.host.world.colliders) {
      if (c.vehicleId == null && c.y + c.hy > 0.5 && c.y - c.hy < 1.6 && contact(path, c)) return false;
    }
    for (const other of this.vehicles.values()) if (other !== v && contact(path, other)) return false;
    return true;
  }

  enter(p, id) {
    const v = this.vehicles.get(id);
    if (!v || !v.health || v.driver != null || p.vehicle != null || p.propId != null || !p.alive ||
        this.host.phase !== 'live' || this.host.players.get(p.id) !== p || Math.hypot(v.vx, v.vz) > 5) return false;
    const dx = p.x - v.x, dz = p.z - v.z;
    const side = Math.max(0, Math.abs(dx * v.cos - dz * v.sin) - v.hx);
    const end = Math.max(0, Math.abs(dx * v.sin + dz * v.cos) - v.hz);
    const inRange = Math.hypot(side, end) <= 1.8 && p.y <= v.height + 0.3;
    if (!inRange || !this.reachable(v, p.x, p.z)) return false;
    this.host.cancelUse?.(p);
    p.vehicle = v.id;
    v.driver = v.owner = p.id;
    sync(p, v);
    return true;
  }

  available(box, height, ignore) {
    const { bounds: b, colliders } = this.host.world;
    const marginX = Math.max(0.5, box.ax), marginZ = Math.max(0.5, box.az);
    if (box.x - marginX < b.minX || box.x + marginX > b.maxX ||
        box.z - marginZ < b.minZ || box.z + marginZ > b.maxZ) return false;
    for (const c of colliders) {
      if (c.vehicleId == null && c.y + c.hy > 0.001 && c.y - c.hy < height && contact(box, c)) return false;
    }
    for (const other of this.vehicles.values()) {
      if (other === ignore) continue;
      if (ignore) {
        if (contact(box, other)) return false;
      } else if (Math.abs(other.x - box.x) < other.ax + box.ax &&
                 Math.abs(other.z - box.z) < other.az + box.az) return false;
    }
    for (const p of this.host.players.values()) {
      if (p.alive && p.vehicle == null && p.y < height && Math.abs(p.x - box.x) < box.ax + 0.3 &&
          Math.abs(p.z - box.z) < box.az + 0.3) return false;
    }
    return true;
  }

  exit(p, force = false) {
    const v = this.vehicles.get(p.vehicle);
    if (!v || v.driver !== p.id || (!force && this.host.players.get(p.id) !== p)) return false;
    // Try the nearest sides of the enclosing AABB first. At diagonal yaw,
    // stepping along local X can leave a player too far away to re-enter.
    const box = { hx: 0.32, hz: 0.32 };
    orient(box, 0);
    const sides = v.ax < v.az
      ? [[-1, 0], [1, 0], [0, 1], [0, -1]]
      : [[0, 1], [0, -1], [-1, 0], [1, 0]];
    let found = false;
    for (let pad = 0.6; !found && pad <= (force ? 8 : 1.4); pad += 0.75) {
      for (const [dx, dz] of sides) {
        box.x = v.x + (v.ax + pad) * dx;
        box.z = v.z + (v.az + pad) * dz;
        if (this.available(box, 1.8) && (this.reachable(v, box.x, box.z) || (force && pad > 1.4))) {
          found = true;
          break;
        }
      }
    }
    if (!found && !force) return false;
    v.driver = v.controls = p.vehicle = null;
    sync(p, v);
    if (found) { p.x = box.x; p.z = box.z; }
    else p.y = v.height + 0.01;
    this.host.emit({ type: 'dismount', id: p.id, p: [p.x, p.y, p.z], yaw: p.yaw });
    return true;
  }

  input(p, m) {
    const v = this.vehicles.get(p.vehicle);
    if (!v || v.driver !== p.id || !p.alive || this.host.players.get(p.id) !== p || this.host.phase !== 'live') return false;
    v.controls = {
      gas: axis(m?.gas), steer: axis(m?.steer), brake: m?.brake === true, tool: m?.tool === true,
      expires: this.time + 0.5,
    };
    return true;
  }

  hit(id, damage, attacker) {
    const v = this.vehicles.get(id);
    if (!v?.health || !Number.isFinite(damage) || damage <= 0) return false;
    v.hp = Math.max(0, v.hp - damage);
    v.health = v.hp / TYPES[v.kind].hp;
    if (v.hp === 0) {
      // Mark dead before any callback: the explosion may cause a chain reaction.
      v.replaceAt = this.time + 120;
      v.vx = v.vz = v.speed = v.spin = 0;
      const driver = this.host.players.get(v.driver);
      if (driver) this.exit(driver, true);
      v.driver = v.controls = null;
      this.host.wreck(v, attacker ?? driver);
    }
    return true;
  }

  // The separation normal points away from the obstacle. Project its
  // opposite onto the chassis axes, independently for each participant.
  dent(v, nx, nz, speed) {
    if (!v.health || speed <= 3) return;
    const side = -nx * v.cos + nz * v.sin;
    const nose = nx * v.sin + nz * v.cos;
    const zone = Math.abs(nose) >= Math.abs(side)
      ? (nose > 0 ? 'front' : 'rear') : (side > 0 ? 'right' : 'left');
    // Tune the crush range to each vehicle's attainable closing speeds.
    // Repeated hits add less deformation once a panel is already folded.
    const force = clamp((speed - 3) / (0.9 * v.top - 3), 0, 1);
    const previous = v.crush[zone] || 0;
    v.crush[zone] = round(Math.max(force, previous + (1 - previous) * force * 0.5));
  }

  crash(v, x, z, speed) {
    if (speed < 4 || v.crashAt > this.time) return;
    v.crashAt = this.time + 0.18;
    this.host.emit({ type: 'crash', p: [round(x), 0.65, round(z)], speed: round(speed) });
  }

  wall(v, nx, nz, depth, c) {
    const wasAlive = v.health > 0;
    const speed = Math.max(0, -v.vx * nx - v.vz * nz);
    const reach = v.hx * Math.abs(nx * v.cos - nz * v.sin) + v.hz * Math.abs(nx * v.sin + nz * v.cos);
    const x = v.x - nx * (reach - depth), z = v.z - nz * (reach - depth);
    const driver = this.host.players.get(v.owner);
    if (c && v.health && (c.partId != null || c.propId != null || c.tankId != null)) {
      // Tracks and hydraulics can keep pushing from a dead stop.
      const push = v.kind !== 'car' && !v.controls?.brake && v.controls?.gas > 0
        ? 4 * v.controls.gas * Math.max(0, nx * v.sin + nz * v.cos) : 0;
      const pivot = v.kind === 'dozer' ? Math.abs(v.steer) * v.hz : 0;
      const impact = Math.max(speed, push, pivot);
      if (impact > 0 && this.host.crush(c, v, impact, nx, nz)) {
        // The host may defer rebuilding its collision array until after step().
        this.cleared.add(c);
        if (!v.health) return;
        const resistance = c.container ? 0.95 : c.kind === 'glass' ? 0.04 : c.partId != null ? 0.32 : 0.1;
        const hardness = c.container ? 0.95 : HARDNESS[c.kind] ?? 0;
        this.dent(v, nx, nz, speed * hardness);
        const cost = resistance / v.mass;
        v.vx += nx * speed * cost;
        v.vz += nz * speed * cost;
        this.crash(v, x, z, speed);
        if (speed > 5) this.hit(v.id, speed * cost * 6, driver);
        return;
      }
    }
    v.x += nx * depth;
    v.z += nz * depth;
    // Tank explosions can synchronously wreck the vehicle inside crush().
    if (wasAlive && !v.health) return;
    this.dent(v, nx, nz, speed);
    v.vx += nx * speed * (speed > 3 ? 1.22 : 1);
    v.vz += nz * speed * (speed > 3 ? 1.22 : 1);
    this.crash(v, x, z, speed);
    if (speed > 4) this.hit(v.id, (speed * speed - 16) * 0.34, driver);
  }

  environment(v) {
    const { bounds: b, colliders } = this.host.world;
    // The moving cutting edge can shear a panel even at zero throttle.
    const lifting = v.health && v.controls?.tool && v.tool > 0 && v.tool < 1;
    const edge = lifting && { ...v, hz: 0.35, x: v.x - v.sin * v.hz, z: v.z - v.cos * v.hz };
    if (edge) orient(edge, v.yaw);
    const height = v.kind === 'loader' ? 0.35 + 1.65 * v.tool : 0.5 + 0.87 * v.tool;
    // crush() may remove a collider synchronously.
    for (let i = colliders.length - 1; i >= 0; i--) {
      const c = colliders[i];
      if (!c || c.vehicleId != null || c.y - c.hy >= v.height || c.y + c.hy <= 0.04 || this.cleared.has(c)) continue;
      if (edge && !c.indestructible && Math.abs(c.y - height) < c.hy + 0.4 && contact(edge, c) &&
          this.host.crush(c, v, 3)) {
        this.cleared.add(c);
        continue;
      }
      const n = contact(v, c);
      if (n) this.wall(v, n.x, n.z, n.depth, c);
    }
    if (v.x - v.ax < b.minX) this.wall(v, 1, 0, b.minX + v.ax - v.x);
    if (v.x + v.ax > b.maxX) this.wall(v, -1, 0, v.x + v.ax - b.maxX);
    if (v.z - v.az < b.minZ) this.wall(v, 0, 1, b.minZ + v.az - v.z);
    if (v.z + v.az > b.maxZ) this.wall(v, 0, -1, v.z + v.az - b.maxZ);
  }

  collide(a, b, n) {
    const share = b.mass / (a.mass + b.mass);
    const closing = (b.vx - a.vx) * n.x + (b.vz - a.vz) * n.z;
    const impulse = Math.max(0, closing) * 1.25;
    const offset = (a.x - b.x) * n.z - (a.z - b.z) * n.x;
    const spin = clamp(offset * impulse * 0.09, -3, 3);
    // Credit a parked vehicle pushed into a pedestrian to the rammer.
    if (closing > 0 && !moving(a) && a.driver == null) a.owner = b.owner;
    if (closing > 0 && !moving(b) && b.driver == null) b.owner = a.owner;
    a.x += n.x * n.depth * share; a.z += n.z * n.depth * share;
    b.x -= n.x * n.depth * (1 - share); b.z -= n.z * n.depth * (1 - share);
    a.vx += n.x * impulse * share; a.vz += n.z * impulse * share;
    b.vx -= n.x * impulse * (1 - share); b.vz -= n.z * impulse * (1 - share);
    a.spin += spin * share; b.spin += spin * (1 - share);
    // Use each body's change in normal speed before restitution. A light
    // car folds more than the much heavier machine it slams into.
    this.dent(a, n.x, n.z, closing * share);
    this.dent(b, -n.x, -n.z, closing * (1 - share));
    if (closing > 4) {
      this.crash(a, (a.x + b.x) / 2, (a.z + b.z) / 2, closing);
      const damage = (closing * closing - 16) * 0.48;
      this.hit(a.id, damage * share, this.host.players.get(b.owner));
      this.hit(b.id, damage * (1 - share), this.host.players.get(a.owner));
    }
    this.environment(a);
    this.environment(b);
  }

  pedestrians(v) {
    const driver = this.host.players.get(v.owner);
    if (!driver || !v.health) {
      v.hits.clear();
      return;
    }
    const target = { hx: 0.3, hz: 0.3 };
    for (const p of this.host.players.values()) {
      target.x = p.x;
      target.z = p.z;
      const n = p.alive && p.vehicle == null && p.team !== driver.team && p.y < v.height && contact(v, target);
      if (!n) {
        v.hits.delete(p.id);
        continue;
      }
      // Include the sweep of a turning blade. Only motion into the target
      // counts, so running alongside a fast car is not a full-speed hit.
      const turn = v.yawRate || 0;
      const vx = v.vx + turn * (p.z - v.z), vz = v.vz - turn * (p.x - v.x);
      const speed = -(vx * n.x + vz * n.z);
      if (speed < 1.5 || v.hits.has(p.id)) continue;
      v.hits.add(p.id);
      const damage = speed ** 2 * Math.sqrt(v.mass);
      const kick = Math.min(speed * 1.1, 12);
      const shove = [-n.x * kick, Math.min(4, 1 + speed * 0.3), -n.z * kick];
      this.host.damage(p, damage, driver, 'runover', false, undefined, shove);
      this.crash(v, p.x, p.z, speed);
      const loss = 0.08 / (v.mass + 0.08) * speed;
      v.vx += n.x * loss;
      v.vz += n.z * loss;
    }
  }

  step(dt) {
    if (!Number.isFinite(dt) || dt <= 0 || this.host.phase !== 'live') return;
    this.time += dt;
    const fleet = [...this.vehicles.values()];
    for (const c of this.cleared) {
      if (!fleet.some(v => contact(v, c))) this.cleared.delete(c);
    }
    for (const v of fleet) {
      if (!v.health && this.time + 1e-8 >= v.replaceAt) {
        const fresh = create(v.spot);
        if (this.available(fresh, fresh.height, v)) Object.assign(v, fresh);
      }
      if (v.driver == null) continue;
      const p = this.host.players.get(v.driver);
      if (!p || p.vehicle !== v.id) v.driver = v.controls = null;
      else if (!p.alive) this.exit(p, true);
      else if (v.controls?.expires < this.time) v.controls = null;
    }
    // At top speed a car travels at most 40 cm per substep at 20 Hz.
    const elapsed = Math.min(0.25, dt), steps = Math.ceil(elapsed * 60);
    for (let i = 0; i < steps; i++) {
      for (const v of fleet) {
        if (v.driver == null && !moving(v) && !v.tool && !v.steer) continue;
        drive(v, elapsed / steps);
        this.environment(v);
      }
      for (let j = 0; j < fleet.length; j++) {
        const a = fleet[j];
        for (let k = j + 1; k < fleet.length; k++) {
          const b = fleet[k];
          if (!moving(a) && !moving(b) && !a.steer && !b.steer) continue;
          const n = contact(a, b);
          if (n) this.collide(a, b, n);
        }
      }
      for (const v of fleet) {
        v.speed = moving(v) ? forward(v) : 0;
        if (!moving(v) && v.driver == null) v.owner = null;
        if (moving(v) || v.yawRate || v.hits.size) this.pedestrians(v);
        if (v.driver != null) sync(this.host.players.get(v.driver), v);
      }
    }
  }
}
