# Dot-sourced only after the signed Chrome binary and unique fixture process are verified.
$stage = 'picker-directory'
if (-not $ExtensionDirectory -or -not $env:GITHUB_WORKSPACE) { throw 'Expected the built extension directory' }
$ExtensionDirectory = [IO.Path]::GetFullPath($ExtensionDirectory)
$expectedDirectory = [IO.Path]::GetFullPath((Join-Path $env:GITHUB_WORKSPACE '.output\chrome-mv3'))
$directory = Get-Item -LiteralPath $ExtensionDirectory
if ($ExtensionDirectory -ine $expectedDirectory -or -not $directory.PSIsContainer -or
    ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    -not (Test-Path -LiteralPath (Join-Path $ExtensionDirectory 'manifest.json') -PathType Leaf)) {
    throw 'Refusing to choose any other directory'
}

$stage = 'interop-loader'
Add-Type -Path (Join-Path $PSScriptRoot 'windows-native-picker-controls.cs')
$stage = 'picker-discovery'
$diagnostics = [ordered]@{
    foregroundOwner = $false; title = 0; scope = 0; allow = 0; deny = 0; ambiguous = $false
    win32Windows = 0; win32Edits = 0; win32Hosts = 0; enabledConfirms = 0
}
$clock = [Diagnostics.Stopwatch]::StartNew()
$knownDialogBroker = 0
while ($clock.Elapsed.TotalSeconds -lt 20) {
    $window = [OmniConsentWindow]::GetForegroundWindow()
    $dialogProcess = Get-WindowPid $window
    $rootOwner = [OmniConsentWindow]::GetAncestor($window, 3)
    $diagnostics.foregroundOwner = (Get-WindowPid $rootOwner) -eq $owner
    if (-not $diagnostics.foregroundOwner) { Start-Sleep -Milliseconds 125; continue }
    if ($dialogProcess -ne $owner -and $dialogProcess -ne $knownDialogBroker) {
        $broker = Get-CimInstance Win32_Process -Filter "ProcessId = $dialogProcess"
        if ($broker.ExecutablePath -ine $Browser -or $broker.SessionId -ne $session -or
            $broker.ParentProcessId -ne $owner) {
            Start-Sleep -Milliseconds 125
            continue
        }
        $knownDialogBroker = $dialogProcess
    }
    $controls = [OmniShellPicker]::Discover($window, $rootOwner, $dialogProcess, $owner)
    $diagnostics.win32Windows = $controls.Win32Windows
    $diagnostics.win32Edits = $controls.Win32Edits
    $diagnostics.win32Hosts = $controls.Win32Hosts
    if (-not $controls.Complete) { Start-Sleep -Milliseconds 125; continue }
    $diagnostics.title = 1
    $diagnostics.scope = $controls.Fields.Count
    $diagnostics.allow = [int] ($controls.Confirm -ne [IntPtr]::Zero)
    $diagnostics.ambiguous = $controls.Fields.Count -gt 1
    if ($controls.Fields.Count -ne 1 -or $controls.Confirm -eq [IntPtr]::Zero) {
        Start-Sleep -Milliseconds 125
        continue
    }
    $pathControl = $controls.Fields[0]
    $confirmControl = $controls.Confirm

    $stage = 'picker-action'
    if (-not [OmniShellPicker]::SetPath($window, $rootOwner, $dialogProcess, $owner,
        $pathControl, $confirmControl, $ExtensionDirectory)) {
        throw 'The exact path did not round-trip through the native Shell edit control'
    }

    $stage = 'picker-confirm'
    $enable = [Diagnostics.Stopwatch]::StartNew()
    while (-not [OmniShellPicker]::IsWindowEnabled($confirmControl) -and
        $enable.Elapsed.TotalSeconds -lt 3 -and [OmniConsentWindow]::GetForegroundWindow() -eq $window) {
        Start-Sleep -Milliseconds 100
    }
    $diagnostics.enabledConfirms = [int] [OmniShellPicker]::IsWindowEnabled($confirmControl)
    if (-not [OmniShellPicker]::ConfirmPath($window, $rootOwner, $dialogProcess, $owner,
        $pathControl, $confirmControl, $ExtensionDirectory)) {
        throw 'Cannot confirm the re-attested Shell directory picker exactly once'
    }

    $stage = 'picker-dismissal'
    $dismiss = [Diagnostics.Stopwatch]::StartNew()
    while ([OmniConsentWindow]::IsWindow($window) -and $dismiss.Elapsed.TotalSeconds -lt 5) {
        Start-Sleep -Milliseconds 80
    }
    if ([OmniConsentWindow]::IsWindow($window)) { throw 'The folder picker did not close after confirmation' }
    [ordered]@{
        kind = 'windows-native-extension-install'
        route = 'extension-manager-folder-picker'
        engine = 'windows-powershell-sta'
        pickerTransport = 'owned-win32-controls'
        exactProfileOwner = $true
        directorySelected = $true
        pickerDismissed = $true
    } | ConvertTo-Json -Compress
    return
}
throw 'No unique foreground directory picker belongs to the signed Chrome profile'
