# Security Policy

## Security Model

TailRemote is designed around peer-to-peer, end-to-end encrypted remote access:

- **Tailscale mode (default)**: All signaling and media run directly over your private Tailscale WireGuard tailnet via Tailscale Serve HTTPS (`7443`) and WebRTC DTLS/SRTP, with no third-party relay servers and no TailRemote account.
- **LAN / VPN mode**: Uses a host-generated access token with per-IP rate limiting, HttpOnly/SameSite session cookies, and optional TLS. Do not expose the LAN / VPN port directly to the public internet.
- **Remote Unlock** uses the Windows service and a helper in the interactive session. Only the host needs to run on Windows.

## Release Integrity & Privacy

- This fork builds unsigned Windows test packages in CI. For distribution, the manual release workflow requires SignPath and generates package checksums and GitHub provenance attestations. The host has no upstream application update feed. Verify the source and checksums of any installer before running it.
- TailRemote collects zero telemetry, analytics, or user data. All video, audio, and input stays peer-to-peer on your own network.

## Supported Versions

Security fixes are released for the latest version of TailRemote.

| Version | Supported |
| :--- | :--- |
| Latest release | Yes |
| Older releases | No (please update to the latest release) |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

Instead, use **[GitHub Private Vulnerability Reporting (Security Advisories)](https://github.com/LewisOrton/tailremote/security/advisories/new)** to send a private report directly to Lewis Orton.

Please include:
- A clear description of the vulnerability and potential impact
- Steps to reproduce or a minimal proof of concept
- Windows host version, TailRemote version and viewer device, OS and browser

I aim to acknowledge reports within 48 hours and coordinate a fix before public disclosure.
