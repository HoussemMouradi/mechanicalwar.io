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
const pulse = (p, start, peak, end) => smoothstep(p, start, peak) * (1 - smoothstep(p, peak, end));

// Release before moving the support hand. The thumb leads the index
// finger and the pinky is last to close around the fore-end.
function release(p, type, finger) {
  const delay = (finger === 4 ? -1 : finger) * 0.009;
  const pickup = type === 'rpg' || type === 'nova';
  const loose = pulse(p - delay, 0.022, 0.101, pickup ? 0.28 : 0.18);
  const catchSpare = pulse(p - delay, 0.368, 0.438, 0.523);
  const returnHand = pulse(p - delay, 0.748, 0.831, 0.945);
  return loose + catchSpare + returnHand;
}

// Morph weights run from closed to extended. Keep a little pressure in
// reserve at rest for the trigger break, impact or winding up a throw.
export function fingerPose(digits, phase, type, left, p, pressure, draw = 0) {
  const gun = type && type !== 'knife';
  for (let i = 0; i < 5; i++) {
    const trigger = gun && !left && i === 0;
    const thumb = i === 4;
    const breath = Math.sin(phase + i * 0.78 + (left ? 0.8 : 0));
    const rest = (trigger ? 0.18 : thumb ? 0.075 : 0.045) + breath * (thumb ? 0.043 : 0.023);
    let open = rest * (1 - pressure);
    if (type === 'knife') open += (thumb ? 0.13 : 0.072) * (1 - pressure);
    if (p && left) {
      open += release(p, type, i) * (thumb ? 0.84 : 0.79 - i * 0.086);
      if (type === 'plus') open += 0.2 * pulse(p, 0.13, 0.49, 0.82);
    } else if (p && trigger) {
      open += 0.74 * reloadPose(p);
    } else if (p && thumb) {
      open += 0.3 * pulse(p, 0.1, 0.204, 0.27) + 0.22 * pulse(p, 0.767, 0.845, 0.888);
    }
    digits[i] = THREE.MathUtils.clamp(open + draw * (trigger ? 0.55 : left ? 0.23 : 0.09), 0, 1);
  }
}

// Independent beats for the initial tug, the heft of the fresh magazine,
// seating, and the short kick when the action closes. The cues coincide with
// the three audio markers, including on the slower sniper and launcher clips.
function reloadMotion(root, p, heavy) {
  const pull = pulse(p, 0.164, 0.235, 0.342);
  const lift = pulse(p, 0.395, 0.612, 0.723);
  const snap = pulse(p, 0.701, 0.732, 0.786);
  const rack = pulse(p, 0.786, 0.846, 0.91);
  const settle = pulse(p, 0.864, 0.929, 1);
  root.position.x += 0.019 * pull - 0.027 * lift + 0.014 * rack;
  root.position.y += -0.019 * pull + 0.013 * lift + 0.009 * snap - 0.01 * settle;
  root.position.z += 0.025 * pull + 0.022 * lift + 0.032 * rack - 0.014 * settle;
  root.rotation.x += 0.069 * pull - 0.044 * lift + 0.052 * rack - 0.031 * settle;
  root.rotation.y += 0.084 * lift - 0.055 * snap + 0.042 * settle;
  root.rotation.z += (heavy ? 0.6 : 1) * (-0.105 * pull + 0.088 * lift - 0.058 * rack + 0.054 * settle);
}

// A fast diagonal cut with a leading elbow, wrist snap and trailing point.
// Reverse strokes start across the body and finish high on the outside.
function cut(root, remaining, side, remote) {
  const t = 1 - remaining, reverse = side < 0;
  const wind = pulse(t, 0, 0.135, 0.39);
  const drive = pulse(t, 0.105, 0.332, 0.674);
  const through = pulse(t, 0.275, 0.524, 0.967);
  const wrist = pulse(t, 0.247, 0.45, 0.81);
  const rebound = pulse(t, 0.662, 0.858, 1);
  root.position.x += (reverse ? -0.241 : 0.043) * wind - 0.087 * drive
    + (reverse ? 0.039 : -0.299) * through + 0.018 * rebound;
  root.position.y += (reverse ? 0.033 : 0.13) * wind + 0.085 * drive
    + (reverse ? 0.129 : -0.041) * through - 0.034 * rebound;
  root.position.z += (reverse ? -0.029 : 0.015) * wind - 0.138 * drive - 0.071 * through + 0.04 * rebound;
  root.rotation.x += 0.126 * wind + 0.093 * drive + (reverse ? 0.29 : -0.33) * through - 0.087 * rebound;
  root.rotation.y += (reverse ? 0.57 : -0.21) * wind + (reverse ? -1.6 : 1.11) * wrist;
  root.rotation.z += (reverse ? -0.21 : -0.62) * wind + (reverse ? -0.48 : -0.89) * wrist + 0.13 * rebound;
  if (remote) {
    // The world model starts at the hip. Bring it up to chest level
    // and compensate for its pitched mount without moving the head pivot.
    const guard = pulse(t, 0, 0.21, 0.93);
    root.position.y += guard * 0.11;
    root.position.z -= guard * 0.055;
    root.rotation.x -= guard * 0.39;
  }
  return Math.min(1, wind + drive + wrist);
}

