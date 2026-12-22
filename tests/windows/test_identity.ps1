#Requires -Version 7.0
#Requires -RunAsAdministrator
# Real service/installer tests on a new GitHub-hosted machine only.
param([Parameter(Mandatory)][string]$Original, [Parameter(Mandatory)][string]$Touch)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'Requires an empty GitHub-hosted Windows runner'
}
$run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$arp = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
function Product($id, $name, $cli, $setup, $control, $direct) {
    $dir = "$env:ProgramFiles\$name"
    @{
        Id=$id; Name=$name; Cli=$cli; Dir=$dir; Exe="$dir\$id.exe"; Setup=(Resolve-Path $setup).Path
        Key="HKLM:\Software\$id"; Data="$env:ProgramData\$id"; Url="http://127.0.0.1:$control"
        Direct=$direct; Link=([Environment]::GetFolderPath('CommonPrograms') + "\$name.lnk")
    }
}
$old = Product TailRemote TailRemote tailremote.com $Original 17581 7444
$new = Product TailRemoteTouch 'TailRemote Touch' tailremote-touch.com $Touch 17583 7454
function Check($condition, $reason) { if (!$condition) { throw $reason } }
function ServiceOf($p) { Get-CimInstance Win32_Service -Filter "Name='$($p.Id)'" }
function RulesOf($p) {
    Get-NetFirewallRule -PolicyStore PersistentStore |
        Where-Object DisplayName -in "$($p.Id) (TCP)","$($p.Id) (UDP)"
}
function RunSetup($file, $options, $expected=0) {
    $proc = Start-Process $file -ArgumentList $options -PassThru
    Check ($proc.WaitForExit(180000)) 'Setup timeout'
    Check ($proc.ExitCode -eq $expected) "Unexpected exit $($proc.ExitCode) from $file"
}
function Install($p) {
    Write-Host "Installing $($p.Id)"
    RunSetup $p.Setup '/VERYSILENT --remote-unlock'
    # Seed independent login entries to exercise uninstall, even without a UI session.
    New-ItemProperty $run -Name $p.Id -Value ('"' + $p.Exe + '" --tray') -Force | Out-Null
}
function AssertRunning($p, $samePid=0) {
    $online = $false
    for ($i=0; $i -lt 45; $i++) {
        try {
            $v = Invoke-RestMethod "$($p.Url)/version.json" -Headers @{Origin=$p.Url} -TimeoutSec 2
            $sock = [Net.Sockets.TcpClient]::new('127.0.0.1', $p.Direct)
            $sock.Dispose()
            $online = $v.build -and $v.build -eq (Get-Content "$($p.Dir)\Web\version.json" -Raw | ConvertFrom-Json).build
            if ($online) { break }
        } catch {}
        Start-Sleep 1
    }
    Check $online "$($p.Id) control or LAN listener unavailable"
    $service = ServiceOf $p
    Check ($service.State -eq 'Running' -and (Get-Process -Id $service.ProcessId).Path -eq $p.Exe) 'Wrong service'
    Check (!$samePid -or $service.ProcessId -eq $samePid) 'Sibling service restarted'
    Check ((Get-ItemPropertyValue $p.Key InstallLocation) -eq $p.Dir) 'Registration conflict'
    Check ((Get-ItemPropertyValue "$arp\$($p.Id)" DisplayName) -eq $p.Name) 'ARP conflict'
    Check ((Get-ItemPropertyValue $run $p.Id) -eq ('"' + $p.Exe + '" --tray')) 'Login entry conflict'
    Check ((Get-Content "$($p.Data)\settings.json" -Raw | ConvertFrom-Json).identityProbe -eq $p.Id) 'Config conflict'
    Check ((New-Object -ComObject WScript.Shell).CreateShortcut($p.Link).TargetPath -eq $p.Exe) 'Shortcut conflict'
    $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
    Check ((Get-Command $p.Cli).Source -eq "$($p.Dir)\$($p.Cli)") 'CLI resolution conflict'
    $help = & $p.Cli --help | Out-String
    Check ($LASTEXITCODE -eq 0 -and $help.Contains([IO.Path]::GetFileNameWithoutExtension($p.Cli))) 'CLI launcher failed'
    if ($p.Id -eq 'TailRemoteTouch') {
        Check ($help.Contains('TailRemote Touch') -and $help.Contains('AGPL-3.0')) 'Missing CLI attribution'
        Check ($service.DisplayName -ceq 'TailRemote Touch Remote Unlock Service') 'Service display name mismatch'
    }
    $rules = @(RulesOf $p)
    Check ($rules.Count -eq 2) 'Incorrect firewall rule count'
    foreach ($rule in $rules) {
        $program = ($rule | Get-NetFirewallApplicationFilter).Program
        Check ([Environment]::ExpandEnvironmentVariables($program) -eq $p.Exe) 'Wrong firewall application'
    }
    Write-Host "Verified $($p.Id) service $($service.ProcessId) and independent listeners, settings, CLI, shortcut and firewall"
}
function Uninstall($p) {
    RunSetup $p.Exe '--setup --uninstall /VERYSILENT'
    for ($i=0; $i -lt 30 -and (Test-Path $p.Dir); $i++) { Start-Sleep 1 }
    Check (!(ServiceOf $p)) "$($p.Id) service survived uninstall"
    Check (!(RulesOf $p)) "$($p.Id) firewall rules survived uninstall"
    Check (!(Test-Path "$arp\$($p.Id)")) "$($p.Id) registration survived uninstall"
    Check (!(Test-Path $p.Dir)) "$($p.Id) directory survived uninstall"
    Check (!(Test-Path $p.Link)) "$($p.Id) shortcut survived uninstall"
    # Missing properties can throw even with SilentlyContinue. Test absence
    # by name so an empty leftover value is also a failure.
    Check ($p.Id -notin (Get-Item $run).GetValueNames()) "$($p.Id) login entry survived uninstall"
    Check ((Get-Content "$($p.Data)\settings.json" -Raw | ConvertFrom-Json).identityProbe -eq $p.Id) 'Data lost'
}
foreach ($p in $old,$new) {
    Check (!(ServiceOf $p) -and !(Test-Path $p.Key) -and !(Test-Path $p.Dir) -and
           !(Test-Path $p.Data) -and !(Test-Path "$arp\$($p.Id)")) 'Existing installation, refusing test'
}
foreach ($p in $old,$new) {
    New-Item $p.Data -ItemType Directory | Out-Null
    @{identityProbe=$p.Id;directNetwork=@{enabled=$true;port=$p.Direct}} |
        ConvertTo-Json | Set-Content "$($p.Data)\settings.json" -Encoding utf8NoBOM
}
Install $old
AssertRunning $old
$oldPid = (ServiceOf $old).ProcessId
$lock = [Threading.Mutex]::new($true,'Global\TailRemote.Setup.Transaction')
try { Install $new } finally { $lock.ReleaseMutex(); $lock.Dispose() }
AssertRunning $new
AssertRunning $old $oldPid
$newPid = (ServiceOf $new).ProcessId
RunSetup $new.Exe ('--apply-update "' + $old.Dir + '" "' + $old.Dir + '" 0 0') 1
AssertRunning $new $newPid
Install $new
AssertRunning $new
Uninstall $new
AssertRunning $old $oldPid
Uninstall $old

Install $new
AssertRunning $new
$newPid = (ServiceOf $new).ProcessId
Install $old
AssertRunning $old
AssertRunning $new $newPid
Uninstall $old
AssertRunning $new $newPid
Uninstall $new
