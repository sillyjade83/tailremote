<div align="center">

<br />

<img src="../assets/logo.png" width="88" height="88" alt="TailRemote" />

# TailRemote

**El host solo funciona en Windows 10/11 x64. El cliente web y la PWA funcionan en iPhone, iPad, Android, Windows, macOS y Linux.**

**[Sitio web](https://tailremote.com/es)** &nbsp;·&nbsp; **[Docs](https://tailremote.com/es/docs)** &nbsp;·&nbsp; **[SKILL.md](../../SKILL.md)** &nbsp;·&nbsp; **[Apoyar](https://buymeacoffee.com/lewisorton)**

<sub>
<a href="../../README.md">English</a> ·
<a href="README.zh-CN.md">简体中文</a> ·
<a href="README.zh-TW.md">繁體中文</a> ·
<a href="README.ja.md">日本語</a> ·
<a href="README.ko.md">한국어</a> ·
<a href="README.de.md">Deutsch</a> ·
<a href="README.fr.md">Français</a> ·
<b>Español</b> ·
<a href="README.pt.md">Português</a>
</sub>

</div>

## Inicio rápido

[Windows x64](../../windows/README.md) · [EXE / ZIP](../DEVELOPMENT.md) · [GitHub Actions](https://github.com/sillyjade83/tailremote/actions/workflows/build-windows.yml?query=branch%3Acustom-ui)

1. Instala el paquete de Windows en el PC que quieres controlar o extrae el ZIP portátil y ejecuta `TailRemoteTouch.exe`.
2. **Activa HTTPS Certificates** en tu [Consola de Tailscale](https://login.tailscale.com/admin/dns) - o cambia TailRemote al modo **LAN / VPN** para redes locales, Headscale, NetBird, ZeroTier o WireGuard propio.
3. **Conéctate** abriendo `https://<your-machine>.ts.net:7453` en cualquier navegador o escaneando el código QR en TailRemote - sin instalar visor de TailRemote (en modo Tailscale, el dispositivo debe estar en tu tailnet; en modo LAN / VPN, abre el enlace directamente).

> **Grants de Tailscale / firewalls restrictivos:** la interfaz web usa `tcp:7453`, mientras que el flujo WebRTC usa UDP efímero punto a punto (`udp:*`). Permite ambos desde el visor hacia el host para que ICE no se quede en `checking`.

<br />

## Comparativa

| | **TailRemote** | TeamViewer / AnyDesk | RustDesk | Parsec | Moonlight + Sunshine |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Visor en navegador (sin instalar app)** | **Sí (cualquier navegador)** | Web (cuenta / nube) | Web (Pro / vista previa) | No | No |
| **Sin relay ni paywall** | **Sí** (AGPL-3.0, Tailscale / LAN) | No (de pago / avisos) | Propio o relay | Cuenta / Warp de pago | **Sí** (LAN / VPN) |
| **Pantalla virtual + ajuste de pantalla** | **Sí** (nativo / VDD en 1 clic) | Limitado / de pago | Manual | De pago (Warp) | Manual |
| **Desbloqueo remoto (bloqueo / UAC)** | **Sí** (servicio nativo) | **Sí** | **Sí** | Limitado | **Sí** |
| **CLI para agentes + `SKILL.md`** | **Sí** | No | No | No | No |
| **Soporte ad-hoc a usuarios no técnicos** | No (requiere Tailscale o LAN/VPN) | **Sí** | **Sí** | Requiere cuenta | No (LAN / VPN) |
| **HDR / 4:4:4 / mando de juego** | No (enfoque escritorio 4:2:0 SDR) | No | No | **Sí** (4:4:4 de pago) | **Sí** |

<br />

## Bajo el capó

Windows x64 → H.264 (Media Foundation) / AV1 (libaom) + Opus → [TailRTC](../../tailrtc/README.md) → WebRTC → Safari / Chrome / Edge / Firefox

[Touch / Trackpad](../input.md) · [H.264 / AV1](../video-quality.md) · [Web / PWA](../viewer-updates.md)

## CLI y agentes de IA

[SKILL.md](../../SKILL.md)

```powershell
tailremote-touch start
tailremote-touch status
tailremote-touch wake <peer|mac>
tailremote-touch stop
```

<details>
<summary><b>Compilar desde el código fuente y desarrollo</b></summary>

```powershell
.\windows\build.ps1 -Architecture x64
```

[docs/DEVELOPMENT.md](../DEVELOPMENT.md)

</details>

## Filosofía

TailRemote es un proyecto **open-source con criterio propio** (no abierto a contribuciones externas) mantenido bajo un enfoque clean-room, por lo que no se necesitan ni se aceptan Pull Requests externos ni parches o propuestas de implementación de código (los PR externos se cierran automáticamente). Lo que realmente ayuda es abrir un [Issue](https://github.com/LewisOrton/tailremote/issues) con reportes de errores claros y pasos para reproducirlos, casos de prueba, diagnósticos reales (incluido `tailremote-touch status`) u orientaciones de funciones y diseño.

<br />

## Apoyar

Si TailRemote reemplazó una suscripción de escritorio remoto de pago o te ahorró problemas, puedes apoyar su desarrollo:

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-Support%20TailRemote-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=000000)](https://buymeacoffee.com/lewisorton)

---

<div align="center">

<sub>
Licenciado bajo <a href="../../LICENSE">AGPL-3.0</a> · <a href="../../SECURITY.md">Seguridad</a> · <a href="../../THIRD_PARTY_LICENSES.md">Licencias de terceros</a><br />
Creado por <a href="https://lewiso.com/about">Lewis Orton</a> · <a href="https://buymeacoffee.com/lewisorton">Apoyar</a>
</sub>

</div>
