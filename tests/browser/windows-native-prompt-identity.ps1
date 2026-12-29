# Structural evidence derived from the signed browser's raw UIA tree.
function Test-ConsentTitleShape([int] $Windows, [int] $Headings, [int] $Foreign, [bool] $Dialog,
    [bool] $ScopeBound, [bool] $AllowBound, [bool] $DenyBound) {
    # Chromium exposes the Widget RootView name and can expose the visible title
    # label separately. Two independent heading or window nodes are not aliases.
    return $Dialog -and $ScopeBound -and $AllowBound -and $DenyBound -and $Foreign -eq 0 -and
        (($Windows -eq 1 -and $Headings -in @(0, 1)) -or ($Windows -eq 0 -and $Headings -eq 1))
}

function Test-ConsentTitleShapeFixtures {
    if (-not (Test-ConsentTitleShape 1 1 0 $true $true $true $true) -or
        -not (Test-ConsentTitleShape 1 0 0 $true $true $true $true) -or
        -not (Test-ConsentTitleShape 0 1 0 $true $true $true $true) -or
        (Test-ConsentTitleShape 2 0 0 $true $true $true $true) -or
        (Test-ConsentTitleShape 0 2 0 $true $true $true $true) -or
        (Test-ConsentTitleShape 1 2 0 $true $true $true $true) -or
        (Test-ConsentTitleShape 1 0 1 $true $true $true $true) -or
        (Test-ConsentTitleShape 1 1 0 $false $true $true $true) -or
        (Test-ConsentTitleShape 1 1 0 $true $false $true $true) -or
        (Test-ConsentTitleShape 1 1 0 $true $true $false $true) -or
        (Test-ConsentTitleShape 1 1 0 $true $true $true $false)) {
        throw 'Native consent unique-dialog matcher self-test failed'
    }
}

function Test-SameConsentElement($Left, $Right) {
    return $null -ne $Left -and $null -ne $Right -and
        [System.Windows.Automation.Automation]::Compare($Left, $Right)
}

function Get-ConsentNativePath($Element, $Root, [uint32] $Owner) {
    $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
    $nearest = $null
    for ($i = 0; $Element -and $i -lt 48; $i++) {
        $current = $Element.Current
        if ($current.ProcessId -ne $Owner -or
            $current.ControlType -eq [System.Windows.Automation.ControlType]::Document) { return }
        if (-not $nearest -and $current.ControlType -eq [System.Windows.Automation.ControlType]::Window) {
            $nearest = $Element
        }
        if (Test-SameConsentElement $Element $Root) { return [pscustomobject]@{ Window = $nearest } }
        $Element = $walker.GetParent($Element)
    }
}

function Test-ExplicitConsentDialog($Element) {
    if (-not $Element -or $Element.Current.IsOffscreen -or
        $Element.Current.ControlType -ne [System.Windows.Automation.ControlType]::Window) { return $false }
    # Chromium maps kDialog/kAlertDialog to the UIA Window type and may expose
    # the localized control name as "dialog" or "alert".
    if ($Element.Current.LocalizedControlType -in @('dialog', 'alert', 'alert dialog')) { return $true }
    $windowPattern = $null
    return $Element.TryGetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern, [ref] $windowPattern) -and
        ([System.Windows.Automation.WindowPattern] $windowPattern).Current.IsModal
}

