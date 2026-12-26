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

function Test-PickerNativeChild([IntPtr] $Child, [IntPtr] $Picker, [uint32] $PickerProcess) {
    return $Child -ne [IntPtr]::Zero -and [OmniConsentWindow]::IsChild($Picker, $Child) -and
        [OmniConsentWindow]::IsWindowVisible($Child) -and (Get-WindowPid $Child) -eq $PickerProcess
}

function Test-PickerFilenameHost($Element, $Root, [uint32] $ProcessId) {
    $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
    for ($i = 0; $Element -and $i -lt 12; $i++) {
        $current = $Element.Current
        if ($current.ProcessId -ne $ProcessId -or
            $current.ControlType -eq [System.Windows.Automation.ControlType]::Document -or
            [System.Windows.Automation.Automation]::Compare($Element, $Root)) { return $false }
        if ($current.AutomationId -eq '1148' -or $current.ClassName -eq 'FileNameControlHost' -or
            $current.AutomationId -eq 'FileNameControlHost') { return $true }
        $Element = $walker.GetParent($Element)
    }
    return $false
}

function Test-PickerElement($Element, $Dialog, [IntPtr] $Window, [uint32] $PickerProcess) {
    $current = $Element.Current
    return $current.ProcessId -eq $PickerProcess -and -not $current.IsOffscreen -and
        ((Test-PickerNativeChild ([IntPtr] $current.NativeWindowHandle) $Window $PickerProcess) -or
            (Test-NativePath $Element $Dialog $PickerProcess))
}

function Test-CurrentPicker([IntPtr] $Window, [uint32] $PickerProcess, [IntPtr] $ExpectedOwnerWindow) {
    if ([OmniConsentWindow]::GetForegroundWindow() -ne $Window -or
        (Get-WindowPid $Window) -ne $PickerProcess -or
        [OmniConsentWindow]::GetAncestor($Window, 3) -ne $ExpectedOwnerWindow -or
        (Get-WindowPid $ExpectedOwnerWindow) -ne $owner) { return $false }
    $class = New-Object Text.StringBuilder 48
    [void][OmniConsentWindow]::GetClassName($Window, $class, $class.Capacity)
    return $class.ToString() -ceq '#32770' -and
        ([System.Windows.Automation.AutomationElement]::FromHandle($Window)).Current.Name -imatch '^Select the extension directory[.]?$'
}

