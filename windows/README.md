# Windows host

Read the [side-by-side and migration guide](../docs/windows-identity.md) before installation. Upgrade only existing Touch installations.

Install via the single-file `TailRemoteTouch-<version>-windows-x64-setup.exe` installer (or extract the portable `.zip` and run `TailRemoteTouch.exe` in the signed-in desktop session). Install Tailscale, connect it to the tailnet and enable HTTPS (or switch to LAN / VPN mode). The native Win32 panel uses the Windows system libraries. The tray menu opens the panel or quits the host. Use the HTTPS address shown in the panel on another tailnet device.

## Command-line build

See [viewer updates and recovery](../docs/viewer-updates.md) for viewer deployment and version checks.

Use PowerShell, Python 3, CMake 3.24+, Visual Studio 2022 C++ Build Tools with the target architecture and a recent Windows 10/11 SDK. Install vcpkg with `vcpkg.exe` on PATH. The script installs `aom:x64-windows-static` into the build cache. For offline builds set `TAILREMOTE_AOM_ROOT` to an installed x64-windows-static prefix containing libaom headers, library and share/aom/copyright. The IDE is optional. The build script verifies downloaded SDKs and headers and writes intermediate files under LocalAppData/TailRemoteTouchBuild.

```powershell
.\windows\build.ps1 -Architecture x64
```

No MSYS2, MinGW, or FFmpeg toolchain is required - hardware encoding uses native Windows Media Foundation directly with zero third-party DLLs, and media transport uses the in-tree C TailRTC core.

H.264 is the default. Select **Stream → Codec → AV1** to reconnect with the software libaom screen encoder. This can increase host CPU use. The browser must offer WebRTC AV1 Main (8-bit 4:2:0). The viewer keeps the browser's full codec list and local SDP. Signaling requests AV1 Main Level 5.0 (level-idx=12) for an omitted or default 3.1 level, including when audio is added. The viewer probes Level 4.0 (index 8) if MediaCapabilities rejects 5.0. When both parameterized probes report unsupported or probing is unavailable, explicit AV1 selection still tries Level 5.0 if WebRTC offers Main. This avoids a default 3.1 cap (1440×900 reduced to 1296×810) on receivers with inconclusive probes. Explicit lower levels remain in force. First-frame recovery guards the trial.

AV1 follows the host display on phones and desktops independently of the viewer’s screen size. Advanced & diagnostics shows the host level, encoder mode, capture source and encoded dimensions. The debug overlay shows the negotiated ceiling. A 1440×900 desktop stays at its native size and libaom may declare a lower level in the bitstream. The viewer requests up to 30 Mbps for desktops above 1920×1080 pixels, 12 Mbps for smaller desktops and 3 Mbps with Data saver. The host caps Level 4.0 at 12 Mbps. Software 4K encoding can require substantial CPU time. Actual frame rate depends on the desktop and the host. TailRTC reserves 2,048 outgoing RTP packet slots for Level 5.0 sessions so larger keyframes can queue before transmission. Other sessions keep 1,024 slots.

**Stream → AV1 FPS limit** is available when both Mode and Video quality are Maxxing. Each display remembers its own ceiling (15, 30, 45, 60, 75 or 100 fps, default 30). Data Saver, Sharp text and Smooth retain 30 fps. Changing the rate reconnects to probe the decoder and rearm first-frame recovery. If a non-default rate fails, the viewer tries 30 fps before compatibility mode or H.264. The saved request is kept. Stats HUD shows the applied ceiling (≤) separately from received frames per second (RX). Still desktops deliberately send fewer frames.

The host limits AV1 to the display refresh rate and the negotiated luma budget at the fitted dimensions. Level 5.0 allows 248,832,000 pixels per second, enough for 1440×900 at all six rates or 3840×2160 at 30 fps. On a 60 Hz desktop a 100 fps request applies at most 60 fps. Level 4.0 permits 48 fps at 1440×900. The CPU and network may deliver less.

In **Stream → Advanced & diagnostics**, **AV1 FPS** shows the selected rate, the host's last accepted FPS request and the capture ceiling. **Probe** records MediaCapabilities results during negotiation. For a selected rate above 30 fps, a negative probe is advisory. The viewer requires native WebRTC AV1 Main and tries the selected ceiling once. A negotiation or first-frame failure triggers one 30 fps retry. **Reason** shows the original rate and failed stage on retry, or the host limit when clamped. The host reports its display frequency and the negotiated pixel budget separately. **Encoded** and **decoded** use changes in frame counters divided by elapsed time at their respective endpoints. Allow two samples while moving a window.

To check playback, play a known 60 fps clip for 15 seconds on a 60 Hz display. Compare selected → sent → ceiling with measured encoded and decoded FPS. A 60 fps ceiling alone does not establish sustained 60 fps playback.

