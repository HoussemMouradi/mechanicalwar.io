import { Demolition, fleetSpots, tankSpots, propBox } from './demolition.js';
import { Driving } from './driving.js';
import { Hunters, hunterBoxes } from './hunters.js';
import { Fuel } from './fuel.js';
import { MAX_HP, TEAM_LIMIT, SCORE_TO_WIN, RESPAWN_DELAY, WEAPONS, PROPS, TEAMS, CHARACTERS } from './config.js';
import { stepProp } from './prop-physics.js';
import { SUPPLIES, SUPPLY_SPOTS, GRENADE, freshVitals, clearSegment, entryFraction, stepGrenade } from './survival.js';

const PICK_RANGE = 2.8;
const JOIN_GRACE_MS = 45000, IDLE_TIMEOUT_MS = 10000;
const now = () => performance.now();
const r2 = v => Math.round(v * 100) / 100;

// Authoritative match state. Runs only on the hosting peer; every outcome is
// broadcast through `emit`, which also applies it locally on the host.
export class Host {
  constructor(game) {
    this.game = game;
    this.world = game.world;
    this.players = new Map();
    this.guns = new Map();
    this.props = new Map();
    this.supplies = new Map();
    this.supplyRespawns = new Map();
    this.grenades = new Map();
    this.nextGrenade = 0;
    this.cars = new Map();
    this.nextCar = 0;
    this.score = { 1: 0, 2: 0 };
    this.phase = 'live';
    this.phaseAt = 0;
    this.seed();
  }

  seed() {
    this.supplies.clear();
    this.supplyRespawns.clear();
    this.grenades.clear();
    SUPPLY_SPOTS.forEach((s, i) => this.supplies.set('s' + i, { id: 's' + i, ...s }));
    this.cars.clear();
    this.rockets = new Set();
    this.showroom = null;
    this.guns.clear();
    this.world.gunSpots.forEach((s, i) => {
      const w = WEAPONS[s.type];
      this.guns.set('g' + i, { id: 'g' + i, type: s.type, x: s.x, y: s.y, z: s.z, heldBy: null, ammo: w.mag, res: w.reserve });
    });
    this.props.clear();
    this.world.propSpots.forEach((s, i) => {
      this.props.set('p' + i, {
        id: 'p' + i, type: s.type, variant: s.variant, x: s.x, y: s.y, z: s.z, ry: s.ry, rx: 0, rz: 0,
        vx: 0, vy: 0, vz: 0, spin: 0, state: 'rest', heldBy: null, thrownBy: null, thrownAt: 0,
      });
    });
    this.driving = new Driving(this, fleetSpots);
    this.fuel = new Fuel(this, tankSpots);
    this.demolition = new Demolition(this);
    this.hunters = new Hunters(this);
    this.hunterHistory = [];
    this.lastDistrict = null;
  }

  district() {
    return { fleet: this.driving.list(), ...this.fuel.state() };
  }

  mapState() {
    return { district: this.district(), hunters: this.hunters.list(), broken: [...this.demolition.broken.keys()],
      dents: [...this.demolition.dents], scars: [...this.demolition.scars] };
  }

  crush(c, v, speed, nx = v.sin, nz = v.cos, point) {
    const driver = this.players.get(v.owner);
    const ram = v.kind !== 'car' && (v.controls?.tool || v.controls?.gas > 0);
    if (speed < 0.8) return false;
    // Normal kinetic energy in kJ. Tracks can keep applying pressure after
    // the chassis stops, while a glancing car impact retains its slide.
    const energy = 0.5 * v.mass * speed ** 2;
    const power = energy * 1.35 + (ram ? speed * 22 : 0);
    const kick = Math.min(12, speed * 0.7 + v.tool * 3);
    const impulse = [-nx * kick, 1 + 3 * v.tool, -nz * kick];
    const prop = this.props.get(c.propId);
    if (prop?.state === 'rest' && power < (prop.type === 'desk' ? 75 : 38)) {
      // At parking speeds furniture slides and tips instead of disintegrating.
      this.launch(prop, driver?.id, [prop.x, prop.y, prop.z], impulse, kick, false);
      return true;
    }
    const height = v.kind === 'car' ? 0.62 : v.kind === 'loader' ? 0.35 + 1.65 * v.tool : 0.5 + 0.87 * v.tool;
    const contact = point && [point.x, height, point.z];
    return this.demolition.hit(c, power, driver, [v.x, height, v.z], impulse, contact);
  }

  scorch(x, y, z, radius, damage, attacker, source) {
    const origin = [x, y, z];
    const wave = this.demolition.pressure(origin, radius, source);
    this.demolition.area(wave, damage, attacker, true);
  }

  wreck(vehicle, attacker) {
    this.secondaryBlast(vehicle, attacker, 'vehicle', 7);
  }

  fuelBlast(tank, attacker) {
    this.secondaryBlast(tank, attacker, 'tank', 8);
  }

  secondaryBlast(source, attacker, weapon, radius) {
    const origin = [source.x, 0.95, source.z];
    this.emit({ type: 'blast', p: origin, kind: weapon, radius, source: source.id });
    this.blast(origin, radius, 325, attacker, weapon, 175, 1, source.id);
  }

