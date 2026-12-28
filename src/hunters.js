import { entryFraction } from './survival.js';

// The office stays a refuge even if every exterior wall is breached.
const OFFICE = { x: 0, y: 2, z: 0, hx: 40, hy: 2, hz: 28 };
export const outside = p => Math.abs(p.x) > OFFICE.hx || Math.abs(p.z) > OFFICE.hz;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const round = n => Math.round(n * 100) / 100;
const angle = n => Math.atan2(Math.sin(n), Math.cos(n));
const BITE = 0.6, CYCLE = 0.85, SPAWN_DELAY = 30;

const trails = [];
for (const z of [-1, 1]) {
  for (const x of [-1, 1]) {
    trails.push([[53, 20], [51, 6], [62, 2], [65, 14], [52, 28], [40, 43], [47, 29]]
      .map(([u, v]) => ({ x: x * u, z: z * v })));
  }
  trails.push([[0, 44], [0, 33], [16, 40], [25, 46], [0, 48], [-23, 41], [-9, 38]]
    .map(([u, v]) => ({ x: u * z, z: z * v })));
}

function spawn(i, home) {
  const variant = i % 3, size = [0.9, 1.1, 1][variant];
  const next = trails[i][1];
  const maxHp = Math.round(130 * size ** 2);
  return {
    id: 'raptor' + i, team: 0, variant, size, hp: maxHp, maxHp, ...home,
    yaw: Math.atan2(home.x - next.x, home.z - next.z), speed: 0,
    attack: 0, hurt: 0, dead: 0, cooldown: 1.5,
    trail: trails[i], waypoint: 1, target: null, search: null,
    nextSense: i * 0.03, nextPlan: 0, kickX: 0, kickZ: 0,
  };
}

function smooth(a, b, t) {
  const n = clamp((t - a) / (b - a), 0, 1);
  return n * n * (3 - 2 * n);
}

// Hit regions follow the same local -Z spine and bite phases as the mesh.
// The host can reproduce them without WebGL or trusting a client's headshot.
export function hunterBoxes(d) {
  if (!d.hp || d.dead) return [];
  const s = Math.sin(d.yaw), c = Math.cos(d.yaw), k = d.size;
  const bite = smooth(0.19, 0.59, d.attack) * (1 - smooth(0.63, 0.95, d.attack));
  const run = Math.min(1, d.speed / 8);
  const box = (forward, y, width, height, depth, head = false) => ({
    hunterId: d.id, head, x: d.x - k * s * forward, y: k * y, z: d.z - k * c * forward,
    hx: k * (width * Math.abs(c) + depth * Math.abs(s)), hy: k * height,
    hz: k * (width * Math.abs(s) + depth * Math.abs(c)),
  });
  return [
    box(1.98 + 0.52 * bite, 2.09 - 0.68 * bite - 0.2 * run * (1 - bite), 0.29, 0.35, 0.48, true),
    box(1.28 + 0.38 * bite, 1.77 - 0.4 * bite - 0.1 * run, 0.3, 0.32, 0.45),
    box(0.37 + 0.34 * bite, 1.52 - 0.18 * bite, 0.47, 0.49, 0.94),
    box(0.03, 0.6, 0.43, 0.56, 0.36),
    box(-1, 1.52, 0.21, 0.24, 0.65),
  ];
}

function sight(a, b, walls, margin = 0, vehicle) {
  const from = [a.x, a.y, a.z], to = [b.x, b.y, b.z];
  const x = (a.x + b.x) / 2, z = (a.z + b.z) / 2;
  const hx = Math.abs(a.x - b.x) / 2 + margin, hz = Math.abs(a.z - b.z) / 2 + margin;
  for (const wall of walls) {
    if (Math.abs(wall.x - x) > hx + wall.hx || Math.abs(wall.z - z) > hz + wall.hz) continue;
    if (vehicle && wall.vehicleId === vehicle) continue;
    if (entryFraction(from, to, wall, margin, 0.005) <= 1) return false;
  }
  return true;
}

