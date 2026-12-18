[CmdletBinding()]
param(
    [ValidateSet('x64')][string]$Architecture='x64',
    [string]$Version=(Get-Content -Raw "$PSScriptRoot/../VERSION").Trim(),
    [string]$Cache=(Join-Path $env:LOCALAPPDATA 'TailRemoteBuild'),
    [switch]$Tests,
    [switch]$UnitTests,
    [switch]$HttpTests
)
$ErrorActionPreference='Stop'
$Version=$Version -replace '^[vV]', ''
$root=Split-Path $PSScriptRoot -Parent
New-Item -ItemType Directory -Force $Cache | Out-Null
$Cache=(Resolve-Path $Cache).Path

& "$root/tailrtc/scripts/build_mbedtls_min.ps1" -Architecture $Architecture | Out-Host

$build="$Cache/build-$Architecture"
$platform='x64'
$buildUnitTests=if($Tests -or $UnitTests){'ON'}else{'OFF'}
$buildHttpTests=if($HttpTests){'ON'}else{'OFF'}
& cmake -S "$root/windows" -B $build -A $platform `
    "-DTAILREMOTE_CODEC_ROOT=$env:TAILREMOTE_CODEC_ROOT" `
    "-DTAILREMOTE_BUILD_TESTS=$buildUnitTests" `
    "-DTAILREMOTE_HTTP_TESTS=$buildHttpTests" `
    "-DTAILREMOTE_VERSION=$Version" | Out-Host
if($LASTEXITCODE -ne 0){throw 'CMake configure failed'}
& cmake --build $build --config Release --parallel | Out-Host
if($LASTEXITCODE -ne 0){throw 'Windows build failed'}
$out="$build/Release"
foreach($doc in @('LICENSE','THIRD_PARTY_LICENSES.md')){
    $docPath=Join-Path $root $doc
    if(Test-Path -LiteralPath $docPath){Copy-Item -LiteralPath $docPath -Destination $out -Force}
}
if ($env:TAILREMOTE_CODEC_ROOT) {
    foreach ($port in 'libvpx','aom') {
        Get-Content -Raw "$env:TAILREMOTE_CODEC_ROOT/share/$port/copyright" |
            Add-Content -Encoding utf8 "$out/THIRD_PARTY_LICENSES.md"
    }
}
Write-Output $out
