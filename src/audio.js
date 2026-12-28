// Positional WebAudio. Creature calls use local samples, all other sounds are synthesized.
const SHOT = {
  glock: { freq: 1400, q: 0.8, len: 0.16, gain: 0.55, thump: 140 },
  mp5: { freq: 900, q: 0.6, len: 0.1, gain: 0.3, thump: 110 },
  ump45: { freq: 710, q: 0.65, len: 0.16, gain: 0.48, thump: 88 },
  scar: { freq: 1250, q: 0.65, len: 0.23, gain: 0.72, thump: 94 },
  nova: { freq: 600, q: 0.5, len: 0.42, gain: 0.95, thump: 70 },
  ak47: { freq: 800, q: 0.7, len: 0.24, gain: 0.8, thump: 85 },
  m4a4: { freq: 1100, q: 0.7, len: 0.2, gain: 0.65, thump: 100 },
  awp: { freq: 500, q: 0.5, len: 0.7, gain: 1.1, thump: 55 },
  plus: { freq: 490, q: 0.59, len: 0.56, gain: 0.93, thump: 61 },
  rpg: { freq: 350, q: 0.4, len: 0.5, gain: 0.9, thump: 50 },
};

function movePanner(p, pos) {
  if (p.positionX) {
    p.positionX.value = pos.x;
    p.positionY.value = pos.y;
    p.positionZ.value = pos.z;
  } else p.setPosition(pos.x, pos.y, pos.z);
}

const ENGINES = {
  car: { pulses: 38, topSpeed: 26, revs: 2.35, rattle: 0.24 },
  dozer: { pulses: 24, topSpeed: 7, revs: 0.86, rattle: 0.85 },
  loader: { pulses: 30, topSpeed: 12, revs: 1.24, rattle: 0.59 },
};

// Synthesize once per vehicle type. A firing pulse excites both the low
// exhaust note and a short, noisy mechanical rattle above it.
function engineNoise(samples, sampleRate, { pulses, rattle }) {
  let rumble = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = 2 * Math.PI * i / sampleRate;
    const phase = pulses * t + 0.09 * Math.sin(3 * t) + 0.05 * Math.sin(7 * t);
    const stroke = Math.sin(phase);
    const pulse = Math.max(0, stroke) ** 4;
    const noise = Math.random() * 2 - 1;
    rumble += 0.13 * (noise - rumble);
    const exhaust = 0.27 * stroke + 0.32 * Math.sin(2 * phase) + 0.15 * Math.sin(3 * phase);
    const knock = 0.23 * Math.sin(8 * phase) + 0.36 * noise;
    samples[i] = exhaust + 0.38 * rumble + pulse * (rumble + knock * rattle);
  }
}

function fireNoise(samples, sampleRate) {
  let roar = 0, hiss = 0, gust = 0, crackle = 0;
  for (let i = 0; i < samples.length; i++) {
    const noise = Math.random() * 2 - 1;
    roar += 0.065 * (noise - roar);
    hiss += 0.46 * (noise - hiss);
    gust += 0.0011 * (noise - gust);
    if (Math.random() < 19 / sampleRate) crackle = 0.2 + Math.random() ** 3;
    crackle *= 0.982;
    samples[i] = roar * (1.6 + 15 * gust) + 0.18 * hiss + noise * crackle;
  }
}

