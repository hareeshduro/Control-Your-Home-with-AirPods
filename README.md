# Control Your Home with AirPods

Look at a light and nod, and it turns on. Shake your head, and everything turns off.

Your AirPods already track your head. This turns those head movements into commands for your smart lights through Home Assistant.

Made by **DURO Automation**.

## What you need

- A Mac (macOS 14 or newer)
- AirPods with head tracking: AirPods Pro, AirPods Max, or AirPods 3rd gen or newer
- Home Assistant with your lights in it (no Home Assistant? Demo lights let you try it first)

## Start it

1. Download this project (green **Code** button → **Download ZIP**) and unzip it.
2. Open Terminal in that folder and run:

   ```bash
   ./start.sh
   ```

3. When your Mac asks for **Motion & Fitness** access, click **Allow**.
4. Put your AirPods in. The control screen opens at **http://127.0.0.1:8080**.
5. Follow the 30-second training. It learns how *you* move your head.

## Connect your lights

1. In Home Assistant: **Profile → Security → Long-lived access tokens → Create token**.
2. On the control screen: **⚙ Settings**. Enter your Home Assistant address as an IP (for example `http://192.168.1.50:8123`) and the token, then **Save & connect**.
3. Tick the lights you want to control.

Your token stays on your Mac and is only sent to your own Home Assistant.

## Moves

| Do this | What happens |
|---|---|
| Turn your head toward a light | Picks that light |
| Nod | Turns it on or off |
| Shake your head "no" | Turns every light off |
| Press the AirPods stem | Turns the light you're facing on or off |
| Tilt your head and hold | Dims or brightens the light (you can turn this off in Settings) |
| Flick your chin up and back | Opens the colour dial for a colour light |

## Make it yours

Everything below is in **⚙ Settings**, no coding needed:

- **Your own devices:** pick any **light** or **switch** from your Home Assistant. Switches include smart plugs and relays, so it works for fans, lamps on plugs, a TV and more.
- **Where each device is:** look at the real device and click **Pin to my gaze** on its card, or drag its dot on the radar.
- **How it feels:** gesture sensitivity, how far you must turn to pick a device, and flipped head directions.
- **Which moves are on:** turn tilt dimming, the colour dial, sounds and "lights off when AirPods come out" on or off.
- **Look:** 7 colour themes, plus your own headline and Instagram handle for screen recordings (press `R`).

Press `T` any time to redo the training, for example for another person.

**For developers:** it's plain HTML and JavaScript with no build step, so you can change anything:

| To change | Edit |
|---|---|
| What each move does | `ui/js/app.js` |
| How moves are detected | `ui/js/gestures.js` |
| How it talks to Home Assistant | `ui/js/ha.js` |
| The AirPods connection (macOS) | `bridge/Sources/main.swift`, then run `bridge/build.sh` |

## Something not working?

- **Head moves the wrong way on screen:** Settings → *Invert yaw*.
- **Nods are missed:** raise *Gesture sensitivity* in Settings.
- **Nothing moves:** wear both AirPods, connected to this Mac.
- **Straight ahead has drifted:** look straight ahead and press `C`.
