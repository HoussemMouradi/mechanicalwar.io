import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CHARACTERS, TEAMS, FAKE_TEAM, WEAPONS, charById } from './config.js';
import { CharacterRig } from './characters.js';
import { renderPixelRatio } from './graphics.js';
import { audio } from './audio.js';

const $ = id => document.getElementById(id);

export class Menu {
  constructor(profile, onPlay, quality) {
    this.profile = profile;
    this.onPlay = onPlay;
    this.running = true;
    this.initPreview(quality);
    this.renderChars();
    this.bind();
    this.selectTeam(profile.team, true);
    this.selectChar(profile.char, true);
    $('name').value = profile.name;
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  initPreview(quality) {
    const canvas = $('preview');
    const renderer = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: quality.aa, alpha: true });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.62;
    renderer.shadowMap.enabled = quality.shadows;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const studio = new RoomEnvironment(renderer);
    this.environment = pmrem.fromScene(studio, 0.035);
    this.scene.environment = this.environment.texture;
    studio.dispose();
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(26, 1, 0.1, 10);
    this.scene.add(new THREE.HemisphereLight(0xc8d7fa, 0x605446, 0.34));
    const key = new THREE.DirectionalLight(0xffe9cb, 4.1);
    key.position.set(-3.3, 3.27, 2.5);
    key.target.position.set(0, 1.25, 0);
    key.castShadow = quality.shadows;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -1.1, right: 1.1, top: 1.1, bottom: -1.1, near: 1, far: 8 });
    key.shadow.bias = -0.0002;
    key.shadow.normalBias = 0.003;
    this.scene.add(key, key.target);
    this.rim = new THREE.DirectionalLight(0xffbb65, 6.2);
    this.rim.position.set(-2.5, 1.2, -2.2);
    const edge = new THREE.DirectionalLight(0xafd9ff, 9.4);
    edge.position.set(2.8, 2.4, -2.5);
    this.scene.add(this.rim, edge);

    this.turn = 0;
    this.previewType = 'm4a4';
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const previewBudget = { ...quality, maxPixels: Math.min(quality.maxPixels, 2400000) };
    this.resize = () => {
      const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
      const ratio = renderPixelRatio(previewBudget, w, h, Math.min(devicePixelRatio, 1.75));
      renderer.setDrawingBufferSize(w, h, ratio);
      this.camera.aspect = w / h;
      this.framePreview();
      this.camera.updateProjectionMatrix();
    };
    this.resize();
    this.observer = new ResizeObserver(this.resize);
    this.observer.observe(canvas);
  }

  framePreview() {
    if (!this.rig) return;
    // Fit the weapon's full turn, including the projectile beyond the muzzle.
    // Measure only on selection and resize, so idle motion never pumps the zoom.
    const { hold } = this.rig;
    hold.updateWorldMatrix(true, true);
    const point = new THREE.Vector3();
    let radiusSq = 0, bottom = 1.44;
    hold.traverseVisible(mesh => {
      if (!mesh.isMesh) return;
      const { position } = mesh.geometry.attributes;
      for (let i = 0; i < position.count; i++) {
        point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
        radiusSq = Math.max(radiusSq, point.x ** 2 + point.z ** 2);
        bottom = Math.min(bottom, point.y);
      }
    });
    const radius = Math.sqrt(radiusSq) + 0.04;
    const halfHeight = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const halfAngle = Math.atan(halfHeight * this.camera.aspect * 0.94);
    const distance = Math.max(2.46, radius / Math.sin(halfAngle),
      radius + (1.5 - bottom) / halfHeight);
    this.camera.position.set(0, 1.44 - (distance - 2.46) * 0.16, distance);
  }

  // Cards share one six-portrait sheet baked from the neutral outfits.
  // Only the current selection needs a live rig and GPU resources.
  renderChars() {
    $('chars').innerHTML = CHARACTERS.map((c, i) => `
      <button class="char-card" data-char="${c.id}" title="${c.tag}">
        <span class="portrait" style="--col:${(i % 3) * 50}%; --row:${Math.floor(i / 3) * 100}%"></span>
        <span class="cc-name">${c.name}</span>
      </button>`).join('');
  }

  bind() {
    // Rotation and weapon choice are local to this preview. No profile or
    // inventory writes, even when a player enters immediately after changing it.
    const canvas = $('preview');
    let lastX;
    canvas.addEventListener('pointerdown', e => {
      if (!e.isPrimary || e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      lastX = e.clientX;
    });
    canvas.addEventListener('pointermove', e => {
      if (!canvas.hasPointerCapture(e.pointerId)) return;
      this.turn += (e.clientX - lastX) * 2 * Math.PI / canvas.clientWidth;
      lastX = e.clientX;
    });
    canvas.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') this.turn += e.key === 'ArrowLeft' ? -0.35 : 0.35;
      if (e.key === 'Home') this.turn = 0;
    });
    const types = Object.keys(WEAPONS);
    const cycle = delta => {
      this.previewType = types[(types.indexOf(this.previewType) + delta + types.length) % types.length];
      this.rig.setPreviewWeapon(this.previewType);
      this.framePreview();
      $('previewName').textContent = WEAPONS[this.previewType].name;
    };
    $('prevWeapon').addEventListener('click', () => cycle(-1));
    $('nextWeapon').addEventListener('click', () => cycle(1));
    for (const card of document.querySelectorAll('.team-card')) {
      card.addEventListener('click', () => {
        audio.ensure();
        if (card.dataset.team === 'rh') return this.denyRH(card);
        this.selectTeam(Number(card.dataset.team));
        audio.ui();
      });
    }
    $('chars').addEventListener('click', e => {
      const card = e.target.closest('.char-card');
      if (!card) return;
      audio.ensure();
      audio.ui();
      this.selectChar(card.dataset.char);
    });
    $('name').addEventListener('input', () => { this.profile.name = $('name').value.trim().slice(0, 18); });
    $('name').addEventListener('keydown', e => { if (e.key === 'Enter') $('play').click(); });
    $('play').addEventListener('click', () => this.play());
  }

  denyRH(card) {
    audio.denied();
    card.classList.remove('shake');
    void card.offsetWidth;
    card.classList.add('shake');
    const old = $('denied');
    const fresh = old.cloneNode(true);
    fresh.classList.remove('hide');
    old.replaceWith(fresh);
    clearTimeout(this.deniedT);
    this.deniedT = setTimeout(() => $('denied').classList.add('hide'), 2200);
    this.msg(`${FAKE_TEAM.name}: nope, get out`);
  }

  msg(text) { $('menuMsg').textContent = text || ''; }

  selectTeam(team, silent = false) {
    if (!TEAMS[team]) {
      $('charTeam').textContent = 'Pick a department';
      $('charTeam').style.color = '';
      return;
    }
    this.profile.team = team;
    for (const c of document.querySelectorAll('.team-card')) c.classList.toggle('selected', Number(c.dataset.team) === team);
    const t = TEAMS[team];
    $('charTeam').textContent = `${t.name} - ${t.full}`;
    $('charTeam').style.color = t.color;
    this.rim.color.set(t.hex);
    $('menu').style.setProperty('--team', t.color);
    if (!silent) this.msg('');
    if (this.rig) this.buildRig();
  }

  selectChar(id, silent = false) {
    const c = charById(id);
    this.profile.char = c.id;
    for (const el of document.querySelectorAll('.char-card')) el.classList.toggle('selected', el.dataset.char === c.id);
    $('charName').textContent = c.name;
    $('charTag').textContent = c.tag;
    $('charLine').textContent = `"${c.line}"`;
    if (!silent) this.turn = 0;
    this.buildRig();
  }

  buildRig() {
    if (this.rig) this.scene.remove(this.rig.root);
    this.rig = new CharacterRig(this.profile.char, this.profile.team || 0);
    this.rig.setPreviewWeapon(this.previewType);
    this.framePreview();
    $('previewName').textContent = WEAPONS[this.previewType].name;
    this.scene.add(this.rig.root);
  }

  play() {
    audio.ensure();
    let name = $('name').value.trim().slice(0, 18);
    if (!name) {
      name = 'Employee-' + Math.floor(1000 + Math.random() * 9000);
      $('name').value = name;
    }
    this.profile.name = name;
    if (!TEAMS[this.profile.team]) {
      this.msg('Pick a department first: AUTO or DJB.');
      const teams = document.querySelector('.teams');
      teams.classList.remove('nudge');
      void teams.offsetWidth;
      teams.classList.add('nudge');
      teams.scrollIntoView({ behavior: 'smooth', block: 'center' });
      audio.denied();
      return;
    }
    if (!window.Peer) this.msg('Multiplayer library blocked - starting offline practice.');
    this.onPlay({ ...this.profile });
  }

  loop(t) {
    if (!this.running) return;
    requestAnimationFrame(this.loop);
    if (this.rig) {
      const time = this.reduceMotion ? 0 : t;
      this.rig.root.rotation.y = Math.PI + 0.46 + this.turn + Math.sin(time * 0.00048) * 0.095;
      this.rig.head.rotation.y = -0.29 + 0.048 * Math.sin(time * 0.00084);
      this.rig.torso.rotation.z = 0.052 + Math.sin(time * 0.0019) * 0.009;
      this.rig.head.rotation.z = -0.095;
      this.rig.update(this.reduceMotion ? 0 : 0.016, {
        speed: 0, crouch: false, pitch: -0.09 + Math.sin(time * 0.0019) * 0.021, alive: true, onGround: true,
      });
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.running = false;
    this.observer.disconnect();
    this.environment.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss?.();
  }
}
