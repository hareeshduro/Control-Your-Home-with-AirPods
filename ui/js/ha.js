// Light hub: one interface over Home Assistant (live) or built-in demo lights.
// Home Assistant is driven through its WebSocket API, so state changes made
// anywhere (HA app, wall switch, automations) show up here instantly.
(() => {
  const U = HL.util;
  const COLOR_MODES = ['hs', 'rgb', 'rgbw', 'rgbww', 'xy'];
  const WARM = [255, 196, 137];

  const SCENES = [
    { name: 'Warm Glow', rgb: [255, 166, 87], k: 2700, bri: 70 },
    { name: 'Arctic', rgb: [150, 210, 255], k: 6000, bri: 90 },
    { name: 'Sunset', rgb: [255, 94, 58], k: 2200, bri: 60 },
    { name: 'Deep Ocean', rgb: [36, 130, 255], k: 5000, bri: 65 },
    { name: 'Neon Orchid', rgb: [196, 64, 255], k: 3500, bri: 80 },
    { name: 'Focus', rgb: [255, 244, 228], k: 4600, bri: 100 },
  ];

  // Your setup: Restroom Light (on/off) + Wall Light (full colour).
  const DEMO = [
    { id: 'switch.restroom_light_switch_1', name: 'Restroom Light', rgb: [255, 236, 210], color: false, dimmable: false },
    { id: 'light.light', name: 'Wall Light', rgb: [248, 156, 28], color: true },
  ];
  // Your real Home Assistant entities keep these display names whatever HA calls them.
  const KNOWN = Object.fromEntries(DEMO.map((d) => [d.id, d]));

  class LightHub {
    constructor() {
      this.lights = new Map();
      this.mode = 'demo';
      this.status = { state: 'demo', detail: 'Built-in demo lights' };
      this.onChange = null;
      this.onStatus = null;
      this.msgId = 1;
      this.pending = new Map();
      this.allStates = [];
    }

    // ---------- configuration -------------------------------------------
    configure({ haUrl, haToken, entities }) {
      this.disconnect();
      this.entities = entities || [];
      this.lights.clear();
      if (haUrl && haToken) {
        this.mode = 'ha';
        this.url = LightHub.normalizeUrl(haUrl);
        this.token = haToken.trim();
        this.connect();
      } else {
        this.mode = 'demo';
        DEMO.forEach((d) => this.lights.set(d.id, {
          id: d.id, name: d.name, on: false, brightness: 80, rgb: d.rgb,
          color: !!d.color, ct: !!d.ct, dimmable: d.dimmable !== false, domain: d.id.split('.')[0], available: true, sceneIdx: -1,
        }));
        this.setStatus('demo', 'Built-in demo lights');
        this.emit();
      }
    }

    disconnect() {
      clearTimeout(this.retryTimer);
      const ws = this.ws; this.ws = null;
      if (ws) ws.close();
      this.pending.forEach((p) => p.rej(new Error('closed')));
      this.pending.clear();
    }

    // "homeassistant.local:8123/lovelace/0" -> "http://homeassistant.local:8123"
    static normalizeUrl(raw) {
      let u = String(raw || '').trim();
      if (!/^[a-z]+:\/\//i.test(u)) u = 'http://' + u;
      try { const x = new URL(u.replace(/^ws/i, 'http')); return x.origin; } catch { return u.replace(/\/+$/, ''); }
    }

    connect() {
      this.authFailed = false;
      this.setStatus('connecting', this.url);
      let ws, opened = false;
      try { ws = new WebSocket(this.url.replace(/^http/i, 'ws') + '/api/websocket'); }
      catch { this.setStatus('error', 'Invalid Home Assistant URL'); return; }
      this.ws = ws;
      ws.onopen = () => { opened = true; };
      ws.onmessage = (ev) => this.handle(JSON.parse(ev.data));
      ws.onerror = () => {};
      ws.onclose = () => {
        if (this.ws !== ws) return;
        if (this.authFailed) return;
        const host = (() => { try { return new URL(this.url).hostname; } catch { return ''; } })();
        if (!opened) this.setStatus('error', host.endsWith('.local')
          ? `Can't reach ${host}. Browsers often can't open .local names: use the IP address instead, e.g. http://192.168.x.x:8123`
          : `Can't reach ${this.url}. Check the address and that Home Assistant is on, retrying…`);
        else this.setStatus('error', 'Disconnected, retrying…');
        this.retryTimer = setTimeout(() => this.connect(), 3000);
      };
    }

    handle(m) {
      switch (m.type) {
        case 'auth_required':
          this.ws.send(JSON.stringify({ type: 'auth', access_token: this.token }));
          break;
        case 'auth_invalid':
          this.authFailed = true;
          this.setStatus('error', 'Token rejected by Home Assistant');
          break;
        case 'auth_ok':
          this.setStatus('connected', 'HA ' + (m.ha_version || ''));
          this.send({ type: 'get_states' }).then((states) => {
            this.allStates = states;
            states.filter((s) => this.tracked(s.entity_id)).forEach((s) => this.upsert(s));
            this.emit();
          });
          this.send({ type: 'subscribe_events', event_type: 'state_changed' });
          break;
        case 'result': {
          const p = this.pending.get(m.id);
          if (p) { this.pending.delete(m.id); m.success ? p.res(m.result) : p.rej(m.error); }
          break;
        }
        case 'event': {
          const d = m.event && m.event.data;
          if (d && d.new_state) {
            const i = this.allStates.findIndex((s) => s.entity_id === d.entity_id);
            if (i >= 0) this.allStates[i] = d.new_state; else this.allStates.push(d.new_state);
            if (this.tracked(d.entity_id)) { this.upsert(d.new_state); this.emit(); }
          }
          break;
        }
      }
    }

    send(msg) {
      return new Promise((res, rej) => {
        if (!this.ws || this.ws.readyState !== 1) return rej(new Error('Home Assistant not connected'));
        const id = this.msgId++;
        this.pending.set(id, { res, rej });
        this.ws.send(JSON.stringify({ id, ...msg }));
      });
    }

    tracked(id) {
      return this.entities.length ? this.entities.includes(id) : id.startsWith('light.');
    }

    // Entities the user can pick from in Settings.
    candidates() {
      return this.allStates
        .filter((s) => /^(light|switch)\./.test(s.entity_id))
        .map((s) => ({ id: s.entity_id, name: (KNOWN[s.entity_id] ? KNOWN[s.entity_id].name + ' · ' : '') + (s.attributes.friendly_name || s.entity_id), state: s.state }))
        .sort((a, b) => a.id.localeCompare(b.id));
    }

    upsert(st) {
      const a = st.attributes || {}, prev = this.lights.get(st.entity_id) || {};
      const domain = st.entity_id.split('.')[0];
      const modes = a.supported_color_modes || [];
      let rgb = prev.rgb || WARM;
      if (a.rgb_color) rgb = a.rgb_color;
      else if (a.color_temp_kelvin) rgb = U.kelvinToRgb(a.color_temp_kelvin);
      const on = st.state === 'on';
      this.lights.set(st.entity_id, {
        id: st.entity_id,
        name: (KNOWN[st.entity_id] && KNOWN[st.entity_id].name) || a.friendly_name || st.entity_id,
        on,
        available: st.state !== 'unavailable',
        brightness: on ? (a.brightness != null ? Math.max(1, Math.round(a.brightness / 2.55)) : 100) : prev.brightness || 80,
        rgb,
        domain,
        dimmable: domain === 'light' && modes.some((md) => md !== 'onoff'),
        // Some integrations omit supported_color_modes; fall back to colour attributes.
        color: modes.some((md) => COLOR_MODES.includes(md)) || (!modes.length && (a.rgb_color != null || a.hs_color != null || a.xy_color != null || !!(KNOWN[st.entity_id] && KNOWN[st.entity_id].color))),
        ct: modes.includes('color_temp'),
        sceneIdx: prev.sceneIdx ?? -1,
      });
    }

    list() {
      const all = [...this.lights.values()];
      if (this.mode === 'ha' && this.entities.length) return this.entities.map((id) => this.lights.get(id)).filter(Boolean);
      return all;
    }

    // ---------- actions ---------------------------------------------------
    service(l, service, data = {}) {
      if (this.mode !== 'ha') return Promise.resolve();
      const domain = l.domain === 'light' ? 'light' : 'homeassistant';
      return this.send({ type: 'call_service', domain, service, target: { entity_id: l.id }, service_data: data })
        .catch((e) => this.onError && this.onError(e));
    }

    // Optimistic local update so the UI reacts instantly; HA events then confirm.
    patch(l, p) { Object.assign(l, p); this.emit(); }

    toggle(id) {
      const l = this.lights.get(id); if (!l) return null;
      const on = !l.on;
      this.patch(l, { on });
      this.service(l, on ? 'turn_on' : 'turn_off', on && l.dimmable ? { transition: 0.4 } : {});
      return on;
    }

    allOff() {
      const lit = this.list().filter((l) => l.on);
      lit.forEach((l) => { this.patch(l, { on: false }); this.service(l, 'turn_off'); });
      return lit.length;
    }

    setBrightness(id, pct) {
      const l = this.lights.get(id); if (!l || !l.dimmable) return;
      pct = Math.round(U.clamp(pct, 1, 100));
      this.patch(l, { on: true, brightness: pct });
      this.service(l, 'turn_on', { brightness_pct: pct, transition: 0.2 });
    }

    nextScene(id) {
      const l = this.lights.get(id); if (!l) return null;
      const idx = (l.sceneIdx + 1) % SCENES.length, sc = SCENES[idx];
      const p = { on: true, sceneIdx: idx };
      const data = { transition: 0.6 };
      if (l.color) { p.rgb = sc.rgb; data.rgb_color = sc.rgb; }
      else if (l.ct) { p.rgb = U.kelvinToRgb(sc.k); data.color_temp_kelvin = sc.k; }
      if (l.dimmable) { p.brightness = sc.bri; data.brightness_pct = sc.bri; }
      this.patch(l, p);
      this.service(l, 'turn_on', l.domain === 'light' ? data : {});
      return sc;
    }

    // Set an exact colour: {rgb:[r,g,b]} for colour bulbs, {k:2700} for white-tunable bulbs.
    setColor(id, { rgb, k }) {
      const l = this.lights.get(id); if (!l || l.domain !== 'light') return;
      const data = { transition: 0.5 };
      if (rgb && l.color) { data.rgb_color = rgb.map((v) => Math.round(v)); this.patch(l, { on: true, rgb }); }
      else if (k && (l.ct || l.color)) { data.color_temp_kelvin = k; this.patch(l, { on: true, rgb: U.kelvinToRgb(k) }); }
      else return;
      this.service(l, 'turn_on', data);
    }

    setStatus(state, detail) { this.status = { state, detail }; this.onStatus && this.onStatus(this.status); }
    emit() { this.onChange && this.onChange(this.list()); }
  }

  HL.LightHub = LightHub;
  HL.SCENES = SCENES;
})();
