// UI sound effects: loud, punchy feedback for every action.
// All tones go through one master bus: boost -> compressor/limiter -> speakers,
// so they're very loud without crackling or clipping.
(() => {
  const BOOST = 9; // how much louder than the original soft tones
  const S = (HL.sound = {
    ctx: null,
    bus: null,
    enabled: true,
    level: 1, // 0..1 master level (Settings → Sound volume)
    ensure() {
      if (!this.ctx) {
        const c = (this.ctx = new (window.AudioContext || window.webkitAudioContext)());
        const comp = c.createDynamicsCompressor();
        comp.threshold.value = -12; comp.knee.value = 6; comp.ratio.value = 20;
        comp.attack.value = 0.002; comp.release.value = 0.12;
        const master = c.createGain(); master.gain.value = 1.4; // make-up gain after the limiter
        this.bus = c.createGain(); this.bus.gain.value = this.level;
        this.bus.connect(comp).connect(master).connect(c.destination);
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
    },
    setLevel(v) { this.level = Math.max(0, Math.min(1, +v || 0)); if (this.bus) this.bus.gain.value = this.level; },
    tone(freq, dur, { type = 'sine', vol = 0.07, delay = 0, to } = {}) {
      if (!this.enabled || !this.ctx) return;
      const c = this.ctx, t = c.currentTime + delay, peak = Math.min(0.95, vol * BOOST);
      // Sine + a quiet octave-up triangle: cuts through laptop speakers and AirPods.
      [[type, 1, 1], ['triangle', 2, 0.35]].forEach(([wave, mult, part]) => {
        const o = c.createOscillator(), g = c.createGain();
        o.type = wave;
        o.frequency.setValueAtTime(freq * mult, t);
        if (to) o.frequency.exponentialRampToValueAtTime(to * mult, t + dur);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(peak * part, t + 0.008);
        g.gain.setValueAtTime(peak * part, t + Math.min(dur * 0.35, 0.06));
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g).connect(this.bus);
        o.start(t);
        o.stop(t + dur + 0.05);
      });
    },
    play(name) {
      switch (name) {
        case 'on': S.tone(520, 0.22, { to: 1040 }); S.tone(1560, 0.3, { delay: 0.08, vol: 0.04 }); break;
        case 'off': S.tone(700, 0.26, { to: 260 }); break;
        case 'focus': S.tone(1800, 0.08, { vol: 0.07, type: 'triangle' }); break;
        case 'shake': S.tone(220, 0.16, { type: 'square', vol: 0.035 }); S.tone(165, 0.22, { type: 'square', vol: 0.035, delay: 0.12 }); break;
        case 'scene': [523, 659, 784, 1046].forEach((f, i) => S.tone(f, 0.26, { delay: i * 0.06, vol: 0.05 })); break;
        case 'tick': S.tone(1200, 0.06, { vol: 0.08, type: 'triangle' }); break;
        case 'pin': S.tone(880, 0.12, { vol: 0.06 }); S.tone(1320, 0.16, { vol: 0.05, delay: 0.07 }); break;
      }
    },
  });
})();
