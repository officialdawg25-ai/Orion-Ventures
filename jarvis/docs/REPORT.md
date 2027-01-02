# Orion JARVIS: study, design and evidence

## 1. The reference video

31.6 seconds, one take from a hand-held phone with captions added.

**Visible or audible**

| Time | Event |
|---|---|
| 0:00 | Two claps 260 ms apart and "Wake up, daddy's home". The screen goes from black to a start-up animation |
| 0:03 | A command centre: gauges, a circular core, a waveform, an icon dock |
| 0:03–0:05 | "Activate holo desk" opens a dark desk with five panels. The webcam light comes on only now, and the camera picture becomes the background |
| 0:07 | Hands together: the panels clear with a ripple |
| 0:07–0:10 | Both hands pinch and hold. A ring of items opens around each hand. Dragging to an item and letting go opens it there |
| 0:12–0:17 | One panel is dragged onto another. The assistant says what it will do and shows Approve and Reject |
| 0:19–0:22 | "Go ahead" is accepted as approval. The assistant reports the start |
| 0:25 | Two hands shrink a panel |

Colours carry meaning: blue is normal, orange has focus, green is held.

**Cannot be established:** which software or models are used, whether anything was edited or sped up, whether the printer really printed, how reliable it is, whether it always listens, what happens on errors, and whether anything runs in the cloud. No control of the operating system is shown.

**Carried over:** double clap, camera on only for the desk, cursor on each hand, pinch-and-hold ring, drag to act, panel move and resize, colour meanings, approval by voice. **Added:** an explicit start gesture, approval by hand, real desktop control, and checked results.

## 2. Design

```
webcam -> MediaPipe worker -> pose and gesture engine --+
microphone -> wake word, speech detection, recognition -+-> ActionEngine -> tool -> Windows companion
typed text, AI (optional) ------------------------------+       |
                                                                +-> approval, check, audit log
```

- **One way in.** Voice, gestures, buttons and the AI all call the same `ActionEngine`. A tool that is not on its list cannot run.
- **Result states.** *Done, checked* means the new state was read back from Windows. *Sent, not confirmed* means Windows offers no way to check, for example a key press. Anything else means it did not happen.
- **Windows companion.** `JarvisHost.exe` has a fixed list of operations and talks only to its parent process over a private pipe. It opens no network port and has no "run this command" operation.
- The existing Orion application is not changed.

## 3. Security

| Level | Examples | Rule |
|---|---|---|
| 1 | Volume, open an app, screenshot | Runs at once |
| 2 | Close a window, type text, open or run a project, move, copy or rename a file, create a GitHub issue, switch a plug, blind or heating, start a scene or script | One approval, by voice, hand or click |
| 3 | Shut down, restart, sleep, delete a file | A held approval or the exact phrase |
| 4 | Reading passwords, switching off security, hidden recording, free shell access | Always refused and logged |

- Approvals need 0.6 s on screen first and expire after 30 s. A hand that was already pinching does not count.
- The AI cannot approve its own requests. Once it has read text written by others (window titles, file names, logs), every action needs approval for the rest of that conversation.
- An approval applies to exactly what it showed. If the search results, the front window, a script or the devices change before the answer, JARVIS acts on what was shown or not at all.
- Files: only your document folders and project folders. No hidden files, network paths or links leading out. Programs found in a search are never opened. Nothing is overwritten, and deleting means the Recycle Bin.
- Camera pictures and sound stay in memory and are never saved. Speech not addressed to the assistant is not transcribed. Presence detection looks only at movement, so it cannot tell who came in. With *Greet me when I arrive* the camera stays on while the app is hidden, and its mark stays on the screen.
- Locking Windows switches off the camera, the microphone and desktop control. The tray menu switches both sensors off at any time.
- The interface has no network access, no Node access and never receives a key. The keys for the AI, GitHub and Home Assistant are encrypted for the Windows account. The interface can set or remove them, never read them.
- Connected devices go through the user's own Home Assistant. Outside the home network only an encrypted address is accepted. Locks and alarms are left out. A scene, script or button the user made could contain one, so those always ask.
- The check for new versions asks GitHub for the list of releases. It sends nothing about the user and installs nothing.
- Every entry in the audit log contains the fingerprint of the one before it, so an edited or removed line is noticed. Removing entries from the end is not detectable.
- With the AI on, what you ask and the results of actions go to Anthropic. The default model requires 30-day data retention, and a declined request may be answered by a fallback model.

