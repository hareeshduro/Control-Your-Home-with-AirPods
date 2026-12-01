// Canvas renderers: the top-down "Gaze Radar" and the 3D wireframe head.
(() => {
  const U = HL.util;
  const TAU = Math.PI * 2;

  function fitCanvas(cv) {
    const r = cv.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w: r.width, h: r.height };
  }

  // ===================================================================
  // Gaze Radar — you at the centre, your lights placed around you.
  // ===================================================================
  class Radar {
    constructor(cv) { this.cv = cv; this.fx = []; this.disp = new Map(); this.geo = { cx: 0, cy: 0, R: 1 }; }

    burst(id, color, kind = 'ring') { this.fx.push({ id, color, kind, t0: U.now() }); }

    pos(deg) {
      const { cx, cy, R } = this.geo, a = U.rad(deg);
      return { x: cx + Math.sin(a) * R, y: cy - Math.cos(a) * R };
    }

    hit(x, y) {
      for (const [id, d] of this.disp) {
        const p = this.pos(d.angle);
        if (Math.hypot(p.x - x, p.y - y) < 34) return id;
      }
      return null;
    }

    angleAt(x, y) { const { cx, cy } = this.geo; return U.wrapDeg(U.deg(Math.atan2(x - cx, cy - y))); }

    draw(s) {
      const { ctx, w, h } = fitCanvas(this.cv);
      const t = U.now();
      const m = Math.min(w, h), cx = w / 2, cy = h / 2, R = Math.max(60, m / 2 - U.clamp(m * 0.16, 46, 64));
      const lo = R < 170 ? 34 : 44; // label offset scales with the radar
      this.geo = { cx, cy, R };
      ctx.clearRect(0, 0, w, h);

      // Smooth per-light display values
      const seen = new Set();
      for (const l of s.lights) {
        seen.add(l.id);
        const d = this.disp.get(l.id) || { glow: 0, rgb: l.rgb.slice(), angle: l.angle };
        const target = l.on ? l.brightness / 100 : 0;
        d.glow = U.lerp(d.glow, target, 0.12);
        d.rgb = U.mix(d.rgb, l.rgb, 0.1);
        d.angle = U.wrapDeg(d.angle + U.wrapDeg(l.angle - d.angle) * 0.25);
        this.disp.set(l.id, d);
      }
      for (const id of [...this.disp.keys()]) if (!seen.has(id)) this.disp.delete(id);

      // Ambient room glow: the whole stage takes on the colour of the lit lights
      for (const l of s.lights) {
        const d = this.disp.get(l.id); if (d.glow < 0.02) continue;
        const p = this.pos(d.angle);
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, R * 1.5);
        g.addColorStop(0, U.rgba(d.rgb, 0.22 * d.glow));
        g.addColorStop(1, U.rgba(d.rgb, 0));
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      }

      // Rings + ticks
      ctx.lineWidth = 1;
      for (let i = 1; i <= 3; i++) {
        ctx.strokeStyle = U.rgba([246, 239, 223], 0.04 + i * 0.022);
        ctx.beginPath(); ctx.arc(cx, cy, (R * i) / 3, 0, TAU); ctx.stroke();
      }
      for (let a = -180; a < 180; a += 10) {
        const major = a % 45 === 0, r0 = R * (major ? 1.06 : 1.08), r1 = R * 1.12;
        const ra = U.rad(a);
        ctx.strokeStyle = major ? U.rgba(HL.theme.a, 0.6) : 'rgba(246,239,223,0.16)';
        ctx.beginPath();
        ctx.moveTo(cx + Math.sin(ra) * r0, cy - Math.cos(ra) * r0);
        ctx.lineTo(cx + Math.sin(ra) * r1, cy - Math.cos(ra) * r1);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(246,239,223,0.55)';
      ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      (R < 150 ? [] : [['FRONT', 0], ['RIGHT', 90], ['BACK', 180], ['LEFT', -90]]).forEach(([txt, a]) => {
        const p = this.pos(a), k = 1.2;
        ctx.fillText(txt, cx + (p.x - cx) * k, cy + (p.y - cy) * k);
      });

      // Gaze cone
      const ya = U.rad(s.yaw - 90), cap = U.rad(s.capture);
      const cone = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.05);
      cone.addColorStop(0, U.rgba(HL.theme.a, 0.30));
      cone.addColorStop(1, U.rgba(HL.theme.a, 0));
      ctx.fillStyle = cone;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R * 1.05, ya - cap, ya + cap); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = U.rgba(U.mix(HL.theme.a, [255, 255, 255], 0.3), 0.75); ctx.lineWidth = 1.5; ctx.setLineDash([2, 6]);
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(ya) * R * 1.05, cy + Math.sin(ya) * R * 1.05); ctx.stroke();
      ctx.setLineDash([]);

      // Colour dial: a hue ring you sweep with your head
      if (s.dial) {
        const dl = s.dial, span = 180 / 2.2;
        for (let a = -span; a < span; a += 3) {
          const hue = (((dl.baseHue + a * 2.2) % 360) + 360) % 360;
          const a0 = U.rad(dl.startYaw + a - 90), a1 = U.rad(dl.startYaw + a + 3.4 - 90);
          ctx.strokeStyle = U.rgba(U.hsv(hue), 0.9); ctx.lineWidth = 14;
          ctx.beginPath(); ctx.arc(cx, cy, R * 0.62, a0, a1); ctx.stroke();
        }
        const m = U.rad(s.yaw - 90), mx = cx + Math.cos(m) * R * 0.62, my = cy + Math.sin(m) * R * 0.62;
        ctx.fillStyle = U.rgba(U.hsv(dl.hue)); ctx.strokeStyle = '#fffaf0'; ctx.lineWidth = 3;
        ctx.shadowColor = U.rgba(U.hsv(dl.hue)); ctx.shadowBlur = 20;
        ctx.beginPath(); ctx.arc(mx, my, 13, 0, TAU); ctx.fill(); ctx.stroke(); ctx.shadowBlur = 0;
      }

      // Selection zones: how far you have to turn to pick each light (learned in training)
      for (const l of s.lights) {
        const d = this.disp.get(l.id), foc = l.id === s.focusId;
        const a0 = U.rad(d.angle - s.capture - 90), a1 = U.rad(d.angle + s.capture - 90);
        ctx.fillStyle = U.rgba(l.on ? d.rgb : [246, 239, 223], foc ? 0.13 : 0.05);
        ctx.beginPath(); ctx.arc(cx, cy, R * 1.04, a0, a1); ctx.arc(cx, cy, R * 0.74, a1, a0, true); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = U.rgba(foc ? HL.theme.a : [246, 239, 223], foc ? 0.55 : 0.16); ctx.lineWidth = 1; ctx.setLineDash([3, 5]);
        ctx.stroke(); ctx.setLineDash([]);
      }

      // Lights
      for (const l of s.lights) {
        const d = this.disp.get(l.id), p = this.pos(d.angle), focused = l.id === s.focusId;
        const g = d.glow;
        if (g > 0.01) {
          const halo = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 26 + 70 * g);
          halo.addColorStop(0, U.rgba(d.rgb, 0.85 * g));
          halo.addColorStop(0.35, U.rgba(d.rgb, 0.3 * g));
          halo.addColorStop(1, U.rgba(d.rgb, 0));
          ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(p.x, p.y, 26 + 70 * g, 0, TAU); ctx.fill();
        }
        // core
        ctx.fillStyle = g > 0.02 ? U.rgba(U.mix([19, 48, 95], d.rgb, 0.35 + 0.65 * g)) : '#102852';
        ctx.strokeStyle = g > 0.02 ? U.rgba(d.rgb, 0.9) : 'rgba(246,239,223,0.3)';
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(p.x, p.y, 15, 0, TAU); ctx.fill(); ctx.stroke();
        // brightness arc
        if (l.on && l.dimmable) {
          ctx.strokeStyle = U.rgba(d.rgb, 0.95); ctx.lineWidth = 3; ctx.lineCap = 'round';
          ctx.beginPath(); ctx.arc(p.x, p.y, 21, -Math.PI / 2, -Math.PI / 2 + TAU * (l.brightness / 100)); ctx.stroke();
          ctx.lineCap = 'butt';
        }
        // focus reticle
        if (focused) {
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(t / 900);
          ctx.strokeStyle = U.rgba(U.mix(HL.theme.a, [255, 255, 255], 0.6), 0.95); ctx.lineWidth = 1.5;
          for (let i = 0; i < 4; i++) {
            ctx.beginPath(); ctx.arc(0, 0, 29, (i * TAU) / 4 + 0.25, ((i + 1) * TAU) / 4 - 0.25); ctx.stroke();
          }
          ctx.restore();
        }
        if (l.selected) {
          ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.setLineDash([3, 4]); ctx.lineWidth = 1;
          ctx.beginPath(); ctx.arc(p.x, p.y, 36, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
        }
        // label
        const below = p.y > cy - 4;
        ctx.textAlign = 'center';
        ctx.font = `${focused ? 700 : 600} 12px Inter, system-ui, sans-serif`;
        ctx.fillStyle = focused ? '#fffaf0' : 'rgba(246,239,223,0.78)';
        const ly = p.y + (below ? lo : -lo);
        ctx.fillText(l.name, p.x, ly);
        ctx.font = '500 10px "JetBrains Mono", ui-monospace, monospace';
        ctx.fillStyle = l.on ? U.rgba(U.mix(d.rgb, [255, 255, 255], 0.4), 0.9) : 'rgba(163,173,196,0.65)';
        ctx.fillText(!l.available ? 'UNAVAILABLE' : l.on ? (l.dimmable ? `ON · ${l.brightness}%` : 'ON') : 'OFF', p.x, ly + (below ? 14 : -14));
      }

      // Effects (ripples)
      this.fx = this.fx.filter((f) => {
        const e = (t - f.t0) / 900; if (e > 1) return false;
        let p = { x: cx, y: cy };
        if (f.id && this.disp.has(f.id)) p = this.pos(this.disp.get(f.id).angle);
        const ease = 1 - Math.pow(1 - e, 3);
        ctx.lineWidth = 3 * (1 - e);
        if (f.kind === 'rainbow') {
          for (let i = 0; i < 3; i++) {
            ctx.strokeStyle = `hsla(${(t / 4 + i * 120) % 360},100%,65%,${1 - e})`;
            ctx.beginPath(); ctx.arc(p.x, p.y, 18 + ease * (60 + i * 25), 0, TAU); ctx.stroke();
          }
        } else {
          ctx.strokeStyle = U.rgba(f.color, 1 - e);
          ctx.beginPath(); ctx.arc(p.x, p.y, 18 + ease * (f.id ? 80 : R), 0, TAU); ctx.stroke();
        }
        return true;
      });

      // You (top-down head with AirPods)
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(U.rad(s.yaw));
      const hs = 1 + s.pitch / 160;
      ctx.scale(hs, hs);
      const hg = ctx.createRadialGradient(0, -4, 2, 0, 0, 26);
      hg.addColorStop(0, '#1d3c72'); hg.addColorStop(1, '#0a1a38');
      ctx.fillStyle = hg; ctx.strokeStyle = 'rgba(246,239,223,0.8)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.ellipse(0, 0, 20, 23, 0, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.fillStyle = U.rgba(HL.theme.a, 0.95);
      ctx.beginPath(); ctx.moveTo(-6, -21); ctx.lineTo(0, -31); ctx.lineTo(6, -21); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#fffaf0'; ctx.shadowColor = '#fff3d6'; ctx.shadowBlur = 10;
      ctx.beginPath(); ctx.ellipse(-21, 2, 3.5, 6, 0, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(21, 2, 3.5, 6, 0, 0, TAU); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.restore();

      // Look-up hold progress
      if (s.lookup > 0) {
        ctx.strokeStyle = 'rgba(255,214,120,0.95)'; ctx.lineWidth = 4; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.arc(cx, cy, 42, -Math.PI / 2, -Math.PI / 2 + TAU * s.lookup); ctx.stroke(); ctx.lineCap = 'butt';
      }
      // Tilt dimmer indicator
      if (s.tilt) {
        const up = s.tilt > 0;
        ctx.strokeStyle = up ? 'rgba(255,230,140,0.95)' : 'rgba(140,170,255,0.95)';
        ctx.lineWidth = 4; ctx.lineCap = 'round';
        const span = 0.9 * Math.abs(s.tilt), base = up ? 0 : Math.PI;
        ctx.beginPath(); ctx.arc(cx, cy, 48, base - span, base + span); ctx.stroke(); ctx.lineCap = 'butt';
        ctx.fillStyle = ctx.strokeStyle; ctx.font = '700 16px Inter, system-ui'; ctx.textAlign = 'center';
        ctx.fillText(up ? '+' : '−', cx + (up ? 62 : -62), cy + 1);
      }
    }
  }


  // ===================================================================
  // Avatar: studio-lit, Apple-keynote style person that mirrors your head.
  // Soft key light + coloured rim light (from the light you look at), realistic
  // skin shading, detailed eyes, hair texture, and glossy AirPods Pro in the ears.
  // Alive: blinks, breathes, micro head-sway, eyes lead toward the target light.
  // ===================================================================
  const SK = { hi: [240, 201, 166], mid: [208, 152, 114], lo: [158, 104, 72], deep: [110, 68, 46] };
  const HAIR = [20, 14, 11];
  const rg = (ctx, x, y, r0, r1, stops) => { const g = ctx.createRadialGradient(x, y, r0, x, y, r1); stops.forEach(([o, c]) => g.addColorStop(o, c)); return g; };
  const A = (c, a) => U.rgba(c, a);

  class Avatar {
    constructor(cv) {
      this.cv = cv;
      this.logo = new Image(); this.logo.src = 'assets/duro-logo.png';
      const t = U.now();
      this.blinkAt = t + 1500; this.saccAt = t; this.sacc = { x: 0, y: 0 }; this.eye = { x: 0, y: 0 };
      this.mood = { kind: 'idle', t0: 0 }; this.prevYaw = 0; this.yawVel = 0; this.press = null;
      this.rim = [170, 200, 255];
    }
    express(kind) { this.mood = { kind, t0: U.now() }; if (kind === 'happy' || kind === 'no') this.blinkAt = U.now() + 60; }
    tap(side = 1) { this.press = { t0: U.now(), side }; }

    draw(pose, o = {}) {
      const { ctx, w, h } = fitCanvas(this.cv);
      ctx.clearRect(0, 0, w, h);
      const t = U.now();
      const u = Math.min(w / 3.2, h / 4.6);
      const rx = u * 0.72, ry = u * 0.94;

      // micro head-sway keeps the figure alive even when you're perfectly still
      const sway = { y: Math.sin(t / 2300) * 1.2 + Math.sin(t / 970) * 0.4, p: Math.sin(t / 1900) * 0.8, r: Math.sin(t / 2700) * 0.7 };
      const yawR = U.rad(U.clamp(pose.yaw + sway.y, -70, 70)), pitR = U.rad(U.clamp(pose.pitch + sway.p, -35, 35)), rollR = U.rad(U.clamp(pose.roll + sway.r, -35, 35));
      this.yawVel = U.lerp(this.yawVel, pose.yaw - this.prevYaw, 0.3); this.prevYaw = pose.yaw;
      this.rim = U.mix(this.rim, o.rim || [170, 200, 255], 0.06);
      const rim = this.rim;

      // ---- expression
      const age = (t - this.mood.t0) / 1000, k = this.mood.kind, fade = (d) => U.clamp(1 - age / d, 0, 1);
      let smile = 0.3, brow = 0, frown = 0, wow = 0;
      if (k === 'happy') smile = U.lerp(0.3, 1, fade(2.6));
      if (k === 'no') { frown = fade(1.8); smile = 0.3 - 0.35 * frown; }
      if (k === 'wow' || o.dial) { wow = o.dial ? 0.55 : fade(1.6); brow = wow; smile = Math.max(smile, 0.45); }
      brow = Math.max(brow, U.clamp(pose.pitch / 25, 0, 1) * 0.8, o.lookup || 0);

      // ---- blink + saccades; eyes lead toward the target light
      if (t > this.blinkAt + 160) this.blinkAt = t + 2200 + Math.random() * 3400;
      const bp = (t - this.blinkAt) / 160, blink = bp > 0 && bp < 1 ? 1 - Math.abs(2 * bp - 1) : 0;
      if (t > this.saccAt) { this.saccAt = t + 700 + Math.random() * 1700; this.sacc = { x: (Math.random() - 0.5) * 0.4, y: (Math.random() - 0.5) * 0.25 }; }
      const lead = o.focusYaw != null ? U.clamp(U.wrapDeg(o.focusYaw - pose.yaw) / 35, -1, 1) * 0.5 : 0;
      this.eye.x = U.lerp(this.eye.x, U.clamp(this.sacc.x + lead + this.yawVel * 0.1, -1, 1), 0.3);
      this.eye.y = U.lerp(this.eye.y, U.clamp(this.sacc.y - pose.pitch / 60, -1, 1), 0.3);

      const breath = Math.sin(t / 1800) * u * 0.028;
      const cx = w / 2, hx = cx + Math.sin(yawR) * u * 0.07, hy = h * 0.35 - Math.sin(pitR) * u * 0.08 - breath * 0.4;
      const twist = Math.sin(yawR) * u * 0.14;

      // ---- studio backdrop: soft key spot + coloured glow from the light you look at
      ctx.fillStyle = rg(ctx, cx - u * 0.4, hy - u * 0.3, u * 0.2, u * 3.2, [[0, 'rgba(246,239,223,0.10)'], [1, 'rgba(246,239,223,0)']]);
      ctx.fillRect(0, 0, w, h);
      const gc = o.glow || [248, 156, 28], ga = o.glow ? 0.1 + 0.25 * (o.glowAmt || 0) : 0.06;
      ctx.fillStyle = rg(ctx, cx + u * 1.2, hy, u * 0.2, u * 2.8, [[0, A(gc, ga)], [1, A(gc, 0)]]);
      ctx.fillRect(0, 0, w, h);

      // ---- torso: premium navy tee with fabric light, collar rib, rim light
      const sy = hy + ry * 1.6 + breath;
      const L = (x) => cx + x * u + twist;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(L(-2.25), h + 4);
      ctx.lineTo(L(-2.2), sy + 0.8 * u);
      ctx.bezierCurveTo(L(-2.15), sy + 0.05 * u, L(-1.55), sy - 0.14 * u, cx - 0.55 * u + twist * 0.5, sy - 0.17 * u);
      ctx.lineTo(cx + 0.55 * u + twist * 0.5, sy - 0.17 * u);
      ctx.bezierCurveTo(L(1.55), sy - 0.14 * u, L(2.15), sy + 0.05 * u, L(2.2), sy + 0.8 * u);
      ctx.lineTo(L(2.25), h + 4);
      ctx.closePath();
      const tee = ctx.createLinearGradient(L(-2.2), 0, L(2.2), 0);
      tee.addColorStop(0, '#16325f'); tee.addColorStop(0.35, '#1d3f78'); tee.addColorStop(0.7, '#122a52'); tee.addColorStop(1, '#0b1c3c');
      ctx.fillStyle = tee; ctx.fill();
      ctx.clip();
      ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.fillRect(0, sy + 1.4 * u, w, h); // lower falloff
      ctx.globalAlpha = 0.5; ctx.fillStyle = rg(ctx, L(-0.6), sy + 0.5 * u, 0, u * 1.4, [[0, 'rgba(255,255,255,0.10)'], [1, 'rgba(255,255,255,0)']]); ctx.fillRect(0, 0, w, h); ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(0,0,0,0.22)'; ctx.lineWidth = u * 0.025; // soft folds
      for (const [x0, x1] of [[-0.9, -0.6], [0.7, 1.0], [-1.6, -1.3]]) { ctx.beginPath(); ctx.moveTo(L(x0), sy + 0.6 * u); ctx.quadraticCurveTo(L((x0 + x1) / 2 + 0.1), sy + 1.2 * u, L(x1), h); ctx.stroke(); }
      ctx.restore();
      ctx.strokeStyle = A(rim, 0.55); ctx.lineWidth = u * 0.03; ctx.shadowColor = A(rim, 0.8); ctx.shadowBlur = 14; // shoulder rim light
      ctx.beginPath(); ctx.moveTo(cx + 0.7 * u + twist * 0.5, sy - 0.15 * u); ctx.bezierCurveTo(L(1.55), sy - 0.13 * u, L(2.15), sy + 0.05 * u, L(2.2), sy + 0.9 * u); ctx.stroke();
      ctx.shadowBlur = 0;
      if (this.logo.complete && this.logo.naturalWidth) { // embroidered logo
        const lw = u * 0.62, lh = lw * (this.logo.naturalHeight / this.logo.naturalWidth);
        ctx.globalAlpha = 0.92; ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 3; ctx.shadowOffsetY = 1;
        ctx.drawImage(this.logo, cx + 0.45 * u + twist * 0.85, sy + 0.5 * u, lw * (1 - Math.abs(Math.sin(yawR)) * 0.15), lh);
        ctx.globalAlpha = 1; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
      }

      // ---- neck with jaw shadow
      const nx = (hx + cx + twist * 0.5) / 2;
      ctx.beginPath();
      ctx.moveTo(nx - 0.31 * u, hy + ry * 0.45); ctx.lineTo(nx + 0.31 * u, hy + ry * 0.45);
      ctx.quadraticCurveTo(nx + 0.33 * u, sy - 0.22 * u, nx + 0.58 * u, sy - 0.13 * u);
      ctx.lineTo(nx - 0.58 * u, sy - 0.13 * u);
      ctx.quadraticCurveTo(nx - 0.33 * u, sy - 0.22 * u, nx - 0.31 * u, hy + ry * 0.45);
      const ng = ctx.createLinearGradient(nx - 0.4 * u, 0, nx + 0.4 * u, 0);
      ng.addColorStop(0, A(SK.lo)); ng.addColorStop(0.45, A(SK.mid)); ng.addColorStop(1, A(SK.lo));
      ctx.fillStyle = ng; ctx.fill();
      ctx.fillStyle = rg(ctx, nx, hy + ry * 0.75, 0, u * 0.55, [[0, 'rgba(60,30,18,0.55)'], [1, 'rgba(60,30,18,0)']]);
      ctx.fill();
      ctx.strokeStyle = '#24508f'; ctx.lineWidth = u * 0.075; // collar rib
      ctx.beginPath(); ctx.ellipse(nx + twist * 0.2, sy - 0.13 * u, 0.6 * u, 0.14 * u, 0, 0.05, Math.PI - 0.05); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = u * 0.012;
      ctx.beginPath(); ctx.ellipse(nx + twist * 0.2, sy - 0.13 * u + u * 0.02, 0.6 * u, 0.14 * u, 0, 0.1, Math.PI - 0.1); ctx.stroke();

      // ======================= head =======================
      ctx.save();
      ctx.translate(hx, hy);
      ctx.rotate(rollR);
      const P = (phi, th) => {
        const a = phi + yawR, e = th + pitR;
        return { x: rx * Math.cos(e) * Math.sin(a), y: -ry * Math.sin(e), z: Math.cos(e) * Math.cos(a), f: Math.max(0.05, Math.cos(a)) };
      };
      const vis = (z) => U.clamp((z - 0.05) * 4, 0, 1);
      const egg = () => {
        ctx.beginPath();
        ctx.moveTo(-rx, 0);
        ctx.ellipse(0, 0, rx, ry, 0, Math.PI, 0);
        ctx.bezierCurveTo(rx * 1.01, ry * 0.6, rx * 0.8, ry * 1.0, 0, ry * 1.07);
        ctx.bezierCurveTo(-rx * 0.8, ry * 1.0, -rx * 1.01, ry * 0.6, -rx, 0);
        ctx.closePath();
      };

      // back hair
      ctx.fillStyle = A(HAIR);
      ctx.beginPath(); ctx.ellipse(0, -ry * 0.16, rx * 1.09, ry * 1.04, 0, Math.PI * 0.92, Math.PI * 2.08); ctx.fill();

      const ears = [-1, 1].map((s) => { const a = s * Math.PI / 2 + yawR; return { s, x: rx * 1.0 * Math.sin(a), y: -ry * Math.sin(pitR) * 0.9 + ry * 0.06, z: Math.cos(a) }; });
      const drawEar = (e) => {
        const ew = rx * (0.12 + 0.13 * Math.abs(Math.sin(yawR))), eh = ry * 0.29;
        ctx.save(); ctx.translate(e.x, e.y); ctx.rotate(e.s * 0.1);
        ctx.fillStyle = rg(ctx, 0, 0, 0, eh, [[0, A(SK.lo)], [0.7, A(SK.mid)], [1, A(SK.lo)]]);
        ctx.beginPath(); ctx.ellipse(0, 0, ew, eh, 0, 0, TAU); ctx.fill();
        ctx.strokeStyle = A(SK.deep, 0.45); ctx.lineWidth = u * 0.018; // helix fold
        ctx.beginPath(); ctx.ellipse(-e.s * ew * 0.1, -eh * 0.05, ew * 0.6, eh * 0.72, 0, -Math.PI * 0.9, Math.PI * 0.6); ctx.stroke();
        ctx.restore();
        this.drawPod(ctx, e, ew, eh, u, rx, ry, t, o.live);
      };
      ears.filter((e) => e.z < 0).forEach(drawEar);

      // skin: key light upper-left, then form shading
      egg();
      const lx = -rx * 0.35 - Math.sin(yawR) * rx * 0.35;
      ctx.fillStyle = rg(ctx, lx, -ry * 0.42, rx * 0.08, ry * 1.3, [[0, A(SK.hi)], [0.5, A(SK.mid)], [0.85, A(SK.lo)], [1, A(SK.deep)]]);
      ctx.fill();
      ctx.save(); egg(); ctx.clip();
      // turned-away side darkens
      const sd = ctx.createLinearGradient(-rx, 0, rx, 0), sh = Math.min(0.5, Math.abs(Math.sin(yawR)) * 0.6 + 0.1);
      if (yawR >= 0) { sd.addColorStop(0, `rgba(55,28,15,${sh})`); sd.addColorStop(0.45, 'rgba(55,28,15,0)'); sd.addColorStop(1, 'rgba(55,28,15,0)'); }
      else { sd.addColorStop(0, 'rgba(55,28,15,0)'); sd.addColorStop(0.55, 'rgba(55,28,15,0)'); sd.addColorStop(1, `rgba(55,28,15,${sh})`); }
      ctx.fillStyle = sd; ctx.fillRect(-rx * 1.2, -ry * 1.2, rx * 2.4, ry * 2.4);
      // jaw contour + light stubble
      const jaw = P(0, -0.62);
      ctx.fillStyle = rg(ctx, jaw.x, jaw.y + ry * 0.12, rx * 0.25, rx * 1.0, [[0, 'rgba(55,40,38,0.34)'], [0.7, 'rgba(55,40,38,0.12)'], [1, 'rgba(55,40,38,0)']]);
      ctx.fillRect(-rx * 1.2, -ry * 1.2, rx * 2.4, ry * 2.4);
      const lipTop = P(0, -0.33); // moustache-area stubble
      if (lipTop.z > 0) { ctx.fillStyle = rg(ctx, lipTop.x, lipTop.y, 0, rx * 0.3, [[0, 'rgba(55,40,38,0.2)'], [1, 'rgba(55,40,38,0)']]); ctx.fillRect(-rx * 1.2, -ry * 1.2, rx * 2.4, ry * 2.4); }
      // forehead + cheekbone highlights (specular sheen)
      const fh = P(-0.15, 0.45), cb = P(-0.5, -0.05);
      ctx.fillStyle = rg(ctx, fh.x, fh.y, 0, rx * 0.5, [[0, 'rgba(255,236,215,0.22)'], [1, 'rgba(255,236,215,0)']]); ctx.fillRect(-rx * 1.2, -ry * 1.2, rx * 2.4, ry * 2.4);
      if (cb.z > 0) { ctx.fillStyle = rg(ctx, cb.x, cb.y, 0, rx * 0.3, [[0, 'rgba(255,230,205,0.18)'], [1, 'rgba(255,230,205,0)']]); ctx.fillRect(-rx * 1.2, -ry * 1.2, rx * 2.4, ry * 2.4); }
      // rim light along the right edge, tinted by the light you look at
      ctx.restore();
      ctx.save(); egg(); ctx.clip();
      ctx.lineWidth = u * 0.09; ctx.strokeStyle = (() => { const g = ctx.createLinearGradient(-rx, 0, rx, 0); g.addColorStop(0.55, A(rim, 0)); g.addColorStop(1, A(rim, 0.55)); return g; })();
      egg(); ctx.stroke();
      ctx.restore();

      ears.filter((e) => e.z >= 0).forEach(drawEar);

      // ---- eyes
      for (const s of [-1, 1]) {
        const c = P(s * 0.36, 0.12); if (c.z <= 0.05) continue;
        const ew = rx * 0.165 * c.f, eh = ry * 0.072 * (1 + wow * 0.35), open = 1 - blink;
        ctx.globalAlpha = vis(c.z);
        ctx.fillStyle = rg(ctx, c.x, c.y - eh * 0.6, 0, ew * 1.7, [[0, 'rgba(80,42,26,0.28)'], [1, 'rgba(80,42,26,0)']]); // socket
        ctx.beginPath(); ctx.ellipse(c.x, c.y - eh * 0.5, ew * 1.6, eh * 2.2, 0, 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(90,50,32,0.35)'; ctx.lineWidth = u * 0.014; // eyelid crease
        ctx.beginPath(); ctx.moveTo(c.x - ew * 0.95, c.y - eh * 1.2); ctx.quadraticCurveTo(c.x, c.y - eh * (2.7 + brow * 0.6), c.x + ew * 1.0, c.y - eh * 1.1); ctx.stroke();
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(c.x - ew, c.y + eh * 0.1);
        ctx.quadraticCurveTo(c.x - ew * 0.1, c.y - eh * 1.95 * open, c.x + ew, c.y - eh * 0.05);
        ctx.quadraticCurveTo(c.x, c.y + eh * 1.25 * Math.max(open, 0.08), c.x - ew, c.y + eh * 0.1);
        ctx.closePath();
        ctx.fillStyle = rg(ctx, c.x, c.y, ew * 0.2, ew * 1.1, [[0, '#fbf8f3'], [1, '#d9cdc1']]);
        ctx.fill(); ctx.clip();
        const ir = eh * 0.98, sx = Math.max(0.55, c.f);
        const ix = c.x + this.eye.x * ew * 0.45 + Math.sin(yawR) * ew * 0.18, iy = c.y + this.eye.y * eh * 0.35 - eh * 0.12;
        ctx.fillStyle = rg(ctx, ix, iy, ir * 0.15, ir, [[0, '#8a5a31'], [0.55, '#5c3519'], [1, '#2b170a']]);
        ctx.beginPath(); ctx.ellipse(ix, iy, ir * sx, ir, 0, 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(255,215,170,0.14)'; ctx.lineWidth = 1; // iris fibres
        for (let q = 0; q < 16; q++) { const an = (q / 16) * TAU; ctx.beginPath(); ctx.moveTo(ix + Math.cos(an) * ir * 0.45 * sx, iy + Math.sin(an) * ir * 0.45); ctx.lineTo(ix + Math.cos(an) * ir * 0.85 * sx, iy + Math.sin(an) * ir * 0.85); ctx.stroke(); }
        ctx.strokeStyle = '#160b04'; ctx.lineWidth = ir * 0.16; // limbal ring
        ctx.beginPath(); ctx.ellipse(ix, iy, ir * 0.93 * sx, ir * 0.93, 0, 0, TAU); ctx.stroke();
        ctx.fillStyle = '#070403'; ctx.beginPath(); ctx.ellipse(ix, iy, ir * 0.42 * sx, ir * 0.42, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.95)'; ctx.beginPath(); ctx.arc(ix - ir * 0.32, iy - ir * 0.34, ir * 0.2, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.beginPath(); ctx.arc(ix + ir * 0.3, iy + ir * 0.28, ir * 0.08, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(60,32,20,0.3)'; ctx.fillRect(c.x - ew, c.y - eh * 2.2, ew * 2, eh * 1.05); // upper lid shadow
        ctx.restore();
        // lash line + lashes
        ctx.strokeStyle = '#140a05'; ctx.lineWidth = Math.max(1.4, u * 0.02); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(c.x - ew * 1.02, c.y + eh * 0.12);
        ctx.quadraticCurveTo(c.x - ew * 0.1, c.y - eh * 1.98 * Math.max(open, 0.05), c.x + ew * 1.02, c.y - eh * 0.02); ctx.stroke();
        ctx.lineWidth = Math.max(0.8, u * 0.007);
        for (const tq of [0.72, 0.84, 0.94]) { // a few short outer lashes only
          const bx = c.x - ew + (s > 0 ? tq : 1 - tq) * ew * 2, by = c.y - eh * 1.9 * Math.max(open, 0.05) * Math.sin(Math.PI * tq) + eh * 0.05;
          ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + s * ew * 0.1, by - eh * 0.3); ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(120,70,50,0.35)'; ctx.lineWidth = u * 0.012; // lower lid
        ctx.beginPath(); ctx.moveTo(c.x - ew * 0.8, c.y + eh * 0.55); ctx.quadraticCurveTo(c.x, c.y + eh * 1.25, c.x + ew * 0.85, c.y + eh * 0.45); ctx.stroke();
        ctx.lineCap = 'butt'; ctx.globalAlpha = 1;
      }

      // ---- eyebrows: individual hair strokes
      for (const s of [-1, 1]) {
        const c = P(s * 0.36, 0.33 + brow * 0.07); if (c.z <= 0.05) continue;
        const bw = rx * 0.21 * c.f;
        ctx.globalAlpha = vis(c.z);
        const by = (tq) => c.y - Math.sin(Math.PI * Math.min(1, tq * 1.25)) * ry * 0.035 - brow * ry * 0.015 + (1 - tq) * frown * ry * 0.04 + tq * ry * 0.012;
        const bx = (tq) => c.x - s * bw + s * tq * bw * 2;
        // solid brow body, thick at the inner end, tapering outward
        ctx.fillStyle = A(HAIR, 0.78);
        ctx.beginPath();
        for (let q = 0; q <= 12; q++) { const tq = q / 12; ctx.lineTo(bx(tq), by(tq) - ry * (0.022 - tq * 0.012)); }
        for (let q = 12; q >= 0; q--) { const tq = q / 12; ctx.lineTo(bx(tq), by(tq) + ry * (0.02 - tq * 0.012)); }
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = A(HAIR, 0.6); ctx.lineCap = 'round'; ctx.lineWidth = Math.max(0.8, u * 0.008);
        for (let q = 0; q <= 18; q++) { // fine hairs breaking the edge
          const tq = q / 18, x = bx(tq), y = by(tq);
          ctx.beginPath(); ctx.moveTo(x, y + ry * 0.014); ctx.lineTo(x + s * bw * 0.16, y - ry * 0.016); ctx.stroke();
        }
        ctx.lineCap = 'butt'; ctx.globalAlpha = 1;
      }

      // ---- nose
      {
        const top = P(0, 0.14), tip = P(0, -0.17);
        if (tip.z > 0) {
          const push = Math.sin(yawR) * rx * 0.17, tx = tip.x + push, ty = tip.y, side = yawR >= 0 ? -1 : 1;
          ctx.globalAlpha = vis(tip.z); ctx.lineCap = 'round';
          ctx.strokeStyle = 'rgba(95,52,30,0.28)'; ctx.lineWidth = u * 0.05; // side plane shadow
          ctx.beginPath(); ctx.moveTo(top.x + side * rx * 0.07, top.y); ctx.quadraticCurveTo(tx + side * rx * 0.08, (top.y + ty) / 2, tx + side * rx * 0.1, ty - ry * 0.02); ctx.stroke();
          ctx.strokeStyle = 'rgba(255,232,210,0.3)'; ctx.lineWidth = u * 0.03; // bridge highlight
          ctx.beginPath(); ctx.moveTo(top.x - side * rx * 0.01, top.y + ry * 0.02); ctx.quadraticCurveTo(tx - side * rx * 0.02, (top.y + ty) / 2, tx - side * rx * 0.01, ty - ry * 0.05); ctx.stroke();
          ctx.fillStyle = rg(ctx, tx, ty + ry * 0.06, 0, rx * 0.2, [[0, 'rgba(85,45,28,0.3)'], [1, 'rgba(85,45,28,0)']]); // under-nose shadow
          ctx.beginPath(); ctx.ellipse(tx, ty + ry * 0.06, rx * 0.2, ry * 0.05, 0, 0, TAU); ctx.fill();
          ctx.strokeStyle = 'rgba(110,60,38,0.6)'; ctx.lineWidth = u * 0.022; // alar wings
          for (const q of [-1, 1]) { ctx.beginPath(); ctx.moveTo(tx + q * rx * 0.12 * tip.f, ty - ry * 0.035); ctx.quadraticCurveTo(tx + q * rx * 0.165 * tip.f, ty + ry * 0.035, tx + q * rx * 0.06 * tip.f, ty + ry * 0.045); ctx.stroke(); }
          ctx.fillStyle = 'rgba(55,25,15,0.6)'; // nostrils
          for (const q of [-1, 1]) { ctx.beginPath(); ctx.ellipse(tx + q * rx * 0.055 * tip.f, ty + ry * 0.035, rx * 0.032 * tip.f, ry * 0.014, q * 0.3, 0, TAU); ctx.fill(); }
          ctx.fillStyle = 'rgba(255,236,218,0.45)'; ctx.beginPath(); ctx.ellipse(tx - rx * 0.02, ty - ry * 0.035, rx * 0.04, ry * 0.022, 0, 0, TAU); ctx.fill();
          ctx.lineCap = 'butt'; ctx.globalAlpha = 1;
        }
      }

      // ---- mouth: philtrum, two-tone lips, gloss
      {
        const c = P(0, -0.43);
        if (c.z > 0.05) {
          const mw = rx * 0.26 * c.f, sm = smile * ry * 0.06;
          ctx.globalAlpha = vis(c.z);
          ctx.fillStyle = 'rgba(120,70,48,0.18)'; ctx.beginPath(); ctx.ellipse(c.x, c.y - ry * 0.09, rx * 0.05, ry * 0.05, 0, 0, TAU); ctx.fill(); // philtrum
          const cl = [c.x - mw, c.y - sm * 0.4], cr = [c.x + mw, c.y - sm * 0.4], my = c.y + sm * 0.45;
          if (wow > 0.3 && !o.dial) {
            ctx.fillStyle = '#3c150e'; ctx.beginPath(); ctx.ellipse(c.x, c.y + ry * 0.02, mw * 0.38, ry * 0.055 * wow, 0, 0, TAU); ctx.fill();
          } else {
            ctx.fillStyle = '#8c4c3b'; // upper lip with cupid's bow
            ctx.beginPath(); ctx.moveTo(...cl);
            ctx.quadraticCurveTo(c.x - mw * 0.5, c.y - ry * 0.045, c.x - mw * 0.12, c.y - ry * 0.035);
            ctx.quadraticCurveTo(c.x, c.y - ry * 0.02, c.x + mw * 0.12, c.y - ry * 0.035);
            ctx.quadraticCurveTo(c.x + mw * 0.5, c.y - ry * 0.045, ...cr);
            ctx.quadraticCurveTo(c.x, my + ry * 0.005, ...cl); ctx.fill();
            const lg = ctx.createLinearGradient(0, my, 0, my + ry * 0.08); lg.addColorStop(0, '#a65f4a'); lg.addColorStop(1, '#8a4a38');
            ctx.fillStyle = lg; // lower lip
            ctx.beginPath(); ctx.moveTo(...cl); ctx.quadraticCurveTo(c.x, my + ry * 0.005, ...cr); ctx.quadraticCurveTo(c.x, my + ry * 0.085, ...cl); ctx.fill();
            if (smile > 0.6) { // teeth on a big smile
              ctx.fillStyle = `rgba(248,244,236,${(smile - 0.6) * 2})`;
              ctx.beginPath(); ctx.moveTo(cl[0] + mw * 0.25, cl[1] + ry * 0.008); ctx.quadraticCurveTo(c.x, my + ry * 0.03, cr[0] - mw * 0.25, cr[1] + ry * 0.008); ctx.quadraticCurveTo(c.x, my - ry * 0.004, cl[0] + mw * 0.25, cl[1] + ry * 0.008); ctx.fill();
            }
            ctx.strokeStyle = '#4e2017'; ctx.lineWidth = Math.max(1.4, u * 0.018); ctx.lineCap = 'round'; // mouth line
            ctx.beginPath(); ctx.moveTo(...cl); ctx.quadraticCurveTo(c.x, my, ...cr); ctx.stroke();
            ctx.fillStyle = 'rgba(255,225,215,0.35)'; ctx.beginPath(); ctx.ellipse(c.x - mw * 0.15, my + ry * 0.035, mw * 0.28, ry * 0.012, 0, 0, TAU); ctx.fill(); // gloss
            ctx.fillStyle = 'rgba(80,40,28,0.3)'; for (const q of [cl, cr]) { ctx.beginPath(); ctx.arc(q[0], q[1], u * 0.018, 0, TAU); ctx.fill(); } // corners
            ctx.lineCap = 'butt';
          }
          ctx.globalAlpha = 1;
        }
      }

      // ---- hair: textured crop, soft side fade, strands + sheen
      {
        const hg = ctx.createLinearGradient(0, -ry * 1.25, 0, -ry * 0.2);
        hg.addColorStop(0, '#2a1d16'); hg.addColorStop(1, A(HAIR));
        ctx.fillStyle = hg;
        ctx.beginPath();
        ctx.moveTo(-rx * 1.05, -ry * 0.1);
        ctx.ellipse(0, -ry * 0.12, rx * 1.05, ry * 1.08, 0, Math.PI, 0);
        for (let d = 100; d >= -100; d -= 5) {
          const th = 0.5 + 0.05 * Math.cos(U.rad(d * 2.4)) + 0.07 * (d / 100) + 0.02 * Math.sin(U.rad(d * 11));
          const p = P(U.rad(d), th);
          ctx.lineTo(U.clamp(p.x, -rx * 1.05, rx * 1.05), Math.min(p.z > -0.1 ? p.y : -ry * 0.6, -ry * 0.05));
        }
        ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.ellipse(-Math.sin(yawR) * rx * 0.12, -ry * 0.9 - Math.sin(pitR) * ry * 0.1, rx * 0.88, ry * 0.3, -0.12, 0, TAU); ctx.fill(); // volume
        ctx.save(); ctx.beginPath(); ctx.ellipse(-Math.sin(yawR) * rx * 0.12, -ry * 0.8, rx * 1.05, ry * 0.5, 0, 0, TAU); ctx.clip();
        ctx.lineCap = 'round';
        for (let q = 0; q < 26; q++) { // strands
          const ox = -rx * 0.9 + (q / 25) * rx * 1.8 - Math.sin(yawR) * rx * 0.25, oy = -ry * (1.12 - (q % 3) * 0.04);
          ctx.strokeStyle = q % 4 === 0 ? 'rgba(170,130,100,0.22)' : 'rgba(0,0,0,0.25)';
          ctx.lineWidth = u * (q % 4 === 0 ? 0.012 : 0.016);
          ctx.beginPath(); ctx.moveTo(ox, oy); ctx.quadraticCurveTo(ox + rx * 0.18, oy + ry * 0.15, ox + rx * 0.28, oy + ry * 0.42); ctx.stroke();
        }
        ctx.restore();
        ctx.fillStyle = rg(ctx, -rx * 0.3 - Math.sin(yawR) * rx * 0.3, -ry * 0.95, 0, rx * 0.6, [[0, 'rgba(255,235,210,0.16)'], [1, 'rgba(255,235,210,0)']]); // sheen
        ctx.beginPath(); ctx.ellipse(-rx * 0.3 - Math.sin(yawR) * rx * 0.3, -ry * 0.95, rx * 0.6, ry * 0.2, -0.2, 0, TAU); ctx.fill();
        for (const s of [-1, 1]) { // short faded sides
          const tp = P(s * 1.3, 0.32); if (tp.z < -0.2 || tp.z > 0.35) continue; // only near the temple edge
          ctx.fillStyle = rg(ctx, tp.x, tp.y, 0, rx * 0.28, [[0, A(HAIR, 0.55)], [1, A(HAIR, 0)]]);
          ctx.beginPath(); ctx.ellipse(tp.x, tp.y, rx * 0.2, ry * 0.3, 0, 0, TAU); ctx.fill();
        }
        ctx.lineCap = 'butt';
      }
      ctx.restore();
    }

    // Glossy AirPods Pro: bud with speaker mesh, silicone tip, sensor stem, mic tip.
    drawPod(ctx, e, ew, eh, u, rx, ry, t, live) {
      const s = e.s, pr = this.press && this.press.side === s ? U.clamp(1 - (t - this.press.t0) / 700, 0, 1) : 0;
      const bx = e.x - s * ew * 0.18, by = e.y + eh * 0.08;
      const br = rx * 0.12;
      ctx.save();
      if (live) { ctx.shadowColor = U.rgba(HL.theme.a, 0.7); ctx.shadowBlur = 14; }
      // stem (cylinder shading)
      const sl = ry * 0.36, sw = rx * 0.085, ex = bx + s * rx * 0.03, ey = by + sl;
      ctx.save(); ctx.translate(bx, by); ctx.rotate(Math.atan2(ex - bx, ey - by) * -1);
      const sg = ctx.createLinearGradient(-sw, 0, sw, 0);
      sg.addColorStop(0, '#c9ccd3'); sg.addColorStop(0.35, '#ffffff'); sg.addColorStop(0.7, '#eceef1'); sg.addColorStop(1, '#b8bcc4');
      ctx.fillStyle = sg;
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(-sw / 2, 0, sw, sl, sw / 2) : ctx.rect(-sw / 2, 0, sw, sl); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(40,44,52,0.35)'; ctx.fillRect(-sw * 0.12, sl * 0.3, sw * 0.24, sl * 0.28); // force sensor
      ctx.fillStyle = '#8d939c'; ctx.beginPath(); ctx.ellipse(0, sl - sw * 0.25, sw * 0.32, sw * 0.16, 0, 0, TAU); ctx.fill(); // mic tip
      ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fillRect(-sw * 0.25, sl * 0.08, sw * 0.12, sl * 0.8); // specular
      ctx.restore();
      if (live) { ctx.shadowColor = U.rgba(HL.theme.a, 0.7); ctx.shadowBlur = 14; }
      // silicone ear tip (into the ear canal)
      ctx.fillStyle = '#e9ebee'; ctx.beginPath(); ctx.ellipse(bx + s * br * 0.45, by - br * 0.05, br * 0.55, br * 0.5, 0, 0, TAU); ctx.fill();
      // bud head
      ctx.fillStyle = rg(ctx, bx - br * 0.3, by - br * 0.35, br * 0.1, br * 1.2, [[0, '#ffffff'], [0.6, '#eef0f3'], [1, '#c3c7ce']]);
      ctx.beginPath(); ctx.ellipse(bx, by, br, br * 0.88, 0, 0, TAU); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#1e2127'; ctx.beginPath(); ctx.ellipse(bx - s * br * 0.35, by - br * 0.15, br * 0.28, br * 0.2, -s * 0.4, 0, TAU); ctx.fill(); // mesh
      ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.beginPath(); ctx.ellipse(bx - br * 0.35, by - br * 0.45, br * 0.25, br * 0.12, -0.5, 0, TAU); ctx.fill(); // gloss
      ctx.restore();
      if (pr > 0) { // stem press ripple
        ctx.strokeStyle = U.rgba(HL.theme.a, pr); ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(bx + s * rx * 0.02, by + ry * 0.22, rx * (0.12 + (1 - pr) * 0.5), 0, TAU); ctx.stroke();
      }
    }
  }

  HL.render = { Radar, Avatar };
})();
