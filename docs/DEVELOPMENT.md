# Windows host and browser viewer

Build the host on Windows 10 or 11 x64. The browser viewer and PWA also run on iPhone, iPad, Android, macOS and Linux. Browser platform detection, portable TailRTC code and the Unix test harnesses serve these clients and CI.

## Build and package

Use the [Windows prerequisites and installation guide](../windows/README.md). In PowerShell at the repository root, start in a clean checkout with a fresh build directory.

```powershell
$cache = Join-Path $env:TEMP ("TailRemoteTouch-" + [guid]::NewGuid())
.\windows\build.ps1 -Architecture x64 -Cache $cache -UnitTests -HttpTests
.\windows\release.ps1 -Architecture x64 -Cache $cache -SkipBuild
```

The host and session helper use the same `TailRemoteTouch.exe`. Keep `tailremote-touch.com`, the staged `Web` directory and the license files with the portable host. The installer in `dist` contains the payload. The build directory's `TailRemoteTouch.Setup.exe` is the empty bootstrapper.

The [Windows CI workflow](../.github/workflows/build-windows.yml) builds the host, runs unit, HTTP, streaming and tray tests, and packages both artifacts. The installer job checks upgrades from a previous version, including the accepted Phase 4 setup for 3.1.0. For a deployed host, also verify Remote Unlock, LAN Direct and Tailscale on a real Windows desktop.

## Check the viewer

Use Node.js 22+, Python 3 and Chromium. With esbuild on PATH, the minifier also checks the bundled viewer.

```sh
python3 scripts/minify-web.py --check
node --test tests/*.test.mjs
python3 tests/web_smoke.py
python3 tests/web_update.py
```

[CI Checks](../.github/workflows/ci-checks.yml) also runs the [TailRTC sanitizer suites](../tailrtc/README.md) with Mbed TLS and OpenSSL on Ubuntu. These runners do not build a Linux desktop host.

## Validate release metadata locally

Run in the same clean Git checkout after packaging. The generator requires Node.js 22+ and Git. Use the same `GITHUB_REPOSITORY` as the build when verifying downloaded test files.

```powershell
$version = (Get-Content VERSION -Raw).Trim()
node scripts/generate-latest-json.mjs --version $version --artifacts-dir dist --verify
Get-FileHash dist/TailRemoteTouch-*.exe, dist/TailRemoteTouch-*.zip, dist/latest.json -Algorithm SHA256
Get-Content dist/SHA256SUMS.txt
```

See [test builds, publishing controls and recovery](release.md) for the manifest schema and approval requirements. [Viewer refresh](viewer-updates.md) works independently of disabled host updates.
