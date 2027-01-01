#!/usr/bin/env bash
# The stress test on a phone that is short of processor time. $1: release APK, $2: busy programs beside the phone, then the orders.
set -euo pipefail
out=test-results/stress; mkdir -p "$out"; sdk="$ANDROID_HOME"; export PATH="$sdk/platform-tools:$sdk/emulator:$sdk/cmdline-tools/latest/bin:$PATH"
device=pixel_7; img="system-images;android-35;google_apis;x86_64"; app=ventures.orion.jarvis; apk=$1; load=$2; shift 2
source "$(dirname "$0")/android-emulator.sh"
adb shell settings put global hide_error_dialogs 1; adb shell wm size 720x1600; adb shell wm density 320; adb shell input keyevent 82
adb install "$apk"; for i in 1 2 3 4 5; do adb root > /dev/null 2>&1 && break; sleep 5; done; sleep 4; adb wait-for-device; adb shell pm grant $app android.permission.CAMERA; adb shell pm grant $app android.permission.RECORD_AUDIO
adb logcat -c; adb shell am start -W -n $app/.MainActivity; timeout 180 bash -c 'until adb logcat -d -s Jarvis | grep -q "Speech is ready"; do sleep 2; done'
# How often the whole screen is drawn while somebody has just used it and nothing happens. Thirty a second is the core; more means that something else never stops.
adb shell input tap 360 120; sleep 4; adb shell dumpsys gfxinfo $app reset > /dev/null; sleep 8; echo "CARE pictures in 8 seconds without load: $(adb shell dumpsys gfxinfo $app | tr -d '\r' | grep -m1 'Total frames' | grep -oE '[0-9]+')"
[ -z "${STRESS_APP:-}" ] || { adb shell am force-stop $app; echo "The touches go to $STRESS_APP"; }
case "${STRESS_WARM:-}" in use) adb shell monkey -p $app --throttle 40 --pct-syskeys 0 --pct-appswitch 5 -s 900 3000 > /dev/null 2>&1 || true; adb shell am force-stop $app; adb shell am start -W -n $app/.MainActivity > /dev/null; sleep 15 ;; wait) sleep 180 ;; esac
busy=""; for i in $(seq 1 "$load"); do ( while :; do :; done ) & busy="$busy $!"; done; trap 'kill $busy 2>/dev/null || true' EXIT
echo "Busy programs beside the phone: $load of $(nproc) cores"; bash "$(dirname "$0")/android-stress.sh" "$out" "$@"
