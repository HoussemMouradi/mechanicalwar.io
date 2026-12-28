const { test, expect } = require('@playwright/test');
const { Host } = require('../src/host.js');
const { SUPPLIES, clearSegment, stepGrenade } = require('../src/survival.js');

function fixture() {
  const messages = [];
  const game = {
    me: { id: 'local' },
    world: { gunSpots: [], propSpots: [], colliders: [], bounds: { minX: -40, maxX: 40, minZ: -28, maxZ: 28 },
      spawns: { 1: [{ x: -10, z: 0, yaw: 0 }], 2: [{ x: 10, z: 0, yaw: 0 }] } },
    net: { broadcast() {}, sendTo() {}, kick() {} },
    apply: m => messages.push(structuredClone(m)), localState: () => ({}),
  };
  const host = new Host(game);
  const add = (id, team, x, z = 0) => { const p = host.addPlayer({ id, team, name: id }).player; Object.assign(p, { x, y: 0, z }); return p; };
  return { host, game, messages, a: add('a', 1, 0), b: add('b', 2, 3), friend: add('c', 1, 3, 1) };
}

function loot(host, id, kind, x = 1, z = 0) { host.supplies.set(id, { id, kind, x, y: 0.16, z }); }

test('supply pickup is range/wall/phase checked, single-use, capped and cannot downgrade gear', () => {
  const { host, a } = fixture();
  loot(host, 'wallkit', 'firstaid');
  host.world.colliders.push({ x: 0.5, y: 1, z: 0, hx: 0.08, hy: 1, hz: 2 });
  host.handle(a.id, { type: 'supplyPickup', id: 'wallkit' });
  expect(a.bag.firstaid).toBe(0);
  host.world.colliders = [];
  a.x = -5;
  host.handle(a.id, { type: 'supplyPickup', id: 'wallkit' });
  expect(a.bag.firstaid).toBe(0);
  a.x = 0;
  host.handle(a.id, { type: 'supplyPickup', id: 'wallkit' });
  host.handle(a.id, { type: 'supplyPickup', id: 'wallkit' });
  expect(a.bag.firstaid).toBe(1);
  expect(host.supplies.has('wallkit')).toBe(false);
  a.bag.bandage = 7;
  loot(host, 'band', 'bandage'); host.handle(a.id, { type: 'supplyPickup', id: 'band' });
  expect(a.bag.bandage).toBe(8);
  loot(host, 'fullbag', 'bandage'); host.handle(a.id, { type: 'supplyPickup', id: 'fullbag' });
  expect(host.supplies.has('fullbag')).toBe(true);
  loot(host, 'vest', 'vest2'); host.handle(a.id, { type: 'supplyPickup', id: 'vest' });
  a.armor.hp = 50;
  loot(host, 'downgrade', 'vest1'); host.handle(a.id, { type: 'supplyPickup', id: 'downgrade' });
  expect(a.armor).toEqual({ tier: 2, hp: 50, max: 150 });
  expect(host.supplies.has('downgrade')).toBe(true);
  host.phase = 'end'; loot(host, 'end', 'energy'); host.handle(a.id, { type: 'supplyPickup', id: 'end' });
  expect(a.bag.energy).toBe(0);
});

test('armor and helmet mitigate separate hit zones, wear out, and knife bypasses armor', () => {
  const { host, a, b } = fixture();
  b.armor = { tier: 2, hp: 150, max: 150 }; b.helmet = { tier: 1, hp: 80, max: 80 };
  host.damage(b, 50, a, 'ak47', false);
  expect(b.hp).toBe(70); expect(b.armor.hp).toBe(130); expect(b.helmet.hp).toBe(80);
  host.damage(b, 40, a, 'ak47', true);
  expect(b.hp).toBe(50); expect(b.helmet.hp).toBe(60); expect(b.armor.hp).toBe(130);
  b.armor.hp = 5;
  host.damage(b, 20, a, 'ak47', false);
  expect(b.hp).toBe(35); expect(b.armor).toBeNull();
  b.armor = { tier: 1, hp: 100, max: 100 };
  host.damage(b, 10, a, 'knife', false);
  expect(b.hp).toBe(25); expect(b.armor.hp).toBe(100);
});

test('timed healing consumes on completion and cancels on damage, firing or movement', () => {
  const { host, a, b } = fixture();
  a.hp = 20; a.bag.bandage = 3; a.bag.firstaid = 1;
  host.handle(a.id, { type: 'useSupply', item: 'bandage' });
  host.simulateSurvival(2);
  expect(a.hp).toBe(20); expect(a.bag.bandage).toBe(3);
  host.damage(a, 1, b, 'glock', false);
  expect(a.using).toBeNull(); expect(a.bag.bandage).toBe(3);
  host.handle(a.id, { type: 'useSupply', item: 'bandage' });
  host.handle(a.id, { type: 'fire', w: 'glock' });
  expect(a.using).toBeNull();
  host.handle(a.id, { type: 'useSupply', item: 'bandage' });
  host.handle(a.id, { type: 'st', x: 1, y: 0, z: 0 });
  expect(a.using).toBeNull();
  host.handle(a.id, { type: 'useSupply', item: 'firstaid' });
  host.simulateSurvival(SUPPLIES.firstaid.duration);
  expect(a.hp).toBe(75); expect(a.bag.firstaid).toBe(0); expect(a.using).toBeNull();
  host.handle(a.id, { type: 'useSupply', item: 'bandage' });
  expect(a.using).toBeNull();
});

test('energy regenerates above the healing cap, finishes at full health and cannot grant unowned items', () => {
  const { host, a } = fixture();
  a.hp = 75;
  host.handle(a.id, { type: 'useSupply', item: 'energy' });
  expect(a.using).toBeNull();
  a.bag.energy = 1;
  host.handle(a.id, { type: 'useSupply', item: 'energy' });
  host.simulateSurvival(3);
  expect(a.bag.energy).toBe(0); expect(a.boost).toBe(40); expect(a.hp).toBe(75);
  for (let i = 0; i < 50; i++) host.simulateSurvival(1);
  expect(a.hp).toBe(100); expect(a.boost).toBe(0);
});

