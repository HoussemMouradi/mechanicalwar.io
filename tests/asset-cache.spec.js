const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { localRuntime } = require('./local-runtime');

const root = path.resolve(__dirname, '..');
const moduleNames = fs.readdirSync(path.join(root, 'src')).filter(name => name.endsWith('.js')).sort();

test.beforeEach(async ({ context }) => {
  await localRuntime(context);
  await context.route('**/*peerjs*.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.Peer = undefined;' }));
});

for (const prefix of ['/', '/mechanicalwar.io/']) {
  test(`all local assets request the same release under ${prefix}`, async ({ page, context }) => {
    const errors = [], requests = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.hostname === '127.0.0.1' && /\/(?:src\/[^/]+\.js|styles\.css|assets\/field-kit\.webp)$/.test(url.pathname)) requests.push(url);
    });
    if (prefix !== '/') {
      // Simulate the GitHub Pages project prefix with the same shipped files.
      await context.route(`**${prefix}**`, route => {
        const pathname = new URL(route.request().url()).pathname;
        const relative = pathname.slice(prefix.length) || 'index.html';
        return route.fulfill({
          path: path.join(root, relative),
          contentType: { '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.webp': 'image/webp' }[path.extname(relative)] || 'text/html',
        });
      });
    }
    await page.goto(prefix);
    await page.waitForFunction(() => !!window.mw?.menu);
    const style = requests.find(url => url.pathname.endsWith('/styles.css'));
    expect(style, 'the versioned stylesheet was requested').toBeTruthy();
    const release = style.searchParams.get('v');
    expect(release).toBeTruthy();
    expect(requests.filter(url => url.pathname === prefix + 'assets/field-kit.webp')).toHaveLength(1);
    const modules = requests.filter(url => url.pathname.includes('/src/'));
    expect([...new Set(modules.map(url => path.basename(url.pathname)))].sort()).toEqual(moduleNames);
    for (const url of requests) {
      expect(url.pathname.startsWith(prefix)).toBe(true);
      expect(url.searchParams.get('v'), url.href).toBe(release);
    }
    // The selection sheet and background must also resolve on GitHub Pages.
    const baked = await page.evaluate(async () => {
      const urls = [getComputedStyle(document.querySelector('.portrait'), '::before'),
        getComputedStyle(document.querySelector('#menu'), '::before')];
      return Promise.all(urls.map(async style => {
        const image = new Image();
        image.src = style.backgroundImage.match(/url\("(.+?)"\)/)[1];
        await image.decode();
        return new URL(image.src).pathname;
      }));
    });
    expect(baked).toEqual([prefix + 'assets/portraits.webp', prefix + 'assets/office.jpg']);
    expect(errors).toEqual([]);
  });
}

for (const staleStyle of [false, true]) {
  test(`HUD icons stay small with ${staleStyle ? 'an old stylesheet' : 'the current stylesheet'}`, async ({ page }) => {
    if (staleStyle) {
      // Legacy CSS knows the HUD shell but has no equipment or SVG sizing rules.
      // This reproduces the cache mismatch without depending on git history.
      await page.route('**/styles.css*', route => route.fulfill({
        contentType: 'text/css',
        body: 'html,body{margin:0}.hide{display:none!important}#hud{position:fixed;inset:0;pointer-events:none}',
      }));
    }
    await page.goto('/');
    await page.waitForFunction(() => !!window.mw?.menu);
    const icons = await page.evaluate(() => {
      // Exercise the HTML/CSS boundary directly; no match or WebGL scene is needed.
      document.getElementById('hud').classList.remove('hide');
      return ['armorStat', 'helmetStat', 'boostStat', 'hpBox'].map(id => {
        const svg = document.querySelector(`#${id} svg`), rect = svg.getBoundingClientRect();
        return { id, width: rect.width, height: rect.height, intrinsicWidth: svg.getAttribute('width'), intrinsicHeight: svg.getAttribute('height') };
      });
    });
    for (const icon of icons) {
      const expected = icon.id === 'hpBox' ? 30 : 22;
      expect(icon.intrinsicWidth, icon.id).toBe(String(expected));
      expect(icon.intrinsicHeight, icon.id).toBe(String(expected));
      expect(icon.width, icon.id).toBe(expected);
      expect(icon.height, icon.id).toBe(expected);
    }
  });
}