## 4. Evidence

| Suite | Where | What is real |
|---|---|---|
| 368 logic tests, the phone ones included | Linux and Windows | Gesture engine on a synthetic articulated hand, speech commands, policy, AI and GitHub against stand-in servers, files, presence, audit log |
| 71 whole-app tests | Linux virtual desktop | The real app, pointer, windows and volume. Photographs of hands through a virtual camera. Recorded synthetic speech and generated claps through a virtual microphone |
| 8 device tests | A real Home Assistant 2026.2.3 | Light, dimming, plug, blind, button, scene, sensor; a door lock stays locked. The devices behind it are simulated |
| 10 input and power tests | Windows Server, GitHub Actions | A window of our own records the clicks, drags and scrolls Windows delivers. Tabs in the real Edge. The display page of Settings. A real shutdown and restart, each started and taken back within five seconds. The lock screen |
| 14 native and 6 whole-app tests | Windows Server, GitHub Actions | Notepad opened, typed into, double-clicked and closed; the real pointer; screenshot; key encryption. The hand is synthetic here |
| Installer | Windows Server, GitHub Actions | Installed silently, then passed its own start-up check, which transcribes a recorded phrase |

The dim-room hand in the reference video was also run through the camera path locally. It started control, opened the ring on the pinch and was followed for 12 seconds without a break. That footage is not in this repository.

**Measured on a 4-core virtual machine without a graphics chip**

| | Memory | Processor |
|---|---|---|
| Waiting | 0.65 GB | 0.1 core |
| Listening | 0.68 GB | 0.2 core |
| Tracking hands | 1.3 to 1.4 GB | 1.5 cores |

- Hand tracking ran at 6 to 7 frames a second, about 0.1 s from frame to cursor. Almost all of that is software-emulated graphics. Speed on a normal PC has not been measured.
- Speech is recognised in about 0.1 s, after 0.5 s of silence that marks the end of a sentence.
- **Light and camera position:** the hand photographs were darkened with noise, washed out, tinted by a warm lamp, and tilted and shrunk. Every tested pose was recognised in all four. A dark picture is brightened and smoothed first. That raised how often both hands were seen together in the dim room from 0 to 5 of 150 looks to 30 to 39. In the tilted, distant picture it is still only 2 to 6.
- **Voice:** commands were obeyed at an eighth of normal loudness and when loud enough to distort. A sentence that broke off did nothing. Its own voice did not trigger it, and speaking its name over it silenced it.
- **One hour without a break:** camera, microphone and 784 commands. Memory went from 1372 to 1380 MB, answers took 0.09 s on average and 0.11 s at worst. Tracking ran at 6.5 frames a second on this machine without a graphics chip, and came back after each of the times JARVIS was hidden and reopened.
- Wake word on 160 synthetic recordings: heard 31 of 32 times in each condition, no false alarm in 128 other sentences and 252 commands without the name. A badly distorted recording is heard 37 of 40 times (22 before the "Jervis" sound was added).
- **Speech models**, 384 recordings of commands in 3 sets of synthetic voices, one of them with foreign accents. The number is how often the right action came out, before and after the step that recognises misheard harmless commands:

| | Mixed voices | Foreign accents | British voices |
|---|---|---|---|
| Phone, old model | 154, then 171 of 192 | 44, then 61 of 96 | 64, then 74 of 96 |
| Phone, new model | 171, then 182 of 192 | 64, then 78 of 96 | 84, then 89 of 96 |
| Windows | 173, then 188 of 192 | 48, then 68 of 96 | 73, then 86 of 96 |

  The first set was also used while tuning, so the other two are the fairer measure. None of 120 ordinary sentences set anything off. Word errors in ordinary sentences are about 8% for all three. The accents are the weak point: about one command in five still has to be repeated.