// Closest point on a footprint, including the two long faces of a
// turning vehicle. For an embedded centre use the shallowest exit face.
function surface(p, wall) {
  const { hx, hz, cos = 1, sin = 0 } = wall.hull || wall;
  const dx = p.x - wall.x, dz = p.z - wall.z;
  const u = dx * cos - dz * sin, v = dx * sin + dz * cos;
  let x = clamp(u, -hx, hx), z = clamp(v, -hz, hz);
  const inside = x === u && z === v;
  if (inside) {
    if (hx - Math.abs(u) < hz - Math.abs(v)) x = u < 0 ? -hx : hx;
    else z = v < 0 ? -hz : hz;
  }
  const sx = wall.x + x * cos + z * sin, sz = wall.z - x * sin + z * cos;
  const dist = (inside ? -1 : 1) * Math.hypot(p.x - sx, p.z - sz);
  if (dist) return { x: sx, z: sz, dist, nx: (p.x - sx) / dist, nz: (p.z - sz) / dist };
  const axis = Math.abs(x) === hx ? Math.sign(x) : 0, end = axis ? 0 : Math.sign(z);
  return { x: sx, z: sz, dist, nx: axis * cos + end * sin, nz: -axis * sin + end * cos };
}

function visible(d, p, walls) {
  if (!p?.alive || !outside(p) || p.y > 1.9) return false;
  const eye = { x: d.x, y: 1.7 * d.size, z: d.z };
  return sight(eye, { x: p.x, y: p.y + (p.cr ? 0.7 : 1.15), z: p.z }, walls, 0, p.vehicle);
}

// Fast path is always a direct sweep. When a crate or shed blocks it,
// rasterize the live yard once per planning interval and share that grid.
class Routes {
  constructor(bounds, walls) {
    const { minX, maxX, minZ, maxZ } = bounds;
    const w = maxX - minX + 1, h = maxZ - minZ + 1;
    this.w = w;
    this.minX = minX;
    this.minZ = minZ;
    this.solid = new Uint8Array(w * h);
    this.queue = new Int32Array(w * h);
    this.parent = new Int32Array(w * h);
    for (const b of walls) {
      const left = Math.max(minX, Math.ceil(b.x - b.hx - 0.85));
      const right = Math.min(maxX, Math.floor(b.x + b.hx + 0.85));
      const end = Math.min(maxZ, Math.floor(b.z + b.hz + 0.85));
      for (let z = Math.max(minZ, Math.ceil(b.z - b.hz - 0.85)); z <= end; z++) {
        const row = (z - minZ) * w - minX;
        this.solid.fill(1, row + left, row + right + 1);
      }
    }
  }

  next(d, goal, walls) {
    const { w, minX, minZ, solid, queue, parent } = this;
    const start = Math.round(d.x - minX) + Math.round(d.z - minZ) * w;
    const x = Math.round(goal.x - minX), z = Math.round(goal.z - minZ);
    parent.fill(-1);
    queue[0] = parent[start] = start;
    let best = start, distance = Infinity, end = 1;
    // The closest reachable point also handles a player tight to a wall
    // or a target inside an unwalkable vehicle footprint.
    for (let i = 0; i < end && i < 5000; i++) {
      const cell = queue[i], col = cell % w, row = Math.floor(cell / w);
      const score = (col - x) ** 2 + (row - z) ** 2;
      if (score < distance) { best = cell; distance = score; }
      if (distance <= 1) break;
      for (const n of [cell - 1, cell + 1, cell - w, cell + w]) {
        if (solid[n] || parent[n] !== -1 || n % w === 0 || n % w === w - 1 || n < w || n >= solid.length - w) continue;
        parent[n] = cell;
        queue[end++] = n;
      }
    }
    // Smooth out grid corners by steering to the farthest visible cell.
    const from = { x: d.x, y: 1, z: d.z };
    for (let n = best; n !== start; n = parent[n]) {
      const p = { x: n % w + minX, y: 1, z: Math.floor(n / w) + minZ };
      if (sight(from, p, walls, 0.62 * d.size)) return p;
      // A round body touching a corner can already be inside the square
      // sweep margin. Allow its first clear step back onto the path.
      if (parent[n] === start && sight(from, p, walls, 0.62 * d.size * Math.SQRT1_2)) return p;
    }
    return null;
  }
}

