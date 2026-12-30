#!/usr/bin/env bash
# Installs the release build on one Android version the way a person would, starts it, updates it and starts it again. $1: release APK, $2: Android API level.
set -euo pipefail
out=test-results/install; mkdir -p "$out"; sdk="$ANDROID_HOME"; export PATH="$sdk/platform-tools:$sdk/emulator:$sdk/cmdline-tools/latest/bin:$PATH"
device=""; img="system-images;android-$2;google_apis;x86_64"
source "$(dirname "$0")/android-emulator.sh"
echo "Android API $2"
say() { echo "$*" | tee -a "$out/result.txt"; }
app=ventures.orion.jarvis; adb shell settings put global hide_error_dialogs 1 || true
installed() { adb shell pm path $app | grep -q package:; }
# Android may still be busy right after starting.
for i in $(seq 1 30); do timeout 20 adb shell pm path android > /dev/null 2>&1 && break; sleep 2; done; sleep 10
adb logcat -c || true; t=$(date +%s%N); timeout 300 adb install "$1"; installed; say "Installed in $(( ($(date +%s%N) - t) / 1000000 )) ms, size of the file $(stat -c %s "$1") bytes"
start() {
  adb logcat -c || true; timeout 60 adb shell am start -n $app/.MainActivity > /dev/null
  local again=""
  for i in $(seq 1 90); do
    # Android's own cleaning up after an update ("pkg removed") can come late on a busy phone and close an app that was opened in the same moment. A person taps the icon again, so do that, once, for that reason only.
    if [ -z "$again" ] && timeout 30 adb logcat -d > "$out/$1-all.txt" && grep -q "Force stopping $app .*pkg removed" "$out/$1-all.txt"; then
      again=1; sleep 5; say "$1: Android closed the app while finishing the update, so it is opened again"; timeout 60 adb shell am start -n $app/.MainActivity > /dev/null
    fi
    timeout 30 adb logcat -d -s Jarvis > "$out/$1.txt"; grep -q "FATAL" <(timeout 30 adb logcat -d | grep -A12 "FATAL EXCEPTION" | tee "$out/crash.txt") && { cat "$out/crash.txt"; exit 1; }
    v=$(sed -n 's/.*Web view \([0-9]*\).*/\1/p' "$out/$1.txt" | tail -1)
    if [ -n "$v" ] && [ "$v" -lt 111 ]; then
      # A slow test phone can cover the screen with a message of its own ("System UI isn't responding"), so look more than once.
      ok=""; for k in 1 2 3 4 5 6 7 8; do
        sleep 3; timeout 60 adb shell uiautomator dump /sdcard/w.xml > /dev/null 2>&1 || true; timeout 30 adb shell cat /sdcard/w.xml > "$out/$1.xml" || true
        grep -q "JARVIS needs a newer" "$out/$1.xml" && grep -qi "Open the Play Store" "$out/$1.xml" && { ok=1; break; }
      done; timeout 60 adb exec-out screencap -p > "$out/$1.png" || true
      timeout 30 adb logcat -d | grep "ANR in $app" && exit 1
      [ -n "$ok" ] || { echo "The explanation or its button is missing. On the screen:"; grep -o 'text="[^"]\+"' "$out/$1.xml" | head; timeout 30 adb shell dumpsys window | grep mCurrentFocus; exit 1; }
      say "$1: web view $v is too old, and the screen says how to update it"; return
    fi
    if grep -q "Speech is ready" "$out/$1.txt"; then sleep 5; timeout 60 adb exec-out screencap -p > "$out/$1.png"; say "$1: web view $v, $(grep -o 'Speech is ready.*' "$out/$1.txt" | tail -1)"; return; fi
    sleep 2
  done; echo "Did not start:"; adb logcat -d | tail -80; exit 1
}
start first
first=$(adb shell dumpsys package $app | sed -n 's/.*firstInstallTime=//p' | head -1)
adb shell am force-stop $app; timeout 300 adb install -r "$1"; [ "$(adb shell dumpsys package $app | sed -n 's/.*firstInstallTime=//p' | head -1)" = "$first" ]; say "Updated over the old one"
start updated
adb uninstall $app; ! installed; say "Uninstalled"