**Faults found by these tests and fixed:** no speech was ever transcribed inside Electron although the check said "ok"; the camera could not be turned on twice; hand tracking failed without a graphics chip; one hand could count as two; left and right swapped mid-drag; a thumb up was read as a fist; every refusal by GitHub was explained as too many requests; a new search while a delete, move or close was waiting for approval could change what it applied to (present in 0.2.1); the web page stayed blank when opened at the moment a new version was being put online.

## 5. Status of each requirement

**VERIFIED**: shown by a test with a real effect. **PARTIAL**: works, but part is untested or limited. **BLOCKED**: needs something not available here. **PROPOSED**: not built.

| Requirement | Status | Note |
|---|---|---|
| Hand detection, both hands, poses | VERIFIED | Photographs and the reference clip, not a live webcam |
| Gesture mapping, thresholds, calibration | VERIFIED | |
| Cursor, click, double click, drag, scroll on the desktop | VERIFIED | On Linux with the hand photographs, and on Windows with the messages it delivers |
| Holo desk, ring menu, panels, drag to act | VERIFIED | |
| Wake word, commands, follow-ups, noise | VERIFIED | Synthetic voices, not a person across a room |
| Double clap | PARTIAL | Generated claps pass. Real rooms differ, so sensitivity is adjustable |
| Spoken replies, interruption | PARTIAL | Interrupting it by voice is tested. The voice itself was never heard on a machine with speakers |
| Applications, windows, screenshot on Windows | VERIFIED | |
| Volume and mute | PARTIAL | Verified on Linux. The Windows test machine has no sound device |
| Brightness | PARTIAL | Reports honestly when a display has no control. Never tried on one that has. Most external monitors do not |
| Lock, sleep, shut down, restart | PARTIAL | Lock, shut down and restart were carried out on real Windows. Sleep was not |
| Media keys, browser tabs | PARTIAL | Tabs are checked in real Edge. Play and pause are checked by listening for sound, tried on Linux only. Next and previous cannot be confirmed |
| Play my selected music | VERIFIED | On Linux, with a stand-in for the default player. Sound was detected |
| Pages of Windows settings | VERIFIED | One page opened on real Windows. The change itself is left to the user |
| Connected devices | VERIFIED | Against a real Home Assistant with simulated devices |
| Different light, camera positions and loudness | VERIFIED | Altered photographs and recordings, not a real room |
| Extended sessions | VERIFIED | One hour on a virtual Linux machine. Not a whole day, and not on Windows |
| Files, projects, scripts, diagnosis | VERIFIED | Opening in the real VS Code is untested: a stand-in was used |
| GitHub | PARTIAL | Reading issues, pull requests, builds and commits was tried on the real service. Creating an issue and finding a repository by account name were tested against a stand-in only |
| AI conversation | PARTIAL | Tested against a stand-in server, not the live service |
| Risk levels, approval, audit log | VERIFIED | |
| Presence detection | VERIFIED | A figure walking into an empty room, through a virtual camera. Never a real room |
| Smooth tracking on modest hardware | BLOCKED | Needs a real PC |
| The 14 demonstrations on your own computer | BLOCKED | No computer was connected to this session |
| Signed installer, automatic updates | PROPOSED | Needs a code-signing certificate. Until then JARVIS tells about a new version and opens its page |
| 3D printer control | PARTIAL | Through Home Assistant: its buttons and scripts are pressed for real. No printer was connected |

## 6. First check on your own PC

1. Start the app. Everything except *AI conversation* should be in order.
2. "Jarvis, set the volume to thirty percent."
3. Clap twice, hold up an open palm, then pinch and hold in empty space.
4. "Jarvis, open my project", then pinch *Approve*.
5. Open the *Tracking* panel and note the frames a second.

## 7. Phone versions

The web page and the Android app share the Windows version's interface, gesture engine, commands, approvals and audit log. A small layer answers in place of the desktop.

