import * as THREE from 'three';
import { audio } from './audio.js';
import { hunterBoxes, outside } from './hunters.js';
import { createRaptor, animateRaptor, disposeRaptor } from './raptor.js';
import { TEX } from './textures.js';

const chest = new THREE.Vector3();
const angle = x => Math.atan2(Math.sin(x), Math.cos(x));

// The host owns pursuit and contacts. Clients interpolate the same pose for
// animation and aiming, including when the jaw comes down during a lunge.
export class RaptorPack {
  constructor(game) {
    this.game = game;
    this.animals = new Map();
    this.shadow = new THREE.PlaneGeometry(2.4, 6).rotateX(-Math.PI / 2);
    this.shade = new THREE.MeshBasicMaterial({ map: TEX.soft(), color: 0x15101a, transparent: true,
      opacity: 0.53, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  }

  sync(list, instant = false) {
    for (const [id, d] of this.animals) {
      if (list.some(state => state.id === id)) continue;
      d.group.removeFromParent();
      disposeRaptor(d.root);
      this.animals.delete(id);
    }
    for (const state of list) {
      let d = this.animals.get(state.id);
      if (!d) {
        const root = createRaptor(state.variant), group = new THREE.Group();
        const shade = new THREE.Mesh(this.shadow, this.shade);
        shade.position.y = 0.022;
        group.add(root, shade);
        this.game.scene.add(group);
        d = { group, root, name: 'Raptor', hunter: true, time: 0, nextPose: 0 };
        this.animals.set(state.id, d);
      }
      const prev = d.goal;
      if (!prev || instant || (!prev.hp && state.hp)) {
        Object.assign(d, state);
        d.group.scale.setScalar(d.size);
        d.boxes = hunterBoxes(d);
      } else {
        const head = { x: state.x - 2 * Math.sin(state.yaw), y: 1.8, z: state.z - 2 * Math.cos(state.yaw) };
        if (!state.hp && prev.hp) audio.raptor('death', head, d.size);
        else if (state.attack && !prev.attack) audio.raptor('snarl', head, d.size);
        else if (state.alert && !prev.alert) audio.raptor('alert', head, d.size);
        if (!state.hp) d.boxes = [];
        d.hp = state.hp;
        d.alert = state.alert;
      }
      d.goal = state;
    }
    if (instant) this.update(0);
  }

  update(dt) {
    const { camera, smokeEffects, fx, me } = this.game;
    if (!this.warned && this.animals.size && me.alive && outside(me.pos)) {
      this.warned = true;
      this.game.hud.toast('Raptors in the yard · Dodge sideways when they lunge', 4200);
    }
    const follow = 1 - Math.exp(-24 * dt);
    for (const d of this.animals.values()) {
      const target = d.goal;
      const delta = angle(target.yaw - d.yaw) * follow;
      d.yaw = angle(d.yaw + delta);
      d.x += (target.x - d.x) * follow;
      d.z += (target.z - d.z) * follow;
      d.speed += (target.speed - d.speed) * follow;
      d.attack = target.attack ? d.attack + (target.attack - d.attack) * follow : 0;
      d.hurt = target.hurt;
      d.dead += (target.dead - d.dead) * follow;
      d.time += dt;
      d.boxes = hunterBoxes(d);
      d.group.position.set(d.x, 0, d.z);
      d.group.rotation.y = d.yaw;
      chest.set(d.x, 1.45 * d.size, d.z);
      d.smokeHidden = smokeEffects.obscures(camera.position, chest);
      d.group.visible = !d.smokeHidden;
      const distance = camera.position.distanceToSquared(chest);
      let foot = 0;
      if (d.group.visible && (distance < 38 ** 2 || !dt || d.time >= d.nextPose)) {
        foot = animateRaptor(d.root, { time: d.time, speed: d.speed, turn: dt ? delta / dt : 0,
          attack: d.attack, hurt: d.hurt, dead: d.dead });
        d.nextPose = d.time + 0.1;
      }
      if (foot && d.speed > 4 && distance < 26 ** 2) {
        const point = new THREE.Vector3(foot * 0.32, 0.08, -0.78).multiplyScalar(d.size)
          .applyQuaternion(d.group.quaternion).add(d.group.position);
        if (audio.volume) audio.step(point, 'hard');
        fx.puff(point, 0xc5ad8b, 0.36, 0.28);
      }
    }
  }

  dispose() {
    this.sync([]);
    this.shadow.dispose();
    this.shade.dispose();
  }
}
