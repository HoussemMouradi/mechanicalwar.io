const { test, expect } = require('@playwright/test');
const { localRuntime, enterOffice } = require('./local-runtime');
test.beforeEach(async ({ context }) => localRuntime(context));

// A tiny in-browser PeerJS stand-in. Pages in the same browser context share a
// "broker" through BroadcastChannel + localStorage, so two tabs can really play together.
const peerMock = `
(() => {
  const bc = new BroadcastChannel('mock-peer-broker');
  const local = new Map();
  const uid = () => Math.random().toString(36).slice(2, 10);
  const claimKey = id => 'mockpeer:' + id;

  class Conn {
    constructor(owner, remote, cid) { this.owner = owner; this.peer = remote; this.cid = cid; this.open = false; this.h = {}; }
    on(evt, fn) { this.h[evt] = fn; }
    fire(evt, arg) { this.h[evt]?.(arg); }
    send(data) { if (this.open) bc.postMessage({ kind: 'data', cid: this.cid, to: this.peer, data }); }
    close() {
      if (!this.open) return;
      this.open = false;
      bc.postMessage({ kind: 'close', cid: this.cid, to: this.peer });
      this.fire('close');
    }
  }

  class MockPeer {
    constructor(id) {
      this.id = id || 'anon-' + uid();
      this.h = {}; this.conns = new Map(); this.destroyed = false;
      setTimeout(() => {
        const owner = localStorage.getItem(claimKey(this.id));
        if (owner && owner !== this.token) return this.fire('error', { type: 'unavailable-id' });
        this.token = uid();
        localStorage.setItem(claimKey(this.id), this.token);
        local.set(this.id, this);
        this.fire('open', this.id);
      }, 30);
    }
    on(evt, fn) { this.h[evt] = fn; }
    fire(evt, arg) { this.h[evt]?.(arg); }
    connect(target) {
      const c = new Conn(this, target, uid());
      this.conns.set(c.cid, c);
      bc.postMessage({ kind: 'connect', cid: c.cid, from: this.id, to: target });
      setTimeout(() => { if (!c.open) c.fire('error', new Error('timeout')); }, 3000);
      return c;
    }
    reconnect() {}
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      for (const c of this.conns.values()) c.close();
      if (localStorage.getItem(claimKey(this.id)) === this.token) localStorage.removeItem(claimKey(this.id));
      local.delete(this.id);
    }
  }

  bc.onmessage = ({ data: m }) => {
    const p = local.get(m.to);
    if (!p || p.destroyed) return;
    if (m.kind === 'connect') {
      const c = new Conn(p, m.from, m.cid);
      p.conns.set(c.cid, c);
      p.fire('connection', c);
      c.open = true;
      bc.postMessage({ kind: 'accept', cid: c.cid, to: m.from });
      setTimeout(() => c.fire('open'), 0);
      return;
    }
    const c = p.conns.get(m.cid);
    if (!c) return;
    if (m.kind === 'accept') { c.open = true; c.fire('open'); }
    else if (m.kind === 'data') c.fire('data', m.data);
    else if (m.kind === 'close') { c.open = false; c.fire('close'); }
  };
  addEventListener('pagehide', () => { for (const p of local.values()) p.destroy(); });
  window.Peer = MockPeer;
})();
`;

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  return errors;
}

async function mockPeer(page, { offline = false } = {}) {
  // Software WebGL in CI is slow; low quality keeps the simulation stepping at a useful rate.
  await page.addInitScript(() => {
    localStorage.setItem('mw.settings.v4', JSON.stringify({ sensitivity: 1, fov: 80, quality: 'low', volume: 0 }));
  });
  await page.route('**/*peerjs*.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: offline ? 'window.Peer = undefined;' : peerMock,
  }));
}


test('menu has one Play button, three departments and selectable characters', async ({ page }) => {
  const errors = collectErrors(page);
  await mockPeer(page);
  await page.goto('/');
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#play')).toBeVisible();
  for (const legacy of ['#host', '#join', '#enter', '#quickPlay', '#roomCode', '#rooms']) await expect(page.locator(legacy)).toHaveCount(0);
  await expect(page.getByText(/quick play|host room|join room/i)).toHaveCount(0);

  const teams = page.locator('.team-card');
  await expect(teams).toHaveCount(3);
  await expect(teams.nth(0)).toContainText('AUTO');
  await expect(teams.nth(1)).toContainText('DJB');
  await expect(teams.nth(2)).toContainText('RH');

  const chars = page.locator('.char-card');
  await expect(chars).toHaveCount(6);
  await expect(page.locator('.char-card[data-char="manager"]')).toContainText('Manager');
  await expect(page.locator('.char-card[data-char="vape"]')).toContainText('Vape');
  await page.click('.char-card[data-char="vape"]');
  await expect(page.locator('.char-card[data-char="vape"]')).toHaveClass(/selected/);
  await expect(page.locator('#charName')).toContainText('Vape');
  expect(errors.all || errors).toEqual([]);
});

