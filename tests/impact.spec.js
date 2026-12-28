const { test, expect } = require('@playwright/test');
const { localRuntime, enterOffice } = require('./local-runtime');

test('a yard blast carries through the host, car, player, concrete and sleeping debris', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await localRuntime(context);
  await page.addInitScript(() => localStorage.setItem('mw.settings.v4',
    JSON.stringify({ sensitivity: 1, fov: 65, quality: 'low', volume: 0 })));
  await page.route('**/*peerjs*.js', route => route.fulfill({
    contentType: 'application/javascript', body: 'window.Peer = undefined;',
  }));
  await enterOffice(page);
  const result = await page.evaluate(() => {
    const g = window.mw.game, h = g.host, d = g.district;
    g.disposed = true;
    g.worker?.terminate();
    clearInterval(g.tickTimer);
    const car = h.driving.vehicles.get('garage'), player = h.players.get(g.me.id);
    const barrier = g.world.parts.find(p => p.x === 6.8 && p.z === 32 && p.kind === 'concrete');
    Object.assign(car, { x: 7.6, z: 35.45 });
    d.sync(h.district(), true);
    d.vehicles.get(car.id).mesh.position.set(car.x, 0, car.z);
    g.me.pos.set(4.5, 0, 34.5);
    g.me.vel.set(0, 0, 2);
    g.camera.position.set(3, 1.6, 35);
    h.updateMovement(player, g.localState());
    h.detonateRocket(player, [6.81, 0.55, 32.55]);
    h.demolition.step(0);
    const initial = {
      alive: g.me.alive, kick: g.me.vel.toArray(), breached: d.broken.has(barrier.id),
      pieces: d.rubble.pieces.length, yawRate: car.spin, spokes: g.fx.blasts[0].front.length,
    };
    for (let i = 0; i < 10; i++) {
      const dt = 1 / 60;
      g.movePlayer(dt);
      h.tick(dt);
      d.update(dt);
      g.fx.update(dt);
    }
    const snapshot = h.welcome(player).district.fleet.find(v => v.id === car.id);
    const skid = d.marks.segments.length;
    d.marks.update(d.vehicles, 13);
    const faded = d.marks.count === d.vehicles.size;

    // Place two already-collided bodies on opposite sides of a solid screen.
    const [free, shielded] = d.rubble.pieces.map(p => p.body);
    free.position.set(6.6, 0.2, 33);
    shielded.position.set(6.6, 0.2, 34);
    free.sleep(); shielded.sleep();
    const chip = g.fx.debris.groups.flatMap(batch => batch.pieces).find(p => p.life > 0);
    chip.pos.set(6.6, 0.2, 33);
    chip.velocity.setScalar(0);
    chip.sleeping = true;
    g.world.colliders.push({ x: 6.6, y: 1, z: 33.5, hx: 2, hy: 1, hz: 0.1 });
    g.explosion(g.camera.position.clone().set(6.6, 0.3, 32.4), 4);
    g.world.colliders.pop();
    return { ...initial, playerMoved: g.me.pos.x < 4.45 && g.me.pos.y > 0,
      snapshot, skid, faded, awake: free.velocity.z > 0 && !chip.sleeping && chip.velocity.z > 0,
      blocked: shielded.velocity.length() === 0 };
  });
  expect(result).toMatchObject({ alive: true, breached: true, awake: true, blocked: true, playerMoved: true, faded: true });
  expect(result.kick[0]).toBeLessThan(0);
  expect(result.kick[1]).toBeGreaterThan(0);
  expect(result.kick[2]).toBeGreaterThan(2);
  expect(result.pieces).toBeGreaterThan(2);
  expect(result.spokes).toBeGreaterThan(0);
  expect(result.skid).toBeGreaterThan(0);
  expect(Math.abs(result.yawRate)).toBeGreaterThan(1);
  expect(result.snapshot.z).toBeGreaterThan(36);
  expect(result.snapshot.crush.rear).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
