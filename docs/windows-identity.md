# Windows identity and side-by-side operation

The first Touch builds use VERSION 3.0.3, the same version as the final pre-isolation build. Install them separately. The Windows version and the viewer build hash alone cannot establish product ownership.

| Windows resource | Original and older custom-ui | Touch |
|---|---|---|
| Product, Start Menu and optional public desktop link | TailRemote | TailRemote Touch |
| Host, tray, service and interactive helper image | TailRemote.exe | TailRemoteTouch.exe |
| CLI launcher | tailremote.com | tailremote-touch.com |
| Program Files subdirectory and PATH entry | TailRemote | TailRemote Touch |
| ProgramData and LocalAppData namespace | TailRemote | TailRemoteTouch |
| HKLM and HKCU under Software | TailRemote | TailRemoteTouch |
| HKLM CurrentVersion/Uninstall subkey | TailRemote | TailRemoteTouch |
| HKCU CurrentVersion/Run value | TailRemote | TailRemoteTouch |
| Service, diagnostic events and firewall prefix (TCP/UDP) | TailRemote | TailRemoteTouch |
| Installer mutex, service and tray events, capture pipes, shared memory and window classes | TailRemote… | TailRemoteTouch… |
| Panel test environment variable | TAILREMOTE_PANEL_PORT | TAILREMOTETOUCH_PANEL_PORT |
| Setup bootstrap and ZIP/installer prefix | TailRemote.Setup.exe, TailRemote- | TailRemoteTouch.Setup.exe, TailRemoteTouch- |
| WebRTC signaling loopback / Tailscale Serve HTTPS / LAN Direct TCP | 17581 / 7443 / 7444 | 17583 / 7453 / 7454 |
| Direct HTTP cookie | tr_direct | TailRemoteTouch_direct |

See [Identity.h](../windows/Identity.h) for shared constants. CMake assigns the shipped filenames and PE metadata. Packaging checks them. The installer's registered directory, process path and service path must agree. The legacy registration is only a guard against installing into the other tree. The two products have independent transaction locks. No scheduled task, explicit AppUserModelID, MSI ProductCode or UpgradeCode was found. The build uses a custom EXE. Neither product should be extracted inside the other product's directory.

## Moving from an older installation

1. Inspect Installed apps, service image paths and the installed binary's signature and SHA-256 locally. Compare against your own trusted build records. The old registry keys, paths, version and settings schema cannot reliably distinguish upstream from a previous fork. Leave unknown installations alone.
2. Keep a protected local backup of the old settings and installer. Do not upload them. Install Touch into its own empty folder. Run `./tools/check-installed.ps1` to inspect Touch only. Run `tailremote-touch status` from a fresh terminal.
3. Explicitly recreate only desired non-secret preferences in the new panel. Enable Direct access separately if needed. Generate fresh access links, reconnect devices and add a new home-screen entry for the new origin. Never copy the settings file, credentials, cookies, tokens or certificates between identities. SYSTEM and the user host share ProgramData/TailRemoteTouch/settings.json with the existing access policy. There is no automatic import or LocalAppData fallback.
4. To roll back, uninstall **TailRemote Touch** from Installed apps and keep data. Reopen the original installation and its original viewer URL. Keep any independent TailRemote installation intact. If reverting source, use a new branch from Phase 2 commit `edd5f4c85eb1ddf5a6dc7f1a5a5fe624005ede19` or the earlier `custom-ui-v3.0.3` tag. Do not install those older builds over an unrelated original installation.

## Network and shared OS resources

- Check listening ports and `tailscale serve status --json` first. Keep 17583 free for Touch loopback. Choose a free Direct port in the panel or via `tailremote-touch direct on --port 7454`. Treat Direct URLs as secrets. Use a trusted LAN/VPN. Direct uses HTTP. Ports separate web storage, but cookies for the same hostname can be sent to both HTTP servers. The applications read distinct cookie names. Use separate hostnames or browser profiles to isolate credentials on the wire.
- For a custom Serve port set HKLM\Software\TailRemoteTouch\ServePort (DWORD, decimal) before startup. For example, from elevated PowerShell after installation run `New-ItemProperty HKLM:\Software\TailRemoteTouch -Name ServePort -PropertyType DWord -Value 8453 -Force`. Restart Touch including its service and tray. Use the same port on Touch peers for discovery. Allow the HTTPS port in tailnet grants plus ephemeral WebRTC UDP. Touch peers must identify themselves in /api/device. The panel opens the exact URL without activating a window by shared page title.
- Choose distinct ports in 1024–65535. Both settings exclude 7443, 7444, 17581 and 17583. Avoid existing custom assignments, including the other product's nonstandard ports. Serve reuses the matching loopback proxy, refuses a conflicting listener or public Funnel, and never resets Serve. Inspect stale mappings manually after changing ports or uninstalling. Remove only a mapping you have verified is yours. Do not run a global reset.
- Tailscale, the Windows input desktop, SAS policy, clipboard, audio, GPU and virtual display driver are machine resources. Separate service identities do not provide two isolated desktop sessions. Avoid simultaneous remote control or changing display/driver state during someone else's session.

## Audit boundaries

Application updates remain disabled, including the apply helper. Installation detection checks Touch PE metadata and machine registration. Manifest product, artifact naming and payload checks are additional identity safeguards. PE strings are not a signature. Signing and hash verification remain separate. There is no production Touch update channel. The build workflow produces unsigned test packages.

The optional virtual display driver no longer loads a mutable driver manifest. The existing VirtualDrivers 26.12.3 release and dl.tailremote.com mirror provide the same pinned ZIP. The compiled SHA-256 and driver signature checks still apply. Driver installation is an explicit machine-wide action.

Retained names include the viewer and PWA, localized branding, project and contributor attribution, legal notices and external URLs. Internal CMake targets, libaom build inputs, HTTP fixture names, protocol headers, service discriminator and third-party driver interfaces remain compatible. Legacy names also occur in exclusion checks, history and negative tests.

The disposable Windows workflow builds the exact Phase 2 source as the original-identity fixture. It checks both orders, service PID continuity, shortcuts, seeded startup values, CLI, settings, listeners, firewall ownership, installer locks, repair, blocked update helper and removal. Separate upgrade tests use a lower-version Touch fixture for rollback and downgrade checks. This does not certify an arbitrary upstream binary, a physical secure desktop, a live tailnet, signing or real mobile devices.