test('RH says "nope, get out" and can never be selected', async ({ page }) => {
  await mockPeer(page);
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.click('.team-card[data-team="rh"]');
  await expect(page.locator('#denied')).toBeVisible();
  await expect(page.locator('#denied')).toContainText('nope, get out');
  await expect(page.locator('.team-card[data-team="rh"]')).not.toHaveClass(/selected/);
  expect(await page.evaluate(() => window.mw.menu.profile.team)).not.toBe('rh');

  await page.click('#play');
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#menuMsg')).toContainText(/AUTO or DJB/);

  await page.click('.team-card[data-team="2"]');
  await expect(page.locator('.team-card[data-team="2"]')).toHaveClass(/selected/);
});

test('Play drops you straight into the single office room (offline fallback)', async ({ page }) => {
  const errors = collectErrors(page);
  await mockPeer(page, { offline: true });
  await enterOffice(page, { team: 2, char: 'vape' });
  await expect(page.locator('#hud')).toBeVisible();
  await expect(page.locator('#menu')).toBeHidden();
  const state = await page.evaluate(() => {
    const g = window.mw.game;
    return {
      role: g.role, team: g.me.team, char: g.me.char, hp: g.me.hp,
      colliders: g.world.colliders.length, props: g.props.size, guns: g.guns.size,
      desks: g.world.colliders.filter(c => Math.abs(c.y + c.hy - 0.75) < 0.03 && c.hx > 0.5).length,
      propTypes: [...new Set([...g.props.values()].map(p => p.type))],
    };
  });
  expect(state.role).toBe('offline');
  expect(state.team).toBe(2);
  expect(state.char).toBe('vape');
  expect(state.hp).toBe(100);
  expect(state.colliders).toBeGreaterThan(150);
  expect(state.desks).toBeGreaterThanOrEqual(8);
  expect(state.guns).toBeGreaterThan(5);
  expect(state.props).toBeGreaterThan(40);
  expect(state.propTypes).toEqual(expect.arrayContaining(['keyboard', 'mug', 'monitor', 'chair']));
  await expect(page.locator('#scoreTop')).toContainText('AUTO');
  await expect(page.locator('#scoreTop')).toContainText('DJB');
  expect(errors.all || errors).toEqual([]);
});

test('a tap between frames fires once and the dozer camera fits under a low roof', async ({ page }) => {
  await mockPeer(page, { offline: true });
  await enterOffice(page);
  const result = await page.evaluate(() => {
    const g = window.mw.game;
    g.equip('secondary', true);
    g.wep.drawT = 0;
    const before = g.curItem().ammo;
    g.touchAction('fire', true);
    g.touchAction('fire', false);
    g.updateWeapon(0.02);
    const shots = before - g.curItem().ammo;
    const v = [...g.district.vehicles.values()].find(v => v.kind === 'dozer');
    g.me.vehicle = v.id;
    g.me.pos.set(v.x, 0, v.z);
    g.me.yaw = v.yaw;
    g.world.colliders.push({ x: v.x, z: v.z, y: 3.52, hx: 9, hy: 0.12, hz: 9 });
    g.updateCamera(1);
    return { shots, height: g.camera.position.y, distance: Math.abs(g.camera.position.x - v.x) };
  });
  expect(result.shots).toBe(1);
  expect(result.height).toBeLessThan(3.4);
  expect(result.distance).toBeGreaterThan(5);
});

test('you can land on top of a desk', async ({ page }) => {
  await mockPeer(page, { offline: true });
  await enterOffice(page);
  await page.evaluate(() => {
    const g = window.mw.game;
    const desk = g.world.colliders.find(c => Math.abs(c.y + c.hy - 0.75) < 0.03 && c.hx > 0.5 && c.hz > 0.3);
    window.testDesk = desk;
    g.me.pos.set(desk.x, 1.6, desk.z);
    g.me.vel.set(0, 0, 0);
    g.me.onGround = false;
  });
  await page.waitForFunction(() => window.mw.game.me.onGround, null, { timeout: 15000 });
  const top = await page.evaluate(() => {
    const g = window.mw.game, desk = window.testDesk;
    return { y: g.me.pos.y, onGround: g.me.onGround, deskTop: desk.y + desk.hy };
  });
  expect(top.onGround).toBe(true);
  expect(Math.abs(top.y - top.deskTop)).toBeLessThan(0.05);
});

test('office props can be grabbed and thrown', async ({ page }) => {
  await mockPeer(page, { offline: true });
  await enterOffice(page);
  const result = await page.evaluate(async () => {
    const g = window.mw.game;
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const prop = [...g.props.values()].find(p => p.type === 'keyboard' && p.state === 'rest');
    const start = { x: prop.x, z: prop.z };
    g.me.pos.set(prop.x + 1, 0, prop.z);
    g.me.yaw = Math.PI / 2;
    await wait(300);
    g.request({ type: 'grab', id: prop.id });
    await wait(200);
    const held = g.me.prop?.id === prop.id && g.me.slot === 'prop';
    g.throwProp(1);
    const flying = g.host.props.get(prop.id), launch = [flying.x, flying.y, flying.z];
    let automaticProgress = false;
    for (let n = 0; n < 20 && !automaticProgress; n++) {
      await wait(50);
      automaticProgress = Math.hypot(flying.x - launch[0], flying.y - launch[1], flying.z - launch[2]) > 0.01;
    }
    // Advance real host physics in bounded steps instead of assuming that a
    // software-rendered tab can simulate 2.5 seconds in 2.5 wall-clock seconds.
    for (let frame = 0; frame < 360 && g.host.props.get(prop.id).state === 'fly'; frame++) g.host.simulateProps(1 / 60);
    return { held, automaticProgress, state: prop.state, moved: Math.hypot(prop.x - start.x, prop.z - start.z), stillHolding: !!g.me.prop };
  });
  expect(result.held).toBe(true);
  expect(result.automaticProgress).toBe(true);
  expect(result.stillHolding).toBe(false);
  expect(result.state).toBe('rest');
  expect(result.moved).toBeGreaterThan(1.5);
  await page.evaluate(() => window.mw.game.renderNow());
});