For AV1, open `?debug=1` before connecting. The [video] line shows the capture method, host process CPU across all sessions as a percentage of the machine, and p50/p95 milliseconds over the last **n** encoded frames (up to 900). **capture** includes waiting for desktop changes and unsuccessful polls, excluding the frame limiter's sleep. **color** includes RGB-to-NV12 and NV12-to-I420 work. GPU conversion is asynchronous, so its submission appears under color and any GPU wait at map time appears under **readback**. **libaom** times just the encode call. These percentiles are independent and should not be added together. The general ms/frame figure also includes setup, readback, and packet delivery.

For a fixed-input comparison build Windows with `-UnitTests` and run `test_av1.exe --benchmark` from the build output. Each trial uses the same 1440×900 motion or fine-text frames, 60 fps timestamps and 12 Mbps target. It measures conversion plus encode throughput after 20 warm-up frames and separately decodes to measure luma PSNR. It excludes screen capture and network time. Compare both baseline runs to check for VM variation.

If AV1 cannot start, the H.264 fallback message and debug overlay distinguish missing capabilities, local offer, host response, remote answer, and first-frame timeout. AV1 keyframes group the sequence header with the first frame fragment to avoid a header-only keyframe on receivers that infer frame boundaries from RTP fragmentation flags.

After one keyframe request, a stalled AV1 viewer receiving packets with no decoded frame requests a single in-place encoder restart. This keeps WebRTC and input connected, uses libaom's default coding tools with one tile and limits capture to 1280×720 pixels (portrait supported) and 5 Mbps or a lower existing limit. The debug line shows mode=normal or mode=compat. If playback still fails, the viewer returns to H.264 and reports packets, losses, received and decoded frames, decoded keyframes, PLI and NACK counts. A question mark means the browser omitted a counter.

The encoder uses full NV12 capture surfaces and a single RTP layer. It follows the existing congestion controller with a maximum frame size of 3840×2160 (portrait supported) or the receiver's lower level. Auto and Sharp text use speed 10. Smooth uses 11. In normal mode at speed 10 with a long edge of 960–1919 pixels and four workers, applied ceilings above 30 fps use tile parallelism alone (2×2 tiles, rowMT=0). Lower ceilings and compatibility mode retain the existing row multithreading policy. The host recreates the codec after capture size or policy changes.

Use `?debug=1` to compare AV1 and H.264 with the same display and motion. Record the negotiated codec, decoded dimensions, fps, bitrate, dropped frames, encoder ms/frame and the host [video] line. Its q64 value uses libaom's 0–63 scale. Check CPU in Task Manager. Test audio activation and forced keyframes after restoring a background tab.

The browser can receive WASAPI loopback audio via TailOpus (in-tree RFC 6716 CELT encoder). Encoder availability depends on the GPU driver and installed media components. Windows N editions require the appropriate media components. Desktop Duplication provides the main capture path. The optional monitor/window capture fallback uses Windows Graphics Capture interop available from Windows 10 version 1903. In Display, choose a supported physical resolution or match the viewer's pixel dimensions. Windows keeps the current DPI scaling. Restore returns to the original mode, and closing the last viewer restores temporary changes after a three-second grace period. Virtual displays are supported via 1-click guided installation of the open-source Windows Virtual Display Driver (pinned archive with SHA-256 and driver signature checks).

## Tests

Pass `-UnitTests` (or `-Tests`) when building to compile the Windows CTest unit test suite, then run `ctest` from the build directory:

```powershell
.\windows\build.ps1 -Architecture x64 -UnitTests
ctest --test-dir "$env:LOCALAPPDATA\TailRemoteTouchBuild\build-x64" -C Release --output-on-failure
```

Pass `-HttpTests` to build `tailremote-http-test.exe` for the raw TCP HTTP contract suite in `tests/windows/test_http_contract.py`.

To run the native Win32 panel UI smoke test in an interactive Windows session, run `tests/gui/windows_ui_smoke.ps1`.

## Windows releases and in-place upgrades

Use x64 PowerShell at the repository root with the build prerequisites above. Use a Git checkout with Node.js 22+ for package metadata. Put esbuild on PATH for the smaller viewer bundle. The custom EXE bootstrapper extracts the host and runs its setup UI. Setup asks for UAC approval for machine changes. Run silent commands from an elevated shell for unattended deployment.

1. Before upgrading, run `./tools/check-installed.ps1` on the target PC. Compare the output with `kAppKey`, `kUninstKey`, `defaultInstallDir` and `ServiceState::inspect` in `installer/InstallerCore.cpp`. Expect one HKLM entry under `SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\TailRemoteTouch`. Its directory should match `HKLM\SOFTWARE\TailRemoteTouch\InstallLocation` and the path in the `TailRemoteTouch` service command `"<dir>\TailRemoteTouch.exe" --service`. The default is `%ProgramFiles%\TailRemote Touch`. The stock service uses LocalSystem. There is no generated MSI identity. Investigate other keys or paths before replacing a different distribution.
2. Build the checked-in release with `./tools/release.ps1 -ReuseVersion`. For the next release run `./tools/release.ps1` to increment the patch, or use `-Version X.Y.Z` to specify a higher release. Each field is 0–65535. Keep the resulting root `VERSION` with the source. This value feeds Windows version resources, setup, Installed apps and the stamped viewer. Build hashes identify viewer content within a release. Give changed releases a higher number. Reserve the same version for repair.
3. Use the successful build's `dist/TailRemoteTouch-<version>-windows-x64-setup.exe`. The build directory only contains an empty bootstrapper. If packaging fails the wrapper restores VERSION. Discard failed artifacts. Packaging reports the binary, web assets and installer sizes for reference. There is no installer size limit. Local releases are unsigned by default. Setting `SIGN_THUMBPRINT` selects an installed certificate for signtool signing and verification. Inspect the final signature with `./tools/check-installed.ps1 -Setup <path>`.
4. Launch the new package directly over the existing installation. The service restart disconnects current viewers. Reconnect after setup. Verify both LAN and Tailscale access, the same credentials, the viewer version, and the service account, start mode and recovery actions. Retire installers predating the downgrade check since they cannot enforce it.

