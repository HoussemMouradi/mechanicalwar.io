const { test, expect } = require('@playwright/test');
const { stepProp, GRAVITY } = require('../src/prop-physics.js');
const { PROPS } = require('../src/config.js');

const dt = 1 / 120;
const bounds = { minX: -76, maxX: 76, minZ: -56, maxZ: 56 };
function prop(type, overrides = {}) {
  return { id: 'item', type, x: 0, y: 1, z: 0, rx: 0, ry: 0, rz: 0, vx: 0, vy: 0, vz: 0, spin: 0, ...overrides };
}
function panel(x, kind = 'metal') {
  return { x, y: 1, z: 0, hx: 0.005, hy: 1, hz: 2, kind };
}
function settle(p, colliders = [], step = dt) {
  for (let t = 0; t < 6; t += step) if (stepProp(p, step, colliders, bounds)) return;
  throw Error(p.type + ' failed to settle');
}

test('a fast throw rebounds from the nearest thin pane and uses the remaining substep', () => {
  for (const sign of [-1, 1]) {
    const near = panel(sign * 0.14), far = panel(sign * 0.19);
    for (const panels of [[near, far], [far, near]]) {
      const p = prop('mug', { vx: sign * 30, vy: GRAVITY * dt });
      stepProp(p, dt, [{ ...panel(sign * 0.08), noProps: true }, { ...panel(0), propId: p.id }, ...panels], bounds);
      expect(p.contact).toBe(near);
      expect(p.contactSpeed).toBe(30);
      expect(sign * p.vx).toBeLessThan(0);
      expect(sign * p.x).toBeCloseTo(0.085 + sign * p.vx * (dt - 0.085 / 30), 6);
      expect(p.contactPoint[0]).toBeCloseTo(sign * 0.135, 6);
      expect(sign * p.contactImpulse[0]).toBeGreaterThan(0);
      expect(Math.hypot(...p.contactImpulse)).toBeLessThanOrEqual(10);
      stepProp(p, dt, [], bounds);
      expect(p.contact).toBeNull();
      expect(p.bounced).toBe(false);
    }
  }
});

test('diagonal motion clears a corner and scraping a wall preserves tangential speed', () => {
  const clear = prop('mug', { vx: 18, vz: 18 });
  stepProp(clear, dt, [{ ...panel(0.15), hz: 0.005 }], bounds);
  expect(clear.contact).toBeNull();
  expect(clear.x).toBeCloseTo(0.15);
  expect(clear.z).toBeCloseTo(0.15);

  const scrape = prop('mug', { vx: 2.5, vz: 20 });
  stepProp(scrape, dt, [panel(0.06)], bounds);
  expect(scrape.contactSpeed).toBeCloseTo(2.5);
  expect(scrape.vz).toBeGreaterThan(18);
});

test('a tilted keyboard catches the top of a shelf that would clear its flat silhouette', () => {
  const shelf = { x: 0, y: 0.6, z: 0, hx: 1, hy: 0.005, hz: 1, kind: 'wood' };
  const flat = prop('keyboard', { vy: -22 }), tilted = { ...flat, rz: Math.PI / 2 };
  stepProp(flat, dt, [shelf], bounds);
  stepProp(tilted, dt, [shelf], bounds);
  expect(flat.contact).toBeNull();
  expect(tilted.contact).toBe(shelf);
  expect(tilted.contactPoint[1]).toBeCloseTo(0.605);
  expect(tilted.vy).toBeGreaterThan(0);
  expect(tilted.spin).toBe(0);
  settle(tilted, [shelf]);
  expect(tilted.y).toBeCloseTo(0.605 + PROPS.keyboard.half[1]);
  expect(tilted.rz).toBe(0);
});

test('rebound depends on the wall finish and off-center blows turn the object', () => {
  const launch = { vx: 20, vy: GRAVITY * dt };
  const wood = prop('mug', launch), metal = { ...wood };
  stepProp(wood, dt, [panel(0.14, 'wood')], bounds);
  stepProp(metal, dt, [panel(0.14)], bounds);
  expect(wood.vx).toBeLessThan(0);
  expect(metal.vx).toBeLessThan(wood.vx);
  expect(metal.spin).toBeCloseTo(0);
  const spins = [-1, 1].map(sign => {
    const edge = prop('mug', launch);
    stepProp(edge, dt, [{ ...panel(0.14), y: 1 + sign * 0.08, hy: 0.05 }], bounds);
    return edge.spin;
  });
  expect(spins[0] * spins[1]).toBeLessThan(0);
});

