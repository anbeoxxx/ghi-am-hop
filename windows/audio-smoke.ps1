# Run with Windows PowerShell (STA, .NET Framework) after the packaged app smoke.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$bin = (Resolve-Path 'smoke/GAH').Path
$env:PATH = "$bin;$env:PATH"
Add-Type -Path "$bin/Microsoft.Web.WebView2.Core.dll"
Add-Type -Path "$bin/Microsoft.Web.WebView2.WinForms.dll"
function Wait-WebViewTask($task) {
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    while (!$task.IsCompleted) {
        if ([DateTime]::UtcNow -gt $deadline) { throw 'WebView2 timeout' }
        [System.Windows.Forms.Application]::DoEvents()
        Start-Sleep -Milliseconds 20
    }
    $task.GetAwaiter().GetResult()
}
$form = New-Object System.Windows.Forms.Form
$view = New-Object Microsoft.Web.WebView2.WinForms.WebView2
$view.Dock = 'Fill'
$form.Controls.Add($view)
$form.Show()
try {
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --autoplay-policy=no-user-gesture-required'
    $profile = Join-Path $env:TEMP ([Guid]::NewGuid().ToString())
    $envTask = [Microsoft.Web.WebView2.Core.CoreWebView2Environment]::CreateAsync($null,$profile,$null)
    $environment = Wait-WebViewTask $envTask
    Wait-WebViewTask ($view.EnsureCoreWebView2Async($environment))
    $core = $view.CoreWebView2
    $core.SetVirtualHostNameToFolderMapping('audio.test',(Resolve-Path web).Path,1)
    Wait-WebViewTask ($core.AddScriptToExecuteOnDocumentCreatedAsync('window.gahAudioVersion=1'))
    $core.Navigate('https://audio.test/index.html?mock=1')
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    do {
        if ([DateTime]::UtcNow -gt $deadline) { throw 'Missing source control' }
        $ready = Wait-WebViewTask ($core.ExecuteScriptAsync('!!document.getElementById("source")'))
    } until ($ready -eq 'true')
    # Feed only a synthesized tone through the same worklet and recording path.
    $script = @'
(async () => {
  const {appInput}=await import('./input.mjs')
  const ctx=new AudioContext({sampleRate:16000})
  await ctx.resume()
  await ctx.audioWorklet.addModule('./pcm.js')
  const pcm=new AudioWorkletNode(ctx,'pcm',{numberOfOutputs:0})
  let loud=0
  pcm.port.onmessage=e=>{if(Math.max(...new Int16Array(e.data))>7000)loud++}
  const input=await appInput(ctx,pcm,{id:'all',level(){}})
  const rec=new MediaRecorder(input.stream,{mimeType:'audio/webm;codecs=opus'})
  window.beginTest=async()=>{
    const file=new Promise(resolve=>rec.ondataavailable=e=>resolve(e.data))
    rec.start()
    await new Promise(resolve=>window.endTest=resolve)
    rec.stop()
    const audio=await ctx.decodeAudioData(await (await file).arrayBuffer())
    window.__gahSmokeResult={loud,duration:audio.duration,peak:audio.getChannelData(0).reduce((p,x)=>Math.max(p,x),0)}
    input.close()
    await ctx.close()
  }
})().catch(e=>window.__gahSmokeResult={error:e.name})
'@
    Wait-WebViewTask ($core.ExecuteScriptAsync($script))
    $samples = New-Object 'Int16[]' 1600
    for ($i=0; $i -lt 1600; $i++) { $samples[$i] = 8000 * [Math]::Sin($i * [Math]::PI / 8) }
    $bytes = New-Object 'Byte[]' 3200
    [Buffer]::BlockCopy($samples,0,$bytes,0,3200)
    $packet = ConvertTo-Json -Compress @{pcm=[Convert]::ToBase64String($bytes)}
    $started = $false
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    do {
        if ([DateTime]::UtcNow -gt $deadline) { throw 'Audio test timeout' }
        if (!$started -and (Wait-WebViewTask ($core.ExecuteScriptAsync('!!window.beginTest'))) -eq 'true') {
            $form.WindowState = 'Minimized'
            $started = $true
            Wait-WebViewTask ($core.ExecuteScriptAsync('void beginTest().catch(e=>window.__gahSmokeResult={error:e.name})'))
            # Drive the clock from Windows like AudioBridge. Background JS timers can be throttled.
            $clock = [Diagnostics.Stopwatch]::StartNew()
            for ($i=0; $i -lt 25; $i++) {
                $core.PostWebMessageAsJson($packet)
                while ($clock.ElapsedMilliseconds -lt (($i+1)*100)) {
                    [System.Windows.Forms.Application]::DoEvents()
                    Start-Sleep -Milliseconds 5
                }
            }
            Wait-WebViewTask ($core.ExecuteScriptAsync('endTest()'))
        }
        Start-Sleep -Milliseconds 100
        $response = Wait-WebViewTask ($core.ExecuteScriptAsync('window.__gahSmokeResult'))
    } until ($response -and $response -ne 'null')
    Write-Output $response
    $stats = ConvertFrom-Json $response
    if ($form.WindowState -ne 'Minimized' -or $stats.loud -lt 20 -or $stats.duration -lt 2 -or $stats.duration -gt 3.5 -or $stats.peak -lt 0.15) {
        throw 'Minimized recording failed'
    }
} finally { $form.Dispose() }
