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

The [Windows CI workflow](../.github/workflows/build-windows.yml) builds the host, runs unit, HTTP, streaming and tray tests, and packages both artifacts. Its PR job tests the installer against a lower-version fixture. For a deployed host, also verify Remote Unlock, LAN Direct and Tailscale on a real Windows desktop.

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

Run this in a clean workspace after packaging. It writes local files without signing, uploading, installing or changing the version.

```powershell
$version = (Get-Content VERSION -Raw).Trim()
node scripts/generate-latest-json.mjs --version $version --repo sillyjade83/tailremote --artifacts-dir dist --aliases-dir dist/latest --output dist/latest.json
Get-FileHash dist/TailRemoteTouch-*.exe, dist/TailRemoteTouch-*.zip -Algorithm SHA256
Get-Content dist/SHA256SUMS.txt
```

The manifest requires both `TailRemoteTouch-<version>-windows-x64-setup.exe` and `TailRemoteTouch-<version>-windows-x64.zip`. The keys are `windows-x64-setup` and `windows-x64`. The alias directory includes individual checksums. Supply `--repo owner/repo` outside Actions. CI defaults to `GITHUB_REPOSITORY`. A second download URL is included only with an explicit `--r2-base` or `R2_RELEASE_BASE`.

The [manual release workflow](../.github/workflows/release.yml) requires SignPath credentials even for test signing. Only the release-signing policy can enter publication. It generates checksums and the manifest from signed packages. Cloudflare deployment defaults to off and requires separate configuration. The Windows host's upstream application update feed stays disabled. [Viewer refresh](viewer-updates.md) operates independently.