export class Audio {
  constructor() {
    this.ctx = null;
    this.volume = 0.7;
    this.listenerPos = { x: 0, y: 0, z: 0 };
    this.nextDebris = 0;
    this.nextBlast = 0;
    this.engines = new Map();
    this.fires = new Map();
    this.loopBuffers = new Map();
    this.nextSwap = 0;
    this.calls = new Map();
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return true;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return false;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.attack.value = 0.002;
    comp.release.value = 0.16;
    // Round off coincident transients that get through the compressor attack.
    // WaveShaper inputs clamp at unity, so reserve 12 dB and restore it in the curve.
    const headroom = this.ctx.createGain();
    headroom.gain.value = 0.25;
    const limiter = this.ctx.createWaveShaper();
    limiter.curve = Float32Array.from({ length: 1025 }, (_, i) => {
      const x = i / 128 - 4;
      if (Math.abs(x) <= 0.6) return x;
      return Math.sign(x) * (0.6 + 0.36 * Math.tanh((Math.abs(x) - 0.6) / 0.36));
    });
    this.master.connect(comp).connect(headroom).connect(limiter).connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 2;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return true;
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  setListener(pos, forward) {
    this.listenerPos.x = pos.x;
    this.listenerPos.y = pos.y;
    this.listenerPos.z = pos.z;
    if (!this.ctx) return;
    const l = this.ctx.listener;
    if (l.positionX) {
      l.positionX.value = pos.x; l.positionY.value = pos.y; l.positionZ.value = pos.z;
      l.forwardX.value = forward.x; l.forwardY.value = forward.y; l.forwardZ.value = forward.z;
      l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
    } else {
      l.setPosition(pos.x, pos.y, pos.z);
      l.setOrientation(forward.x, forward.y, forward.z, 0, 1, 0);
    }
  }

  distance(pos) {
    if (!pos) return 0;
    const l = this.listenerPos;
    return Math.hypot(pos.x - l.x, pos.y - l.y, pos.z - l.z);
  }

  out(pos, model = 'HRTF') {
    if (!pos) return this.master;
    const p = this.ctx.createPanner();
    p.panningModel = model;
    p.distanceModel = 'inverse';
    p.refDistance = 3;
    p.rolloffFactor = 1.1;
    p.maxDistance = 120;
    movePanner(p, pos);
    p.connect(this.master);
    return p;
  }

  burst({ freq, q = 1, len, gain, type = 'bandpass', dest, sweep = 0, delay = 0, attack = 0 }) {
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(40, freq * sweep), t + len);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(attack ? 0 : gain, t);
    if (attack) g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    src.connect(f).connect(g).connect(dest);
    // A long rumble may start near the end of the shared noise buffer.
    src.loop = true;
    src.start(t, Math.random() * this.noise.duration);
    src.stop(t + len + 0.01);
  }