test('grenades reject invalid throws, consume once, bounce, respect walls and avoid friendly fire', () => {
  const { host, a, b, friend } = fixture();
  host.handle(a.id, { type: 'throwGrenade', kind: 'frag', dir: [1, 0, 0] });
  expect(host.grenades.size).toBe(0);
  a.bag.frag = 2;
  host.handle(a.id, { type: 'throwGrenade', kind: 'frag', dir: [NaN, 0, 0] });
  expect(a.bag.frag).toBe(2);
  host.handle(a.id, { type: 'throwGrenade', kind: 'frag', dir: [1, 0, 0] });
  host.handle(a.id, { type: 'throwGrenade', kind: 'frag', dir: [1, 0, 0] });
  expect(a.bag.frag).toBe(1); expect(host.grenades.size).toBe(1);
  const grenade = [...host.grenades.values()][0];
  Object.assign(grenade, { x: 1, y: 0.1, z: 0, vx: 0, vy: 0, vz: 0, remaining: 0 });
  host.world.colliders = [{ x: 2, y: 1.7, z: 0, hx: 0.1, hy: 1.7, hz: 2 }];
  host.simulateGrenades(0);
  expect(b.hp).toBe(100); expect(friend.hp).toBe(100); expect(a.hp).toBeLessThan(100);
  host.world.colliders = [];
  a.lastGrenade = -Infinity;
  host.handle(a.id, { type: 'throwGrenade', kind: 'frag', dir: [1, 0, 0] });
  const open = [...host.grenades.values()][0];
  Object.assign(open, { x: 2.5, y: 0.1, z: 0, vx: 0, vy: 0, vz: 0, remaining: 0 });
  host.simulateGrenades(0);
  expect(b.alive).toBe(false); expect(friend.hp).toBe(100);
  const bouncing = { x: 0.8, y: 1, z: 0, vx: 10, vy: 0, vz: 0 };
  stepGrenade(bouncing, 0.02, [{ x: 1.1, y: 1, z: 0, hx: 0.1, hy: 1, hz: 1 }], host.world.bounds);
  expect(bouncing.vx).toBeLessThan(0); expect(bouncing.x).toBeLessThan(0.92);
  expect(clearSegment([0, 1, 0], [2, 1, 0], [{ x: 1, y: 1, z: 0, hx: 0.1, hy: 1, hz: 1 }])).toBe(false);
});

test('smoke persists for late joins then expires; match restart reseeds loot and clears state', () => {
  const { host, a } = fixture();
  a.bag.smoke = 1;
  host.handle(a.id, { type: 'throwGrenade', kind: 'smoke', dir: [1, 0, 0] });
  const smoke = [...host.grenades.values()][0]; smoke.remaining = 0;
  host.simulateGrenades(0);
  const welcome = host.welcome(a);
  expect(welcome.grenades[0].smoking).toBe(true);
  expect(welcome.grenades[0].remaining).toBe(16);
  expect(welcome.vitals.bag.smoke).toBe(0);
  host.simulateGrenades(16.1);
  expect(host.grenades.size).toBe(0);
  a.armor = { tier: 2, hp: 100, max: 150 }; a.boost = 30; a.bag.energy = 3;
  host.supplies.clear(); host.restartMatch();
  expect(host.supplies.size).toBeGreaterThan(20);
  expect(a.hp).toBe(100); expect(a.armor).toBeNull(); expect(a.boost).toBe(0); expect(a.bag.energy).toBe(0);
});

test('local and remote movement messages cannot overwrite authoritative survival state', () => {
  const { host, game, a } = fixture();
  a.hp = 41; a.bag.frag = 1;
  const fake = { x: 0, y: 0, z: 0, hp: 999, alive: true, armor: { tier: 2, hp: 999 }, boost: 100, bag: { frag: 100 } };
  host.handle(a.id, { type: 'st', ...fake });
  game.me.id = a.id; game.localState = () => fake;
  host.tick(0.05);
  expect(a.hp).toBe(41); expect(a.armor).toBeNull(); expect(a.boost).toBe(0); expect(a.bag.frag).toBe(1);
  a.alive = false; host.tick(0.05);
  expect(a.alive).toBe(false);
});

function showroom() {
  const match = fixture();
  const { host, a } = match;
  host.world.gunSpots.push({ type: 'plus', x: 0, y: 1.45, z: 0 });
  host.seed();
  host.handle(a.id, { type: 'pickup', id: 'g0' });
  return match;
}

test('206 Plus validates ownership, sweeps targets, respects allies and restocks only in the showroom', () => {
  const { host, a, b, friend, messages } = showroom();
  expect(a.primary).toBe('plus');
  const drive = { type: 'drive', dir: [1, 0, 0] };
  host.handle(b.id, drive);
  host.handle(a.id, { ...drive, dir: [0, NaN, 0] });
  host.handle(a.id, { type: 'hit', t: b.id, w: 'plus', dmg: 240 });
  expect(b.hp).toBe(100);
  expect(host.cars.size).toBe(0);
  host.handle(a.id, drive);
  host.handle(a.id, drive);
  expect(host.cars.size).toBe(1);
  host.simulateCars(0.05);
  expect(host.welcome(friend).cars[0].distance).toBeCloseTo(1.2);
  host.simulateCars(0.25);
  expect(b.alive).toBe(false);
  expect(friend.hp).toBe(100);
  expect(a.alive).toBe(true);
  expect(host.cars.size).toBe(0);
  expect(messages.some(m => m.type === 'kill' && m.w === 'plus')).toBe(true);
  host.simulateCars(2.4);
  a.x = -12;
  host.handle(a.id, drive);
  expect(a.primary).toBeNull();
  expect(host.guns.size).toBe(0);
  host.simulateCars(44);
  expect(host.guns.size).toBe(0);
  host.simulateCars(1);
  expect(host.guns.get('g0')).toMatchObject({ x: 0, z: 0, ammo: 1, res: 1, heldBy: null });
});

test('206 Plus cannot pass through thin cover or migrate into an inventory', () => {
  const { host, a, b, messages } = showroom();
  host.world.colliders.push({ x: 1.5, y: 1.7, z: 0, hx: 0.02, hy: 1.7, hz: 4, glass: true });
  host.handle(a.id, { type: 'drive', dir: [1, 0, 0] });
  host.simulateCars(0.25);
  expect(messages.find(m => m.type === 'crash').p[0]).toBeCloseTo(1.24, 2);
  expect(b.hp).toBe(100);
  a.z = 17;
  host.handle(a.id, { type: 'drop', ammo: 15, res: 25 });
  expect(host.guns.size).toBe(0);
  host.simulateCars(45);
  host.restorePrimary(b, { type: 'plus', ammo: 99, res: 99 });
  expect(b.primary).toBeNull();
  expect(host.guns.get('g0').z).toBe(0);
  host.restartMatch();
  expect(host.cars.size).toBe(0);
  expect(host.guns.size).toBe(1);
});

