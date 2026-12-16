# Run on a dedicated interactive Windows test machine only.
param([Parameter(Mandatory)][string]$TestInput)
$ErrorActionPreference = 'Stop'
$script:failed = $false
function Invoke-TestSwipe([string]$Name, [long]$Handle = 0) {
    $trace = & $TestInput --swipe $Handle
    if ($LASTEXITCODE -eq 1) { $script:failed = $true }
    $level = if ($LASTEXITCODE -eq 0) { 'notice' } else { 'warning' }
    Write-Output "::${level}::$Name $trace"
}
Invoke-TestSwipe 'Native'

$edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
if (Test-Path $edge) {
    $profile = Join-Path $env:TEMP ("swipe-" + [guid]::NewGuid())
    $url = ([uri](Resolve-Path "$PSScriptRoot/touch-logger.html").Path).AbsoluteUri
    Start-Process $edge -ArgumentList "--user-data-dir=`"$profile`" --no-first-run --no-default-browser-check --app=`"$url`""
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Milliseconds 500
        $window = Get-Process msedge -ErrorAction SilentlyContinue |
            Where-Object MainWindowTitle -like '*TailRemote swipe logger down=0*' | Select-Object -First 1
        if ($window) { break }
    }
    if ($window) {
        Invoke-TestSwipe 'Edge' $window.MainWindowHandle.ToInt64()
        $window.Refresh()
        if ($window.MainWindowTitle -match 'down=\d+ move=\d+ up=\d+ cancel=\d+ scroll=\d+') {
            Write-Output "::notice::Edge $($Matches[0])"
            if ($Matches[0] -match 'down=[1-9]\d* .*scroll=0$') {
                Write-Output '::warning::Edge received the contact but did not scroll'
            }
        }
        $null = $window.CloseMainWindow()
    } else { Write-Output '::warning::Edge test window unavailable' }
} else { Write-Output '::warning::Edge unavailable' }

# Windows Server runners may have no interactive Settings app.
try {
    Add-Type -AssemblyName UIAutomationClient
    Start-Process 'ms-settings:appsfeatures'
    Start-Sleep -Seconds 5
    $settings = Get-Process SystemSettings,ApplicationFrameHost -ErrorAction SilentlyContinue |
        Where-Object MainWindowTitle -eq 'Settings' | Select-Object -First 1
    if (!$settings) { throw 'Settings unavailable' }
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($settings.MainWindowHandle)
    $filter = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::IsScrollPatternAvailableProperty, $true)
    $list = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $filter) |
        ForEach-Object { $_.GetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern) } |
        Where-Object { $_.Current.VerticallyScrollable } | Select-Object -Last 1
    if (!$list) { throw 'No scrollable list' }
    $before = $list.Current.VerticalScrollPercent
    Invoke-TestSwipe 'Settings' $settings.MainWindowHandle.ToInt64()
    Write-Output "::notice::Settings scroll percentage $before to $($list.Current.VerticalScrollPercent)"
} catch {
    Write-Output '::warning::No measurable Settings scroll area on this desktop'
}
if ($script:failed) { throw 'Native swipe failed. See the target annotations.' }
exit 0
