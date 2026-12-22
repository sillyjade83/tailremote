<div align="center">

<br />

<img src="../assets/logo.png" width="88" height="88" alt="TailRemote" />

# TailRemote

**Hôte pour Windows 10/11 x64 uniquement. Le client web et la PWA fonctionnent sur iPhone, iPad, Android, Windows, macOS et Linux.**

**[Site web](https://tailremote.com/fr)** &nbsp;·&nbsp; **[Docs](https://tailremote.com/fr/docs)** &nbsp;·&nbsp; **[SKILL.md](../../SKILL.md)** &nbsp;·&nbsp; **[Soutenir](https://buymeacoffee.com/lewisorton)**

<sub>
<a href="../../README.md">English</a> ·
<a href="README.zh-CN.md">简体中文</a> ·
<a href="README.zh-TW.md">繁體中文</a> ·
<a href="README.ja.md">日本語</a> ·
<a href="README.ko.md">한국어</a> ·
<a href="README.de.md">Deutsch</a> ·
<b>Français</b> ·
<a href="README.es.md">Español</a> ·
<a href="README.pt.md">Português</a>
</sub>

</div>

## Démarrage rapide

[Windows x64](../../windows/README.md) · [EXE / ZIP](../DEVELOPMENT.md) · [GitHub Actions](https://github.com/sillyjade83/tailremote/actions/workflows/build-windows.yml?query=branch%3Acustom-ui)

1. Installez le paquet Windows sur le PC à contrôler ou décompressez le ZIP portable et lancez `TailRemoteTouch.exe`.
2. **Activez HTTPS Certificates** dans votre [console Tailscale](https://login.tailscale.com/admin/dns) - ou basculez TailRemote en mode **LAN / VPN** pour les réseaux locaux, Headscale, NetBird, ZeroTier ou un WireGuard personnalisé.
3. **Connectez-vous** en ouvrant `https://<your-machine>.ts.net:7453` dans n'importe quel navigateur ou en scannant le QR code affiché par TailRemote - sans installer de client TailRemote (en mode Tailscale, l'appareil doit être connecté au tailnet ; en mode LAN / VPN, ouvrez directement).

> **Règles Tailscale / pare-feu restrictifs :** l'interface web utilise `tcp:7453`, tandis que le flux WebRTC utilise l'UDP éphémère pair-à-pair (`udp:*`). Autorisez les deux du client vers l'hôte pour éviter qu'ICE ne reste bloqué sur `checking`.

<br />

## Comparatif

| | **TailRemote** | TeamViewer / AnyDesk | RustDesk | Parsec | Moonlight + Sunshine |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Visionneuse navigateur (sans app)** | **Oui (tout navigateur)** | Web (compte / cloud) | Web (Pro / aperçu) | Non | Non |
| **Sans relais tiers ni paywall** | **Oui** (AGPL-3.0, Tailscale / LAN) | Non (payant / popups) | Auto-hébergé ou relais | Compte / Warp payant | **Oui** (LAN / VPN) |
| **Écran virtuel + adaptation résolution** | **Oui** (natif / VDD 1 clic) | Limité / payant | Manuel | Payant (Warp) | Manuel |
| **Déverrouillage distant (verrou / UAC)** | **Oui** (service natif) | **Oui** | **Oui** | Limité | **Oui** |
| **CLI prête pour agents + `SKILL.md`** | **Oui** | Non | Non | Non | Non |
| **Assistance ponctuelle grand public** | Non (Tailscale ou LAN/VPN requis) | **Oui** | **Oui** | Compte requis | Non (LAN / VPN) |
| **HDR / 4:4:4 / manettes de jeu** | Non (bureau SDR 4:2:0) | Non | Non | **Oui** (4:4:4 payant) | **Oui** |

<br />

## Sous le capot

Windows x64 → H.264 (Media Foundation) / AV1 (libaom) + Opus → [TailRTC](../../tailrtc/README.md) → WebRTC → Safari / Chrome / Edge / Firefox

[Touch / Trackpad](../input.md) · [H.264 / AV1](../video-quality.md) · [Web / PWA](../viewer-updates.md)

## CLI et agents IA

[SKILL.md](../../SKILL.md)

```powershell
tailremote-touch start
tailremote-touch status
tailremote-touch wake <peer|mac>
tailremote-touch stop
```

<details>
<summary><b>Compiler depuis les sources et développement</b></summary>

```powershell
.\windows\build.ps1 -Architecture x64
```

[docs/DEVELOPMENT.md](../DEVELOPMENT.md)

</details>

## Philosophie

TailRemote est un projet **open-source assumé** (non ouvert aux contributions externes) maintenu en salle blanche : les Pull Requests externes ainsi que les correctifs ou propositions d'implémentation de code ne sont ni nécessaires ni acceptés (les PR externes sont fermées automatiquement). Ce qui aide vraiment, c'est d'ouvrir une [Issue](https://github.com/LewisOrton/tailremote/issues) avec des rapports de bugs clairs et leurs étapes de reproduction, des cas de test, des diagnostics réels (y compris `tailremote-touch status`) ou des orientations fonctionnelles et de conception.

<br />

## Soutenir

Si TailRemote a remplacé un abonnement payant ou vous a fait gagner du temps, vous pouvez soutenir le développement :

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-Support%20TailRemote-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=000000)](https://buymeacoffee.com/lewisorton)

---

<div align="center">

<sub>
Sous licence <a href="../../LICENSE">AGPL-3.0</a> · <a href="../../SECURITY.md">Sécurité</a> · <a href="../../THIRD_PARTY_LICENSES.md">Licences tierces</a><br />
Créé par <a href="https://lewiso.com/about">Lewis Orton</a> · <a href="https://buymeacoffee.com/lewisorton">Soutenir</a>
</sub>

</div>
