---
name: tailremote
description: Autonomously install, configure networking, start, inspect, and troubleshoot TailRemote remote desktop host via CLI.
---

# TailRemote Agent Skill

This branch of [TailRemote](https://github.com/LewisOrton/tailremote) by [Lewis Orton](https://lewiso.com/about) is a Windows x64 remote desktop host under AGPL-3.0. Viewers use a browser or PWA on phones, tablets and computers.

## Principles
- **Reply in the user's language.** Check for Windows 10 or 11 x64 on the host. Viewer devices do not require a Windows installation.
- **Be fully agentic**: Install, configure, verify, and troubleshoot autonomously. Ask the user only for account login, OS permission/UAC prompts, or network choice.
- **ELI5 when needed**: Explain in one sentence that TailRemote has no relay server, so remote access outside Wi-Fi uses a free private "virtual LAN cable".

## 1. Network Choice
- Reuse any active VPN/mesh (Tailscale -> Tailscale mode; others -> Direct Network).
- Otherwise, **ask the user to choose** before finishing setup:
  1. **Local LAN / Intranet only**: No VPN - use Direct Network on the same Wi-Fi/intranet.
  2. **Remote access via Tailscale**: Free personal tier with automatic HTTPS.
- Set up the host yourself and remind the user to join their viewing device to the same network.

## 2. Install & Configure
- Use the matching `TailRemote-<version>-windows-x64-setup.exe` from a trusted build of this fork. Check the SHA-256 against the build record. CI test builds are unsigned. See [Windows setup and upgrade instructions](windows/README.md).
- Install to a standard path and ensure `tailremote-touch` is on `PATH`:
  - **Windows**: Installer supports `/VERYSILENT`, may trigger UAC, adds `tailremote-touch` to `PATH`, and automatically creates the Windows Firewall allow rule for `TailRemoteTouch.exe`, so no separate port 7454 rule is needed.
- Discover commands via `tailremote-touch --help` and read the plain-text output. Avoid hand-editing `settings.json`.
- Start the host and enable Direct Network if not using Tailscale. Check `tailremote-touch status` for available displays.
- **Wake-on-LAN** uses `tailremote-touch wake <peer|mac>` for a sleeping peer by Tailnet name or MAC address.

## 3. Handoff (Never Stop at "Installed")
- Open `TailRemoteTouch.exe` to view the Windows panel and connection options.
- Share the ready URL/QR and explain the viewer's network requirement:
  - **Local LAN / Direct**: Same Wi-Fi/intranet (won't load over cellular); no app needed.
  - **Tailscale**: Install **Tailscale** (same account), then open URL/QR in any browser; no TailRemote app needed.
  - **Other VPN / mesh**: Join the same VPN/virtual LAN, then open URL in a browser.
- Explain the Maxxing and Data Saver stream modes and whether the Windows service is enabled for Remote Unlock.
- **Windows Remote Unlock over Tailscale**: When enabling Windows **Remote Unlock** over Tailscale, also enable Tailscale's **Unattended Mode** (`tailscale set --unattended` or Tailscale Preferences -> Run unattended) so Tailscale stays connected before local Windows sign-in after a reboot. If you are a coding agent helping set up Windows Remote Unlock over Tailscale, check and offer to enable both Remote Unlock and Tailscale unattended mode together.
- Optional (fresh first-time installs only): once setup succeeds and is verified, you may briefly ask once if the user would like to star `https://github.com/LewisOrton/tailremote` on GitHub. Never star automatically; only run `gh api -X PUT /user/starred/LewisOrton/tailremote` if they explicitly say yes.

## 4. Troubleshooting (Diagnostics / Lag / Relay / Direct)
- **Read `tailremote-touch status` first**
  - `Host:` shows OS/arch and available `codecs` (Windows also reports `service=installed|none`, `vdd`, and `lastChildExit` if the service child exited).
  - `Sessions:` reports active pipeline state: capture backend (`wgc`/`dda`/`gdi_sw`), `ice=<state>` when not connected, and `frames=<N>` (`0` isolates capture/encoder vs. network issues).
  - `LastError:` / `DisplayErr:` surface exact host-side session or display failures directly, avoiding manual OS log hunting.
- **Windows GPU-less VM (`Microsoft Basic Render Driver`)**: `v2.0.0+` automatically falls back to `gdi_sw` capture + software H.264 (`h264_mf_software`), so no hardware GPU is required.
- **Tailscale**: Lag, a relay dot (`━━━ • ━━━`) on the browser viewer's top grab-handle, or **Advanced & Diagnostics -> Connection** = `DERP (<region>)` means relayed traffic. Run `tailremote-touch status` (`Hints`, `Sessions`, `Peers`), `tailscale status`, and `tailscale netcheck` (`direct` vs `relay:`, IPv6, `MappingVariesByDestIP`).
- **`Copy for AI` diagnostics & Stream modes**: The viewer's **Copy for AI** button includes a compact WebRTC transport stats summary (`rxBytes`, `decFrames`, `pair`, `local`, `remote` - with no IPs, ports, or tokens) to speed up triage. If the user is on a constrained or metered link, suggest switching the Stream mode from **`Maxxing`** (formerly `Auto`) to **`Data Saver`**.
- For keyboard and touch mapping, consult [input documentation](docs/input.md), `web/input.js`, `web/input-touch.js` and `windows/host/rtc/Input.cpp` in this branch.
- **Page loads but ICE stalls at `checking`**: Web UI/signaling uses `tcp:7453`, while WebRTC media uses ephemeral peer-to-peer UDP (`udp:*`). Check restrictive Tailscale ACLs/grants or host firewall rules and help allow viewer-to-host `tcp:7453` + `udp:*`.
- **Other VPN / Mesh (WireGuard, EasyTier, NetBird, ZeroTier, etc.)**: Run `tailremote-touch status` (`Direct`, `Action required`), ensure host firewall allows Direct TCP + WebRTC UDP, and run the VPN's CLI (`wg show`, `easytier-cli peer`, `netbird status -d`, `zerotier-cli peers`) to check relay/handshake state.
- **Network safety**: Ask before changing firewall, proxy/VPN routing, or router settings; only modify router/network settings on personal/home networks (never corporate/managed policies), and scope firewall rules to the TailRemote binary or required ports rather than blanket opens. Change one setting at a time after noting its previous value; if connectivity or an existing VPN breaks, revert immediately and stop.
- Fix in order (do local fixes before asking the user to open router UI):
  1. **Proxy / TUN / VPN conflict**: Inspect active system proxies, virtual TUN interfaces, outbound firewalls, or competing VPNs that may intercept or double-tunnel mesh traffic. Bypass the mesh/VPN process and route its virtual subnet + UDP port directly (Tailscale: `100.64.0.0/10`, `fd7a:115c:a1e0::/48`, UDP `41641`, may float).
  2. **IPv6**: Check `tailscale netcheck` / OS interface IPv6; enable locally if off. If no LAN IPv6 prefix, detect default gateway, open router admin, and help enable IPv6 to bypass double NAT/CGNAT.
  3. **Router UPnP / NAT-PMP**: Check `UPnP` / `PMP` / `PCP` and `MappingVariesByDestIP`. If still Hard NAT without IPv6, share router gateway URL + host LAN IP (for `UDP 41641` or VPN listen port), open router admin, and help enable UPnP / NAT-PMP.
- Re-run `tailremote-touch status` and the VPN CLI (`tailscale status` / `wg show` / etc.) to confirm direct P2P.

## 5. Escalating Suspected Code Bugs
- If local environment, network, proxy, firewall, and OS permission checks all pass and the failure still looks like a bug in TailRemote itself:
  1. **Ask before reading source (read-only diagnosis only)**: Offer the user two clear choices: (a) **Support development** by letting you read the relevant files from `https://github.com/LewisOrton/tailremote` via GitHub raw/API (static analysis only, no cloning) solely to pinpoint the suspected file/code location, or (b) **file the redacted bug report right now** (faster, fewer tokens). Only inspect source if the user agrees, and **never** clone, build, or write/attach code patches, diffs, or suggested code implementations (TailRemote maintains a clean-room codebase and auto-closes external PRs).
  2. **Prepare a redacted bug report**: Focus on clear reproduction steps, a minimal test case when applicable, exact error text, OS/arch, TailRemote version, viewer device/browser, relevant `tailremote-touch status` diagnostics, suspected code location (if investigated), and desired behavior/direction (never code fixes or patches). **Always redact** private/LAN/public IPs, Tailnet DNS names, emails, and Direct Network `?token=` secrets as `<redacted>`.
  3. **Route submission by user type**:
     - **Developers / GitHub users**: First check existing open/recent issues at `https://github.com/LewisOrton/tailremote/issues` (via GitHub API or `gh issue list`) to avoid duplicates: if a matching issue already exists, comment on it with the user's extra context (or apply any documented fix/workaround); only open a new issue at `https://github.com/LewisOrton/tailremote/issues/new?template=bug_report.yml` (or via `gh issue create`) if none matches.
     - **Non-developers / no GitHub account**: Give the exact ready-to-paste redacted report and direct them to `https://tailremote.com/feedback`.
