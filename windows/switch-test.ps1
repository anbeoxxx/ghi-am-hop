# Windows PowerShell, after a Release build. Block scans so no real audio opens.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$type = [Reflection.Assembly]::LoadFrom((Resolve-Path 'windows/bin/Release/net48/GAH.exe').Path).GetType('AudioBridge')
$form = New-Object Windows.Forms.Form
$bridge = $type.GetConstructors()[0].Invoke(@($form.PSObject.BaseObject, [Action[string]]{}))
function Get-BridgeField($name) { $type.GetField($name, [Reflection.BindingFlags]'NonPublic,Instance') }
function Assert-Source($command, $expected) {
    $bridge.Command('"' + $command + '"')
    if ((Get-BridgeField selected).GetValue($bridge) -ne $expected) { throw $command }
}
try {
    (Get-BridgeField scanning).SetValue($bridge, $true)
    $flags = [Reflection.BindingFlags]'NonPublic,Instance'
    $fallbackTest = $type.GetMethod('ShouldFallback', $flags)
    foreach ($ms in 0..50) {
        if ($fallbackTest.Invoke($bridge, @([single]0.00001, [long]($ms * 100)))) { throw 'Dither triggered fallback' }
    }
    foreach ($ms in 5100,5200,5300) {
        if ($fallbackTest.Invoke($bridge, @([single]0.01, [long]$ms)) -ne ($ms -eq 5300)) { throw 'Silent PCM fallback' }
    }
    $session = $type.GetMethod('SessionRoute', $flags)
    $app = [Activator]::CreateInstance($session.GetParameters()[0].ParameterType)
    $app.id = 'ms-teams.exe'
    $app.level = 0.01
    $app.GetType().GetField('device', $flags).SetValue($app, 'B')
    $outputs = [Activator]::CreateInstance($session.GetParameters()[1].ParameterType)
    foreach ($key in 'A','B') {
        $speaker = [Activator]::CreateInstance($outputs.GetType().GetGenericArguments()[1])
        $speaker.id = $key
        $speaker.isDefault = ($key -eq 'A')
        $outputs.Add($key, $speaker)
    }
    (Get-BridgeField route).SetValue($bridge, 'A')
    if ($session.Invoke($bridge, @($app, $outputs)) -ne 'B') { throw 'Expected non-default Teams device' }
    'Threshold and Teams route OK'
    $allowed = (Get-BridgeField commands).GetValue($bridge)
    $allowed['"gah:app:test.exe"'] = 'test.exe'
    $allowed['"gah:device:A"'] = 'device:A'
    foreach ($i in 1..20) {
        Assert-Source gah:app:test.exe test.exe
        (Get-BridgeField pid).SetValue($bridge, 123)
        (Get-BridgeField fallback).SetValue($bridge, $true)
        (Get-BridgeField route).SetValue($bridge, 'old')
        Assert-Source gah:device:B test.exe
        Assert-Source gah:device:A device:A
        foreach ($name in 'pid','route','fallback') {
            if ((Get-BridgeField $name).GetValue($bridge)) { throw $name }
        }
        Assert-Source gah:app:other.exe device:A
        Assert-Source gah:unknown device:A
        Assert-Source gah:all all
        Assert-Source gah:mic $null
    }
    Assert-Source gah:device:A device:A
    $poll = (Get-BridgeField poll).GetValue($bridge)
    $tick = $poll.GetType().GetMethod('OnTick', [Reflection.BindingFlags]'NonPublic,Instance')
    $type.GetMethod('Fail', [Reflection.BindingFlags]'NonPublic,Instance').Invoke($bridge, $null)
    $tick.Invoke($poll, @([EventArgs]::Empty))
    if ((Get-BridgeField reported).GetValue($bridge)) { throw 'Transient error' }
    (Get-BridgeField failedSince).SetValue($bridge, [long]0)
    Start-Sleep -Milliseconds 2050
    $tick.Invoke($poll, @([EventArgs]::Empty))
    if (!(Get-BridgeField reported).GetValue($bridge)) { throw 'Persistent error' }
    $type.GetMethod('Emit', [Reflection.BindingFlags]'NonPublic,Instance').Invoke($bridge, @('AAA='))
    if ((Get-BridgeField reported).GetValue($bridge)) { throw 'Recovery' }
    $bridge.Navigate()
    Assert-Source gah:device:A $null
    'Audio commands OK'
} finally {
    $bridge.Dispose()
    $form.Dispose()
}
