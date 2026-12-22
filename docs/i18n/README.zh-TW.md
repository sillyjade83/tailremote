# TailRemote Touch

這是獨立維護的 [TailRemote](https://github.com/LewisOrton/tailremote) 分支。原作者為 Lewis Orton，原專案亦有其他貢獻者。主機僅支援 Windows 10／11 x64，可用 iPhone、iPad、Android、Windows、macOS 或 Linux 的相容瀏覽器遠端操作，亦可在支援的裝置加入主畫面。

## 開始使用

1. 從本專案建置或取得可信的測試套件。核對 SHA-256，執行安裝程式或解壓整個 ZIP 後啟動 `TailRemoteTouch.exe`。測試版未簽署，請勿使用上游安裝程式更新。
2. 在系統匣開啟主機面板。兩部裝置連上同一個 Tailscale 網絡後，使用 HTTPS 7453。LAN Direct 預設使用 HTTP 7454，只限可信網絡或加密 VPN。請勿公開連線網址或 QR 碼。
3. 用觸控模式直接操作 Windows，或選擇觸控板模式長按拖曳。可使用快捷鍵列和中文輸入。直向畫面有上下黑邊時可選擇靠上、置中或靠下。H.264 和 AV1 的表現取決於硬件及瀏覽器。
4. 遠端解鎖需要 Windows 服務。啟用前請限制存取權限。舊版設定不會自動轉移。相同版本修復後請重新載入網頁，iOS 主畫面名稱及圖示可能不會立即更新。

[English](../../README.md) · [Windows x64](../../windows/README.md) · [CLI](../../SKILL.md) · [GNU AGPL-3.0](../../LICENSE) · [Third-party notices](../../THIRD_PARTY_LICENSES.md)
