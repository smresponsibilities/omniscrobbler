# Drive only the native Chromium optional-host modal in a disposable CI profile.
param(
    [ValidateSet('Allow', 'Deny')][string] $Decision,
    [string] $Browser,
    [string] $Profile,
    [switch] $SelfTest
)
$ErrorActionPreference = 'Stop'

function Get-PromptBucket([string] $Name) {
    $text = $Name.Trim() -replace '^[\s•]+', ''
    if ($text -match '^[“"]OmniScrobbler[”"] has requested additional permissions\.?$') { return 'title' }
    if ($text -match '^Read and change (?:all )?your data on (?:https?://)?127[.]0[.]0[.]1/?\.?$') { return 'scope' }
    if ($text -ceq 'Allow' -or $text -ceq 'Deny') { return $text }
    return 'other'
}

function Test-ProfileCommand([string] $Command, [string] $Expected) {
    # Chrome's root process has no --type switch. Match a complete argument, not a path prefix.
    if ($Command -match '(?:^|\s)"?--type=') { return $false }
    $escaped = [regex]::Escape($Expected)
    return [regex]::IsMatch($Command, "(?:^|\s)(?:`"--user-data-dir=$escaped`"|--user-data-dir=`"$escaped`"|--user-data-dir=$escaped)(?=\s|$)", 'IgnoreCase')
}

if ($SelfTest) {
    if ((Get-PromptBucket '"OmniScrobbler" has requested additional permissions.') -ne 'title' -or
        (Get-PromptBucket '• Read and change your data on 127.0.0.1') -ne 'scope' -or
        (Get-PromptBucket 'Read and change your data on 127.0.0.12') -ne 'other' -or
        (Get-PromptBucket 'Read and change all your data on all websites') -ne 'other' -or
        (Get-PromptBucket '"Other" has requested additional permissions.') -ne 'other' -or
        (Get-PromptBucket 'Allow http://127.0.0.1/*') -ne 'other' -or
        (Get-PromptBucket 'Deny') -ne 'Deny' -or
        -not (Test-ProfileCommand 'chrome.exe "--user-data-dir=C:\temp\omni abc" --test' 'C:\temp\omni abc') -or
        -not (Test-ProfileCommand 'chrome.exe --user-data-dir="C:\temp\omni abc"' 'C:\temp\omni abc') -or
        (Test-ProfileCommand 'chrome.exe --user-data-dir=C:\temp\omni-old' 'C:\temp\omni') -or
        (Test-ProfileCommand 'chrome.exe --user-data-dir=C:\temp\omni --type=renderer' 'C:\temp\omni')) {
        throw 'Native consent matcher self-test failed'
    }
    'PASS native consent label/scope/profile matchers only; no native action'
    return
}

if (-not $env:GITHUB_ACTIONS -or $env:RUNNER_OS -ne 'Windows' -or
    -not $Decision -or -not $Browser -or -not $Profile) { throw 'A Windows GitHub Actions fixture is required' }
$Profile = [IO.Path]::GetFullPath($Profile)
$Browser = [IO.Path]::GetFullPath($Browser)
$temp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar)
if ([IO.Path]::GetDirectoryName($Profile) -ine $temp -or
    [IO.Path]::GetFileName($Profile) -notmatch '^omni-popup-site-[A-Za-z0-9]+$' -or
    [IO.Path]::GetFileName($Browser) -ine 'chrome.exe') {
    throw 'Invalid browser or disposable profile identity'
}

$session = [Diagnostics.Process]::GetCurrentProcess().SessionId
if ($session -eq 0 -or -not [Environment]::UserInteractive) { throw 'No interactive Windows desktop' }
$signature = Get-AuthenticodeSignature -LiteralPath $Browser
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(?:^|,\s*)CN=Google LLC(?:,|$)') {
    throw 'The pinned Chrome for Testing binary is not attested by Google LLC'
}

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class OmniConsentWindow {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint process);
}
'@

function Get-WindowPid([IntPtr] $Handle) {
    [uint32] $processId = 0
    [void][OmniConsentWindow]::GetWindowThreadProcessId($Handle, [ref] $processId)
    return $processId
}

function Test-NativePath($Element, $Root, [uint32] $Owner) {
    $walker = [Windows.Automation.TreeWalker]::RawViewWalker
    for ($i = 0; $Element -and $i -lt 48; $i++) {
        if ($Element.Current.ProcessId -ne $Owner -or
            $Element.Current.ControlType -eq [Windows.Automation.ControlType]::Document) { return $false }
        if ([Windows.Automation.Automation]::Compare($Element, $Root)) { return $true }
        $Element = $walker.GetParent($Element)
    }
    return $false
}