test('two tabs share the one room: first hosts, second joins and can shoot', async ({ context }) => {
  test.setTimeout(120000);
  const a = await context.newPage();
  const b = await context.newPage();
  const aErrors = collectErrors(a), bErrors = collectErrors(b);
  const errors = { get all() { return [...aErrors, ...bErrors]; } };
  await mockPeer(a);
  await mockPeer(b);
  await enterOffice(a, { team: 1, char: 'manager', name: 'Boss' });
  await enterOffice(b, { team: 2, char: 'vape', name: 'Cloud' });

  expect(await a.evaluate(() => window.mw.game.role)).toBe('host');
  expect(await b.evaluate(() => window.mw.game.role)).toBe('client');
  await expect.poll(() => a.evaluate(() => [...window.mw.game.remotes.values()].map(r => r.name))).toContain('Cloud');
  await expect.poll(() => b.evaluate(() => [...window.mw.game.remotes.values()].map(r => r.name))).toContain('Boss');

  await a.evaluate(() => { const g = window.mw.game; g.me.pos.set(0, 0, -6); g.me.yaw = 0; });
  await b.evaluate(() => { const g = window.mw.game; g.me.pos.set(0, 0, -1); g.me.yaw = 0; g.me.pitch = -0.08; });
  await expect.poll(() => b.evaluate(() => {
    const r = [...window.mw.game.remotes.values()][0];
    return Math.abs(r.rz + 6) < 0.3;
  })).toBe(true);
  // A guest gets both the pack in the welcome and its subsequent host updates.
  expect(await b.evaluate(() => window.mw.game.pack.animals.size)).toBe(6);
  await a.evaluate(() => {
    const g = window.mw.game;
    g.host.hunters.hit('raptor5', 24, g.host.players.get(g.me.id));
  });
  await expect.poll(() => b.evaluate(() => window.mw.game.pack.animals.get('raptor5')?.hp)).toBe(106);
  // The host only accepts primary-weapon hits for guns it granted, so shoot with the spawn Glock.
  await b.evaluate(async () => {
    const g = window.mw.game;
    g.equip('secondary', true);
    g.wep.drawT = 0;
    for (let i = 0; i < 4; i++) { g.wep.cd = 0; g.wep.fired = false; g.fire(); await new Promise(r => setTimeout(r, 150)); }
  });
  await expect.poll(() => a.evaluate(() => window.mw.game.me.hp), { timeout: 5000 }).toBeLessThan(100);
  await a.evaluate(() => window.mw.game.renderNow());
  await b.evaluate(() => window.mw.game.renderNow());
  expect(errors.all || errors).toEqual([]);
});

test('a yard encounter supports aimed shots, bite attribution and a fresh match', async ({ page }) => {
  const errors = collectErrors(page);
  await mockPeer(page, { offline: true });
  await enterOffice(page);
  const report = await page.evaluate(() => {
    const g = window.mw.game, h = g.host, m = g.me, p = h.players.get(m.id);
    const d = h.hunters.animals.get('raptor5');
    Object.assign(d, { x: 0, z: 40, speed: 0, yaw: Math.PI, cooldown: 0, nextSense: 0 });
    m.pos.set(0, 0, 48);
    m.onGround = true;
    h.updateMovement(p, g.localState());
    g.pack.sync(h.hunters.list(), true);
    const visual = g.pack.animals.get(d.id);
    g.camera.position.set(0, 1.64, 48);
    const head = visual.boxes.find(b => b.head);
    g.camera.lookAt(head.x, head.y, head.z);
    g.updateHud(performance.now());
    const named = document.querySelector('#enemyName.hunter.show')?.textContent;
    g.equip('secondary', true);
    g.wep.drawT = 0;
    g.fire();
    const hp = d.hp;
    // Step the actual attack against the player rather than sending a fake death.
    p.z = m.pos.z = 42.6;
    p.hp = m.hp = 10;
    for (let i = 0; i < 20 && p.alive; i++) h.hunters.step(0.05);
    const result = { hp, named, dead: !m.alive, killer: document.querySelector('#killerName').textContent,
      weapon: document.querySelector('#killerWeapon').textContent, score: { ...g.score } };
    h.restartMatch();
    return { ...result, count: g.pack.animals.size, full: visual.hp === visual.maxHp };
  });
  expect(report).toEqual({ hp: 32, named: 'Raptor', dead: true, killer: 'Raptor', weapon: 'Bite',
    score: { 1: 0, 2: 0 }, count: 6, full: true });
  expect(errors).toEqual([]);
});

