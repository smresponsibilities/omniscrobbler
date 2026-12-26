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

$stage = 'picker-discovery'
$diagnostics = [ordered]@{ foregroundOwner = $false; title = 0; scope = 0; allow = 0; deny = 0; ambiguous = $false }
$clock = [Diagnostics.Stopwatch]::StartNew()
$knownDialogBroker = 0
while ($clock.Elapsed.TotalSeconds -lt 20) {
    $window = [OmniConsentWindow]::GetForegroundWindow()
    $dialogProcess = Get-WindowPid $window
    $rootOwner = [OmniConsentWindow]::GetAncestor($window, 3)
    $diagnostics.foregroundOwner = (Get-WindowPid $rootOwner) -eq $owner
    if (-not $diagnostics.foregroundOwner) { Start-Sleep -Milliseconds 125; continue }
    $className = New-Object Text.StringBuilder 48
    [void][OmniConsentWindow]::GetClassName($window, $className, $className.Capacity)
    if ($className.ToString() -ne '#32770') { Start-Sleep -Milliseconds 125; continue }
    if ($dialogProcess -ne $owner -and $dialogProcess -ne $knownDialogBroker) {
        $broker = Get-CimInstance Win32_Process -Filter "ProcessId = $dialogProcess"
        if ($broker.ExecutablePath -ine $Browser -or $broker.SessionId -ne $session -or
            $broker.ParentProcessId -ne $owner) {
            Start-Sleep -Milliseconds 125
            continue
        }
        $knownDialogBroker = $dialogProcess
    }
    $dialog = [System.Windows.Automation.AutomationElement]::FromHandle($window)
    if ($dialog.Current.Name -notmatch '^Select the extension directory[.]?$') {
        Start-Sleep -Milliseconds 125
        continue
    }
    $diagnostics.title = 1
    $nodes = $dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
    if ($nodes.Count -gt 700) { throw 'Unbounded folder-picker control tree' }
    $names = @()
    $select = @()
    foreach ($node in $nodes) {
        $current = $node.Current
        if ($current.IsOffscreen -or -not $current.IsEnabled -or
            -not (Test-NativePath $node $dialog $dialogProcess)) { continue }
        if ($current.ControlType -eq [System.Windows.Automation.ControlType]::Edit -and
            ($current.Name -match '^(Folder|File name):?$' -or
                ($current.AutomationId -eq '1001' -and -not $current.Name))) { $names += $node }
        if ($current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and
            $current.Name -ieq 'Select Folder') { $select += $node }
    }
    $diagnostics.scope = $names.Count
    $diagnostics.allow = $select.Count
    $diagnostics.ambiguous = $names.Count -gt 1 -or $select.Count -gt 1
    if ($names.Count -ne 1 -or $select.Count -ne 1) { Start-Sleep -Milliseconds 125; continue }

    $stage = 'picker-action'
    $field = $null
    $button = $null
    if (-not $names[0].TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref] $field) -or
        -not $select[0].TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref] $button) -or
        [OmniConsentWindow]::GetForegroundWindow() -ne $window -or
        (Get-WindowPid $window) -ne $dialogProcess) { throw 'The inspected folder picker changed before input' }
    $value = [System.Windows.Automation.ValuePattern] $field
    if ($value.Current.IsReadOnly) { throw 'The directory control is read-only' }
    $value.SetValue($ExtensionDirectory)
    if ($value.Current.Value -ine $ExtensionDirectory -or
        [OmniConsentWindow]::GetForegroundWindow() -ne $window -or
        (Get-WindowPid ([OmniConsentWindow]::GetAncestor($window, 3))) -ne $owner -or
        -not (Test-NativePath $select[0] $dialog $dialogProcess)) { throw 'The exact directory was not entered in the owned picker' }
    ([System.Windows.Automation.InvokePattern] $button).Invoke()
    [ordered]@{
        kind = 'windows-native-extension-install'
        route = 'extension-manager-folder-picker'
        engine = 'windows-powershell-sta'
        exactProfileOwner = $true
        directorySelected = $true
    } | ConvertTo-Json -Compress
    return
}
throw 'No unique foreground directory picker belongs to the signed Chrome profile'
