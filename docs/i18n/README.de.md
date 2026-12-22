<div align="center">

<br />

<img src="../assets/logo.png" width="88" height="88" alt="TailRemote" />

# TailRemote

**Host nur für Windows 10/11 x64. Der Browser- und PWA-Client läuft auf iPhone, iPad, Android, Windows, macOS und Linux.**

**[Website](https://tailremote.com/de)** &nbsp;·&nbsp; **[Docs](https://tailremote.com/de/docs)** &nbsp;·&nbsp; **[SKILL.md](../../SKILL.md)** &nbsp;·&nbsp; **[Unterstützen](https://buymeacoffee.com/lewisorton)**

<sub>
<a href="../../README.md">English</a> ·
<a href="README.zh-CN.md">简体中文</a> ·
<a href="README.zh-TW.md">繁體中文</a> ·
<a href="README.ja.md">日本語</a> ·
<a href="README.ko.md">한국어</a> ·
<b>Deutsch</b> ·
<a href="README.fr.md">Français</a> ·
<a href="README.es.md">Español</a> ·
<a href="README.pt.md">Português</a>
</sub>

</div>

## Schnellstart

[Windows x64](../../windows/README.md) · [EXE / ZIP](../DEVELOPMENT.md) · [GitHub Actions](https://github.com/sillyjade83/tailremote/actions/workflows/build-windows.yml?query=branch%3Acustom-ui)

1. Installiere das Windows-Paket auf dem zu steuernden PC oder entpacke die portable ZIP-Datei und starte `TailRemoteTouch.exe`.
2. **HTTPS Certificates aktivieren** in deiner [Tailscale Admin Console](https://login.tailscale.com/admin/dns) - oder TailRemote in den **LAN / VPN**-Modus für lokale Netze, Headscale, NetBird, ZeroTier oder eigenes WireGuard schalten.
3. **Verbinden** durch Öffnen von `https://<your-machine>.ts.net:7453` im Browser oder Scannen des QR-Codes in TailRemote - ohne TailRemote-Viewer-App (im Tailscale-Modus muss das Gerät im Tailnet sein; im LAN-/VPN-Modus direkt öffnen).

> **Restriktive Tailscale-Grants / Firewalls:** Die Web-UI nutzt `tcp:7453`, während WebRTC-Medien dynamisches Peer-to-Peer-UDP (`udp:*`) verwenden. Erlaube beides vom Viewer zum Host, damit ICE nicht bei `checking` hängen bleibt.

<br />

## Vergleich

| | **TailRemote** | TeamViewer / AnyDesk | RustDesk | Parsec | Moonlight + Sunshine |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Browser-Viewer (keine Client-App)** | **Ja (jeder Browser)** | Web (Konto / Cloud) | Web (Pro / Vorschau) | Nein | Nein |
| **Kein Cloud-Relay & keine Paywall** | **Ja** (AGPL-3.0, Tailscale / LAN) | Nein (Abo / Popups) | Self-Host oder Relay | Konto / Warp bezahlt | **Ja** (LAN / VPN) |
| **Virtuelles Display + Match Screen** | **Ja** (nativ / 1-Klick-VDD) | Begrenzt / bezahlt | Manuell | Bezahlt (Warp) | Manuell |
| **Remote-Entsperrung (Sperrbildschirm / UAC)** | **Ja** (nativer Dienst) | **Ja** | **Ja** | Eingeschränkt | **Ja** |
| **Agent-taugliche CLI + `SKILL.md`** | **Ja** | Nein | Nein | Nein | Nein |
| **Ad-hoc-Support für Laien** | Nein (Tailscale oder LAN/VPN nötig) | **Ja** | **Ja** | Konto nötig | Nein (LAN / VPN) |
| **HDR / 4:4:4 / Gamepad-Streaming** | Nein (4:2:0-SDR-Desktop-Fokus) | Nein | Nein | **Ja** (4:4:4 bezahlt) | **Ja** |

<br />

## Unter der Haube

Windows x64 → H.264 (Media Foundation) / AV1 (libaom) + Opus → [TailRTC](../../tailrtc/README.md) → WebRTC → Safari / Chrome / Edge / Firefox

[Touch / Trackpad](../input.md) · [H.264 / AV1](../video-quality.md) · [Web / PWA](../viewer-updates.md)

## CLI & AI-Agents

[SKILL.md](../../SKILL.md)

```powershell
tailremote-touch start
tailremote-touch status
tailremote-touch wake <peer|mac>
tailremote-touch stop
```

<details>
<summary><b>Aus dem Quellcode bauen &amp; Entwicklung</b></summary>

```powershell
.\windows\build.ps1 -Architecture x64
```

[docs/DEVELOPMENT.md](../DEVELOPMENT.md)

</details>

## Philosophie

TailRemote ist ein **opinionated Open-Source-Projekt** (kein Open-Contribution-Projekt), das im Clean-Room-Ansatz gepflegt wird; externe Pull Requests sowie vorgeschlagene Code-Patches oder Implementierungen werden weder benötigt noch angenommen (externe PRs werden automatisch geschlossen). Wirklich hilfreich ist ein [Issue](https://github.com/LewisOrton/tailremote/issues) mit klaren Fehlerberichten samt Reproduktionsschritten, Testfällen, Diagnosedaten aus der Praxis (einschließlich `tailremote-touch status`) oder Feature- und Design-Ideen.

<br />

## Unterstützen

Wenn TailRemote dir ein kostenpflichtiges Remote-Desktop-Abo erspart hat, unterstütze gerne die Weiterentwicklung:

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-Support%20TailRemote-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=000000)](https://buymeacoffee.com/lewisorton)

---

<div align="center">

<sub>
Lizenziert unter <a href="../../LICENSE">AGPL-3.0</a> · <a href="../../SECURITY.md">Sicherheit</a> · <a href="../../THIRD_PARTY_LICENSES.md">Drittanbieter-Lizenzen</a><br />
Entwickelt von <a href="https://lewiso.com/about">Lewis Orton</a> · <a href="https://buymeacoffee.com/lewisorton">Unterstützen</a>
</sub>

</div>