test('the 3D preview cycles all models independently of team, loadout and match rigs', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  await page.waitForFunction(() => !!window.mw?.menu);
  const state = await page.evaluate(async () => {
    const { CHARACTERS, WEAPONS, DEFAULT_LOADOUT } = await import('/src/config.js');
    const { CharacterRig } = await import('/src/characters.js');
    const { buildViewmodel } = await import('/src/weapons.js');
    const { fieldKit } = await import('/src/finishes.js');
    const { menu } = window.mw;
    const profile = JSON.stringify(menu.profile), loadout = JSON.stringify(DEFAULT_LOADOUT);
    const types = Object.keys(WEAPONS), start = menu.previewType, visited = new Set();
    const checked = new Set();
    function check(root) {
      let usesKit = false;
      root.updateMatrixWorld(true);
      root.traverse(object => {
        if (!object.matrixWorld.elements.every(Number.isFinite)) throw Error('Invalid transform');
        if (object.material?.map === fieldKit) {
          usesKit = true;
          const { uv } = object.geometry.attributes;
          if (!uv.array.every(v => v > 0 && v < 1 && Math.abs(v - 0.5) > 0.007)) {
            throw Error('Outfit texture crossed a tile boundary');
          }
        }
        if (!object.isMesh || checked.has(object.geometry)) return;
        checked.add(object.geometry);
        for (const attr of Object.values(object.geometry.attributes)) {
          if (!attr.array.every(Number.isFinite)) throw Error('Invalid mesh attribute');
        }
      });
      if (!usesKit) throw Error('Missing shared outfit atlas');
    }
    for (const c of CHARACTERS) {
      const a = new CharacterRig(c.id, 1), b = new CharacterRig(c.id, 1);
      if (a.head === b.head || a.armL.upper === b.armL.upper) throw Error('Shared joints');
      if (c.id === 'vape' && !a.vapeOrigin) throw Error('Missing effect anchor');
      const neutral = b.head.getWorldPosition(b.head.position.clone()).y;
      if (Math.abs(neutral - 1.76) > 1e-6) throw Error('Head pivot changed');
      a.update(0.02, { speed: 1, pitch: 0.3, crouch: true, alive: true, onGround: true });
      check(a.root);
    }
    for (let i = 0; i < types.length; i++) {
      document.getElementById('nextWeapon').click();
      const type = menu.previewType;
      if (menu.rig.weaponType !== type || !menu.rig.muzzle) throw Error('Invalid preview ' + type);
      visited.add(type);
      const item = buildViewmodel(type, CHARACTERS[0].sleeve);
      if (item.userData.weapon.userData.parts.muzzle === menu.rig.muzzle) throw Error('Shared effect anchor');
      check(menu.rig.root);
      check(item);
    }
    return {
      count: visited.size, wraps: menu.previewType === start,
      unchanged: profile === JSON.stringify(menu.profile) && loadout === JSON.stringify(DEFAULT_LOADOUT) && !window.mw.game,
    };
  });
  expect(state).toEqual({ count: 11, wraps: true, unchanged: true });
  await page.locator('#preview').press('ArrowRight');
  expect(await page.evaluate(() => window.mw.menu.turn)).toBeGreaterThan(0);
  await page.locator('#preview').press('Home');
  expect(await page.evaluate(() => window.mw.menu.turn)).toBe(0);
  expect(errors).toEqual([]);
});

test('long lobby weapons fit throughout a turn on a 4:3 screen', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/');
  await page.waitForFunction(() => !!window.mw?.menu);
  const bounds = await page.evaluate(async () => {
    const { Vector3 } = await import('three');
    const { WEAPONS } = await import('/src/config.js');
    const { menu } = window.mw, { camera, rig } = menu;
    const point = new Vector3(), result = {};
    const count = Object.keys(WEAPONS).length;
    for (let i = 0; i < count; i++) {
      document.getElementById('nextWeapon').click();
      if (!['m4a4', 'awp', 'rpg'].includes(menu.previewType)) continue;
      camera.updateMatrixWorld();
      let edge = 0;
      for (let turn = 0; turn < 12; turn++) {
        rig.root.rotation.y = turn * Math.PI / 6;
        rig.hold.updateWorldMatrix(true, true);
        rig.hold.traverseVisible(mesh => {
          if (!mesh.isMesh) return;
          const { position } = mesh.geometry.attributes;
          for (let i = 0; i < position.count; i++) {
            point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).project(camera);
            edge = Math.max(edge, Math.abs(point.x), Math.abs(point.y));
          }
        });
      }
      result[menu.previewType] = edge;
    }
    return result;
  });
  for (const type of ['m4a4', 'awp', 'rpg']) expect(bounds[type], type).toBeLessThan(1);
});

