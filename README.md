<div align="center">

<br />

<img src="docs/assets/logo.png" width="88" height="88" alt="TailRemote" />

# TailRemote

**Control a Windows PC from a browser over Tailscale or LAN.**

<sub>
<b>English</b> ·
<a href="docs/i18n/README.zh-CN.md">简体中文</a> ·
<a href="docs/i18n/README.zh-TW.md">繁體中文</a> ·
<a href="docs/i18n/README.ja.md">日本語</a> ·
<a href="docs/i18n/README.ko.md">한국어</a> ·
<a href="docs/i18n/README.de.md">Deutsch</a> ·
<a href="docs/i18n/README.fr.md">Français</a> ·
<a href="docs/i18n/README.es.md">Español</a> ·
<a href="docs/i18n/README.pt.md">Português</a>
</sub>

</div>

This `custom-ui` fork of [TailRemote by Lewis Orton](https://github.com/LewisOrton/tailremote) builds the host for **Windows 10/11 x64 only**. The viewer works in a WebRTC browser on iPhone, iPad, Android, Windows, macOS and Linux. Safari on iPhone and iPad also supports opening the viewer from the Home Screen as a PWA.

## Quick start

1. On the Windows PC, run the installer or extract the portable ZIP and open `TailRemoteTouch.exe`. Keep the `Web` directory beside the executable. See [Windows setup and Remote Unlock](windows/README.md).
2. Connect both devices to the same tailnet and [enable HTTPS certificates](https://login.tailscale.com/admin/dns), or choose Direct Network for a trusted LAN or VPN.
3. Open the URL or scan the QR code shown by the host. Use the host's displayed address and access controls. Avoid exposing Direct Network to the public internet.

> **Restrictive Tailscale grants / firewalls:** the web UI uses `tcp:7453`, while WebRTC media uses ephemeral peer-to-peer UDP (`udp:*`). Allow both from viewer to host so ICE does not stall at `checking`.

For test packages, choose a successful [Windows build for custom-ui](https://github.com/sillyjade83/tailremote/actions/workflows/build-windows.yml?query=branch%3Acustom-ui) and download `windows-x64-unsigned-packages`. These are unsigned artifacts. This fork disables upstream host application updates. [Viewer refresh](docs/viewer-updates.md) checks the connected host.

## How It Compares

| | **TailRemote** | TeamViewer / AnyDesk | RustDesk | Parsec | Moonlight + Sunshine |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Browser viewer (no viewer app)** | **Yes (any browser)** | Web (account / cloud) | Web (Pro / preview) | No | No |
| **No vendor cloud & no paywall** | **Yes** (AGPL-3.0, Tailscale / LAN) | No (paid / popups) | Self-host or relay | Account / Warp paid | **Yes** (LAN / VPN) |
| **Virtual display + Match screen** | **Yes** (native / 1-click VDD) | Limited / paid | Manual setup | Paid (Warp) | Manual setup |
| **Remote unlock (Lock / UAC)** | **Yes** (native helper) | **Yes** | **Yes** | Limited | **Yes** |
| **Agent-ready CLI + `SKILL.md`** | **Yes** | No | No | No | No |
| **Ad-hoc support for non-tech users** | No (needs Tailscale or LAN/VPN) | **Yes** | **Yes** | Account | No (LAN / VPN) |
| **HDR / 4:4:4 / Gamepad streaming** | No (4:2:0 SDR desktop focus) | No | No | **Yes** (4:4:4 paid) | **Yes** |

## How it works

- Windows captures the desktop and sends H.264 through Media Foundation or AV1 through libaom. Check [video quality and diagnostics](docs/video-quality.md) for rate and resolution controls.
- [TailRTC](tailrtc/README.md) carries WebRTC media and data. The Windows host also uses shared Opus, QR code and transfer pacing code.
- The [browser controls](docs/input.md) include native touch, trackpad gestures, a Quick Key Bar and portrait alignment. No native viewer installation is required.

[Historical upstream benchmarks](docs/historical-benchmarks.md) cover earlier implementations.

## CLI and development

See [SKILL.md](SKILL.md) for setup guidance. Run the CLI on the Windows host.

```powershell
tailremote-touch start
tailremote-touch status
tailremote-touch wake <peer|mac>
tailremote-touch stop
```

```powershell
.\windows\build.ps1 -Architecture x64
```

See [development, packaging and tests](docs/DEVELOPMENT.md) and the [changelog](CHANGELOG.md).

## Philosophy

TailRemote is an **opinionated, open-source** (not open-contribution) project maintained clean-room, so external pull requests and suggested code patches or implementations are not needed or accepted (PRs are closed automatically). What genuinely helps is opening an [Issue](https://github.com/LewisOrton/tailremote/issues) with clear bug reports and reproduction steps, test cases, real-world diagnostics (including `tailremote-touch status`), or feature and design directions.

<br />

## Star History

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://tailremote.com/api/stars.svg?theme=dark" />
  <source media="(prefers-color-scheme: light)" srcset="https://tailremote.com/api/stars.svg?theme=light" />
  <img src="https://tailremote.com/api/stars.svg?theme=dark" width="900" alt="TailRemote GitHub Star History chart" />
</picture>
</div>

<br />

## Support

If TailRemote replaced a paid remote desktop subscription or saved you a headache, consider supporting ongoing development:

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-Support%20TailRemote-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=000000)](https://buymeacoffee.com/lewisorton)

---

<div align="center">

<sub>
Licensed under <a href="LICENSE">AGPL-3.0</a> · <a href="SECURITY.md">Security</a> · <a href="THIRD_PARTY_LICENSES.md">Third-Party Licenses</a><br />
Built by <a href="https://lewiso.com/about">Lewis Orton</a> · <a href="https://x.com/mumblinglewis">X (@mumblinglewis)</a> · <a href="https://buymeacoffee.com/lewisorton">Support</a>
</sub>

</div>
