<div align="center">

<br />

<img src="../assets/logo.png" width="88" height="88" alt="TailRemote" />

# TailRemote

**主机仅支持 Windows 10/11 x64。iPhone、iPad、Android、Windows、macOS 和 Linux 可通过浏览器或 PWA 连接。**

**[官方网站](https://tailremote.com/zh)** &nbsp;·&nbsp; **[文档](https://tailremote.com/zh/docs)** &nbsp;·&nbsp; **[SKILL.md](../../SKILL.md)** &nbsp;·&nbsp; **[赞助支持](https://buymeacoffee.com/lewisorton)**

<sub>
<a href="../../README.md">English</a> ·
<b>简体中文</b> ·
<a href="README.zh-TW.md">繁體中文</a> ·
<a href="README.ja.md">日本語</a> ·
<a href="README.ko.md">한국어</a> ·
<a href="README.de.md">Deutsch</a> ·
<a href="README.fr.md">Français</a> ·
<a href="README.es.md">Español</a> ·
<a href="README.pt.md">Português</a>
</sub>

</div>

## 快速开始

[Windows x64](../../windows/README.md) · [EXE / ZIP](../DEVELOPMENT.md) · [GitHub Actions](https://github.com/sillyjade83/tailremote/actions/workflows/build-windows.yml?query=branch%3Acustom-ui)

1. 在被控电脑上安装 Windows 版，或解压便携 ZIP 后运行 `TailRemoteTouch.exe`。
2. **开启 HTTPS Certificates** - 在 [Tailscale 控制台](https://login.tailscale.com/admin/dns) 开启 HTTPS 证书；或切换为**局域网 / VPN** 模式，兼容本地局域网、Headscale、NetBird、ZeroTier 或自建 WireGuard。
3. **打开即连** - 在任意浏览器访问 `https://<你的主机名>.ts.net:7453`，或直接扫描 TailRemote 窗口中的二维码；无需安装 TailRemote 观看端（Tailscale 模式需观看设备已接入 tailnet，局域网 / VPN 模式直接打开）。

> **严格的 Tailscale 权限 / 防火墙：** Web 界面使用 `tcp:7453`，WebRTC 媒体使用临时点对点 UDP（`udp:*`）。请同时放行观看端到宿主端的这两个通道，避免 ICE 卡在 `checking`。

<br />

## 对比

| | **TailRemote** | TeamViewer / AnyDesk | RustDesk | Parsec | Moonlight + Sunshine |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **免装观看端（浏览器远控）** | **支持（任意浏览器）** | 网页端（需账号 / 云端） | 网页端（Pro / 预览） | 不支持 | 不支持 |
| **无厂商中转、无付费墙** | **支持**（AGPL-3.0，Tailscale / 局域网） | 不支持（弹窗 / 付费） | 自建或公共中转 | 需账号 / Warp 付费 | **支持**（局域网 / VPN） |
| **虚拟显示器 + 匹配分辨率** | **支持**（原生 / 一键 VDD） | 受限 / 付费 | 需手动配置 | 付费（Warp） | 需手动配置 |
| **远程解锁（锁屏 / UAC）** | **支持**（原生守护服务） | **支持** | **支持** | 受限 | **支持** |
| **Agent 友好 CLI + `SKILL.md`** | **支持** | 不支持 | 不支持 | 不支持 | 不支持 |
| **零门槛协助非技术用户** | 不支持（需 Tailscale 或局域网/VPN） | **支持** | **支持** | 需账号 | 不支持（局域网 / VPN） |
| **HDR / 4:4:4 / 手柄串流** | 不支持（专注 4:2:0 SDR 桌面） | 不支持 | 不支持 | **支持**（4:4:4 付费） | **支持** |

<br />

## 技术架构

Windows x64 → H.264 (Media Foundation) / AV1 (libaom) + Opus → [TailRTC](../../tailrtc/README.md) → WebRTC → Safari / Chrome / Edge / Firefox

[Touch / Trackpad](../input.md) · [H.264 / AV1](../video-quality.md) · [Web / PWA](../viewer-updates.md)

## CLI 与 AI Agent 自动化

[SKILL.md](../../SKILL.md)

```powershell
tailremote-touch start
tailremote-touch status
tailremote-touch wake <peer|mac>
tailremote-touch stop
```

<details>
<summary><b>从源码构建与开发</b></summary>

```powershell
.\windows\build.ps1 -Architecture x64
```

[docs/DEVELOPMENT.md](../DEVELOPMENT.md)

</details>

## 理念与路线

TailRemote 是一个**有主见的开源（非开放贡献）项目**，代码库采用洁净室方式维护，因此不需要也不接受外部 Pull Request 以及代码补丁或实现建议（外部 PR 会自动关闭）。真正有帮助的参与方式是提交 [Issue](https://github.com/LewisOrton/tailremote/issues)，提供清晰的 Bug 报告与复现步骤、测试用例、真实环境诊断信息（如 `tailremote-touch status`）或功能与设计方向建议。

<br />

## 赞助支持

如果 TailRemote 帮你省下了远控会员费或解决了痛点，欢迎请作者喝杯咖啡，支持后续开发：

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-Support%20TailRemote-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=000000)](https://buymeacoffee.com/lewisorton)

---

<div align="center">

<sub>
基于 <a href="../../LICENSE">AGPL-3.0</a> 协议开源 · <a href="../../SECURITY.md">安全策略</a> · <a href="../../THIRD_PARTY_LICENSES.md">第三方许可</a><br />
由 <a href="https://lewiso.com/about">Lewis Orton</a> 构建 · <a href="https://buymeacoffee.com/lewisorton">赞助支持</a>
</sub>

</div>
