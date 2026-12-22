<div align="center">

<br />

<img src="../assets/logo.png" width="88" height="88" alt="TailRemote" />

# TailRemote

**ホストは Windows 10/11 x64 専用です。ブラウザーと PWA は iPhone、iPad、Android、Windows、macOS、Linux で利用できます。**

**[ウェブサイト](https://tailremote.com/ja)** &nbsp;·&nbsp; **[ドキュメント](https://tailremote.com/ja/docs)** &nbsp;·&nbsp; **[SKILL.md](../../SKILL.md)** &nbsp;·&nbsp; **[サポート](https://buymeacoffee.com/lewisorton)**

<sub>
<a href="../../README.md">English</a> ·
<a href="README.zh-CN.md">简体中文</a> ·
<a href="README.zh-TW.md">繁體中文</a> ·
<b>日本語</b> ·
<a href="README.ko.md">한국어</a> ·
<a href="README.de.md">Deutsch</a> ·
<a href="README.fr.md">Français</a> ·
<a href="README.es.md">Español</a> ·
<a href="README.pt.md">Português</a>
</sub>

</div>

## クイックスタート

[Windows x64](../../windows/README.md) · [EXE / ZIP](../DEVELOPMENT.md) · [GitHub Actions](https://github.com/sillyjade83/tailremote/actions/workflows/build-windows.yml?query=branch%3Acustom-ui)

1. 操作対象の PC に Windows 版をインストールするか、ポータブル ZIP を展開して次のファイルを実行してください。 `TailRemoteTouch.exe`
2. **HTTPS Certificates を有効化** - [Tailscale 管理コンソール](https://login.tailscale.com/admin/dns) で HTTPS 証明書を有効にするか、TailRemote を **LAN / VPN** モードへ切り替えます（ローカル LAN、Headscale、NetBird、ZeroTier、カスタム WireGuard 対応）。
3. **接続** - 任意のブラウザで `https://<your-machine>.ts.net:7453` を開くか、TailRemote ウィンドウの QR コードを読み取ります。TailRemote ビューアアプリは不要です（Tailscale モードでは閲覧端末が tailnet に接続済みである必要があり、LAN / VPN モードではそのまま開けます）。

> **厳格な Tailscale ACL / ファイアウォール環境:** Web UI は `tcp:7453` を、WebRTC メディアは動的な P2P UDP（`udp:*`）を使用します。ICE が `checking` で止まらないよう、ビューアからホストへの両方の通信を許可してください。

<br />

## 比較

| | **TailRemote** | TeamViewer / AnyDesk | RustDesk | Parsec | Moonlight + Sunshine |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **ブラウザ操作（クライアント不要）** | **対応（任意ブラウザ）** | Web（アカウント / クラウド必須） | Web（Pro / プレビュー） | 非対応 | 非対応 |
| **ベンダー中継・課金壁なし** | **対応**（AGPL-3.0 / Tailscale・LAN） | 非対応（商用制限・有料） | 自前構築または中継 | アカウント / Warp 有料 | **対応**（LAN / VPN） |
| **仮想ディスプレイ + 解像度一致** | **対応**（ネイティブ / 1クリック VDD） | 制限あり / 有料 | 手動設定 | 有料（Warp） | 手動設定 |
| **ロック画面 / UAC リモート解除** | **対応**（ネイティブサービス） | **対応** | **対応** | 制限あり | **対応** |
| **Agent 対応 CLI + `SKILL.md`** | **対応** | 非対応 | 非対応 | 非対応 | 非対応 |
| **非技術者向けアドホック支援** | 非対応（Tailscale または LAN/VPN 必須） | **対応** | **対応** | アカウント必須 | 非対応（LAN / VPN） |
| **HDR / 4:4:4 / ゲームパッド** | 非対応（4:2:0 SDR デスクトップ向け） | 非対応 | 非対応 | **対応**（4:4:4 有料） | **対応** |

<br />

## 技術アーキテクチャ

Windows x64 → H.264 (Media Foundation) / AV1 (libaom) + Opus → [TailRTC](../../tailrtc/README.md) → WebRTC → Safari / Chrome / Edge / Firefox

[Touch / Trackpad](../input.md) · [H.264 / AV1](../video-quality.md) · [Web / PWA](../viewer-updates.md)

## CLI と AI Agent 自動化

[SKILL.md](../../SKILL.md)

```powershell
tailremote-touch start
tailremote-touch status
tailremote-touch wake <peer|mac>
tailremote-touch stop
```

<details>
<summary><b>ソースからのビルドと開発</b></summary>

```powershell
.\windows\build.ps1 -Architecture x64
```

[docs/DEVELOPMENT.md](../DEVELOPMENT.md)

</details>

## 設計思想とロードマップ

TailRemote はクリーンルーム方式で開発している **opinionated なオープンソース（オープンコントリビューションではない）プロジェクト**のため、外部からの Pull Request やコードパッチ・実装案は不要かつ受け付けていません（外部 PR は自動でクローズされます）。再現手順付きの明確なバグ報告、テストケース、`tailremote-touch status` を含む実環境での診断情報、機能や設計の方向性に関する提案を [Issue](https://github.com/LewisOrton/tailremote/issues) でお寄せいただけると大きな助けになります。

<br />

## サポート

TailRemote が有料リモートデスクトップの代わりになったり日々の作業に役立ったら、今後の開発を応援していただけると嬉しいです：

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-Support%20TailRemote-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=000000)](https://buymeacoffee.com/lewisorton)

---

<div align="center">

<sub>
<a href="../../LICENSE">AGPL-3.0</a> ライセンス · <a href="../../SECURITY.md">セキュリティ</a> · <a href="../../THIRD_PARTY_LICENSES.md">サードパーティライセンス</a><br />
Built by <a href="https://lewiso.com/about">Lewis Orton</a> · <a href="https://buymeacoffee.com/lewisorton">サポート</a>
</sub>

</div>