export class Hunters {
  constructor(host) {
    this.host = host;
    this.time = 0;
    this.animals = new Map();
    if (!host.world.wildlife) return;
    for (const [i, trail] of trails.entries()) {
      const d = spawn(i, trail[0]);
      this.animals.set(d.id, d);
    }
  }

  list() {
    const state = [];
    for (const d of this.animals.values()) {
      if (!d.hp && d.respawn - this.time < SPAWN_DELAY - 3) continue;
      state.push({ id: d.id, x: round(d.x), z: round(d.z), yaw: round(d.yaw), size: d.size, variant: d.variant,
        speed: round(d.speed), attack: round(d.attack), hurt: round(d.hurt), dead: round(d.dead),
        hp: d.hp, maxHp: d.maxHp, alert: !!d.target });
    }
    return state;
  }

  hit(id, damage, attacker, head = false) {
    const d = this.animals.get(id);
    if (!d?.hp || !Number.isFinite(damage) || damage <= 0 || this.host.phase !== 'live') return false;
    d.hp = Math.max(0, Math.round(d.hp - damage));
    d.hurt = 1;
    if (!d.hp) {
      d.dead = 0.01;
      d.speed = d.attack = 0;
      d.target = null;
      d.respawn = this.time + SPAWN_DELAY;
      this.host.emit({ type: 'hunt', id, by: attacker?.id, head, p: [d.x, d.size * 1.5, d.z] });
    } else if (attacker && outside(attacker)) {
      d.search = { x: attacker.x, z: attacker.z, until: this.time + 6 };
      d.nextSense = d.nextPlan = 0;
    }
    return true;
  }