For unattended installation, set `$setup` to the full setup path and use the following commands.

```powershell
$p = Start-Process -FilePath $setup -ArgumentList '/VERYSILENT --remote-unlock' -PassThru
$p.WaitForExit()
$p.ExitCode
```

`/SILENT`, `/S` and `/quiet` are aliases. A new installation defaults to the service. Use `--no-remote-unlock` for a new user-mode host. Existing services keep their configuration, including a disabled start type. `--open-panel` opens the panel after silent install. Success returns 0, a blocked downgrade returns 1638, and other failures return nonzero. Rerun the same installer to repair.

### File ownership and recovery

Setup stages and verifies the package before stopping the service. It swaps files on the same volume, replaces the dedicated `Web` tree in full and retires obsolete manifest entries. The reserved package names are `TailRemoteTouch.exe`, `tailremote-touch.com`, `LICENSE`, `THIRD_PARTY_LICENSES.md`, legacy `Uninstall.exe` and `install-manifest.txt`. Keep custom files outside Web. Unlisted files outside these paths are preserved. One TCP and one UDP rule serve the same executable. Setup creates no scheduled task.

For a failed move, registration, firewall setup or service start, setup reverses the moves, restores registration values and attempts to resume the previous service. Locks get bounded retries and Restart Manager reports blocking PIDs when available. Close the indicated application and retry. Rollback covers detected errors. Sudden power loss or forced termination can interrupt it. If restoration fails, retain the reported `.setup-*\old` backup for recovery. Avoid deleting this directory until recovery is complete.

Host settings and authentication data stay in `%ProgramData%\TailRemoteTouch\settings.json` without importing legacy user data. The schema is unchanged. Panel preferences remain under HKCU, service diagnostics under `HKLM\SOFTWARE\TailRemoteTouch\ServiceDiag` and Windows Application events. Setup leaves certificates, Tailscale state and logs alone.

Uninstall through Installed apps. The default answer keeps data. Yes deletes only the machine settings file and the uninstalling administrator's optional Touch `%LOCALAPPDATA%\TailRemoteTouch\settings.json`. Silent uninstall uses the registered `QuietUninstallString` (`"<dir>\TailRemoteTouch.exe" --setup --uninstall /VERYSILENT`) and keeps data. Windows PowerShell removes the renamed running image after exit and removes the install directory only if empty. Local policy blocking PowerShell or persistent locks can leave files behind.

### Disposable VM upgrade test

Use a clean snapshot with a signed-in desktop, an elevated x64 PowerShell session, and three successively higher releases built with these safeguards. Run from outside the installation directory.

```powershell
./tests/windows/test_upgrade.ps1 -N $firstPackage -N1 $secondPackage -N2 $thirdPackage -Uninstall
```

Connect a viewer when prompted. For LAN enable direct networking on the test port 17585. The test waits for a live session, checks settings, SCM, helper, firewall, Installed apps, disk and HTTP versions, forces rollback with a locked manifest, upgrades again, repairs missing HTML and tries a downgrade. Omit `-Uninstall` to inspect the final deployment. `-SkipConnection` omits the active-viewer check.

On failure, capture the setup exit code, first failed assertion, service and helper PIDs, version/build and `X-TailRemote-Host` from `http://127.0.0.1:17583/version.json`, and debug output prefixed `TailRemoteTouch.Setup` (including Win32 errors, lock PIDs and rollback result). Include Application event 1001 for TailRemoteTouch helper exits. Redact personal paths and never send settings files, tokens or PINs.

### Pull request validation

The existing Build Windows (Unsigned) workflow uploads the candidate setup in `windows-x64-unsigned-packages`. Its upgrade job downloads that exact package. It builds a disposable lower-version installer from the same source using the PR base version. For packaging or documentation changes with identical host and viewer sources, CI uses the previous patch number for the fixture. Both installers enforce downgrade protection. The fixture stays on the runner. The two-package test first forces a locked-manifest rollback, then verifies upgrade, repair, blocked downgrade and silent uninstall. The third package is optional for an additional upgrade on a VM. The hosted test skips the connected viewer. Use the identity check and the live LAN and Tailscale steps above for real legacy installations.