test('instanced furniture follows independent visibility and movement across rebuilds', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => !!window.mw?.menu);
  const result = await page.evaluate(async () => {
    const THREE = await import('three');
    const { buildPropMesh, PropInstances } = await import('/src/props.js');
    const camera = new THREE.PerspectiveCamera(80, 1, 0.05, 50);
    const batch = new PropInstances(), matrix = new THREE.Matrix4();
    const a = buildPropMesh('chair', 1), b = buildPropMesh('chair', 1);
    a.position.set(-1, 0, -6);
    b.position.set(1, 0, -6);
    batch.rebuild([{ mesh: a }, { mesh: b }]);
    const read = () => {
      batch.update(camera, false);
      return batch.children[0].count;
    };
    const initial = read(), groups = batch.batches.length;
    a.visible = false;
    b.position.x = 2;
    const held = read();
    batch.children[0].getMatrixAt(0, matrix);
    b.position.z = 8;
    const culled = read();
    a.visible = true;
    batch.rebuild([{ mesh: a }]);
    const rebuilt = read();
    batch.reset();
    return { initial, groups, held, x: matrix.elements[12], culled, rebuilt, cleared: batch.children.length };
  });
  expect(result).toEqual({ initial: 2, groups: 1, held: 1, x: 2, culled: 0, rebuilt: 1, cleared: 0 });
});

test('reload animation, cancellation and recoil recovery stay consistent on every model', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.mw?.menu);
  const state = await page.evaluate(async () => {
    const { WEAPONS } = await import('/src/config.js');
    const { buildViewmodel } = await import('/src/weapons.js');
    const { exchange, recoilFrame, recoilImpulse, remotePose } = await import('/src/motion.js');
    const rig = window.mw.menu.rig;
    let count = 0;
    for (const [type, spec] of Object.entries(WEAPONS)) {
      if (spec.melee) continue;
      const item = buildViewmodel(type, 0x112233);
      const parts = item.userData.weapon.userData.parts;
      const old = parts.mag || parts.rocket;
      if (!parts.spare || parts.spare === old) throw Error('Missing replacement for ' + type);
      parts.leftHand.userData.base = parts.leftHand.position.clone();
      rig.setWeapon(type);
      for (const progress of [0.1, 0.3, 0.45, 0.6, 0.72, 0.8, 0.93, 0.5, 0]) {
        exchange(parts, type, progress, true);
        remotePose(rig, progress, 0);
        for (const object of [item, rig.root]) {
          object.updateMatrixWorld(true);
          object.traverse(o => {
            if (!o.matrixWorld.elements.every(Number.isFinite)) throw Error('Invalid pose for ' + type);
          });
        }
        if (progress === 0.6 && (!parts.spare.visible || old.visible)) throw Error('No swap for ' + type);
      }
      if (!old.visible || parts.spare.visible || !old.position.equals(old.userData.rest)
        || !parts.leftHand.position.equals(parts.leftHand.userData.base)) throw Error('Dirty cancel pose for ' + type);
      count++;
    }
    const spring = fps => {
      const kick = { z: 0, rx: 0, roll: 0, vz: 0, pitchSpeed: 0, rollSpeed: 0 };
      recoilImpulse(kick, 1, 2);
      for (let i = 0; i < fps / 10; i++) recoilFrame(kick, 1 / fps);
      return kick.rx;
    };
    return [count, spring(30), spring(120)];
  });
  expect(state[0]).toBe(10);
  expect(state[1]).toBeGreaterThan(0);
  expect(state[1]).toBeCloseTo(state[2], 8);
});

