// Shared helpers + persisted settings
window.HL = window.HL || {};
(() => {
  const U = (HL.util = {
    clamp: (v, a, b) => Math.min(b, Math.max(a, v)),
    lerp: (a, b, t) => a + (b - a) * t,
    wrapDeg(d) { return ((((d + 180) % 360) + 360) % 360) - 180; },
    angDist(a, b) { return Math.abs(U.wrapDeg(a - b)); },
    deg: (r) => (r * 180) / Math.PI,
    rad: (d) => (d * Math.PI) / 180,
    now: () => performance.now(),
    rgba([r, g, b], a = 1) { return `rgba(${r | 0},${g | 0},${b | 0},${a})`; },
    mix(c1, c2, t) { return [0, 1, 2].map((i) => U.lerp(c1[i], c2[i], t)); },
    // Approximate colour of a white light at a colour temperature (Tanner Helland)
    kelvinToRgb(k) {
      const t = k / 100;
      let r, g, b;
      if (t <= 66) { r = 255; g = 99.47 * Math.log(t) - 161.12; }
      else { r = 329.7 * Math.pow(t - 60, -0.1332); g = 288.12 * Math.pow(t - 60, -0.0755); }
      if (t >= 66) b = 255; else if (t <= 19) b = 0; else b = 138.52 * Math.log(t - 10) - 305.04;
      return [r, g, b].map((v) => U.clamp(v, 0, 255));
    },
    hsv(h, s = 1, v = 1) {
      const f = (n) => { const k = (n + h / 60) % 6; return 255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))); };
      return [f(5), f(3), f(1)];
    },
    rgbHue([r, g, b]) {
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
      if (!d) return 30;
      let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
      return ((h * 60) + 360) % 360;
    },
    hueName(h) {
      const n = [[12, 'Red'], [38, 'Orange'], [52, 'Amber'], [68, 'Yellow'], [95, 'Lime'], [150, 'Green'], [172, 'Teal'], [198, 'Cyan'],
        [222, 'Sky Blue'], [252, 'Blue'], [275, 'Indigo'], [298, 'Violet'], [325, 'Magenta'], [348, 'Pink'], [361, 'Red']];
      return n.find(([lim]) => h < lim)[1];
    },
    esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); },
  });

  HL.THEMES = {
    duro: { name: 'DURO Brand', a: [248, 156, 28], b: [246, 239, 223] },
    ice: { name: 'Ice Cyan', a: [124, 212, 255], b: [185, 162, 255] },
    violet: { name: 'Royal Violet', a: [167, 139, 255], b: [255, 122, 217] },
    emerald: { name: 'Emerald', a: [91, 240, 165], b: [124, 212, 255] },
    gold: { name: 'Solar Gold', a: [255, 200, 90], b: [255, 120, 90] },
    rose: { name: 'Neon Rose', a: [255, 110, 160], b: [190, 120, 255] },
    red: { name: 'Signal Red', a: [255, 84, 84], b: [255, 170, 60] },
  };
  HL.theme = HL.THEMES.duro;
  HL.applyTheme = (key) => {
    const t = (HL.theme = HL.THEMES[key] || HL.THEMES.duro);
    const st = document.documentElement.style;
    st.setProperty('--acc', t.a.join(', '));
    st.setProperty('--acc2', t.b.join(', '));
    st.setProperty('--cyan', `rgb(${t.a.join(',')})`);
  };

  const KEY = 'headlight.settings.v1';
  const DEFAULTS = {
    haUrl: '',
    haToken: '',
    entities: ['switch.restroom_light_switch_1', 'light.light'], // Restroom Light + Wall Light
    bridgeUrl: 'ws://127.0.0.1:8765',
    invYaw: false,
    invPitch: false,
    invRoll: false,
    sensitivity: 1,
    captureDeg: 28,
    brand: 'Smart Home Concept',
    handle: '@yourhandle',
    reelTitle: 'I control my lights\nwith my AirPods',
    sound: true,
    soundVol: 1, // sound effects level, 1 = loudest
    presence: true,
    tilt: true, // tilt & hold = dim / brighten the light you're facing
    lookUp: true, // look up (22°+, held 1.2 s) = colour dial for the Wall Light
    trained: false,
    dwellMs: 250,    // how long you must look at a light before it is selected
    profile: null,   // personal gesture thresholds learned in training
    reach: null,     // comfortable turn range {left, right} in degrees
    theme: 'duro',
    positions: {}, // entity_id -> degrees around you (0 = straight ahead, + = right)
  };

  HL.settings = {
    data: { ...DEFAULTS },
    load() {
      try { this.data = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
      catch { this.data = { ...DEFAULTS }; }
      // Move trained positions from the old demo IDs to the real entity IDs.
      const MOVE = { 'light.restroom_light': 'switch.restroom_light_switch_1', 'light.wall_light': 'light.light' };
      const pos = this.data.positions || {};
      Object.entries(MOVE).forEach(([o, n]) => { if (o in pos) { if (!(n in pos)) pos[n] = pos[o]; delete pos[o]; } });
      if (!this.data.entities || !this.data.entities.length) this.data.entities = [...DEFAULTS.entities];
      if (this.data.lookUpV !== 2) { this.data.lookUp = true; this.data.lookUpV = 2; } // look-up colour change back on (stricter trigger)
      return this.data;
    },
    save() { localStorage.setItem(KEY, JSON.stringify(this.data)); },
  };
})();
