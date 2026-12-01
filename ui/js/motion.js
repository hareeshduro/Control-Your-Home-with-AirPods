// Head-pose sources: the AirPods bridge (real) and a simulator (demo / rehearsal).
// Every source produces {yaw, pitch, roll} in degrees:
//   yaw   + = looking right     pitch + = looking up     roll + = right ear to shoulder
(() => {
  const U = HL.util;

  class Bridge {
    constructor(url) {
      this.url = url;
      this.status = { bridge: false, airpods: false, available: false, auth: 'unknown' };
      this.lastSample = -Infinity;
      this.retry = 0;
      this.onSample = null;
      this.onStatus = null;
      this.onPress = null;
      this.connect();
    }
    connect() {
      clearTimeout(this.timer);
      let ws;
      try { ws = new WebSocket(this.url); } catch { return this.schedule(); }
      this.ws = ws;
      ws.onopen = () => { this.retry = 0; this.status.bridge = true; this.emit(); };
      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.status.bridge = false; this.status.airpods = false; this.emit(); this.schedule();
      };
      ws.onmessage = (ev) => {
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        if (m.type === 'motion') {
          this.lastSample = U.now();
          if (!this.status.airpods) { this.status.airpods = true; this.emit(); }
          this.onSample && this.onSample(m);
        } else if (m.type === 'press') {
          this.onPress && this.onPress(m.kind);
        } else if (m.type === 'volume') {
          this.onVolume && this.onVolume(m.steps);
        } else if (m.type === 'battery') {
          this.battery = m; this.onBattery && this.onBattery(m);
        } else if (m.type === 'status') {
          this.status.airpods = !!m.airpods; this.status.available = !!m.available; this.status.auth = m.auth;
          this.status.stem = !!m.stem; this.status.volume = !!m.volume;
          this.emit();
        }
      };
    }
    schedule() { this.timer = setTimeout(() => this.connect(), Math.min(5000, 700 * ++this.retry)); }
    setUrl(url) {
      if (url === this.url) return;
      this.url = url;
      const old = this.ws; this.ws = null; if (old) old.close();
      this.status.bridge = false; this.connect();
    }
    send(cmd) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(cmd)); }
    get live() { return this.status.bridge && U.now() - this.lastSample < 1500; }
    emit() { this.onStatus && this.onStatus({ ...this.status }); }
  }

  // Converts raw CoreMotion radians into recentered UI degrees.
  class Pose {
    constructor() { this.raw = { yaw: 0, pitch: 0, roll: 0 }; this.offset = { yaw: 0, pitch: 0, roll: 0 }; this.needsCenter = true; }
    ingest(m, s) {
      // CoreMotion yaw is + when turning left; flip so + = right.
      this.raw = {
        yaw: -U.deg(m.yaw) * (s.invYaw ? -1 : 1),
        pitch: U.deg(m.pitch) * (s.invPitch ? -1 : 1),
        roll: U.deg(m.roll) * (s.invRoll ? -1 : 1),
      };
      if (this.needsCenter) this.recenter();
      return this.relative();
    }
    relative() {
      return {
        yaw: U.wrapDeg(this.raw.yaw - this.offset.yaw),
        pitch: this.raw.pitch - this.offset.pitch,
        roll: U.wrapDeg(this.raw.roll - this.offset.roll),
      };
    }
    recenter() { this.offset = { ...this.raw }; this.needsCenter = false; }
    // Called when training discovers an axis is mirrored: keeps the current zero point.
    flip(axis) { this.offset[axis] = -this.offset[axis]; this.raw[axis] = -this.raw[axis]; }
  }

  // Simulated head: point with the mouse, keys perform real gesture motions,
  // which then go through the exact same gesture engine as the AirPods data.
  class Simulator {
    constructor() { this.targetYaw = 0; this.yaw = 0; this.roll = 0; this.rollHold = 0; this.scripts = []; }
    play(name) { this.scripts.push({ name, t0: U.now() }); }
    sample(t) {
      this.yaw += U.wrapDeg(this.targetYaw - this.yaw) * 0.14;
      this.roll += (this.rollHold * 26 - this.roll) * 0.12;
      let dy = 0, dp = 0;
      this.scripts = this.scripts.filter((s) => {
        const e = (t - s.t0) / 1000;
        if (s.name === 'nod') { if (e > 0.55) return false; dp += -22 * Math.sin((Math.PI * e) / 0.55); }
        if (s.name === 'shake') { if (e > 0.95) return false; dy += 20 * Math.sin((2 * Math.PI * e) / 0.32) * Math.sin((Math.PI * e) / 0.95); }
        if (s.name === 'lookup') {
          if (e > 1.1) return false; // chin up ~0.6 s, then back down
          const up = U.clamp(e / 0.2, 0, 1), down = U.clamp((1.1 - e) / 0.2, 0, 1);
          dp += 28 * Math.min(up, down);
        }
        return true;
      });
      const breathe = Math.sin(t / 900) * 0.6 + Math.sin(t / 370) * 0.25;
      return { yaw: U.wrapDeg(this.yaw + dy), pitch: dp + breathe, roll: this.roll + breathe * 0.4 };
    }
  }

  HL.motion = { Bridge, Pose, Simulator };
})();
