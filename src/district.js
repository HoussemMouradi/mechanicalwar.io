import * as THREE from 'three';
import { audio } from './audio.js';
import { Breakaway } from './breakaway.js';
import { CharacterRig } from './characters.js';
import { buildVehicle, animateVehicle, updateBodywork, disposeVehicle } from './fleet.js';
import { buildTank, disposeTank } from './tanks.js';
import { clearSegment } from './survival.js';
import { footprint } from './driving.js';
import { Crumple } from './crumple.js';
import { breachEdges, damagedSurface } from './fracture.js';
import { Rubble } from './rubble.js';
import { TireMarks } from './tire-marks.js';
import { propBox } from './demolition.js';

const names = { car: 'Hatchback', dozer: 'Bulldozer', loader: 'Wheel loader' };
const vec = (x, y, z) => new THREE.Vector3(x, y, z);

export class District {
  constructor(game) {
    this.game = game;
    this.vehicles = new Map();
    this.detach = this.detach.bind(this);
    this.tanks = new Map();
    this.burning = new Map();
    this.broken = new Set();
    this.dents = new Map();
    this.surfaces = new Map();
    this.sheets = new Set();
    this.crumple = new Crumple(game.world);
    this.rubble = new Rubble(game.scene, game.world.colliders);
    this.marks = new TireMarks(game.scene);
    this.breakaway = new Breakaway(game.scene, game.world.colliders);
    this.extra = [];
    game.fx.colliders = game.world.colliders;
  }

  get ride() { return this.vehicles.get(this.game.me.vehicle); }

  reset({ broken = [], dents = [], scars = [], district } = {}) {
    this.rubble.clear();
    this.marks.clear();
    for (const id of this.surfaces.keys()) this.surface(id, null);
    for (const [id, hits] of scars) this.surface(id, hits);
    this.dents = new Map(dents);
    this.crumple.sync(this.dents, true);
    this.breakaway.clear();
    this.game.fx.clear();
    audio.stopLoops();
    this.broken = new Set(broken);
    this.updateEdges();
    this.applyCover();
    this.sync(district || { fleet: [], tanks: [], fires: [] }, true);
  }

  applyCover() {
    this.game.world.setBroken(this.broken, this.dents, this.sheets);
    this.game.hud.buildRadarImage();
  }

  updateEdges() {
    const { world } = this.game;
    if (this.edges) {
      this.edges.removeFromParent();
      this.edges.geometry.dispose();
    }
    this.edges = breachEdges(world.parts, this.broken);
    if (this.edges) world.root.add(this.edges);
  }

  surface(id, hits) {
    const previous = this.surfaces.get(id);
    if (previous) {
      previous.mesh.removeFromParent();
      previous.mesh.geometry.dispose();
      this.surfaces.delete(id);
      this.sheets.delete(id);
    }
    if (!hits) return;
    const { world } = this.game;
    const part = world.parts[id];
    const mesh = damagedSurface(part, hits);
    if (part.kind === 'metal') this.sheets.add(id);
    this.surfaces.set(id, { hits, mesh });
    world.root.add(mesh);
  }

  demolish(changes, dents = [], scars = []) {
    const { world, props, propInstances, fx, camera } = this.game;
    let cover = dents.length > 0, furniture = false, masonry = false;
    for (const [id, dent] of dents) {
      if (dent) {
        const box = world.parts[id];
        fx.clearDecals(box);
        this.dents.set(id, dent);
        const { axis, sign, offset, height = 0.5, amount } = dent;
        const point = vec(box.x + box.hx * (axis === 'x' ? sign : offset),
          box.y + box.hy * (2 * height - 1), box.z + box.hz * (axis === 'z' ? sign : offset));
        if (camera.position.distanceToSquared(point) < 900) {
          fx.strike({ point: point.toArray(), face: sign * (axis === 'x' ? 1 : 3), amount }, 'metal');
        }
      } else this.dents.delete(id);
    }
    if (dents.length) this.crumple.sync(this.dents);
    for (const [id, source, spawn, impulse, impact] of changes) {
      const p = props.get(id);
      if (p) {
        furniture = true;
        if (spawn) {
          const [x, y, z, ry] = spawn;
          Object.assign(p, { x, y, z, ry, state: 'rest', rx: 0, rz: 0, vx: 0, vy: 0, vz: 0, spin: 0, mine: false });
          this.game.placeProp(p);
        } else p.state = 'broken';
        p.mesh.visible = !!spawn;
      } else {
        cover = true;
        if (world.parts[id]?.kind === 'concrete') masonry = true;
        if (source) this.broken.add(id); else this.broken.delete(id);
      }
      if (!source) continue;
      const b = p ? propBox(p) : world.parts[id];
      if (!b.container) fx.clearDecals(b);
      const pos = vec(b.x, b.y, b.z);
      if (camera.position.distanceToSquared(pos) > 2500) continue;
      const origin = vec(...source);
      const kind = p?.type === 'desk' ? 'wood' : p?.type === 'monitor' ? 'glass' : b.kind || 'prop';
      if (camera.position.distanceToSquared(pos) < 900) {
        this.rubble.break(b, p, origin, impulse, impact, this.surfaces.get(id)?.hits);
      }
      if (impact?.force && kind !== 'wood') fx.strike(impact, kind);
      fx.fracture(pos, vec(2 * b.hx, 2 * b.hy, 2 * b.hz), kind, origin);
      audio.fracture(pos, kind);
    }
    for (const [id, hits] of scars) {
      const part = world.parts[id];
      if (part.kind === 'metal' && this.sheets.has(id) !== !!hits) cover = true;
      this.surface(id, hits);
      if (!hits) continue;
      fx.clearDecals(part);
      const last = hits.at(-1);
      if (camera.position.distanceToSquared(vec(...last.point)) < 900) fx.strike(last, part.kind);
    }
    if (masonry) this.updateEdges();
    if (cover) this.applyCover();
    if (furniture) propInstances.syncContacts(props);
    this.syncColliders();
  }