- **Android app.** The interface is inside the app and cannot load anything from the internet or open another page. It may ask the Kotlin side for a fixed list of operations, nothing else. Speech recognition runs on the phone. The AI key is encrypted with the phone's keystore, and is sent only to Anthropic.
- **Not possible for an app on Android:** locking the phone, closing other apps, taking screenshots and moving a pointer over other apps. JARVIS says so and explains what to press. Doing it would need the accessibility permission, which is not requested.
- **Web page.** Commands that need the device are refused with the reason.
- The microphone and camera stop when the app is left, checked against Android's own list of active recordings.

| Suite | Where | What is real |
|---|---|---|
| 28 page tests | Phone-sized Chromium | Layout on five screens, photographs of hands through a virtual camera, camera release, refusals. The browser's speech service is replaced by a stand-in |
| 21 app tests | Android 15 emulator, GitHub Actions | A recorded "Jarvis, increase my system volume" changes the phone's volume. Mute, brightness, torch, opening Settings, camera frames through hand tracking, an alarm that Android then lists, next, pause and play reaching another player, wrong AI key, key encryption, spoken reply, microphone released |
| Speech test | Same emulator | 24 recorded commands: 76 of 82 words right, 0.16 s each. Then hundreds more without a break (837 in the longest run): memory did not grow |
| Install, update, remove | Android 8, 10, 13 and 16 emulators | Installs, updates over itself and starts. The emulators with an outdated web view show how to update it, with a button. On Android 10, an app opened in the very moment an update finishes can be closed by Android itself (4 of 30 tries, each time the first update after starting the phone). Opening it again works |
| Release build | Same emulator | Installed without permissions given in advance, starts, passes its speech check |
| Live page | The real internet address | Opens, answers a command, tracks frames |

| Requirement on phones | Status | Note |
|---|---|---|
| Volume, mute, brightness, torch, opening apps | VERIFIED | Read back from Android |
| Wake word and commands in the app | VERIFIED | Synthetic voices, not a person across a room |
| Timer, alarm | VERIFIED | The alarm appeared in Android's own list. The timer is handed to the Clock app, which does not confirm it |
| Music keys | VERIFIED | Against a test player. Not tried with Spotify or YouTube |
| Hand tracking on a phone | PARTIAL | Works on real photographs. Speed on a real phone has not been measured |
| Speech on the web page | PARTIAL | Depends on the browser's service. Never tried with the real one |
| A real Android phone | BLOCKED | None was connected to this session |

### What it costs the phone

Measured on the installed release build in an Android 15 emulator without a graphics chip, where drawing falls on the processor. A real phone should need less to draw, but this was not measured.

| Check | Result |
|---|---|
| Download | 97 MB (0.3.0: 218 MB). 121 MB installed |
| On screen, in use, camera and microphone off | About one processor core, all drawing in software |
| On screen, unused for 15 seconds | 7% of one core. It was 96% before the picture and the microphone meter were made to stop |
| After leaving the app | 0.1% of one core, no wake locks, jobs, alarms, camera or service of its own |
| Memory | About 355 MB in front. The speech models are released 45 seconds after leaving, or sooner when Android asks; about 250 MB then remains until Android reclaims it |
| Hot phone (simulated) | Tracking slows at Android's level 2. The camera stops at level 3, with the reason shown |
| Battery saver, or 15% and not charging | Tracking and animation slow down. Tested as logic, not by draining a phone |
| Unused for 5 minutes (adjustable) | Camera stops, screen may switch off |
| 4,000 random touches, turns and keys | No crash, no freeze |
| Accessibility, automatic WCAG A and AA rules | No problems on four screens. Not tried by a person with a screen reader |
| Known vulnerabilities in shipped libraries | None reported by `npm audit --omit=dev` |

Not measured: battery drain, warmth and smoothness on a real phone, and phones with very little memory. Drawing in the emulator is slow (most frames late), which says little about a phone with a graphics chip.

## 8. The conversational desk (version 0.5.0, completed in 0.5.1)

```
speech or text -> understand (rules, no AI needed) -> presenter -> parts, one after another
                                                        |            read a real source -> window + sentence
                       interrupt cancels all of it <----+            nothing real -> says so, no chart
```

