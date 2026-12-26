# Drive only the native Chromium optional-host modal in a disposable CI profile.
param(
    [ValidateSet('Allow', 'Deny')][string] $Decision,
    [string] $Browser,
    [string] $Profile,
    [string] $ExpectedSha256,
    [string] $ExtensionDirectory,
    [switch] $Install,
    [switch] $Attest,
    [switch] $DesktopPreflight,
    [switch] $SelfTest
)
$ErrorActionPreference = 'Stop'
$stage = 'arguments'
$diagnostics = $null
trap {
    $report = [ordered]@{ kind = 'windows-native-consent-error'; stage = $stage }
    if ($diagnostics) { $report.details = $diagnostics }
    [Console]::Error.WriteLine(($report | ConvertTo-Json -Compress))
    exit 1
}

function Get-PromptBucket([string] $Name) {
    $text = $Name.Trim() -replace '^[\s\u2022]+', ''
    if ($text -match '^[\u201c"]OmniScrobbler[\u201d"] has requested additional permissions\.?$') { return 'title' }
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
    . (Join-Path $PSScriptRoot 'windows-native-picker-roles.ps1')
    Test-PickerRoles
    if ((Get-PromptBucket '"OmniScrobbler" has requested additional permissions.') -ne 'title' -or
        (Get-PromptBucket ([char]0x2022 + ' Read and change your data on 127.0.0.1')) -ne 'scope' -or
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
    'PASS native consent label/scope/profile and Shell picker role matchers only; no native action'
    return
}

if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'A Windows GitHub Actions fixture is required'
}
if ($Attest) {
    $stage = 'browser-discovery'
    if ($PSEdition -ne 'Core' -or $Browser -or $Decision -or $Profile -or $DesktopPreflight -or $Install) {
        throw 'Use PowerShell 7 for machine-installed browser attestation only'
    }
    $registered = (Get-Item -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe').GetValue('')
    if (-not $registered) { throw 'The runner is missing the registered Google Chrome installation' }
    $Browser = [IO.Path]::GetFullPath($registered)
    $systemPaths = @($env:ProgramFiles, ${env:ProgramFiles(x86)}) | Where-Object { $_ } | ForEach-Object {
        [IO.Path]::GetFullPath((Join-Path $_ 'Google\Chrome\Application\chrome.exe'))
    }
    if ($systemPaths -inotcontains $Browser) { throw 'Chrome is not in a standard machine installation' }
    $browserFile = Get-Item -LiteralPath $Browser
    if ($browserFile.PSIsContainer -or ($browserFile.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'The registered executable is not a regular Chrome binary'
    }
    $stage = 'signature'
    $signature = Get-AuthenticodeSignature -LiteralPath $Browser
    $isGoogle = $signature.SignerCertificate -and
        $signature.SignerCertificate.Subject -match '(?:^|,\s*)CN=Google LLC(?:,|$)'
    if ($signature.Status -ne 'Valid' -or -not $isGoogle) {
        $diagnostics = [ordered]@{ status = $signature.Status.ToString(); googlePublisher = [bool] $isGoogle }
        throw 'The installed Chrome binary is not attested by Google LLC'
    }
    $version = $browserFile.VersionInfo.ProductVersion
    if ($version -cnotmatch '^[0-9]+[.][0-9]+[.][0-9]+[.][0-9]+$') { throw 'Chrome version unavailable' }
    [ordered]@{
        kind = 'windows-native-consent-binary'
        signedGoogle = $true
        provenance = 'runner-installed-google-chrome'
        browser = $Browser
        version = $version
        sha256 = (Get-FileHash -LiteralPath $Browser -Algorithm SHA256).Hash.ToLowerInvariant()
    } | ConvertTo-Json -Compress
    return
}

$stage = 'desktop-engine'
if ($PSEdition -ne 'Desktop' -or [Threading.Thread]::CurrentThread.GetApartmentState() -ne 'STA') {
    throw 'UI Automation requires Windows PowerShell Desktop in STA'
}
$stage = 'desktop-session'
$session = [Diagnostics.Process]::GetCurrentProcess().SessionId
if ($session -eq 0 -or -not [Environment]::UserInteractive) { throw 'No interactive Windows desktop' }

$stage = 'automation-loader'
Add-Type -AssemblyName UIAutomationTypes, UIAutomationClient
if (-not [System.Windows.Automation.AutomationElement]::RootElement) { throw 'UI Automation desktop unavailable' }
if ($DesktopPreflight) {
    [ordered]@{ kind = 'windows-native-consent-desktop'; engine = 'windows-powershell-sta' } |
        ConvertTo-Json -Compress
    return
}

$stage = 'fixture-profile'
if ((-not $Decision -and -not $Install) -or ($Decision -and $Install) -or
    -not $Browser -or -not $Profile -or -not $env:RUNNER_TEMP -or
    $ExpectedSha256 -cnotmatch '^[0-9a-f]{64}$') { throw 'A signed binary and disposable profile are required' }
$Profile = [IO.Path]::GetFullPath($Profile)
$Browser = [IO.Path]::GetFullPath($Browser)
$temp = [IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd([IO.Path]::DirectorySeparatorChar)
$profileItem = Get-Item -LiteralPath $Profile
if ([IO.Path]::GetDirectoryName($Profile) -ine $temp -or
    [IO.Path]::GetFileName($Profile) -notmatch '^omni-popup-site-[A-Za-z0-9]+$' -or
    [IO.Path]::GetFileName($Browser) -ine 'chrome.exe' -or -not $profileItem.PSIsContainer -or
    ($profileItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Invalid browser or disposable profile identity'
}
$stage = 'binary-parity'
if ((Get-FileHash -LiteralPath $Browser -Algorithm SHA256).Hash -ine $ExpectedSha256) {
    throw 'The launched Chromium binary does not match the signed binary'
}

$stage = 'interop-loader'
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class OmniConsentWindow {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint process);
    [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr hwnd, int id);
    [DllImport("user32.dll")] public static extern bool IsChild(IntPtr parent, IntPtr child);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetClassName(IntPtr hwnd, StringBuilder text, int length);
}
'@

function Get-WindowPid([IntPtr] $Handle) {
    [uint32] $processId = 0
    [void][OmniConsentWindow]::GetWindowThreadProcessId($Handle, [ref] $processId)
    return $processId
}

function Test-NativePath($Element, $Root, [uint32] $Owner) {
    $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
    for ($i = 0; $Element -and $i -lt 48; $i++) {
        if ($Element.Current.ProcessId -ne $Owner -or
            $Element.Current.ControlType -eq [System.Windows.Automation.ControlType]::Document) { return $false }
        if ([System.Windows.Automation.Automation]::Compare($Element, $Root)) { return $true }
        $Element = $walker.GetParent($Element)
    }
    return $false
}

$stage = 'profile-process'
$fixturePids = @(Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" | Where-Object {
    $_.ExecutablePath -ieq $Browser -and $_.SessionId -eq $session -and
        (Test-ProfileCommand $_.CommandLine $Profile)
})
if ($fixturePids.Count -ne 1) { throw 'Expected exactly one signed browser process for the disposable profile' }
[uint32] $owner = $fixturePids[0].ProcessId
$condition = [System.Windows.Automation.Condition]::TrueCondition
if ($Install) {
    . (Join-Path $PSScriptRoot 'windows-native-picker-roles.ps1')
    . (Join-Path $PSScriptRoot 'windows-native-extension-picker.ps1')
    return
}
$diagnostics = [ordered]@{ foregroundOwner = $false; title = 0; scope = 0; allow = 0; deny = 0; ambiguous = $false }
$stage = 'prompt-discovery'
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
            $root = [System.Windows.Automation.AutomationElement]::FromHandle($handle)
            $nodes = $root.FindAll([System.Windows.Automation.TreeScope]::Subtree, $condition)
            if ($nodes.Count -gt 1400) { continue }
            $candidate = @{ title = @(); scope = @(); Allow = @(); Deny = @() }
            foreach ($node in $nodes) {
                $current = $node.Current
                $bucket = Get-PromptBucket ([string] $current.Name)
                if ($bucket -eq 'other' -or $current.IsOffscreen -or
                    -not (Test-NativePath $node $root $owner)) { continue }
                if ($bucket -in @('Allow', 'Deny') -and
                    ($current.ControlType -ne [System.Windows.Automation.ControlType]::Button -or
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
                $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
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
        } catch [System.Windows.Automation.ElementNotAvailableException] {
            continue
        }
    }
    if (-not $prompt) { Start-Sleep -Milliseconds 125; continue }

    # A real accessibility action on the browser's prompt. No page input, profile edits,
    # permissions overrides, DevTools dialog dismissal, or blind/global key presses.
    $stage = 'prompt-action'
    $button = $prompt[$Decision][0]
    $nativeAction = $null
    if (-not $button.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref] $nativeAction)) {
        throw 'Native consent button did not expose an accessible Invoke action'
    }
    if ([OmniConsentWindow]::GetForegroundWindow() -ne $foreground -or
        (Get-WindowPid $foreground) -ne $owner -or
        -not $button.Current.IsEnabled -or $button.Current.IsOffscreen -or
        $button.Current.ProcessId -ne $owner -or
        (Get-PromptBucket $button.Current.Name) -cne $Decision -or
        -not (Test-NativePath $button $root $owner)) { throw 'Permission prompt changed before the native action' }
    ([System.Windows.Automation.InvokePattern] $nativeAction).Invoke()
    [ordered]@{
        kind = 'windows-native-extension-permission'
        decision = $Decision.ToLowerInvariant()
        scope = 'loopback-only'
        action = 'native-uia-invoke'
        engine = 'windows-powershell-sta'
        signedGoogle = $true
        exactProfileOwner = $true
        visibleAllowAndDeny = $true
    } | ConvertTo-Json -Compress
    return
}
throw 'No unique foreground native OmniScrobbler loopback permission prompt'