test('206 Plus showroom, flight, hand exchange and return are shared by both players', async ({ context }) => {
  test.setTimeout(120000);
  const a = await context.newPage(), b = await context.newPage();
  const hostErrors = collectErrors(a), guestErrors = collectErrors(b);
  await mockPeer(a); await mockPeer(b);
  await enterOffice(a);
  await enterOffice(b, { team: 2, char: 'intern', name: 'Driver' });
  await a.evaluate(() => {
    const g = window.mw.game;
    g.me.pos.set(0, 0, -11);
    g.worker?.terminate(); clearInterval(g.tickTimer);
    g.host.tick(0);
  });
  const result = await b.evaluate(() => {
    const g = window.mw.game;
    g.me.pos.set(0, 0, 2); g.me.yaw = 0; g.me.pitch = -0.084;
    g.updateCamera(1); g.netTick(0);
    const prize = [...g.guns.values()].filter(item => item.type === 'plus');
    return [prize.length, prize[0].x, prize[0].z, g.interactTarget()?.o.type];
  });
  expect(result).toEqual([1, 0, 0, 'plus']);
  await expect.poll(() => a.evaluate(() => [...window.mw.game.host.players.values()].find(p => p.team === 2)?.z)).toBeCloseTo(2);
  await b.keyboard.press('KeyE');
  await expect.poll(() => b.evaluate(() => window.mw.game.curType())).toBe('plus');
  const hands = await b.evaluate(() => {
    const g = window.mw.game;
    g.me.pitch = 0; g.updateCamera(1); g.wep.drawT = 0;
    g.fire(); g.startReload(); g.updateWeapon(1.44); g.updateViewmodel(1 / 60);
    const parts = g.vm.userData.weapon.userData.parts;
    const swapped = parts.spare.visible && !parts.mag.visible && parts.leftHand.position.distanceTo(parts.leftHand.userData.base) > 0.05;
    g.updateWeapon(2.4); g.updateViewmodel(1 / 60);
    return [swapped, parts.mag.visible, parts.spare.visible, g.curItem().ammo, g.curItem().res];
  });
  expect(hands).toEqual([true, true, false, 1, 0]);
  await expect.poll(() => a.evaluate(() => window.mw.game.cars.size)).toBe(1);
  await expect.poll(() => b.evaluate(() => window.mw.game.cars.size)).toBe(1);
  await a.evaluate(() => {
    const g = window.mw.game;
    for (let i = 0; i < 15; i++) g.host.tick(0.05);
  });
  await expect.poll(() => b.evaluate(() => [window.mw.game.cars.size, window.mw.game.me.kills])).toEqual([0, 1]);
  await b.evaluate(() => window.mw.game.dropCurrent());
  await expect.poll(() => a.evaluate(() => !!window.mw.game.host.showroom)).toBe(true);
  await a.evaluate(() => window.mw.game.host.simulateCars(45));
  await expect.poll(() => b.evaluate(() => window.mw.game.world.prizeAvailable)).toBe(true);
  await a.evaluate(() => window.mw.game.renderNow());
  expect([...hostErrors, ...guestErrors]).toEqual([]);
});

test('workstations, chairs, discs, monitors and both types of plants can be aimed at, carried and thrown', async ({ page }) => {
  const errors = collectErrors(page);
  await mockPeer(page, { offline: true });
  await enterOffice(page);
  const records = await page.evaluate(async () => {
    const g = window.mw.game, { me, host } = g;
    const { PROPS } = await import('/src/config.js');
    g.disposed = true; g.worker?.terminate(); clearInterval(g.tickTimer);
    const props = [...g.props.values()];
    const report = [];
    for (const type of ['disc', 'succulent', 'monitor', 'chair', 'plant', 'desk']) {
      const o = props.find(item => item.type === type && (type === 'plant' ? item.x === -11.25 : item.z > 6 && item.z < 8));
      const x = o.x, z = o.z;
      me.pos.set(x, 0, type === 'plant' ? z - 1.7 : type === 'chair' ? z - 1.1 : 5.93);
      me.yaw = Math.PI;
      me.pitch = Math.atan2(o.y - 1.64, z - me.pos.z);
      g.updateCamera(1);
      host.tick(0);
      const target = g.interactTarget()?.o.type;
      if (target !== type) throw Error(type + ' reticle selected ' + target);
      g.interact();
      if (me.prop?.id !== o.id || o.mesh.visible || g.world.colliders.some(b => b.propId === o.id)) throw Error('Pickup failed for ' + type);
      g.wep.drawT = 0;
      g.touchAction('fire', true); g.updateWeapon(1.05); g.updateViewmodel(1 / 60);
      const arms = g.vm.userData.arms.length;
      const charge = g.wep.charge;
      const falling = type === 'desk' ? props.some(p => p.type === 'keyboard' && p.state === 'fly') : false;
      me.yaw = 0; me.pitch = 0; g.updateCamera(1);
      g.touchAction('fire', false);
      const flight = host.props.get(o.id);
      if (me.prop || flight.state !== 'fly' || !o.mesh.visible) throw Error('Throw failed for ' + type);
      const angle = flight.ry;
      host.simulateProps(0.05);
      if (type === 'disc' && flight.ry === angle) throw Error('Disc did not spin');
      for (let j = 0; j < 380 && flight.state === 'fly'; j++) host.simulateProps(1 / 60);
      host.demolition.step(0);
      const cover = g.world.colliders.filter(b => b.propId === o.id);
      report.push({ type, arms, charge, falling, state: o.state, moved: Math.hypot(o.x-x, o.z-z) > 1,
        solid: cover.length === (PROPS[type].solid ? 1 : 0) && (!cover.length || cover[0].z === o.z) });
    }
    const cd = props.find(obj => obj.type === 'disc' && obj.z < -6 && obj.z > -8);
    me.pos.set(cd.x, 0, cd.z + 1.33);
    host.tick(0); g.request({ type: 'grab', id: cd.id });
    g.touchAction('fire', true); g.updateWeapon(0.42); g.setPaused(true);
    g.releaseFire();
    if (g.wep.charge !== 0 || !me.prop) throw Error('Paused throw leaked through');
    g.setPaused(false);
    g.touchAction('fire', true); g.touchAction('fire', false);
    if (me.prop || cd.state !== 'fly') throw Error('Missed quick tap');
    g.renderNow();
    return report;
  });
  for (const r of records) expect(r).toMatchObject({
    arms: ['disc', 'succulent'].includes(r.type) ? 1 : 2, charge: 1, falling: r.type === 'desk',
    state: ['succulent', 'monitor', 'plant'].includes(r.type) ? 'broken' : 'rest', moved: true, solid: true,
  });
  expect(errors).toEqual([]);
});

