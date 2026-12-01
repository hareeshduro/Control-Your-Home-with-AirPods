// Gesture engine: turns a stream of head poses into intent.
//   nod        quick dip-and-return of the head       -> toggle the light you're looking at
//   shake      left-right-left "no"                   -> all lights off
//   lookup     flick: chin up, then back down          -> colour dial
//   tilt       ear toward shoulder and hold           -> continuous dim (left) / brighten (right)
(() => {
  const U = HL.util;

  // Default thresholds (degrees, degrees/second). Training replaces these with
  // values measured from your own head movements.
  const DEFAULT_PROFILE = { nodVel: 45, nodDepth: 9, shakeVel: 70, shakeAmp: 14, upT: 20, tiltOn: 14, tiltOff: 9 };

  class GestureEngine {
    constructor() { this.handlers = []; this.p = { ...DEFAULT_PROFILE }; this.reset(); }
    setProfile(p) { this.p = { ...DEFAULT_PROFILE, ...(p || {}) }; }
    reset() {
      this.prev = null; this.vp = 0; this.vy = 0; this.hist = []; this.nod = null; this.swings = [];
      this.lastFire = -1e9; this.lastShake = -1e9; this.up = { state: 'idle', base: null }; this.tiltStart = 0; this.tilting = 0;
      this.info = { lookup: 0, tilt: 0, nod: 0 };
    }
    on(fn) { this.handlers.push(fn); }
    fire(type, extra = {}) {
      this.lastFire = this.t;
      for (const h of this.handlers) h({ type, t: this.t, ...extra });
    }

    update(t, p, sens = 1) {
      this.t = t;
      if (!this.prev || t - this.prev.t > 500) { this.prev = { t, ...p }; return this.info; }
      const dt = Math.max(0.004, (t - this.prev.t) / 1000);
      const k = Math.min(1, dt / 0.05);
      this.vp += ((p.pitch - this.prev.pitch) / dt - this.vp) * k;
      this.vy += (U.wrapDeg(p.yaw - this.prev.yaw) / dt - this.vy) * k;
      this.prev = { t, ...p };
      this.hist.push({ t, pitch: p.pitch, yaw: p.yaw });
      while (this.hist.length && t - this.hist[0].t > 1200) this.hist.shift();

      const cool = t - this.lastFire < 650;
      const sq = Math.sqrt(sens), P = this.p;

      // ---- NOD -----------------------------------------------------------
      if (!this.nod) {
        if (!cool && !this.tilting && this.vp < -P.nodVel / sens) {
          const recent = this.hist.filter((h) => t - h.t < 250);
          this.nod = { t0: t, start: Math.max(...recent.map((h) => h.pitch)), min: p.pitch, yaw0: p.yaw };
        }
        this.info.nod = 0;
      } else {
        const n = this.nod;
        n.min = Math.min(n.min, p.pitch);
        const depth = n.start - n.min;
        this.info.nod = U.clamp(depth / (P.nodDepth / sens), 0, 1);
        if (t - n.t0 > 900 || U.angDist(p.yaw, n.yaw0) > 14) this.nod = null;
        else if (depth > P.nodDepth / sens && p.pitch > n.min + depth * 0.55 && this.vp > -5) {
          this.nod = null;
          this.fire('nod', { depth });
        }
      }

      // ---- SHAKE ---------------------------------------------------------
      if (Math.abs(this.vy) > P.shakeVel / sens) {
        const dir = Math.sign(this.vy), last = this.swings[this.swings.length - 1];
        if (!last || last.dir !== dir) this.swings.push({ t, dir });
      }
      this.swings = this.swings.filter((s) => t - s.t < 1100);
      if (this.swings.length >= 3 && !cool && t - this.lastShake > 1500) {
        const win = this.hist.filter((h) => t - h.t < 1100);
        const base = win[0].yaw;
        const rel = win.map((h) => U.wrapDeg(h.yaw - base));
        if (Math.max(...rel) - Math.min(...rel) > P.shakeAmp / sens) {
          this.swings = []; this.nod = null; this.lastShake = t;
          this.fire('shake');
        }
      }

      // ---- LOOK UP (flick: up, then back down) --------------------------
      // A deliberate gesture, not a pose, so ordinary looking never fires it:
      //  * measured against a slowly-following baseline, so posture drift or a
      //    light mounted high doesn't count as "up"
      //  * the chin must rise at least upT above that baseline WITHOUT turning
      //    (turning toward the Wall Light, then up, is just looking at it)
      //  * stay up 0.25-1.8 s, then come back down within 0.8 s; staying up longer
      //    means you're looking at something, so it's ignored
      // It fires when you come back down.
      const U2 = this.up, upT = Math.max(P.upT * 0.8, 14) / sq, rel = p.pitch - (U2.base ?? p.pitch);
      if (U2.base == null) U2.base = p.pitch;
      const block = () => { U2.state = 'blocked'; this.info.lookup = 0; };
      switch (U2.state) {
        case 'idle':
          U2.base += (p.pitch - U2.base) * Math.min(1, dt / 2.5);
          this.info.lookup = 0;
          if (rel > upT && !this.tilting && !cool && Math.abs(p.roll) < 14 && Math.abs(this.vy) < 40) {
            const past = this.hist.filter((h) => t - h.t < 500);
            const turned = past.length && Math.max(...past.map((h) => U.angDist(h.yaw, p.yaw))) > 10;
            if (turned) { block(); break; }
            Object.assign(U2, { state: 'up', t0: t, yaw0: p.yaw, peak: rel });
          }
          break;
        case 'up':
          U2.peak = Math.max(U2.peak, rel);
          this.info.lookup = U.clamp((t - U2.t0) / 250, 0, 1) * 0.75;
          if (U.angDist(p.yaw, U2.yaw0) > 12 || Math.abs(p.roll) > 16 || this.tilting || t - U2.t0 > 1800) { block(); break; }
          if (rel < upT * 0.8) {
            if (t - U2.t0 < 250) { U2.state = 'idle'; break; } // too brief: a bob, not a look
            Object.assign(U2, { state: 'down', t1: t });
          }
          break;
        case 'down':
          this.info.lookup = 1;
          if (U.angDist(p.yaw, U2.yaw0) > 12 || t - U2.t1 > 800 || rel > upT) { block(); break; }
          if (rel < upT * 0.35) {
            U2.state = 'idle'; this.info.lookup = 0; this.nod = null;
            this.fire('lookup', { height: U2.peak });
          }
          break;
        case 'blocked':
          // Wait until the head settles back near the baseline before it can start again.
          U2.base += (p.pitch - U2.base) * Math.min(1, dt / 1.2);
          if (Math.abs(p.pitch - U2.base) < upT * 0.35) U2.state = 'idle';
          break;
      }

      // ---- TILT & HOLD (dimmer) -----------------------------------------
      const on = P.tiltOn / sq, off = P.tiltOff / sq, ar = Math.abs(p.roll);
      if (!this.tilting) {
        if (ar > on) {
          if (!this.tiltStart) this.tiltStart = t;
          if (t - this.tiltStart > 220) { this.tilting = Math.sign(p.roll); this.nod = null; this.fire('tiltStart', { dir: this.tilting }); }
        } else this.tiltStart = 0;
      } else if (ar < off || Math.sign(p.roll) !== this.tilting) {
        const dir = this.tilting; this.tilting = 0; this.tiltStart = 0;
        this.fire('tiltEnd', { dir });
      }
      this.info.tilt = this.tilting ? this.tilting * U.clamp((ar - off) / 18, 0.2, 1) : 0;
      return this.info;
    }
  }

  HL.GestureEngine = GestureEngine;
  HL.DEFAULT_PROFILE = DEFAULT_PROFILE;
})();
