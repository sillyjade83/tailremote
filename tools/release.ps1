[CmdletBinding(DefaultParameterSetName='Bump')]
param(
    [Parameter(ParameterSetName='Bump')][string]$Version,
    [Parameter(ParameterSetName='Current',Mandatory)][switch]$ReuseVersion,
    [string]$OutputDir = (Join-Path $PSScriptRoot '..\dist')
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$path = Join-Path $root 'VERSION'
$original = [IO.File]::ReadAllBytes($path)
$current = [version](Get-Content -LiteralPath $path -Raw).Trim()
if ($ReuseVersion) {
    $Version = $current.ToString()
} elseif (!$Version) {
    $Version = "$($current.Major).$($current.Minor).$($current.Build + 1)"
}
if ($Version -cnotmatch '^(0|[1-9][0-9]{0,4})(\.(0|[1-9][0-9]{0,4})){2}$' -or
    ([version]$Version).Major -gt 65535 -or ([version]$Version).Minor -gt 65535 -or
    ([version]$Version).Build -gt 65535) {
    throw 'Use major.minor.patch with three integers from 0 to 65535.'
}
if (!$ReuseVersion -and [version]$Version -le $current) {
    throw "Choose a version higher than $current or use -ReuseVersion for a repair build."
}
try {
    if (!$ReuseVersion) {
        [IO.File]::WriteAllText($path, "$Version`n", [Text.UTF8Encoding]::new($false))
    }
    & "$root\windows\release.ps1" -Version $Version -Architecture x64 -OutputDir $OutputDir
} catch {
    if (!$ReuseVersion) { [IO.File]::WriteAllBytes($path, $original) }
    throw
}