test('a prop released beside a wall stays on the same side and clears the wall', () => {
  const { host, a } = fixture();
  host.world.colliders.push({ x: 0.35, y: 1.5, z: 0, hx: 0.03, hy: 1.5, hz: 4 });
  for (const [type, half] of [['desk', 0.795], ['disc', 0.067]]) {
    const prop = { id: type, type, ry: 0, state: 'held', heldBy: a.id };
    host.props.set(type, prop);
    a.propId = type;
    host.handle(a.id, { type: 'throw', id: type, p: [1, 1.35, 0], v: [12, 0, 0], spin: 3 });
    expect(prop.state).toBe('fly');
    expect(prop.x + half).toBeLessThan(0.32);
    expect(prop.y).toBeGreaterThan(0);
  }
});

test('real LAN WebSockets connect isolated browsers and re-elect a host without PeerJS', async ({ browser }) => {
  test.setTimeout(120000);
  const { spawn } = require('node:child_process');
  const server = spawn(process.execPath, ['scripts/serve.cjs', '--lan', '--loopback'], {
    env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  const players = [];
  try {
    const link = await new Promise((resolve, reject) => {
      let buffer = '';
      server.on('error', reject);
      server.on('exit', code => reject(new Error('LAN server exited ' + code)));
      server.stdout.on('data', chunk => {
        buffer += chunk;
        const url = buffer.match(/http:\/\/127\.0\.0\.1:\d+\/#lan=[0-9a-f]{32}/);
        if (url) resolve(url[0]);
      });
    });
    const errors = [];
    for (const team of [1, 2]) {
      const page = await browser.newPage({ viewport: { width: 800, height: 500 } });
      players.push(page);
      page.on('pageerror', e => errors.push(e.message));
      page.on('response', response => {
        const { pathname } = new URL(response.url());
        if (pathname.startsWith('/assets/yard/') && !response.ok()) errors.push(pathname);
      });
      page.on('request', req => {
        if (new URL(req.url()).origin !== new URL(link).origin) errors.push(req.url());
      });
      await page.addInitScript(team => {
        localStorage.setItem('mw.name', 'LAN' + team);
        localStorage.setItem('mw.team', team);
        localStorage.setItem('mw.settings.v4', JSON.stringify({ quality: 'low', volume: 0 }));
      }, team);
      await page.goto(link);
      await page.evaluate(async () => {
        window.Peer = undefined;
        const { Game } = await import('./src/game.js');
        Game.prototype.render = () => {};
        document.querySelector('#play').click();
      });
      await page.waitForFunction(() => window.mw?.game?.ready, null, { timeout: 30000 });
    }
    const [host, guest] = players;
    await expect(host.locator('#netBadge')).toHaveText('LAN · HOST · 2/16');
    await expect(guest.locator('#netBadge')).toHaveText('LAN · ONLINE · 2/16');
    for (const [i, page] of players.entries()) {
      const remote = await page.evaluate(() => {
        const g = mw.game, r = [...g.remotes.values()][0];
        return [r.name, r.rig.root.visible, r.rig.root.parent === g.scene, g.props.size];
      });
      expect(remote.slice(0, 3)).toEqual(['LAN' + (2 - i), true, true]);
      expect(remote[3]).toBeGreaterThan(300);
    }
    await guest.evaluate(() => mw.game.me.pos.set(0, 0, -1));
    await host.evaluate(() => mw.game.me.pos.set(0, 0, -6));
    for (const [i, page] of players.entries()) {
      await expect.poll(() => page.evaluate(() => [...mw.game.remotes.values()][0].tz)).toBe(i ? -6 : -1);
    }
    // No other client may take the guest's place without the invite.
    expect(await guest.evaluate(async () => {
      const { openLan } = await import('./src/lan.js');
      location.hash = 'lan=' + '0'.repeat(32);
      return openLan(() => {}, () => {}).ready;
    })).toBe('failed');
    await guest.evaluate(url => { location.hash = new URL(url).hash; }, link);
    await host.close();
    await expect(guest.locator('#netBadge')).toHaveText('LAN · HOST · 1/16', { timeout: 15000 });
    expect(await guest.evaluate(() => mw.game.ready && mw.game.role === 'host')).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    for (const page of players) if (!page.isClosed()) await page.close();
    server.kill();
  }
});

test('a slow first render keeps its place, then normal inactivity cleanup resumes', () => {
  const { host, a, b } = fixture();
  const now = performance.now();
  // The new player has sent nothing for 14s while the first frame compiles.
  a.joinedAt = a.last = now - 14000;
  b.joinedAt = now - 60000;
  b.last = now - 14000;
  host.tick(0.05);
  expect(host.players.has(a.id)).toBe(true);
  expect(host.players.has(b.id)).toBe(false);
  a.joinedAt = now - 60000;
  host.handle(a.id, { type: 'st', x: 2, y: 0, z: 1 });
  host.tick(0.05);
  expect(host.players.get(a.id)?.x).toBe(2);
  a.last = now - 11000;
  host.tick(0.05);
  expect(host.players.has(a.id)).toBe(false);
});

test('cover and furniture damage replicates, supports late joins and rebuilds only when clear', () => {
  const { host, a, b, messages } = fixture();
  const wall = { id: 0, partId: 0, kind: 'concrete', hp: 45, x: 0, y: 1.5, z: -2, hx: 1, hy: 1.5, hz: 0.1 };
  host.world.parts = [wall];
  host.world.colliders.push(wall);
  host.world.propSpots.push({ type: 'chair', x: 0, y: 0.5, z: -3, ry: 0 });
  host.seed();
  const strike = e => host.handle(a.id, { type: 'fire', w: 'knife', e: [e], o: [0, 1.64, 0] });
  strike([0, 1.64, -1.9]);
  host.demolition.step(0);
  expect(host.welcome(b).broken).toEqual([0]);
  expect(messages.find(m => m.type === 'demolition').changes[0][0]).toBe(0);
  host.demolition.area(host.demolition.pressure([0, 1, -3], 4), 350, a);
  host.demolition.step(119.99);
  expect(host.welcome(b).props[0][7]).toBe('broken');
  expect(host.welcome(b).broken).toEqual([0]);
  a.z = -2;
  host.demolition.step(0.02);
  expect(host.welcome(b).broken).toEqual([0]);
  a.z = 0;
  host.demolition.step(0.05);
  expect(host.welcome(b).broken).toEqual([]);
  expect(host.props.get('p0')).toMatchObject({ state: 'rest', x: 0, z: -3 });
  expect(messages.at(-1).changes.some(([id, origin]) => id === 0 && !origin)).toBe(true);
});

test('host ignores fake demolition, blocked shots, unowned weapons and impossible melee range', () => {
  const { host, a } = fixture();
  const wall = { id: 0, partId: 0, kind: 'glass', hp: 5, x: 0, y: 1.5, z: -4, hx: 1, hy: 1.5, hz: 0.1 };
  host.world.parts = [wall];
  host.world.colliders.push(wall, { ...wall, id: 1, partId: null, z: -2 });
  host.seed();
  host.handle(a.id, { type: 'demolition', changes: [[0, [0, 1, 0]]] });
  for (const w of ['glock', 'awp', 'knife']) {
    a.nextImpact = 0;
    host.handle(a.id, { type: 'fire', w, e: [[0, 1.64, -3.9]], o: [0, 1.64, 0] });
    host.world.colliders.length = 1;
    expect(host.welcome(a).broken).toEqual([]);
  }
});

test('exclusive driving, host controls, dismount and disconnect release', () => {
  const { host, a, b, messages } = fixture();
  Object.assign(host.world.bounds, { minX: -76, maxX: 76, minZ: -56, maxZ: 56 });
  const v = host.welcome(a).district.fleet.find(v => v.kind === 'dozer');
  const enter = { type: 'enter', id: v.id };
  host.handle(a.id, enter);
  expect(a.vehicle).toBeFalsy();
  for (const p of [a, b]) {
    Object.assign(p, { x: v.x, z: v.z + 2 });
    host.handle(p.id, enter);
  }
  expect(a.vehicle).toBe(v.id);
  expect(b.vehicle).toBeFalsy();
  for (let i = 0; i < 12; i++) {
    host.handle(a.id, { type: 'st', x: 0, z: 0, controls: { gas: 1, steer: 0 } });
    host.tick(0.05);
  }
  expect(Math.abs(a.x)).toBeLessThan(Math.abs(v.x));
  expect(Math.abs(a.x)).toBeGreaterThan(35);
  expect(host.welcome(b).district.fleet.find(o => o.id === v.id).driver).toBe(a.id);
  host.handle(a.id, { type: 'exit' });
  expect(a.vehicle).toBeFalsy();
  expect(messages.some(m => m.type === 'dismount' && m.id === a.id)).toBe(true);
  Object.assign(b, { x: host.driving.vehicles.get(v.id).x, z: v.z + 2 });
  host.handle(b.id, enter);
  expect(b.vehicle).toBe(v.id);
  host.removePlayer(b.id);
  expect(host.driving.vehicles.get(v.id).driver).toBeFalsy();
});

test('Molotov ignites on contact, burns a tank and replicates fire and explosive deaths', () => {
  const { host, a, b, messages } = fixture();
  const t = host.welcome(a).district.tanks[0];
  Object.assign(host.world.bounds, { minX: -76, maxX: 76, minZ: -56, maxZ: 56 });
  Object.assign(a, { x: t.x, z: t.z + 3 });
  host.handle(a.id, { type: 'throwGrenade', kind: 'molotov', dir: [0, -0.6, -0.8] });
  expect(a.bag.molotov).toBe(0);
  for (let i = 0; i < 15; i++) host.tick(0.05);
  expect(host.grenades.size).toBe(0);
  expect(host.welcome(b).district.fires.length).toBeGreaterThan(0);
  Object.assign(a, { x: 0, z: 0 });
  host.fuel.hit(t.id, 40, a);
  Object.assign(b, { x: t.x - 1, z: t.z });
  for (let i = 0; i < 100; i++) host.tick(0.1);
  expect(host.welcome(a).district.tanks.some(o => o.id === t.id)).toBe(false);
  expect(messages.some(m => m.type === 'kill' && m.v === b.id && m.blast)).toBe(true);
  host.restartMatch();
  expect(host.welcome(a).district.fires).toEqual([]);
  expect(host.welcome(a).district.tanks.some(o => o.id === t.id)).toBe(true);
});

test('only a host-swept rocket can cause an RPG breach, even when the shooter drops it', () => {
  const { host, a, messages } = fixture();
  const wall = { id: 0, partId: 0, kind: 'concrete', hp: 150, x: 0, y: 1.5, z: -4, hx: 1, hy: 1.5, hz: 0.1 };
  host.world.parts = [wall];
  host.world.colliders.push(wall);
  host.world.gunSpots.push({ type: 'rpg', x: 0, y: 1, z: -1 });
  host.seed();
  host.handle(a.id, { type: 'pickup', id: 'g0' });
  host.handle(a.id, { type: 'blast', p: [0, 1, -4] });
  expect(host.welcome(a).broken).toEqual([]);
  const shot = { type: 'fire', w: 'rpg', o: [0, 1.64, 0], e: [[0, 1.64, -10]] };
  host.handle(a.id, shot);
  host.handle(a.id, shot);
  expect(host.rockets.size).toBe(1);
  host.handle(a.id, { type: 'drop' });
  host.tick(0.15);
  expect(host.welcome(a).broken).toEqual([0]);
  expect(messages.find(m => m.type === 'blast').p[2]).toBeCloseTo(-3.85, 1);
});

test('bodywork records the normal impact, keeps earlier folds and resets on replacement', () => {
  const { host, a } = fixture();
  const d = host.driving, v = d.vehicles.get('garage'); // Faces +Z.
  d.hit(v.id, 5, a);
  Object.assign(v, { vx: 21, vz: 2 });
  d.wall(v, 0, -1, 0.01);
  expect(v.crush).toEqual({});

  v.vz = 8;
  d.wall(v, 0, -1, 0.01);
  const first = host.welcome(a).district.fleet.find(item => item.id === v.id);
  expect(first.crush.front).toBeGreaterThan(0);
  expect(first.crush.front).toBeLessThan(0.4);
  v.vz = 8;
  d.wall(v, 0, -1, 0.01);
  expect(v.crush.front).toBeGreaterThan(first.crush.front);
  v.vx = 17;
  d.wall(v, -1, 0, 0.01);
  expect(v.crush.left).toBeGreaterThan(0.7);
  expect(first.crush.left).toBeUndefined();
  v.vz = -19;
  d.wall(v, 0, 1, 0.01);
  expect(v.crush.rear).toBeGreaterThan(0.8);
  expect(v.crush.right).toBeUndefined();
  d.hit(v.id, 2000, a);
  expect(v.health).toBe(0);
  expect(v.crush.front).toBeGreaterThan(0);
  d.step(120);
  expect(v.health).toBe(1);
  expect(v.crush).toEqual({});
});

test('a side impact folds both vehicles in local space, with less damage to heavier machinery', () => {
  for (const kind of ['car', 'loader', 'dozer']) {
    const { host, a } = fixture();
    const d = host.driving;
    const ram = d.vehicles.get('garage'), parked = d.vehicles.get(kind + '-1');
    Object.assign(ram, { x: -19, z: 0, vz: 24 });
    Object.assign(parked, { x: -19, z: ram.hz + parked.hx + 0.2 });
    d.step(1 / 60);
    expect(Object.keys(ram.crush)).toEqual(['front']);
    expect(ram.crush.front).toBeGreaterThanOrEqual(kind === 'car' ? 0.45 : 0.86);
    if (kind === 'car') expect(parked.crush).toEqual({ left: ram.crush.front });
    else expect(parked.crush.left || 0).toBeLessThan(0.2);
    const snapshot = host.welcome(a).district.fleet;
    expect(snapshot.find(v => v.id === parked.id).crush).toEqual(parked.crush);
    const before = structuredClone(parked.crush);
    d.step(1 / 60);
    expect(parked.crush).toEqual(before);
  }
});

test('a head-on collision folds both hoods while vehicles moving apart stay intact', () => {
  for (const speed of [-15, 15]) {
    const { host } = fixture();
    const d = host.driving;
    const left = d.vehicles.get('car-1'), right = d.vehicles.get('car1');
    Object.assign(left, { x: -2.05, z: 13, vx: speed });
    Object.assign(right, { x: 2.05, z: 13, vx: -speed });
    d.step(1 / 120);
    expect(left.crush).toEqual(right.crush);
    if (speed < 0) expect(left.crush).toEqual({});
    else {
      expect(Object.keys(left.crush)).toEqual(['front']);
      expect(left.crush.front).toBeGreaterThan(0.6);
    }
  }
});

test('going through a window spares the hood while a solid wall folds it', () => {
  const { host } = fixture();
  const glass = { id: 0, partId: 0, kind: 'glass', hp: 10, x: -34.5, y: 1, z: 14.4, hx: 2, hy: 1, hz: 0.1 };
  host.world.parts = [glass];
  host.world.colliders.push(glass);
  host.seed();
  const d = host.driving, car = d.vehicles.get('garage');
  car.vz = 23;
  d.step(1 / 60);
  expect(host.demolition.broken.has(0)).toBe(true);
  expect(car.crush).toEqual({});
  host.world.colliders.push({ ...glass, z: 14.85, partId: undefined, indestructible: true });
  d.step(1 / 60);
  expect(car.crush).toEqual({ front: 1 });
});

test('a dozer plows through live cover; wrecks eject drivers and return after two minutes', () => {
  const { host, a, messages } = fixture();
  Object.assign(host.world.bounds, { minX: -76, maxX: 76, minZ: -56, maxZ: 56 });
  const wall = { id: 0, partId: 0, kind: 'concrete', hp: 150, x: -41, y: 1.5, z: 0, hx: 0.1, hy: 1.5, hz: 3 };
  host.world.parts = [wall];
  host.world.colliders.push(wall);
  host.seed();
  const v = host.driving.vehicles.get('dozer-1');
  Object.assign(a, { x: v.x, z: v.z + 2 });
  host.handle(a.id, { type: 'enter', id: v.id });
  for (let i = 0; i < 45; i++) {
    host.handle(a.id, { type: 'st', controls: { gas: 1, tool: true } });
    host.tick(0.05);
  }
  expect(host.welcome(a).broken).toEqual([0]);
  expect(v.tool).toBeGreaterThan(0.9);
  expect(v.x).toBeGreaterThan(wall.x);
  host.driving.hit(v.id, 2000, a);
  expect(a.vehicle).toBeNull();
  expect(messages.some(m => m.type === 'blast' && m.kind === 'vehicle')).toBe(true);
  host.driving.step(119.9);
  expect(v.health).toBe(0);
  host.driving.step(0.1);
  expect(v.health).toBe(1);
});

test('an unsupported roof collapses through multiple levels and waits for a clear foundation', () => {
  const { host, a } = fixture();
  const base = { kind: 'concrete', hp: 100, x: 6, y: 1, z: 6, hx: 1, hy: 1, hz: 1 };
  host.world.parts = [
    { ...base, id: 0 }, { ...base, id: 1, x: 10 },
    { ...base, id: 2, x: 8, y: 3, hx: 3 },
    { ...base, id: 3, x: 8, y: 5, kind: 'glass', supports: [2] },
  ];
  host.seed();
  const d = host.demolition;
  d.hit({ partId: 0 }, 110, a, [6, 1, 6]);
  expect(host.welcome(a).broken).toEqual([0]);
  d.hit({ partId: 1 }, 110, a, [10, 1, 6]);
  expect(host.welcome(a).broken).toEqual([0, 1, 2, 3]);
  Object.assign(a, { x: 6, z: 6 });
  const car = host.driving.vehicles.get('garage');
  Object.assign(car, { x: 10, z: 6 });
  d.step(120);
  expect(host.welcome(a).broken).toEqual([0, 1, 2, 3]);
  car.z = 14;
  d.step(0.05);
  expect(host.welcome(a).broken).toEqual([0]);
  a.z = 0;
  d.step(0.05);
  expect(host.welcome(a).broken).toEqual([]);
});

test('a stationary loader can break a panel with its raised bucket', () => {
  const { host, a } = fixture();
  Object.assign(host.world.bounds, { minX: -76, maxX: 76, minZ: -56, maxZ: 56 });
  const panel = { id: 0, partId: 0, kind: 'metal', hp: 110, x: -44, y: 1.8, z: -18, hx: 0.08, hy: 0.2, hz: 1 };
  host.world.parts = [panel];
  host.world.colliders.push(panel);
  host.seed();
  const v = host.driving.vehicles.get('loader-1');
  Object.assign(a, { x: v.x, z: v.z + 2 });
  host.handle(a.id, { type: 'enter', id: v.id });
  host.tick(0.1);
  expect(host.welcome(a).broken).toEqual([]);
  for (let i = 0; i < 10; i++) {
    host.handle(a.id, { type: 'st', controls: { tool: true } });
    host.tick(0.05);
  }
  expect(v.x).toBe(-47);
  expect(host.welcome(a).broken).toEqual([0]);
});

test('a tank blast ignites its neighbor and both return on separate timers', () => {
  const { host, a, messages } = fixture();
  const [first, second] = host.fuel.state().tanks;
  for (const t of [first, second]) host.world.colliders.push({ tankId: t.id, x: t.x, y: 0.9, z: t.z, hx: 0.48, hy: 0.9, hz: 0.48 });
  host.fuel.hit(first.id, 240, a);
  host.fuel.step(0.4);
  expect(host.fuel.tanks.has(first.id)).toBe(false);
  expect(host.fuel.tanks.get(second.id).burning).toBe(true);
  host.fuel.step(3);
  expect(messages.filter(m => m.type === 'blast' && m.kind === 'tank')).toHaveLength(2);
  host.fuel.step(117);
  expect(host.fuel.tanks.get(first.id).burning).toBe(false);
  expect(host.fuel.tanks.has(second.id)).toBe(false);
  host.fuel.step(3);
  expect(host.fuel.tanks.get(second.id).burning).toBe(false);
});

for (const kind of ['car', 'dozer', 'loader']) {
  test(`${kind} can win the round with a run-over without hitting teammates`, () => {
    const { host, a, b, friend, messages } = fixture();
    Object.assign(host.world.bounds, { minX: -76, maxX: 76, minZ: -56, maxZ: 56 });
    const v = host.driving.vehicles.get(kind + '-1');
    Object.assign(a, { x: v.x, z: v.z + 2 });
    Object.assign(friend, { x: v.x + 6, z: v.z });
    Object.assign(b, { x: v.x + 13, z: v.z });
    host.handle(a.id, { type: 'enter', id: v.id });
    host.score[1] = 29;
    for (let i = 0; i < 50; i++) {
      host.handle(a.id, { type: 'st', controls: { gas: 1 } });
      host.driving.step(0.05);
    }
    expect(friend.hp).toBe(100);
    expect(b.alive).toBe(false);
    expect(a.kills).toBe(1);
    expect(host.score[1]).toBe(30);
    expect(messages.filter(m => m.type === 'kill')).toMatchObject([{ k: a.id, v: b.id, w: 'runover' }]);
    expect(messages.find(m => m.type === 'match')).toMatchObject({ phase: 'end', winner: 1 });
  });
}

test('only closing speed causes a shove, once per contact, including reverse', () => {
  const { host, a, b, messages } = fixture();
  const v = host.driving.vehicles.get('garage');
  Object.assign(v, { owner: a.id, vx: 17, vz: 0 });
  Object.assign(b, { x: v.x, z: v.z - v.hz - 0.2 });
  host.driving.pedestrians(v);
  expect(b.hp).toBe(100);
  v.vx = 0;
  v.vz = -4;
  b.y = v.height;
  host.driving.pedestrians(v);
  expect(b.hp).toBe(100);
  b.y = 0;
  host.driving.pedestrians(v);
  host.driving.pedestrians(v);
  expect(b.hp).toBeLessThan(100);
  expect(b.hp).toBeGreaterThan(0);
  const hits = messages.filter(m => m.type === 'dmg');
  expect(hits).toHaveLength(1);
  expect(hits[0].shove[2]).toBeLessThan(0);
  expect(hits[0].shove[1]).toBeGreaterThan(0);
});

test('material strikes keep the hit face and a bounded damage history through joins and repairs', () => {
  const { host, a, b, messages } = fixture();
  const panel = { id: 0, partId: 0, x: 0, y: 1.5, z: -4, hx: 2, hy: 1.5, hz: 0.15, kind: 'concrete', hp: 150 };
  host.world.parts = [panel];
  host.world.colliders.push(panel);
  host.seed();
  const d = host.demolition;
  host.handle(a.id, { type: 'fire', w: 'glock', e: [[-1.2, 1.25, -3.85]], o: [0, 1.64, 0] });
  d.step(0);
  const initial = host.welcome(b).scars;
  expect(initial).toMatchObject([[0, [{ face: 3, point: [-1.2, 1.25, -3.85] }]]]);
  expect(messages.find(m => m.type === 'demolition').scars).toEqual(initial);
  d.hit(panel, 20, a, [-1.19, 1.25, -1]);
  expect(d.scars.get(0)).toHaveLength(1);
  expect(d.scars.get(0)[0].amount).toBeGreaterThan(initial[0][1][0].amount);
  for (const x of [-0.7, 0.4, 1.5]) d.hit(panel, 15, a, [x, 1, -8]);
  expect(d.scars.get(0)).toHaveLength(3);
  expect(d.scars.get(0).at(-1)).toMatchObject({ face: -3, point: [1.5, 1, -4.15] });
  expect(host.welcome(b).broken).toEqual([]);
  d.step(120);
  expect(host.welcome(b).scars).toEqual([]);
  expect(messages.at(-1).scars).toEqual([[0, null]]);
  expect(d.damage.size).toBe(0);
});

test('a loader hits at bucket height and unsupported siding falls without a second blast', () => {
  const { host, a, messages } = fixture();
  const pier = { id: 0, partId: 0, kind: 'concrete', hp: 150, x: 4, y: 1, z: -6, hx: 0.2, hy: 1, hz: 2 };
  const wall = { ...pier, id: 1, partId: 1, kind: 'metal', hp: 110, y: 3, supports: [0] };
  host.world.parts = [pier, wall];
  host.seed();
  const d = host.demolition;
  d.hit(wall, 65, a, [1, 3, -6]);
  expect(host.welcome(a).scars).toMatchObject([[1, [{ face: -1 }]]]);
  const v = host.driving.vehicles.get('loader-1');
  Object.assign(v, { owner: a.id, x: 1, z: -5, tool: 0.5 });
  expect(host.crush(pier, v, 11, -1, 0)).toBe(true);
  d.step(0);
  const msg = messages.find(m => m.type === 'demolition');
  expect(msg.changes[0][4]).toMatchObject({ face: -1, point: [3.8, 1.175, -5], force: 2 });
  expect(msg.changes[1][4].force).toBe(0);
  expect(host.welcome(a).scars).toEqual([]);
  expect(host.welcome(a).broken).toEqual([0, 1]);
});

test('shots dent freight, then a ram folds the entire stack until the footprint clears', () => {
  const { host, a, b, messages } = fixture();
  const base = { id: 0, partId: 0, kind: 'metal', container: true, hp: 210, x: 0, y: 1.3, z: -6, hx: 3.05, hy: 1.3, hz: 1.22 };
  host.world.parts = [base, { ...base, id: 1, partId: 1, y: 3.9, supports: [0] }];
  host.world.colliders.push(base);
  host.seed();
  host.handle(a.id, { type: 'fire', w: 'glock', o: [0, 1.64, 0], e: [[1, 1, -4.78]] });
  host.demolition.step(0);
  const { dents, broken } = host.welcome(b);
  expect(broken).toEqual([]);
  expect(dents).toMatchObject([[0, { axis: 'z', sign: 1 }]]);
  expect(dents[0][1].offset).toBeCloseTo(1 / 3.05);
  expect(dents[0][1].amount).toBeGreaterThan(0);
  expect(messages.find(m => m.type === 'demolition').dents).toEqual(dents);
  const v = host.driving.vehicles.get('garage');
  Object.assign(v, { x: 0, z: -4, owner: a.id });
  expect(host.crush(base, v, 17, 0, 1)).toBe(true);
  expect(host.welcome(b).broken).toEqual([0, 1]);
  expect(host.welcome(b).dents.map(([, d]) => d.amount)).toEqual([1, 1]);
  host.demolition.step(120);
  expect(host.welcome(b).broken).toEqual([0, 1]);
  v.z = 12;
  host.demolition.step(0.1);
  expect(host.welcome(b).dents).toEqual([]);
  expect(host.welcome(b).broken).toEqual([]);
});

for (const order of ['base', 'upper']) {
  test(`a dozer must wait for the falling upper container (${order} collider first)`, () => {
    const { host, a } = fixture();
    const base = { id: 0, partId: 0, kind: 'metal', container: true, hp: 210,
      x: 0, y: 1.3, z: 0, hx: 3.05, hy: 1.3, hz: 1.22 };
    const upper = { ...base, id: 1, partId: 1, y: 3.9, supports: [0] };
    host.world.parts = [base, upper];
    host.world.colliders.push(...(order === 'base' ? [base, upper] : [upper, base]));
    host.seed();
    const { driving, demolition } = host;
    const v = driving.vehicles.get('dozer-1');
    Object.assign(v, { x: 0, z: 4.2, yaw: 0, sin: 0, cos: 1, ax: v.hx, az: v.hz });
    Object.assign(a, { x: 2, z: v.z });
    expect(driving.enter(a, v.id)).toBe(true);
    v.speed = 8.7;
    v.vz = -v.speed;
    function advance(steps) {
      for (let i = 0; i < steps; i++) {
        driving.input(a, { gas: 1 });
        driving.step(0.01);
        demolition.step(0.01);
      }
      expect([v.health, v.vx, v.vz, v.spin].every(Number.isFinite)).toBe(true);
      expect(v.health).toBeGreaterThan(0);
    }
    for (let i = 0; i < 10 && !demolition.broken.has(base.id); i++) advance(1);
    expect([...demolition.broken.keys()]).toEqual([base.id, upper.id]);
    // District removes the two original colliders when it receives the break.
    host.world.colliders = host.world.colliders.filter(c => c !== base && c !== upper);
    const hp = v.hp;
    advance(42);
    expect(v.z).toBeGreaterThanOrEqual(3.78);
    expect(v.hp).toBe(hp);
    advance(128);
    expect(driving.freight).toHaveLength(0);
    expect(v.z).toBeLessThan(3);
    expect(v.vz).toBeLessThan(-1);
  });
}

test('a nudge tips furniture, a strong impact breaks it and carries the contents forward', () => {
  for (const speed of [3, 14]) {
    const { host, a } = fixture();
    host.world.propSpots = [
      { type: 'desk', x: 0, y: 0.375, z: 0, ry: 0 },
      { type: 'mug', x: 0, y: 0.81, z: 0, ry: 0 },
    ];
    host.seed();
    const v = host.driving.vehicles.get('garage');
    v.owner = a.id;
    host.crush({ propId: 'p0' }, v, speed, -1, 0);
    expect(host.props.get('p0').state).toBe(speed === 3 ? 'fly' : 'broken');
    expect(host.props.get('p1').state).toBe('fly');
    if (speed === 14) expect(host.props.get('p1').vx).toBeGreaterThan(5);
  }
});

test('a dented container repairs only when clear and regains its full strength', () => {
  const { host, a, b } = fixture();
  const box = { id: 0, partId: 0, kind: 'metal', container: true, hp: 210, x: 5, y: 1.3, z: 7, hx: 1.22, hy: 1.3, hz: 3.05 };
  host.world.parts = [box];
  host.seed();
  const d = host.demolition;
  d.hit(box, 140, a, [0, 1, 7]);
  Object.assign(b, { x: 5, z: 7 });
  d.step(120);
  expect(host.welcome(a).dents).toMatchObject([[0, { axis: 'x', sign: -1 }]]);
  b.x = 0;
  d.step(1);
  expect(host.welcome(a).dents).toEqual([]);
  expect(d.hit(box, 100, a, [10, 1, 7])).toBe(false);
  expect(host.welcome(a).dents).toMatchObject([[0, { axis: 'x', sign: 1 }]]);
});

test('a breach shields players and furniture for that blast, then exposes them on the next one', () => {
  const { host, a, b, friend, messages } = fixture();
  const wall = { id: 0, partId: 0, kind: 'concrete', hp: 85, x: 1.5, y: 1, z: 0, hx: 0.1, hy: 1, hz: 2 };
  host.world.parts = [wall];
  host.world.colliders.push(wall);
  host.world.propSpots.push({ type: 'desk', x: 3.5, y: 0.4, z: 1, ry: 0 });
  host.seed();
  a.x = -8;
  host.detonateRocket(a, [0, 0.9, 0]);
  expect(host.demolition.broken.has(0)).toBe(true);
  expect(host.props.get('p0').state).toBe('rest');
  expect(b.hp).toBe(100);
  expect(messages.some(m => m.type === 'dmg')).toBe(false);
  // The world can still contain the old collider until the next snapshot.
  host.detonateRocket(a, [0, 0.9, 0]);
  expect(host.props.get('p0').state).toBe('broken');
  expect(b.hp).toBeLessThan(100);
  const { impulse } = messages.find(m => m.type === 'dmg');
  expect(impulse[0]).toBeGreaterThan(4);
  expect(impulse[1]).toBeGreaterThan(0);
  expect(friend.hp).toBe(100);
});

test('crouching behind a low wall reduces both pressure and damage, allies are protected', () => {
  const result = (height, crouch) => {
    const { host, a, b, messages } = fixture();
    if (height) host.world.colliders.push({ x: 1.7, y: height / 2, z: 0, hx: 0.1, hy: height / 2, hz: 1 });
    b.cr = crouch;
    host.detonateRocket(a, [0, 0.9, 0]);
    const hits = messages.filter(m => m.type === 'dmg');
    expect(hits.some(m => m.t === 'c')).toBe(false);
    expect(hits.find(m => m.t === 'a').hp).toBeGreaterThan(0);
    return { hp: b.hp, kick: hits.find(m => m.t === 'b')?.impulse?.[0] || 0 };
  };
  const open = result(0, false), partial = result(1.06, false);
  expect(partial.hp).toBeGreaterThan(open.hp);
  expect(partial.hp).toBeLessThan(100);
  expect(partial.kick).toBeCloseTo(open.kick / 3);
  expect(result(1.06, true)).toEqual({ hp: 100, kick: 0 });
});

test('a rocket can shunt a parked car into a player behind it and earn a runover point', () => {
  const { host, a, b, messages } = fixture();
  const car = host.driving.vehicles.get('garage');
  Object.assign(car, { x: 2.6, z: 0 });
  a.x = -9; b.x = 4.3;
  host.detonateRocket(a, [1.42, 0.75, 0]);
  expect(b.hp).toBe(100);
  expect(car.vx).toBeGreaterThan(10);
  expect(car.owner).toBe(a.id);
  expect(Math.abs(car.spin)).toBeLessThan(0.001);
  host.driving.step(0.12);
  expect(messages.find(m => m.type === 'kill')).toMatchObject({ k: a.id, v: b.id, w: 'runover' });
  expect(host.score[a.team]).toBe(1);
  expect(b.alive).toBe(false);
});

test('blast torque depends on distance to the bumper, while fire and solid cover transfer no momentum', () => {
  const { host, a } = fixture();
  const car = host.driving.vehicles.get('garage');
  Object.assign(car, { x: 3, z: 1.3 });
  host.scorch(0, 0.6, 0, 6, 14, a);
  expect(car.vx).toBe(0);
  host.world.colliders.push({ x: 1, y: 1, z: 0, hx: 0.1, hy: 1, hz: 3 });
  host.detonateRocket(a, [0, 0.6, 0]);
  expect(car.vx).toBe(0);
  expect(car.spin).toBe(0);
  host.world.colliders = [];
  host.detonateRocket(a, [0, 0.6, 0]);
  expect(car.vx).toBeGreaterThan(5);
  expect(Math.abs(car.spin)).toBeGreaterThan(1);
  expect(Object.values(car.crush)[0]).toBeGreaterThan(0);
});

test('live grenades and airborne equipment carry momentum through a second explosion', () => {
  const { host, a, b } = fixture();
  host.world.propSpots.push({ type: 'desk', x: 5.8, y: 1, z: 0, ry: 0 });
  host.seed();
  const grenade = { id: 'live', kind: 'frag', remaining: 0.8, x: 2, y: 1, z: 0, vx: -1, vy: 0, vz: 0, by: b.id, owner: b };
  const cloud = { ...grenade, id: 'cloud', kind: 'smoke', smoking: true, vx: 0 };
  host.grenades.set(grenade.id, grenade);
  host.grenades.set(cloud.id, cloud);
  const desk = host.props.get('p0');
  host.launch(desk, b.id, [desk.x, desk.y, 0], [0, 1, 5], 1, true);
  host.detonateRocket(a, [0, 0.9, 0]);
  expect(grenade.vx).toBeGreaterThan(5);
  expect(grenade).toMatchObject({ by: b.id, remaining: 0.8 });
  expect(cloud.vx).toBe(0);
  expect(desk).toMatchObject({ state: 'fly', thrownBy: b.id, vz: 5 });
  expect(desk.vx).toBeGreaterThan(1);
  host.simulateProps(0.05);
  expect(desk.z).toBeGreaterThan(0.2);
});

test('canisters bank off thin surfaces, bottles stop on contact and fuses do not overshoot a frame', () => {
  const { host, a, messages } = fixture();
  function throwAt(kind, material) {
    const g = { kind, x: 0, y: 1, z: 0, vx: 30, vy: 0, vz: 0, remaining: 2 };
    const wall = { x: 0.65, y: 1, z: 0, hx: 0.01, hy: 1, hz: 2, kind: material };
    stepGrenade(g, 0.05, [wall], host.world.bounds);
    return g;
  }
  const metal = throwAt('frag', 'metal'), wood = throwAt('frag', 'wood');
  expect(metal.vx).toBeLessThan(wood.vx);
  expect(wood.vx).toBeLessThan(0);
  expect(metal.x).toBeLessThan(wood.x);
  const bottle = throwAt('molotov', 'metal');
  expect(bottle.remaining).toBe(0);
  expect(bottle.x).toBeCloseTo(0.55);
  host.grenades.set('test', { id: 'test', kind: 'frag', by: a.id, owner: a,
    x: 0, y: 1, z: 0, vx: 12, vy: 0, vz: 0, remaining: 0.01 });
  host.simulateGrenades(0.25);
  expect(messages.find(m => m.type === 'detonate').p[0]).toBeCloseTo(0.12);
});

test('a burning tank can scorch adjacent timber through its own casing, with no blast before the fuse', () => {
  const { host, a, messages } = fixture();
  const tank = host.fuel.state().tanks[0];
  const wood = { id: 0, partId: 0, kind: 'wood', x: tank.x + 1, z: tank.z, y: 0.6, hx: 0.2, hy: 0.6, hz: 0.2, hp: 40 };
  host.world.parts = [wood];
  host.world.colliders.push(wood, { tankId: tank.id, x: tank.x, y: 0.9, z: tank.z, hx: 0.48, hy: 0.9, hz: 0.48 });
  host.seed();
  host.fuel.hit(tank.id, 6, a);
  host.fuel.step(0.5);
  expect(host.demolition.damage.get(0)).toBeGreaterThan(0);
  expect(messages.some(m => m.type === 'blast')).toBe(false);
});

test('compound cover takes one hit on the nearest exposed surface, independent of collider order', () => {
  const base = { id: 0, partId: 0, kind: 'concrete', hp: 500, x: 3, y: 0.5, z: 0, hx: 0.3, hy: 0.5, hz: 2 };
  const ledge = { ...base, x: 3.2, y: 1, hx: 0.1, hy: 0.04 };
  for (const boxes of [[base, ledge], [ledge, base]]) {
    const { host, a } = fixture();
    host.world.parts = [base];
    host.world.colliders.push(...boxes);
    host.seed();
    host.detonateRocket(a, [0, 0.4, 0]);
    expect(host.demolition.damage.get(0)).toBeCloseTo(380 * (1 - 2.7 / 7));
    expect(host.demolition.scars.get(0)[0].point).toEqual([2.7, 0.4, 0]);
  }
});