- **One presenter** owns what is shown and what is said. Every presentation, part and sentence has a number. After an interruption, late answers with an old number are dropped. A reconnecting screen asks for the current state, so nothing appears twice.
- **One voice.** All speech goes through one queue. Words JARVIS says himself are taken out of what the microphone hears, and he never takes his own question for an answer.
- **What it can reach** is a fixed list of addresses, over https, in the desktop process and in the Android app. The page itself cannot add to it. The Orion sign-in is encrypted on Windows and Android. In the browser it is the same sign-in the Orion site keeps.
- **Private figures** come only from Orion's database with the owner's sign-in, under the database's own access rules. Signing out removes what was read.

| Acceptance test | Status | Evidence |
|---|---|---|
| 1 A business question asked aloud | PARTIAL | Understood and answered in every version. The spoken path runs with recorded or stand-in speech, never with a person on a real phone |
| 2 A spoken answer | PARTIAL | Speech starts, ends and stops as it should. Nobody has listened to it on a real phone |
| 3 Pictures appear while it speaks | VERIFIED | The first sentence starts before all the pictures are there |
| 4 Real connected data | VERIFIED for public sources | The live page and the Android app read the companies' real sites and GitHub. Figures were compared exactly against a stand-in. Members, sales, costs, agents and tasks: BLOCKED, see below |
| 5 Interrupting | VERIFIED | By voice, by the button and by a new question |
| 6 Old speech and pictures stop | VERIFIED | |
| 7 Follow-up questions in context | VERIFIED | The sentences in the request, and more |
| 8 The desk changes instead of starting over | VERIFIED | |
| 9 Move, expand and close on Android | VERIFIED | Real touches on an Android 15 emulator, and touch in a phone-sized browser |
| 10 Stays responsive while data is slow | VERIFIED | With answers delayed on purpose. Smoothness on a real phone is not measured |
| 11 Cleans up | VERIFIED | |
| 12 Says honestly what is not available | VERIFIED | |

**Not available today, and said so by JARVIS**

| What | Why |
|---|---|
| Members, sales, costs, alerts, AI agents, tasks | BLOCKED. Orion's database is empty and has no owner account yet. Tested with a stand-in that answers in the same shapes |
| Builds and code of CozyWash, DAWG Clothing and Ocean Breeze | Their repositories are private |
| Processor, memory and traffic of the servers | PROPOSED. Needs a Cloudflare access key |
| Forecasts | PROPOSED. There is no history to work from, and JARVIS does not guess |
| Maps, and screenshots of the companies' apps | PROPOSED. There is no source of places, and no service that takes the pictures |
| Trends of members and sales | PROPOSED. Orion keeps only the newest report, so there is no history to draw |
| The AI's own answers | PARTIAL. Streaming is tested against a stand-in. No Claude API key was available |
| Saving a report on Android 8 and 9 | Not offered. It would need an extra permission |

## 9. The intelligence interface (version 0.6.0)

```
questions to services --> trace --+
pictures, actions, speech --------+--> course of the request --> state --> core, status line, small mark
microphone, connection -----------+      (steps, with times)    (one answer for all three)
```

The part that understands and reads (`src/core`) knows nothing about how it looks. The part that draws (`src/renderer`) gets the state and draws it. It can't light up a service by itself.

### What was there before, and what happened to it

| Area | Before | Now |
|---|---|---|
| Interface and visual style | VERIFIED, blue, panels around a clock | Black, graphite and emerald. Amber and red are kept for waiting and failure |
| The core | PARTIAL. Showed speech and thinking | VERIFIED. Nine states, all from real events |
| Navigation | VERIFIED, ten technical panels | Eight places. The panels are still there, under System and Menu |
| Desk windows | VERIFIED | Kept. Added: pin, free-spot placement, actions, rooms |
| Portfolio | PARTIAL, a list | VERIFIED. A map of the group; each company has its own subjects |
| Research | Absent | VERIFIED for the companies' own sources. No internet search: no service is connected |
| Operations | PARTIAL, spread over subjects | VERIFIED |
| Memory | PARTIAL, invisible | VERIFIED. Visible, and can be forgotten |
| Commands, approvals, audit, permissions | VERIFIED | Unchanged |
| Hand tracking, speech, Android and Windows controls | VERIFIED | Unchanged |
| Orion sign-in and its database | BLOCKED, no owner account exists yet | Unchanged. No database was changed or merged |

