# Creates and starts an Android emulator, and waits until it is up. Sourced; needs $out, $img (system image) and $sdk.
export ANDROID_AVD_HOME="${RUNNER_TEMP:-/tmp}/avd"; mkdir -p "$ANDROID_AVD_HOME"
for n in 1 2 3 4; do (yes || true) 2>/dev/null | sdkmanager --install emulator platform-tools "$img" > /dev/null && break; [ $n != 4 ] || { echo "The system image could not be downloaded."; exit 1; }; sleep 15; done # large downloads break off now and then
echo no | avdmanager create avd -n jarvis -k "$img"${device:+ -d $device} --force > /dev/null
printf 'hw.ramSize=4096\nhw.camera.front=emulated\nhw.camera.back=emulated\ndisk.dataPartition.size=6G\n' >> "$ANDROID_AVD_HOME/jarvis.avd/config.ini"
emulator -avd jarvis -no-window -no-snapshot -no-boot-anim -gpu swiftshader -memory 4096 -cores 4 > "$out/emulator.log" 2>&1 &
emu=$!
trap 'timeout 20 adb logcat -d > "$out/logcat.txt" 2>/dev/null || true; kill $emu 2>/dev/null || true' EXIT
for i in $(seq 1 180); do
  kill -0 $emu 2>/dev/null || { echo "The emulator stopped:"; tail -40 "$out/emulator.log"; exit 1; }
  [ "$(timeout 10 adb shell getprop sys.boot_completed 2>/dev/null | tr -d "\r")" = 1 ] && break; [ "$i" = 180 ] && { tail -40 "$out/emulator.log"; exit 1; }; sleep 2
done; echo "Android is up."
