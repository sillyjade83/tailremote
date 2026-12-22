# TailRemote Touch

Control a Windows PC from a phone, tablet or desktop browser. TailRemote Touch is an independently maintained fork of [TailRemote](https://github.com/LewisOrton/tailremote), created by [Lewis Orton](https://lewiso.com/about) and contributors. This fork focuses on touch input, a readable desktop on small screens and a separate Windows installation that can coexist with the original.

[繁體中文](docs/i18n/README.zh-TW.md) · [简体中文](docs/i18n/README.zh-CN.md) · [日本語](docs/i18n/README.ja.md) · [한국어](docs/i18n/README.ko.md) · [Deutsch](docs/i18n/README.de.md) · [Français](docs/i18n/README.fr.md) · [Español](docs/i18n/README.es.md) · [Português](docs/i18n/README.pt.md)

**Status** — 3.1.0 development builds for testing. No public Touch release is offered here. The Windows host does not install upstream application updates. Inherited icons are temporary.

| Component | Supported platform |
|---|---|
| Host | Windows 10 or 11 x64 |
| Viewer | iPhone and iPad Safari, Android Chrome, compatible WebRTC browsers on Windows, macOS and Linux |
| Home Screen / PWA | Where the browser permits installation. A live connection to the host is required. |

## Connect to your PC

1. Build the [Windows packages](#build-from-source) or obtain a trusted test package built from this fork. Verify its SHA-256 against the corresponding CI run. Test packages are unsigned.
2. Run `TailRemoteTouch-3.1.0-windows-x64-setup.exe` with administrator approval. For portable use, extract the entire ZIP and run `TailRemoteTouch.exe` beside its `Web` folder in the signed-in session.
3. Open **TailRemote Touch** in the tray. Choose a connection method below, then open the displayed URL on your other device or scan the QR code. Keep access links private.
4. In the viewer, select a display. Choose **Touch** to act directly on the screen or **Trackpad** to move a relative pointer.

**Tailscale** — Connect both devices to your tailnet. Enable MagicDNS and HTTPS certificates for Tailscale Serve. The default viewer URL is `https://<device>.<tailnet>.ts.net:7453`. Restrict access to trusted devices. Allow TCP 7453 and WebRTC's dynamic UDP traffic in applicable network policies.

**LAN Direct** — Enable Direct Network in the panel and choose the correct interface. The default TCP port is 7454. Use the generated link on a trusted LAN or encrypted VPN. Direct HTTP can expose credentials to observers. Never forward this port to the public internet. See [security guidance](SECURITY.md).

**Existing installs** — Older custom-ui builds shared the original Windows identity. Touch installs separately and does not import credentials. Use the [coexistence and migration guide](docs/windows-identity.md) before changing an existing setup.

## Using the viewer

- In Touch mode, tap or scroll with one finger. Use two fingers to pan or pinch locally. Native touch depends on Windows desktop permissions.
- In Trackpad mode, hold to drag and use two fingers to scroll. The Quick Key Bar and on-screen keyboard support shortcuts. Use Send Text for composed text.
- On portrait touch screens with spare vertical space, choose Top, Center or Bottom under Display. The black areas remain available for panning.
- The viewer supports H.264 and software AV1 where negotiation succeeds. The AV1 FPS setting limits the requested frame rate. CPU speed, capture rate, decoder capability and network conditions affect the measured rate.
- Remote Unlock uses a Windows service and an interactive helper. It can expose the lock screen and elevation prompts to authorized viewers. Secure desktops may require mouse emulation. Enable this feature only where appropriate.

See [input details](docs/input.md), [video diagnostics](docs/video-quality.md) and [troubleshooting](SKILL.md).

## Build from source

Target `main` for product changes. See [branch policy, release gates and recovery](docs/release.md). For a test build, check out the exact reviewed commit. Use x64 PowerShell on Windows with Visual Studio 2022 C++ Build Tools, Windows SDK, CMake, Python 3, Node.js 22+, Git and vcpkg. See [Windows setup](windows/README.md) for prerequisites and offline builds.

```powershell
.\windows\build.ps1 -Architecture x64 -UnitTests -HttpTests
ctest --test-dir "$env:LOCALAPPDATA\TailRemoteTouchBuild\build-x64" -C Release --output-on-failure
.\windows\release.ps1 -Architecture x64 -SkipBuild
Get-FileHash dist\TailRemoteTouch-*.exe, dist\TailRemoteTouch-*.zip -Algorithm SHA256
```

The setup file in `dist` contains the payload. The bootstrap executable in the build directory does not. [Development and packaging](docs/DEVELOPMENT.md) covers viewer tests and checksum generation.

## Updates and limitations

The host serves its own viewer. Reload an open tab after same-version repairs. Only a higher version can offer an in-app viewer refresh. iOS may retain the old Home Screen label and icon. Reopen the site in Safari and check the Stream version before considering a new Home Screen entry. Keep your access link and preferences safe. See [viewer updates](docs/viewer-updates.md).

Windows CI exercises installation, input and streaming. Hardware performance, secure desktop access and mobile browser behavior depend on the device. Two host installations share the physical desktop, clipboard, audio and display drivers.

## License and source

TailRemote Touch is distributed under the [GNU Affero General Public License v3.0](LICENSE). See [third-party notices](THIRD_PARTY_LICENSES.md) and the [branding and source audit](docs/branding.md). The original authors retain their rights. The fork is independent and makes no claim of endorsement or affiliation.

The Stream panel provides a source link. When distributing a modified build or offering network access to it, make its exact corresponding source and build instructions available to recipients and remote users. Preserve notices, identify changes and dates, and verify that the source link remains accessible.