  noise(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !outside({ x, z })) return;
    for (const d of this.animals.values()) {
      if (!d.hp || d.target || Math.hypot(d.x - x, d.z - z) > 38) continue;
      d.search = { x, z, until: this.time + 6 };
      d.nextSense = d.nextPlan = 0;
    }
  }

  blast(wave, power, attacker) {
    this.noise(wave.origin[0], wave.origin[2]);
    for (const d of this.animals.values()) {
      if (!d.hp) continue;
      const body = hunterBoxes(d)[2], hit = wave.surface(body);
      if (!hit || !this.hit(d.id, power * 0.65 * hit.strength, attacker)) continue;
      const [x, , z] = wave.kick([body.x, body.y, body.z], 14 * hit.strength);
      d.kickX += x;
      d.kickZ += z;
    }
  }

  sense(d) {
    let target = null, nearest = Infinity;
    for (const p of this.host.players.values()) {
      const distance = Math.hypot(p.x - d.x, p.z - d.z);
      const score = distance - (p.id === d.target ? 4 : 0);
      if (score >= nearest || distance > (p.vehicle || d.search ? 35 : 28)) continue;
      if (!visible(d, p, this.walls)) continue;
      target = p;
      nearest = score;
    }
    if (d.target !== target?.id) d.nextPlan = 0;
    d.target = target?.id;
    if (target) d.search = { x: target.x, z: target.z, until: this.time + 4 };
    d.nextSense = this.time + 0.22;
  }

  route(d, goal, vehicle) {
    const start = { x: d.x, y: 1, z: d.z }, end = { x: goal.x, y: 1, z: goal.z };
    if (sight(start, end, this.walls, 0.62 * d.size, vehicle)) {
      d.nextPlan = 0;
      return goal;
    }
    if (this.time >= d.nextPlan) {
      this.routes ??= new Routes(this.host.world.bounds, this.walls);
      d.corner = this.routes.next(d, goal, this.walls);
      d.nextPlan = this.time + 0.35;
    }
    return d.corner || d;
  }

  bite(d) {
    const p = this.host.players.get(d.victim);
    if (!visible(d, p, this.walls)) return;
    const vehicle = this.host.driving.vehicles.get(p.vehicle);
    const point = vehicle ? surface(d, { x: vehicle.x, z: vehicle.z, hull: vehicle }) : p;
    const dx = point.x - d.x, dz = point.z - d.z, length = Math.hypot(dx, dz);
    // Commit to the facing at windup. A sidestep, new cover or a jump
    // out of reach can evade the lunge right up to the contact frame.
    if (length > 2.9 * d.size + 0.3 || p.y > 1.6 * d.size ||
        -(dx * Math.sin(d.yaw) + dz * Math.cos(d.yaw)) < 0.67 * length) return;
    if (!sight({ x: d.x, y: 0.9, z: d.z }, { x: point.x, y: 0.9, z: point.z }, this.walls, 0.08, p.vehicle)) return;
    if (vehicle) {
      this.host.driving.hit(vehicle.id, 41 * d.size, d);
      return;
    }
    const push = 5 * d.size / Math.max(0.1, length);
    this.host.damage(p, 35 * d.size, d, 'raptor', false, undefined, undefined, [dx * push, 2, dz * push]);
  }

  steer(d, dt) {
    d.cooldown = Math.max(0, d.cooldown - dt);
    if (d.attack > 0) {
      const next = d.attack + dt / CYCLE;
      if (d.attack < BITE && next >= BITE) this.bite(d);
      if (!d.hp) return;
      d.speed = next > 0.3 && next < BITE ? d.lunge : 0;
      d.attack = next < 1 ? next : 0;
      return;
    }
    if (this.time >= d.nextSense) this.sense(d);
    const player = this.host.players.get(d.target);
    if (d.search && (this.time > d.search.until || Math.hypot(d.x - d.search.x, d.z - d.search.z) < 1)) d.search = null;
    const vehicle = this.host.driving.vehicles.get(player?.vehicle);
    const goal = vehicle ? surface(d, { x: vehicle.x, z: vehicle.z, hull: vehicle })
      : player || d.search || d.trail[d.waypoint];
    const distance = Math.hypot(goal.x - d.x, goal.z - d.z);
    // Teeth can reach a target standing closer to a wall than the full
    // body fits. Check the jaw path before requesting a walkable route.
    const inReach = player && distance <= 3.45 * d.size &&
      sight({ x: d.x, y: 0.9, z: d.z }, { x: goal.x, y: 0.9, z: goal.z }, this.walls, 0.08, vehicle?.id);
    const point = inReach ? goal : this.route(d, goal, vehicle?.id);
    if (!player && !d.search && (distance < 1.2 || point === d)) {
      d.waypoint = (d.waypoint + 1) % d.trail.length;
      d.nextPlan = 0;
    }
    const turn = point === d ? 0 : angle(Math.atan2(d.x - point.x, d.z - point.z) - d.yaw);
    d.yaw = angle(d.yaw + clamp(turn, -dt * 4.2, dt * 4.2));
    if (inReach && !d.cooldown && Math.abs(turn) < 0.3) {
      d.attack = 0.01;
      d.lunge = clamp((distance - 2.2 * d.size) / (0.3 * CYCLE), 0, 3 * d.size);
      d.victim = player.id;
      d.speed = 0;
      d.cooldown = 1.85;
      return;
    }
    const pace = player ? 8.1 / Math.sqrt(d.size) : d.search ? 5.7 : 1.85 / d.size;
    const stop = point === d || (inReach && distance < 2.7 * d.size);
    const speed = stop ? 0 : pace * Math.max(0, Math.cos(turn));
    d.speed += clamp(speed - d.speed, -dt * 25, dt * 13);
  }

  move(d, dt) {
    const r = 0.62 * d.size;
    d.x += (d.kickX - Math.sin(d.yaw) * d.speed) * dt;
    d.z += (d.kickZ - Math.cos(d.yaw) * d.speed) * dt;
    const drag = Math.exp(-5 * dt);
    d.kickX *= drag;
    d.kickZ *= drag;
    for (const other of this.animals.values()) {
      if (other === d || !other.hp) continue;
      const dx = d.x - other.x, dz = d.z - other.z;
      const gap = Math.hypot(dx, dz), spacing = 0.86 * (d.size + other.size);
      if (gap > 0 && gap < spacing) {
        const push = (spacing - gap) * Math.min(0.5, dt * 9) / gap;
        d.x += dx * push;
        d.z += dz * push;
      }
    }
    for (const wall of this.walls) {
      if (Math.abs(d.x - wall.x) > wall.hx + r || Math.abs(d.z - wall.z) > wall.hz + r) continue;
      const point = surface(d, wall);
      if (point.dist >= r) continue;
      const { nx, nz } = point;
      d.x = point.x + nx * r;
      d.z = point.z + nz * r;
      const v = wall.hull;
      if (!v?.health || d.ramUntil > this.time) continue;
      const speed = nx * (v.vx + v.spin * (point.z - wall.z)) + nz * (v.vz - v.spin * (point.x - wall.x));
      if (speed < 2) continue;
      d.ramUntil = this.time + 0.5;
      d.kickX = nx * speed;
      d.kickZ = nz * speed;
      this.hit(d.id, speed ** 2 * Math.sqrt(v.mass), this.host.players.get(v.owner));
    }
    const b = this.host.world.bounds;
    d.x = clamp(d.x, b.minX + r, b.maxX - r);
    d.z = clamp(d.z, b.minZ + r, b.maxZ - r);
  }

  respawn(d) {
    const home = d.trail.find(p => {
      for (const q of this.host.players.values()) if (q.alive && Math.hypot(p.x - q.x, p.z - q.z) < 12) return false;
      for (const q of this.animals.values()) if (q.hp && Math.hypot(p.x - q.x, p.z - q.z) < 5) return false;
      return !this.walls.some(b => surface(p, b).dist < 1.5);
    });
    // A crowded nest stays empty until a safe spawn is available.
    if (home) this.animals.set(d.id, spawn(trails.indexOf(d.trail), home));
  }

  step(dt) {
    if (!this.animals.size || !Number.isFinite(dt) || dt <= 0 || this.host.phase !== 'live') return;
    const { world, driving } = this.host;
    this.walls = world.colliders.filter(b => !b.vehicleId && b.y - b.hy < 2.45 && b.y + b.hy > 0.15 &&
      (Math.abs(b.x) + b.hx > OFFICE.hx || Math.abs(b.z) + b.hz > OFFICE.hz));
    const vehicles = [];
    for (const v of driving.vehicles.values()) {
      const b = { vehicleId: v.id, y: v.height / 2, hy: v.height / 2, hx: v.ax, hz: v.az, hull: v };
      vehicles.push(b);
      this.walls.push(b);
    }
    this.walls.push(OFFICE);
    // Resolve fast traffic in short substeps between the previous and
    // current host poses. Never sweep a respawning car across the district.
    const steps = Math.ceil(dt / 0.04), h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.time += h;
      if (!this.gridUntil || this.gridUntil <= this.time) {
        this.routes = null;
        this.gridUntil = this.time + 0.4;
      }
      for (const b of vehicles) {
        const v = b.hull, before = dt - (i + 1) * h;
        b.x = v.x - v.vx * before;
        b.z = v.z - v.vz * before;
      }
      for (const d of this.animals.values()) {
        d.hurt = Math.max(0, d.hurt - h * 4);
        if (!d.hp) {
          d.dead = Math.min(1, d.dead + h * 1.4);
          if (this.time >= d.respawn) this.respawn(d);
          continue;
        }
        this.steer(d, h);
        this.move(d, h);
      }
    }
  }
}
