const { test, expect } = require('@playwright/test');
const { Host } = require('../src/host.js');
const { hunterBoxes } = require('../src/hunters.js');

function yard({ pack = false, wildlife = true } = {}) {
  const events = [], spawn = { x: 0, z: 0, yaw: 0 };
  const host = new Host({
    world: {
      wildlife, parts: [], colliders: [], propSpots: [], gunSpots: [],
      bounds: { minX: -76, maxX: 76, minZ: -56, maxZ: 56 },
      spawns: { 1: [spawn], 2: [spawn] },
    },
    me: { id: 'local' }, net: { broadcast() {} }, apply(m) { events.push(m); },
  });
  const hunters = host.hunters, d = hunters.animals.get('raptor2');
  if (!pack) for (const id of hunters.animals.keys()) if (id !== d.id) hunters.animals.delete(id);
  const p = host.addPlayer({ id: 'victim', team: 1 }).player;
  const advance = seconds => {
    for (let i = 0; i < Math.round(seconds * 20); i++) hunters.step(0.05);
  };
  return { host, hunters, d, p, events, advance };
}

test('wildlife requires opt-in from the map', () => {
  const { host } = yard({ wildlife: false });
  expect(host.hunters.list()).toEqual([]);
  delete host.world.wildlife;
  host.seed();
  expect(host.hunters.list()).toEqual([]);
  host.world.wildlife = true;
  host.seed();
  expect(host.hunters.list()).toHaveLength(6);
});

test('outdoor patrols circulate on both sides and ignore office occupants even with all walls removed', () => {
  const { host, hunters, p, advance } = yard({ pack: true });
  const initial = host.welcome(p).hunters;
  expect(initial.filter(a => a.z < 0)).toHaveLength(3);
  expect(initial.filter(a => a.z > 0)).toHaveLength(3);
  p.x = 39.9;
  hunters.noise(p.x, p.z);
  for (let i = 0; i < 40; i++) {
    advance(1);
    const patrolling = [...hunters.animals.values()].every(d => !d.search &&
      Math.max(Math.abs(d.x) - 40, Math.abs(d.z) - 28) > 0.5);
    expect(patrolling).toBe(true);
  }
  expect(p.hp).toBe(100);
  expect(hunters.list().every((d, i) => Math.hypot(d.x - initial[i].x, d.z - initial[i].z) > 2)).toBe(true);
});

test('pursuit telegraphs a lunge and delivers one impulse per bite', () => {
  const { p, d, events, advance } = yard();
  p.z = -33;
  advance(1.45);
  expect(d.target).toBe(p.id);
  expect(d.attack).toBe(0);
  advance(0.4);
  expect(d.attack).toBeGreaterThan(0);
  expect(d.attack).toBeLessThan(0.6);
  expect(p.hp).toBe(100);
  advance(0.25);
  expect(p.hp).toBe(65);
  expect(events.find(e => e.type === 'dmg')).toMatchObject({
    w: 'raptor', by: d.id, impulse: [expect.closeTo(0), 2, expect.closeTo(5)],
  });
  advance(1.5);
  expect(p.hp).toBe(65);
  advance(0.5);
  expect(p.hp).toBe(30);
});

test('a committed lunge can be dodged and a player who retreats indoors is safe', () => {
  const { p, d, advance } = yard();
  p.z = -33;
  advance(1.85);
  expect(d.attack).toBeGreaterThan(0);
  p.x += 5;
  advance(0.5);
  expect(p.hp).toBe(100);
  p.z = -27.9;
  advance(8);
  expect(p.hp).toBe(100);
  expect(d.target).toBeFalsy();
  expect(d.search).toBeNull();
  expect(d.z).toBeLessThan(-28);
});

test('gunfire draws a predator around solid cover without seeing or walking through it', () => {
  const { host, hunters, d, p, advance } = yard();
  p.z = -33;
  host.world.colliders.push({ x: 0, y: 1.7, z: -38, hx: 2, hy: 1.7, hz: 0.15 });
  advance(0.25);
  expect(d.target).toBeFalsy();
  hunters.noise(p.x, p.z);
  let flanked = false;
  for (let i = 0; i < 60; i++) {
    advance(0.05);
    if (Math.abs(d.z + 38) < 0.15) {
      flanked = true;
      expect(Math.abs(d.x)).toBeGreaterThanOrEqual(2.62);
    }
  }
  expect(flanked).toBe(true);
  expect(p.hp).toBe(65);
});

