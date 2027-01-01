#!/usr/bin/env bash
# Thousands of random touches, turns and keys in the running app, in several orders. It must neither crash nor stop answering.
# If it does, says who stopped, why, and where its main thread was. $1: folder for results, then the orders (any numbers).
set -euo pipefail
out=$1; shift; app=${STRESS_APP:-ventures.orion.jarvis}; bad=0
why() { echo "STRESS order $1 stopped. Cause:"; adb exec-out screencap -p > "$out/stopped-$1.png" || true; grep -nE "NOT RESPONDING|CRASH|^ANR in|^// (Short|Long) Msg|Reason:|^Load:|Events injected" "$2" | head -20; adb logcat -d | grep -E "ANR in|Reason:|Input dispatching|FATAL|Fatal signal|am_anr|Slow (operation|dispatch)|lowmemorykiller|onTrimMemory" | tail -25; adb logcat -d -s Jarvis | tail -8; echo "STRESS in use: camera $(adb shell dumpsys media.camera | tr -d '\r' | grep -cE 'Client package: .*jarvis|Client Package Name: .*jarvis' || true), microphone $(adb shell dumpsys audio | tr -d '\r' | grep -cE 'rec start|session:.*jarvis' || true), keyboard $(adb shell dumpsys input_method | tr -d '\r' | grep -m1 -oE 'mInputShown=[a-z]+' || true)"; adb shell dumpsys media.camera | tr -d '\r' | grep -E "(CONNECT|DISCONNECT) device" | head -4 || true; adb logcat -d | grep -E "VISION|chromium" | tail -6 || true; echo "STRESS windows:"; adb shell dumpsys window | grep -E "mCurrentFocus|mFocusedApp|mFocusedWindow|imeLayeringTarget" | head -6; adb logcat -b events -d | grep -E "wm_(pause|resume|stop|start|restart|on_|set_resumed|relaunch|task_to|finish)|input_focus" | tail -40
  grep -nE "% .*(jarvis|deskclock|webview|system_server|systemui|surfaceflinger|TOTAL)" "$2" | head -24; f=$(adb shell "ls -t /data/anr 2>/dev/null" | tr -d "\r" | head -1); [ -z "$f" ] || { echo "STRESS main threads from $f:"; adb shell "cat /data/anr/$f" | tr -d "\r" | awk '/^----- pid|^Cmd line/{print} /^"(main|CrRendererMain|RenderThread|[^"]*(InProcGp|Gpu|Viz)[^"]*)"/{p=1;n=0} p{print; if(++n>34||/^$/)p=0}' | head -260; }; }
# Android has faults of its own on a test phone: its home screen crashes, or it leaves an app hidden after two quick changes between apps. Its own clock stops in the
# same way with the same touches. Those are named and the order is repeated. An app that waits for nothing ("nativePollOnce") is not frozen. Anything else counts.
ours() {
  grep -qE "CRASH: $app" "$1" && return 0; adb logcat -d | grep -A2 "FATAL EXCEPTION" | grep -q "Process: $app" && return 0
  grep -q "NOT RESPONDING: $app" "$1" || return 1
  grep -A3 "^ANR in $app" "$1" | grep -q "does not have a focused window" || return 0
  local f; f=$(adb shell "ls -t /data/anr 2>/dev/null" | tr -d "\r" | head -1); [ -n "$f" ] || return 0
  adb shell "cat /data/anr/$f" | tr -d "\r" | awk -v a="Cmd line: $app" '$0==a{p=1} p&&/^"main"/{m=1} m{print} m&&/^$/{exit}' | grep -q "nativePollOnce" && return 1; return 0
}
for seed in "$@"; do
  for try in 1 2 3 4; do
    t="$out/monkey-$seed-$try.txt"; adb logcat -c; adb shell monkey -p $app --throttle 40 --pct-syskeys 0 --pct-appswitch 5 -s "$seed" -v -v 4000 > "$t" 2>&1 || true
    if grep -q "Events injected: 4000" "$t" && ! ours "$t"; then echo "CARE 4000 random touches and keys, order $seed: no crash, no freeze"; break; fi
    why "$seed" "$t" || true
    if ours "$t"; then echo "FAULT order $seed: the app itself stopped"; bad=1; else echo "CARE order $seed, try $try: a fault of Android, not of the app. Once more."; [ $try != 4 ] || { echo "FAULT order $seed: never finished"; bad=1; }; fi
    adb shell am force-stop $app; adb shell monkey -p $app -c android.intent.category.LAUNCHER 1 > /dev/null 2>&1 || true; sleep 20; [ $bad = 0 ] || break
  done
done
[ $bad = 0 ]
