# Bật bộ thu GAH Online bằng cáp, dùng khi không tự ghép được trên máy tính bảng.
# Chạy: powershell -ExecutionPolicy Bypass -File bat-bo-thu.ps1
$ErrorActionPreference = "Stop"
$pkg = "vn.stan.ghiamhop.online"
$adb = (Get-Command adb -ErrorAction SilentlyContinue).Source
if (-not $adb) { $adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" }
if (-not (Test-Path $adb)) { Write-Host "Khong thay adb. Cai Android Platform Tools truoc."; exit 1 }
$devices = @(& $adb devices | Select-String "\tdevice$")
if ($devices.Count -ne 1) { Write-Host "Cam dung mot may, mo khoa va bam Allow USB debugging. Dang thay: $($devices.Count)"; exit 1 }
$path = (& $adb shell pm path $pkg) -replace "package:", "" | Select-Object -First 1
if (-not $path) { Write-Host "Chua cai GAH Online."; exit 1 }
$path = $path.Trim()
$bytes = New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$token = -join ($bytes | ForEach-Object { $_.ToString("x2") })
& $adb shell pm grant $pkg android.permission.WRITE_SECURE_SETTINGS
& $adb shell am start -W -n "$pkg/vn.stan.ghiamhop.tap.TokenActivity" --es token $token | Out-Null
& $adb shell "pkill -f 'tap[.]Daemon'; sleep 1; GAH_TOKEN=$token GAH_APP=$pkg CLASSPATH='$path' setsid nohup app_process / vn.stan.ghiamhop.tap.Daemon < /dev/null > /data/local/tmp/gah-online.log 2>&1 &"
Start-Sleep 4
$log = & $adb shell cat /data/local/tmp/gah-online.log
if ($log -match "listening") { Write-Host "San sang. Mo GAH Online, chon Hop online." }
else { Write-Host "Bo thu chua chay:"; $log; exit 1 }
