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
  // Moment of inertia of a rectangular chassis rotating about its centre.
  v.inertia = v.mass * (v.hx ** 2 + v.hz ** 2) / 3;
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

// Project the supporting corner (or a nearly parallel face) onto the
// contact tangent (nz, -nx). A 2 cm tolerance keeps flush hits stable.
function support(box, nx, nz, sign) {
  const { x, z, hx, hz, cos = 1, sin = 0 } = box;
  const dx = nx * cos - nz * sin, dz = nx * sin + nz * cos;
  let centre = x * nz - z * nx, half = 0;
  if (Math.abs(dx) * hx < 0.01) half += hx * Math.abs(dz);
  else centre += sign * Math.sign(dx) * hx * dz;
  if (Math.abs(dz) * hz < 0.01) half += hz * Math.abs(dx);
  else centre -= sign * Math.sign(dz) * hz * dx;
  return { lo: centre - half, hi: centre + half };
}

function contactPoint(a, b, nx, nz, depth = 0) {
  const reach = a.hx * Math.abs(nx * a.cos - nz * a.sin) + a.hz * Math.abs(nx * a.sin + nz * a.cos);
  const plane = a.x * nx + a.z * nz - reach + depth;
  const face = support(a, nx, nz, -1);
  const other = b ? support(b, nx, nz, 1) : face;
  // Clip against the reference face. At deep overlap the nearest corner
  // may have travelled just past the end of the face during this substep.
  const lo = Math.max(face.lo, other.lo), hi = Math.min(face.hi, other.hi);
  const ref = face.hi > face.lo ? face : other;
  const tangent = clamp((lo + hi) / 2, ref.lo, ref.hi);
  return { x: plane * nx + tangent * nz, z: plane * nz - tangent * nx };
}

// The same signed lever arm converts yaw to contact velocity and an impulse
// to torque. A corner is easier to deflect than the centre of a bumper.
const lever = (v, p, nx, nz) => (p.z - v.z) * nx - (p.x - v.x) * nz;
const velocity = (v, p, nx, nz) => v.vx * nx + v.vz * nz + v.spin * lever(v, p, nx, nz);
const inverseMass = (v, p, nx, nz) => 1 / v.mass + lever(v, p, nx, nz) ** 2 / v.inertia;

function sync(p, v) {
  p.x = v.x; p.y = 0; p.z = v.z; p.yaw = v.yaw;
  p.pitch = p.cr = p.mv = p.reload = 0;
  p.g = 1;
}

