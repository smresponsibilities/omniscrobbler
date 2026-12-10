# Windows PowerShell 5.1, explicit single native media app. No network or provider writes.
param(
    [Parameter(Mandatory=$true)][string]$App,
    [Parameter(Mandatory=$true)][string]$Output,
    [ValidateRange(1,60)][int]$Minutes=10,
    [switch]$AllowCapture
)
$ErrorActionPreference='Stop'
if (-not $AllowCapture) { throw 'Explicit -AllowCapture is required.' }
if ([string]::IsNullOrWhiteSpace($App) -or $App.Length -gt 200 -or $App -match 'chrome|chromium|firefox|brave|edge|opera|vivaldi|browser') { throw 'Browser players are excluded.' }
. (Join-Path $PSScriptRoot 'native-media-gsmtc-common.ps1')
$manager=Get-Manager
$path=[IO.Path]::GetFullPath($Output)
$stream=[IO.File]::Open($path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
$encoding=New-Object System.Text.UTF8Encoding($false)
$writer=New-Object System.IO.StreamWriter($stream,$encoding)
$timer=[Diagnostics.Stopwatch]::StartNew()
$unavailableSince=$null
$observations=0
try {
    while ($timer.Elapsed.TotalMinutes -lt $Minutes -and $stream.Length -lt 2093056) {
        # Re-request the manager while the exact app is missing or its snapshot is unstable.
        # A relaunched source may not be reflected by the original manager's session list.
        if ($null -ne $unavailableSince) {
            if ($timer.Elapsed.TotalSeconds-$unavailableSince -ge 30) {
                Write-Warning 'Selected source did not recover within 30 seconds; recording stopped.'
                break
            }
            try { $manager=Get-Manager } catch { Start-Sleep -Seconds 5; continue }
        }
        try { $sessions=@($manager.GetSessions() | Where-Object {$_.SourceAppUserModelId -ceq $App}) } catch {
            if ($null -eq $unavailableSince) { $unavailableSince=$timer.Elapsed.TotalSeconds }
            Start-Sleep -Seconds 5
            continue
        }
        if ($sessions.Count -gt 1) { Write-Warning 'Ambiguous exact source; recording stopped.'; break }
        if ($sessions.Count -eq 0) {
            if ($null -eq $unavailableSince) {
                $unavailableSince=$timer.Elapsed.TotalSeconds
                Write-Warning 'Selected source temporarily unavailable; no observation recorded.'
            }
            if ($timer.Elapsed.TotalSeconds-$unavailableSince -ge 30) {
                Write-Warning 'Selected source unavailable for 30 seconds; recording stopped.'
                break
            }
            Start-Sleep -Seconds 5
            continue
        }
        $session=$sessions[0]
        try {
            $first=Await-Operation ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
            $playback=$session.GetPlaybackInfo()
            $timeline=$session.GetTimelineProperties()
            $second=Await-Operation ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
            $status=$playback.PlaybackStatus.ToString()
            $finalStatus=$session.GetPlaybackInfo().PlaybackStatus.ToString()
        } catch {
            if ($null -eq $unavailableSince) { $unavailableSince=$timer.Elapsed.TotalSeconds }
            if ($timer.Elapsed.TotalSeconds-$unavailableSince -ge 30) {
                Write-Warning 'Selected source did not provide a stable snapshot; recording stopped.'
                break
            }
            Start-Sleep -Seconds 5
            continue
        }
        # Recheck the exact selection after asynchronous WinRT reads. Never switch apps.
        try { $current=@($manager.GetSessions() | Where-Object {$_.SourceAppUserModelId -ceq $App}) } catch {
            if ($null -eq $unavailableSince) { $unavailableSince=$timer.Elapsed.TotalSeconds }
            Start-Sleep -Seconds 5
            continue
        }
        if ($current.Count -gt 1) { Write-Warning 'Ambiguous exact source; recording stopped.'; break }
        if ($current.Count -eq 0) {
            if ($null -eq $unavailableSince) { $unavailableSince=$timer.Elapsed.TotalSeconds }
            if ($timer.Elapsed.TotalSeconds-$unavailableSince -ge 30) { break }
            Start-Sleep -Seconds 5
            continue
        }
        if ($timer.Elapsed.TotalMinutes -ge $Minutes) { break }
        if ($null -ne $unavailableSince -and $timer.Elapsed.TotalSeconds-$unavailableSince -ge 30) {
            Write-Warning 'Selected source did not recover within 30 seconds; recording stopped.'
            break
        }
        $recorded=$false
        if ($first.Title -ceq $second.Title -and $first.Artist -ceq $second.Artist -and
            $status -eq $finalStatus -and
            $status -in @('Playing','Paused','Stopped')) {
            $duration=($timeline.EndTime-$timeline.StartTime).TotalSeconds
            $position=($timeline.Position-$timeline.StartTime).TotalSeconds
            if (-not [string]::IsNullOrWhiteSpace($first.Title) -and
                -not [string]::IsNullOrWhiteSpace($first.Artist) -and $first.Title.Length -le 500 -and
                $first.Artist.Length -le 500 -and $duration -gt 0 -and $duration -le 86400 -and
                $position -ge 0 -and $position -le $duration) {
                $row=@{version=1;source='gsmtc';app=$App;title=[string]$first.Title;artist=[string]$first.Artist;
                    position=$position;duration=$duration;playing=($status -eq 'Playing');
                    at=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()}
                $line=($row | ConvertTo-Json -Compress)
                if ($stream.Length + $encoding.GetByteCount($line) + 2 -gt 2097152) { break }
                $writer.WriteLine($line)
                $writer.Flush()
                $observations++
                $recorded=$true
            }
        }
        if ($recorded) {
            if ($null -ne $unavailableSince) { Write-Host 'Selected source recovered; new snapshot recorded.' }
            $unavailableSince=$null
        } elseif ($null -eq $unavailableSince) {
            $unavailableSince=$timer.Elapsed.TotalSeconds
            Write-Warning 'Selected source snapshot incomplete; no observation recorded.'
        }
        Start-Sleep -Seconds 5
    }
} finally { $writer.Dispose(); $stream.Dispose() }
Write-Host ("Recorded {0} native observation(s)." -f $observations)
if ($observations -eq 0) { throw 'No eligible native observations were recorded.' }
