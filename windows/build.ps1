[CmdletBinding()]
param(
    [ValidateSet('x64')][string]$Architecture='x64',
    [string]$Version=(Get-Content -Raw "$PSScriptRoot/../VERSION").Trim(),
    [string]$Cache=(Join-Path $env:LOCALAPPDATA 'TailRemoteTouchBuild'),
    [switch]$Tests,
    [switch]$UnitTests,
    [switch]$HttpTests
)
$ErrorActionPreference='Stop'
$Version=$Version -replace '^[vV]', ''
$root=Split-Path $PSScriptRoot -Parent
if ($Version -ne (Get-Content -Raw "$root/VERSION").Trim()) {
    throw 'Version must match the repository VERSION. Use tools/release.ps1 to bump it.'
}
New-Item -ItemType Directory -Force $Cache | Out-Null
$Cache=(Resolve-Path $Cache).Path

& "$root/tailrtc/scripts/build_mbedtls_min.ps1" -Architecture $Architecture | Out-Host

# Link the same static CRT as the host. A preinstalled prefix also works
# for offline builds and allows pinning the vcpkg checkout outside this repo.
$aomRoot = $env:TAILREMOTE_AOM_ROOT
if (!$aomRoot) {
    $vcpkg = Get-Command vcpkg.exe -ErrorAction SilentlyContinue
    if (!$vcpkg) { throw 'Install vcpkg and add it to PATH or set TAILREMOTE_AOM_ROOT (see windows/README.md).' }
    $installed = Join-Path $Cache 'vcpkg-installed'
    & $vcpkg.Source install aom:x64-windows-static "--x-install-root=$installed" | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'vcpkg failed to install static libaom' }
    $aomRoot = Join-Path $installed 'x64-windows-static'
}
$aomRoot = (Resolve-Path -LiteralPath $aomRoot).Path
$build="$Cache/build-$Architecture"
$platform='x64'
$buildUnitTests=if($Tests -or $UnitTests){'ON'}else{'OFF'}
$buildHttpTests=if($HttpTests){'ON'}else{'OFF'}
& cmake -S "$root/windows" -B $build -A $platform `
    "-DTAILREMOTE_AOM_ROOT=$aomRoot" `
    "-DTAILREMOTE_BUILD_TESTS=$buildUnitTests" `
    "-DTAILREMOTE_HTTP_TESTS=$buildHttpTests" | Out-Host
if($LASTEXITCODE -ne 0){throw 'CMake configure failed'}
& cmake --build $build --config Release --parallel | Out-Host
if($LASTEXITCODE -ne 0){throw 'Windows build failed'}
$out="$build/Release"
foreach($doc in @('LICENSE','THIRD_PARTY_LICENSES.md')){
    $docPath=Join-Path $root $doc
    if(Test-Path -LiteralPath $docPath){Copy-Item -LiteralPath $docPath -Destination $out -Force}
}
$notices = "$out/THIRD_PARTY_LICENSES.md"
$sourceSha = if ($env:TRT_SOURCE_SHA) { $env:TRT_SOURCE_SHA } else { $env:GITHUB_SHA }
if ($sourceSha -cmatch '^[a-f0-9]{40}$' -and $env:GITHUB_REPOSITORY -match '^[\w-]+/[\w.-]+$') {
    $source = "https://github.com/$env:GITHUB_REPOSITORY/tree/$sourceSha"
    $text = [IO.File]::ReadAllText($notices).Replace('https://github.com/sillyjade83/tailremote-touch/tree/main', $source)
    [IO.File]::WriteAllText($notices, $text, [Text.UTF8Encoding]::new($false))
}
Add-Content -Encoding utf8 $notices "`n### Mbed TLS 3.6.4`n"
Get-Content -Raw "$root/licenses/mbedtls-3.6.4.txt" | Add-Content -Encoding utf8 $notices
Add-Content -Encoding utf8 $notices "`n### libaom`n"
Get-Content -Raw "$aomRoot/share/aom/copyright" |
    Add-Content -Encoding utf8 "$out/THIRD_PARTY_LICENSES.md"
Write-Output $out