test('separating overlap, ceiling and arena contacts resolve with the correct normals', () => {
  const ceiling = { x: 0, y: 1.12, z: 0, hx: 2, hy: 0.01, hz: 2 };
  const p = prop('mug', { x: 0.05, vx: -5 });
  stepProp(p, dt, [panel(0.1)], bounds);
  expect(p.vx).toBe(-5);
  expect(p.x).toBeCloseTo(0.045 - 5 * dt);
  expect(p.bounced).toBe(false);
  const corner = prop('mug', { x: 0.88, vx: 18, vy: 17 });
  stepProp(corner, dt, [ceiling], { ...bounds, maxX: 1 });
  expect(corner.vx).toBeLessThan(0);
  expect(corner.vy).toBeLessThan(0);
  expect(corner.x).toBeLessThan(0.95);
  expect(corner.y).toBeLessThan(1.05);
  expect(corner.contact).toBe(ceiling);
});

test('chairs coast farther than desks, with stable stopping distances across step sizes', () => {
  const slide = (type, step) => {
    const p = prop(type, { y: PROPS[type].half[1], vx: 6 });
    settle(p, [], step);
    expect(p.y).toBeCloseTo(PROPS[type].half[1]);
    expect(p.vx).toBe(0);
    return p.x;
  };
  const desk = slide('desk', dt), chair = slide('chair', dt);
  expect(chair).toBeGreaterThan(2 * desk);
  expect(Math.abs(chair - slide('chair', dt / 2))).toBeLessThan(0.03);
});

test('the network flight state alone reproduces a tumbling throw through upright rest', () => {
  for (const type of Object.keys(PROPS)) {
    const p = prop(type, { y: 1.55, ry: 0.7, vx: 13, vy: 1.6, vz: -8, spin: type === 'disc' ? 39 : 8 });
    const walls = [panel(2)];
    for (let i = 0; i < 20; i++) stepProp(p, dt, walls, bounds);
    const { x, y, z, ry, vx, vy, vz, spin, rx, rz } = p;
    const joined = prop(type, { x, y, z, ry, vx, vy, vz, spin, rx, rz });
    settle(p, walls);
    settle(joined, walls);
    expect(joined).toEqual(p);
    expect(p.y).toBeCloseTo(PROPS[type].half[1], 5);
    expect([p.rx, p.rz, p.spin, p.vx, p.vy, p.vz]).toEqual([0, 0, 0, 0, 0, 0]);
  }
});

test('a load tips off a ledge but two coplanar supports can hold a bridge', () => {
  const left = { x: -0.4, y: 0.5, z: 0, hx: 0.3, hy: 0.5, hz: 1 };
  const right = { ...left, x: 0.4 };
  const desk = prop('desk', { y: 1 + PROPS.desk.half[1] });
  const bridge = { ...desk };
  settle(bridge, [left, right]);
  expect(bridge.x).toBe(0);
  expect(bridge.y).toBeCloseTo(desk.y);
  let tumbled = false;
  for (let i = 0; i < 720; i++) {
    if (stepProp(desk, dt, [left], bounds)) break;
    if (desk.vy < -1 && Math.abs(desk.rz) > 0.01) tumbled = true;
  }
  expect(tumbled).toBe(true);
  expect(desk.y).toBeCloseTo(PROPS.desk.half[1]);
});

test('a tumbling desk settles in a gap just wide enough for its upright pose', () => {
  const shelf = { x: 0, y: 0.48, z: 0, hx: 0.7, hy: 0.48, hz: 1.2, kind: 'wood' };
  const wall = { ...panel(2.54), hx: 0.04 };
  const desk = prop('desk', { x: 1.6, y: 0.85, vy: -1, ry: Math.PI / 6, rz: 0.3, spin: 3 });
  settle(desk, [shelf, wall]);
  expect(desk.y).toBeCloseTo(PROPS.desk.half[1]);
  expect(desk.x).toBeCloseTo(1.6, 1);
});

test('a thrown mug hits the angled vehicle face with the same restitution as metal', () => {
  const d = Math.SQRT1_2;
  const hull = { cos: d, sin: d, hx: 1, hz: 2 };
  const vehicle = { vehicleId: 'car', x: 0, y: 1, z: 0, hx: 3 * d, hy: 1, hz: 3 * d, hull };
  const angled = prop('mug', { x: 1.2 * d, z: -1.2 * d, vx: -24 * d, vz: 24 * d, vy: GRAVITY * dt });
  const direct = prop('mug', { vx: 24, vy: GRAVITY * dt });
  stepProp(angled, dt, [vehicle], bounds);
  stepProp(direct, dt, [panel(0.15)], bounds);
  expect(angled.contact).toBe(vehicle);
  expect(angled.contactSpeed).toBeCloseTo(24);
  expect(angled.vx).toBeCloseTo(-direct.vx * d);
  expect(angled.vz).toBeCloseTo(direct.vx * d);
  expect(angled.contactPoint[0]).toBeCloseTo(d);
  expect(angled.contactPoint[2]).toBeCloseTo(-d);
});
