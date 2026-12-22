<div align="center">

<br />

<img src="../assets/logo.png" width="88" height="88" alt="TailRemote" />

# TailRemote

**O host funciona apenas no Windows 10/11 x64. O cliente web e o PWA funcionam no iPhone, iPad, Android, Windows, macOS e Linux.**

**[Site](https://tailremote.com/pt)** &nbsp;·&nbsp; **[Docs](https://tailremote.com/pt/docs)** &nbsp;·&nbsp; **[SKILL.md](../../SKILL.md)** &nbsp;·&nbsp; **[Apoiar](https://buymeacoffee.com/lewisorton)**

<sub>
<a href="../../README.md">English</a> ·
<a href="README.zh-CN.md">简体中文</a> ·
<a href="README.zh-TW.md">繁體中文</a> ·
<a href="README.ja.md">日本語</a> ·
<a href="README.ko.md">한국어</a> ·
<a href="README.de.md">Deutsch</a> ·
<a href="README.fr.md">Français</a> ·
<a href="README.es.md">Español</a> ·
<b>Português</b>
</sub>

</div>

## Início rápido

[Windows x64](../../windows/README.md) · [EXE / ZIP](../DEVELOPMENT.md) · [GitHub Actions](https://github.com/sillyjade83/tailremote/actions/workflows/build-windows.yml?query=branch%3Acustom-ui)

1. Instale o pacote do Windows no PC a controlar ou extraia o ZIP portátil e execute `TailRemoteTouch.exe`.
2. **Ative HTTPS Certificates** no seu [Console Tailscale](https://login.tailscale.com/admin/dns) - ou alterne o TailRemote para o modo **LAN / VPN** para redes locais, Headscale, NetBird, ZeroTier ou WireGuard próprio.
3. **Conecte-se** abrindo `https://<your-machine>.ts.net:7453` em qualquer navegador ou escaneando o QR code no TailRemote - sem instalar visualizador TailRemote (no modo Tailscale, o dispositivo precisa estar na tailnet; no modo LAN / VPN, abra diretamente).

> **Permissões Tailscale / firewalls restritivos:** a interface web usa `tcp:7453`, enquanto a mídia WebRTC usa UDP efêmero ponto a ponto (`udp:*`). Libere ambos do cliente para o host para que o ICE não fique preso em `checking`.

<br />

## Comparação

| | **TailRemote** | TeamViewer / AnyDesk | RustDesk | Parsec | Moonlight + Sunshine |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Visualizador no navegador (sem app)** | **Sim (qualquer navegador)** | Web (conta / nuvem) | Web (Pro / prévia) | Não | Não |
| **Sem relay nem paywall** | **Sim** (AGPL-3.0, Tailscale / LAN) | Não (pago / popups) | Auto-hospedado ou relay | Conta / Warp pago | **Sim** (LAN / VPN) |
| **Tela virtual + ajuste de resolução** | **Sim** (nativo / VDD 1 clique) | Limitado / pago | Manual | Pago (Warp) | Manual |
| **Desbloqueio remoto (bloqueio / UAC)** | **Sim** (serviço nativo) | **Sim** | **Sim** | Limitado | **Sim** |
| **CLI para agentes + `SKILL.md`** | **Sim** | Não | Não | Não | Não |
| **Suporte ad-hoc para usuários leigos** | Não (requer Tailscale ou LAN/VPN) | **Sim** | **Sim** | Requer conta | Não (LAN / VPN) |
| **HDR / 4:4:4 / controle de jogos** | Não (foco desktop 4:2:0 SDR) | Não | Não | **Sim** (4:4:4 pago) | **Sim** |

<br />

## Por baixo dos panos

Windows x64 → H.264 (Media Foundation) / AV1 (libaom) + Opus → [TailRTC](../../tailrtc/README.md) → WebRTC → Safari / Chrome / Edge / Firefox

[Touch / Trackpad](../input.md) · [H.264 / AV1](../video-quality.md) · [Web / PWA](../viewer-updates.md)

## CLI e agentes de IA

[SKILL.md](../../SKILL.md)

```powershell
tailremote-touch start
tailremote-touch status
tailremote-touch wake <peer|mac>
tailremote-touch stop
```

<details>
<summary><b>Compilar do código-fonte e desenvolvimento</b></summary>

```powershell
.\windows\build.ps1 -Architecture x64
```

[docs/DEVELOPMENT.md](../DEVELOPMENT.md)

</details>

## Filosofia

TailRemote é um projeto **open-source opinativo** (não aberto a contribuições externas) mantido em modelo clean-room, portanto Pull Requests externos e sugestões de patches ou implementações de código não são necessários nem aceitos (PRs externos são fechados automaticamente). O que realmente ajuda é abrir uma [Issue](https://github.com/LewisOrton/tailremote/issues) com relatos claros de bugs e passos para reprodução, casos de teste, diagnósticos reais (incluindo `tailremote-touch status`) ou direcionamentos de recursos e design.

<br />

## Apoiar

Se o TailRemote substituiu uma assinatura paga de acesso remoto ou facilitou seu dia, considere apoiar o desenvolvimento contínuo:

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-Support%20TailRemote-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=000000)](https://buymeacoffee.com/lewisorton)

---

<div align="center">

<sub>
Licenciado sob <a href="../../LICENSE">AGPL-3.0</a> · <a href="../../SECURITY.md">Segurança</a> · <a href="../../THIRD_PARTY_LICENSES.md">Licenças de terceiros</a><br />
Criado por <a href="https://lewiso.com/about">Lewis Orton</a> · <a href="https://buymeacoffee.com/lewisorton">Apoiar</a>
</sub>

</div>
