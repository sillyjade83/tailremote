---
name: tailremote-touch
description: Diagnose TailRemote Touch connectivity and setup on a Windows x64 host with a browser viewer.
---

# TailRemote Touch troubleshooting

This is the independently maintained fork of [TailRemote by Lewis Orton and contributors](https://github.com/LewisOrton/tailremote). Use the [Windows instructions](windows/README.md) for the host. A mobile device needs only a compatible browser.

## Identify the installation

1. Run `Get-Command tailremote-touch.com` and `tailremote-touch --help` in a fresh terminal. Check that the CLI is beside `TailRemoteTouch.exe`. The original product has a separate CLI.
2. Run `tailremote-touch status` locally. Inspect the service, connection status and display list. Keep the output private. The [identity guide](docs/windows-identity.md) describes the ports, configuration and rollback.
3. Compare the version and build shown in the viewer's Stream panel with the installed Web/version.json. Reload after same-version repairs. Never install an original TailRemote package as a Touch update.

## Diagnose a connection

- For Tailscale, check `tailscale status`, `tailscale netcheck` and `tailscale serve status --json` locally. Confirm the intended tailnet, grants, MagicDNS, HTTPS and the Serve mapping from 7453 to loopback 17583. Do not reset Serve. A relayed connection may have higher latency.
- For Direct Network, check the selected interface, default port 7454 and the Touch host firewall rules. Use a trusted network. If you suspect a leak, rotate the link in the panel and reconnect.
- If the page loads but ICE stalls, check UDP reachability between the devices. Check both networks and VPN routing before changing firewall rules.
- For blurry video, compare host and viewer dimensions and measured rates in [video diagnostics](docs/video-quality.md). Use a moving sample. A still screen can have a low frame rate.
- For input issues, note the mode, keyboard visibility and whether the target is on a secure desktop. See [input behavior](docs/input.md).

Do not share raw settings, credentials, QR codes, unredacted URLs, typed content or key identities. Obtain the operator's permission before interrupting sessions, changing system settings or sending diagnostic data externally.
