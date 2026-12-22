# TailRemote Touch

这是独立维护的 [TailRemote](https://github.com/LewisOrton/tailremote) 分支，原项目由 Lewis Orton 和其他贡献者开发。主机仅支持 Windows 10/11 x64。可用 iPhone、iPad、Android、Windows、macOS 和 Linux 上的兼容浏览器访问，也可在支持的设备上安装 PWA。

## 开始使用

1. 构建本项目或获取可信的测试包，核对 SHA-256。运行安装程序，或完整解压 ZIP 后启动 `TailRemoteTouch.exe`。测试包未签名，请勿使用上游安装程序更新。
2. 在托盘面板查看连接地址。Tailscale 使用 HTTPS 7453，局域网直连默认使用 HTTP 7454。仅在可信网络或加密 VPN 内使用直连，妥善保管链接和二维码。
3. 使用触控模式直接操作，或用触控板模式长按拖动。支持快捷键栏、中文输入和竖屏黑边对齐。H.264 和 AV1 的性能取决于硬件与浏览器。
4. 远程解锁需要 Windows 服务，请限制访问权限。旧设置不会自动导入。同版本修复后请刷新页面。iOS 可能保留旧的主屏幕名称和图标。

[English](../../README.md) · [Windows x64](../../windows/README.md) · [CLI](../../SKILL.md) · [GNU AGPL-3.0](../../LICENSE) · [Third-party notices](../../THIRD_PARTY_LICENSES.md)
