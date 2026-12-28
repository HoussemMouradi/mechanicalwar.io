const { test, expect } = require('@playwright/test');
const { Host } = require('../src/host.js');
const { WEAPONS } = require('../src/config.js');

// A clear lane in the east yard, away from the tank and fleet spawns.
function yard(team = 1) {
  const messages = [];
  const host = new Host({
    me: { id: 'local' },
    world: {
      wildlife: true, colliders: [], bounds: { minX: -76, maxX: 76, minZ: -56, maxZ: 56 },
      gunSpots: [{ type: 'rpg', x: 65, y: 0.1, z: -8 }],
      propSpots: [{ type: 'chair', x: 66, y: 0.5, z: -8, ry: 0 }],
      spawns: { 1: [{ x: -10, z: 0, yaw: 0 }], 2: [{ x: 10, z: 0, yaw: 0 }] },
    },
    apply: m => messages.push(structuredClone(m)),
    net: { broadcast() {}, sendTo(id, m) { messages.push(structuredClone(m)); }, kick() {} },
  });
  const { player } = host.addPlayer({ id: 'guest', team });
  Object.assign(player, { x: 65, z: -8 });
  const animal = [...host.hunters.animals.values()].find(d => d.size === 1);
  Object.assign(animal, { x: 65, z: 0, yaw: 0, cooldown: 0, nextSense: 0 });
  const wall = { x: 65, y: 2, z: -4, hx: 4, hy: 2, hz: 0.2 };
  const send = msg => host.handle(player.id, msg);
  const fire = (end, w = 'glock') => {
    player.nextImpact = 0; // Advance past the wall-clock shot cooldown without sleeping.
    send({ type: 'fire', w, o: [65, 1.64, -8], e: [end] });
  };
  const drive = z => {
    const car = host.driving.vehicles.get('garage');
    Object.assign(car, { x: 65, z });
    Object.assign(player, { x: 67, z });
    send({ type: 'enter', id: car.id });
    expect(player.vehicle).toBe(car.id);
    return car;
  };
  return { host, player, animal, wall, messages, send, fire, drive };
}

test('host resolves the actual shot from the player eye against cover, body and head', () => {
  const { host, player, animal, wall, send, fire, messages } = yard();
  const body = [65, 1.2, 0], head = [65, 2.09, -2];
  send({ type: 'hit', w: 'glock', t: animal.id, dmg: 500, head: true });
  host.world.colliders.push(wall);
  send({ type: 'fire', w: 'glock', o: [65, 2, -3], e: [head] });
  expect(animal.hp).toBe(animal.maxHp);

  host.world.colliders.pop();
  fire(body);
  expect(animal.hp).toBe(animal.maxHp - WEAPONS.glock.dmg);
  fire(head);
  expect(animal.hp).toBe(animal.maxHp - WEAPONS.glock.dmg * (1 + WEAPONS.glock.headMult));
  fire(head);
  fire(head);
  expect(animal.hp).toBe(0);
  expect(messages.filter(m => m.type === 'hunt')).toEqual([
    expect.objectContaining({ id: animal.id, by: player.id, head: true }),
  ]);
  expect(player.kills).toBe(0);
  expect(host.score).toEqual({ 1: 0, 2: 0 });
});

test('late shots must end on a recent snapshot and still respect current cover', () => {
  const { host, animal, wall, fire } = yard();
  host.tick(0);
  animal.x += 4;
  const head = [65, 2.09, -2], pose = host.hunterHistory[0];
  const lateShot = (end, age) => {
    pose.time = performance.now() - age;
    fire(end);
  };
  lateShot(head, 500);
  expect(animal.hp).toBe(animal.maxHp);
  lateShot([65, 2.09, 5], 20);
  expect(animal.hp).toBe(animal.maxHp);
  host.world.colliders.push(wall);
  lateShot(head, 20);
  expect(animal.hp).toBe(animal.maxHp);
  host.world.colliders.pop();
  lateShot(head, 20);
  expect(animal.hp).toBe(animal.maxHp - WEAPONS.glock.dmg * WEAPONS.glock.headMult);
});