function drive(v, dt) {
  const { gas = 0, steer = 0, brake, tool } = v.controls || {};
  const car = v.kind === 'car', tracked = v.kind === 'dozer';
  if (!car) v.tool = clamp(v.tool + (tool ? 1.5 : -1.2) * dt, 0, 1);

  let along = forward(v);
  let slide = v.vx * v.cos - v.vz * v.sin;
  const target = brake ? 0 : gas * v.top * (gas < 0 ? 0.47 : 1);
  const limit = brake ? 15 : !gas ? 2.6 : along * gas < 0 ? 14 : v.accel;
  const accel = clamp((target - along) / dt, -limit, limit);
  along += accel * dt;

  if (tracked) {
    // Independent track drives can pivot the dozer from rest.
    v.steer += clamp(steer - v.steer, -5 * dt, 5 * dt);
    v.spin += clamp(v.steer * v.turn - v.spin, -6 * dt, 6 * dt);
    slide -= clamp(slide, -16 * dt, 16 * dt);
  } else {
    // A two-axle bicycle model. Use the wheel positions and steering angles
    // from fleet.js. Limit lock at speed to keep full keyboard inputs usable.
    const front = car ? -1.3 : -1.08, rear = car ? 1.3 : 1.31;
    const lock = car ? 0.419 : -0.282;
    const angle = Math.atan2((rear - front) * v.turn, Math.abs(along));
    const demand = steer * Math.min(1, angle / Math.abs(lock));
    v.steer += clamp(demand - v.steer, -5 * dt, 5 * dt);
    const cos = Math.cos(lock * v.steer), sin = Math.sin(lock * v.steer);

    // Cap combined tyre forces. Resolve the lateral velocity at each axle,
    // including the part due to chassis rotation. Space locks the car's rear
    // wheels so the tail steps out, with grip returning on release.
    const grip = Math.sqrt((car ? 22 : 19) ** 2 - accel ** 2);
    const frontGrip = grip * rear / (rear - front);
    const rearGrip = (grip - frontGrip) * (car && brake ? 0.28 : 1);
    const frontSlip = slide + v.spin * front;
    const rearSlip = slide + v.spin * rear;
    const df = -clamp(10 * (car ? cos * frontSlip + sin * along : frontSlip), -frontGrip, frontGrip) * dt;
    const dr = -clamp(10 * (car ? rearSlip : cos * rearSlip + sin * along), -rearGrip, rearGrip) * dt;
    const fx = car ? df * cos : df, rx = car ? dr : dr * cos;
    slide += fx + rx;
    along += (car ? df : dr) * sin;
    v.spin += (front * fx + rear * rx) * v.mass / v.inertia;
    v.spin *= Math.exp(-dt);
  }

  if (Math.abs(v.spin) < 0.001) v.spin = 0;
  if (Math.abs(slide) < 0.01) slide = 0;
  v.vx = slide * v.cos - along * v.sin;
  v.vz = -slide * v.sin - along * v.cos;
  v.x += v.vx * dt;
  v.z += v.vz * dt;
  orient(v, v.yaw + v.spin * dt);
}

export class Driving {
  constructor(host, spots) {
    this.host = host;
    this.time = 0;
    this.vehicles = new Map(spots.map(spot => [spot.id, create(spot)]));
    this.cleared = new Set();
    this.freight = [];
  }

  holdFreight({ x, z, hx, hz }, duration) {
    this.freight.push({ x, z, hx, hz, until: this.time + duration });
  }