$fixturePids = @(Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" | Where-Object {
    $_.ExecutablePath -ieq $Browser -and $_.SessionId -eq $session -and
        (Test-ProfileCommand $_.CommandLine $Profile)
})
if ($fixturePids.Count -ne 1) { throw 'Expected exactly one signed browser process for the disposable profile' }
[uint32] $owner = $fixturePids[0].ProcessId
$condition = [Windows.Automation.Condition]::TrueCondition
$diagnostics = [ordered]@{ foregroundOwner = $false; title = 0; scope = 0; allow = 0; deny = 0; ambiguous = $false }
$clock = [Diagnostics.Stopwatch]::StartNew()
while ($clock.Elapsed.TotalSeconds -lt 20) {
    $foreground = [OmniConsentWindow]::GetForegroundWindow()
    $ownerWindow = [OmniConsentWindow]::GetAncestor($foreground, 3)
    $diagnostics.foregroundOwner = (Get-WindowPid $foreground) -eq $owner -and (Get-WindowPid $ownerWindow) -eq $owner
    if (-not $diagnostics.foregroundOwner) { Start-Sleep -Milliseconds 125; continue }

    # On Windows Chromium may expose the widget under the foreground window or its owner.
    $prompt = $null
    foreach ($handle in (@($foreground, $ownerWindow) | Select-Object -Unique)) {
        try {
            $root = [Windows.Automation.AutomationElement]::FromHandle($handle)
            $nodes = $root.FindAll([Windows.Automation.TreeScope]::Subtree, $condition)
            if ($nodes.Count -gt 1400) { continue }
            $candidate = @{ title = @(); scope = @(); Allow = @(); Deny = @() }
            foreach ($node in $nodes) {
                $current = $node.Current
                $bucket = Get-PromptBucket ([string] $current.Name)
                if ($bucket -eq 'other' -or $current.IsOffscreen -or
                    -not (Test-NativePath $node $root $owner)) { continue }
                if ($bucket -in @('Allow', 'Deny') -and
                    ($current.ControlType -ne [Windows.Automation.ControlType]::Button -or
                        -not $current.IsEnabled -or $current.BoundingRectangle.IsEmpty)) { continue }
                $candidate[$bucket] += $node
            }
            foreach ($label in @('title', 'scope', 'Allow', 'Deny')) {
                $diagnostics[$label.ToLowerInvariant()] = $candidate[$label].Count
            }
            if ($candidate.title.Count -gt 1 -or $candidate.scope.Count -gt 1 -or
                $candidate.Allow.Count -gt 1 -or $candidate.Deny.Count -gt 1) {
                $diagnostics.ambiguous = $true
                continue
            }
            if ($candidate.title.Count -and $candidate.scope.Count -and
                $candidate.Allow.Count -and $candidate.Deny.Count) {
                # The two choices, title, and scope must belong to the same Chromium widget,
                # not independent prompts elsewhere in the foreground browser.
                $anchor = $candidate.Allow[0]
                $walker = [Windows.Automation.TreeWalker]::RawViewWalker
                for ($depth = 0; $anchor -and $depth -lt 24; $depth++) {
                    if ((Test-NativePath $candidate.Deny[0] $anchor $owner) -and
                        (Test-NativePath $candidate.title[0] $anchor $owner) -and
                        (Test-NativePath $candidate.scope[0] $anchor $owner)) { break }
                    $anchor = $walker.GetParent($anchor)
                }
                if (-not $anchor -or -not (Test-NativePath $anchor $root $owner) -or
                    -not (Test-NativePath $candidate.Allow[0] $anchor $owner) -or
                    -not (Test-NativePath $candidate.Deny[0] $anchor $owner) -or
                    -not (Test-NativePath $candidate.title[0] $anchor $owner) -or
                    -not (Test-NativePath $candidate.scope[0] $anchor $owner)) { continue }
                $prompt = $candidate
                break
            }
        } catch [Windows.Automation.ElementNotAvailableException] {
            continue
        }
    }
    if (-not $prompt) { Start-Sleep -Milliseconds 125; continue }

    # A real accessibility action on the browser's prompt. No page input, profile edits,
    # permissions overrides, DevTools dialog dismissal, or blind/global key presses.
    $button = $prompt[$Decision][0]
    $nativeAction = $null
    if (-not $button.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref] $nativeAction)) {
        throw 'Native consent button did not expose an accessible Invoke action'
    }
    if ([OmniConsentWindow]::GetForegroundWindow() -ne $foreground -or
        (Get-WindowPid $foreground) -ne $owner -or
        -not $button.Current.IsEnabled -or $button.Current.IsOffscreen -or
        $button.Current.ProcessId -ne $owner -or
        (Get-PromptBucket $button.Current.Name) -cne $Decision -or
        -not (Test-NativePath $button $root $owner)) { throw 'Permission prompt changed before the native action' }
    ([Windows.Automation.InvokePattern] $nativeAction).Invoke()
    [ordered]@{
        kind = 'windows-native-extension-permission'
        decision = $Decision.ToLowerInvariant()
        scope = 'loopback-only'
        action = 'native-uia-invoke'
        signedGoogle = $true
        exactProfileOwner = $true
        visibleAllowAndDeny = $true
    } | ConvertTo-Json -Compress
    return
}
[Console]::Error.WriteLine(($diagnostics | ConvertTo-Json -Compress))
throw 'No unique foreground native OmniScrobbler loopback permission prompt'
