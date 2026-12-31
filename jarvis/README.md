# Orion JARVIS

A hands-free assistant. Speak to it, or use your hands in front of the camera, and it operates the real device. There are three versions:

| Version | Get it | What it controls |
|---|---|---|
| Android 8 or newer | [Orion-JARVIS.apk](https://github.com/officialdawg25-ai/Orion-Ventures/releases/latest/download/Orion-JARVIS.apk) | The phone: volume, brightness, flashlight, apps, music, timers, alarms, settings pages |
| Windows 10 or 11 (64-bit) | [Orion-JARVIS-Setup.exe](https://github.com/officialdawg25-ai/Orion-Ventures/releases/latest/download/Orion-JARVIS-Setup.exe) | The computer: windows, pointer, applications, files, projects, GitHub, home devices |
| Web page | `/jarvis/` on the Orion Ventures site | Itself only. A browser does not let a page control the device |

In the apps, speech and hand tracking run on your own device. On the web page hand tracking does too, but speech goes through your browser's speech service.

## Install on Android

1. Open the APK link in Chrome on the phone and download it (about 97 MB).
2. Open the file. Android asks you to allow installs from Chrome: allow it, go back and choose *Install*. If Play Protect warns that it doesn't know the app, choose *More details*, then *Install anyway*.
   If it stays on *Installing* for more than a few minutes, cancel, check that the phone has 1 GB free, restart it and try again. If it says the app was not installed, remove the older JARVIS first.
3. Open Orion JARVIS and allow the camera and microphone when it asks.

Brightness needs one extra switch, which JARVIS opens for you. The microphone and camera stop when you leave the app, so the wake word works only while JARVIS is on the screen.

## Install on Windows

1. Download and run the setup file. It is not signed yet, so Windows SmartScreen warns about it: choose *More info*, then *Run anyway*.
2. On first start, allow the microphone and camera. Nothing is switched on before that.

Needs a webcam, a microphone and about 1.5 GB of disk space. A graphics chip, including a built-in one, makes hand tracking much smoother.

## Talk about your companies

Open the holo desk, press the microphone and ask. JARVIS answers aloud with captions while windows with charts, status lists and diagrams appear, and you can go on talking.

| Say | What happens |
|---|---|
| "Show me VYBE" / "show all Orion businesses" | An overview: response time, infrastructure, development, what needs attention |
| "What about Learnora?" / "compare their infrastructure" / "which one is faster?" | Goes on with what is already on the desk |
| "Expand the database section" / "show the last 7 days" / "compare this with last month" | Changes the window in front |
| "Show me VYBE's workflows", then "yes" when it offers to look into a problem | Lists the automatic jobs and their results, then opens the failing ones |
| "Explain the errors" / "explain the difference" | Says where the figures come from and what they mean |
| "Stop" / a new question while it speaks | Silence at once. "Continue" takes it up again |
| "Return to the original overview" / "hide that" / "export this report" | Goes back, closes, or saves a file |

**Places.** Say them, or use the bar on the left on a large screen and *More* on a phone.

| Say | What opens |
|---|---|
| "Show all businesses" | Orion and its seven companies. Choosing one opens its own overview, engineering, financial and research views |
| "Open the executive / engineering / financial / research / communication workspace" | A workspace with its own parts. Each keeps its windows. Swipe sideways or use the arrows to change |
| "Show outstanding operational issues" / "review recent deployments" / "compare infrastructure costs" | What is failing or waiting, what went live, what is known about costs |
| "Show the evidence for VYBE" | What was checked, what is only an interpretation, where sources disagree, and what couldn't be found out |
| "Show the dependencies" | Which outside services the companies rely on, and what would be affected if one stopped |
| "Show memory" | What Orion was told to remember |

While JARVIS works, the list beside it shows each real step: which service was asked, how many requests came back and how it ended. Without a connection it says what still works.

Every picture names its source and the time it was read, and is marked live, saved earlier or unavailable. When nothing real is available, JARVIS says so and shows no chart.

- **Without signing in:** whether each site and database answers and how fast, and for public repositories the builds, code changes, deployments and architecture.
- **Signed in to Orion** (*Settings*, or *More* on the desk): members, sales, costs, alerts, AI agents and tasks, as far as the companies report them to Orion. The spoken answer leaves these figures out if *Don't say company figures aloud* is on.
- **Drag** a window by its title, **resize** it at its corner, or use the buttons in its title for full screen, minimise and close. Hands work too. "···" in the title also folds, pins and fills the space.
- **What the AI may read** is set in *Settings*: which companies, whether it may see company figures, and a daily limit. Learnora's member figures are never sent to it.
- *Conversation* in *Settings* chooses between an open conversation (no name needed once it has begun) and always starting with "Jarvis".

## Use on Windows

| Say or do | What happens |
|---|---|
| "Jarvis, increase the volume" | Changes it and reads the new level back |
| "Jarvis, open Visual Studio Code" / "switch to Chrome" / "close Notepad" | Works with real applications; closing asks first |
| "Jarvis, activate holo desk", or clap twice | Opens the holo desk, where your hands are the pointer |
| "Jarvis, open my project" | Asks, then opens it in your editor |
| "Jarvis, what happened to my computer?" | Checks load, memory, disk, battery and the Windows error log |
| "Jarvis, control the desktop" | Your hand moves the Windows pointer |
| "Jarvis, play my selected music" | Opens the song, playlist or link chosen in *Settings*, and says whether it hears it |
| "Jarvis, open Bluetooth settings" | Opens that page of Windows settings. You make the change there |
| "Jarvis, find the budget file", then "copy the first one to my desktop" / "rename it to budget 2027" | Asks first, and never replaces a file |
| "Jarvis, what issues are open in Vybe?" / "did the build pass for Vybe?" | Reads GitHub. Creating an issue asks first and needs your GitHub key |
| "Jarvis, turn on the kitchen lights" / "press the pause print button" | Works through your own Home Assistant. Plugs, blinds, heating, buttons, scenes and scripts ask first. Locks and alarms are not offered |
| "Jarvis, is there a new version?" | Checks and opens the download page. Nothing installs by itself |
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

*Greet me when I arrive*, off by default, keeps the camera on while JARVIS is hidden and opens it when somebody walks in. It notices movement only and does not know who it is.

Every mapping, threshold and delay can be changed in *Settings*. *Calibrate reach* fits the pointer to how far you move your hand.

Open questions ("explain what a mutex is") need a Claude API key, entered in *Settings*. Windows encrypts it, and only the desktop process can use it. Everything in the tables above works without one.

## Use on a phone

"Jarvis, increase the volume", "set brightness to 60 percent", "turn on the flashlight", "open WhatsApp", "set a timer for 10 minutes", "set an alarm for 6:30", "next song", "search for the weather in Lagos", "open Wi-Fi settings", "activate holo desk". Or press **Talk** and leave out the name. The hand gestures are the same, inside JARVIS.

## Develop

```
npm ci
npm run models      # downloads the hand and speech models and checks their fingerprints
npm run build
npm start
npm test            # logic
npm run test:e2e    # the whole app on a private Linux desktop (needs Xvfb, openbox, pulseaudio, xdotool, wmctrl, xterm, xev, ffmpeg)
npm run test:windows
npx vitest run -c vitest.home.config.ts   # connected devices, needs Home Assistant (tests/home/requirements.txt)
SOAK_MIN=60 npx vitest run -c vitest.soak.config.ts   # a long session
npm run dist        # Windows installer
npm run build:phone # the web page
npm run android:assets && gradle -p android :app:assembleDebug   # the Android app, needs the Android SDK
```

See [docs/REPORT.md](docs/REPORT.md) for the design, the security model, the test results and what is not proven yet.
