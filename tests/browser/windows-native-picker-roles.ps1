# The classic Shell IFileOpenDialog hosts its filename entry inside a combo box.
# FileNameControlHost/1148 are provider structure, not a license to use arbitrary edits.
function Get-PickerRole([string] $Kind, [string] $Name, [string] $AutomationId, [bool] $InFilenameHost) {
    $label = ($Name -replace '&', '').Trim()
    if ($Kind -ceq 'Edit' -and ($label -imatch '^(Folder|File name):?$' -or
        ($InFilenameHost -and ($AutomationId -in @('', '1001', '1148') -or -not $label)))) { return 'path' }
    if ($Kind -ceq 'Button' -and ($label -ieq 'Select Folder' -or ($AutomationId -eq '1' -and -not $label))) {
        return 'confirm'
    }
    return 'other'
}

function Test-PickerRoles {
    if ((Get-PickerRole 'Edit' '' '1001' $true) -ne 'path' -or
        (Get-PickerRole 'Edit' 'Folder:' '' $false) -ne 'path' -or
        (Get-PickerRole 'Edit' 'File &name:' '1148' $true) -ne 'path' -or
        (Get-PickerRole 'Edit' 'Search' '1001' $false) -ne 'other' -or
        (Get-PickerRole 'ComboBox' 'Folder:' '1148' $true) -ne 'other' -or
        (Get-PickerRole 'Button' '&Select Folder' '1' $false) -ne 'confirm' -or
        (Get-PickerRole 'Button' '' '1' $false) -ne 'confirm' -or
        (Get-PickerRole 'Button' 'Cancel' '1' $false) -ne 'other' -or
        (Get-PickerRole 'Edit' 'Select Folder' '1' $false) -ne 'other') {
        throw 'Native Shell folder-picker role self-test failed'
    }
}