  tone({ freq, len, gain, type = 'sine', dest, to = 0.5, delay = 0 }) {
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * to), t + len);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + len + 0.05);
  }

  shot(type, pos) {
    if (!this.ensure()) return;
    const s = SHOT[type];
    if (!s) { this.knife(pos); return; }
    const dest = this.out(pos);
    if (type === 'plus') {
      for (const freq of [392, 493.88]) this.tone({ freq, len: 0.51, gain: 0.12, type: 'sawtooth', dest, to: 0.82 });
      this.tone({ freq: 69, len: 0.54, gain: 0.17, type: 'triangle', dest, to: 4.7 });
    }
    this.burst({ freq: s.freq * 2.5, q: 0.4, len: 0.03, gain: s.gain * 0.9, type: 'highpass', dest });
    this.burst({ freq: s.freq, q: s.q, len: s.len, gain: s.gain, dest, sweep: 0.35 });
    this.tone({ freq: s.thump, len: s.len * 0.8, gain: s.gain * 0.9, dest, to: 0.4 });
    if (type === 'awp' || type === 'nova') this.burst({ freq: 300, q: 0.3, len: s.len * 1.5, gain: s.gain * 0.35, type: 'lowpass', dest, delay: 0.05 });
    if (type === 'mp5') this.burst({ freq: 3000, q: 1, len: 0.04, gain: 0.08, type: 'highpass', dest });
    if (type === 'ump45') this.burst({ freq: 1850, q: 2.5, len: 0.045, gain: 0.1, dest, delay: 0.055 });
    if (type === 'scar') this.burst({ freq: 2100, q: 0.5, len: 0.12, gain: 0.12, type: 'highpass', dest, delay: 0.035 });
  }

  knife(pos) {
    if (!this.ensure()) return;
    const dest = this.out(pos);
    this.burst({ freq: 480, q: 0.7, len: 0.17, gain: 0.49, attack: 0.05, sweep: 3.8, dest });
    this.burst({ freq: 3500, q: 1.2, len: 0.14, gain: 0.24, attack: 0.019, delay: 0.04, sweep: 0.23, dest });
  }

  knifeImpact(pos, hard = false) {
    if (!this.ensure()) return;
    const dest = this.out(pos);
    this.tone({ freq: hard ? 260 : 145, len: 0.14, gain: 0.32, to: 0.38, dest });
    this.burst({ freq: hard ? 3800 : 1150, q: 0.65, len: 0.13, gain: 0.55, sweep: 0.25, dest });
    if (hard) this.tone({ freq: 2640, len: 0.21, gain: 0.085, to: 0.97, dest });
    else this.burst({ freq: 650, len: 0.09, gain: 0.31, delay: 0.035, dest });
  }

  explosion(pos) {
    if (this.distance(pos) > 140 || !this.ensure()) return;
    const now = this.ctx.currentTime;
    if (this.nextBlast > now + 0.12) return;
    this.nextBlast = Math.max(now, this.nextBlast) + 0.12;
    const dest = this.out(pos);
    if (pos) dest.refDistance = 6;
    const pitch = 0.9 + Math.random() * 0.2;
    this.burst({ freq: 3600, q: 0.45, len: 0.095, gain: 0.86, sweep: 0.17, dest });
    this.tone({ freq: 165 * pitch, len: 0.21, gain: 0.55, to: 0.28, dest });
    this.tone({ freq: 68 * pitch, len: 1.05, gain: 0.76, to: 0.43, delay: 0.018, dest });
    this.burst({ freq: 1650, len: 1.4, gain: 1.25, type: 'lowpass', sweep: 0.1, attack: 0.018, dest });
    this.burst({ freq: 440, len: 2.1, gain: 0.91, type: 'lowpass', sweep: 0.22, delay: 0.12, attack: 0.07, dest });
    this.burst({ freq: 2600, len: 0.64, gain: 0.23, sweep: 0.28, delay: 0.19, dest });
  }

  click() {
    if (!this.ensure()) return;
    this.burst({ freq: 3500, q: 3, len: 0.03, gain: 0.3, type: 'bandpass', dest: this.master });
  }

  reload(type, cue) {
    if (!this.ensure()) return;
    const dest = this.master;
    const pitch = { glock: 1.32, mp5: 1.15, nova: 0.85, awp: 0.78, rpg: 0.69, plus: 0.64 }[type] || 1;
    // Magazine release, extraction, seating and bolt return follow the animation cues.
    const clack = (freq, gain, delay = 0) => {
      this.burst({ freq: freq * pitch, q: 1.4, len: 0.065, gain, delay, dest });
      this.tone({ freq: freq * pitch * 0.18, len: 0.075, gain: gain * 0.33, to: 0.81, delay, dest });
    };
    if (cue === 0) {
      clack(3900, 0.28);
      clack(2400, 0.19, 0.036);
    } else if (cue === 1) {
      this.burst({ freq: 2300 * pitch, len: 0.23, gain: 0.33, attack: 0.045, sweep: 0.27, dest });
      clack(1500, 0.31, 0.1);
    } else if (cue === 2) {
      clack(1050, 0.56);
      clack(3100, 0.29, 0.041);
    } else if (cue === 3) {
      clack(1950, 0.36);
      this.burst({ freq: 1300 * pitch, len: 0.125, gain: 0.29, sweep: 2.7, attack: 0.05, dest });
      clack(3300, 0.47, 0.104);
    }
    if (type === 'plus') this.tone({ freq: 178 + 72 * cue, to: 1.72, len: 0.28, gain: 0.22, dest });
  }

  async raptor(cue, pos, size) {
    if (!this.volume || this.distance(pos) > 42 || !this.ensure()) return;
    const ctx = this.ctx, start = ctx.currentTime;
    if (!this.calls.has(cue)) {
      const url = new URL('../assets/raptor-' + cue + '.mp3', import.meta.url);
      url.search = new URL(import.meta.url).search;
      this.calls.set(cue, fetch(url).then(res => res.arrayBuffer())
        .then(data => ctx.decodeAudioData(data)).catch(() => null));
    }
    const buffer = await this.calls.get(cue);
    if (!this.volume || ctx.currentTime - start > 0.5) return;
    const dest = this.out(pos, 'equalpower');
    if (!buffer) {
      this.burst({ freq: 340, q: 1.4, len: 0.38, gain: 0.45, sweep: 0.32, dest });
      return;
    }
    const call = ctx.createBufferSource();
    call.buffer = buffer;
    call.playbackRate.value = (0.97 + Math.random() * 0.06) / size;
    call.connect(dest);
    call.start();
  }

  step(pos, surface = 'carpet') {
    if (!this.ensure()) return;
    const hard = surface === 'hard';
    this.burst({ freq: hard ? 900 : 380, q: 0.9, len: hard ? 0.09 : 0.12, gain: hard ? 0.22 : 0.16, dest: this.out(pos) });
  }

  land(pos) {
    if (!this.ensure()) return;
    this.burst({ freq: 260, q: 0.7, len: 0.16, gain: 0.35, dest: this.out(pos) });
  }

  hit(head) {
    if (!this.ensure()) return;
    if (head) {
      this.tone({ freq: 1900, len: 0.35, gain: 0.25, dest: this.master, to: 0.95 });
      this.tone({ freq: 2850, len: 0.25, gain: 0.12, dest: this.master, to: 0.95 });
    } else this.burst({ freq: 1800, q: 6, len: 0.05, gain: 0.35, dest: this.master });
  }

  hurt() {
    if (!this.ensure()) return;
    this.burst({ freq: 300, q: 0.8, len: 0.18, gain: 0.5, dest: this.master, sweep: 0.5 });
  }

  debrisOut(pos) {
    if (this.distance(pos) > 65 || !this.ensure()) return null;
    // Allow four simultaneous contacts, then one per 55 ms during a collapse.
    const now = this.ctx.currentTime;
    if (this.nextDebris > now + 0.165) return null;
    this.nextDebris = Math.max(now, this.nextDebris) + 0.055;
    return this.out(pos, 'equalpower');
  }

  impact(pos, heavy) {
    const dest = this.debrisOut(pos);
    if (!dest) return;
    this.burst({ freq: heavy ? 490 : 700, q: 0.7, len: heavy ? 0.39 : 0.12, gain: heavy ? 0.8 : 0.35, dest });
    this.tone({ freq: heavy ? 128 : 215, len: heavy ? 0.36 : 0.09, gain: heavy ? 0.51 : 0.085, to: 0.35, dest });
    if (!heavy) return;
    this.burst({ freq: 2500, len: 0.28, gain: 0.4, sweep: 0.17, delay: 0.018, dest });
    this.burst({ freq: 970, len: 0.18, gain: 0.29, delay: 0.11, dest });
  }

  fracture(pos, kind) {
    const dest = this.debrisOut(pos);
    if (!dest) return;
    const pitch = 0.85 + Math.random() * 0.3;
    if (kind === 'glass') {
      this.burst({ freq: 4800, q: 0.5, len: 0.33, gain: 0.52, sweep: 0.55, dest });
      for (let i = 0; i < 4; i++) {
        const delay = i * (0.05 + Math.random() * 0.05);
        this.tone({ freq: 2300 + Math.random() * 3800, len: 0.21, gain: 0.09 / (i + 1), to: 0.995, delay, dest });
      }
    } else if (kind === 'metal' || kind === 'tank') {
      this.burst({ freq: 2100, len: 0.39, gain: 0.61, sweep: 0.21, dest });
      const base = (kind === 'tank' ? 195 : 370) * pitch;
      this.tone({ freq: base, len: 0.53, gain: 0.22, to: 0.93, dest });
      this.tone({ freq: base * 2.73, len: 0.39, gain: 0.12, to: 0.98, dest });
      if (kind === 'tank') this.burst({ freq: 4700, len: 1.24, gain: 0.25, attack: 0.09, dest });
    } else if (kind === 'wood') {
      this.burst({ freq: 1200 * pitch, q: 0.5, len: 0.25, gain: 0.73, sweep: 0.18, dest });
      this.burst({ freq: 3700, len: 0.065, gain: 0.41, delay: 0.033, dest });
      this.burst({ freq: 1670, len: 0.135, gain: 0.44, delay: 0.087, dest });
    } else {
      const concrete = kind === 'concrete';
      this.tone({ freq: (concrete ? 105 : 205) * pitch, len: 0.28, gain: 0.29, dest });
      this.burst({ freq: concrete ? 710 : 1750, q: 0.45, len: 0.35, gain: 0.59, sweep: 0.28, dest });
      if (concrete) this.burst({ freq: 1350, len: 0.67, gain: 0.41, sweep: 0.38, delay: 0.088, dest });
    }
  }

  loopBuffer(kind) {
    if (this.loopBuffers.has(kind)) return this.loopBuffers.get(kind);
    const sampleRate = 22050;
    const length = sampleRate * (kind === 'fire' ? 4 : 1);
    const overlap = 256;
    const samples = new Float32Array(length + overlap);
    if (kind === 'fire') fireNoise(samples, sampleRate);
    else engineNoise(samples, sampleRate, ENGINES[kind]);
    // Blend the tail into the start to avoid a click when wrapping.
    for (let i = 0; i < overlap; i++) {
      const mix = i / overlap;
      samples[i] = samples[length + i] * (1 - mix) + samples[i] * mix;
    }
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    buffer.getChannelData(0).set(samples.subarray(0, length));
    this.loopBuffers.set(kind, buffer);
    return buffer;
  }

  engine(id, pos, kind, speed = 0) {
    if (!Object.hasOwn(ENGINES, kind)) kind = 'car';
    if (!Number.isFinite(speed)) speed = 0;
    const { topSpeed, revs } = ENGINES[kind];
    const drive = Math.min(1, Math.abs(speed) / (speed < 0 ? topSpeed * 0.45 : topSpeed));
    this.updateLoop(this.engines, id, pos, kind, 1 + revs * drive, 0.105 + 0.135 * drive);
  }

  burning(id, pos, radius = 3) {
    if (!(radius > 0)) return this.stopBurning(id);
    const size = Math.min(1, radius / 6);
    this.updateLoop(this.fires, id, pos, 'fire', 1.18 - 0.39 * size, 0.095 + 0.21 * size);
  }

  startLoop(voices, id, pos, kind, rate, distance) {
    const now = this.ctx.currentTime;
    // Prefer the nearest four of each type. Hysteresis prevents rapid swaps
    // when two sources hover around the same distance from the listener.
    if (voices.size >= 4) {
      if (now < this.nextSwap) return;
      let farthest;
      for (const candidate of voices.values()) {
        if (!farthest || candidate.distance > farthest.distance) farthest = candidate;
      }
      if (distance >= farthest.distance * 0.8) return;
      this.stopLoop(voices, farthest.id);
      this.nextSwap = now + 0.05;
    }
    const source = this.ctx.createBufferSource();
    source.buffer = this.loopBuffer(kind);
    source.loop = true;
    source.playbackRate.value = rate;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    const panner = this.out(pos, 'equalpower');
    source.connect(gain).connect(panner);
    const voice = { id, kind, source, gain, panner, rate, level: 0, refresh: 0 };
    voices.set(id, voice);
    source.onended = () => {
      if (voices.get(id) === voice) voices.delete(id);
      source.disconnect();
      gain.disconnect();
      panner.disconnect();
    };
    source.start(now, Math.random() * source.buffer.duration);
    return voice;
  }

  updateLoop(voices, id, pos, kind, rate, level) {
    if (!this.ctx && !this.ensure()) return;
    if (this.ctx.state !== 'running') return;
    pos ??= this.listenerPos;
    const distance = this.distance(pos);
    let voice = voices.get(id);
    if (distance > (voice ? 65 : 58)) return this.stopLoop(voices, id);
    if (voice?.kind === kind) {
      movePanner(voice.panner, pos);
    } else {
      if (voice) this.stopLoop(voices, id);
      voice = this.startLoop(voices, id, pos, kind, rate, distance);
      if (!voice) return;
    }
    voice.distance = distance;
    const now = this.ctx.currentTime;
    if (Math.abs(rate - voice.rate) > 0.01) {
      voice.source.playbackRate.setTargetAtTime(rate, now, 0.095);
      voice.rate = rate;
    }
    // Refresh an audio-clock expiry in case an entity disappears without a
    // stop event. Calling stop again replaces the previous scheduled stop.
    if (now >= voice.refresh || Math.abs(level - voice.level) > 0.002) {
      const volume = voice.gain.gain;
      volume.cancelScheduledValues(now);
      volume.setTargetAtTime(level, now, 0.045);
      volume.setTargetAtTime(0, now + 1.8, 0.035);
      voice.source.stop(now + 2);
      voice.refresh = now + 0.5;
      voice.level = level;
    }
  }

  stopLoop(voices, id) {
    const voice = voices.get(id);
    if (!voice) return;
    voices.delete(id);
    const now = this.ctx.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setTargetAtTime(0, now, 0.014);
    voice.source.stop(now + 0.085);
  }

  stopEngine(id) { this.stopLoop(this.engines, id); }
  stopBurning(id) { this.stopLoop(this.fires, id); }

  stopLoops() {
    for (const id of this.engines.keys()) this.stopEngine(id);
    for (const id of this.fires.keys()) this.stopBurning(id);
  }

  whoosh(pos) {
    if (!this.ensure()) return;
    this.burst({ freq: 500, q: 0.8, len: 0.35, gain: 0.3, dest: this.out(pos), sweep: 3 });
  }

  bulletImpact(pos) {
    if (!this.ensure()) return;
    this.burst({ freq: 2500 + Math.random() * 1500, q: 2, len: 0.05, gain: 0.12, dest: this.out(pos) });
  }

  vape(pos) {
    if (!this.ensure()) return;
    this.burst({ freq: 5000, q: 0.5, len: 1.1, gain: 0.18, type: 'highpass', dest: this.out(pos) });
  }

  denied() {
    if (!this.ensure()) return;
    this.tone({ freq: 220, len: 0.18, gain: 0.35, type: 'square', dest: this.master, to: 0.9 });
    this.tone({ freq: 165, len: 0.3, gain: 0.35, type: 'square', dest: this.master, to: 0.9, delay: 0.18 });
  }

  ui() {
    if (!this.ensure()) return;
    this.tone({ freq: 900, len: 0.06, gain: 0.12, dest: this.master, to: 1.2 });
  }
}

export const audio = new Audio();