function Find-ConsentPrompt([IntPtr] $Foreground, [IntPtr] $OwnerWindow, [uint32] $Owner, $Details) {
    $inventory = @{ title = @(); scope = @(); Allow = @(); Deny = @() }
    $Details.ambiguous = $false
    foreach ($label in @('title', 'scope', 'allow', 'deny', 'titleWindows', 'titleHeadings', 'foreignTitles', 'controlsBound')) {
        $Details[$label] = 0
    }
    foreach ($handle in (@($Foreground, $OwnerWindow) | Select-Object -Unique)) {
        $root = [System.Windows.Automation.AutomationElement]::FromHandle($handle)
        $nodes = $root.FindAll([System.Windows.Automation.TreeScope]::Subtree,
            [System.Windows.Automation.Condition]::TrueCondition)
        if ($nodes.Count -gt 1400) { return }
        foreach ($node in $nodes) {
            $current = $node.Current
            $bucket = Get-PromptBucket ([string] $current.Name)
            if ($bucket -eq 'other' -or $current.IsOffscreen) { continue }
            if ($bucket -in @('Allow', 'Deny') -and
                ($current.ControlType -ne [System.Windows.Automation.ControlType]::Button -or
                    $current.BoundingRectangle.IsEmpty)) { continue }
            $path = Get-ConsentNativePath $node $root $Owner
            if (-not $path) { continue }
            # Both root scans can enumerate the same control. Collapse only identical
            # UIA runtime identities, never different nodes merely sharing text.
            $same = @($inventory[$bucket] | Where-Object { Test-SameConsentElement $_.Node $node })
            if ($same.Count) {
                if (-not $same[0].Window -and $path.Window) { $same[0].Window = $path.Window }
                if ($same[0].Window -and $path.Window -and
                    -not (Test-SameConsentElement $same[0].Window $path.Window)) {
                    $Details.ambiguous = $true
                    return
                }
                continue
            }
            $inventory[$bucket] += [pscustomobject]@{
                Node = $node; Window = $path.Window; Type = $current.ControlType
            }
        }
    }
    foreach ($label in @('title', 'scope', 'Allow', 'Deny')) {
        $Details[$label.ToLowerInvariant()] = $inventory[$label].Count
    }
    if ($inventory.title.Count -gt 2 -or $inventory.scope.Count -gt 1 -or
        $inventory.Allow.Count -gt 1 -or $inventory.Deny.Count -gt 1) {
        $Details.ambiguous = $true
        return
    }
    if (-not ($inventory.title.Count -and $inventory.scope.Count -and
        $inventory.Allow.Count -and $inventory.Deny.Count)) { return }

    $named = @($inventory.title | Where-Object { $_.Type -eq [System.Windows.Automation.ControlType]::Window })
    if ($named.Count -gt 1) { $Details.titleWindows = $named.Count; $Details.ambiguous = $true; return }
    $anchor = if ($named.Count -eq 1) { $named[0].Node } elseif ($inventory.title.Count -eq 1) { $inventory.title[0].Window }
    $scopeBound = Test-SameConsentElement $inventory.scope[0].Window $anchor
    $allowBound = Test-SameConsentElement $inventory.Allow[0].Window $anchor
    $denyBound = Test-SameConsentElement $inventory.Deny[0].Window $anchor
    foreach ($entry in $inventory.title) {
        if (Test-SameConsentElement $entry.Node $anchor) { $Details.titleWindows++ }
        elseif ($entry.Type -eq [System.Windows.Automation.ControlType]::Text -and
            (Test-SameConsentElement $entry.Window $anchor)) { $Details.titleHeadings++ }
        else { $Details.foreignTitles++ }
    }
    $Details.controlsBound = ([int] $scopeBound) + ([int] $allowBound) + ([int] $denyBound)
    if (-not (Test-ConsentTitleShape $Details.titleWindows $Details.titleHeadings $Details.foreignTitles (Test-ExplicitConsentDialog $anchor) $scopeBound $allowBound $denyBound)) {
        $Details.ambiguous = $true
        return
    }
    if (-not $inventory.Allow[0].Node.Current.IsEnabled -or -not $inventory.Deny[0].Node.Current.IsEnabled) { return }
    return [pscustomobject]@{ Anchor = $anchor; Controls = $inventory }
}

function Test-ConsentPromptUnchanged($Before, $After) {
    if (-not $Before -or -not $After -or -not (Test-SameConsentElement $Before.Anchor $After.Anchor)) {
        return $false
    }
    foreach ($label in @('title', 'scope', 'Allow', 'Deny')) {
        if ($Before.Controls[$label].Count -ne $After.Controls[$label].Count) { return $false }
        foreach ($entry in $Before.Controls[$label]) {
            $matching = @($After.Controls[$label] | Where-Object { Test-SameConsentElement $entry.Node $_.Node })
            if ($matching.Count -ne 1) { return $false }
        }
    }
    return $true
}
