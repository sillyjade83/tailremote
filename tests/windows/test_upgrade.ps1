#Requires -Version 5.1
#Requires -RunAsAdministrator
# Disposable, signed-in Windows x64 VM only. Supply two or three increasing setup builds.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$N,
    [Parameter(Mandatory)][string]$N1,
    [string]$N2,
    [switch]$SkipConnection,
    [switch]$Uninstall,
    [string]$PriorBrand
)
$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:17583'
$key = 'HKLM:\SOFTWARE\TailRemoteTouch'
$dataDir = "$env:ProgramData\TailRemoteTouch"
$config = "$dataDir\settings.json"
$utf8 = [Text.UTF8Encoding]::new($false)
$marker = [guid]::NewGuid().ToString()
$preservedNetwork = $null

function Assert-Upgrade([bool]$Condition, [string]$Reason) {
    if (!$Condition) { throw $Reason }
}
function Get-SetupVersion([string]$Path) {
    $v = (Get-Item -LiteralPath $Path).VersionInfo
    return "$($v.FileMajorPart).$($v.FileMinorPart).$($v.FileBuildPart)"
}
function Get-Registrations {
    foreach ($root in 'HKLM:\Software','HKLM:\Software\WOW6432Node','HKCU:\Software','HKCU:\Software\WOW6432Node') {
        Get-ItemProperty "$root\Microsoft\Windows\CurrentVersion\Uninstall\*" -ErrorAction SilentlyContinue |
            Where-Object { $_.PSChildName -eq 'TailRemoteTouch' -or $_.DisplayName -eq 'TailRemote Touch' }
    }
}
function Get-HostService { Get-CimInstance Win32_Service -Filter "Name='TailRemoteTouch'" }
function Get-HostRules {
    Get-NetFirewallRule -PolicyStore PersistentStore |
        Where-Object { $_.DisplayName -in 'TailRemoteTouch','TailRemoteTouch (TCP)','TailRemoteTouch (UDP)' }
}
function Invoke-Setup([string]$Path, [int]$Expected = 0, [switch]$Remove) {
    $arguments = if ($Remove) { '--setup --uninstall /VERYSILENT' } else { '/VERYSILENT --remote-unlock' }
    $process = Start-Process -FilePath (Resolve-Path -LiteralPath $Path).Path -ArgumentList $arguments -PassThru
    if (!$process.WaitForExit(180000)) { throw "Setup timeout for $Path" }
    Write-Host "$Path exit $($process.ExitCode) (expected $Expected)"
    Assert-Upgrade ($process.ExitCode -eq $Expected) "Unexpected exit for $Path"
}
function Wait-HostReady([string]$Version) {
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    do {
        try {
            $response = Invoke-WebRequest "$base/version.json" -UseBasicParsing -TimeoutSec 3 -Headers @{'Cache-Control'='no-cache';Origin=$base}
            $body = $response.Content
            if ($body -is [byte[]]) { $body = $utf8.GetString($body) }
            $info = $body | ConvertFrom-Json
            $header = $response.Headers['X-TailRemote-Host'] -join ''
            $lastResult = "$($info.version)+$($info.build) host $header"
            if ($info.version -eq $Version -and $info.build -and $header -eq "$Version+$($info.build)") {
                $disk = Get-Content -LiteralPath "$dir\Web\version.json" -Raw | ConvertFrom-Json
                Assert-Upgrade ($disk.version -eq $Version -and $disk.build -eq $info.build) 'Disk and HTTP differ'
                Write-Host "Viewer $lastResult"
                return
            }
        } catch { $lastResult = $_.Exception.Message }
        Start-Sleep -Milliseconds 500
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "Expected $Version at /version.json. Last response $lastResult"
}
function Assert-Deployment([string]$Version) {
    Wait-HostReady $Version
    $svc = Get-HostService
    Assert-Upgrade ($svc.State -eq 'Running' -and $svc.StartMode -eq 'Manual' -and
        $svc.StartName -eq $identity -and $svc.PathName -eq $image) 'Service configuration changed'
    Assert-Upgrade ((sc.exe qfailure TailRemoteTouch | Out-String) -eq $recovery) 'Recovery policy changed'
    $live = Get-Process -Id $svc.ProcessId
    Assert-Upgrade ($live.Path -eq $exe -and (Get-SetupVersion $live.Path) -eq $Version) 'Service binary mismatch'
    $helpers = @(Get-CimInstance Win32_Process -Filter "Name='TailRemoteTouch.exe'" | Where-Object {
        $_.ExecutablePath -eq $exe -and $_.CommandLine -match ' --host( |$)' -and $_.ParentProcessId -eq $svc.ProcessId
    })
    Assert-Upgrade ($helpers.Count -eq 1 -and $helpers[0].SessionId -gt 0) 'Expected one interactive helper'
    $arp = @(Get-Registrations)
    $app = Get-ItemProperty $key
    Assert-Upgrade ($arp.Count -eq 1 -and $arp[0].PSChildName -eq 'TailRemoteTouch' -and
        $arp[0].DisplayVersion -eq $Version -and $arp[0].InstallLocation -eq $dir -and
        $app.Version -eq $Version -and $app.InstallLocation -eq $dir) 'Installed apps or machine identity mismatch'
    Assert-Upgrade ((Get-SetupVersion "$dir\tailremote-touch.com") -eq $Version) 'CLI mismatch'
    $rules = @(Get-HostRules)
    Assert-Upgrade ($rules.Count -eq 2) 'Missing or duplicate firewall rules'
    foreach ($name in 'TailRemoteTouch (TCP)','TailRemoteTouch (UDP)') {
        $matching = @($rules | Where-Object { $_.DisplayName -eq $name -and $_.Enabled -eq 'True' })
        Assert-Upgrade ($matching.Count -eq 1) "Expected one enabled rule for $name"
    }
    Assert-Upgrade (@(Get-ScheduledTask | Where-Object TaskName -like '*TailRemoteTouch*').Count -eq 0) 'Unexpected scheduled task'
    $saved = [IO.File]::ReadAllText($config) | ConvertFrom-Json
    Assert-Upgrade ($saved.upgradeProbe -eq $marker -and $saved.directNetwork.port -eq 17585) 'Config lost'
    if ($preservedNetwork) {
        Assert-Upgrade ($saved.directNetwork.enabled -eq $preservedNetwork.enabled -and
            $saved.directNetwork.token -ceq $preservedNetwork.token) 'Network settings or token changed'
    }
    Assert-Upgrade (Test-Path -LiteralPath "$dir\Web\index.html") 'Missing viewer'
    Assert-Upgrade (@(Get-ChildItem -Force -LiteralPath $dir -Filter '.setup-*').Count -eq 0) 'Unfinished transaction'
    Write-Host "Verified $Version service PID $($svc.ProcessId), helper PID $($helpers[0].ProcessId), rules $($rules.Count)"
}

Assert-Upgrade ([Environment]::Is64BitProcess) 'Run in x64 PowerShell'
if ((Get-HostService) -or (Get-Registrations) -or (Get-HostRules) -or
    (Test-Path $dataDir) -or (Test-Path "$env:LOCALAPPDATA\TailRemoteTouch\settings.json") -or
    (Test-Path "$env:ProgramFiles\TailRemote Touch") -or (Test-Path $key)) {
    throw 'Use a clean VM snapshot without TailRemoteTouch or existing data.'
}
$v0 = Get-SetupVersion $N
$v1 = Get-SetupVersion $N1
Assert-Upgrade ([version]$v0 -lt [version]$v1) 'Expected N < N1'
if ($N2) {
    $v2 = Get-SetupVersion $N2
    Assert-Upgrade ([version]$v1 -lt [version]$v2) 'Expected N1 < N2'
}

Invoke-Setup $N
$dir = (Get-ItemProperty $key).InstallLocation
$exe = "$dir\TailRemoteTouch.exe"
Wait-HostReady $v0
Stop-Service TailRemoteTouch
Set-Service TailRemoteTouch -StartupType Manual
$identity = (Get-HostService).StartName
$image = (Get-HostService).PathName
$recovery = sc.exe qfailure TailRemoteTouch | Out-String
New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
$settings = if (Test-Path $config) { [IO.File]::ReadAllText($config) | ConvertFrom-Json } else { [pscustomobject]@{} }
if (!$settings.directNetwork) {
    $settings | Add-Member -NotePropertyName directNetwork -NotePropertyValue ([pscustomobject]@{enabled=$false})
}
$settings.directNetwork | Add-Member -NotePropertyName port -NotePropertyValue 17585 -Force
$settings | Add-Member -NotePropertyName upgradeProbe -NotePropertyValue $marker
[IO.File]::WriteAllText($config, ($settings | ConvertTo-Json -Depth 100), $utf8)
Start-Service TailRemoteTouch
Assert-Deployment $v0
$stale = "$dir\Web\retired-probe.js"
$manifest = "$dir\install-manifest.txt"
[IO.File]::WriteAllText($stale, $marker)
[IO.File]::WriteAllText("$dir\retired.txt", $marker)
[IO.File]::AppendAllText($manifest, "`nretired.txt`n", $utf8)
if (!$SkipConnection) {
    Write-Host 'Connect a viewer over LAN or Tailscale within five minutes. Setup proceeds while connected.'
    $deadline = [DateTime]::UtcNow.AddMinutes(5)
    while ((Invoke-RestMethod "$base/api/status" -Headers @{Origin=$base} -TimeoutSec 5).connections -lt 1) {
        if ([DateTime]::UtcNow -gt $deadline) { throw 'No active viewer' }
        Start-Sleep -Seconds 1
    }
}
$preservedNetwork = ([IO.File]::ReadAllText($config) | ConvertFrom-Json).directNetwork
# Force the final swap to fail after replacing the binaries and Web.
$before = (Get-HostService).ProcessId
$lock = [IO.File]::Open($manifest, 'Open', 'Read', 'Read')
try { Invoke-Setup $N1 -Expected 1 } finally { $lock.Dispose() }
Assert-Deployment $v0
Assert-Upgrade ((Get-HostService).ProcessId -ne $before -and [IO.File]::ReadAllText($stale) -eq $marker) 'Rollback failed'

Invoke-Setup $N1
Assert-Deployment $v1
Assert-Upgrade (!(Test-Path $stale) -and !(Test-Path "$dir\retired.txt")) 'Old assets survived'

if ($PriorBrand) {
    Assert-Upgrade ((Get-SetupVersion $PriorBrand) -eq $v1) 'Branding repair must use identical versions'
    Invoke-Setup $PriorBrand
    Assert-Deployment $v1
    $previousBuild = (Get-Content "$dir\Web\version.json" -Raw | ConvertFrom-Json).build
    Assert-Upgrade ((Get-Content "$dir\Web\viewer.webmanifest" -Raw | ConvertFrom-Json).name -ceq 'TailRemote') 'Wrong baseline viewer'
    Invoke-Setup $N1
    Assert-Deployment $v1
    $newBuild = (Get-Content "$dir\Web\version.json" -Raw | ConvertFrom-Json).build
    Assert-Upgrade ($previousBuild -ne $newBuild) 'Repair retained the pre-brand viewer'
    Assert-Upgrade ((Get-Content "$dir\Web\viewer.webmanifest" -Raw | ConvertFrom-Json).name -ceq 'TailRemote Touch') 'Wrong viewer after repair'
}

$current = $N1
$expected = $v1
$previous = $N
if ($N2) {
    Invoke-Setup $N2
    Assert-Deployment $v2
    $current = $N2
    $expected = $v2
    $previous = $N1
}
Remove-Item -LiteralPath "$dir\Web\index.html"
Invoke-Setup $current
Assert-Deployment $expected
$before = (Get-HostService).ProcessId
Invoke-Setup $previous -Expected 1638
Assert-Deployment $expected
Assert-Upgrade ((Get-HostService).ProcessId -eq $before) 'Rejected downgrade interrupted the service'
if ($Uninstall) {
    Invoke-Setup $exe -Remove
    for ($i = 0; $i -lt 30 -and (Test-Path $dir); $i++) { Start-Sleep -Seconds 1 }
    Assert-Upgrade (!(Test-Path $dir) -and !(Get-HostService) -and !(Get-Registrations) -and !(Get-HostRules)) 'Incomplete uninstall'
    Assert-Upgrade ((Get-Content -Raw -LiteralPath $config | ConvertFrom-Json).upgradeProbe -eq $marker) 'Silent uninstall lost config'
}
