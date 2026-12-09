# Windows PowerShell 5.1, explicit single native media app. No network or provider writes.
param(
    [Parameter(Mandatory=$true)][string]$App,
    [Parameter(Mandatory=$true)][string]$Output,
    [ValidateRange(1,60)][int]$Minutes=10,
    [switch]$AllowCapture
)
$ErrorActionPreference='Stop'
if (-not $AllowCapture) { throw 'Explicit -AllowCapture is required.' }
if ($App.Length -gt 200 -or $App -match 'chrome|chromium|firefox|brave|edge|opera|vivaldi|browser') { throw 'Browser players are excluded.' }
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$null=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties,Windows.Media.Control,ContentType=WindowsRuntime]
$script:AsTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and
    $_.GetGenericArguments().Count -eq 1 -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
if (-not $script:AsTask) { throw 'WinRT async bridge unavailable.' }
function Await-Operation($Operation, [Type]$ResultType) {
    $task=$script:AsTask.MakeGenericMethod($ResultType).Invoke($null,@($Operation))
    if (-not $task.Wait(3000)) { throw 'WinRT request timed out.' }
    return $task.Result
}
$manager=Await-Operation ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
$path=[IO.Path]::GetFullPath($Output)
$stream=[IO.File]::Open($path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
$encoding=New-Object System.Text.UTF8Encoding($false)
$writer=New-Object System.IO.StreamWriter($stream,$encoding)
$timer=[Diagnostics.Stopwatch]::StartNew()
try {
    while ($timer.Elapsed.TotalMinutes -lt $Minutes -and $stream.Length -lt 2093056) {
        $sessions=@($manager.GetSessions() | Where-Object {$_.SourceAppUserModelId -ceq $App})
        if ($sessions.Count -ne 1) { Write-Warning 'Exact unique source no longer available.'; break }
        $session=$sessions[0]
        $first=Await-Operation ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
        $playback=$session.GetPlaybackInfo()
        $timeline=$session.GetTimelineProperties()
        $second=Await-Operation ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
        $status=$playback.PlaybackStatus.ToString()
        if ($first.Title -ceq $second.Title -and $first.Artist -ceq $second.Artist -and
            $status -eq $session.GetPlaybackInfo().PlaybackStatus.ToString() -and
            $status -in @('Playing','Paused','Stopped')) {
            $duration=($timeline.EndTime-$timeline.StartTime).TotalSeconds
            $position=($timeline.Position-$timeline.StartTime).TotalSeconds
            if ($first.Title -and $first.Artist -and $first.Title.Length -le 500 -and
                $first.Artist.Length -le 500 -and $duration -gt 0 -and $duration -le 86400 -and
                $position -ge 0 -and $position -le $duration) {
                $row=@{version=1;source='gsmtc';app=$App;title=[string]$first.Title;artist=[string]$first.Artist;
                    position=$position;duration=$duration;playing=($status -eq 'Playing');
                    at=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()}
                $line=($row | ConvertTo-Json -Compress)
                if ($stream.Length + $encoding.GetByteCount($line) + 2 -gt 2097152) { break }
                $writer.WriteLine($line)
                $writer.Flush()
            }
        }
        Start-Sleep -Seconds 5
    }
} finally { $writer.Dispose(); $stream.Dispose() }