### States of the core

| State | Caused by |
|---|---|
| At rest | Nothing is going on. After a while without use it nearly stops drawing |
| Listening | The microphone's measured level moves the surface |
| Understanding | A request is being worked out |
| Reading | Questions are open. A line lights up for each service asked, and the ring fills with the answers that came |
| Working | An action is under way. The ring turns, because the amount is not known |
| Speaking | Each word spoken |
| Waiting for you | An approval is open |
| Failure | The last request failed. Shown for nine seconds with the reason that was given |
| Offline | The device reports no connection. Says what still works |

### Measured

Middle of three runs in a phone-sized browser slowed to a quarter of the processor speed, on a 1.6 Mbit/s line. This is a simulation, not a phone.

| | 0.5.1 | 0.6.0 |
|---|---|---|
| First picture | 3.5 s | 2.9 s |
| Home page ready | 5.7 s | 4.4 s |
| Loaded before use | 468 kB | 359 kB |
| Memory of the page's code | 9.5 MB | 5.5 MB |
| A typed command shows a reaction | 50 ms | 53 ms |

The core used to need the three.js library (about 480 kB unpacked). It is now drawn by 9 kB of our own code. It has three levels of detail, measures its own frame rate, and drops a level when a device can't keep up. The System page shows the measured rate. Smoothness, warmth and battery use on a real phone are NOT measured.

### Freezes and crashes on Android

The test taps, types and switches apps thousands of times in a random order. It runs on a simulated Android 15 phone whose graphics chip is imitated by the processor.

| Found | What was done |
|---|---|
| The core sent pictures faster than a slow phone could draw them, and taps waited behind them | It sends the next one only when the last is done |
| The app kept drawing underneath the notifications | It rests while something lies over it |
| A crash from Android's long screenshot, also in 0.5.1 | JARVIS no longer takes part in it |
| A freeze when an assistant app asked for all text on the screen | JARVIS no longer hands that text out |
| The app could ask for more than Android can draw | It measures how long Android needs, and asks for less, also from the camera |

Version against version, 40 orders of touches each, with half of the processor taken away: 0.5.1 stopped in 3, 0.6.0 in 3. Two of these six were the crash above; it was fixed after this comparison. Android's own clock also stopped, on 2 of 9 phones. With a quarter of the processor taken away, 30 orders each: 0.5.1 stopped in 3, 0.6.0 in none.

Before every release the test runs again. A crash stops the release, and so does a freeze on a phone that is not kept busy. Beside busy programs a freeze stops it when the same touches bring it about twice. With half of the processor taken away the test only reports.

Three limits of these figures. A freeze of the kind where Android leaves an app hidden after two very quick changes between apps is not counted, because the clock does the same; the test only leaves it out when JARVIS was waiting for nothing. With half of the processor taken away, a rare freeze of a few seconds remains, in both versions; one was also seen in 0.6.0 with a quarter taken away. And all of it is a simulation: how a real phone behaves is NOT measured.

### Not done, and why

| What | Status |
|---|---|
| Sales, members, costs, alerts, agents, tasks | BLOCKED. Needs the Orion owner account and the companies' reports |
| Forecasts | PROPOSED. There is no history to work from |
| Research on the open internet | PROPOSED. Needs a search service |
| Load of the companies' servers | PROPOSED. Needs a Cloudflare access key |
| Builds and code of CozyWash, DAWG Clothing and Ocean Breeze | BLOCKED. Private repositories |
| Conversation with the AI itself | PARTIAL. Needs a Claude API key; tested against a stand-in |
| Voice and gestures on a real phone | PARTIAL. Tested with stand-in speech and touches in a browser and an emulator |
