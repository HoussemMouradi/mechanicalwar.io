const { test, expect } = require('@playwright/test');
const { Driving, contact, footprint } = require('../src/driving.js');
const { firstContact } = require('../src/contacts.js');
const { stepGrenade } = require('../src/survival.js');
const { stepProp } = require('../src/prop-physics.js');
const { buildVehicle, animateVehicle, disposeVehicle } = require('../src/fleet.js');

function setup(...spots) {
  const events = [];
  const host = {
    phase: 'live', players: new Map(),
    world: { colliders: [], bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 } },
    emit(event) { events.push(event); },
    crush(c, v, speed, nx, nz, point) {
      events.push({ type: 'contact', speed, nx, nz, point });
      return false;
    },
  };
  const d = new Driving(host, spots.map((spot, i) => ({ id: String(i), kind: 'car', x: 0, z: 0, yaw: 0, ...spot })));
  const [a, b] = d.vehicles.values();
  return { d, a, b, events };
}

const energy = v => 0.5 * (v.mass * (v.vx ** 2 + v.vz ** 2) + v.inertia * v.spin ** 2);
const angular = v => v.inertia * v.spin + v.mass * (v.z * v.vx - v.x * v.vz);
const slip = v => v.vx * v.cos - v.vz * v.sin;

test('off-centre T-bones redirect momentum and spin the struck end away from the ram', () => {
  for (const x of [-1.8, 0, 1.8]) {
    const { d, a, b, events } = setup({ x, z: 3 }, { yaw: Math.PI / 2 });
    a.vz = -15;
    a.owner = 'rammer';
    const before = energy(a), momentum = angular(a);
    d.collide(a, b, contact(a, b));
    expect(b.owner).toBe(a.owner);
    expect(a.mass * a.vx + b.mass * b.vx).toBeCloseTo(0, 8);
    expect(a.mass * a.vz + b.mass * b.vz).toBeCloseTo(-15 * a.mass, 8);
    expect(angular(a) + angular(b)).toBeCloseTo(momentum, 8);
    expect(energy(a) + energy(b)).toBeLessThan(before);
    // The spark is inside both the bumper and the other car's side.
    const [px, , pz] = events[0].p;
    expect(Math.abs(px - a.x)).toBeLessThan(a.hx);
    expect(Math.abs(px)).toBeLessThan(b.hz);
    expect(pz).toBeCloseTo(b.z + b.hx);
    if (x) {
      expect(b.spin * Math.sign(x)).toBeGreaterThan(2);
      expect(Math.abs(a.spin)).toBeLessThan(Math.abs(b.spin));
    } else {
      expect(a.spin).toBeCloseTo(0, 8);
      expect(b.spin).toBeCloseTo(0, 8);
    }
  }
});

test('a dozer cannot push a parked car through a wall or overlap its chassis', () => {
  const { d, a, b } = setup({ kind: 'dozer', z: 8 }, {});
  d.host.world.bounds.minZ = -b.hz;
  a.vz = -9;
  a.controls = { gas: 1 };
  let overlap = 0;
  for (let i = 0; i < 40; i++) {
    d.step(0.05);
    overlap = Math.max(overlap, contact(a, b)?.depth || 0);
  }
  expect(overlap).toBeLessThan(0.001);
  expect(b.z).toBeGreaterThanOrEqual(0);
  expect(b.crush.rear).toBeGreaterThan(0);
  expect(b.crush.front).toBeGreaterThan(0);
  expect(a.speed).toBeCloseTo(0);
});

test('narrow posts load the actual contact point and a rotating bumper can strike or separate', () => {
  const post = { partId: 0, kind: 'concrete', x: 0.8, z: -2.2, hx: 0.1, hz: 0.1, y: 1, hy: 1 };
  const { d, a, events } = setup({});
  d.host.world.colliders.push(post);
  a.spin = -3;
  a.vz = -1;
  d.environment(a);
  expect(events).toEqual([]); // The bumper corner was backing away.
  a.z = 0;
  a.spin = 0;
  a.vz = -15;
  const before = energy(a);
  d.environment(a);
  expect(events[0].point).toEqual({ x: 0.8, z: -2.1 });
  expect(events[0].speed).toBeLessThan(15);
  expect(events[1].p).toEqual([0.8, 0.65, -2.1]);
  expect(a.spin).toBeLessThan(0);
  expect(a.vz - a.spin * post.x).toBeGreaterThan(0);
  expect(energy(a)).toBeLessThan(before);
});

test('a light scrape loses some tangent speed without folding the panel or stopping the car', () => {
  const { d, a } = setup({});
  a.vx = 2;
  a.vz = -20;
  d.wall(a, -1, 0, 0.01);
  expect(a.vx).toBeCloseTo(0);
  expect(a.vz).toBeGreaterThan(-20);
  expect(a.vz).toBeLessThan(-18);
  expect(a.crush).toEqual({});
});

test('world-space impulse scales with mass and only an offset line of action creates yaw', () => {
  const { d, a, b } = setup({}, { kind: 'dozer', x: 6 });
  for (const v of [a, b]) {
    d.impulse(v, 0, 7);
    expect(v.vz * v.mass).toBeCloseTo(7);
    expect(v.spin).toBe(0);
    d.impulse(v, 0, -7, { x: v.x + 0.5, z: v.z });
    expect(v.vz).toBeCloseTo(0);
    expect(v.spin * v.inertia).toBeCloseTo(3.5);
  }
  expect(a.spin).toBeGreaterThan(b.spin);
});

function driving(kind, speed) {
  const { d, a } = setup({ kind });
  const driver = { id: 'driver', alive: true, x: a.hx + 0.5, y: 0, z: 0 };
  d.host.players.set(driver.id, driver);
  expect(d.enter(driver, a.id)).toBe(true);
  a.vz = -speed;
  return { d, a, run(seconds, controls, dt = 0.05) {
    for (let i = 0; i < Math.round(seconds / dt); i++) {
      d.input(driver, controls);
      d.step(dt);
    }
  } };
}

