# TailRemote Touch security guidance

A viewer with control of the host can access sensitive applications and Windows prompts. Restrict access to devices and users you trust.

- Tailscale Serve uses HTTPS (default TCP 7453) on the tailnet. Review grants and keep Funnel off. WebRTC encrypts media and data channels. It does not protect an HTTP page or its signaling.
- LAN Direct uses an access token, rate limiting and an HttpOnly cookie. Treat the QR code, URL and CLI diagnostics as sensitive. Use Direct HTTP only on a trusted network or inside an encrypted VPN. Rotate an exposed token in the host panel. Never expose the listener to the public internet.
- Cookies are scoped to a host, independent of port. Separate products use distinct cookie names. Use separate hostnames or profiles to prevent a browser sending both cookies to the same host.
- The Remote Unlock service runs as LocalSystem. Enable it only if needed. Protect all local accounts and the shared ProgramData settings. See [Windows identity](docs/windows-identity.md).
- Verify package origin, checksums and any signatures. CI test packages are unsigned. Host automatic updates are disabled. Viewer refresh and the optional pinned virtual display driver are separate mechanisms.

## Reporting a problem

Do not post vulnerabilities publicly. Contact the fork maintainer privately through a verified channel. No dedicated reporting channel or response time is promised. Identify the affected build, Windows version and viewer platform. Remove private addresses, access links, cookies, credentials, screen content and input data from any diagnostic material.

This document describes the fork's security boundaries. The upstream website's privacy policy does not describe this fork.