test('a late joiner sees the carried desk, falling equipment and restored cover after the throw', async ({ context }) => {
  test.setTimeout(120000);
  const a = await context.newPage(), b = await context.newPage();
  const errors = [collectErrors(a), collectErrors(b)];
  await mockPeer(a); await mockPeer(b);
  await enterOffice(a);
  const id = await a.evaluate(() => {
    const g = window.mw.game, p = [...g.props.values()].find(p => p.type === 'desk');
    g.disposed = true; g.worker?.terminate(); clearInterval(g.tickTimer);
    g.me.pos.set(p.x, 0, p.z - 1.8);
    g.host.tick(0);
    g.request({ type: 'grab', id: p.id });
    g.host.simulateProps(0.1);
    return p.id;
  });
  // Capture the join packet as well as the rendered state. The rest of the
  // fall can complete locally while the first frame is being compiled.
  await b.addInitScript(() => {
    const channel = new BroadcastChannel('mock-peer-broker');
    channel.onmessage = ({ data: { data } }) => {
      if (data?.type === 'welcome') window.joinProps = data.props;
    };
  });
  await enterOffice(b, { team: 2, name: 'Observer' });
  await b.waitForFunction(() => window.joinProps?.length);
  const held = await b.evaluate(id => {
    const g = window.mw.game, p = g.props.get(id), r = g.remotes.get(p.heldBy);
    g.updateRemotes(0.01, performance.now());
    return [p.state, p.mesh.visible, r?.propId, r?.rig.propKey,
      g.world.colliders.some(box => box.propId === id),
      window.joinProps.some(row => row[1] === 'keyboard' && row[7] === 'fly' && row[10] < 0),
      [...g.props.values()].some(p => p.type === 'keyboard' && p.state === 'fly' && (p.vy < 0 || p.settled || p.y < 0.3))];
  }, id);
  expect(held).toEqual(['held', false, id, 'desk0', false, true, true]);
  const pos = await a.evaluate(id => {
    const g = window.mw.game;
    g.me.yaw = Math.PI / 2; g.me.pitch = 0; g.updateCamera(1);
    g.throwProp(0.85);
    for (let i = 0; i < 250; i++) g.host.simulateProps(1 / 60);
    const p = g.props.get(id);
    return [p.x, p.y, p.z];
  }, id);
  await expect.poll(() => b.evaluate(id => {
    const g = window.mw.game, p = g.props.get(id);
    const cover = g.world.colliders.find(box => box.propId === id);
    return [p.state, p.mesh.visible, cover?.x, p.y, cover?.z];
  }, id)).toEqual(['rest', true, ...pos]);
  expect(errors.flat()).toEqual([]);
});

test('failed joins require an explicit retry or solo practice', async ({ page }) => {
  test.setTimeout(90000);
  await mockPeer(page);
  await page.goto('/');
  await page.fill('#name', 'Connection QA');
  await page.click('.team-card[data-team="1"]');
  await page.evaluate(() => {
    window.workingPeer = window.Peer;
    // Another host owns the room. Signaling opens but WebRTC cannot connect.
    window.Peer = class {
      constructor(id) {
        this.events = {};
        queueMicrotask(() => id.startsWith('mw-guest-')
          ? this.events.open(id) : this.events.error({ type: 'unavailable-id' }));
      }
      on(event, fn) { this.events[event] = fn; }
      connect() {
        const events = {};
        queueMicrotask(() => events.error(new Error('channel unavailable')));
        return { on(event, fn) { events[event] = fn; } };
      }
      destroy() { this.events.close?.(); }
    };
  });
  await page.click('#play');
  await expect(page.locator('#networkIssue')).toBeVisible({ timeout: 30000 });
  expect(await page.evaluate(() => !!(mw.game.ready || mw.game.host))).toBe(false);
  await page.evaluate(() => { window.Peer = window.workingPeer; });
  await page.click('#retryOnline');
  await expect(page.locator('#netBadge')).toHaveText('V11 · HOST · 1/16', { timeout: 15000 });
  await expect(page.locator('#networkIssue')).toBeHidden();
});