  blast(origin, radius, power, attacker, weapon, damage, selfScale, source) {
    const reach = weapon === 'rpg' ? radius + 1.5 : radius;
    const wave = this.demolition.pressure(origin, reach, source);
    for (const t of this.players.values()) {
      const self = attacker?.id === t.id;
      if (!t.alive || (!self && attacker?.team === t.team)) continue;
      const target = [t.x, t.y + (t.cr ? 0.625 : 0.9), t.z];
      const ratio = Math.hypot(...target.map((v, i) => v - origin[i])) / radius;
      if (ratio >= 1) continue;
      const exposure = wave.player(t);
      if (!exposure) continue;
      const falloff = 1 - ratio * (weapon === 'rpg' ? 0.75 : 1);
      const amount = damage * falloff * exposure * (self ? selfScale : 1);
      const speed = 12 * (1 - ratio) * exposure;
      const impulse = !t.vehicle && speed > 0.5 ? wave.kick(target, speed) : undefined;
      this.damage(t, amount, attacker || t, weapon, false, origin, undefined, impulse);
    }

    // A live canister can be swatted back. Its thrower and fuse stay intact.
    for (const g of this.grenades.values()) {
      if (g.smoking || g.remaining <= 0) continue;
      const pos = [g.x, g.y, g.z];
      const range = Math.hypot(...pos.map((v, i) => v - origin[i]));
      if (range >= radius) continue;
      const kick = wave.kick(pos, 17 * (1 - range / radius) * wave.transmission(pos), 0.48);
      g.vx += kick[0]; g.vy += kick[1]; g.vz += kick[2];
    }
    this.hunters.blast(wave, power, attacker);
    this.demolition.area(wave, power, attacker);
  }

  emit(msg) {
    this.game.net.broadcast(msg);
    this.game.apply(msg);
  }

  carList() {
    return [...this.cars.values()].map(({ id, by, origin, dir, distance }) => ({ id, by, origin, dir, distance }));
  }

  gunList() { return [...this.guns.values()].map(g => [g.id, g.type, r2(g.x), r2(g.y), r2(g.z), g.heldBy, g.ammo, g.res]); }
  propList() { return [...this.props.values()].map(p => [p.id, p.type, p.variant, p.x, p.y, p.z, p.ry, p.state, p.heldBy,
    ...(p.state === 'fly' ? [p.vx, p.vy, p.vz, p.spin, p.rx, p.rz] : [])]); }
  supplyList() { return [...this.supplies.values()].map(s => ({ id: s.id, kind: s.kind, p: [s.x, s.y, s.z] })); }
  grenadeList() { return [...this.grenades.values()].map(g => ({ id: g.id, kind: g.kind, p: [r2(g.x), r2(g.y), r2(g.z)], v: [r2(g.vx), r2(g.vy), r2(g.vz)], remaining: r2(g.remaining), smoking: !!g.smoking, radius: GRENADE[g.kind].radius })); }
  vitals(p) {
    return { hp: p.hp, armor: p.armor ? { ...p.armor } : null, helmet: p.helmet ? { ...p.helmet } : null, boost: r2(p.boost), bag: { ...p.bag }, using: p.using ? { item: p.using.item, remaining: r2(Math.max(0, p.using.remaining)) } : null };
  }
  sendVitals(p) { this.emit({ type: 'vitals', to: p.id, state: this.vitals(p) }); }
  meta(p) { return { id: p.id, name: p.name, team: p.team, char: p.char, kills: p.kills, deaths: p.deaths, alive: p.alive, hp: p.hp, x: p.x, y: p.y, z: p.z, yaw: p.yaw, ...this.vitals(p) }; }