for (const cover of [true, false]) {
  test(`rocket sweeps stop on the ${cover ? 'wall and shield the raptor' : 'raptor and detonate'}`, () => {
    const { host, animal, player, wall, messages, send, fire } = yard();
    if (cover) host.world.colliders.push(wall);
    send({ type: 'pickup', id: 'g0' });
    fire([65, 1.64, 2], 'rpg');
    expect(host.rockets.size).toBe(1);
    host.tick(0.25);
    expect(host.rockets.size).toBe(0);
    const blast = messages.find(m => m.type === 'blast' && m.by === player.id);
    if (cover) {
      expect(blast.p[2]).toBeLessThan(wall.z);
      expect(animal.hp).toBe(animal.maxHp);
    } else {
      expect(blast.p[2]).toBeGreaterThan(wall.z);
      expect(blast.p[2]).toBeLessThan(animal.z);
      expect(animal.hp).toBe(0);
      expect(messages).toContainEqual(expect.objectContaining({ type: 'hunt', by: player.id, id: animal.id }));
    }
  });
}

test('a hurled chair hits once and loses its damage authority on rebound', () => {
  const { host, animal, send } = yard();
  send({ type: 'grab', id: 'p0' });
  send({ type: 'throw', id: 'p0', p: [65, 1.4, -7], v: [0, 2, 27] });
  host.tick(0.25);
  const hp = animal.hp;
  expect(hp).toBeGreaterThan(0);
  expect(hp).toBeLessThan(animal.maxHp);
  expect(host.props.get('p0')).toMatchObject({ hitDone: true, thrownBy: null });
  host.tick(0.25);
  expect(animal.hp).toBe(hp);
});

test('overlapping flames burn a raptor once per pulse and cannot pass through a wall', () => {
  const { host, animal, wall, player } = yard();
  host.world.colliders.push(wall);
  for (let i = 0; i < 2; i++) host.fuel.ignite(65, 0.5, -5, 6, 2, player);
  host.fuel.step(0.5);
  expect(animal.hp).toBe(animal.maxHp);
  host.world.colliders.pop();
  host.fuel.step(0.5);
  expect(animal.hp).toBe(animal.maxHp - 14);
});

for (const team of [1, 2]) {
  test(`a bite can kill a player on team ${team} without giving wildlife points`, () => {
    const { host, animal, player, messages } = yard(team);
    Object.assign(player, { z: -2.3, hp: 10 });
    host.tick(0.25);
    expect(player.alive).toBe(true);
    host.tick(0.25);
    host.tick(0.25);
    expect(player).toMatchObject({ alive: false, hp: 0, deaths: 1 });
    expect(messages).toContainEqual(expect.objectContaining({
      type: 'kill', k: animal.id, v: player.id, w: 'raptor', wild: true, kd: { guest: [0, 1] },
    }));
    expect(host.score).toEqual({ 1: 0, 2: 0 });
    expect(host.phase).toBe('live');
  });
}

test('a bite can wreck a car and kill the ejected driver without scoring a team kill', () => {
  const { host, animal, player, messages, drive } = yard();
  const car = drive(-4.5);
  car.hp = 1;
  for (let i = 0; i < 3; i++) host.tick(0.25);
  expect(car).toMatchObject({ driver: null, health: 0 });
  expect(player).toMatchObject({ alive: false, vehicle: null, deaths: 1 });
  expect(messages).toContainEqual(expect.objectContaining({
    type: 'kill', k: animal.id, v: player.id, w: 'vehicle', wild: true, kd: { guest: [0, 1] },
  }));
  expect(host.score).toEqual({ 1: 0, 2: 0 });
});

test('a moving car can run over a raptor and credits the driver in the hunt event', () => {
  const { host, animal, player, messages, drive } = yard();
  const car = drive(-6);
  car.vz = car.speed = 19;
  host.tick(0.25);
  expect(animal.hp).toBe(0);
  expect(messages).toContainEqual(expect.objectContaining({ type: 'hunt', id: animal.id, by: player.id }));
  expect(player.kills).toBe(0);
  expect(host.score).toEqual({ 1: 0, 2: 0 });
});

test('late joiners receive the same wounded pack as live snapshots and restart restores it', () => {
  const { host, player, animal, fire, messages } = yard();
  fire([65, 1.2, 0]);
  host.tick(0.05);
  const snap = messages.find(m => m.type === 'snap');
  host.handle('late', { type: 'join', player: { team: 2 } });
  const welcome = messages.find(m => m.type === 'welcome' && m.you.id === 'late');
  expect(welcome.hunters).toEqual(snap.hunters);
  expect(snap.hunters).toContainEqual(expect.objectContaining({ id: animal.id, hp: animal.maxHp - WEAPONS.glock.dmg }));
  host.restartMatch();
  const match = messages.find(m => m.type === 'match');
  expect(match.hunters).toHaveLength(welcome.hunters.length);
  for (const d of match.hunters) expect(d).toMatchObject({ hp: d.maxHp, dead: 0, alert: false });
  expect(host.welcome(player).hunters).toEqual(match.hunters);
  expect(host.hunterHistory).toEqual([]);
});
