param(
    [Parameter(Mandatory)][string]$Adb,
    [Parameter(Mandatory)][string]$OutputDir,
    [string]$Apk = (Join-Path $PSScriptRoot 'gah-thu.apk')
)
$ErrorActionPreference = 'Stop'
function Invoke-TrialAdb {
    & $Adb @args
    if ($LASTEXITCODE -ne 0) { throw "adb failed ($LASTEXITCODE)" }
}
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
Invoke-TrialAdb install -r $Apk
$pkg = 'vn.stan.ghiamhop.thu'
$base = Invoke-TrialAdb shell pm path $pkg | Where-Object { $_ -match '^package:/[\w./=~-]+/base\.apk$' } | Select-Object -First 1
if (!$base) { throw 'Missing base.apk' }
$path = $base.Substring(8)
$remote = '/data/local/tmp/gahthu'
Invoke-TrialAdb shell "CLASSPATH=$path app_process / $pkg.Shell"
Invoke-TrialAdb pull "$remote/." $OutputDir
if (!(Test-Path -LiteralPath (Join-Path $OutputDir 'bang.txt'))) { throw 'Missing bang.txt' }
Invoke-TrialAdb shell rm -rf /data/local/tmp/gahthu
