#!/usr/bin/env bash
# Thử bộ thu trên máy ảo: quyền shell, chép tiếng cuộc gọi, rồi tự ghép Wireless debugging.
set -uo pipefail
APK=$1; OUT=$2; PKG=vn.stan.ghiamhop.online
mkdir -p "$OUT"
shot() { # in ảnh nhỏ vào log để xem được mà không cần tải artifact
  adb exec-out screencap -p > "$OUT/$1.png"
  python3 -c 'import sys;from PIL import Image;i=Image.open(sys.argv[1]).convert("RGB");i.thumbnail((1100,1100));i.save(sys.argv[2],quality=45)' "$OUT/$1.png" /tmp/s.jpg &&
    echo "ANH $1 $(base64 -w0 /tmp/s.jpg) HET"
}
adb wait-for-device
adb install -r -g "$APK" || exit 1
adb logcat -c
TOKEN=$(openssl rand -hex 32)
adb shell am start -W -n $PKG/vn.stan.ghiamhop.tap.TokenActivity --es token "$TOKEN"
sleep 2
CP=$(adb shell pm path $PKG | sed 's/package://' | tr -d '\r')
daemon() { adb shell "GAH_TOKEN=$TOKEN GAH_APP=$PKG CLASSPATH=$CP setsid nohup app_process / vn.stan.ghiamhop.tap.Daemon < /dev/null > /data/local/tmp/gah-online.log 2>&1 &"; }
bench() { adb shell "GAH_TOKEN=$TOKEN CLASSPATH=$CP app_process / vn.stan.ghiamhop.tap.Bench $*"; }
daemon; sleep 5
bench tone 14 & sleep 3
bench probe | tee "$OUT/bench.txt"; wait
adb shell cat /data/local/tmp/gah-online.log | tee "$OUT/daemon.txt"
grep -q '^PASS' "$OUT/bench.txt"; A=$?

adb shell am start -W -n $PKG/vn.stan.ghiamhop.MainActivity; sleep 8; shot app
echo "== ghep"
adb shell pkill -f "'tap[.]Daemon'"
adb shell svc wifi enable
adb shell settings put global development_settings_enabled 1
adb shell settings put global adb_enabled 1
ui() { adb shell uiautomator dump /sdcard/u.xml > /dev/null 2>&1; adb shell cat /sdcard/u.xml; }
tap() { # chạm vào mục có chữ khớp
  ui | python3 -c '
import re,sys
x=sys.stdin.read()
for m in re.finditer(r"<node [^>]*>",x):
    n=m.group(0)
    if re.search(r"text=\"("+sys.argv[1]+")\"",n):
        a,b,c,d=map(int,re.search(r"bounds=\"\[(\d+),(\d+)\]\[(\d+),(\d+)\]\"",n).groups())
        print((a+c)//2,(b+d)//2); break' "$1" > /tmp/xy
  [ -s /tmp/xy ] && adb shell input tap $(cat /tmp/xy)
}
for i in $(seq 1 20); do adb shell dumpsys wifi | grep -q 'mWifiInfo.*Supplicant state: COMPLETED' && break; sleep 1; done
adb shell settings put global adb_wifi_enabled 1; sleep 3
tap 'Always allow on this network'; sleep 1; tap 'Allow|ALLOW'; sleep 2
adb shell settings get global adb_wifi_enabled
adb shell am start -a android.settings.APPLICATION_DEVELOPMENT_SETTINGS; sleep 3
for i in $(seq 1 12); do ui | grep -q 'text="Wireless debugging"' && break; adb shell input swipe 300 1000 300 500 300; sleep 1; done
tap 'Wireless debugging'; sleep 3
tap 'Pair device with pairing code'; sleep 4; shot pair
CODE=$(ui | grep -o 'text="[0-9]\{6\}"' | head -1 | grep -o '[0-9]\{6\}')
echo "co ma: ${#CODE}"
B=1
if [ -n "$CODE" ]; then
  adb logcat -c
  adb shell am broadcast --receiver-foreground -n $PKG/vn.stan.ghiamhop.tap.PairBench --es code "$CODE"
  for i in $(seq 1 60); do adb logcat -d -s GAHBench | grep RESULT && break; sleep 1; done
  adb logcat -d -s GAHBench GAHOnline | tee "$OUT/pair.txt"
  grep -q 'RESULT ready' "$OUT/pair.txt"; B=$?
  # Chạy lại bằng đúng bộ thu do app tự bật.
  bench tone 14 & sleep 3
  bench probe | tail -2 | tee "$OUT/bench2.txt"; wait
  adb shell "pkill -f 'tap[.]Daemon'"; sleep 1
  adb logcat -c
  adb shell am broadcast --receiver-foreground -n $PKG/vn.stan.ghiamhop.tap.PairBench
  for i in $(seq 1 60); do adb logcat -d -s GAHBench | grep RESULT && break; sleep 1; done
fi
adb shell am start -W -n $PKG/vn.stan.ghiamhop.MainActivity; sleep 6
echo "== ghi thu"
adb logcat -c
bench tone 45 &
adb shell am broadcast --receiver-foreground -n $PKG/vn.stan.ghiamhop.tap.PairBench --es record 1
sleep 8; shot ghi
adb shell "pkill -f 'tap[.]Daemon'"; sleep 3; shot mat
for i in $(seq 1 75); do adb logcat -d -s GAHBench | grep -q RECORD && break; sleep 1; done
adb logcat -d -s GAHBench | tee "$OUT/record.txt"
adb shell run-as $PKG cat files/online-log.txt | tail -60
D=$(grep -o 'duration=[0-9]*' "$OUT/record.txt" | tail -1 | cut -d= -f2)
[ "${D:-0}" -gt 29000 ] && [ "${D:-0}" -lt 35000 ]; C=$?
wait
tap 'Bộ thu'; sleep 3; shot bo-thu
adb logcat -d -t 3000 > "$OUT/logcat.txt"
grep -n -A12 'FATAL EXCEPTION' "$OUT/logcat.txt"
echo "ket qua: thu tieng=$A tu ghep=$B ghi=$C (0 la dat)"
[ "$A" = 0 ] && [ "$B" = 0 ] && [ "$C" = 0 ]