const previous = new THREE.Object3D(), offset = new THREE.Vector3(), inverse = new THREE.Quaternion();

// Sample 24 ms behind the blade even at low frame rates. This avoids a
// long streak after a hitch and never carries history across weapon swaps.
function knifeStroke(root, weapon, remaining, side) {
  const remote = root === weapon;
  const { blur, muzzle } = weapon.userData.parts;
  previous.position.copy(root.position);
  previous.rotation.copy(root.rotation);
  const pressure = cut(root, remaining, side, remote);
  blur.visible = remaining > 0.39 && remaining < 0.85;
  if (!blur.visible) return pressure;
  cut(previous, remaining + 0.077, side, remote);
  offset.copy(muzzle.position);
  if (!remote) offset.applyQuaternion(weapon.quaternion);
  offset.applyQuaternion(previous.quaternion).add(previous.position).sub(root.position);
  offset.applyQuaternion(inverse.copy(root.quaternion).invert());
  if (!remote) offset.applyQuaternion(inverse.copy(weapon.quaternion).invert());
  offset.sub(muzzle.position).multiplyScalar(pulse(remaining, 0.39, 0.63, 0.85));
  blur.matrix.makeRotationZ(Math.atan2(offset.y, offset.x));
  offset.toArray(blur.matrix.elements, 0);
  blur.matrix.setPosition(0, 0.017, 0);
  blur.matrixWorldNeedsUpdate = true;
  return pressure;
}

// Called after the game has placed the holder and animated its action,
// before fitting the sleeves between the final wrists and camera-space elbows.
export function actionPose(vm, type, wp, p, dt) {
  const state = vm.userData;
  state.gripPhase = (state.gripPhase || 0) + dt * 2.7;
  const weaponType = state.weapon.userData.parts ? type : null;
  const draw = smoothstep(wp.drawT || 0, 0, 0.4);
  let pressure = weaponType ? wp.slideT || 0 : wp.charge || 0;
  if (type === 'knife' && (wp.slashT || state.weapon.userData.parts.blur.visible)) {
    pressure = knifeStroke(vm, state.weapon, wp.slashT || 0, wp.slashSide);
  }
  if (p) reloadMotion(vm, p, type === 'rpg' || type === 'plus');
  for (const { hand } of state.arms || []) {
    const { side, digits } = hand.userData;
    fingerPose(digits, state.gripPhase, weaponType, side < 0, p, pressure, draw);
  }
}

// Follow a point on the moving model through its full transform. The empty
// hand dips out of frame first, then comes back with the replacement.
function launcherPose(parts, p, loaded) {
  const { rocket, spare, leftHand: hand } = parts;
  const travel = 1 - smoothstep(p, 0.46, 0.76);
  const reach = smoothstep(p, 0.09, 0.32) * (1 - smoothstep(p, 0.76, 0.97));
  const dip = 1 - smoothstep(p, 0.24, 0.46);
  const roll = Math.sin(travel * Math.PI);
  rocket.visible = loaded && p < 0.46;
  spare.visible = p >= 0.46;
  spare.rotation.set(-0.19 * roll, -0.3 * roll, -0.14 * roll);
  spare.position.set(-0.33 * travel, -(hand ? 0.85 : 0.49) * travel, 0.33 * travel - 0.1 * roll);
  const target = new THREE.Vector3(-0.024, 0.037, -0.613)
    .applyEuler(spare.rotation).add(spare.position);
  if (p < 0.46) target.lerp(stow.set(-0.32, hand ? -0.81 : -0.45, -0.09), dip);
  if (hand) {
    hand.position.copy(hand.userData.base).lerp(target, reach);
    hand.position.x -= 0.09 * Math.sin(Math.PI * reach);
    hand.rotation.set(reach * (0.32 + spare.rotation.x), reach * (spare.rotation.y - 0.16), reach * (0.32 + spare.rotation.z));
  }
  return { target, reach };
}

const stow = new THREE.Vector3(), grasp = new THREE.Quaternion();

