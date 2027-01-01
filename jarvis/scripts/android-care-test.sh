#!/usr/bin/env bash
# What the installed release build costs the phone: processor, memory, wake locks and background work, in front and after it is left. $1: folder for results.
set -euo pipefail
out=$1; app=ventures.orion.jarvis; hz=100
adb root > /dev/null 2>&1; sleep 4; adb wait-for-device
adb shell pm grant $app android.permission.CAMERA; adb shell pm grant $app android.permission.RECORD_AUDIO
bad=0; fault() { note "FAULT $*"; bad=1; }
pids() { adb shell "ps -A -o PID,NAME" | tr -d '\r' | awk '/ventures.orion.jarvis|webview:sandboxed/{print $1}'; }
ticks() { local t=0 x; for p in $(pids); do x=$(adb shell "cat /proc/$p/stat 2>/dev/null" | tr -d '\r' | sed 's/.*) //' | awk '{print $12+$13}'); t=$((t + ${x:-0})); done; echo $t; }
cpu() { local a b; a=$(ticks); sleep "$1"; b=$(ticks); awk -v d=$((b - a)) -v s="$1" -v h=$hz 'BEGIN{printf "%.1f", d*100/h/s}'; }
mem() { local t=0 x; for p in $(pids); do x=$(adb shell dumpsys meminfo "$p" | tr -d '\r' | awk '/TOTAL PSS:/{print $3; exit}'); t=$((t + ${x:-0})); done; echo $((t / 1024)); }
note() { echo "CARE $*" | tee -a "$out/care.txt"; }
adb shell input tap 5 400; sleep 1; note "in front, just touched, sensors off: $(cpu 8)% of one core"; sleep 15; f=$(cpu 20); adb shell top -H -b -n 2 -d 5 -m 14 -o PID,TID,%CPU,CMD,NAME 2>/dev/null | tr -d '\r' | grep -E 'jarvis|webview|PID' | tail -12 | sed 's/^/CARE busiest: /' | tee -a "$out/care.txt" || true; note "in front, unused, sensors off: $f% of one core, $(mem) MB"
awk -v c="$f" 'BEGIN{exit !(c < 40)}' || fault "JARVIS works too hard when it has nothing to do"
adb shell dumpsys gfxinfo $app | tr -d '\r' | grep -E "Total frames|Janky frames:|90th|99th" | sed 's/^/CARE /' | tee -a "$out/care.txt" || true
adb logcat -c; adb shell input keyevent KEYCODE_HOME
timeout 90 bash -c 'until adb logcat -d -s Jarvis | grep -q "memory was given back"; do sleep 2; done' || fault "The speech memory was not given back"
sleep 10; c=$(cpu 40); m=$(mem); note "left for a minute: $c% of one core, $m MB"
awk -v c="$c" 'BEGIN{exit !(c < 1.5)}' || fault "JARVIS keeps working in the background"
locks=$(adb shell dumpsys power | tr -d '\r' | awk '/^Wake Locks/{p=1} /^Suspend Blockers/{p=0} p' | grep -c "$app" || true); uid=$(adb shell dumpsys package $app | tr -d '\r' | sed -n 's/.*\(userId\|appId\)=\([0-9]*\).*/\2/p' | head -1)
adb shell dumpsys activity services $app | tr -d "\r" | grep "ServiceRecord" | sed "s/^/CARE service: /" | tee -a "$out/care.txt" || true
# Android's web view keeps its page process as a bound "SandboxedProcessService" under the app's name while the app is in memory. That one is expected; any other service is a fault.
svc=$(adb shell dumpsys activity services $app | grep -E "ServiceRecord\{[^ ]+ u[0-9]+ $app/" | grep -vcE "/org\.chromium\.content\.app\.SandboxedProcessService[0-9]+:" || true); jobs=$(adb shell dumpsys jobscheduler | grep -c "JOB.*$app" || true); al=$(adb shell dumpsys alarm | grep -cE "^ +(RTC|ELAPSED).*$app" || true)
rec=$(adb shell dumpsys audio | grep -c "pack:$app.*rec start" || true); cam=$(adb shell dumpsys media.camera | tr -d '\r' | grep -c "Client Package Name: $app" || true)
note "in the background: $locks wake locks, $svc services of its own, $jobs jobs, $al alarms, camera users $cam (user $uid)"; [ "$locks$svc$jobs$al$cam" = 00000 ] || fault "something is left in the background"
adb logcat -c; adb shell am start -n $app/.MainActivity > /dev/null; timeout 60 bash -c 'until adb logcat -d -s Jarvis | grep -q "Speech is ready"; do sleep 1; done'; note "back again: $(adb logcat -d -s Jarvis | grep -o 'Speech is ready.*' | tail -1)"
note "storage: $(adb shell du -sk /data/data/$app | awk '{print int($1/1024)}') MB of data, $(adb shell "du -sk \$(dirname \$(pm path $app | sed 's/package://'))" | awk '{print int($1/1024)}') MB installed"
# Thousands of random touches, turns and keys, in three different orders. It must neither crash nor stop answering. If it does: who stopped, why, and where its main thread was.
why() { echo "STRESS order $1 stopped. Cause:"; grep -nE "NOT RESPONDING|CRASH|^ANR in|^// (Short|Long) Msg|Reason:|^Load:|Events injected" "$2" | head -20; adb logcat -d | grep -E "ANR in|Reason:|Input dispatching|FATAL|Fatal signal|am_anr|Slow (operation|dispatch)|lowmemorykiller|onTrimMemory" | tail -25; adb logcat -d -s Jarvis | tail -8
  grep -nE "% .*(jarvis|webview|system_server|systemui|surfaceflinger|TOTAL)" "$2" | head -24; f=$(adb shell "ls -t /data/anr 2>/dev/null" | tr -d "\r" | head -1); [ -z "$f" ] || { echo "STRESS main threads from $f:"; adb shell "cat /data/anr/$f" | tr -d "\r" | awk '/^----- pid|^Cmd line/{print} /^"(main|CrRendererMain|RenderThread)"/{p=1;n=0} p{print; if(++n>34||/^$/)p=0}' | head -150; }; }
for seed in 11 12 13; do t="$out/monkey-$seed.txt"; adb logcat -c; adb shell monkey -p $app --throttle 40 --pct-syskeys 0 --pct-appswitch 5 -s $seed -v 4000 > "$t" 2>&1 || { why $seed "$t"; exit 1; }
  ! adb logcat -d | grep -E "FATAL EXCEPTION|ANR in $app" || { why $seed "$t"; exit 1; }; grep -q "Events injected: 4000" "$t"; note "4000 random touches and keys, order $seed: no crash, no freeze"; done
[ $bad = 0 ]