test('crashes fold one vehicle, break glass once and throw the actual parts', async ({ page }) => {
  const errors = collectErrors(page);
  await mockPeer(page, { offline: true });
  await enterOffice(page);
  const result = await page.evaluate(() => {
    const g = window.mw.game, d = g.district, h = g.host;
    const chassis = id => d.vehicles.get(id).mesh.getObjectByName('chassis').geometry;
    const car = h.driving.vehicles.get('garage');
    const original = chassis(car.id);
    const positions = geometry => geometry.attributes.position;
    const panes = () => g.fx.debris.batches.glass.pieces.filter(p => p.life > 0).length;
    const parts = () => d.rubble.pieces.map(p => p.mesh.name).sort();
    const hit = speed => {
      car.vz = speed;
      h.driving.wall(car, 0, -1, 0.01);
      d.sync(h.district());
    };
    g.camera.position.set(car.x, 2, car.z + 4);
    hit(7);
    const mild = { parts: parts(), glass: panes(), changed: chassis(car.id) !== original };
    hit(13);
    const medium = { parts: parts(), glass: panes() };
    hit(20);
    d.sync(h.district());
    const crushed = chassis(car.id);
    const heavy = { parts: parts(), glass: panes(), intactNeighbour: chassis('car-1') === original };
    const starts = d.rubble.pieces.map(piece => piece.mesh.position.clone());
    d.update(1 / 60);
    const halfway = positions(crushed).array.slice();
    for (let i = 1; i < 12; i++) d.update(1 / 60);
    const airborne = d.rubble.pieces.some(({ mesh }, i) => mesh.position.y > starts[i].y + 0.2);
    let rise = 0, tailChange = 0;
    const p = positions(original), q = positions(crushed);
    const bending = halfway.some((v, i) => v > p.array[i] && v < q.array[i]);
    for (let i = 0; i < p.count; i++) {
      if (p.getZ(i) < -1 && p.getY(i) > 0.75) rise = Math.max(rise, q.getY(i) - p.getY(i));
      if (p.getZ(i) > 0) tailChange = Math.max(tailChange, Math.abs(q.getZ(i) - p.getZ(i)));
    }

    // A fresh receiver reconstructs the same model without replaying impacts.
    const snapshot = h.mapState();
    d.reset();
    d.reset(snapshot);
    const restored = chassis(car.id);
    const replay = { parts: parts(), glass: panes(), count: restored.drawRange.count === crushed.drawRange.count,
      shape: positions(restored).array.every((v, i) => v === q.array[i]) };
    car.crush = {};
    d.sync(h.district());
    const fresh = chassis(car.id) === chassis('car-1');

    const equipment = {};
    for (const id of ['dozer-1', 'loader-1']) {
      const v = d.vehicles.get(id), tool = v.mesh.getObjectByName('tool');
      g.camera.position.set(v.x, 2, v.z + 4);
      const before = tool.geometry;
      const state = h.district();
      state.fleet.find(s => s.id === id).crush = { front: 1, left: 1 };
      d.sync(state);
      equipment[id] = { folded: tool.geometry !== before && tool.geometry.drawRange.count < before.index.count,
        parts: parts(), glass: panes() };
      d.reset(h.mapState());
    }
    return { mild, medium, heavy, bending, rise, tailChange, airborne, replay, fresh, equipment };
  });
  expect(result.mild).toEqual({ parts: [], glass: 0, changed: true });
  expect(result.medium.parts).toEqual(['grille', 'lamp']);
  expect(result.medium.glass).toBeGreaterThan(0);
  expect(result.heavy).toEqual({ parts: ['bumper', 'grille', 'lamp', 'lamp'], glass: result.medium.glass, intactNeighbour: true });
  expect(result.bending).toBe(true);
  expect(result.rise).toBeGreaterThan(0.25);
  expect(result.tailChange).toBe(0);
  expect(result.airborne).toBe(true);
  expect(result.replay).toEqual({ parts: [], glass: 0, count: true, shape: true });
  expect(result.fresh).toBe(true);
  for (const [id, machine] of Object.entries(result.equipment)) {
    expect(machine.folded).toBe(true);
    expect(machine.parts).toContain(id === 'loader-1' ? 'tooth' : 'guard');
    expect(machine.parts).toContain('mirror');
    expect(machine.glass).toBeGreaterThan(result.medium.glass);
  }
  expect(errors).toEqual([]);
});