test('RPG reload keeps the cuffs attached and tracks the replacement all the way to the seated pose', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.mw?.menu);
  const result = await page.evaluate(async () => {
    const { Vector3 } = await import('three');
    const { buildViewmodel } = await import('/src/weapons.js');
    const { fitSleeves } = await import('/src/gloves.js');
    const { exchange, reloadPose } = await import('/src/motion.js');
    const vm = buildViewmodel('rpg', 0x182940);
    const { parts } = vm.userData.weapon.userData;
    let gap = 0, drift = 0;
    for (let frame = 0; frame <= 100; frame++) {
      const t = frame / 100, tilt = reloadPose(t);
      vm.position.copy(vm.userData.base).add(new Vector3(0.018, 0.095, 0.021).multiplyScalar(tilt));
      vm.rotation.set(tilt * 0.17, tilt * 0.22, -tilt * 0.77);
      exchange(parts, 'rpg', t, false);
      fitSleeves(vm);
      vm.updateMatrixWorld(true);
      for (const { arm, hand, elbow } of vm.userData.arms) {
        const wrist = hand.localToWorld(hand.userData.wrist.clone());
        const start = arm.localToWorld(new Vector3());
        const end = arm.localToWorld(new Vector3(0, 0, 320));
        gap = Math.max(gap, start.distanceTo(wrist), end.distanceTo(elbow));
        if (end.y >= end.z * 0.56) throw Error('Exposed sleeve end on frame ' + frame);
      }
      if (frame >= 46 && frame <= 76) {
        const contact = new Vector3(-0.024, 0.037, -0.613).applyEuler(parts.spare.rotation).add(parts.spare.position);
        if (!parts.spare.visible) throw Error('Missing replacement');
        drift = Math.max(drift, contact.distanceTo(parts.leftHand.position));
      }
    }
    exchange(parts, 'rpg', 0, false);
    return { gap, drift, count: vm.userData.arms.length, reset: !parts.spare.visible &&
      parts.leftHand.position.equals(parts.leftHand.userData.base) };
  });
  expect(result.count).toBe(2);
  expect(result.gap).toBeLessThan(1e-6);
  expect(result.drift).toBeLessThan(1e-6);
  expect(result.reset).toBe(true);
});

test('knife cuts alternate, fingers flex and blast fragments expire without dismantling the rig', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.mw?.menu?.rig);
  const state = await page.evaluate(async () => {
    const THREE = await import('three');
    const { Breakaway } = await import('/src/breakaway.js');
    const { buildViewmodel } = await import('/src/weapons.js');
    const { actionPose, remoteSlash } = await import('/src/motion.js');
    const rig = window.mw.menu.rig;
    rig.setWeapon('knife');
    const weapon = rig.hold.children[0];
    remoteSlash(rig, 0.63, 1);
    const swing = weapon.quaternion.clone();
    remoteSlash(rig, 0.63, -1);
    const vm = buildViewmodel('knife', 0x112233);
    const { digits } = vm.userData.arms[0].hand.userData;
    actionPose(vm, 'knife', {}, 0, 0);
    const relaxed = digits.slice();
    actionPose(vm, 'knife', { slashT: 0.63, slashSide: 1 }, 0, 0.05);
    const scene = new THREE.Scene(), fx = new Breakaway(scene, []);
    const parent = rig.head.parent;
    fx.explode(rig, rig.root.position);
    const names = scene.children.map(group => group.name);
    fx.update(0.05);
    const finite = scene.children.every(group => group.position.toArray().every(Number.isFinite));
    fx.update(5);
    return { swing: swing.angleTo(weapon.quaternion), blur: vm.userData.weapon.userData.parts.blur.visible,
      flex: digits.filter((value, i) => value !== relaxed[i]).length, names, finite,
      intact: parent === rig.head.parent && weapon.parent === rig.hold, remaining: scene.children.length };
  });
  expect(state.swing).toBeGreaterThan(0.1);
  expect(state.names).toEqual(expect.arrayContaining(['head', 'torso', 'armL', 'armR', 'legL', 'legR']));
  expect(state).toMatchObject({ blur: true, flex: 5, finite: true, intact: true, remaining: 0 });
});
