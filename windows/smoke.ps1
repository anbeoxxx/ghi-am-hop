$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path smoke/GAH/GAH.exe).Path
$log = "$env:LOCALAPPDATA/GAH/log.txt"
$link = Join-Path ([Environment]::GetFolderPath('Programs')) 'GAH.lnk'
$app = Start-Process $exe -ArgumentList '--mock' -PassThru
try {
    $deadline = (Get-Date).AddSeconds(90)
    do {
        Start-Sleep -Seconds 1
        if ($app.HasExited) { throw "Exit $($app.ExitCode)" }
        if (Test-Path $log) {
            $lines = Get-Content $log
            if ($lines -match 'mock-ready') { break }
            if ($lines -match 'load-error') { throw 'Page load failed' }
        }
    } while ((Get-Date) -lt $deadline)
    if (!($lines -match 'mock-ready')) { throw 'Timeout waiting for mock' }
    if (!(Test-Path $link)) { throw 'Missing shortcut' }
    $shell = New-Object -ComObject WScript.Shell
    if ($shell.CreateShortcut($link).TargetPath -ne $exe) { throw 'Wrong shortcut target' }
    $folder = (New-Object -ComObject Shell.Application).Namespace((Split-Path $link))
    if ($folder.ParseName('GAH.lnk').ExtendedProperty('System.AppUserModel.ID') -ne 'Anbeoxxx.GAH') {
        throw 'Wrong AppUserModelID'
    }
} finally {
    if (Test-Path $log) { Copy-Item $log smoke.log; Get-Content $log }
    try {
        Add-Type -AssemblyName System.Drawing
        Add-Type @'
using System;
using System.Runtime.InteropServices;
public class Capture {
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out System.Drawing.Rectangle rect);
}
'@ -ReferencedAssemblies System.Drawing.Primitives
        $app.Refresh()
        $r = [Drawing.Rectangle]::Empty
        if ([Capture]::GetWindowRect($app.MainWindowHandle, [ref]$r)) {
            $bmp = [Drawing.Bitmap]::new($r.Width - $r.X, $r.Height - $r.Y)
            $g = [Drawing.Graphics]::FromImage($bmp)
            $g.CopyFromScreen($r.Location, [Drawing.Point]::Empty, $bmp.Size)
            $bmp.Save("$PWD/smoke.png")
            $g.Dispose()
            $bmp.Dispose()
        }
    } catch { Write-Warning $_ }
    if (!$app.HasExited) { Stop-Process -Id $app.Id }
}