  list() {
    return Array.from(this.vehicles.values(), v => ({
      id: v.id, kind: v.kind, x: round(v.x), z: round(v.z), yaw: round(v.yaw),
      speed: round(v.speed), spin: round(v.spin), driver: v.driver, steer: round(v.steer), tool: round(v.tool),
      slide: round(v.vx * v.cos - v.vz * v.sin), locked: v.kind === 'car' && !!v.controls?.brake,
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
    for (const c of this.freight) if (contact(path, c)) return false;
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
    for (const c of this.freight) if (contact(box, c)) return false;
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

  // Impulse in tonne-metres per second, applied at a world-space point.
  impulse(v, x, z, p = v) {
    v.vx += x / v.mass;
    v.vz += z / v.mass;
    v.spin += lever(v, p, x, z) / v.inertia;
    v.speed = forward(v);
  }

  resolve(a, b, p, nx, nz, impulse, friction) {
    if (impulse <= 0) return;
    // Solve normal and tangent together. An off-centre friction impulse
    // also changes normal speed through yaw, which must not pull a corner
    // back through the wall. Clamp the solution to the Coulomb cone.
    const tx = nz, tz = -nx;
    const slip = velocity(a, p, tx, tz) - (b ? velocity(b, p, tx, tz) : 0);
    const nn = inverseMass(a, p, nx, nz) + (b ? inverseMass(b, p, nx, nz) : 0);
    const tt = inverseMass(a, p, tx, tz) + (b ? inverseMass(b, p, tx, tz) : 0);
    const nt = lever(a, p, nx, nz) * lever(a, p, tx, tz) / a.inertia +
      (b ? lever(b, p, nx, nz) * lever(b, p, tx, tz) / b.inertia : 0);
    const ratio = nt / nn;
    const drag = clamp(-(slip + nt * impulse) / (tt - nt * ratio),
      -friction * impulse / (1 - friction * ratio), friction * impulse / (1 + friction * ratio));
    const normal = impulse - ratio * drag;
    const x = nx * normal + tx * drag, z = nz * normal + tz * drag;
    this.impulse(a, x, z, p);
    if (b) this.impulse(b, -x, -z, p);
  }

  wall(v, nx, nz, depth, c) {
    const wasAlive = v.health > 0;
    const p = contactPoint(v, c, nx, nz, depth);
    const closing = Math.max(0, -velocity(v, p, nx, nz));
    const mass = 1 / inverseMass(v, p, nx, nz);
    // Host.crush uses total vehicle mass. Pass the equivalent speed that
    // delivers this contact's kinetic energy, excluding free rotation.
    const speed = closing * Math.sqrt(mass / v.mass);
    const driver = this.host.players.get(v.owner);
    if (c && v.health && (c.partId != null || c.propId != null || c.tankId != null)) {
      // Tracks and hydraulics can keep pushing from a dead stop.
      const push = v.kind !== 'car' && !v.controls?.brake && v.controls?.gas > 0
        ? 4 * v.controls.gas * Math.max(0, nx * v.sin + nz * v.cos) : 0;
      const pivot = v.kind === 'dozer' ? Math.abs(v.steer) * v.hz : 0;
      const impact = Math.max(speed, push, pivot);
      if (impact > 0 && this.host.crush(c, v, impact, nx, nz, p)) {
        // The host may defer rebuilding its collision array until after step().
        this.cleared.add(c);
        if (!v.health) return;
        const resistance = c.container ? 0.95 : c.kind === 'glass' ? 0.04 : c.partId != null ? 0.32 : 0.1;
        const hardness = c.container ? 0.95 : HARDNESS[c.kind] ?? 0;
        this.dent(v, nx, nz, speed * hardness);
        const cost = resistance / v.mass;
        this.resolve(v, null, p, nx, nz, closing * mass * cost, 0.12);
        this.crash(v, p.x, p.z, speed);
        if (speed > 5) this.hit(v.id, speed * cost * 6, driver);
        return;
      }
    }
    v.x += nx * depth;
    v.z += nz * depth;
    // Tank explosions can synchronously wreck the vehicle inside crush().
    if (wasAlive && !v.health) return;
    this.dent(v, nx, nz, speed);
    const bounce = speed > 3 ? 1.18 : 1;
    this.resolve(v, null, p, nx, nz, closing * mass * bounce, c?.kind === 'metal' ? 0.18 : 0.32);
    this.crash(v, p.x, p.z, speed);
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
      // Load stacked freight through the base. A cab grazing the top at
      // the seam must not deliver a second full-energy blade impact.
      if (c.container && c.y - c.hy > height && this.host.world.parts?.[c.partId]?.supports?.length) continue;
      const blade = edge && !c.indestructible && Math.abs(c.y - height) < c.hy + 0.4 && contact(edge, c);
      if (blade && this.host.crush(c, v, 3, v.sin, v.cos, contactPoint(edge, c, blade.x, blade.z, blade.depth))) {
        this.cleared.add(c);
        continue;
      }
      const n = contact(v, c);
      if (n) this.wall(v, n.x, n.z, n.depth, c);
    }
    // Collapsing freight absorbs inward motion once. Preserve steering,
    // sliding and reverse without counting a fresh crash every substep.
    for (const c of this.freight) {
      const n = contact(v, c);
      if (!n) continue;
      v.x += n.x * n.depth;
      v.z += n.z * n.depth;
      const p = contactPoint(v, c, n.x, n.z);
      const closing = -velocity(v, p, n.x, n.z);
      if (closing > 0) {
        const impulse = closing / inverseMass(v, p, n.x, n.z);
        this.impulse(v, n.x * impulse, n.z * impulse, p);
      }
    }
    if (v.x - v.ax < b.minX) this.wall(v, 1, 0, b.minX + v.ax - v.x);
    if (v.x + v.ax > b.maxX) this.wall(v, -1, 0, v.x + v.ax - b.maxX);
    if (v.z - v.az < b.minZ) this.wall(v, 0, 1, b.minZ + v.az - v.z);
    if (v.z + v.az > b.maxZ) this.wall(v, 0, -1, v.z + v.az - b.maxZ);
  }

  collide(a, b, n) {
    const share = b.mass / (a.mass + b.mass);
    a.x += n.x * n.depth * share; a.z += n.z * n.depth * share;
    b.x -= n.x * n.depth * (1 - share); b.z -= n.z * n.depth * (1 - share);
    const p = contactPoint(a, b, n.x, n.z);
    const closing = velocity(b, p, n.x, n.z) - velocity(a, p, n.x, n.z);
    if (closing > 0) {
      // Credit a parked vehicle pushed into a pedestrian to the rammer.
      if (!moving(a) && a.driver == null) a.owner = b.owner;
      if (!moving(b) && b.driver == null) b.owner = a.owner;
      const mass = 1 / (inverseMass(a, p, n.x, n.z) + inverseMass(b, p, n.x, n.z));
      const impulse = mass * closing;
      this.resolve(a, b, p, n.x, n.z, impulse * (closing > 3 ? 1.2 : 1), 0.22);
      // Only the normal impulse before restitution folds the bodywork.
      this.dent(a, n.x, n.z, impulse / a.mass);
      this.dent(b, -n.x, -n.z, impulse / b.mass);
      if (closing > 4) {
        this.crash(a, p.x, p.z, closing);
        const damage = (closing * closing - 16) * mass * 0.48;
        this.hit(a.id, damage / a.mass, this.host.players.get(b.owner));
        this.hit(b.id, damage / b.mass, this.host.players.get(a.owner));
      }
    }
    // If one chassis is pinned against a wall, that wall can undo the
    // mass-weighted separation. Project the remaining overlap onto the free
    // vehicle and stop it pushing through the pinned one on the next step.
    const ax = a.x, az = a.z, bx = b.x, bz = b.z;
    this.environment(a);
    this.environment(b);
    const blockedA = (ax - a.x) * n.x + (az - a.z) * n.z;
    const blockedB = (b.x - bx) * n.x + (b.z - bz) * n.z;
    const depth = blockedA + blockedB;
    if (depth > 0.0001 && Math.min(blockedA, blockedB) <= 0) {
      const free = blockedA > 0 ? b : a;
      const sign = free === a ? 1 : -1;
      const nx = n.x * sign, nz = n.z * sign;
      free.x += depth * nx;
      free.z += depth * nz;
      const speed = -velocity(free, p, nx, nz);
      if (speed > 0) {
        const correction = speed / inverseMass(free, p, nx, nz);
        this.impulse(free, nx * correction, nz * correction, p);
      }
      this.environment(free);
    }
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
      const point = contactPoint(v, target, n.x, n.z);
      const speed = -velocity(v, point, n.x, n.z);
      if (speed < 1.5 || v.hits.has(p.id)) continue;
      v.hits.add(p.id);
      const damage = speed ** 2 * Math.sqrt(v.mass);
      const kick = Math.min(speed * 1.1, 12);
      const shove = [-n.x * kick, Math.min(4, 1 + speed * 0.3), -n.z * kick];
      this.host.damage(p, damage, driver, 'runover', false, undefined, shove);
      this.crash(v, p.x, p.z, speed);
      const impulse = speed / (1 / 0.08 + inverseMass(v, point, n.x, n.z));
      this.impulse(v, n.x * impulse, n.z * impulse, point);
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
      const start = this.time - elapsed + i * elapsed / steps;
      for (let k = this.freight.length - 1; k >= 0; k--) {
        if (this.freight[k].until <= start) this.freight.splice(k, 1);
      }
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
        if (moving(v) || v.hits.size) this.pedestrians(v);
        if (v.driver != null) sync(this.host.players.get(v.driver), v);
      }
    }
  }
}
