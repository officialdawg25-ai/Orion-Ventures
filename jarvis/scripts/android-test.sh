#!/usr/bin/env bash
# Starts an Android emulator, runs the tests in it, then installs and starts the release build. $1: release APK for the emulator.
set -euo pipefail
out=test-results/android; mkdir -p "$out"; sdk="$ANDROID_HOME"; export PATH="$sdk/platform-tools:$sdk/emulator:$sdk/cmdline-tools/latest/bin:$PATH"
export ANDROID_AVD_HOME="${RUNNER_TEMP:-/tmp}/avd"; mkdir -p "$ANDROID_AVD_HOME"
img="system-images;android-35;google_apis;x86_64"
(yes || true) | sdkmanager --install emulator platform-tools "$img" > /dev/null
echo no | avdmanager create avd -n jarvis -k "$img" -d pixel_7 --force > /dev/null
printf 'hw.ramSize=4096\nhw.camera.front=emulated\nhw.camera.back=emulated\ndisk.dataPartition.size=6G\n' >> "$ANDROID_AVD_HOME/jarvis.avd/config.ini"
emulator -avd jarvis -no-window -no-snapshot -no-boot-anim -gpu swiftshader -memory 4096 -cores 4 > "$out/emulator.log" 2>&1 &
emu=$!
trap 'timeout 20 adb logcat -d > "$out/logcat.txt" 2>/dev/null || true; kill $emu 2>/dev/null || true' EXIT
for i in $(seq 1 180); do
  kill -0 $emu 2>/dev/null || { echo "The emulator stopped:"; tail -40 "$out/emulator.log"; exit 1; }
  [ "$(timeout 10 adb shell getprop sys.boot_completed 2>/dev/null | tr -d "\r")" = 1 ] && break; [ "$i" = 180 ] && { tail -40 "$out/emulator.log"; exit 1; }; sleep 2
done; echo "Android is up."
adb shell settings put global window_animation_scale 0; adb shell settings put global hide_error_dialogs 1; adb shell wm size 720x1600; adb shell wm density 320; adb shell input keyevent 82; adb shell dumpsys package com.google.android.webview | grep -m1 versionName || true
apk=android/app/build/outputs/apk
adb install -r -g "$apk/debug/app-debug.apk"; adb install -r "$apk/androidTest/debug/app-debug-androidTest.apk"; adb logcat -c
stuck() {
  echo "STUCK. What the app is doing:"; adb logcat -d -s JarvisTest | tail -4; adb root > /dev/null; sleep 3; timeout 20 adb shell dumpsys window | grep -E "mCurrentFocus|mFocusedApp" || true; adb logcat -d | grep -E "ANR in|Input dispatching" | tail -5 || true
  timeout 60 adb shell 'debuggerd -j $(pidof ventures.orion.jarvis)' | grep -vE "^\s+(native|\|)" | awk '/^"(main|Instr|speech|pool)/{p=1} /^$/{p=0} p' | head -120; adb shell uptime; exit 1
}
run() { local limit=$1 file=$2; shift 2; timeout "$limit" adb shell am instrument -w -r "$@" ventures.orion.jarvis.test/androidx.test.runner.AndroidJUnitRunner > "$file" || { grep "test=" "$file" | tail -1; stuck; }; }
run 480 "$out/tests.txt"; grep -vE "STATUS: (id|numtests|current|class|stream)=" "$out/tests.txt"
# The camera desk is the heaviest screen, so it is opened and closed several times.
for i in 1 2 3 4 5; do run 120 "$out/again.txt" -e again 1 -e class ventures.orion.jarvis.AppTest#h_seesThroughTheCamera; grep -q "^OK (" "$out/again.txt" && echo "camera again $i: ok" || { cat "$out/again.txt"; adb logcat -d -s JarvisTest | tail -8; exit 1; }; done
adb logcat -d -s JarvisTest Jarvis | sed 's/^/LOG /' | tee "$out/notes.txt"
adb pull /sdcard/Android/data/ventures.orion.jarvis/files "$out/screens" || true
grep -q "^OK (" "$out/tests.txt" || { adb logcat -d | grep -E "AndroidRuntime|chromium|DEBUG" | tail -60; exit 1; }
# The signed release build, installed the way a person would: no permissions given in advance.
adb uninstall ventures.orion.jarvis > /dev/null; adb install "$1"; adb logcat -c; adb shell am start -W -n ventures.orion.jarvis/.MainActivity
timeout 120 bash -c 'until adb logcat -d -s Jarvis | grep -q "Speech is ready"; do sleep 2; done'; sleep 4
adb exec-out screencap -p > "$out/release-first-start.png"; adb logcat -d -s Jarvis; adb logcat -d | grep -E "FATAL EXCEPTION" && exit 1; echo "Release build starts and its speech self-test passes."
