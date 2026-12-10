# Run in a disposable interactive Windows session. Publish only tagged fixture metadata.
param([Parameter(Mandatory=$true)][string]$Evidence)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
. (Join-Path $root 'tools/native-media-gsmtc-common.ps1')
$null=[Windows.Media.Playback.MediaPlayer,Windows.Media.Playback,ContentType=WindowsRuntime]
$null=[Windows.Media.SystemMediaTransportControlsTimelineProperties,Windows.Media,ContentType=WindowsRuntime]
$null=[Windows.Media.MediaPlaybackStatus,Windows.Media,ContentType=WindowsRuntime]
$null=[Windows.Media.MediaPlaybackType,Windows.Media,ContentType=WindowsRuntime]
$dir=[IO.Path]::GetFullPath($Evidence)
$null=New-Item -ItemType Directory -Force -Path $dir
$title='Omni fixture track'
$artist='Omni fixture artist'
$player=$null
$capture=$null
function Publish-Fixture([string]$Status,[int]$Position) {
    $controls=$script:player.SystemMediaTransportControls
    $controls.IsEnabled=$true
    $controls.IsPlayEnabled=$true
    $controls.IsPauseEnabled=$true
    $updater=$controls.DisplayUpdater
    $updater.Type=[Windows.Media.MediaPlaybackType]::Music
    $updater.MusicProperties.Title=$title
    $updater.MusicProperties.Artist=$artist
    $updater.Update()
    $timeline=[Windows.Media.SystemMediaTransportControlsTimelineProperties]::new()
    $timeline.StartTime=[TimeSpan]::Zero
    $timeline.MinSeekTime=[TimeSpan]::Zero
    $timeline.MaxSeekTime=[TimeSpan]::FromSeconds(120)
    $timeline.EndTime=[TimeSpan]::FromSeconds(120)
    $timeline.Position=[TimeSpan]::FromSeconds($Position)
    $controls.UpdateTimelineProperties($timeline)
    $controls.PlaybackStatus=[Windows.Media.MediaPlaybackStatus]$Status
}
function Find-Fixture {
    $manager=Get-Manager
    foreach ($session in $manager.GetSessions()) {
        try {
            $properties=Await-Operation ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
            if ($properties.Title -ceq $title -and $properties.Artist -ceq $artist) {
                $session.SourceAppUserModelId
            }
        } catch { continue }
    }
}
try {
    $player=[Windows.Media.Playback.MediaPlayer]::new()
    $player.CommandManager.IsEnabled=$false
    Publish-Fixture 'Playing' 5
    $app=$null
    for ($i=0;$i -lt 20;$i++) {
        $matches=@(Find-Fixture)
        if ($matches.Count -gt 1) { throw 'Ambiguous fixture session.' }
        if ($matches.Count -eq 1) { $app=$matches[0]; break }
        Start-Sleep -Milliseconds 500
    }
    if (-not $app -or $app.Contains('"')) { throw 'No eligible WinRT fixture session.' }
    $app | Set-Content -Encoding UTF8 (Join-Path $dir 'source-id.txt')
    $output=Join-Path $dir 'observations.jsonl'
    $recorder=Join-Path $root 'tools/native-media-gsmtc.ps1'
    $capture=Start-Process -FilePath "$PSHOME\powershell.exe" -ArgumentList @(
        '-NoProfile','-NonInteractive','-File',('"' + $recorder + '"'),
        '-App',('"' + $app + '"'),'-Output',('"' + $output + '"'),'-Minutes','2','-AllowCapture'
    ) -RedirectStandardOutput (Join-Path $dir 'recorder.log') -RedirectStandardError (Join-Path $dir 'recorder-error.log') -PassThru
    # Retain the native process handle before the child exits; otherwise .NET may
    # no longer be able to retrieve its exit code from a Start-Process wrapper.
    $null=$capture.Handle
    Start-Sleep -Seconds 12
    Publish-Fixture 'Paused' 15
    Start-Sleep -Seconds 12
    Publish-Fixture 'Playing' 45
    Start-Sleep -Seconds 12
    $player.Dispose()
    $player=$null
    $absent=$false
    for ($i=0;$i -lt 12;$i++) {
        if (@(Find-Fixture).Count -eq 0) { $absent=$true; break }
        Start-Sleep -Milliseconds 500
    }
    if (-not $absent) { throw 'Disposed fixture remained visible in GSMTC.' }
    $absentAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    Start-Sleep -Seconds 9
    $player=[Windows.Media.Playback.MediaPlayer]::new()
    $player.CommandManager.IsEnabled=$false
    Publish-Fixture 'Playing' 70
    $recovered=$false
    for ($i=0;$i -lt 12;$i++) {
        $matches=@(Find-Fixture)
        if ($matches.Count -eq 1 -and $matches[0] -ceq $app) { $recovered=$true; break }
        Start-Sleep -Milliseconds 500
    }
    if (-not $recovered) { throw 'Same GSMTC source did not reappear.' }
    if (-not $capture.WaitForExit(120000)) { throw 'Recorder exceeded deadline.' }
    $capture.WaitForExit()
    $exitCode=$capture.ExitCode
    if ($null -eq $exitCode -or $exitCode -ne 0) {
        throw "Recorder exit unavailable or unsuccessful: $exitCode"
    }
    $rows=@(Get-Content -Encoding UTF8 $output | ForEach-Object { $_ | ConvertFrom-Json })
    if ($rows.Count -lt 10 -or $rows.Count -gt 25) { throw 'Unexpected observation count.' }
    $prior=0
    foreach ($row in $rows) {
        $keys=@($row.PSObject.Properties.Name | Sort-Object) -join ','
        if ($keys -ne 'app,artist,at,duration,playing,position,source,title,version' -or
            $row.version -ne 1 -or $row.source -cne 'gsmtc' -or $row.app -cne $app -or
            $row.title -cne $title -or $row.artist -cne $artist -or
            $row.position -lt 0 -or $row.position -gt $row.duration -or $row.duration -ne 120 -or
            $row.at -le $prior) { throw 'Invalid real GSMTC observation.' }
        $prior=$row.at
    }
    if (-not @($rows | Where-Object {$_.playing -and $_.position -lt 30}).Count -or
        -not @($rows | Where-Object {-not $_.playing}).Count -or
        -not @($rows | Where-Object {$_.playing -and $_.position -ge 45}).Count) {
        throw 'Missing playing, pause or seek/resume evidence.'
    }
    if (@($rows | Where-Object {$_.at -ge $absentAt -and $_.at -lt ($absentAt + 8000)}).Count) {
        throw 'Observation recorded while fixture absent.'
    }
    if (-not @($rows | Where-Object {$_.playing -and $_.position -ge 70}).Count) {
        throw 'Missing post-reconnect observation.'
    }
    if (-not (Select-String -Path (Join-Path $dir 'recorder.log') -SimpleMatch 'Selected source recovered; new snapshot recorded.')) {
        throw 'Missing recorder recovery evidence.'
    }
    Write-Host "PASS native WinRT publisher / GSMTC recorder: $($rows.Count) observations and reconnect."
} catch {
    foreach ($log in @('recorder.log','recorder-error.log')) {
        $logPath=Join-Path $dir $log
        if (Test-Path $logPath) { Get-Content $logPath -Tail 40 | Write-Host }
    }
    throw
} finally {
    if ($capture -and -not $capture.HasExited) { $capture.Kill(); $capture.WaitForExit() }
    if ($player) { $player.Dispose() }
}
