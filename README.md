# HeadLight by DURO Automation

**Control your lights with your AirPods.** Look at a lamp and nod, and it turns on.

> **Came from the Instagram reel?** You need a Mac, AirPods with head tracking (Pro, 3rd/4th gen or Max) and Home Assistant. Jump to [Requirements](#requirements), then [Run it](#run-it).

HeadLight reads the head-tracking sensors in your AirPods and turns head gestures into live Home Assistant commands. A navy, cream and DURO-orange control screen shows everything as it happens.

```
AirPods (head tracking) ──► HeadLight Bridge (macOS menu-bar app, CoreMotion)
                               │  ws://127.0.0.1:8765  (local only)
                               ▼
                         HeadLight UI (browser) ── gesture engine ── radar + 3D head
                               │  Home Assistant WebSocket API
                               ▼
                         Home Assistant ──► Wi-Fi bulbs · LED strips · ESP8266 relays
```

## Step 1: Head Training (train first, then control)

The first time you open HeadLight, it trains on **your** head before any light can be controlled. It takes about 30 seconds:

| Step | You do | HeadLight learns |
|---|---|---|
| 1 | Look straight ahead, hold still | Your neutral position (sets 0°) |
| 2–3 | Turn right, then left, and hold | Your comfortable turn range, and whether the AirPods' turn axis is mirrored |
| 4–5 | **Look at your Restroom Light**, then **your Wall Light**, and hold | Where each real light is around you. Its **selection zone** (how far you must turn to pick it) is half the gap between the lights, so the zones never overlap |
| 6 | Look up and hold | How far you look up, and which way is "up" on your AirPods |
| 7 | Tilt right ear to shoulder | Your tilt angle (sets the dimmer trigger) and the tilt direction. Skipped when tilt is off in Settings |
| 8 | Nod three times | How deep and fast *you* nod |
| 9 | Shake "no" once | How fast and wide *you* shake |

From these it builds a **personal gesture profile**: each threshold is set a comfortable margin below what you actually did.
So gentle movers and big movers both get reliable detection, and mirrored axes are fixed automatically.
Lights are also placed inside your comfortable turn range.

The results screen shows, for example, *Restroom Light: Left 62° · turn 27°–97°*. That is the range of head turns that selects it.
The radar draws each zone as a shaded wedge. You also have to rest your gaze on a light for a quarter of a second, so glancing past it doesn't select it.

Gestures, stem presses, volume and tilt all stay locked until training is finished (or skipped).
Retrain any time with the **Train** button or the `T` key, for example for a new person or different AirPods.

## Your lights

| Light | What it can do |
|---|---|
| **Restroom Light** | On / off |
| **Wall Light** | On / off, brightness and full colour (swatches, custom picker, Colour Dial) |

## Head gestures

| Gesture | What you do | What happens |
|---|---|---|
| **Look** | Turn your head toward a light | That light is targeted (radar beam locks on) |
| **Nod** | Quick dip and return | Toggle the targeted light |
| **Tilt & hold** | Right ear down / left ear down | Brighten / dim the Wall Light, **only while it is on**. Tilting at a light that's off does nothing (turn it on with a nod or press first). Turn tilt off in **Settings → Tilt & hold** if you don't want it; training then skips the tilt step |
| **Look up & back** | Without turning, flick your chin up (about ½ s) and bring it back down. It fires as you come back down | Opens the **Colour Dial** for the Wall Light (below). Ignored on purpose: staying looking up (more than 1.8 s), turning toward the high Wall Light and looking at it, slow posture changes, tiny bobs, and anything while you tilt. If it opens by mistake and you don't turn, it cancels itself after 7 s |
| **Shake "no"** | Left-right-left | Every light off |

## AirPods stem presses (AirPods Pro)

| Press | What happens |
|---|---|
| **1×** | Toggle the light you're looking at (silent alternative to a nod) |
| **2×** | Wall Light: next colour scene |
| **3×** | Every light off |

How it works: the bridge plays silence and registers as the Mac's "Now Playing" app, so macOS sends your stem presses (play/pause, next, previous) to HeadLight.
While stem presses are on, they won't control Music or Spotify. Turn them off any time from the 🎧 menu-bar icon.
Press-and-hold switches noise-control modes and is reserved by macOS, so apps can't use it.

**Which light a stem press controls:** the light you're looking at. It also works while you're still turning onto a light (before the look-to-select pause finishes), right after you glance away from a light (up to 2 s), or when you're roughly facing a light but just outside its zone.

## Volume = Wall Light brightness

Swipe up or down on your AirPods Pro stem. The **Wall Light** gets brighter or dimmer in 16 even steps (6% → 100%), and turns off at the bottom; an Apple-style panel shows the level. If you are looking at another dimmable light, that one changes instead. The Restroom Light is on/off only, so volume never touches it.
Going all the way down turns the dimmable lights off. Going up from off brings them back.
Only the **AirPods** volume does this. Your MacBook's volume keys still change the volume normally, and when the sound plays from the MacBook speakers (AirPods not the output) volume is never touched. HeadLight holds the AirPods at 80% and puts it back after each swipe, so the swipe works like an endless dimmer; while this is on, the swipe won't change music volume. If a MacBook volume key ever dims the light, give **HeadLightBridge** Accessibility access (System Settings → Privacy & Security → Accessibility) so it can tell the keys apart. Switch it off on the AirPods card or in the 🎧 menu.

## AirPods Pro card

The glass card on the avatar shows your AirPods with **live battery rings** (left, right, and the case when it's open), read from macOS.
It also shows whether they're in your ears, and it has switches for **Stem press**, **AirPods volume → brightness** and **Presence**.

## Colour

Colour always goes to your Wall Light (your only colour light), even while you're looking at the Restroom Light. This applies to swatches, the custom picker, 2× stem press and the look-up Colour Dial.
In **demo mode** (no Home Assistant connected), colour changes only on screen. Connect Home Assistant in ⚙ Settings to change the real light.
If Home Assistant rejects a command, the reason appears as a large message on screen.

## New ideas built in

- **Colour Dial:** look up and back down, then turn your head. Left and right sweep around the colour wheel live, and the light follows.
  Nod (or press the stem once) to keep the colour. Shake to cancel and restore the old one.
  The dial also locks in by itself after 7 s without movement.
- **Presence / Away mode:** take your AirPods out and your lights switch off after 10 s. Put them back in and the same lights come back on.
  Toggle it with the *Presence* chip at the bottom of the screen.
- **Living avatar:** the person on screen mirrors your head.
  They blink, breathe and glance around, and react to your gestures: a smile when a light turns on, a frown on "no", raised eyebrows when you look up.
  The background behind them takes the colour of the light you're looking at.

## Requirements

- Mac running **macOS 14 Sonoma or newer** (the bridge was built and tested on macOS 26)
- AirPods with head tracking (**AirPods Pro, AirPods Max, AirPods 3rd gen or newer**), connected to the Mac and worn
- **Home Assistant** reachable from the Mac (optional: built-in demo lights work without it)

## Run it

```bash
cd ~/"Downloads/DURO CRM/HeadLight" && ./start.sh
```

`start.sh` builds the bridge if needed, starts it (🎧 icon in the menu bar), serves the UI and opens **http://127.0.0.1:8080**.
The first time, macOS asks for **Motion & Fitness** access. Allow it.
If you missed the prompt, go to System Settings → Privacy & Security → Motion & Fitness.

To rebuild the bridge after editing `bridge/Sources/main.swift`:

```bash
~/"Downloads/DURO CRM/HeadLight/bridge/build.sh"
```

## Connect Home Assistant

1. In Home Assistant: **Profile → Security → Long-lived access tokens → Create token**.
2. In HeadLight: **⚙ Settings**. Enter the URL **as an IP address**, e.g. `http://192.168.1.50:8123` (browsers often can't open `homeassistant.local`), and the token, then **Save & connect**.
3. Your two lights are already mapped and ticked:
   - **Wall Light** → `light.light` (colour, brightness)
   - **Restroom Light** → `switch.restroom_light_switch_1` (on/off)

   HeadLight shows them by these names whatever Home Assistant calls them, and positions you trained in demo mode carry over.
4. Changes made anywhere else (HA app, wall switch, automations) show up live on the screen.

The token stays in this browser's local storage on `127.0.0.1` and is only sent to your Home Assistant.

## Map your real room (the "wow" part)

Lights are placed around you on the radar.

To match your room: turn your head toward the real lamp and click **Pin to my gaze** on that light's card. Do the same for the other lamp.
You can also drag the dots around the radar.

## Keys

| Key | Action |
|---|---|
| `Space` | Pause / resume gestures (LIVE badge) |
| `T` | Run Head Training again |
| `C` (or double-click the avatar) | Recenter: "straight ahead" = 0° |
| `R` | **Reel 9:16 mode**: logo, headline, radar, head pose, lights, your handle |
| `1` `2` `3` | Same as 1× / 2× / 3× stem presses (for testing) |
| `+` `−` | Same as volume up / down (Wall Light brightness) |
| `N` `S` `U`, hold `Q`/`E`, arrows | Simulator only (when AirPods aren't streaming): nod, shake, look up, tilt, turn |

Settings also has the interface colour (DURO Brand is the default), gesture sensitivity, gaze capture angle, axis inverts, your Instagram handle and the Reel headline.

## Tuning / troubleshooting

- **Head turns the wrong way on screen**: Settings → tick *Invert yaw* (or pitch / roll).
- **Nods missed or too twitchy**: adjust *Gesture sensitivity*.
- **Pill says "Bridge on · put AirPods in"**: put both AirPods in. Head tracking only streams while they're worn and connected to this Mac.
- **Yaw drifts after a while**: press `C` while looking straight ahead.

## Instagram reel shot list (≈ 25 s)

1. **Hook (0–2 s)**: dark room, you in AirPods. Nod. The lamp snaps on. On-screen text: *"I don't use switches anymore."*
2. **Reveal (2–6 s)**: cut to the HeadLight screen in Reel mode (press `R`, screen-record the 9:16 frame). The 3D head mirrors you live.
3. **Look → Nod (6–11 s)**: turn toward the LED strip and nod (beam locks on, "NOD → ON" toast); then the floor lamp.
4. **Tilt dimmer (11–15 s)**: tilt your head and the strip fades smoothly. Split-screen: real room + screen.
5. **Colour Dial (15–19 s)**: flick your chin up and back, then turn your head slowly; the wall sweeps through the rainbow. Nod to lock it.
6. **Touch (19–22 s)**: press the AirPods stem three times. Every light goes off at once.
7. **CTA (22–25 s)**: DURO logo end-card: *"Built by DURO Automation. Want this in your home? DM 'HEAD'."*

Film tip: record the screen at 1080×1920 (Reel mode fills a 9:16 frame) and the room on your phone at the same time, then cut between them on the beats.

## Files

```
HeadLight/
├── start.sh                 one-command launcher
├── bridge/                  AirPods → WebSocket (Swift, CoreMotion + Network.framework)
│   ├── Sources/main.swift
│   ├── Info.plist           motion-permission text, menu-bar-only app
│   └── build.sh
└── ui/                      control screen (plain HTML/JS, no build step)
    ├── index.html · styles.css
    ├── assets/              DURO logo
    └── js/  util · sound · motion · gestures · ha · render · app
```

### Stem presses not arriving?
macOS sends the AirPods buttons to whichever app last played audio. HeadLight catches them both ways: the 🎧 bridge keeps a silent audio stream open (and restarts it when the AirPods reconnect), and the HeadLight page in Safari listens for them too. Click once anywhere on the page after opening it so Safari can start listening. If another app (Music, YouTube, Spotify) plays something, it takes the buttons until HeadLight grabs them back a few seconds later.