  pickSpawn(team) {
    const pool = this.world.spawns[team] || this.world.spawns[1];
    let best = pool[0], bestScore = -Infinity;
    for (const s of pool) {
      let nearest = 99, crowd = 0;
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        const d = Math.hypot(p.x - s.x, p.z - s.z);
        if (p.team !== team) nearest = Math.min(nearest, d);
        else if (d < 1.5) crowd++;
      }
      const score = nearest - crowd * 20 + Math.random() * 3;
      if (score > bestScore) { bestScore = score; best = s; }
    }
    return best;
  }

  addPlayer(info, rejoin) {
    const team = Number(info.team);
    if (!TEAMS[team]) return { error: 'Invalid team.' };
    const count = [...this.players.values()].filter(p => p.team === team).length;
    if (count >= TEAM_LIMIT) return { error: `${TEAMS[team].name} is full (${TEAM_LIMIT}/${TEAM_LIMIT}). Pick the other team.` };
    const spawn = rejoin ? { x: rejoin.x, z: rejoin.z, yaw: rejoin.yaw } : this.pickSpawn(team);
    const joinedAt = now();
    const p = {
      id: info.id, name: String(info.name || 'Employee').slice(0, 18), team,
      char: CHARACTERS.some(c => c.id === info.char) ? info.char : CHARACTERS[0].id,
      x: spawn.x, y: rejoin?.y || 0, z: spawn.z, yaw: spawn.yaw, pitch: 0, cr: 0, w: 'glock', mv: 0, g: 1,
      hp: MAX_HP, alive: true, kills: 0, deaths: 0, gunId: null, primary: null, pa: 0, pr: 0,
      propId: null, diedAt: 0, joinedAt, last: joinedAt, lastShot: 0, lastGrenade: -Infinity,
      ...freshVitals(),
    };
    this.players.set(p.id, p);
    return { player: p };
  }

  welcome(p) {
    return {
      type: 'welcome', ...this.mapState(), you: { id: p.id, x: p.x, y: p.y, z: p.z, yaw: p.yaw },
      players: [...this.players.values()].map(q => this.meta(q)),
      guns: this.gunList(), cars: this.carList(), props: this.propList(), score: this.score, phase: this.phase,
      supplies: this.supplyList(), grenades: this.grenadeList(), vitals: this.vitals(p),
    };
  }

  // Called for the host's own player and for every remote message.
  handle(from, m) {
    const p = this.players.get(from);
    if (m.type !== 'join' && !p) return;
    if (p) p.last = now();
    if (p?.vehicle && !['st', 'exit', 'leave'].includes(m.type)) return;
    switch (m.type) {
      case 'enter':
        if (p.alive && !p.propId && this.phase === 'live') {
          this.driving.enter(p, m.id);
        }
        break;
      case 'exit':
        if (p.vehicle) this.driving.exit(p);
        break;
      case 'join': {
        if (p) return;
        const res = this.addPlayer({ ...m.player, id: from }, m.rejoin);
        if (res.error) { this.game.net.kick(from, { type: 'reject', reason: res.error }); return; }
        if (from === this.game.me.id) this.game.apply(this.welcome(res.player));
        else this.game.net.sendTo(from, this.welcome(res.player));
        this.game.net.broadcast({ type: 'joined', player: this.meta(res.player) }, from);
        this.game.apply({ type: 'joined', player: this.meta(res.player) });
        if (m.rejoin?.primary && WEAPONS[m.rejoin.primary.type]) this.restorePrimary(res.player, m.rejoin.primary);
        break;
      }
      case 'st': {
        if (!p.alive) return;
        this.updateMovement(p, m);
        break;
      }
      case 'drive': this.launchCar(p, m); break;
      case 'fire': {
        if (!Object.hasOwn(WEAPONS, m.w) || m.w === 'plus') return;
        const w = WEAPONS[m.w];
        if (!p.alive || p.propId || this.phase !== 'live' || (w.slot === 1 && p.primary !== m.w)) return;
        this.cancelUse(p);
        const vector = a => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite);
        if (!vector(m.o) || !Array.isArray(m.e) || !m.e.length || m.e.length > (w.pellets || 1) || !m.e.every(vector)) return;
        if (w.rocket && !this.launchRocket(p, m)) return;
        if (w.rocket) this.hunters.noise(p.x, p.z);
        this.demolition.shoot(p, m);
        this.game.net.broadcast({ ...m, by: from }, from);
        if (from !== this.game.me.id) this.game.apply({ ...m, by: from });
        break;
      }
      case 'hit': this.onHit(p, m); break;
      case 'pickup': this.onPickup(p, m); break;
      case 'drop': this.onDrop(p, m); break;
      case 'grab': this.onGrab(p, m); break;
      case 'throw': this.onThrow(p, m); break;
      case 'supplyPickup': this.onSupplyPickup(p, m); break;
      case 'useSupply': this.onUseSupply(p, m); break;
      case 'cancelUse': this.cancelUse(p); break;
      case 'throwGrenade': this.onThrowGrenade(p, m); break;
      case 'respawn': {
        if (p.alive || now() - p.diedAt < (RESPAWN_DELAY - 0.6) * 1000 || this.phase !== 'live') return;
        this.respawn(p);
        break;
      }
      case 'emote': {
        if (now() - (p.lastEmote || 0) < 1500) return;
        p.lastEmote = now();
        this.emit({ type: 'emote', id: from });
        break;
      }
      case 'leave': this.removePlayer(from); break;
    }
  }

  restorePrimary(p, prim) {
    if (prim.type === 'plus') return;
    const free = [...this.guns.values()].find(g => !g.heldBy && g.type === prim.type);
    if (!free) return;
    free.heldBy = p.id; p.gunId = free.id; p.primary = free.type;
    this.emit({ type: 'guns', list: this.gunList() });
    this.emit({ type: 'gunGrant', to: p.id, id: free.id, gun: free.type, ammo: prim.ammo | 0, res: prim.res | 0 });
  }

  respawn(p) {
    const s = this.pickSpawn(p.team);
    Object.assign(p, { x: s.x, y: 0, z: s.z, yaw: s.yaw, hp: MAX_HP, alive: true, w: 'glock', lastGrenade: -Infinity }, freshVitals());
    this.emit({ type: 'spawn', id: p.id, x: s.x, y: 0, z: s.z, yaw: s.yaw, vitals: this.vitals(p) });
  }

  // Allowlist only movement fields, including for the local hosting player.
  // Client snapshots must never grant health, armor, inventory or a new life.
  updateMovement(p, m) {
    if (p.vehicle) {
      this.driving.input(p, m.controls || {});
      return;
    }
    const b = this.world.bounds;
    p.x = clamp(+m.x, b.minX, b.maxX, p.x); p.y = clamp(+m.y, 0, 12, p.y); p.z = clamp(+m.z, b.minZ, b.maxZ, p.z);
    p.yaw = clamp(+m.yaw, -1000, 1000, p.yaw); p.pitch = clamp(+m.pitch, -Math.PI / 2, Math.PI / 2, p.pitch);
    p.reload = clamp(+m.reload, 0, 1, 0);
    p.cr = m.cr ? 1 : 0; p.w = String(m.w || '').slice(0, 12);
    p.mv = clamp(+m.mv, 0, 30, 0); p.g = m.g ? 1 : 0; p.pa = m.pa | 0; p.pr = m.pr | 0;
    if (p.using && Math.hypot(p.x - p.using.x, p.y - p.using.y, p.z - p.using.z) > 0.6) this.cancelUse(p);
  }

  cancelUse(p) {
    if (!p.using) return;
    p.using = null;
    this.sendVitals(p);
  }

  onSupplyPickup(p, m) {
    const item = this.supplies.get(m.id);
    if (!p.alive || this.phase !== 'live' || !item) return;
    if (Math.hypot(p.x - item.x, p.z - item.z) > PICK_RANGE || Math.abs(p.y - item.y) > 2.2) return;
    if (!clearSegment([p.x, p.y + (p.cr ? 0.9 : 1.5), p.z], [item.x, item.y + 0.15, item.z], this.world.colliders)) return;
    const def = SUPPLIES[item.kind];
    if (def.category === 'armor' || def.category === 'helmet') {
      const key = def.category, current = p[key];
      if (current && (current.tier > def.tier || (current.tier === def.tier && current.hp >= def.durability))) return;
      p[key] = { tier: def.tier, hp: def.durability, max: def.durability };
    } else {
      if (p.bag[item.kind] >= def.cap) return;
      p.bag[item.kind] = Math.min(def.cap, p.bag[item.kind] + def.amount);
    }
    this.supplies.delete(item.id);
    this.supplyRespawns.set(item.id, { item, remaining: def.respawn });
    this.emit({ type: 'supplies', list: this.supplyList() });
    this.sendVitals(p);
  }

  onUseSupply(p, m) {
    const def = Object.hasOwn(SUPPLIES, m.item) ? SUPPLIES[m.item] : null;
    if (!p.alive || this.phase !== 'live' || p.using || !def?.duration || !p.bag[m.item]) return;
    if ((def.category === 'heal' && p.hp >= def.healCap) || (def.category === 'boost' && p.boost >= 100)) return;
    p.using = { item: m.item, remaining: def.duration, x: p.x, y: p.y, z: p.z };
    this.sendVitals(p);
  }

  simulateSurvival(dt) {
    if (this.phase !== 'live') return;
    let changed = false;
    for (const [id, entry] of this.supplyRespawns) {
      entry.remaining -= dt;
      if (entry.remaining > 0) continue;
      this.supplies.set(id, entry.item); this.supplyRespawns.delete(id); changed = true;
    }
    if (changed) this.emit({ type: 'supplies', list: this.supplyList() });
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      const beforeCompletion = p.using ? Math.min(dt, p.using.remaining) : dt;
      this.regenerate(p, beforeCompletion);
      if (p.using) {
        p.using.remaining -= dt;
        if (p.using.remaining <= 0) {
          const item = p.using.item, def = SUPPLIES[item];
          p.using = null;
          if (p.bag[item] > 0) {
            p.bag[item]--;
            if (def.category === 'heal') p.hp = Math.max(p.hp, Math.min(def.healCap, p.hp + def.heal));
            if (def.category === 'boost') p.boost = Math.min(100, p.boost + def.boost);
          }
          this.regenerate(p, Math.max(0, dt - beforeCompletion));
          this.sendVitals(p);
        }
      }
    }
  }

  regenerate(p, dt) {
    if (p.boost <= 0 || dt <= 0) return;
    const active = Math.min(dt, p.boost), enhanced = Math.min(active, Math.max(0, p.boost - 60));
    p.boost = Math.max(0, p.boost - active);
    p.regen += active + enhanced * 0.5;
    const gain = Math.floor(p.regen);
    if (gain > 0) { p.regen -= gain; p.hp = Math.min(MAX_HP, p.hp + gain); }
  }

  onThrowGrenade(p, m) {
    const def = Object.hasOwn(GRENADE, m.kind) ? GRENADE[m.kind] : null;
    if (!p.alive || this.phase !== 'live' || !def || !p.bag[m.kind] || p.propId || now() - p.lastGrenade < 700) return;
    if (!Array.isArray(m.dir) || m.dir.length !== 3 || !m.dir.every(Number.isFinite)) return;
    const length = Math.hypot(...m.dir);
    if (length < 0.1 || length > 2) return;
    const d = m.dir.map(v => v / length), eye = [p.x, p.y + (p.cr ? 0.85 : 1.4), p.z];
    const pos = eye.map((v, i) => v + d[i] * 0.3);
    if (!clearSegment(eye, pos, this.world.colliders, 0.1)) return;
    this.cancelUse(p);
    p.bag[m.kind]--; p.lastGrenade = now();
    const g = { id: 'n' + this.nextGrenade++, kind: m.kind, by: p.id, team: p.team, owner: p,
      x: pos[0], y: pos[1], z: pos[2], vx: d[0] * def.speed, vy: d[1] * def.speed + 2, vz: d[2] * def.speed,
      remaining: def.fuse, smoking: false };
    this.grenades.set(g.id, g);
    this.sendVitals(p);
    this.emit({ type: 'grenades', list: this.grenadeList() });
  }

  simulateGrenades(dt) {
    if (!this.grenades.size) return;
    const steps = Math.max(1, Math.ceil(dt * 120)), h = dt / steps;
    let changed = false;
    for (let i = 0; i < steps; i++) {
      // Advance every throw to the same time before one can kick another.
      for (const g of this.grenades.values()) {
        if (!g.smoking) stepGrenade(g, Math.min(h, g.remaining), this.world.colliders, this.world.bounds);
        g.remaining -= h;
      }
      for (const g of this.grenades.values()) {
        if (g.remaining > 1e-8) continue;
        if (g.smoking) { this.grenades.delete(g.id); changed = true; continue; }
        const def = GRENADE[g.kind];
        this.emit({ type: 'detonate', kind: g.kind, id: g.id, p: [r2(g.x), r2(g.y), r2(g.z)], radius: def.radius, duration: def.duration });
        if (g.kind === 'molotov') {
          this.grenades.delete(g.id);
          this.fuel.ignite(g.x, g.y, g.z, def.radius, def.duration, g.owner);
        } else if (g.kind === 'smoke') {
          g.smoking = true; g.remaining = def.duration; g.vx = g.vy = g.vz = 0;
        } else {
          this.grenades.delete(g.id);
          this.blast([g.x, g.y, g.z], def.radius, 235, this.players.get(g.by) || g.owner, 'frag', def.damage, 0.6);
        }
        changed = true;
      }
    }
    if (changed) this.emit({ type: 'grenades', list: this.grenadeList() });
  }

  // Resolve the first anatomical contact from host-owned poses. Retain two
  // earlier 20 Hz poses for moving targets, but only accept a past hit when
  // the client's tracer actually ended there. Current cover always wins.
  traceHunter(start, end, padding, history = false) {
    let first = Infinity, target;
    const check = (animal, past) => {
      if (!animal.hp) return;
      for (const box of hunterBoxes(animal)) {
        if (past && (Math.abs(end[0] - box.x) > box.hx + padding ||
          Math.abs(end[1] - box.y) > box.hy + padding || Math.abs(end[2] - box.z) > box.hz + padding)) continue;
        const t = entryFraction(start, end, box, padding);
        if (t < first) { target = box; first = t; }
      }
    };
    for (const animal of this.hunters.animals.values()) check(animal, false);
    if (!target && history) {
      const time = now();
      for (const pose of this.hunterHistory) {
        if (time - pose.time > 160) continue;
        for (const animal of pose.list) if (this.hunters.animals.get(animal.id)?.hp > 0) check(animal, true);
        if (target) break;
      }
    }
    if (!target) return null;
    return { box: target, point: start.map((v, i) => v + (end[i] - v) * first) };
  }

  shootHunter(p, w, start, end, cover) {
    const hit = this.traceHunter(start, end, 0.065, true);
    if (!hit || !clearSegment(start, hit.point, cover)) return false;
    const { hunterId, head } = hit.box;
    this.hunters.hit(hunterId, w.dmg * (head ? w.headMult : 1), p, head);
    return true;
  }

  onHit(s, m) {
    const t = this.players.get(m.t);
    if (!t || !s.alive || !t.alive || t.team === s.team || this.phase !== 'live') return;
    let dmg = Number(m.dmg) || 0, weapon = m.w;
    if (m.pid) {
      const prop = this.props.get(m.pid);
      if (!prop || prop.thrownBy !== s.id || now() - prop.thrownAt > 5000 || prop.hitDone) return;
      prop.hitDone = true;
      prop.vx *= -0.2; prop.vz *= -0.2;
      dmg = Math.min(dmg, PROPS[prop.type].dmg * 1.3);
      weapon = 'prop:' + prop.type;
    } else {
      const w = WEAPONS[weapon];
      if (!w || w.car || w.rocket) return;
      if (w.slot === 1 && s.primary !== weapon) return;
      const backstab = w.melee && m.back && Math.cos(t.yaw - s.yaw) > 0.5;
      const max = backstab ? MAX_HP * 1.2 : w.dmg * (m.head ? w.headMult : 1) * (w.pellets || 1);
      dmg = Math.min(dmg, max);
      const dist = Math.hypot(t.x - s.x, t.z - s.z);
      if (dist > (w.range || 3) + 3) return;
    }
    if (dmg <= 0) return;
    this.cancelUse(s);
    this.damage(t, dmg, s, weapon, !!m.head);
  }

  launchCar(p, m) {
    const w = WEAPONS.plus, gun = this.guns.get(p.gunId);
    if (!p.alive || this.phase !== 'live' || p.propId || gun?.type !== 'plus' || gun.heldBy !== p.id) return;
    if (!Array.isArray(m.dir) || m.dir.length !== 3 || !m.dir.every(Number.isFinite)) return;
    const length = Math.hypot(...m.dir);
    if (length < 0.99 || length > 1.01 || gun.cooldown > 0 || !gun.ammo) return;
    this.cancelUse(p);
    const car = { id: 'car' + this.nextCar++, by: p.id, owner: p, origin: [p.x, p.y + (p.cr ? 1.12 : 1.64), p.z],
      dir: m.dir.map(v => v / length), distance: 0 };
    this.cars.set(car.id, car);
    gun.ammo = gun.res;
    gun.res = 0;
    gun.cooldown = w.reload - 0.1;
    this.emit({ type: 'drive', cars: this.carList(), by: p.id, origin: car.origin });
    if (!gun.ammo) this.dropPrimary(p);
  }

  simulateCars(dt) {
    if (this.phase !== 'live') return;
    const w = WEAPONS.plus;
    for (const gun of this.guns.values()) if (gun.cooldown > 0) gun.cooldown -= dt;
    if (this.showroom && (this.showroom.remaining -= dt) <= 0) {
      const spot = this.world.gunSpots.find(s => s.type === 'plus');
      this.guns.set(this.showroom.id, { id: this.showroom.id, ...spot, heldBy: null, ammo: w.mag, res: w.reserve });
      this.showroom = null;
      this.emit({ type: 'guns', list: this.gunList() });
    }
    for (const car of this.cars.values()) {
      const pos = this.sweep(car, dt, w.flightSpeed, w.range, 0.24);
      if (!pos) continue;
      this.cars.delete(car.id);
      this.emit({ type: 'crash', id: car.id, by: car.by, p: pos });
      this.blast(pos, w.blast, 355, car.owner, 'plus', w.dmg, 0.25);
    }
  }

  sweep(shot, dt, speed, range, radius) {
    // Sweep the whole tick, including thin windows. Resolve the last clear
    // point so cover still shields the room on the other side of a wall.
    const point = d => shot.origin.map((v, i) => v + d * shot.dir[i]);
    const start = point(shot.distance);
    const volume = this.world.colliders.slice();
    for (const animal of this.hunters.animals.values()) if (animal.hp > 0) volume.push(...hunterBoxes(animal));
    for (const p of this.props.values()) if (p.state === 'rest' && !PROPS[p.type].solid) volume.push(propBox(p));
    for (const t of this.players.values()) {
      if (!t.alive || t.team === shot.owner.team) continue;
      const hy = t.cr ? 0.63 : 0.9;
      volume.push({ x: t.x, y: t.y + hy, z: t.z, hx: 0.3, hy, hz: 0.3 });
    }
    const clear = d => {
      const end = point(d);
      return end[1] > radius && clearSegment(start, end, volume, radius);
    };
    let distance = Math.min(range, shot.distance + dt * speed);
    if (clear(distance)) {
      shot.distance = distance;
      if (distance < range) return null;
    } else {
      for (let i = 0; i < 10; i++) {
        const mid = (distance + shot.distance) / 2;
        if (clear(mid)) shot.distance = mid;
        else distance = mid;
      }
    }
    return point(shot.distance);
  }

  launchRocket(p, m) {
    const gun = this.guns.get(p.gunId);
    if (gun?.type !== 'rpg' || gun.heldBy !== p.id || gun.cooldown > 0 || !(gun.ammo + gun.res)) return false;
    const delta = m.e[0].map((v, i) => v - m.o[i]);
    const length = Math.hypot(...delta);
    if (Math.abs(length - 10) > 0.1) return false;
    const origin = [p.x, p.y + (p.cr ? 1.12 : 1.64), p.z];
    this.rockets.add({ owner: p, origin, dir: delta.map(v => v / length), distance: 0 });
    if (gun.ammo) gun.ammo--; else gun.res--;
    gun.cooldown = WEAPONS.rpg.reload - 0.1;
    return true;
  }

  detonateRocket(s, origin) {
    const w = WEAPONS.rpg;
    this.emit({ type: 'blast', by: s.id, p: origin, radius: w.blast + 1.5 });
    this.blast(origin, w.blast, 380, s, 'rpg', w.dmg, 0.35);
  }

  damage(t, amount, s, weapon, head, blast, shove, impulse) {
    if (!t.alive || this.phase !== 'live' || !Number.isFinite(amount) || amount <= 0) return;
    t.using = null;
    const key = head ? 'helmet' : 'armor', gear = t[key];
    if (gear && gear.hp > 0 && weapon !== 'knife') {
      const def = head ? SUPPLIES.helmet : SUPPLIES['vest' + gear.tier];
      const absorbed = Math.min(gear.hp, amount * def.reduction);
      amount -= absorbed;
      gear.hp = r2(Math.max(0, gear.hp - absorbed));
      if (gear.hp <= 0) t[key] = null;
    }
    t.hp = Math.max(0, Math.round(t.hp - amount));
    this.emit({ type: 'dmg', shove, impulse, t: t.id, hp: t.hp, by: s.id, head, w: weapon, from: blast ? [blast[0], blast[2]] : [r2(s.x), r2(s.z)] });
    if (t.hp > 0) { this.sendVitals(t); return; }
    if (t.vehicle) this.driving.exit(t, true);
    t.alive = false;
    t.boost = 0; t.regen = 0;
    this.sendVitals(t);
    t.diedAt = now();
    t.deaths++;
    // Wildlife can kill a player directly or via a vehicle wreck. It is
    // never a participant in the team race or the player scoreboard.
    const wild = s.team === 0;
    if (!wild && t.id !== s.id) { s.kills++; this.score[s.team]++; }
    this.dropPrimary(t, t.pa, t.pr);
    this.releaseProp(t);
    const kd = { [t.id]: [t.kills, t.deaths] };
    if (!wild) kd[s.id] = [s.kills, s.deaths];
    this.emit({ type: 'kill', blast, wild, v: t.id, k: s.id, w: weapon, head, score: this.score, kd });
    if (!wild && this.score[s.team] >= SCORE_TO_WIN && this.phase === 'live') {
      this.phase = 'end';
      this.phaseAt = now();
      this.emit({ type: 'match', phase: 'end', winner: s.team, score: this.score });
    }
  }

  dropPrimary(p, ammo, res) {
    if (!p.gunId) return;
    const g = this.guns.get(p.gunId);
    if (g?.type === 'plus') {
      // A discarded or exhausted prize never becomes a second floor pickup.
      this.guns.delete(g.id);
      this.showroom = { id: g.id, remaining: WEAPONS.plus.restock };
    } else if (g) {
      g.heldBy = null;
      g.x = p.x + Math.sin(p.yaw) * -0.6; g.z = p.z + Math.cos(p.yaw) * -0.6; g.y = p.y + 0.06;
      if (g.type === 'rpg') {
        if (!g.ammo && g.res) { g.ammo++; g.res--; }
      } else {
        g.ammo = Math.max(0, ammo | 0); g.res = Math.max(0, res | 0);
      }
    }
    p.gunId = null; p.primary = null;
    this.emit({ type: 'guns', list: this.gunList() });
  }

  releaseProp(p) {
    if (!p.propId) return;
    const prop = this.props.get(p.propId);
    p.propId = null;
    if (!prop) return;
    const origin = this.throwOrigin(p, prop, [p.x, p.y + 1.1, p.z]);
    this.launch(prop, p.id, origin, [0, 0, 0], 0, false);
  }

  // Releasing a support wakes only the items resting on it, recursively
  // including stacked furniture. Every client gets the same fall and spin.
  releaseStack(prop, by, impulse) {
    const { solid, half } = PROPS[prop.type];
    if (!solid) return;
    const top = prop.y - half[1] + solid;
    const base = propBox(prop);
    for (const item of this.props.values()) {
      if (item === prop || item.state !== 'rest') continue;
      if (Math.abs(item.y - PROPS[item.type].half[1] - top) > 0.014) continue;
      const b = propBox(item);
      if (Math.abs(item.x - prop.x) > base.hx + b.hx || Math.abs(item.z - prop.z) > base.hz + b.hz) continue;
      const velocity = impulse ? [impulse[0] * 0.7, impulse[1] + 1.5, impulse[2] * 0.7] : [0, 0, 0];
      this.launch(item, by, [item.x, item.y, item.z], velocity, impulse ? 8 : 0, false);
    }
  }

  launch(prop, by, pos, vel, spin, harmful) {
    const supported = prop.state === 'rest';
    Object.assign(prop, {
      state: 'fly', heldBy: null, thrownBy: harmful ? by : null, thrownAt: now(), hitDone: !harmful,
      x: pos[0], y: pos[1], z: pos[2], vx: vel[0], vy: vel[1], vz: vel[2], spin,
    });
    this.emit({ type: 'thrown', id: prop.id, by, p: pos, v: vel, spin, harmful, rotation: [prop.rx, prop.ry, prop.rz] });
    if (supported) this.releaseStack(prop, by);
  }

  onPickup(p, m) {
    const g = this.guns.get(m.id);
    if (!p.alive || this.phase !== 'live' || !g || g.heldBy) return;
    if (Math.hypot(p.x - g.x, p.z - g.z) > PICK_RANGE || Math.abs(p.y - g.y) > 2.2) return;
    if (!clearSegment([p.x, p.y + (p.cr ? 0.9 : 1.5), p.z], [g.x, g.y + 0.1, g.z], this.world.colliders)) return;
    if (p.gunId) this.dropPrimary(p, m.ammo, m.res);
    g.heldBy = p.id; p.gunId = g.id; p.primary = g.type;
    this.emit({ type: 'guns', list: this.gunList() });
    this.emit({ type: 'gunGrant', to: p.id, id: g.id, gun: g.type, ammo: g.ammo, res: g.res });
  }

  onDrop(p, m) {
    if (!p.alive || !p.gunId) return;
    this.dropPrimary(p, m.ammo, m.res);
  }

  onGrab(p, m) {
    const prop = this.props.get(m.id);
    if (!p.alive || this.phase !== 'live' || !prop || prop.state !== 'rest' || p.propId) return;
    if (Math.hypot(p.x - prop.x, p.z - prop.z) > PICK_RANGE || Math.abs(p.y + 1 - prop.y) > 2.4) return;
    const eye = [p.x, p.y + (p.cr ? 1.12 : 1.64), p.z];
    const target = [prop.x, prop.y + (prop.type === 'desk' ? 0.374 : 0), prop.z];
    if (!clearSegment(eye, target, this.world.colliders.filter(b => b.propId !== prop.id))) return;
    prop.state = 'held'; prop.heldBy = p.id; p.propId = prop.id;
    this.emit({ type: 'propHeld', id: prop.id, by: p.id });
    this.releaseStack(prop, p.id);
  }

  // A wide item may already intersect a divider at the camera's release
  // point. Move it back toward its owner before the first physics step.
  throwOrigin(p, prop, requested) {
    const eye = [p.x, p.y + (p.cr ? 1.12 : 1.64), p.z];
    const { colliders, bounds } = this.world;
    const [x, hy, z] = PROPS[prop.type].half;
    const c = Math.abs(Math.cos(prop.ry)), s = Math.abs(Math.sin(prop.ry));
    const hx = x * c + z * s, hz = z * c + x * s;
    const fits = ([px, py, pz]) => px - hx >= bounds.minX && px + hx <= bounds.maxX &&
      pz - hz >= bounds.minZ && pz + hz <= bounds.maxZ && py >= hy &&
      !colliders.some(b => !b.noProps && Math.abs(px - b.x) < b.hx + hx &&
        Math.abs(py - b.y) < b.hy + hy && Math.abs(pz - b.z) < b.hz + hz);
    const delta = requested.map((v, i) => v - eye[i]);
    if (Math.hypot(...delta) < 1.8) {
      for (let n = 8; n > 0; n--) {
        const pos = eye.map((v, i) => v + delta[i] * n / 8);
        if (fits(pos) && clearSegment(eye, pos, colliders)) return pos;
      }
    }
    if (fits(eye)) return eye;
    // Near a wall or corner, the camera itself can be too close for a desk.
    for (const shift of [0.26, 0.53, 0.8]) for (const dx of [0, -shift, shift]) for (const dz of [0, -shift, shift]) {
      const pos = [p.x + dx, eye[1], p.z + dz];
      if (fits(pos) && clearSegment(eye, pos, colliders)) return pos;
    }
    return eye;
  }

  onThrow(p, m) {
    const prop = this.props.get(m.id);
    if (!p.alive || this.phase !== 'live' || !prop || prop.heldBy !== p.id) return;
    if (!Array.isArray(m.p) || !Array.isArray(m.v)) return;
    const pos = m.p.map(Number), vel = m.v.map(Number);
    if (pos.length !== 3 || vel.length !== 3 || ![...pos, ...vel].every(Number.isFinite)) return;
    const speed = Math.hypot(...vel);
    if (speed > 30) vel.forEach((v, i) => { vel[i] = v / speed * 30; });
    const origin = this.throwOrigin(p, prop, pos);
    p.propId = null;
    this.cancelUse(p);
    const spin = Number.isFinite(m.spin) ? Math.min(40, Math.max(-40, m.spin)) : 0;
    this.launch(prop, p.id, origin, vel, spin, speed > 4);
  }

  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    if (p.vehicle) this.driving.exit(p, true);
    this.dropPrimary(p, p.pa, p.pr);
    this.releaseProp(p);
    this.players.delete(id);
    this.game.net.kick(id);
    this.emit({ type: 'left', id });
  }

  simulateProps(dt) {
    const steps = Math.ceil(dt / (1 / 120));
    const h = dt / steps;
    for (const p of this.props.values()) {
      if (p.state !== 'fly') continue;
      let rested = false;
      for (let i = 0; i < steps && !rested; i++) {
        const throwing = p.thrownBy && !p.hitDone && Math.hypot(p.vx, p.vy, p.vz) > 4;
        const start = throwing && [p.x, p.y, p.z];
        rested = stepProp(p, h, this.world.colliders, this.world.bounds);
        if (throwing && !rested && this.hunters.animals.size) {
          const spec = PROPS[p.type], end = [p.x, p.y, p.z];
          const hit = this.traceHunter(start, end, Math.min(0.45, Math.max(...spec.half)));
          if (hit && clearSegment(start, hit.point, this.world.colliders)) {
            const attacker = this.players.get(p.thrownBy);
            const power = spec.dmg * Math.min(1.3, Math.hypot(p.vx, p.vy, p.vz) / 17);
            this.hunters.hit(hit.box.hunterId, power, attacker, hit.box.head);
            this.launch(p, p.thrownBy, end, [-0.2 * p.vx, 1, -0.2 * p.vz], -0.3 * p.spin, false);
          }
        }
        const speed = p.contactSpeed;
        if (p.contact && speed > 6 && p.thrownBy) {
          const attacker = this.players.get(p.thrownBy);
          const origin = [p.x, p.y, p.z];
          this.demolition.hit(p.contact, PROPS[p.type].dmg * speed / 12, attacker, origin, p.contactImpulse, p.contactPoint);
          if (speed > 13 && ['mug', 'plant', 'succulent', 'monitor'].includes(p.type)) {
            this.demolition.hit({ propId: p.id }, speed * 2, attacker, origin);
            if (p.state === 'broken') break;
          }
        }
      }
      if (p.state === 'broken') continue;
      if (rested || now() - p.thrownAt > 8000) {
        p.state = 'rest';
        p.thrownBy = null;
        p.hitDone = true;
        p.vx = p.vy = p.vz = p.spin = p.rx = p.rz = 0;
        this.emit({ type: 'propRest', id: p.id, x: p.x, y: p.y, z: p.z, ry: p.ry });
      }
    }
  }

  tick(dt) {
    dt = Number.isFinite(dt) ? Math.max(0, Math.min(0.25, dt)) : 0;
    const me = this.game.me, self = this.players.get(me.id);
    if (self) {
      if (self.alive) this.updateMovement(self, this.game.localState());
      self.last = now();
    }
    if (this.phase === 'live') {
      this.driving.step(dt);
      // Shots, grenades and props run before the district broadcast below.
      // Use the just-integrated hulls, even between two rounded snapshots.
      for (const c of this.world.colliders) {
        if (!c.vehicleId) continue;
        const v = this.driving.vehicles.get(c.vehicleId);
        if (!v) continue;
        c.x = v.x; c.z = v.z; c.hx = v.ax; c.hz = v.az;
        c.hull = v;
      }
      this.fuel.step(dt);
      this.hunters.step(dt);
    }
    this.simulateCars(dt);
    if (this.phase === 'live') for (const rocket of this.rockets) {
      const pos = this.sweep(rocket, dt, 42, WEAPONS.rpg.range, 0.05);
      if (!pos) continue;
      this.rockets.delete(rocket);
      this.detonateRocket(rocket.owner, pos);
    }
    this.simulateProps(dt);
    this.simulateSurvival(dt);
    this.simulateGrenades(dt);
    this.demolition.step(dt);
    const district = this.district(), stamp = JSON.stringify(district);
    if (stamp !== this.lastDistrict) {
      this.emit({ type: 'district', district });
      this.lastDistrict = stamp;
    }
    const s = [];
    for (const p of this.players.values()) {
      s.push([p.id, r2(p.x), r2(p.y), r2(p.z), r2(p.yaw), r2(p.pitch), (p.cr ? 1 : 0) | (p.alive ? 2 : 0) | (p.g ? 4 : 0), p.w, r2(p.mv), p.hp, r2(p.reload || 0)]);
    }
    const hunters = this.hunters.list();
    this.hunterHistory.unshift({ list: hunters, time: now() });
    if (this.hunterHistory.length > 3) this.hunterHistory.pop();
    this.emit({ type: 'snap', s, hunters, cars: this.carList(), v: [...this.players.values()].map(p => ({ id: p.id, ...this.vitals(p) })), grenades: this.grenadeList() });
    // A new guest builds the full scene and compiles shaders before it can
    // reliably send movement. Explicit disconnects still remove it immediately.
    const t = now();
    for (const p of [...this.players.values()]) {
      if (p.id !== me.id && t - p.joinedAt > JOIN_GRACE_MS && t - p.last > IDLE_TIMEOUT_MS) this.removePlayer(p.id);
    }
    if (this.phase === 'end' && now() - this.phaseAt > 8000) this.restartMatch();
  }

  restartMatch() {
    this.phase = 'live';
    this.score = { 1: 0, 2: 0 };
    this.seed();
    for (const p of this.players.values()) { p.kills = 0; p.deaths = 0; p.gunId = null; p.primary = null; p.propId = p.vehicle = null; }
    this.emit({ type: 'match', phase: 'live', ...this.mapState(), score: this.score, guns: this.gunList(), props: this.propList(), supplies: this.supplyList(), grenades: this.grenadeList() });
    for (const p of this.players.values()) this.respawn(p);
  }
}

function clamp(v, lo, hi, fallback) {
  if (!Number.isFinite(v)) return fallback;
  return Math.max(lo, Math.min(hi, v));
}
