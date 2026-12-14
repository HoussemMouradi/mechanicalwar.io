import * as THREE from 'three';

const { smoothstep } = THREE.MathUtils;

// Analytic underdamped spring. The return and small overshoot take the same
// amount of time at 30, 60 or 144 Hz, even with multiple queued impulses.
function spring(k, key, velocity, decay, frequency, dt) {
  const x = k[key], v = k[velocity], a = (v + decay * x) / frequency;
  const c = Math.cos(frequency * dt), s = Math.sin(frequency * dt), fade = Math.exp(-decay * dt);
  k[key] = (x * c + a * s) * fade;
  k[velocity] = (v * c - (frequency * x + decay * a) * s) * fade;
}

export function recoilFrame(k, dt) {
  spring(k, 'z', 'vz', 20, 19, dt);
  spring(k, 'rx', 'pitchSpeed', 16, 18, dt);
  spring(k, 'roll', 'rollSpeed', 13, 16, dt);
}

export function recoilImpulse(k, power, shot) {
  k.vz += 1.05 + 0.67 * power;
  k.pitchSpeed += 1.45 + 1.39 * power;
  k.rollSpeed += Math.sin(shot * 2.3) * (0.56 + 0.57 * power);
}

// Art-directed poses. The outgoing piece clears the frame before the second
// one rises from the left. Both share GPU buffers, but never a transform.
export function makeExchange(weapon) {
  const parts = weapon.userData.parts;
  const old = parts.mag || parts.rocket;
  if (!old) return;
  const spare = old.clone();
  spare.name = 'spare';
  spare.visible = false;
  weapon.add(spare);
  parts.spare = spare;
  old.userData.rest = old.position.clone();
}

export const reloadPose = p => smoothstep(p, 0, 0.21) * (1 - smoothstep(p, 0.8, 1));
export const latchPose = p => Math.sin(Math.PI * smoothstep(p, 0.705, 0.786));

// Follow a point on the moving model through its full transform. The empty
// hand dips out of frame first, then comes back with the replacement.
function launcherPose(parts, p, loaded) {
  const { rocket, spare, leftHand: hand } = parts;
  const travel = 1 - smoothstep(p, 0.46, 0.76);
  const reach = smoothstep(p, 0.09, 0.32) * (1 - smoothstep(p, 0.76, 0.97));
  const dip = 1 - smoothstep(p, 0.09, 0.46);
  const roll = Math.sin(travel * Math.PI);
  rocket.visible = loaded && p < 0.46;
  spare.visible = p >= 0.46;
  spare.rotation.set(-0.19 * roll, -0.3 * roll, -0.14 * roll);
  spare.position.set(-0.33 * travel, -(hand ? 0.85 : 0.49) * travel, 0.33 * travel - 0.1 * roll);
  const target = new THREE.Vector3(-0.024, 0.037, -0.613)
    .applyEuler(spare.rotation).add(spare.position);
  if (p < 0.46) target.set(-0.32, hand ? -0.81 : -0.45, -0.19 + dip * 0.1);
  if (hand) {
    hand.position.copy(hand.userData.base).lerp(target, reach);
    hand.position.x -= 0.09 * Math.sin(Math.PI * reach);
    hand.rotation.set(reach * (0.32 + spare.rotation.x), reach * (spare.rotation.y - 0.16), reach * 0.32);
  }
  return { target, reach };
}

// Returns an attachment point in item space for the remote arm solver.
export function exchange(parts, type, p, loaded) {
  const old = parts.mag || parts.rocket;
  if (!old || !parts.spare) return null;
  if (parts.rocket) return launcherPose(parts, p, loaded);
  const base = old.userData.rest, spare = parts.spare;
  const out = smoothstep(p, 0.212, 0.435);
  const incoming = 1 - smoothstep(p, 0.465, 0.742);
  const reach = smoothstep(p, 0.055, 0.203) * (1 - smoothstep(p, 0.775, 0.95));
  const compact = type === 'glock', large = type === 'plus';
  const baseY = compact ? -0.114 : type === 'awp' ? -0.09 : large ? -0.079 : -0.109;
  const baseZ = compact ? 0.055 : type === 'awp' ? -0.08 : type === 'nova' ? 0.024 : -0.018;
  const amount = p < 0.45 ? out : incoming;
  const screenExit = parts.leftHand ? 0.47 * smoothstep(amount, 0.72, 1) : 0;
  const travel = (compact ? 0.26 : 0.34) * amount + screenExit;
  const swing = Math.sin(amount * Math.PI);
  const x = -amount * (p < 0.45 ? 0.15 : 0.245);
  const z = amount * 0.045 - swing * 0.042;
  const y = -travel + latchPose(p) * 0.006;
  old.visible = p < 0.44;
  spare.visible = p >= 0.46;
  const active = p < 0.45 ? old : spare;
  active.position.set(base.x + x, base.y + y, base.z + z);
  active.rotation.set(-swing * 0.32, -swing * 0.34, -amount * 0.21);
  const target = new THREE.Vector3(base.x + x, base.y + y + baseY, base.z + z + baseZ);
  if (parts.leftHand) {
    const hand = parts.leftHand;
    hand.position.copy(hand.userData.base).lerp(target, reach);
    hand.position.x -= (large ? 0.017 : compact ? 0.005 : -0.026) * reach + Math.sin(reach * Math.PI) * 0.083;
    hand.position.y -= Math.sin(reach * Math.PI) * 0.046;
    hand.rotation.set(reach * 0.36, -reach * 0.33, reach * 0.23);
  }
  return { target, reach };
}

export function remotePose(rig, progress, fire) {
  if (!rig.weaponType || rig.propKey) return;
  const weapon = rig.hold.children[0], { parts } = weapon.userData;
  if (!parts.spare) return;
  const tilt = reloadPose(progress);
  weapon.rotation.set(0.13 * tilt + 0.09 * fire, -0.07 * tilt, -0.52 * tilt);
  weapon.position.set(0.035 * tilt, 0.018 * tilt, 0.037 * fire);
  const pose = exchange(parts, rig.weaponType, progress, true);
  const { r, l } = rig.grip;
  const point = coords => new THREE.Vector3(...coords).applyEuler(weapon.rotation).add(weapon.position).toArray();
  const left = new THREE.Vector3(...l).lerp(pose.target, pose.reach);
  rig.poseArms(point(r), point(left.toArray()));
}
