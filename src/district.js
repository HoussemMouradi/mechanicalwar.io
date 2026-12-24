import * as THREE from 'three';
import { audio } from './audio.js';
import { Breakaway } from './breakaway.js';
import { CharacterRig } from './characters.js';
import { buildVehicle, animateVehicle, disposeVehicle } from './fleet.js';
import { buildTank, disposeTank } from './tanks.js';
import { clearSegment } from './survival.js';
import { propBox } from './demolition.js';

const specs = {
  car: ['Hatchback', 1.86, 1.5, 4.3],
  dozer: ['Bulldozer', 2.8, 2.85, 5.2],
  loader: ['Wheel loader', 2.6, 2.9, 5.6],
};
const vec = (x, y, z) => new THREE.Vector3(x, y, z);

export class District {
  constructor(game) {
    this.game = game;
    this.vehicles = new Map();
    this.tanks = new Map();
    this.burning = new Map();
    this.broken = new Set();
    this.breakaway = new Breakaway(game.scene, game.world.colliders);
    this.extra = [];
    game.fx.colliders = game.world.colliders;
  }

  get ride() { return this.vehicles.get(this.game.me.vehicle); }

  reset({ broken = [], district } = {}) {
    this.breakaway.clear();
    this.game.fx.clear();
    audio.stopLoops();
    this.broken = new Set(broken);
    this.applyCover();
    this.sync(district || { fleet: [], tanks: [], fires: [] });
  }

  applyCover() {
    this.game.world.setBroken([...this.broken]);
    this.game.hud.buildRadarImage();
  }

  demolish(changes) {
    const { world, props, propInstances, fx, camera } = this.game;
    let cover = false, furniture = false;
    for (const [id, source, spawn] of changes) {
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
        if (source) this.broken.add(id); else this.broken.delete(id);
      }
      if (!source) continue;
      const b = p ? propBox(p) : world.parts[id];
      const pos = vec(b.x, b.y, b.z);
      if (camera.position.distanceToSquared(pos) > 2500) continue;
      fx.fracture(pos, vec(2 * b.hx, 2 * b.hy, 2 * b.hz), b.kind || 'prop', vec(...source));
      audio.fracture(pos, b.kind || 'prop');
    }
    if (cover) this.applyCover();
    if (furniture) propInstances.syncContacts(props);
    this.syncColliders();
  }

  syncColliders() {
    this.game.world.syncFurniture(this.game.props, this.extra);
  }

  sync({ fleet, tanks, fires }) {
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
      const [name, width, height, length] = specs[kind];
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
      Object.assign(v, state);
      if (driver === me.id) me.vehicle = id;
      else if (remotes.has(driver)) remotes.get(driver).vehicle = id;
      if (!driver && Math.abs(v.speed) < 0.1) audio.stopEngine(id);
      const c = Math.abs(Math.cos(yaw)), s = Math.abs(Math.sin(yaw));
      this.extra.push({ vehicleId: id, x, z, y: height / 2, hy: height / 2,
        hx: (width * c + length * s) / 2, hz: (length * c + width * s) / 2 });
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

  update(dt) {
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
  }

  camera(cam, rayBox) {
    const { me, world } = this.game, v = this.ride;
    const height = specs[v.kind][2];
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