test('patrol skips a waypoint blocked by new cover and keeps moving', () => {
  const { host, d, advance } = yard();
  host.world.colliders.push({ x: 0, y: 1, z: -33, hx: 2, hy: 1, hz: 2 });
  advance(10);
  expect(d.waypoint).not.toBe(1);
  expect(Math.abs(d.x)).toBeGreaterThan(3);
});

test('new cover stops a bite on the contact frame and removing it reopens the path', () => {
  const { host, p, d, advance } = yard();
  p.z = -33;
  advance(1.85);
  expect(d.attack).toBeGreaterThan(0);
  host.world.colliders.push({ x: 0, y: 1, z: (p.z + d.z) / 2, hx: 8, hy: 1, hz: 0.1 });
  advance(0.7);
  expect(p.hp).toBe(100);
  host.world.colliders.pop();
  advance(2);
  expect(p.hp).toBe(65);
});

test('bites a vehicle instead of its driver and ignores contact with parked cars', () => {
  const { host, p, d, advance } = yard();
  const v = host.driving.vehicles.get('garage'), hp = v.hp;
  Object.assign(v, { x: 0, z: -33, owner: p.id, driver: p.id });
  Object.assign(p, { vehicle: v.id, z: v.z });
  advance(3);
  expect(v.hp).toBe(hp - 41);
  expect(p.hp).toBe(100);
  expect(d.hp).toBe(d.maxHp);
  v.z = d.z;
  advance(0.1);
  expect(d.hp).toBe(d.maxHp);
});

test('a fast runover catches the swept vehicle and credits its owner once', () => {
  const { host, hunters, p, d, events } = yard();
  const v = host.driving.vehicles.get('garage');
  Object.assign(v, { x: 0, z: d.z + 3, vz: 24, owner: p.id });
  hunters.step(0.25);
  expect(d.hp).toBe(0);
  expect(hunterBoxes(d)).toEqual([]);
  expect(hunters.hit(d.id, 1000, p)).toBe(false);
  expect(events.filter(e => e.type === 'hunt')).toMatchObject([{ id: d.id, by: p.id }]);
  expect(p.kills).toBe(0);
});

test('hit regions follow the jaw and death clears before a safe respawn', () => {
  const { host, hunters, p, d, events, advance } = yard();
  const idle = hunterBoxes(d)[0], bite = hunterBoxes({ ...d, attack: 0.6 })[0];
  expect(idle.head).toBe(true);
  expect(bite.y).toBeLessThan(idle.y - 0.5);
  expect(bite.z).toBeGreaterThan(idle.z + 0.4);
  p.z = d.z;
  hunters.hit(d.id, d.maxHp, p, true);
  expect(events.find(e => e.type === 'hunt')).toMatchObject({ by: p.id, head: true });
  advance(1);
  expect(host.welcome(p).hunters[0].dead).toBe(1);
  advance(3);
  expect(hunters.list()).toHaveLength(0);
  advance(26.1);
  const [fresh] = hunters.list();
  expect(fresh).toMatchObject({ id: d.id, hp: d.maxHp, dead: 0, attack: 0 });
  expect(Math.hypot(fresh.x - p.x, fresh.z - p.z)).toBeGreaterThan(12);
});

test('a nearby blast pushes a surviving hunter and a round end freezes the simulation', () => {
  const { host, hunters, p, d, advance } = yard();
  host.detonateRocket(p, [4, 1.5, -44]);
  expect(d.hp).toBeGreaterThan(0);
  expect(d.hp).toBeLessThan(d.maxHp);
  expect(d.hurt).toBe(1);
  advance(0.1);
  expect(d.x).toBeLessThan(0);
  host.phase = 'end';
  const previous = hunters.list();
  advance(2);
  expect(hunters.list()).toEqual(previous);
});
