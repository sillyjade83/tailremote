#Requires -Version 5.1
[CmdletBinding()]
param([string]$Setup)
$ErrorActionPreference = 'Stop'
if (![Environment]::Is64BitProcess) { throw 'Use x64 PowerShell to see both registry views.' }

$dirs = @()
foreach ($hive in 'HKLM:', 'HKCU:') {
    foreach ($view in 'SOFTWARE', 'SOFTWARE\WOW6432Node') {
        $key = "$hive\$view\TailRemote"
        if (Test-Path -LiteralPath $key) {
            $app = Get-ItemProperty -LiteralPath $key
            $app | Format-List PSPath,InstallLocation,Version
            $dirs += $app.InstallLocation
        }
        $arp = "$hive\$view\Microsoft\Windows\CurrentVersion\Uninstall\*"
        foreach ($entry in (Get-ItemProperty -Path $arp -ErrorAction SilentlyContinue |
            Where-Object { $_.PSChildName -eq 'TailRemote' -or $_.DisplayName -like 'TailRemote*' })) {
            $entry | Format-List PSPath,PSChildName,DisplayName,DisplayVersion,Publisher,InstallLocation,
                DisplayIcon,UninstallString,QuietUninstallString
            $dirs += $entry.InstallLocation
        }
    }
}
Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\TailRemote\ServiceDiag' -ErrorAction SilentlyContinue |
    Format-List LastChildExitAt,LastChildExitCode
$svc = Get-CimInstance Win32_Service -Filter "Name='TailRemote'"
if ($svc) {
    $svc | Format-List Name,DisplayName,PathName,StartName,StartMode,State,ProcessId
    sc.exe qc TailRemote
    sc.exe qfailure TailRemote
} else { Write-Output 'TailRemote service absent' }
Get-CimInstance Win32_Process -Filter "Name='TailRemote.exe'" |
    Format-Table ProcessId,ParentProcessId,SessionId,ExecutablePath -AutoSize
Get-NetFirewallRule -DisplayName 'TailRemote','TailRemote (TCP)','TailRemote (UDP)' -ErrorAction SilentlyContinue |
    Format-Table DisplayName,Name,Enabled,Direction,Action,Profile
Get-ScheduledTask -TaskName '*TailRemote*' -ErrorAction SilentlyContinue | Format-Table TaskPath,TaskName,State

function Show-BinaryIdentity([string]$Path) {
    if (!(Test-Path -LiteralPath $Path -PathType Leaf)) { Write-Output "Missing $Path"; return }
    (Get-Item -LiteralPath $Path).VersionInfo | Format-List FileName,FileVersion,ProductVersion
    Get-AuthenticodeSignature -LiteralPath $Path | Format-List Path,Status,StatusMessage
}
if ($Setup) { Show-BinaryIdentity $Setup }
$dirs += "$env:ProgramFiles\TailRemote"
foreach ($dir in ($dirs | Where-Object { $_ -and $_ -match '^[A-Za-z]:\\' } | Sort-Object -Unique)) {
    Write-Output "Install directory $dir"
    Show-BinaryIdentity "$dir\TailRemote.exe"
    Show-BinaryIdentity "$dir\tailremote.com"
    if (Test-Path -LiteralPath "$dir\Web\version.json") {
        Get-Content -Raw -LiteralPath "$dir\Web\version.json" | ConvertFrom-Json | Format-List version,build,channel
    }
    Get-ChildItem -LiteralPath $dir -Force -ErrorAction SilentlyContinue | Format-Table Name,Length,LastWriteTime
}
foreach ($dir in "$env:ProgramData\TailRemote","$env:LOCALAPPDATA\TailRemote") {
    Write-Output "Data directory $dir (metadata only)"
    if (Test-Path -LiteralPath $dir) {
        Get-ChildItem -LiteralPath $dir -Force | Format-Table Name,Length,LastWriteTime,Attributes
    } else { Write-Output 'Absent' }
}
