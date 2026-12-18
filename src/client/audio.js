// Procedural sound: every effect is synthesised with WebAudio at runtime
// (noise bursts, resonant filters, modal "ring" partials), spatialised with
// an HRTF panner relative to the camera.

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export class Audio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.volume = 0.8;
    this.listener = null;
    this._noise = null;
    this._lastPlay = new Map();
  }

  /** Must be called from a user gesture. */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC({ latencyHint: 'interactive' });
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 10;
    comp.ratio.value = 4;
    comp.attack.value = 0.003;
    comp.release.value = 0.2;
    this.master.connect(comp).connect(ctx.destination);
    // a short concrete-room reverb send
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this._impulse(1.3, 3.2);
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0.22;
    this.reverbSend.connect(this.reverb).connect(this.master);
    // white noise buffer reused by every noisy sound
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this._noise = buf;
    this._roomTone();
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  _impulse(seconds, decay) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // early reflections then a smooth tail
        const er = i < ctx.sampleRate * 0.03 && Math.random() < 0.004 ? 2 : 0;
        d[i] = ((Math.random() * 2 - 1) + er) * Math.pow(1 - t, decay);
      }
    }
    return buf;
  }

  _roomTone() {
    // low HVAC rumble + faint fluorescent hum
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this._noise;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 220;
    const g = ctx.createGain();
    g.gain.value = 0.02;
    src.connect(lp).connect(g).connect(this.master);
    src.start();
    const hum = ctx.createOscillator();
    hum.frequency.value = 120;
    const hg = ctx.createGain();
    hg.gain.value = 0.0025;
    hum.connect(hg).connect(this.master);
    hum.start();
    this.ambient = g;
  }

  /** Update the listener from a THREE camera (position + orientation). */
  setListener(camera) {
    if (!this.ctx) return;
    const l = this.ctx.listener;
    const p = camera.position;
    const e = camera.matrixWorld.elements;
    const fx = -e[8];
    const fy = -e[9];
    const fz = -e[10];
    const ux = e[4];
    const uy = e[5];
    const uz = e[6];
    const t = this.ctx.currentTime;
    if (l.positionX) {
      l.positionX.setTargetAtTime(p.x, t, 0.02);
      l.positionY.setTargetAtTime(p.y, t, 0.02);
      l.positionZ.setTargetAtTime(p.z, t, 0.02);
      l.forwardX.setTargetAtTime(fx, t, 0.02);
      l.forwardY.setTargetAtTime(fy, t, 0.02);
      l.forwardZ.setTargetAtTime(fz, t, 0.02);
      l.upX.setTargetAtTime(ux, t, 0.02);
      l.upY.setTargetAtTime(uy, t, 0.02);
      l.upZ.setTargetAtTime(uz, t, 0.02);
    } else {
      l.setPosition(p.x, p.y, p.z);
      l.setOrientation(fx, fy, fz, ux, uy, uz);
    }
  }

  // ------------------------------------------------------------ plumbing

  _out(pos, gain = 1) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.value = gain;
    if (pos) {
      const p = ctx.createPanner();
      p.panningModel = 'HRTF';
      p.distanceModel = 'inverse';
      p.refDistance = 2.2;
      p.rolloffFactor = 0.9;
      p.maxDistance = 40;
      if (p.positionX) {
        p.positionX.value = pos[0];
        p.positionY.value = pos[1];
        p.positionZ.value = pos[2];
      } else p.setPosition(pos[0], pos[1], pos[2]);
      g.connect(p);
      p.connect(this.master);
      p.connect(this.reverbSend);
    } else {
      g.connect(this.master);
      g.connect(this.reverbSend);
    }
    return g;
  }

  _noiseBurst(dest, { t = 0, dur = 0.1, type = 'bandpass', freq = 1000, q = 1, gain = 1, attack = 0.002, sweep = 0 }) {
    const ctx = this.ctx;
    const at = ctx.currentTime + t;
    const src = ctx.createBufferSource();
    src.buffer = this._noise;
    src.playbackRate.value = 0.9 + Math.random() * 0.2;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, at);
    if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(40, freq * sweep), at + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(gain, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    src.connect(f).connect(g).connect(dest);
    src.start(at, Math.random() * 1.5);
    src.stop(at + dur + 0.05);
  }

  _tone(dest, { t = 0, freq = 440, dur = 0.3, gain = 0.3, type = 'sine', attack = 0.001, bend = 1 }) {
    const ctx = this.ctx;
    const at = ctx.currentTime + t;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, at);
    if (bend !== 1) o.frequency.exponentialRampToValueAtTime(freq * bend, at + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(gain, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g).connect(dest);
    o.start(at);
    o.stop(at + dur + 0.05);
  }

  /** Inharmonic modal ring, e.g. metal or ceramic. */
  _ring(dest, base, ratios, { dur = 0.8, gain = 0.2, decayK = 1 } = {}) {
    ratios.forEach((r, i) => {
      this._tone(dest, {
        freq: base * r * (0.995 + Math.random() * 0.01),
        dur: dur / (1 + i * 0.35 * decayK),
        gain: gain / (1 + i * 0.6),
      });
    });
  }

  _ok(key, minGap = 0.03) {
    if (!this.ctx) return false;
    const now = this.ctx.currentTime;
    const last = this._lastPlay.get(key) || 0;
    if (now - last < minGap) return false;
    this._lastPlay.set(key, now);
    return true;
  }

  // ------------------------------------------------------------ sounds

  /** Object leaves the hand. */
  whoosh(pos, strength = 1) {
    if (!this._ok('whoosh', 0.04)) return;
    const o = this._out(pos, 0.35 * strength);
    this._noiseBurst(o, { dur: 0.28, type: 'bandpass', freq: 500, q: 0.8, gain: 0.6, attack: 0.06, sweep: 3.5 });
  }

  /** Impact of a projectile (material of the projectile) on a surface or head. */
  impact(itemId, surface, pos, speed = 10) {
    if (!this.ctx) return;
    if (!this._ok(`imp:${itemId}:${surface}`, 0.05)) return;
    const v = clamp(speed / 18, 0.15, 1.4);
    const o = this._out(pos, v);
    const onHead = surface === 'head';
    switch (itemId) {
      case 'tomato':
      case 'egg':
      case 'pie':
        // a soft bump that did not burst (bursting plays splat() instead)
        this._noiseBurst(o, { dur: 0.08, type: 'lowpass', freq: 700, gain: 0.6 });
        this._tone(o, { freq: 120, dur: 0.08, gain: 0.3, bend: 0.6 });
        break;
      case 'watermelon':
        this._tone(o, { freq: 75, dur: 0.22, gain: 0.9, bend: 0.6 });
        this._noiseBurst(o, { dur: 0.12, type: 'lowpass', freq: 600, gain: 0.8 });
        break;
      case 'baseball':
        this._noiseBurst(o, { dur: 0.06, type: 'bandpass', freq: 1400, q: 1.2, gain: 0.9 });
        this._tone(o, { freq: 220, dur: 0.08, gain: 0.25, bend: 0.6 });
        break;
      case 'duck':
        this._noiseBurst(o, { dur: 0.05, type: 'bandpass', freq: 900, q: 1, gain: 0.5 });
        if (Math.random() < 0.7) this.squeak(pos, o);
        break;
      case 'basketball':
        this._tone(o, { freq: 95, dur: 0.18, gain: 0.7, bend: 0.75 });
        this._noiseBurst(o, { dur: 0.09, type: 'lowpass', freq: 900, gain: 0.6 });
        this._tone(o, { freq: 620, dur: 0.25, gain: 0.05 });
        break;
      case 'brick':
        this._noiseBurst(o, { dur: 0.16, type: 'lowpass', freq: 1300, gain: 1 });
        this._tone(o, { freq: 70, dur: 0.18, gain: 0.8, bend: 0.6 });
        if (!onHead) this.debris(pos, 0.5);
        break;
      case 'mug':
        this._ring(o, 1900, [1, 2.32, 4.25, 6.63], { dur: 0.35, gain: 0.18 });
        this._noiseBurst(o, { dur: 0.04, type: 'highpass', freq: 2500, gain: 0.5 });
        break;
      case 'wrench':
      case 'pan':
      case 'anvil': {
        const base = itemId === 'wrench' ? 1450 : itemId === 'pan' ? 380 : 260;
        const dur = itemId === 'wrench' ? 0.9 : itemId === 'pan' ? 1.6 : 2.4;
        this._ring(o, base, [1, 2.76, 5.4, 8.93, 13.3], { dur, gain: itemId === 'anvil' ? 0.35 : 0.25 });
        this._noiseBurst(o, { dur: 0.05, type: 'highpass', freq: 3000, gain: 0.6 });
        this._tone(o, { freq: itemId === 'anvil' ? 55 : 90, dur: 0.25, gain: 0.8, bend: 0.5 });
        break;
      }
      case 'bowling':
        this._tone(o, { freq: 62, dur: 0.35, gain: 1, bend: 0.55 });
        this._noiseBurst(o, { dur: 0.12, type: 'lowpass', freq: 700, gain: 0.9 });
        this._ring(o, 820, [1, 2.4], { dur: 0.25, gain: 0.08 });
        break;
      default:
        this._noiseBurst(o, { dur: 0.08, type: 'bandpass', freq: 900, gain: 0.7 });
    }
    if (onHead) this.headThud(null, speed, o);
  }

  /** Muffled body sound of the head itself being struck. */
  headThud(headType, speed, out) {
    if (!this.ctx) return;
    const o = out || this._out(null, 1);
    const v = clamp(speed / 18, 0.2, 1.3);
    this._tone(o, { freq: 140, dur: 0.12, gain: 0.35 * v, bend: 0.7 });
    this._noiseBurst(o, { dur: 0.07, type: 'lowpass', freq: 600, gain: 0.4 * v });
  }

  headSound(headType, pos, speed = 5) {
    // head hits podium/floor
    if (!this._ok(`head:${headType}`, 0.08)) return;
    const v = clamp(speed / 6, 0.1, 1.5);
    const o = this._out(pos, v);
    if (headType === 'metal') {
      this._ring(o, 310, [1, 2.76, 5.4, 8.93], { dur: 1.8, gain: 0.3 });
      this._tone(o, { freq: 80, dur: 0.2, gain: 0.8, bend: 0.5 });
    } else if (headType === 'wood') {
      this._ring(o, 420, [1, 2.9, 4.2], { dur: 0.25, gain: 0.35, decayK: 3 });
      this._noiseBurst(o, { dur: 0.06, type: 'bandpass', freq: 1100, gain: 0.6 });
    } else if (headType === 'gel') {
      this._tone(o, { freq: 90, dur: 0.3, gain: 0.7, bend: 0.7 });
      this._noiseBurst(o, { dur: 0.15, type: 'lowpass', freq: 400, gain: 0.6 });
    } else {
      this._tone(o, { freq: 120, dur: 0.15, gain: 0.5, bend: 0.65 });
      this._noiseBurst(o, { dur: 0.08, type: 'bandpass', freq: 700, q: 0.7, gain: 0.5 });
    }
  }

  splat(kind, pos, speed = 10, out) {
    if (!this.ctx) return;
    const o = out || this._out(pos, clamp(speed / 16, 0.2, 1.2));
    const big = kind === 'watermelon' || kind === 'pie';
    this._noiseBurst(o, { dur: big ? 0.35 : 0.2, type: 'lowpass', freq: big ? 1400 : 2200, gain: 1, sweep: 0.3 });
    this._noiseBurst(o, { t: 0.01, dur: 0.12, type: 'bandpass', freq: 3200, q: 2, gain: 0.25 });
    this._tone(o, { freq: big ? 70 : 110, dur: 0.14, gain: big ? 0.9 : 0.5, bend: 0.5 });
    // wet drips afterwards
    for (let i = 0; i < (big ? 6 : 3); i++)
      this._tone(o, { t: 0.08 + Math.random() * 0.4, freq: 900 + Math.random() * 1400, dur: 0.05, gain: 0.04, bend: 1.8 });
  }

  shatter(pos, speed = 10) {
    const o = this._out(pos, clamp(speed / 14, 0.3, 1.2));
    this._noiseBurst(o, { dur: 0.3, type: 'highpass', freq: 2500, gain: 0.9 });
    for (let i = 0; i < 10; i++) {
      const t = Math.random() * 0.35;
      this._ring(o, 2200 + Math.random() * 3000, [1, 2.3], { dur: 0.12, gain: 0.07 });
      this._noiseBurst(o, { t, dur: 0.03, type: 'bandpass', freq: 4000 + Math.random() * 3000, q: 4, gain: 0.25 });
    }
  }

  squeak(pos, out) {
    if (!this.ctx) return;
    const o = out || this._out(pos, 0.6);
    const ctx = this.ctx;
    const at = ctx.currentTime + 0.01;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 2400;
    f.Q.value = 3;
    osc.frequency.setValueAtTime(1500, at);
    osc.frequency.linearRampToValueAtTime(2300, at + 0.06);
    osc.frequency.linearRampToValueAtTime(1700, at + 0.22);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.3, at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.25);
    osc.connect(f).connect(g).connect(o);
    osc.start(at);
    osc.stop(at + 0.3);
  }

  debris(pos, amount = 1) {
    const o = this._out(pos, 0.3 * amount);
    for (let i = 0; i < 5; i++)
      this._noiseBurst(o, { t: 0.05 + Math.random() * 0.4, dur: 0.03, type: 'bandpass', freq: 2000 + Math.random() * 2000, q: 2, gain: 0.4 });
  }

  /** Something rolling/bouncing on concrete. */
  bounce(itemId, pos, speed) {
    if (!this._ok(`b:${itemId}`, 0.07)) return;
    const v = clamp(speed / 10, 0.05, 1);
    const o = this._out(pos, v * 0.7);
    if (['wrench', 'pan', 'anvil'].includes(itemId)) {
      this._ring(o, itemId === 'wrench' ? 1700 : 500, [1, 2.76, 5.4], { dur: 0.5, gain: 0.15 });
    } else if (itemId === 'basketball') {
      this._tone(o, { freq: 110, dur: 0.15, gain: 0.7, bend: 0.75 });
    } else {
      this._noiseBurst(o, { dur: 0.06, type: 'lowpass', freq: 1200, gain: 0.6 });
    }
  }

  // ------------------------------------------------------------ UI / match

  beep(high = false) {
    if (!this.ctx) return;
    const o = this._out(null, 0.25);
    this._tone(o, { freq: high ? 1320 : 880, dur: high ? 0.5 : 0.18, gain: 0.5, type: 'square' });
  }

  horn() {
    if (!this.ctx) return;
    const o = this._out(null, 0.25);
    for (const f of [220, 277, 330]) this._tone(o, { freq: f, dur: 1.1, gain: 0.25, type: 'sawtooth', attack: 0.02 });
  }

  click() {
    if (!this.ctx) return;
    const o = this._out(null, 0.15);
    this._noiseBurst(o, { dur: 0.025, type: 'bandpass', freq: 3000, q: 2, gain: 0.5 });
  }

  coin() {
    if (!this.ctx) return;
    const o = this._out(null, 0.18);
    this._tone(o, { freq: 1568, dur: 0.12, gain: 0.4, type: 'triangle' });
    this._tone(o, { t: 0.08, freq: 2093, dur: 0.3, gain: 0.4, type: 'triangle' });
  }

  hitConfirm() {
    if (!this.ctx) return;
    const o = this._out(null, 0.12);
    this._tone(o, { freq: 1800, dur: 0.06, gain: 0.35, type: 'triangle' });
  }

  win() {
    if (!this.ctx) return;
    const o = this._out(null, 0.2);
    [523, 659, 784, 1047].forEach((f, i) => this._tone(o, { t: i * 0.11, freq: f, dur: 0.45, gain: 0.35, type: 'triangle' }));
  }

  lose() {
    if (!this.ctx) return;
    const o = this._out(null, 0.2);
    [392, 349, 311, 262].forEach((f, i) => this._tone(o, { t: i * 0.16, freq: f, dur: 0.5, gain: 0.3, type: 'triangle' }));
  }
}

export const audio = new Audio();
