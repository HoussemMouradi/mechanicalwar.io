const TANK_RADIUS = 0.48;
const TANK_HEIGHT = 1.8;
const REPLACEMENT_DELAY = 120;
const BURN_INTERVAL = 0.5;
const BURN_DAMAGE = 14;
const TIME_EPSILON = 1e-8; // Account for accumulated fractional frame times.

function freshTank({ id, x, z }) {
  return { id, x, z, radius: TANK_RADIUS, height: TANK_HEIGHT, burning: false };
}

// Test the short path from a flame to a torso or a tank. A burning tank and
// its target may both have solid colliders enclosing the ends of this path.
function reaches(source, target, targetY, colliders = [], targetRadius = 0) {
  const dx = target.x - source.x, dy = targetY - source.y, dz = target.z - source.z;
  const radius = source.radius + targetRadius;
  if (dx * dx + dy * dy + dz * dz > radius * radius) return false;
  const minX = Math.min(source.x, target.x), maxX = Math.max(source.x, target.x);
  const minZ = Math.min(source.z, target.z), maxZ = Math.max(source.z, target.z);
  for (const c of colliders) {
    if (c.x - c.hx > maxX || c.x + c.hx < minX || c.z - c.hz > maxZ || c.z + c.hz < minZ) continue;
    if (c.hx === TANK_RADIUS && c.hz === TANK_RADIUS &&
        ((c.x === source.x && c.z === source.z) || (c.x === target.x && c.z === target.z))) continue;
    // Clip the segment to each slab. Parallel axes only need containment.
    let near = 0, far = 1;
    for (const axis of ['x', 'y', 'z']) {
      const offset = c[axis] - source[axis], half = c['h' + axis];
      const delta = axis === 'x' ? dx : axis === 'y' ? dy : dz;
      if (delta === 0) {
        if (Math.abs(offset) > half) { near = 2; break; }
      } else {
        const center = offset / delta, extent = half / Math.abs(delta);
        near = Math.max(near, center - extent);
        far = Math.min(far, center + extent);
        if (near > far) break;
      }
    }
    if (near <= far && near < 0.995 && far > 0.005) return false;
  }
  return true;
}

/** Host-only simulation. All times are in seconds of match time. */
export class Fuel {
  constructor(host, spots) {
    this.host = host;
    this.tanks = new Map(spots.map(spot => [spot.id, freshTank(spot)]));
    this.replacements = new Map();
    this.fires = new Map();
    this.nextId = 0;
    this.time = 0;
    this.nextBurn = BURN_INTERVAL;
  }

  hit(id, damage, attacker) {
    const tank = this.tanks.get(id);
    if (!tank || !Number.isFinite(damage) || damage <= 0) return false;
    if (!tank.burning) {
      tank.burning = true;
      tank.attacker = attacker;
      tank.blastAt = this.time + 2.8;
    }
    // Big hits shorten the warning, but chain reactions still propagate in
    // stages. Additional hits must never postpone an imminent explosion.
    const shortened = Math.max(this.time + 0.35, tank.blastAt - damage / 60);
    tank.blastAt = Math.min(tank.blastAt, shortened);
    return true;
  }

  ignite(x, y, z, radius, duration, attacker) {
    if (![x, y, z, radius, duration].every(Number.isFinite) || radius <= 0 || duration <= 0) return;
    const id = 'fire' + this.nextId++;
    const fire = { id, x, y, z, radius, attacker, expires: this.time + duration };
    this.fires.set(id, fire);
    this.spread(fire);
    return id;
  }

  spread(source) {
    for (const tank of this.tanks.values()) {
      if (tank.burning) continue;
      const y = Math.max(0, Math.min(TANK_HEIGHT, source.y));
      if (reaches(source, tank, y, this.host.world?.colliders, TANK_RADIUS)) {
        this.hit(tank.id, BURN_DAMAGE, source.attacker);
      }
    }
  }

  burn() {
    const sources = [];
    for (const fire of this.fires.values()) {
      if (fire.expires + TIME_EPSILON >= this.time) sources.push(fire);
    }
    for (const tank of this.tanks.values()) {
      if (tank.burning) sources.push({ id: tank.id, x: tank.x, y: 0.9, z: tank.z, radius: 1.65, attacker: tank.attacker });
    }
    if (!sources.length || this.host.phase === 'end') return;
    const burned = new Set();
    for (const source of sources) {
      const { x, y, z, radius, attacker } = source;
      this.spread(source);
      // Overlapping pools deal a single tick per player. Like frags, fire
      // spares teammates and deals reduced damage to its owner.
      for (const player of this.host.players.values()) {
        if (!player.alive || burned.has(player)) continue;
        const self = player.id === attacker?.id;
        if (!self && player.team === attacker?.team) continue;
        if (!reaches(source, player, player.y + 0.8, this.host.world?.colliders)) continue;
        const owner = this.host.players.get(attacker?.id) ?? attacker ?? player;
        this.host.damage(player, BURN_DAMAGE * (self ? 0.6 : 1), owner, 'molotov', false);
        burned.add(player);
      }
      for (const animal of this.host.hunters.animals.values()) {
        if (!animal.hp || burned.has(animal)) continue;
        if (!reaches(source, animal, 0.65 * animal.size, this.host.world.colliders)) continue;
        burned.add(animal);
        this.host.hunters.hit(animal.id, BURN_DAMAGE, attacker);
      }
      this.host.scorch(x, y, z, radius, BURN_DAMAGE, attacker, source.id);
    }
  }

  step(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const end = this.time + dt;
    // Resolve fuses and damage pulses in order even when a frame spans both.
    while (this.time < end) {
      let next = Math.min(end, this.nextBurn);
      for (const tank of this.tanks.values()) {
        if (tank.burning) next = Math.min(next, tank.blastAt);
      }
      this.time = next;
      const due = next + TIME_EPSILON;
      for (const [id, entry] of this.replacements) {
        if (entry.at > due) continue;
        if (this.host.demolition?.occupied({ x: entry.x, y: TANK_HEIGHT / 2, z: entry.z,
          hx: TANK_RADIUS, hy: TANK_HEIGHT / 2, hz: TANK_RADIUS })) continue;
        this.tanks.set(id, freshTank(entry));
        this.replacements.delete(id);
      }
      for (const [id, tank] of this.tanks) {
        if (!tank.burning || tank.blastAt > due) continue;
        // The blast callback can hit nearby tanks, including this position.
        this.tanks.delete(id);
        this.replacements.set(id, { id, x: tank.x, z: tank.z, at: next + REPLACEMENT_DELAY });
        this.host.fuelBlast(tank, tank.attacker);
      }
      if (this.nextBurn <= due) {
        this.nextBurn += BURN_INTERVAL;
        this.burn();
      }
      for (const [id, fire] of this.fires) {
        if (fire.expires <= due) this.fires.delete(id);
      }
    }
  }

  state() {
    return {
      tanks: Array.from(this.tanks.values(), ({ id, x, z, burning }) => ({ id, x, z, burning })),
      fires: Array.from(this.fires.values(), ({ id, x, y, z, radius }) => ({ id, x, y, z, radius })),
    };
  }
}
