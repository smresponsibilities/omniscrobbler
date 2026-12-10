# Playnite 10 PowerShell script-extension module. Local opt-in only.
$script:CaptureRoot = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'OmniScrobbler-Playnite'
$script:CaptureFlag = Join-Path $script:CaptureRoot 'enabled'
$script:CaptureFile = Join-Path $script:CaptureRoot 'sessions.jsonl'

function EnableOmniSessions {
    param($menuArgs)
    [IO.Directory]::CreateDirectory($script:CaptureRoot) | Out-Null
    [IO.File]::WriteAllText($script:CaptureFlag, '1')
    $PlayniteApi.Dialogs.ShowMessage('Local capture enabled. Session file: ' + $script:CaptureFile)
}

function DisableOmniSessions {
    param($menuArgs)
    if ([IO.File]::Exists($script:CaptureFlag)) { [IO.File]::Delete($script:CaptureFlag) }
    $PlayniteApi.Dialogs.ShowMessage('Capture disabled. Existing session file is unchanged: ' + $script:CaptureFile)
}

function ShowOmniSessionPath {
    param($menuArgs)
    $PlayniteApi.Dialogs.ShowMessage('Session file (import manually in Journal): ' + $script:CaptureFile)
}

function GetMainMenuItems {
    param($menuArgs)
    foreach ($action in @(
        @('Enable OmniScrobbler local game sessions', 'EnableOmniSessions'),
        @('Disable OmniScrobbler local game sessions', 'DisableOmniSessions'),
        @('Show OmniScrobbler session file path', 'ShowOmniSessionPath')
    )) {
        $item = New-Object Playnite.SDK.Plugins.ScriptMainMenuItem
        $item.Description = $action[0]
        $item.FunctionName = $action[1]
        $item.MenuSection = '@'
        $item
    }
}

function OnGameStopped {
    param($eventArgs)
    if (-not [IO.File]::Exists($script:CaptureFlag)) { return }
    $seconds = [long]$eventArgs.ElapsedSeconds
    $title = [string]$eventArgs.Game.Name
    if ($seconds -le 0 -or $seconds -gt 604800 -or [string]::IsNullOrWhiteSpace($title) -or $title.Length -gt 500) { return }
    $entry = @{
        version = 1
        source = 'playnite-session'
        id = [Guid]::NewGuid().ToString()
        gameId = $eventArgs.Game.Id.ToString()
        title = $title
        stoppedAt = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
        seconds = $seconds
    }
    $line = ($entry | ConvertTo-Json -Compress) + [Environment]::NewLine
    $encoding = New-Object System.Text.UTF8Encoding($false)
    $bytes = $encoding.GetByteCount($line)
    $stream = $null
    try {
        $stream = [IO.File]::Open($script:CaptureFile, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::Write, [IO.FileShare]::Read)
        if ($stream.Length + $bytes -gt 2097152) {
            $PlayniteApi.Dialogs.ShowMessage('OmniScrobbler session file reached 2 MiB. Import and archive it before continuing.')
            return
        }
        [void]$stream.Seek(0, [IO.SeekOrigin]::End)
        $buffer = $encoding.GetBytes($line)
        $stream.Write($buffer, 0, $buffer.Length)
        $stream.Flush()
    } finally {
        if ($null -ne $stream) { $stream.Dispose() }
    }
}

Export-ModuleMember -Function GetMainMenuItems, OnGameStopped, EnableOmniSessions, DisableOmniSessions, ShowOmniSessionPath