$stage = 'picker-discovery'
$diagnostics = [ordered]@{
    foregroundOwner = $false; title = 0; scope = 0; allow = 0; deny = 0; ambiguous = $false
    raw = 0; editRoles = 0; buttonRoles = 0; filenameHosts = 0; idOkChildren = 0; enabledConfirms = 0
}
$clock = [Diagnostics.Stopwatch]::StartNew()
$knownDialogBroker = 0
while ($clock.Elapsed.TotalSeconds -lt 20) {
    $window = [OmniConsentWindow]::GetForegroundWindow()
    $dialogProcess = Get-WindowPid $window
    $rootOwner = [OmniConsentWindow]::GetAncestor($window, 3)
    $diagnostics.foregroundOwner = (Get-WindowPid $rootOwner) -eq $owner
    if (-not $diagnostics.foregroundOwner) { Start-Sleep -Milliseconds 125; continue }
    if (-not (Test-CurrentPicker $window $dialogProcess $rootOwner)) { Start-Sleep -Milliseconds 125; continue }
    if ($dialogProcess -ne $owner -and $dialogProcess -ne $knownDialogBroker) {
        $broker = Get-CimInstance Win32_Process -Filter "ProcessId = $dialogProcess"
        if ($broker.ExecutablePath -ine $Browser -or $broker.SessionId -ne $session -or
            $broker.ParentProcessId -ne $owner) {
            Start-Sleep -Milliseconds 125
            continue
        }
        $knownDialogBroker = $dialogProcess
    }
    $diagnostics.title = 1
    $dialog = [System.Windows.Automation.AutomationElement]::FromHandle($window)
    $nodes = @($dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition))
    if ($nodes.Count -gt 700) { throw 'Unbounded folder-picker control tree' }
    $diagnostics.raw = $nodes.Count
    $diagnostics.editRoles = 0
    $diagnostics.buttonRoles = 0
    $diagnostics.filenameHosts = 0
    $diagnostics.idOkChildren = 0
    $diagnostics.enabledConfirms = 0
    # Check real child HWNDs to anchor the classic Shell controls even when RawView
    # walks through a provider fragment. IDOK never replaces the UIA action pattern.
    $okHandle = [OmniConsentWindow]::GetDlgItem($window, 1)
    $nativeOk = $null
    if (Test-PickerNativeChild $okHandle $window $dialogProcess) {
        $diagnostics.idOkChildren = 1
        $nativeOk = [System.Windows.Automation.AutomationElement]::FromHandle($okHandle)
        if (@($nodes | Where-Object { [System.Windows.Automation.Automation]::Compare($_, $nativeOk) }).Count -eq 0) {
            $nodes += $nativeOk
        }
    }
    $hostHandle = [OmniConsentWindow]::GetDlgItem($window, 1148)
    if (Test-PickerNativeChild $hostHandle $window $dialogProcess) {
        $hostElement = [System.Windows.Automation.AutomationElement]::FromHandle($hostHandle)
        $inner = $hostElement.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
        if ($inner.Count -gt 100) { throw 'Unbounded filename control tree' }
        foreach ($child in $inner) {
            if (@($nodes | Where-Object { [System.Windows.Automation.Automation]::Compare($_, $child) }).Count -eq 0) {
                $nodes += $child
            }
        }
    }
    $paths = @()
    $confirm = @()
    foreach ($node in $nodes) {
        $current = $node.Current
        $isEdit = $current.ControlType -eq [System.Windows.Automation.ControlType]::Edit
        $isButton = $current.ControlType -eq [System.Windows.Automation.ControlType]::Button
        if (-not ($isEdit -or $isButton)) { continue }
        if ($isEdit) { $diagnostics.editRoles++ } else { $diagnostics.buttonRoles++ }
        if (-not (Test-PickerElement $node $dialog $window $dialogProcess)) { continue }
        $childHandle = [IntPtr] $current.NativeWindowHandle
        $nativeChild = Test-PickerNativeChild $childHandle $window $dialogProcess
        $underHost = $isEdit -and ((Test-PickerFilenameHost $node $dialog $dialogProcess) -or
            ($nativeChild -and (Test-PickerNativeChild $hostHandle $window $dialogProcess) -and
                [OmniConsentWindow]::IsChild($hostHandle, $childHandle)))
        if ($underHost) { $diagnostics.filenameHosts++ }
        $kind = if ($isEdit) { 'Edit' } else { 'Button' }
        # Only a Win32-attested IDOK can use the unlabeled button fallback.
        $id = if ($isEdit) { $current.AutomationId } elseif ($nativeChild -and $childHandle -eq $okHandle) { '1' } else { '' }
        $role = Get-PickerRole $kind $current.Name $id $underHost
        if ($role -eq 'path' -and $current.IsEnabled) { $paths += $node }
        if ($role -eq 'confirm') {
            $confirm += $node
            if ($current.IsEnabled) { $diagnostics.enabledConfirms++ }
        }
    }
    $diagnostics.scope = $paths.Count
    $diagnostics.allow = $confirm.Count
    $diagnostics.ambiguous = $paths.Count -gt 1 -or $confirm.Count -gt 1
    if ($paths.Count -ne 1 -or $confirm.Count -ne 1) { Start-Sleep -Milliseconds 125; continue }

    $stage = 'picker-action'
    $field = $null
    if (-not (Test-CurrentPicker $window $dialogProcess $rootOwner) -or
        -not (Test-PickerElement $paths[0] $dialog $window $dialogProcess) -or
        -not $paths[0].TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref] $field)) {
        throw 'The inspected folder picker changed before input or has no standard value pattern'
    }
    $value = [System.Windows.Automation.ValuePattern] $field
    if ($value.Current.IsReadOnly) { throw 'The directory control is read-only' }
    $value.SetValue($ExtensionDirectory)

    # Shell can reveal its final enabled state only after processing the entered path.
    $stage = 'picker-confirm'
    $enable = [Diagnostics.Stopwatch]::StartNew()
    while (-not $confirm[0].Current.IsEnabled -and $enable.Elapsed.TotalSeconds -lt 3) {
        if (-not (Test-CurrentPicker $window $dialogProcess $rootOwner)) { throw 'The picker lost focus before confirmation' }
        Start-Sleep -Milliseconds 100
    }
    $button = $null
    $confirmHandle = [IntPtr] $confirm[0].Current.NativeWindowHandle
    $confirmId = if ($confirmHandle -eq $okHandle -and
        (Test-PickerNativeChild $confirmHandle $window $dialogProcess)) { '1' } else { '' }
    if ($value.Current.Value -ine $ExtensionDirectory -or -not (Test-CurrentPicker $window $dialogProcess $rootOwner) -or
        -not (Test-PickerElement $confirm[0] $dialog $window $dialogProcess) -or
        -not $confirm[0].Current.IsEnabled -or
        (Get-PickerRole 'Button' $confirm[0].Current.Name $confirmId $false) -ne 'confirm' -or
        -not $confirm[0].TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref] $button)) {
        throw 'The exact entered directory and owned confirmation were not verified'
    }
    ([System.Windows.Automation.InvokePattern] $button).Invoke()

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
        exactProfileOwner = $true
        directorySelected = $true
        pickerDismissed = $true
    } | ConvertTo-Json -Compress
    return
}
throw 'No unique foreground directory picker belongs to the signed Chrome profile'
