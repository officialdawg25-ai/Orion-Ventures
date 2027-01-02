#!/usr/bin/env bash
# Thousands of random touches, turns and keys in the running app, in several orders. It must neither crash nor stop answering.
# If it does, says who stopped, why, and where its main thread was. $1: folder for results, then the orders (any numbers).
set -euo pipefail
out=$1; shift; app=${STRESS_APP:-ventures.orion.jarvis}; bad=0
why() { echo "STRESS order $1 stopped. Cause:"; adb exec-out screencap -p > "$out/stopped-$1.png" || true; grep -nE "NOT RESPONDING|CRASH|^ANR in|^// (Short|Long) Msg|Reason:|^Load:|Events injected" "$2" | head -20; adb logcat -d | grep -E "ANR in|Reason:|Input dispatching|FATAL|Fatal signal|am_anr|Slow (operation|dispatch)|lowmemorykiller|onTrimMemory" | tail -25; adb logcat -d -s Jarvis | tail -8; echo "STRESS in use: camera $(adb shell dumpsys media.camera | tr -d '\r' | grep -cE 'Client package: .*jarvis|Client Package Name: .*jarvis' || true), microphone $(adb shell dumpsys audio | tr -d '\r' | grep -cE 'rec start|session:.*jarvis' || true), keyboard $(adb shell dumpsys input_method | tr -d '\r' | grep -m1 -oE 'mInputShown=[a-z]+' || true)"; adb shell dumpsys media.camera | tr -d '\r' | grep -E "(CONNECT|DISCONNECT) device" | head -4 || true; echo "STRESS windows:"; adb shell dumpsys window | grep -E "mCurrentFocus|mFocusedApp|mFocusedWindow|imeLayeringTarget" | head -6; adb logcat -b events -d | grep -E "wm_(pause|resume|stop|start|restart|on_|set_resumed|relaunch|task_to|finish)|input_focus" | tail -40
  grep -nE "% .*(jarvis|deskclock|webview|system_server|systemui|surfaceflinger|TOTAL)" "$2" | head -24; f=$(adb shell "ls -t /data/anr 2>/dev/null" | tr -d "\r" | head -1); [ -z "$f" ] || { echo "STRESS main threads from $f:"; adb shell "cat /data/anr/$f" | tr -d "\r" | awk '/^----- pid|^Cmd line/{print} /^"(main|CrRendererMain|RenderThread|[^"]*(InProcGp|Gpu|Viz)[^"]*)"/{p=1;n=0} p{print; if(++n>34||/^$/)p=0}' | head -260; }; }
# Android has faults of its own on a test phone: its home screen crashes, or it leaves an app hidden after two quick changes between apps. Its own clock stops in the
# same way with the same touches. Those are named and the order is repeated. An app that waits for nothing ("nativePollOnce") is not frozen. Anything else counts.
# No pipes into something that stops reading early: with "pipefail" those count as failed, and the answer turns around.
ours() {
  local log trace f main; log=$(adb logcat -d); ! grep -qE "CRASH: $app" "$1" || return 0; ! grep -q "Process: $app" <<< "$(grep -A2 "FATAL EXCEPTION" <<< "$log")" || return 0
  grep -q "NOT RESPONDING: $app" "$1" || return 1; grep -q "does not have a focused window" <<< "$(grep -A3 "^ANR in $app" "$1")" || return 0
  f=$(adb shell "ls -t /data/anr 2>/dev/null | head -1" | tr -d "\r"); [ -n "$f" ] || return 0; trace=$(adb shell "cat /data/anr/$f" | tr -d "\r")
  main=$(awk -v a="Cmd line: $app" '$0==a{p=1} /^Cmd line:/&&$0!=a{p=0} p&&/^"main"/{m=1} m&&/^$/{m=0;p=0} m{print}' <<< "$trace"); ! grep -q "nativePollOnce" <<< "$main"
}
# A crash always counts, and so does a freeze on a phone that is not kept busy. Beside busy programs the imitated graphics chip itself stutters now and then, so there
# a freeze counts when the same touches bring it about a second time.
for seed in "$@"; do
  froze=0
  for try in 1 2 3 4; do
    t="$out/monkey-$seed-$try.txt"; adb logcat -c; adb shell monkey -p $app --throttle 40 --pct-syskeys 0 --pct-appswitch 5 -s "$seed" -v 4000 > "$t" 2>&1 || true
    if grep -q "Events injected: 4000" "$t" && ! ours "$t"; then echo "CARE 4000 random touches and keys, order $seed: no crash, no freeze"; break; fi
    why "$seed" "$t" || true
    if ours "$t"; then
      if [ "${STRESS_LOAD:-0}" != 0 ] && [ $froze = 0 ] && ! grep -qE "CRASH: $app" "$t"; then froze=1; echo "FROZE order $seed, try $try: once, beside busy programs. The same touches again."; else echo "FAULT order $seed: the app itself stopped"; bad=1; fi
    else echo "CARE order $seed, try $try: a fault of Android, not of the app. Once more."; [ $try != 4 ] || { echo "FAULT order $seed: never finished"; bad=1; }; fi
    adb shell am force-stop $app; adb shell monkey -p $app -c android.intent.category.LAUNCHER 1 > /dev/null 2>&1 || true; sleep 20; [ $bad = 0 ] || break
  done
done
[ $bad = 0 ]
