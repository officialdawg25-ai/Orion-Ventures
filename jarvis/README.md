# Orion JARVIS

A hands-free assistant for Windows. Speak to it, or use your hands in front of a webcam, and it operates the real computer. Speech and hand tracking run on your own machine.

## Install

1. Open the latest successful **JARVIS** run under this repository's *Actions* tab and download **Orion-JARVIS-installer** (sign in to GitHub first).
2. Run the setup file. It is not signed yet, so Windows SmartScreen warns about it: choose *More info*, then *Run anyway*.
3. On first start, allow the microphone and camera. Nothing is switched on before that.

Needs Windows 10 or 11 (64-bit), a webcam, a microphone and about 1.5 GB of disk space. A graphics chip, including a built-in one, makes hand tracking much smoother.

## Use

| Say or do | What happens |
|---|---|
| "Jarvis, increase the volume" | Changes it and reads the new level back |
| "Jarvis, open Visual Studio Code" / "switch to Chrome" / "close Notepad" | Works with real applications; closing asks first |
| "Jarvis, activate holo desk", or clap twice | Opens the holo desk, where your hands are the pointer |
| "Jarvis, open my project" | Asks, then opens it in your editor |
| "Jarvis, what happened to my computer?" | Checks load, memory, disk, battery and the Windows error log |
| "Jarvis, control the desktop" | Your hand moves the Windows pointer |
| "Jarvis, shut down the computer" | Needs "confirm shut down", or a held pinch |

| Gesture | Default meaning |
|---|---|
| Hold an open palm | Start hand control |
| Pinch / pinch twice | Select / approve a request |
| Pinch and hold in empty space | Open the menu around your hand |
| Pinch and move | Drag a panel, file or project |
| Pinch a panel with both hands | Resize it |
| Move two fingers | Scroll |
| Three fingers up or down / sideways | Volume / previous or next window |
| Thumb up / thumb down | Approve / reject |
| Hold a fist | Stop hand control |

Every mapping, threshold and delay can be changed in *Settings*. *Calibrate reach* fits the pointer to how far you move your hand.

Open questions ("explain what a mutex is") need a Claude API key, entered in *Settings*. Windows encrypts it, and only the desktop process can use it. Everything in the tables above works without one.

## Develop

```
npm ci
npm run models      # downloads the hand and speech models and checks their fingerprints
npm run build
npm start
npm test            # logic
npm run test:e2e    # the whole app on a private Linux desktop (needs Xvfb, openbox, pulseaudio, xdotool, wmctrl, xterm, xev, ffmpeg)
npm run test:windows
npm run dist        # Windows installer
```

See [docs/REPORT.md](docs/REPORT.md) for the design, the security model, the test results and what is not proven yet.
