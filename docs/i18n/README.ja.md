# TailRemote Touch

Lewis Orton 氏と貢献者による [TailRemote](https://github.com/LewisOrton/tailremote) から派生し、独立して保守されています。ホストは Windows 10/11 x64 専用です。iPhone、iPad、Android、Windows、macOS、Linux の対応ブラウザーから利用でき、対応環境では PWA としてインストールできます。

## 接続方法

1. このプロジェクトをビルドするか、信頼できるテスト版の SHA-256 を確認してください。インストーラーを実行するか、ZIP 全体を展開して `TailRemoteTouch.exe` を起動します。テスト版は未署名です。
2. タスクトレイのパネルで接続先を確認します。Tailscale は HTTPS 7453、LAN 直接接続は HTTP 7454 を使用します。直接接続は信頼できるネットワークか暗号化 VPN に限定し、リンクや QR コードを公開しないでください。
3. タッチ操作、トラックパッド、ショートカットキー、縦画面の余白調整に対応します。H.264 と AV1 の性能は機器とブラウザーに依存します。

リモートロック解除には Windows サービスが必要です。旧設定は自動移行されません。修復後は再読み込みしてください。iOS ではホーム画面の名前やアイコンが残ることがあります。

[English](../../README.md) · [Windows x64](../../windows/README.md) · [CLI](../../SKILL.md) · [GNU AGPL-3.0](../../LICENSE) · [Third-party notices](../../THIRD_PARTY_LICENSES.md)