// Returns an attachment point in item space for the remote arm solver.
export function exchange(parts, type, p, loaded) {
  const old = parts.mag || parts.rocket;
  if (!old || !parts.spare) return null;
  if (parts.rocket) return launcherPose(parts, p, loaded);
  const base = old.userData.rest, spare = parts.spare;
  const compact = type === 'glock', large = type === 'plus', shell = type === 'nova';
  const reach = smoothstep(p, 0.048, 0.195) * (1 - smoothstep(p, 0.768, 0.953));
  const outgoing = p < 0.45;
  const amount = outgoing ? smoothstep(p, 0.212, 0.429) : 1 - smoothstep(p, 0.463, 0.737);
  // Pull straight until clear. Align the new magazine before driving it
  // home, so its top never swings through the side of the receiver.
  const clear = smoothstep(amount, compact ? 0.34 : 0.395, 1);
  const screenExit = parts.leftHand ? 0.41 * smoothstep(amount, 0.7, 1) : 0;
  const travel = (compact ? 0.245 : 0.32) * amount + screenExit;
  const swing = Math.sin(clear * Math.PI);
  const x = -clear * (0.16 + 0.077 * smoothstep(p, 0.385, 0.521));
  const z = (compact ? 0.055 : 0) * amount + clear * 0.058 - swing * 0.033;
  const y = -travel + latchPose(p) * 0.005;
  old.visible = p < 0.44;
  spare.visible = p >= 0.46;
  // The tube-fed Nova keeps its chambered shell in place while the
  // empty hand goes to the belt. Use the hidden spare to guide that hand.
  const active = outgoing && !shell ? old : spare;
  active.position.set(base.x + x, base.y + y, base.z + z);
  active.rotation.set(-swing * 0.28, -swing * 0.34, -clear * 0.29);
  const target = new THREE.Vector3();
  if (compact) target.set(-0.008, -0.104, 0.052);
  else if (shell) target.set(0, -0.023, 0.024);
  else if (large) target.set(-0.021, -0.086, 0);
  else if (type === 'awp') target.set(0.009, -0.089, -0.08);
  else target.set(0.011, type === 'mp5' ? -0.084 : -0.107, type === 'ump45' ? 0 : -0.018);
  target.applyQuaternion(active.quaternion).add(active.position);
  const arc = Math.sin(reach * Math.PI);
  if (parts.leftHand) {
    const hand = parts.leftHand;
    hand.position.copy(hand.userData.base).lerp(target, reach);
    hand.position.x -= arc * 0.094;
    hand.position.y -= arc * 0.056;
    // The palm comes around the front of the box. Keep this local
    // orientation attached to the mag during its entire free travel.
    hand.rotation.set(compact ? 0.14 : shell ? 0.24 : 1.23, -0.17, 0.15);
    grasp.copy(active.quaternion).multiply(hand.quaternion);
    hand.quaternion.identity().slerp(grasp, reach);
    hand.rotation.z += arc * (compact ? -0.5 : 0.64);
    hand.rotation.y += arc * (compact ? 0.48 : -0.78);
  }
  return { target, reach };
}

export function remoteSlash(rig, remaining, side) {
  const weapon = rig.hold.children[0];
  weapon.position.set(0, 0, 0);
  weapon.rotation.set(0, 0, 0);
  const pressure = knifeStroke(weapon, weapon, remaining, side);
  const right = new THREE.Vector3(...rig.grip.r).applyQuaternion(weapon.quaternion).add(weapon.position);
  rig.poseArms(right.toArray(), null);
  rig.armL.upper.rotation.x += pressure * 0.48;
  rig.armL.lower.rotation.x += pressure * 0.89;
  rig.armR.end.rotation.z = weapon.rotation.z * 0.6;
  return pressure;
}

export function remotePose(rig, progress, fire) {
  if (!rig.weaponType || rig.propKey) return;
  const weapon = rig.hold.children[0], { parts } = weapon.userData;
  if (!parts.spare) return;
  const tilt = reloadPose(progress);
  weapon.rotation.set(0.13 * tilt + 0.09 * fire, -0.07 * tilt, -0.52 * tilt);
  weapon.position.set(0.035 * tilt, 0.018 * tilt, 0.037 * fire);
  if (progress) reloadMotion(weapon, progress, rig.weaponType === 'rpg' || rig.weaponType === 'plus');
  if (parts.rocket) {
    const seating = smoothstep(progress, 0.52, 0.704);
    weapon.position.z += (0.035 + 0.202 * seating) * tilt;
    weapon.rotation.y += (0.34 + 0.27 * seating) * tilt;
    weapon.rotation.x -= 0.29 * tilt;
  }
  const pose = exchange(parts, rig.weaponType, progress, true);
  const { r, l } = rig.grip;
  const point = coords => new THREE.Vector3(...coords).applyEuler(weapon.rotation).add(weapon.position).toArray();
  const left = new THREE.Vector3(...l).lerp(pose.target, pose.reach);
  const arc = Math.sin(pose.reach * Math.PI);
  left.x -= arc * 0.094;
  left.y -= arc * 0.056;
  rig.poseArms(point(r), point(left.toArray()));
  rig.armL.end.rotation.z = pose.reach * 0.83;
  rig.armR.end.rotation.z = weapon.rotation.z;
  fingerPose(rig.armL.digits, rig.phase, rig.weaponType, true, progress, fire);
  fingerPose(rig.armR.digits, rig.phase, rig.weaponType, false, progress, fire);
}