test('locking the rear axle steps the tail out and releasing it recovers grip', () => {
  const turn = driving('car', 24), drift = driving('car', 24);
  turn.run(0.5, { steer: 1, gas: 1 });
  drift.run(0.5, { steer: 1, brake: true });
  expect(Math.abs(slip(drift.a))).toBeGreaterThan(Math.abs(slip(turn.a)) + 2);
  expect(drift.a.spin).toBeGreaterThan(turn.a.spin);
  expect(drift.a.speed).toBeLessThan(turn.a.speed);
  drift.run(1.6, { gas: 1 });
  expect(slip(drift.a)).toBeCloseTo(0);
  expect(drift.a.spin).toBeCloseTo(0);
  expect(drift.a.speed).toBeCloseTo(24);
});

test('wheels reverse steering under reverse motion and controls agree across host tick rates', () => {
  for (const kind of ['car', 'loader']) {
    const fwd = driving(kind, 8), fast = driving(kind, 8), rev = driving(kind, -6);
    fwd.run(0.75, { steer: 1, gas: 1 });
    fast.run(0.75, { steer: 1, gas: 1 }, 1 / 60);
    rev.run(0.75, { steer: 1, gas: -1 });
    expect(fwd.a.yaw).toBeGreaterThan(0.4);
    expect(rev.a.yaw).toBeLessThan(-0.4);
    expect(fwd.d.list()).toEqual(fast.d.list());
  }
});

test('pivoting a stationary dozer drives its two belts in opposite directions', () => {
  const { d, run } = driving('dozer', 0);
  run(0.5, { steer: 1 });
  const [state] = d.list();
  expect(state).toMatchObject({ speed: 0, x: 0, z: 0 });
  expect(state.spin).toBeGreaterThan(0);
  const mesh = buildVehicle('dozer');
  try {
    const tracks = mesh.getObjectByName('tracks');
    // Read one shoe on each straight top run before and after a pivot.
    const z = index => tracks.instanceMatrix.array[16 * index + 14];
    const left = 4, right = left + tracks.count / 2;
    const l0 = z(left), r0 = z(right);
    animateVehicle(mesh, state, 0.05);
    expect(z(left)).toBeGreaterThan(l0);
    expect(z(right)).toBeLessThan(r0);
    expect(z(left) - l0).toBeCloseTo(r0 - z(right));
  } finally {
    disposeVehicle(mesh);
  }
});

function diagonalCar() {
  const hull = footprint({ kind: 'car', yaw: Math.PI / 4, x: 0, z: 0 });
  return { vehicleId: 'car', x: 0, z: 0, y: hull.height / 2, hx: hull.ax, hz: hull.az, hy: hull.height / 2, hull };
}

const bounds = { minX: -10, maxX: 10, minZ: -10, maxZ: 10 };

test('grenades and furniture clear the empty corners of a diagonal car and bank off its door', () => {
  const car = diagonalCar();
  for (const z of [-1.9, 0]) {
    const flight = { x: 2, y: 0.8, z, vx: -20, vy: 0, vz: 0 };
    const grenade = { ...flight, kind: 'frag', remaining: 1 };
    const mug = { ...flight, type: 'mug', rx: 0, ry: 0, rz: 0, spin: 0 };
    stepGrenade(grenade, 0.05, [car], bounds);
    stepProp(mug, 0.05, [car], bounds);
    for (const p of [grenade, mug]) {
      if (z) {
        expect(p.x).toBeCloseTo(1);
        expect(p.vz).toBe(0);
      } else {
        expect(p.vz).toBeLessThan(-5);
        expect(p.vx - p.vz).toBeGreaterThan(0);
        expect(Math.hypot(p.vx, p.vz)).toBeLessThan(20);
      }
    }
    if (!z) {
      const [x, , hitZ] = mug.contactPoint;
      expect(x * car.hull.cos - hitZ * car.hull.sin).toBeCloseTo(car.hull.hx);
    }
  }
});

test('a rotated hull resolves initial overlap, corner strikes and roof contacts on separate axes', () => {
  const car = diagonalCar();
  const { cos, sin, hx, hz } = car.hull;
  const h = { x: 0.1, y: 0.1, z: 0.1 };
  const p = { x: hx * cos, y: 0.7, z: -hx * sin, vx: cos, vy: 0, vz: -sin };
  const overlap = firstContact(p, h, 0.1, [car], bounds);
  expect(overlap.t).toBe(0);
  expect(overlap.depth).toBeCloseTo(0.1 * Math.SQRT2);
  expect(overlap.normal).toEqual({ x: cos, y: 0, z: -sin });
  p.x += overlap.depth * overlap.normal.x;
  p.z += overlap.depth * overlap.normal.z;
  expect(firstContact(p, h, 0.1, [car], bounds)).toBeNull();

  const cornerZ = hz * cos - hx * sin;
  const corner = firstContact({ ...p, x: 3, z: cornerZ, vx: -10, vz: 0 }, h, 0.1, [car], bounds);
  expect(corner.normal.x).toBe(1);
  expect(corner.t).toBeCloseTo((3 - car.hx - h.x) / 10);
  expect(corner.point[0]).toBeCloseTo(car.hx);
  expect(corner.point[2]).toBeCloseTo(cornerZ);
  const roof = firstContact({ ...p, x: 0, y: 2, z: 0, vx: 0, vy: -10, vz: 0 }, h, 0.1, [car], bounds);
  expect(roof).toMatchObject({ axis: 'y', side: 1, position: 1.6 });
});
