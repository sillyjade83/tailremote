<div align="center">

<br />

<img src="../assets/logo.png" width="88" height="88" alt="TailRemote" />

# TailRemote

**호스트는 Windows 10/11 x64 전용입니다. 웹 브라우저와 PWA는 iPhone, iPad, Android, Windows, macOS, Linux에서 사용할 수 있습니다.**

**[웹사이트](https://tailremote.com/ko)** &nbsp;·&nbsp; **[문서](https://tailremote.com/ko/docs)** &nbsp;·&nbsp; **[SKILL.md](../../SKILL.md)** &nbsp;·&nbsp; **[후원하기](https://buymeacoffee.com/lewisorton)**

<sub>
<a href="../../README.md">English</a> ·
<a href="README.zh-CN.md">简体中文</a> ·
<a href="README.zh-TW.md">繁體中文</a> ·
<a href="README.ja.md">日本語</a> ·
<b>한국어</b> ·
<a href="README.de.md">Deutsch</a> ·
<a href="README.fr.md">Français</a> ·
<a href="README.es.md">Español</a> ·
<a href="README.pt.md">Português</a>
</sub>

</div>

## 빠른 시작

[Windows x64](../../windows/README.md) · [EXE / ZIP](../DEVELOPMENT.md) · [GitHub Actions](https://github.com/sillyjade83/tailremote/actions/workflows/build-windows.yml?query=branch%3Acustom-ui)

1. 제어할 PC에 Windows 설치 프로그램을 실행하거나 휴대용 ZIP 파일의 압축을 풀고 다음 파일을 실행하세요. `TailRemoteTouch.exe`
2. **HTTPS Certificates 활성화** - [Tailscale 관리 콘솔](https://login.tailscale.com/admin/dns)에서 HTTPS 인증서를 켜거나, 로컬 LAN, Headscale, NetBird, ZeroTier, 자체 WireGuard용 **LAN / VPN** 모드로 전환하세요.
3. **연결** - 아무 브라우저에서 `https://<your-machine>.ts.net:7453`을 열거나 TailRemote 창의 QR 코드를 스캔하세요. TailRemote 뷰어 앱은 필요 없습니다(Tailscale 모드에서는 기기가 tailnet에 연결되어 있어야 하며 LAN / VPN 모드에서는 바로 열 수 있습니다).

> **엄격한 Tailscale 권한 / 방화벽 환경:** 웹 UI는 `tcp:7453`을, WebRTC 미디어는 임시 P2P UDP(`udp:*`)를 사용합니다. ICE가 `checking`에서 멈추지 않도록 뷰어에서 호스트로의 두 통신을 모두 허용하세요.

<br />

## 비교

| | **TailRemote** | TeamViewer / AnyDesk | RustDesk | Parsec | Moonlight + Sunshine |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **브라우저 뷰어 (클라이언트 설치 불필요)** | **지원 (모든 브라우저)** | 웹 (계정 / 클라우드 필요) | 웹 (Pro / 프리뷰) | 미지원 | 미지원 |
| **벤더 릴레이·유료 장벽 없음** | **지원** (AGPL-3.0, Tailscale / LAN) | 미지원 (팝업 / 유료) | 자체 호스팅 또는 릴레이 | 계정 / Warp 유료 | **지원** (LAN / VPN) |
| **가상 디스플레이 + 화면 맞춤** | **지원** (네이티브 / 원클릭 VDD) | 제한적 / 유료 | 수동 설정 | 유료 (Warp) | 수동 설정 |
| **원격 잠금 해제 (잠금화면 / UAC)** | **지원** (네이티브 서비스) | **지원** | **지원** | 제한적 | **지원** |
| **에이전트용 CLI + `SKILL.md`** | **지원** | 미지원 | 미지원 | 미지원 | 미지원 |
| **비전문가 대상 즉석 원격 지원** | 미지원 (Tailscale 또는 LAN/VPN 필요) | **지원** | **지원** | 계정 필요 | 미지원 (LAN / VPN) |
| **HDR / 4:4:4 / 게임패드 스트리밍** | 미지원 (4:2:0 SDR 데스크톱 중심) | 미지원 | 미지원 | **지원** (4:4:4 유료) | **지원** |

<br />

## 아키텍처 및 내부 구조

Windows x64 → H.264 (Media Foundation) / AV1 (libaom) + Opus → [TailRTC](../../tailrtc/README.md) → WebRTC → Safari / Chrome / Edge / Firefox

[Touch / Trackpad](../input.md) · [H.264 / AV1](../video-quality.md) · [Web / PWA](../viewer-updates.md)

## CLI 및 AI Agent 자동화

[SKILL.md](../../SKILL.md)

```powershell
tailremote-touch start
tailremote-touch status
tailremote-touch wake <peer|mac>
tailremote-touch stop
```

<details>
<summary><b>소스에서 빌드 및 개발</b></summary>

```powershell
.\windows\build.ps1 -Architecture x64
```

[docs/DEVELOPMENT.md](../DEVELOPMENT.md)

</details>

## 철학 및 로드맵

TailRemote는 클린룸 방식으로 유지되는 **명확한 방향성을 가진 오픈소스(오픈 컨트리뷰션이 아닌) 프로젝트**이므로, 외부 Pull Request와 코드 패치 또는 구현 제안은 필요하지 않으며 받지 않습니다(외부 PR은 자동으로 닫힙니다). 재현 단계가 포함된 명확한 버그 리포트, 테스트 케이스, `tailremote-touch status`를 포함한 실제 환경 진단 정보, 기능 및 설계 방향 제안을 [Issue](https://github.com/LewisOrton/tailremote/issues)로 남겨 주시면 큰 도움이 됩니다.

<br />

## 후원하기

TailRemote가 유료 원격 데스크톱 구독을 대체하거나 도움이 되셨다면 앞으로의 개발을 응원해 주세요:

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-Support%20TailRemote-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=000000)](https://buymeacoffee.com/lewisorton)

---

<div align="center">

<sub>
<a href="../../LICENSE">AGPL-3.0</a> 라이선스 · <a href="../../SECURITY.md">보안</a> · <a href="../../THIRD_PARTY_LICENSES.md">서드파티 라이선스</a><br />
Built by <a href="https://lewiso.com/about">Lewis Orton</a> · <a href="https://buymeacoffee.com/lewisorton">후원하기</a>
</sub>

</div>