  syncColliders() {
    this.game.world.syncFurniture(this.game.props, this.extra);
  }

  detach(mesh, part, severity) {
    const { name, center, size, geometry } = part;
    const pos = mesh.localToWorld(center.clone());
    if (name === 'glass') {
      const origin = mesh.getWorldPosition(new THREE.Vector3());
      const span = geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld).getSize(new THREE.Vector3());
      this.game.fx.fracture(pos, span, 'glass', origin);
      audio.fracture(pos, 'glass');
      return;
    }
    const loose = new THREE.Mesh(geometry, mesh.material);
    loose.name = name;
    loose.castShadow = loose.receiveShadow = true;
    mesh.getWorldQuaternion(loose.quaternion);
    // Scatter off-centre fittings to either side of the impact.
    const push = vec(center.x * 2, 0, center.z).normalize().multiplyScalar(2 + severity * 3);
    push.y = 2 + severity * 3;
    push.applyQuaternion(loose.quaternion);
    this.rubble.launch(loose, pos, size, push, { fromVehicle: true });
  }

  sync({ fleet, tanks, fires }, silent = false) {
    const { me, remotes, scene, fx } = this.game;
    this.extra = [];
    for (const [id, v] of this.vehicles) if (!fleet.some(item => item.id === id)) {
      scene.remove(v.mesh);
      disposeVehicle(v.mesh);
      audio.stopEngine(id);
      this.vehicles.delete(id);
    }
    for (const r of remotes.values()) r.vehicle = null;
    const previous = me.vehicle;
    me.vehicle = null;
    for (const state of fleet) {
      const { id, kind, x, z, yaw, driver } = state;
      let v = this.vehicles.get(id);
      const name = names[kind];
      if (!v) {
        const mesh = buildVehicle(kind);
        mesh.position.set(x, 0, z);
        mesh.rotation.y = yaw;
        scene.add(mesh);
        this.vehicles.set(id, v = { mesh, name });
      }
      if (!v.health && state.health) {
        v.mesh.position.set(x, 0, z);
        v.mesh.rotation.y = yaw;
      }
      // Reconstruct old damage silently on welcome, respawn and map reset.
      const nearby = this.game.camera.position.distanceToSquared(v.mesh.position) < 1600;
      updateBodywork(v.mesh, state.crush, !silent && v.health && nearby ? this.detach : null);
      Object.assign(v, state);
      if (driver === me.id) me.vehicle = id;
      else if (remotes.has(driver)) remotes.get(driver).vehicle = id;
      if (!driver && Math.abs(v.speed) < 0.1) audio.stopEngine(id);
      const hull = footprint(state);
      v.height = hull.height;
      this.extra.push({ vehicleId: id, x, z, y: hull.height / 2, hy: hull.height / 2,
        hx: hull.ax, hz: hull.az, hull });
    }
    if (me.vehicle !== previous) {
      me.vel.set(0, 0, 0);
      this.game.unscope();
      this.game.wep.reloadT = this.game.wep.charge = 0;
      this.game.mouse.left = false;
    }
    const active = new Map();
    for (const [id, mesh] of this.tanks) if (!tanks.some(t => t.id === id)) {
      scene.remove(mesh);
      disposeTank(mesh);
      this.tanks.delete(id);
    }
    for (const { id, x, z, burning } of tanks) {
      if (!this.tanks.has(id)) {
        const mesh = buildTank();
        mesh.position.set(x, 0, z);
        this.tanks.set(id, mesh);
        scene.add(mesh);
      }
      this.extra.push({ tankId: id, x, y: 0.9, z, hx: 0.48, hy: 0.9, hz: 0.48 });
      if (burning) this.burn(active, id, vec(x, 1.55, z), 0.56);
    }
    for (const f of fires) this.burn(active, f.id, vec(f.x, f.y, f.z), f.radius);
    for (const id of this.burning.keys()) if (!active.has(id)) {
      fx.extinguish(id);
      audio.stopBurning(id);
    }
    this.burning = active;
    this.syncColliders();
  }

  burn(active, id, pos, radius) {
    active.set(id, { pos, radius });
    this.game.fx.burn(id, pos, radius);
  }

  breakup(victim, source) {
    let rig = victim.rig;
    if (!rig) {
      rig = this.localRig ??= new CharacterRig(victim.char, victim.team);
      rig.root.position.copy(victim.pos);
      rig.root.rotation.y = victim.yaw;
      rig.setWeapon(this.game.curType() || 'glock');
      rig.update(0, { speed: 0, pitch: victim.pitch, alive: true, onGround: true });
    } else victim.shattered = true;
    this.breakaway.explode(rig, vec(...source));
  }

  target() {
    const { camera, world } = this.game;
    let best = 3.6, result;
    for (const v of this.vehicles.values()) {
      if (v.driver || !v.health) continue;
      const d = Math.hypot(v.x - camera.position.x, v.z - camera.position.z);
      if (d >= best || !clearSegment(camera.position.toArray(), [v.x, 1.1, v.z], world.colliders.filter(b => b.vehicleId !== v.id))) continue;
      best = d;
      result = { kind: 'vehicle', o: v };
    }
    return result;
  }

  controls() {
    const { keys, mouse, touch, paused } = this.game;
    if (paused) return { gas: 0, steer: 0, brake: true, tool: false };
    const down = (key, arrow) => Number(keys.has(key) || keys.has(arrow));
    return {
      gas: down('KeyW', 'ArrowUp') - down('KeyS', 'ArrowDown') - (touch?.move.z || 0),
      steer: down('KeyA', 'ArrowLeft') - down('KeyD', 'ArrowRight') - (touch?.move.x || 0),
      brake: keys.has('Space'), tool: mouse.left,
    };
  }

  update(dt, collapseDt = dt) {
    this.crumple.update(collapseDt);
    this.rubble.update(dt);
    this.breakaway.update(dt);
    for (const [id, { pos, radius }] of this.burning) audio.burning(id, pos, radius);
    const { me } = this.game;
    for (const v of this.vehicles.values()) {
      const { position, rotation } = v.mesh, blend = 1 - Math.exp(-dt * 22);
      position.lerp(vec(v.x, 0, v.z), blend);
      rotation.y += Math.atan2(Math.sin(v.yaw - rotation.y), Math.cos(v.yaw - rotation.y)) * blend;
      if (v.driver || Math.abs(v.speed) > 0.1) audio.engine(v.id, position, v.kind, v.speed);
      animateVehicle(v.mesh, v, dt);
      if (v.driver === me.id) {
        me.pos.copy(position);
        me.yaw = rotation.y;
        me.pitch = 0;
      }
    }
    this.marks.update(this.vehicles, dt);
  }

  camera(cam, rayBox) {
    const { me, world } = this.game, v = this.ride;
    const { height } = v;
    const pivot = me.pos.clone().setY(height + 0.1);
    const back = vec(Math.sin(me.yaw), 0, Math.cos(me.yaw));
    // Flatten the boom under low ceilings instead of pushing into the cab.
    for (const slope of [0.38, 0.16, 0.025]) {
      const dir = back.clone().setY(slope).normalize();
      let length = 7.6;
      for (const b of world.colliders) {
        if (b.vehicleId === v.id) continue;
        const hit = rayBox(pivot, dir, b, length);
        if (hit) length = Math.max(0, hit.t - 0.25);
      }
      if (length < 4 && slope > 0.025) continue;
      cam.position.copy(pivot).addScaledVector(dir, length);
      cam.rotation.set(-Math.atan2(cam.position.y - 1, length + 6), me.yaw, 0);
      break;
    }
  }
}
