<div align="center">

<br />

<img src="../assets/logo.png" width="88" height="88" alt="TailRemote" />

# TailRemote

**主機僅支援 Windows 10/11 x64。iPhone、iPad、Android、Windows、macOS 和 Linux 皆可透過瀏覽器或 PWA 連線。**

**[官方網站](https://tailremote.com/zh-tw)** &nbsp;·&nbsp; **[文件](https://tailremote.com/zh-tw/docs)** &nbsp;·&nbsp; **[SKILL.md](../../SKILL.md)** &nbsp;·&nbsp; **[贊助支持](https://buymeacoffee.com/lewisorton)**

<sub>
<a href="../../README.md">English</a> ·
<a href="README.zh-CN.md">简体中文</a> ·
<b>繁體中文</b> ·
<a href="README.ja.md">日本語</a> ·
<a href="README.ko.md">한국어</a> ·
<a href="README.de.md">Deutsch</a> ·
<a href="README.fr.md">Français</a> ·
<a href="README.es.md">Español</a> ·
<a href="README.pt.md">Português</a>
</sub>

</div>

## 快速開始

[Windows x64](../../windows/README.md) · [EXE / ZIP](../DEVELOPMENT.md) · [GitHub Actions](https://github.com/sillyjade83/tailremote/actions/workflows/build-windows.yml?query=branch%3Acustom-ui)

1. 在受控電腦安裝 Windows 版，或解壓縮可攜式 ZIP 後執行 `TailRemoteTouch.exe`。
2. **啟用 HTTPS Certificates** - 在 [Tailscale 管理主控台](https://login.tailscale.com/admin/dns) 啟用 HTTPS 憑證；或切換為**區域網路 / VPN** 模式，相容本機區網、Headscale、NetBird、ZeroTier 或自建 WireGuard。
3. **開啟即連** - 在任意瀏覽器開啟 `https://<你的主機名稱>.ts.net:7453`，或掃描 TailRemote 視窗中的 QR Code；無需安裝 TailRemote 檢視端（Tailscale 模式需裝置已接入 tailnet，區域網路 / VPN 模式可直接開啟）。

> **嚴格的 Tailscale 權限 / 防火牆：** 網頁介面使用 `tcp:7453`，WebRTC 媒體使用暫時點對點 UDP（`udp:*`）。請同時允許檢視端連往主機端的這兩條通道，避免 ICE 停在 `checking`。

<br />

## 比較

| | **TailRemote** | TeamViewer / AnyDesk | RustDesk | Parsec | Moonlight + Sunshine |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **免裝觀看端（瀏覽器遠控）** | **支援（任意瀏覽器）** | 網頁版（需帳號 / 雲端） | 網頁版（Pro / 預覽） | 不支援 | 不支援 |
| **無廠商中轉、無付費牆** | **支援**（AGPL-3.0，Tailscale / 區網） | 不支援（彈窗 / 付費） | 自建或公共中轉 | 需帳號 / Warp 付費 | **支援**（區網 / VPN） |
| **虛擬顯示器 + 匹配解析度** | **支援**（原生 / 一鍵 VDD） | 受限 / 付費 | 需手動設定 | 付費（Warp） | 需手動設定 |
| **遠端解鎖（鎖定畫面 / UAC）** | **支援**（原生常駐服務） | **支援** | **支援** | 受限 | **支援** |
| **Agent 友善 CLI + `SKILL.md`** | **支援** | 不支援 | 不支援 | 不支援 | 不支援 |
| **零門檻協助非技術用戶** | 不支援（需 Tailscale 或區網/VPN） | **支援** | **支援** | 需帳號 | 不支援（區網 / VPN） |
| **HDR / 4:4:4 / 手把串流** | 不支援（專注 4:2:0 SDR 桌面） | 不支援 | 不支援 | **支援**（4:4:4 付費） | **支援** |

<br />

## 技術架構

Windows x64 → H.264 (Media Foundation) / AV1 (libaom) + Opus → [TailRTC](../../tailrtc/README.md) → WebRTC → Safari / Chrome / Edge / Firefox

[Touch / Trackpad](../input.md) · [H.264 / AV1](../video-quality.md) · [Web / PWA](../viewer-updates.md)

## CLI 與 AI Agent 自動化

[SKILL.md](../../SKILL.md)

```powershell
tailremote-touch start
tailremote-touch status
tailremote-touch wake <peer|mac>
tailremote-touch stop
```

<details>
<summary><b>從原始碼建置與開發</b></summary>

```powershell
.\windows\build.ps1 -Architecture x64
```

[docs/DEVELOPMENT.md](../DEVELOPMENT.md)

</details>

## 理念與路線

TailRemote 是一個**有主見的開源（非開放貢獻）專案**，程式碼以潔淨室方式維護，因此不需要也不接受外部 Pull Request 與程式碼修補或實作建議（外部 PR 會自動關閉）。真正有幫助的參與方式是建立 [Issue](https://github.com/LewisOrton/tailremote/issues)，提供清楚的 Bug 回報與重現步驟、測試案例、實際環境診斷資訊（如 `tailremote-touch status`）或功能與設計方向建議。

<br />

## 贊助支持

如果 TailRemote 幫你省下了遠控訂閱費或解決了痛點，歡迎請作者喝杯咖啡，支持後續開發：

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-Support%20TailRemote-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=000000)](https://buymeacoffee.com/lewisorton)

---

<div align="center">

<sub>
依 <a href="../../LICENSE">AGPL-3.0</a> 授權開源 · <a href="../../SECURITY.md">安全性</a> · <a href="../../THIRD_PARTY_LICENSES.md">第三方授權</a><br />
由 <a href="https://lewiso.com/about">Lewis Orton</a> 打造 · <a href="https://buymeacoffee.com/lewisorton">贊助支持</a>
</sub>

</div>
