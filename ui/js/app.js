// Control Your Home with AirPods: AirPods pose + stem presses -> gestures -> Home Assistant, drawn as a living avatar + radar.
(() => {
  const U = HL.util;
  const S = HL.settings.load();
  const $ = (id) => document.getElementById(id);
  HL.sound.enabled = S.sound; HL.sound.setLevel(S.soundVol);
  HL.applyTheme(S.theme);

  const hub = new HL.LightHub();
  const bridge = new HL.motion.Bridge(S.bridgeUrl);
  const pose = new HL.motion.Pose();
  const sim = new HL.motion.Simulator();
  const engine = new HL.GestureEngine();
  const radar = new HL.render.Radar($('radar'));
  const avatar = new HL.render.Avatar($('avatar'));
  engine.setProfile(S.profile);
  const dlg = $('settings'), form = $('settingsForm');
  const settingsOpen = () => dlg.open;

  let lights = [], focusId = null, armed = true;
  let cur = { yaw: 0, pitch: 0, roll: 0 }, disp = { yaw: 0, pitch: 0, roll: 0 }, info = { lookup: 0, tilt: 0 };
  let tiltBri = null, lastBriSend = 0, lastFrame = U.now(), lastSrc = null, samples = 0, hz = 0, dragging = null;
  let dial = null;                                  // active colour dial
  let pendingFocus = { id: null, since: 0 };         // look-to-select dwell
  let lastFocus = { id: null, t: 0 };                // light you most recently looked away from
  let pendingTrain = false;
  const presence = { timer: null, snapshot: null }; // AirPods-out auto-off

  // ---------------------------------------------------------------- helpers
  const byId = (id) => lights.find((l) => l.id === id);
  function angleOf(l) {
    if (S.positions[l.id] != null) return S.positions[l.id];
    const i = lights.indexOf(l), n = lights.length;
    if (n === 2) { // keep both lights inside the turn range learned in training
      const r = S.reach || { left: 60, right: 60 };
      return i === 0 ? -Math.min(45, Math.round(r.left * 0.75)) : Math.min(45, Math.round(r.right * 0.75));
    }
    return n <= 1 ? 0 : Math.round(-70 + (140 * i) / (n - 1));
  }
  const dirText = (a) => (Math.abs(a) < 8 ? 'Straight ahead' : `${a < 0 ? 'Left' : 'Right'} ${Math.abs(a)}°`);
  const canColor = (l) => l && l.domain === 'light' && l.color;
  // Colour always reaches a colour light: the one you look at, or else the first colour light (your Wall Light).
  const colorTarget = (l) => (canColor(l) ? l : lights.find(canColor));

  function log(tag, text) {
    const el = $('lastAction');
    el.innerHTML = `<b>${U.esc(tag)}</b>${U.esc(text)}`;
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  }
  let toastTimer;
  function toast(big, small, kind = '', rgb, sticky = false) {
    const el = $('toast');
    el.querySelector('.t-big').textContent = big;
    el.querySelector('.t-small').textContent = small;
    el.className = 'toast ' + kind + (sticky ? ' sticky' : '');
    el.style.setProperty('--tc', rgb ? U.rgba(U.mix(rgb, [255, 255, 255], 0.15)) : '');
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(toastTimer);
    if (!sticky) toastTimer = setTimeout(() => el.classList.remove('show'), 2000);
  }
  const hideToast = () => $('toast').classList.remove('show');

  // ----------------------------------------------------------- light hub
  hub.onChange = (list) => {
    lights = list; renderList(); if (settingsOpen()) renderPicker();
    if (pendingTrain && list.length) { pendingTrain = false; startTraining(); }
  };
  hub.onStatus = (st) => {
    updatePills();
    if (st.state === 'connected') log('HOME ASSISTANT', `Connected (${st.detail})`);
    if (st.state === 'error') log('NOTICE', st.detail);
    $('haState').textContent = st.state === 'demo' ? '' : `${st.state}: ${st.detail}`;
  };
  hub.onError = (e) => {
    const msg = e.message || e.code || 'service call failed';
    toast('HOME ASSISTANT', msg, '', [255, 93, 122]);
    log('NOTICE', 'Home Assistant: ' + msg);
  };

  // ------------------------------------------------------- AirPods bridge
  bridge.onStatus = (st) => { if (!st.airpods) pose.needsCenter = true; updatePills(); };
  bridge.onSample = (m) => {
    samples++;
    cur = pose.ingest(m, S);
    info = engine.update(U.now(), cur, S.sensitivity);
    trainer.feed(U.now(), cur);
  };
  bridge.onPress = (kind) => pressFrom(kind, 'bridge');
  bridge.onVolume = (steps) => homeBrightness(steps, 'VOLUME');
  bridge.onBattery = () => renderCase();
  setInterval(() => { hz = samples; samples = 0; updatePills(); }, 1000);

  // Simulator runs on its own 60 Hz clock so detection never depends on frame rate.
  setInterval(() => {
    if (bridge.live) return;
    const t = U.now();
    cur = sim.sample(t);
    info = engine.update(t, cur, S.sensitivity);
    trainer.feed(t, cur);
  }, 16);

  // ------------------------------------------------------------ actions
  function toggleLight(l, how) {
    const on = hub.toggle(l.id);
    HL.sound.play(on ? 'on' : 'off');
    radar.burst(l.id, l.rgb);
    avatar.express(on ? 'happy' : 'calm');
    toast(how, `${l.name} → ${on ? 'ON' : 'OFF'}`, '', on ? l.rgb : [150, 160, 190]);
    log(how, `${l.name} turned ${on ? 'on' : 'off'}`);
  }
  function allOff(how) {
    const n = hub.allOff();
    HL.sound.play('shake');
    radar.burst(null, [255, 93, 122]);
    avatar.express('no');
    toast(how, n ? `All lights off` : 'Everything is already off', '', [255, 93, 122]);
    log(how, n ? `Turned off ${n} light${n > 1 ? 's' : ''}` : 'Nothing to turn off');
  }
  function nextColour(looked, how) {
    const l = colorTarget(looked);
    if (!l) { toast(how, 'None of your lights can change colour', 'muted'); return; }
    const sc = hub.nextScene(l.id);
    HL.sound.play('scene');
    radar.burst(l.id, null, 'rainbow');
    avatar.express('happy');
    toast(how, `${l.name} → ${sc.name}`, '', sc.rgb);
    log(how, `${l.name} colour: ${sc.name}`);
  }

  // ---- Colour Dial: look up on the Wall Light, then turn your head to sweep the colour wheel
  function startDial(l) {
    const hue = U.rgbHue(l.rgb);
    dial = { id: l.id, startYaw: cur.yaw, baseHue: hue, hue, sentHue: hue, orig: l.rgb.slice(), wasOn: l.on, lastSend: 0, lastMove: U.now() };
    if (!l.on) hub.setColor(l.id, { rgb: l.rgb });
    HL.sound.play('scene');
    avatar.express('wow');
    toast('COLOUR DIAL', 'Turn your head to pick · nod to set · shake to cancel', '', U.hsv(hue), true);
    log('COLOUR DIAL', `${l.name}: turn your head to choose a colour`);
  }
  function updateDial(t) {
    if (!dial) return;
    const h = (((dial.baseHue + U.wrapDeg(cur.yaw - dial.startYaw) * 2.2) % 360) + 360) % 360;
    if (U.angDist(h, dial.hue) > 2) dial.lastMove = t;
    dial.hue = h;
    if (t - dial.lastSend > 200 && U.angDist(h, dial.sentHue) > 3) {
      hub.setColor(dial.id, { rgb: U.hsv(h) });
      dial.lastSend = t; dial.sentHue = h;
    }
    // Left alone for 7 s: keep the colour if you picked one, otherwise it was a false start, so cancel.
    if (t - dial.lastMove > 7000) { if (U.angDist(dial.hue, dial.baseHue) > 8) confirmDial(); else cancelDial(); }
  }
  function confirmDial() {
    const l = byId(dial.id), rgb = U.hsv(dial.hue), name = U.hueName(dial.hue);
    hub.setColor(dial.id, { rgb });
    HL.sound.play('on'); avatar.express('happy'); radar.burst(dial.id, rgb);
    toast('COLOUR SET', `${l ? l.name : 'Light'} → ${name}`, '', rgb);
    log('COLOUR SET', `${l ? l.name : 'Light'} → ${name}`);
    dial = null;
  }
  function cancelDial() {
    const d = dial; dial = null;
    hub.setColor(d.id, { rgb: d.orig });
    const l = byId(d.id); if (l && !d.wasOn && l.on) hub.toggle(d.id);
    HL.sound.play('off'); avatar.express('no');
    toast('CANCELLED', 'Colour restored', 'muted');
    log('COLOUR DIAL', 'Cancelled, colour restored');
  }

  // ---- AirPods stem presses (AirPods Pro force sensor via macOS media controls)
  // A stem press can reach us two ways: through the bridge app, or straight into this
  // Safari page (Media Session) when macOS gives Safari the AirPods buttons.
  // Whichever arrives, handle it once.
  const lastPress = {};
  function pressFrom(kind, src) {
    const t = performance.now(), prev = lastPress[kind];
    if (prev && prev.src !== src && t - prev.t < 600) return;
    lastPress[kind] = { t, src };
    stemPress(kind);
  }

  const stemAudio = (() => {
    // 2 s of inaudible noise (about -90 dB), looped, so Safari counts as "playing".
    const sr = 8000, n = sr * 2, v = new DataView(new ArrayBuffer(44 + n * 2));
    const str = (o, x) => [...x].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round((Math.random() - 0.5) * 2), true);
    const a = new Audio(URL.createObjectURL(new Blob([v.buffer], { type: 'audio/wav' })));
    a.loop = true;
    return a;
  })();
  const stemWanted = () => !bridge.status || bridge.status.stem !== false;
  function keepStemAudio() {
    if (!('mediaSession' in navigator)) return;
    if (!stemWanted()) { stemAudio.pause(); return; }
    if (stemAudio.paused) stemAudio.play().catch(() => {});
    navigator.mediaSession.playbackState = 'playing';
  }
  if ('mediaSession' in navigator) {
    const ms = navigator.mediaSession;
    ms.metadata = new MediaMetadata({ title: 'Control Your Home', artist: 'DURO Automation', artwork: [{ src: 'assets/duro-logo.png', sizes: '512x512', type: 'image/png' }] });
    let lastSingle = 0;
    const single = () => { const t = performance.now(); keepStemAudio(); if (t - lastSingle < 350) return; lastSingle = t; pressFrom('single', 'page'); };
    const on = (action, fn) => { try { ms.setActionHandler(action, fn); } catch {} };
    on('play', single); on('pause', single); on('stop', single);
    on('nexttrack', () => { keepStemAudio(); pressFrom('double', 'page'); });
    on('previoustrack', () => { keepStemAudio(); pressFrom('triple', 'page'); });
    setInterval(keepStemAudio, 4000);
  }

  function stemPress(kind) {
    avatar.tap(1);
    if (trainer.active) { toast('TRAINING', 'Finish training first, then you can control', 'muted'); return; }
    if (!armed) { toast('PAUSED', 'Press Space to go live', 'muted'); return; }
    if (dial) { if (kind === 'single') confirmDial(); else cancelDial(); return; }
    const l = pressTarget();
    if (kind === 'single') { if (l) toggleLight(l, 'PRESS'); else toast('PRESS', 'Turn toward a light first', 'muted'); }
    if (kind === 'double') nextColour(l, 'DOUBLE PRESS');
    if (kind === 'triple') allOff('TRIPLE PRESS');
  }

  // ---- Volume up / down = brightness of the Wall Light
  // (or of whichever dimmable light you are looking at). The Restroom Light is on/off only.
  let hudTimer;
  function homeBrightness(steps, how) {
    if (trainer.active) return;
    if (!armed) { toast('PAUSED', 'Press Space to go live', 'muted'); return; }
    const looked = byId(focusId);
    const l = looked && looked.dimmable && looked.available ? looked : lights.find((x) => x.dimmable && x.available);
    if (!l) { toast(how, 'No dimmable light (Wall Light unavailable)', 'muted'); return; }
    const level = l.on ? l.brightness : 0;
    const next = U.clamp(Math.round((Math.round(level / 6.25) + steps) * 6.25), 0, 100); // 16 even steps, like the volume HUD
    if (next <= 0) { if (l.on) hub.toggle(l.id); }
    else hub.setBrightness(l.id, next);
    HL.sound.play('tick');
    avatar.express(steps > 0 ? 'happy' : 'calm');
    showHud(next, l.name);
    log(how, next ? `${l.name} ${next}%` : `${l.name} off`);
  }
  function showHud(pct, name) {
    const h = $('hud');
    h.querySelector('small').textContent = `${name || 'Wall Light'} brightness`;
    h.querySelector('b').textContent = pct ? pct + '%' : 'Off';
    h.querySelectorAll('.hud-seg i').forEach((s, i) => s.classList.toggle('on', i < Math.round(pct / 6.25)));
    h.classList.add('show');
    clearTimeout(hudTimer);
    hudTimer = setTimeout(() => h.classList.remove('show'), 1400);
  }

  // ---- AirPods Pro case card: live battery + feature switches
  function ring(id, pct) {
    const el = $(id); if (!el) return;
    const v = pct == null ? null : +pct;
    el.style.setProperty('--p', v == null ? 0 : v);
    el.classList.toggle('low', v != null && v <= 20);
    el.querySelector('b').textContent = v == null ? '—' : v + '%';
  }
  function renderCase() {
    const b = bridge.battery || {}, st = bridge.status, live = bridge.live;
    $('podName').textContent = b.name ? b.name.replace(/^.*?’s\s*/, '') : 'AirPods Pro';
    $('podState').textContent = live ? 'In your ears · head tracking live' : st.bridge ? (b.name ? 'Connected · not worn' : 'Waiting for AirPods') : 'Bridge offline (simulator)';
    $('caseCard').classList.toggle('live', live);
    ring('batL', b.left); ring('batR', b.right); ring('batC', b.case);
    const caseLow = b.case != null && b.case <= 20;
    $('caseLed').className = 'led ' + (live ? 'on' : '') + (caseLow ? ' low' : '');
    document.querySelectorAll('.ct').forEach((btn) => {
      const k = btn.dataset.c, on = k === 'presence' ? !!S.presence : !!st[k];
      btn.classList.toggle('on', on);
      btn.disabled = k !== 'presence' && !st.bridge;
    });
  }
  document.querySelectorAll('.ct').forEach((btn) => btn.addEventListener('click', () => {
    const k = btn.dataset.c;
    if (k === 'presence') { S.presence = !S.presence; HL.settings.save(); log('PRESENCE', S.presence ? 'On' : 'Off'); }
    else { const on = !bridge.status[k]; bridge.status[k] = on; bridge.send({ cmd: k, on }); log('AIRPODS', `${btn.textContent.trim()}: ${on ? 'on' : 'off'}`); }
    renderCase();
  }));
  setInterval(renderCase, 1000);

  // ---- Presence: take AirPods out → lights off; put them back → lights restored
  function presenceLost() {
    if (!S.presence) return;
    const lit = lights.filter((l) => l.on).map((l) => l.id);
    if (!lit.length) return;
    toast('AIRPODS OUT', 'Lights off in 10 s unless you put them back', 'muted');
    log('PRESENCE', 'AirPods removed, lights off in 10 s');
    presence.timer = setTimeout(() => {
      presence.timer = null; presence.snapshot = lit;
      lit.forEach((id) => { const l = byId(id); if (l && l.on) hub.toggle(id); });
      HL.sound.play('off');
      toast('AWAY MODE', 'Lights off. See you soon', '', [248, 156, 28]);
      log('PRESENCE', 'Away: lights switched off');
    }, 10000);
  }
  function presenceBack() {
    if (presence.timer) { clearTimeout(presence.timer); presence.timer = null; log('PRESENCE', 'AirPods back, lights stay on'); return; }
    if (!S.presence || !presence.snapshot) return;
    presence.snapshot.forEach((id) => { const l = byId(id); if (l && !l.on) hub.toggle(id); });
    presence.snapshot = null;
    HL.sound.play('on'); avatar.express('happy');
    toast('WELCOME BACK', 'Your lights are back on', '', [91, 240, 165]);
    log('PRESENCE', 'Welcome back: lights restored');
  }

  // ------------------------------------------------------------ head gestures
  engine.on((g) => {
    if (trainer.active) return; // learn first, control after
    if (g.type === 'lookup' && !S.lookUp) return; // look-up gesture switched off in Settings
    if ((g.type === 'tiltStart' || g.type === 'tiltEnd') && !S.tilt) { tiltBri = null; return; } // tilt switched off
    if (!armed) {
      if (['nod', 'shake', 'lookup'].includes(g.type)) toast('PAUSED', 'Press Space to go live', 'muted');
      return;
    }
    if (dial) {
      if (g.type === 'nod' || g.type === 'lookup') confirmDial();
      else if (g.type === 'shake') cancelDial();
      return;
    }
    const l = byId(focusId);
    switch (g.type) {
      case 'nod':
        if (l) toggleLight(l, 'NOD'); else toast('NOD', 'Look at a light first', 'muted');
        break;
      case 'shake':
        allOff('SHAKE');
        break;
      case 'lookup': {
        const c = colorTarget(l);
        if (!c) { toast('LOOK UP', 'None of your lights can change colour', 'muted'); break; }
        startDial(c);
        break;
      }
      case 'tiltStart':
        tiltBri = null;
        if (!l) break;
        if (!l.dimmable) { toast('TILT', `${l.name} isn't dimmable`, 'muted'); break; }
        if (!l.on) { toast('TILT', `${l.name} is off · nod or press to turn it on first`, 'muted'); break; }
        toast('TILT', g.dir > 0 ? `Brightening ${l.name}` : `Dimming ${l.name}`, '', g.dir > 0 ? [255, 214, 120] : [140, 170, 255]);
        break;
      case 'tiltEnd':
        if (l && l.on && tiltBri != null) { hub.setBrightness(l.id, tiltBri); log('TILT', `${l.name} set to ${Math.round(tiltBri)}%`); }
        tiltBri = null;
        break;
    }
  });

  function applyTilt(dt, t) {
    if (!armed || !S.tilt || !info.tilt || dial || trainer.active) return; // nothing is controlled while training
    const l = byId(focusId);
    if (!l || !l.dimmable || !l.on) return; // tilt only adjusts a light that is already on
    if (tiltBri == null) tiltBri = l.brightness;
    tiltBri = U.clamp(tiltBri + info.tilt * 80 * dt, 1, 100);
    if (t - lastBriSend > 180 && Math.round(tiltBri) !== l.brightness) {
      hub.setBrightness(l.id, tiltBri); lastBriSend = t; HL.sound.play('tick');
    }
  }

  // A press is a deliberate action, so be generous about which light it means:
  // the selected light; else the one you are turning onto right now (before the
  // look-to-select pause finishes); else the one you looked away from in the last 2 s; else
  // the nearest light if you are roughly facing it.
  function pressTarget() {
    if (pendingFocus.id && byId(pendingFocus.id)) return byId(pendingFocus.id); // pointing at it right now
    if (byId(focusId)) return byId(focusId);
    if (lastFocus.id && U.now() - lastFocus.t < 2000 && byId(lastFocus.id)) return byId(lastFocus.id);
    let best = null, bd = 1e9;
    for (const x of lights) { if (!x.available) continue; const d = U.angDist(angleOf(x), cur.yaw); if (d < bd) { bd = d; best = x; } }
    return best && bd <= Math.min(60, S.captureDeg * 1.6) ? best : null;
  }

  function updateFocus(yaw) {
    if (dial || tiltBri != null) return; // target is locked while dialing / dimming
    let best = null, bd = 1e9;
    for (const l of lights) {
      if (!l.available) continue;
      const d = U.angDist(angleOf(l), yaw);
      if (d < bd) { bd = d; best = l; }
    }
    let next = best && bd <= S.captureDeg ? best.id : null;
    const curL = byId(focusId);
    if (curL && next !== focusId) {
      const dc = U.angDist(angleOf(curL), yaw);
      if (dc <= S.captureDeg + 4 && dc - bd < 6) next = focusId;
    }
    // Look-to-select: the new target must hold for S.dwellMs so glancing past a light doesn't pick it.
    const now = U.now();
    if (next !== focusId) {
      if (pendingFocus.id !== next) pendingFocus = { id: next, since: now };
      if (now - pendingFocus.since >= (next ? S.dwellMs : 120)) {
        if (focusId && !next) lastFocus = { id: focusId, t: now }; // remember what you just looked away from
        focusId = next; if (next) HL.sound.play('focus'); markFocus();
      }
    } else pendingFocus = { id: null, since: 0 };
  }

  // ------------------------------------------------------------- UI
  function markFocus() {
    document.querySelectorAll('.lcard').forEach((c) => c.classList.toggle('focused', c.dataset.id === focusId));
    const l = byId(focusId), fl = $('focusLabel');
    fl.classList.toggle('none', !l);
    fl.querySelector('span').textContent = l ? l.name : 'Nothing';
    fl.querySelector('span').style.color = l && l.on ? U.rgba(U.mix(l.rgb, [255, 255, 255], 0.35)) : '';
  }

  const hex = (rgb) => '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  function swatches(l) {
    if (!canColor(l)) return '';
    const cols = HL.SCENES.map((sc) => `<button class="sw" data-act="color" data-rgb="${sc.rgb.join(',')}" title="${sc.name}" style="background:${U.rgba(sc.rgb)};color:${U.rgba(sc.rgb)}"></button>`).join('');
    return `<div class="swatches">${cols}<label class="sw sw-custom" title="Pick any colour"><input type="color" data-act="custom" value="${hex(l.rgb)}" /></label></div>`;
  }

  function renderList() {
    const ae = document.activeElement;
    if (ae && ae.closest && ae.closest('#lightList') && ae.tagName === 'INPUT') return; // don't break a drag
    $('lightList').innerHTML = lights.map((l) => {
      const a = angleOf(l);
      const state = !l.available ? 'Unavailable' : l.on ? (l.dimmable ? `On · ${l.brightness}%` : 'On') : 'Off';
      const kind = canColor(l) ? 'Colour light' : l.dimmable ? 'Dimmable' : 'On / off';
      return `
      <article class="lcard ${l.on ? 'on' : 'off'}" data-id="${U.esc(l.id)}" style="--c:${l.rgb.map((v) => v | 0).join(',')}">
        <div class="lc-top">
          <div class="bulb"></div>
          <div class="lc-name"><h4>${U.esc(l.name)}</h4><span class="lc-state">${state}</span></div>
          <button class="tgl" data-act="toggle" aria-label="Toggle ${U.esc(l.name)}"></button>
        </div>
        <div class="lc-meta">
          <span class="tag">📍 ${dirText(a)} · zone ±${S.captureDeg}°</span><span class="tag">${kind}</span>
          <button class="mini" data-act="pin" title="Turn your head toward the real light, then click">Pin to my gaze</button>
        </div>
        ${l.dimmable ? `<input class="bri" type="range" min="1" max="100" value="${l.brightness}" data-act="bri" aria-label="Brightness" />` : ''}
        ${swatches(l)}
        ${canColor(l) && hub.mode === 'demo' ? '<p class="lc-note">Demo mode: colour changes here only. Connect Home Assistant (⚙) to change your real light.</p>' : ''}
      </article>`;
    }).join('') || '<p class="muted">No lights yet. Open Settings to connect Home Assistant.</p>';
    markFocus();
  }

  const list = $('lightList');
  list.addEventListener('click', (e) => {
    const card = e.target.closest('.lcard'); if (!card) return;
    const id = card.dataset.id, l = byId(id);
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'toggle') return toggleLight(l, 'TAP');
    if (act === 'pin') return pin(id);
    if (act === 'color') {
      const rgb = e.target.closest('[data-act]').dataset.rgb.split(',').map(Number);
      hub.setColor(id, { rgb }); HL.sound.play('scene'); radar.burst(id, rgb); avatar.express('happy');
      log('COLOUR', `${l.name} → ${e.target.title}`);
    }
  });
  let lastInput = 0;
  list.addEventListener('input', (e) => {
    const act = e.target.dataset.act, id = e.target.closest('.lcard')?.dataset.id;
    const t = U.now(); if (t - lastInput < 150) return; lastInput = t;
    if (act === 'custom') hub.setColor(id, { rgb: [1, 3, 5].map((i) => parseInt(e.target.value.slice(i, i + 2), 16)) });
    if (act === 'bri') hub.setBrightness(id, +e.target.value);
  });
  list.addEventListener('change', (e) => {
    const act = e.target.dataset.act, id = e.target.closest('.lcard')?.dataset.id, l = byId(id);
    if (act === 'custom') { hub.setColor(id, { rgb: [1, 3, 5].map((i) => parseInt(e.target.value.slice(i, i + 2), 16)) }); log('COLOUR', `${l.name} → ${e.target.value.toUpperCase()}`); }
    if (act === 'bri') { hub.setBrightness(id, +e.target.value); log('BRIGHTNESS', `${l.name} → ${e.target.value}%`); }
    e.target.blur(); renderList();
  });

  function updatePills() {
    const live = bridge.live, st = bridge.status, pp = $('pillPods');
    let cls = 'demo', txt = 'Simulator';
    if (live) { cls = 'ok'; txt = 'Live'; }
    else if (st.bridge && st.auth === 'denied') { cls = 'bad'; txt = 'Motion access denied'; }
    else if (st.bridge) { cls = 'warn'; txt = 'Put AirPods in'; }
    pp.className = 'pill ' + cls; pp.querySelector('em').textContent = txt;
    const hp = $('pillHA'), hs = hub.status;
    const map = { demo: ['demo', 'Demo lights'], connecting: ['warn', 'Connecting…'], connected: ['ok', 'Connected'], error: ['bad', hs.detail] };
    const [c2, t2] = map[hs.state] || ['demo', hs.state];
    hp.className = 'pill ' + c2; hp.querySelector('em').textContent = t2;
    const src = $('srcLabel');
    src.textContent = live ? 'AIRPODS LIVE' : 'SIMULATOR';
    src.classList.toggle('live', live);
    $('hint').innerHTML = live ? '' :
      'Simulator: mouse here = look · <kbd>N</kbd> nod · hold <kbd>Q</kbd>/<kbd>E</kbd> tilt · <kbd>U</kbd> up · <kbd>S</kbd> shake · <kbd>1</kbd><kbd>2</kbd><kbd>3</kbd> stem · <kbd>−</kbd><kbd>+</kbd> volume';
  }
  function updatePresenceChip() { renderCase(); $('chipLookup').hidden = !S.lookUp; $('chipTilt').hidden = !S.tilt; }
  function poseText(p) {
    if (dial) return `Choosing colour: ${U.hueName(dial.hue)}`;
    if (info.tilt && S.tilt) return info.tilt > 0 ? 'Tilting right: brighter' : 'Tilting left: dimmer';
    if (p.pitch > 14) return 'Looking up';
    if (p.pitch < -14) return 'Looking down';
    if (Math.abs(p.yaw) < 10) return 'Facing forward';
    return `Looking ${p.yaw < 0 ? 'left' : 'right'} ${Math.abs(Math.round(p.yaw))}°`;
  }

  function setArmed(v) {
    armed = v;
    const b = $('btnArm');
    b.textContent = armed ? '● LIVE' : '❚❚ PAUSED';
    b.className = 'btn ' + (armed ? 'live' : 'paused');
    document.body.classList.toggle('is-paused', !armed);
    if (!armed) { tiltBri = null; if (dial) cancelDial(); }
  }
  function recenter() {
    if (bridge.live) pose.recenter(); else sim.targetYaw = 0;
    engine.reset();
    log('RECENTER', 'Straight ahead is now 0°');
    toast('RECENTER', 'Straight ahead = 0°', 'muted');
  }
  function pin(id) {
    const l = byId(id); if (!l) return;
    S.positions[id] = Math.round(cur.yaw);
    HL.settings.save(); HL.sound.play('pin'); radar.burst(id, [248, 156, 28]);
    toast('PINNED', `${l.name} @ ${dirText(S.positions[id])}`, '', [248, 156, 28]);
    log('PIN', `${l.name} pinned ${dirText(S.positions[id])}`);
    renderList();
  }
  function applyBrand() {
    $('reelBrand').textContent = S.brand;
    $('reelHandle').textContent = S.handle;
    $('reelTitle').textContent = S.reelTitle;
  }

  // ------------------------------------------------------------- radar input
  const cv = $('radar');
  const local = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  cv.addEventListener('pointerdown', (e) => {
    const [x, y] = local(e), id = radar.hit(x, y);
    if (id) { dragging = { id, moved: false }; cv.setPointerCapture(e.pointerId); }
  });
  cv.addEventListener('pointermove', (e) => {
    const [x, y] = local(e), a = Math.round(radar.angleAt(x, y));
    if (dragging) { dragging.moved = true; S.positions[dragging.id] = a; return; }
    if (!bridge.live) sim.targetYaw = a;
  });
  cv.addEventListener('pointerup', () => {
    if (dragging && dragging.moved) { HL.settings.save(); renderList(); log('PIN', `${byId(dragging.id)?.name} moved ${dirText(S.positions[dragging.id])}`); }
    dragging = null;
  });
  $('avatar').addEventListener('dblclick', recenter);

  // ------------------------------------------------------------- buttons + keys
  $('btnArm').onclick = () => setArmed(!armed);
  $('btnRecenter').onclick = recenter;
  $('btnTrain').onclick = () => startTraining();
  $('btnReel').onclick = () => document.body.classList.toggle('reel');
  const unlockAudio = () => { HL.sound.ensure(); keepStemAudio(); };
  window.addEventListener('pointerdown', unlockAudio);
  window.addEventListener('keydown', unlockAudio);
  window.addEventListener('keydown', (e) => {
    if (settingsOpen() || e.target.matches?.('input, textarea') || e.metaKey || e.ctrlKey) return;
    const k = e.key.toLowerCase();
    if (k === ' ') { e.preventDefault(); setArmed(!armed); return; }
    if (k === 'c') return recenter();
    if (k === 't') return startTraining();
    if (k === 'r') return document.body.classList.toggle('reel');
    if (e.repeat) return;
    if (k === '1') return stemPress('single');
    if (k === '2') return stemPress('double');
    if (k === '3') return stemPress('triple');
    if (k === '=' || k === '+') return homeBrightness(1, 'VOLUME');
    if (k === '-' || k === '_') return homeBrightness(-1, 'VOLUME');
    if (bridge.live) return;
    if (k === 'n') sim.play('nod');
    if (k === 's') sim.play('shake');
    if (k === 'u') sim.play('lookup');
    if (k === 'q') sim.rollHold = -1;
    if (k === 'e') sim.rollHold = 1;
    if (k === 'arrowleft') sim.targetYaw = U.wrapDeg(sim.targetYaw - 15);
    if (k === 'arrowright') sim.targetYaw = U.wrapDeg(sim.targetYaw + 15);
  });
  window.addEventListener('keyup', (e) => { const k = e.key.toLowerCase(); if (k === 'q' || k === 'e') sim.rollHold = 0; });

  // ------------------------------------------------------------- settings dialog
  const FIELDS = ['haUrl', 'haToken', 'bridgeUrl', 'brand', 'handle', 'reelTitle'];
  const CHECKS = ['invYaw', 'invPitch', 'invRoll', 'sound', 'presence', 'lookUp', 'tilt'];
  const RANGES = ['sensitivity', 'captureDeg', 'soundVol'];
  function fillForm() {
    FIELDS.forEach((f) => (form.elements[f].value = S[f] ?? ''));
    CHECKS.forEach((f) => (form.elements[f].checked = !!S[f]));
    RANGES.forEach((f) => (form.elements[f].value = S[f]));
    $('themePicker').innerHTML = Object.entries(HL.THEMES).map(([key, t]) =>
      `<label><input type="radio" name="theme" value="${key}" ${key === S.theme ? 'checked' : ''}/><i style="background:linear-gradient(135deg,${U.rgba(t.a)},${U.rgba(t.b)})"></i>${t.name}</label>`).join('');
    renderPicker();
  }
  function renderPicker() {
    const box = $('entityPicker'), c = hub.candidates();
    if (!c.length) return;
    const picked = new Set(S.entities);
    box.innerHTML = '<p class="muted">Tick the lights you want to control. Restroom Light and Wall Light are ticked by default.</p>' +
      c.map((e) => `<label><input type="checkbox" value="${U.esc(e.id)}" ${picked.has(e.id) ? 'checked' : ''}/>${U.esc(e.name)}<small>${U.esc(e.state)}</small></label>`).join('');
  }
  function readForm() {
    FIELDS.forEach((f) => (S[f] = form.elements[f].value.trim()));
    S.reelTitle = form.elements.reelTitle.value;
    CHECKS.forEach((f) => (S[f] = form.elements[f].checked));
    S.theme = form.elements.theme.value || S.theme;
    RANGES.forEach((f) => (S[f] = parseFloat(form.elements[f].value)));
    const boxes = [...$('entityPicker').querySelectorAll('input[type=checkbox]')];
    if (boxes.length) S.entities = boxes.filter((b) => b.checked).map((b) => b.value);
  }
  function applySettings(prev) {
    HL.settings.save();
    HL.sound.enabled = S.sound; HL.sound.setLevel(S.soundVol);
    HL.applyTheme(S.theme);
    if (prev.haUrl !== S.haUrl || prev.haToken !== S.haToken || prev.entities.join() !== S.entities.join()) hub.configure(S);
    bridge.setUrl(S.bridgeUrl);
    if (prev.invYaw !== S.invYaw || prev.invPitch !== S.invPitch || prev.invRoll !== S.invRoll) pose.needsCenter = true;
    applyBrand(); updatePresenceChip(); renderList();
  }
  $('btnSettings').onclick = () => { fillForm(); dlg.showModal(); };
  $('btnConnect').onclick = () => {
    const prev = { ...S, entities: [...S.entities] };
    readForm();
    applySettings(prev);
  };
  $('btnResetPos').onclick = () => { S.positions = {}; HL.settings.save(); renderList(); log('PIN', 'Light positions reset'); };
  $('themePicker').addEventListener('change', (e) => HL.applyTheme(e.target.value));
  dlg.addEventListener('close', () => {
    if (dlg.returnValue !== 'save') { HL.applyTheme(S.theme); return; }
    const prev = { ...S, entities: [...S.entities] };
    readForm(); applySettings(prev);
    log('SETTINGS', 'Saved');
  });

  // ------------------------------------------------------------- main loop
  function frame() {
    const t = U.now(), dt = Math.min(0.1, (t - lastFrame) / 1000);
    lastFrame = t;
    const live = bridge.live, src = live ? 'airpods' : 'sim';
    if (src !== lastSrc) {
      const prev = lastSrc;
      engine.reset(); lastSrc = src;
      $('stage').classList.toggle('sim', !live);
      updatePills();
      if (live) { toast('AIRPODS', 'Head tracking connected', '', [91, 240, 165]); log('AIRPODS', 'Head tracking is live'); presenceBack(); }
      else if (prev === 'airpods') presenceLost();
    }

    const k = live ? 0.35 : 0.5;
    disp.yaw = U.wrapDeg(disp.yaw + U.wrapDeg(cur.yaw - disp.yaw) * k);
    disp.pitch = U.lerp(disp.pitch, cur.pitch, k);
    disp.roll = U.lerp(disp.roll, cur.roll, k);

    updateFocus(cur.yaw);
    updateDial(t);
    applyTilt(dt, t);

    const fl = byId(focusId);
    radar.draw({
      yaw: disp.yaw, pitch: disp.pitch, roll: disp.roll, capture: S.captureDeg, focusId,
      lookup: armed && !dial && S.lookUp ? info.lookup : 0, tilt: armed && S.tilt ? info.tilt : 0,
      dial: dial && { startYaw: dial.startYaw, baseHue: dial.baseHue, hue: dial.hue },
      lights: lights.map((l) => ({ ...l, angle: angleOf(l) })),
    });
    avatar.draw(disp, {
      live, dial: !!dial, lookup: S.lookUp ? info.lookup : 0, focusYaw: fl ? angleOf(fl) : null,
      rim: fl && fl.on ? fl.rgb : null,
      glow: dial ? U.hsv(dial.hue) : fl && fl.on ? fl.rgb : null,
      glowAmt: dial ? 1 : fl && fl.on ? fl.brightness / 100 : 0,
    });
    $('poseText').textContent = poseText(disp);
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------- head training
  const trainer = new HL.Trainer({
    el: $('trainer'), settings: S, pose, engine, sound: HL.sound,
    isLive: () => bridge.live,
    onDone: ({ profile, reach, places, capture }) => {
      S.profile = profile; S.reach = reach; S.trained = true;
      S.positions = { ...S.positions, ...places };
      S.captureDeg = capture;
      HL.settings.save();
      engine.setProfile(profile); engine.reset();
      avatar.express('happy'); HL.sound.play('on');
      toast('TRAINED', 'Gestures are tuned to you. Go!', '', [91, 240, 165]);
      log('TRAINING', `Done: nod ${profile.nodDepth}°, shake ${profile.shakeVel}°/s, reach L${reach.left}° R${reach.right}°`);
      renderList();
    },
    onSkip: () => {
      S.trained = true; HL.settings.save();
      engine.setProfile(S.profile); engine.reset();
      log('TRAINING', 'Skipped, using default gesture settings');
    },
  });
  function startTraining() {
    if (dial) cancelDial();
    tiltBri = null;
    if (!lights.length && hub.mode === 'ha') { // wait for your Home Assistant lights to arrive
      pendingTrain = true;
      setTimeout(() => { if (pendingTrain) { pendingTrain = false; trainer.start([]); } }, 5000);
      return;
    }
    trainer.start(lights.filter((l) => l.available));
    log('TRAINING', 'Learning how you move. Follow the steps on screen.');
  }

  hub.configure(S);
  applyBrand();
  updatePills();
  updatePresenceChip();
  log('READY', 'Look at a light and nod, or press your AirPods stem');
  if (!S.trained) startTraining(); // first run: learn the user's head before any control
  requestAnimationFrame(frame);
})();
