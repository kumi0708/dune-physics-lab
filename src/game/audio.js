// エンジン、砂を掻く音、風をすべて合成する。
export class Sound {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  start() {
    if (this.ctx) {
      this.ctx.resume();
      return;
    }
    const c = (this.ctx = new AudioContext());
    this.master = c.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(c.destination);
    const noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    this.engine = c.createGain();
    this.engine.gain.value = 0;
    this.filter = c.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.Q.value = 1.2;
    const shape = c.createWaveShaper();
    shape.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh(((i - 128) / 128) * 2.6));
    this.osc = [[1, 'sawtooth', 0.4], [0.5, 'square', 0.3], [0.25, 'sawtooth', 0.34], [2.01, 'triangle', 0.12]].map(([mul, type, g]) => {
      const o = c.createOscillator();
      o.type = type;
      const v = c.createGain();
      v.gain.value = g;
      o.connect(v).connect(shape);
      o.start();
      return { o, mul };
    });
    shape.connect(this.filter).connect(this.engine).connect(this.master);

    const layer = (type, freq, q) => {
      const s = c.createBufferSource();
      s.buffer = noise;
      s.loop = true;
      const f = c.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = c.createGain();
      g.gain.value = 0;
      s.connect(f).connect(g).connect(this.master);
      s.start(0, Math.random());
      return { f, g };
    };
    this.sand = layer('bandpass', 1500, 0.6);
    this.roll = layer('lowpass', 260, 0.7);
    this.wind = layer('bandpass', 420, 0.8);
  }

  toggle() {
    this.muted = !this.muted;
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.5, this.ctx.currentTime, 0.05);
    return this.muted;
  }

  beep(freq = 660, len = 0.12, gain = 0.2) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'triangle';
    o.frequency.value = freq;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + len);
  }

  update(car, wind, active) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const set = (p, v) => p.setTargetAtTime(v, t, 0.04);
    const f = (car.rpm / 60) * 4;
    for (const { o, mul } of this.osc) set(o.frequency, f * mul);
    set(this.filter.frequency, 260 + car.throttle * 1500 + car.rpm * 0.13);
    set(this.engine.gain, active ? 0.1 + car.throttle * 0.17 : 0);
    let slip = 0, contact = 0;
    for (const w of car.wheels) {
      if (!w.contact) continue;
      contact += 0.25;
      slip += Math.min(1, Math.abs(w.slipSpeed) * 0.1 + Math.abs(w.sideSpeed) * 0.13) / 4;
    }
    const v = Math.hypot(...car.vel);
    set(this.sand.g.gain, active ? slip * 0.5 : 0);
    set(this.sand.f.frequency, 900 + slip * 1400);
    set(this.roll.g.gain, active ? contact * Math.min(0.5, v * 0.022) : 0);
    set(this.wind.g.gain, 0.02 + wind * 0.09 + Math.min(0.12, v * 0.003));
    set(this.wind.f.frequency, 380 + Math.sin(t * 0.37) * 120 + v * 9);
  }
}