test('late join sees the same breach, missing chair, driver, crushed blade, fire and timed repairs', async ({ context }) => {
  test.setTimeout(120000);
  const host = await context.newPage(), guest = await context.newPage();
  const errors = [collectErrors(host), collectErrors(guest)];
  await mockPeer(host);
  await mockPeer(guest);
  await enterOffice(host);
  const ids = await host.evaluate(() => {
    const g = window.mw.game, h = g.host, p = h.players.get(g.me.id);
    // Compare one snapshot on both tabs. A parked, occupied dozer is prey
    // and can be wrecked while the guest compiles its shaders.
    g.worker?.terminate();
    clearInterval(g.tickTimer);
    const wall = g.world.colliders.find(b => b.partId != null && b.hy > 1 && Math.abs(b.x) < 25);
    const chair = [...h.props.values()].find(o => o.type === 'chair');
    const v = [...h.driving.vehicles.values()].find(v => v.kind === 'dozer');
    g.me.pos.set(v.x, 0, v.z + 2);
    h.tick(0);
    g.request({ type: 'enter', id: v.id });
    v.vx = 8.5;
    h.driving.wall(v, -1, 0, 0.01);
    h.demolition.hit(wall, 1000, p, [wall.x, 1, wall.z]);
    h.demolition.hit({ propId: chair.id }, 1000, p, [chair.x, 1, chair.z]);
    h.fuel.ignite(47, 0, 10, 3, 90, p);
    h.tick(0.05);
    return { part: wall.partId, chair: chair.id, vehicle: v.id, driver: p.id };
  });
  await enterOffice(guest, { team: 2, name: 'Guest' });
  const state = page => page.evaluate(({ part, chair, vehicle }) => {
    const g = window.mw.game, boxes = g.world.colliders;
    const ride = g.district.vehicles.get(vehicle);
    const blade = ride.mesh.getObjectByName('tool').geometry;
    return [g.district.broken.has(part), boxes.some(b => b.partId === part), g.props.get(chair).mesh.visible,
      boxes.some(b => b.propId === chair), ride.driver, g.district.burning.size > 0,
      ride.crush.front, blade.drawRange.count < blade.index.count];
  }, ids);
  for (const page of [host, guest]) {
    await expect.poll(() => state(page)).toEqual([true, false, false, false, ids.driver, true, 1, true]);
  }
  await host.evaluate(() => {
    const g = window.mw.game;
    g.request({ type: 'exit' });
    g.host.demolition.step(120);
    g.host.tick(0.05);
  });
  for (const page of [host, guest]) {
    await expect.poll(async () => (await state(page)).slice(0, 5)).toEqual([false, true, true, true, null]);
  }
  expect(errors.flat()).toEqual([]);
});

test('concrete fractures at the strike and steel buckles as one sheet, including after a join', async ({ page }) => {
  const errors = collectErrors(page);
  await mockPeer(page, { offline: true });
  await enterOffice(page);
  const result = await page.evaluate(() => {
    const g = window.mw.game, d = g.district, h = g.host;
    const concrete = g.world.parts.find(b => b.kind === 'concrete' && b.x === 6.8 && b.z === 32);
    const steel = g.world.parts.find(b => b.kind === 'metal' && b.z === 8 && b.x === 59.005 && b.hy > 1.6);
    const crate = g.world.parts.find(b => b.kind === 'wood' && b.z === 34.3 && b.x === 18.7);
    const solid = part => g.world.colliders.some(b => b.partId === part.id);
    const hit = (b, fraction) => {
      const origin = [b.x, b.y, b.z + 4];
      g.camera.position.set(...origin);
      h.demolition.hit({ partId: b.id }, b.hp * fraction, null, origin, [0, 1, -6], [b.x - 0.35, b.y, b.z + b.hz]);
      h.demolition.step(0);
    };
    hit(concrete, 0.68);
    hit(steel, 0.68);
    const snapshot = h.mapState();
    const surface = id => d.surfaces.get(id).mesh.geometry.attributes.position;
    const dent = surface(steel.id).array.slice();
    d.reset(snapshot);
    const join = { cracks: surface(concrete.id).count, dent: dent.every((v, i) => v === surface(steel.id).array[i]),
      cover: solid(concrete) && solid(steel), debris: d.rubble.pieces.length, sheets: d.sheets.size };
    hit(concrete, 0.8);
    const chunks = d.rubble.pieces.slice();
    const volumes = new Set(chunks.map(p => p.body.mass));
    const shapes = chunks.every(({ body, mesh }) => mesh.name === 'concrete' && body.shapes[0].faces.length >= 5);
    const start = chunks[0].body.position.clone();
    const edges = d.edges?.geometry.attributes.position.count;
    hit(steel, 0.8);
    const sheets = d.rubble.pieces.filter(p => p.mesh.name === 'steel');
    const plate = sheets[0], geometry = plate.mesh.geometry;
    const before = geometry.attributes.position.array.slice();
    let released = false;
    geometry.addEventListener('dispose', () => { released = true; });
    for (let i = 0; i < 120; i++) d.rubble.update(1 / 60);
    const motion = { rubble: start.distanceTo(chunks[0].body.position), fell: plate.mesh.position.y < steel.y - 0.25,
      folded: before.some((v, i) => Math.abs(v - geometry.attributes.position.array[i]) > 0.4),
      finite: d.rubble.pieces.every(p => p.mesh.position.toArray().every(Number.isFinite)) };
    const breached = !solid(concrete) && !solid(steel) && !d.sheets.size && !d.surfaces.size;
    hit(crate, 1.2);
    const planks = d.rubble.pieces.filter(p => p.mesh.name === 'wood');
    const split = planks.length > 1 && planks.every(p => {
      p.mesh.geometry.computeBoundingBox();
      const { min, max } = p.mesh.geometry.boundingBox;
      return max.z - min.z < 0.1;
    });
    d.rubble.update(15);
    h.demolition.step(120);
    return { join, shapes, split, masses: volumes.size, count: chunks.length, edges, motion, breached,
      sheets: sheets.length, released, repaired: solid(steel) && solid(concrete) && !d.edges };
  });
  expect(result.join).toMatchObject({ cover: true, dent: true, debris: 0, sheets: 1 });
  expect(result.join.cracks).toBeGreaterThan(0);
  expect(result.shapes).toBe(true);
  expect(result.breached).toBe(true);
  expect(result.split).toBe(true);
  expect(result.masses).toBeGreaterThan(3);
  expect(result.count).toBeGreaterThan(6);
  expect(result.edges).toBeGreaterThan(0);
  expect(result.sheets).toBe(1);
  expect(result.motion).toMatchObject({ folded: true, fell: true, finite: true });
  expect(result.motion.rubble).toBeGreaterThan(0.1);
  expect(result.repaired).toBe(true);
  expect(result.released).toBe(true);
  expect(errors).toEqual([]);
});

