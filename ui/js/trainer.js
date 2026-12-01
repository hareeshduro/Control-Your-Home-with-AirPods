// Head Training: a short guided session that learns how YOU move before any
// light can be controlled. It measures your neutral pose, how far you turn,
// which way each AirPods axis points, and how strong your nods and shakes are,
// then builds a personal gesture profile.
(() => {
  const U = HL.util;

  const BASE = [
    { key: 'center', icon: '◎', title: 'Look straight ahead', sub: 'Relax and hold still. I\'m learning your neutral position.' },
    { key: 'right', icon: '→', title: 'Turn your head right', sub: 'As far as is comfortable, then hold.' },
    { key: 'left', icon: '←', title: 'Now turn left', sub: 'As far as is comfortable, then hold.' },
    // per-light "look at it" steps are inserted here
    { key: 'up', icon: '↑', title: 'Look up', sub: 'Tip your chin up like you will to change colour, and hold a moment. This also checks the up/down direction.' },
    { key: 'tilt', icon: '⤾', title: 'Tilt your right ear to your shoulder', sub: 'Hold for a moment.' },
    { key: 'nod', icon: '↕', title: 'Nod three times', sub: 'Like saying "yes", at your normal speed.' },
    { key: 'shake', icon: '↔', title: 'Shake your head "no"', sub: 'Once, at your normal speed.' },
  ];
  const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };

  class Trainer {
    // deps: { el, settings, pose, engine, isLive(), onDone(profile), onSkip(), sound }
    constructor(deps) {
      this.d = deps;
      this.active = false;
      this.el = deps.el;
      this.el.querySelector('[data-t="skip"]').onclick = () => this.skip();
      this.el.querySelector('[data-t="restart"]').onclick = () => this.start();
      this.el.querySelector('[data-t="go"]').onclick = () => this.finish();
    }

    start(lights = []) {
      this.active = true;
      this.i = 0;
      // Build the plan: neutral + range, then one "look at it" step per light, then gestures.
      const lightSteps = lights.map((l) => ({ key: 'light', id: l.id, name: l.name, icon: '◉',
        title: `Look at your ${l.name}`, sub: 'Turn toward the real light, then hold still. This sets where it is and how far you turn to pick it.' }));
      const rest = BASE.slice(3).filter((x) => (x.key !== 'up' || this.d.settings.lookUp) && (x.key !== 'tilt' || this.d.settings.tilt));
      this.steps = [...BASE.slice(0, 3), ...lightSteps, ...rest];
      this.el.querySelector('.tr-steps').innerHTML = this.steps.map(() => '<i></i>').join('');
      this.m = { reach: { left: 0, right: 0 }, up: 30, tilt: 0, nods: [], shakes: [], noise: 0, flipped: [], places: {} };
      this.el.classList.add('show');
      this.el.classList.remove('done');
      this.enter();
    }

    enter() {
      const st = this.steps[this.i];
      this.st = { key: st.key, id: st.id, name: st.name, t0: 0, sum: 0, n: 0, hold: 0, prev: null, vp: 0, vy: 0, hist: [], dip: null, swings: [], peak: 0, sign: 0, still: [] };
      const q = (k) => this.el.querySelector(`[data-t="${k}"]`);
      q('step').textContent = `STEP ${this.i + 1} OF ${this.steps.length}`;
      q('icon').textContent = st.icon;
      q('icon').className = 'tr-icon anim-' + st.key;
      q('title').textContent = st.title;
      q('sub').textContent = st.sub;
      q('dots').innerHTML = st.key === 'nod' ? '<i></i><i></i><i></i>' : '';
      this.setProgress(0);
      this.el.querySelectorAll('.tr-steps i').forEach((d, j) => { d.className = j < this.i ? 'ok' : j === this.i ? 'now' : ''; });
    }

    setProgress(v) { this.el.querySelector('[data-t="bar"]').style.width = Math.round(U.clamp(v, 0, 1) * 100) + '%'; }

    next() {
      this.d.sound.play('pin');
      this.i++;
      if (this.i >= this.steps.length) this.showResults(); else this.enter();
    }

    // Hold-a-pose helper: condition must stay true for `ms` milliseconds.
    holdFor(t, ok, ms) {
      if (ok) { if (!this.st.hold) this.st.hold = t; this.setProgress((t - this.st.hold) / ms); return t - this.st.hold >= ms; }
      this.st.hold = 0; this.setProgress(0); return false;
    }

    // If the held pose came out negative, that AirPods axis is mirrored: flip it once.
    checkSign(axis, value, settingKey) {
      if (value > 0 || !this.d.isLive()) return;
      this.d.settings[settingKey] = !this.d.settings[settingKey];
      this.d.pose.flip(axis);
      this.m.flipped.push(axis);
    }

    feed(t, p) {
      if (!this.active || this.i >= this.steps.length) return;
      if (!this.st.t0) this.st.t0 = t;
      const s = this.st;
      if (s.prev && t - s.prev.t < 500) {
        const dt = Math.max(0.004, (t - s.prev.t) / 1000), k = Math.min(1, dt / 0.05);
        s.vp += ((p.pitch - s.prev.pitch) / dt - s.vp) * k;
        s.vy += (U.wrapDeg(p.yaw - s.prev.yaw) / dt - s.vy) * k;
      }
      s.prev = { t, ...p };
      s.hist.push({ t, ...p });
      while (s.hist.length && t - s.hist[0].t > 1500) s.hist.shift();

      switch (s.key) {
        case 'center': {
          const still = Math.abs(s.vp) < 18 && Math.abs(s.vy) < 18;
          if (this.holdFor(t, still, 2000)) {
            if (this.d.isLive()) this.d.pose.recenter();
            this.d.engine.reset();
            this.next();
          }
          break;
        }
        case 'right': {
          // Turn right and hold. Whichever sign the AirPods report is "right" from now on.
          const away = Math.abs(p.yaw) > 18;
          if (away) s.peak = Math.max(s.peak, Math.abs(p.yaw));
          if (this.holdFor(t, away, 600)) { this.checkSign('yaw', p.yaw, 'invYaw'); this.m.reach.right = Math.round(Math.min(90, s.peak)); this.next(); }
          break;
        }
        case 'left': {
          const ok = p.yaw < -18;
          if (ok) s.peak = Math.max(s.peak, -p.yaw);
          if (this.holdFor(t, ok, 600)) { this.m.reach.left = Math.round(Math.min(90, s.peak)); this.next(); }
          break;
        }
        case 'light': {
          // Give the user a moment to turn, then wait until the head settles on the light.
          if (s.startYaw == null) s.startYaw = p.yaw;
          if (U.angDist(p.yaw, s.startYaw) > 8) s.moved = true;
          const ready = s.moved || t - s.t0 > 3000;   // turned toward it, or it's where you already look
          const settled = ready && t - s.t0 > 900 && Math.abs(s.vy) < 12 && Math.abs(s.vp) < 25;
          const clash = Object.entries(this.m.places).find(([, a]) => U.angDist(a, p.yaw) < 10);
          const sub = this.el.querySelector('[data-t="sub"]');
          if (settled && clash) { sub.textContent = 'That spot is already used by another light. Turn toward this one.'; s.hold = 0; this.setProgress(0); break; }
          if (settled) { s.sum += p.yaw; s.n++; } else { s.sum = 0; s.n = 0; }
          if (this.holdFor(t, settled, 1200)) {
            this.m.places[s.id] = Math.round(s.sum / Math.max(1, s.n));
            this.next();
          }
          break;
        }
        case 'up': {
          const away = Math.abs(p.pitch) > 10;
          if (away) s.peak = Math.max(s.peak, Math.abs(p.pitch));
          if (this.holdFor(t, away, 600)) { this.checkSign('pitch', p.pitch, 'invPitch'); this.m.up = s.peak; this.next(); }
          break;
        }
        case 'tilt': {
          const away = Math.abs(p.roll) > 10;
          if (away) s.peak = Math.max(s.peak, Math.abs(p.roll));
          if (this.holdFor(t, away, 500)) { this.checkSign('roll', p.roll, 'invRoll'); this.m.tilt = s.peak; this.next(); }
          break;
        }
        case 'nod': {
          // A nod = a dip of at least 5° that comes back up at least halfway.
          if (!s.dip) {
            const recent = s.hist.filter((h) => t - h.t < 400);
            const high = Math.max(...recent.map((h) => h.pitch));
            if (p.pitch < high - 5) s.dip = { t0: t, start: high, low: p.pitch, v: s.vp };
          } else {
            const d = s.dip;
            d.low = Math.min(d.low, p.pitch); d.v = Math.min(d.v, s.vp);
            const depth = d.start - d.low;
            if (t - d.t0 > 1400) s.dip = null;
            else if (p.pitch > d.low + depth * 0.5 && depth >= 5) {
              this.m.nods.push({ depth, vel: -d.v });
              s.dip = null;
              this.d.sound.play('tick');
              const n = this.m.nods.length;
              this.el.querySelectorAll('[data-t="dots"] i').forEach((dot, j) => dot.classList.toggle('on', j < n));
              this.setProgress(n / 3);
              if (n >= 3) setTimeout(() => this.next(), 350);
            }
          }
          break;
        }
        case 'shake': {
          if (Math.abs(s.vy) > 40) {
            const dir = Math.sign(s.vy), last = s.swings[s.swings.length - 1];
            if (!last || last.dir !== dir) s.swings.push({ t, dir });
            s.peak = Math.max(s.peak, Math.abs(s.vy));
          }
          s.swings = s.swings.filter((w) => t - w.t < 1500);
          this.setProgress(s.swings.length / 3);
          if (s.swings.length >= 3) {
            const base = s.hist[0].yaw, rel = s.hist.map((h) => U.wrapDeg(h.yaw - base));
            const amp = Math.max(...rel) - Math.min(...rel);
            if (amp > 10) { this.m.shakes.push({ vel: s.peak, amp }); this.next(); }
          }
          break;
        }
      }
    }

    // Personal thresholds: a comfortable margin below what you actually did.
    profile() {
      const m = this.m, nd = median(m.nods.map((n) => n.depth)), nv = median(m.nods.map((n) => n.vel));
      const sh = m.shakes[0] || { vel: 140, amp: 28 };
      const tiltOn = m.tilt ? U.clamp(m.tilt * 0.6, 8, 18) : HL.DEFAULT_PROFILE.tiltOn; // step skipped when tilt is off
      return {
        nodDepth: +U.clamp(nd * 0.6, 5, 14).toFixed(1),
        nodVel: +U.clamp(nv * 0.5, 25, 70).toFixed(0),
        shakeVel: +U.clamp(sh.vel * 0.5, 40, 110).toFixed(0),
        shakeAmp: +U.clamp(sh.amp * 0.5, 8, 20).toFixed(1),
        upT: +U.clamp(m.up * 0.65, 10, 25).toFixed(1),
        tiltOn: +tiltOn.toFixed(1),
        tiltOff: +(tiltOn * 0.65).toFixed(1),
      };
    }

    // Selection zone: half the gap between neighbouring lights, so zones never overlap.
    captureZone() {
      const a = Object.values(this.m.places);
      if (a.length < 2) return 28;
      let min = 360;
      for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) min = Math.min(min, U.angDist(a[i], a[j]));
      return Math.round(U.clamp(min / 2 - 2, 10, 35));
    }

    showResults() {
      const m = this.m, p = this.profile(), cap = this.captureZone();
      this.result = { profile: p, reach: { left: m.reach.left || 60, right: m.reach.right || 60 }, places: m.places, capture: cap };
      const nd = median(m.nods.map((n) => n.depth)), sh = m.shakes[0];
      const rows = [
        ['Turn range', `L ${this.result.reach.left}° · R ${this.result.reach.right}°`],
        ['Nod depth', `${nd.toFixed(0)}°`],
        ['Shake speed', sh ? `${sh.vel.toFixed(0)}°/s` : 'default'],
        ...(this.d.settings.lookUp ? [['Look up', `${m.up.toFixed(0)}°`]] : []),
        ...(this.d.settings.tilt ? [['Tilt', `${m.tilt.toFixed(0)}°`]] : []),
        ['Axes', m.flipped.length ? `auto-corrected: ${m.flipped.join(', ')}` : 'all correct'],
      ];
      // One row per light: where it is and how far to turn to select it.
      const lightRows = this.steps.filter((x) => x.key === 'light' && m.places[x.id] != null).map((x) => {
        const a = m.places[x.id], dir = Math.abs(a) < 5 ? 'Straight ahead' : `${a < 0 ? 'Left' : 'Right'} ${Math.abs(a)}°`;
        const from = Math.max(0, Math.abs(a) - cap);
        return [x.name, `${dir} · turn ${from}°–${Math.abs(a) + cap}°`];
      });
      rows.unshift(...lightRows);
      this.el.querySelector('[data-t="results"]').innerHTML = rows.map(([k, v]) => `<div><small>${k}</small><b>${U.esc(v)}</b></div>`).join('');
      this.el.classList.add('done');
      this.el.querySelectorAll('.tr-steps i').forEach((d) => (d.className = 'ok'));
      this.d.sound.play('scene');
    }

    finish() {
      this.active = false;
      this.el.classList.remove('show', 'done');
      this.d.onDone(this.result);
    }

    skip() {
      this.active = false;
      this.el.classList.remove('show', 'done');
      this.d.onSkip();
    }
  }

  HL.Trainer = Trainer;
})();
