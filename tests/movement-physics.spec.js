const { test, expect } = require('@playwright/test');
const { stepPlayer, overlap } = require('../src/movement.js');

const bounds = { minX: -40, maxX: 40, minZ: -28, maxZ: 28 };
const idle = { x: 0, z: 0 }, right = { x: 1, z: 0 };
function player(x = 0, y = 0, z = 0) {
  return { pos: { x, y, z }, vel: { x: 0, y: 0, z: 0 }, onGround: y === 0 };
}

function tick(m, colliders, dt, wish = idle, jump = false) {
  return stepPlayer(m, { colliders, bounds }, wish, 6, jump, dt);
}

test('a shove hits the nearest thin panel and keeps tangential momentum', () => {
  const panel = x => ({ x, y: 1, z: 0, hx: 0.005, hy: 1, hz: 2 });
  for (const walls of [[panel(1), panel(1.5)], [panel(1.5), panel(1)]]) {
    const m = player(0, 0.4);
    m.vel = { x: 240, y: 2, z: 4 };
    expect(tick(m, walls, 0.05).slam).toBeCloseTo(240);
    expect(m.pos.x).toBeCloseTo(0.695, 4);
    expect(m.vel.x).toBe(0);
    expect(m.pos.z).toBeCloseTo(0.2, 5);
    expect(m.vel.y).toBeCloseTo(1, 5);
  }
});

test('a glancing hit slides around a rounded corner in either direction', () => {
  for (const sign of [-1, 1]) {
    const box = { x: 1, y: 1, z: 0, hx: 0.25, hy: 1, hz: 1 };
    const m = player(0, 0.5, sign * 1.25);
    expect(overlap([box], 0.5, m.pos.y, m.pos.z, 1.8)).toBeNull();
    m.vel.x = 18;
    tick(m, [box], 0.05);
    expect(m.vel.x).toBeGreaterThan(10);
    expect(sign * m.vel.z).toBeGreaterThan(5);
    expect(overlap([box], m.pos.x, m.pos.y, m.pos.z, 1.8)).toBeNull();
  }
});

test('a diagonal vehicle pushes along its actual hull and preserves lateral slide', () => {
  const c = Math.SQRT1_2;
  const hull = { cos: c, sin: c, hx: 0.6, hz: 2 };
  const car = { x: 0, y: 0.75, z: 0, hx: 2.6 * c, hy: 0.75, hz: 2.6 * c, hull };
  const m = player(1.5 * c, 0.2, -1.5 * c);
  expect(overlap([car], m.pos.x, m.pos.y, m.pos.z, 1.8)).toBeNull();
  m.vel = { x: -18 * c, y: 0, z: 22 * c };
  tick(m, [car], 0.05);
  expect(c * (m.pos.x - m.pos.z)).toBeCloseTo(0.9, 4);
  expect(c * (m.vel.x + m.vel.z)).toBeCloseTo(2, 5);
  // A later network snapshot catches up with the player.
  car.x += 0.3 * c;
  car.z -= 0.3 * c;
  tick(m, [car], 0.025);
  expect(c * (m.pos.x - m.pos.z)).toBeCloseTo(1.2, 4);
  expect(m.pos.y).toBeLessThan(0.2);
});

test('step height and headroom both matter, including while crouched', () => {
  function cross(height, roof, crouching) {
    const boxes = [{ x: 1, y: height / 2, z: 0, hx: 0.4, hy: height / 2, hz: 2 }];
    if (roof) boxes.push({ x: 1, y: 2, z: 0, hx: 0.4, hy: 0.05, hz: 2 });
    const m = player();
    m.crouching = crouching;
    m.vel.x = 6;
    for (let i = 0; i < 3; i++) tick(m, boxes, 0.05, right);
    expect(m.onGround).toBe(true);
    return m.pos;
  }
  expect(cross(0.35).y).toBeCloseTo(0.35);
  expect(cross(0.37).x).toBeCloseTo(0.3);
  expect(cross(0.35, true).x).toBeCloseTo(0.3);
  expect(cross(0.35, true, true).y).toBeCloseTo(0.35);
});

test('swept head and feet contacts stop at the first shelf, then fall when it breaks', () => {
  const shelf = y => ({ x: 0, y, z: 0, hx: 2, hy: 0.01, hz: 2 });
  const m = player(0, 2);
  m.vel.y = -220;
  expect(tick(m, [shelf(0.4), shelf(0.9)], 0.05).landing).toBeGreaterThan(200);
  expect(m.pos.y).toBeCloseTo(0.91);
  expect(m.onGround).toBe(true);
  tick(m, [], 0.05);
  expect(m.onGround).toBe(false);
  expect(m.vel.y).toBeLessThan(0);
  expect(m.pos.y).toBeLessThan(0.91);
  m.vel.y = 220;
  expect(tick(m, [shelf(3.4), shelf(3)], 0.01).slam).toBeGreaterThan(200);
  expect(m.pos.y).toBeCloseTo(1.19, 2);
  expect(m.vel.y).toBeLessThanOrEqual(0);
});

test('jump arcs and landings stay consistent from 20 to 120 Hz', () => {
  for (const hz of [20, 30, 60, 120]) {
    const m = player();
    let apex = 0, landing = 0;
    for (let i = 0; i < hz; i++) {
      landing = Math.max(landing, tick(m, [], 1 / hz, right, i === 0).landing);
      apex = Math.max(apex, m.pos.y);
    }
    expect(apex).toBeCloseTo(1.089, 2);
    expect(landing).toBeCloseTo(6.6, 0);
    expect(m.onGround).toBe(true);
    expect(m.vel.x).toBeCloseTo(6, 2);
  }
});

test('a blast carries through air steering and skids to a stop on landing', () => {
  const m = player();
  m.onGround = false;
  m.vel = { x: 14, y: 3, z: 0 };
  tick(m, [], 0.05, { x: 0, z: 1 });
  expect(Math.hypot(m.vel.x, m.vel.z)).toBeCloseTo(14, 5);
  expect(m.vel.z).toBeGreaterThan(0);
  for (let i = 0; i < 6; i++) tick(m, [], 0.05);
  expect(m.onGround).toBe(true);
  expect(m.vel.x).toBeGreaterThan(9);
  const landed = m.pos.x;
  for (let i = 0; i < 20; i++) tick(m, [], 0.05);
  expect(m.pos.x - landed).toBeGreaterThan(0.9);
  expect(m.vel.x).toBeLessThan(0.01);
});

test('a late ledge jump works once and never stacks with an upward shove', () => {
  const m = player(0, 1);
  m.onGround = true;
  tick(m, [], 0.03);
  expect(m.onGround).toBe(false);
  tick(m, [], 0.01, idle, true);
  expect(m.vel.y).toBeGreaterThan(6);
  tick(m, [], 0.05, idle, true);
  expect(m.vel.y).toBeLessThan(6);

  const launched = player();
  tick(launched, [], 0.02);
  launched.onGround = false;
  launched.vel.y = 3;
  tick(launched, [], 0.01, idle, true);
  expect(launched.vel.y).toBeCloseTo(2.8);
});