test('freight buckles, loses cover and drops its stack, furniture separates and settles', async ({ page }) => {
  test.setTimeout(120000);
  const errors = collectErrors(page);
  await mockPeer(page, { offline: true });
  await enterOffice(page);
  const state = await page.evaluate(() => {
    const g = window.mw.game, d = g.district, h = g.host;
    const a = h.players.get(g.me.id);
    const base = g.world.parts.find(b => b.container && b.x === 14 && b.z === 34 && b.y < 2);
    const top = g.world.parts.find(b => b.supports?.includes(base.id));
    const collider = () => g.world.colliders.find(b => b.partId === base.id);
    const origin = [14, 1, 38];
    g.camera.position.set(...origin);
    h.demolition.hit(collider(), base.hp * 0.6, a, origin);
    h.demolition.step(0);
    d.crumple.update(0.3);
    const first = d.crumple.shells.get(base.id);
    const mesh = first.mesh;
    mesh.geometry.computeBoundingBox();
    const width = collider().hz;
    const face = mesh.geometry.boundingBox.max.z;
    const radar = g.world.radar.find(b => b.partId === base.id);
    const snapshot = structuredClone(h.mapState());
    d.reset(snapshot);
    const restored = d.crumple.shells.get(base.id).compression;
    h.demolition.hit(collider(), base.hp, a, origin);
    h.demolition.step(0);
    const upper = d.crumple.shells.get(top.id);
    d.crumple.update(0.1);
    const falling = upper.mesh.position.y;
    for (let i = 0; i < 60; i++) d.crumple.update(1 / 60);
    upper.mesh.geometry.computeBoundingBox();
    const folded = upper.mesh.geometry.boundingBox.max.y;
    const blocked = !!collider();
    const desk = [...h.props.values()].find(p => p.type === 'desk');
    const chair = [...h.props.values()].find(p => p.type === 'chair');
    for (const p of [desk, chair]) {
      g.camera.position.set(p.x, 1, p.z);
      h.demolition.hit({ propId: p.id }, 200, a, [p.x - 1, 1, p.z], [5, 2, 0]);
      h.demolition.step(0);
    }
    const pieces = d.rubble.pieces;
    const joints = pieces.map(p => p.mesh.name);
    const start = pieces[0].body.position.clone();
    for (let i = 0; i < 120; i++) d.rubble.update(1 / 60);
    const moved = pieces[0].body.position.distanceTo(start);
    const finite = pieces.every(({ mesh }) => mesh.position.toArray().every(Number.isFinite) && mesh.position.y > -0.1);
    d.rubble.update(15);
    h.demolition.step(120);
    return { width, original: base.hz, face, radar: radar.hz, restored, falling, folded, blocked,
      joints, moved, finite, bodies: d.rubble.world.bodies.length, shells: d.crumple.shells.size, repaired: collider()?.hz };
  });
  expect(state.width).toBeLessThan(state.original);
  expect(state.radar).toBe(state.width);
  expect(state.face).toBeCloseTo(state.width * 2 - state.original);
  expect(state.restored).toBeCloseTo(0.6);
  expect(state.falling).toBeGreaterThan(1);
  expect(state.falling).toBeLessThan(2.6);
  expect(state.folded).toBeLessThan(0.25);
  expect(state.blocked).toBe(false);
  expect(state.joints).toEqual(expect.arrayContaining(['worktop', 'drawers', 'left-leg', 'seat', 'back', 'base']));
  expect(state.moved).toBeGreaterThan(0.1);
  expect(state.finite).toBe(true);
  expect(state.bodies).toBe(1); // The ground plane.
  expect(state.shells).toBe(0);
  expect(state.repaired).toBe(state.original);
  expect(errors).toEqual([]);
});
