#!/usr/bin/env bash
# Thousands of random touches, turns and keys in the running app, in several orders. It must neither crash nor stop answering.
# If it does, says who stopped, why, and where its main thread was. $1: folder for results, then the orders (any numbers).
set -euo pipefail
out=$1; shift; app=${STRESS_APP:-ventures.orion.jarvis}; bad=0
why() { echo "STRESS order $1 stopped. Cause:"; grep -nE "NOT RESPONDING|CRASH|^ANR in|^// (Short|Long) Msg|Reason:|^Load:|Events injected" "$2" | head -20; adb logcat -d | grep -E "ANR in|Reason:|Input dispatching|FATAL|Fatal signal|am_anr|Slow (operation|dispatch)|lowmemorykiller|onTrimMemory" | tail -25; adb logcat -d -s Jarvis | tail -8; echo "STRESS windows:"; adb shell dumpsys window | grep -E "mCurrentFocus|mFocusedApp|mFocusedWindow|imeLayeringTarget" | head -6; adb logcat -b events -d | grep -E "wm_(pause|resume|stop|start|restart|on_|set_resumed|relaunch|task_to|finish)|input_focus" | tail -40
  grep -nE "% .*(jarvis|deskclock|webview|system_server|systemui|surfaceflinger|TOTAL)" "$2" | head -24; f=$(adb shell "ls -t /data/anr 2>/dev/null" | tr -d "\r" | head -1); [ -z "$f" ] || { echo "STRESS main threads from $f:"; adb shell "cat /data/anr/$f" | tr -d "\r" | awk '/^----- pid|^Cmd line/{print} /^"(main|CrRendererMain|RenderThread)"/{p=1;n=0} p{print; if(++n>34||/^$/)p=0}' | head -150; }; }
for seed in "$@"; do
  t="$out/monkey-$seed.txt"; adb logcat -c; ok=1; adb shell monkey -p $app --throttle 40 --pct-syskeys 0 --pct-appswitch 5 -s "$seed" -v 4000 > "$t" 2>&1 || ok=
  ! adb logcat -d | grep -E "FATAL EXCEPTION|ANR in $app" || ok=; grep -q "Events injected: 4000" "$t" || ok=
  if [ -n "$ok" ]; then echo "CARE 4000 random touches and keys, order $seed: no crash, no freeze"; else why "$seed" "$t" || true; bad=1; adb shell am force-stop $app; adb shell monkey -p $app -c android.intent.category.LAUNCHER 1 > /dev/null 2>&1 || true; sleep 20; fi
done
[ $bad = 0 ]
