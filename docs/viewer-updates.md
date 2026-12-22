# Updating the TailRemote Touch viewer

The wire channel `custom-ui` is retained so existing 3.0.3 viewers recognize newer versions. The product branch is `main`.

## Restoring a device that shows the original controls

1. Check `/version.json` at the exact scheme, host and port used by the phone. Expect JSON containing `channel` equal to `custom-ui`, a semantic `version` and a 16-digit hexadecimal `build`. Compare with **Stream** in the viewer. A missing endpoint can mean an older host or a deployment pointing at raw sources.
2. If the native installer already replaced the fork, deploy the complete corrected **TailRemote Touch** host package once. Keep the matching executable and Web directory together. A browser cannot undo a native install. The fork has no trusted automatic host release feed. The optional driver uses a separate pinned package.
3. Return to the viewer online. Reopen an old document if needed. Newly built viewers check on startup, focus, foregrounding, page restoration and every minute while visible. Accept **Refresh viewer** when offered. The old update panel can replace a pre-fix host, so deploy the corrected host first.
4. Confirm the version and build in **Stream** and in the startup console. A changed hash alone has no release ordering. Increase the semantic version in [VERSION](../VERSION) for each deployment that should prompt users.

No clearing of site data is required. A browser that still serves old HTML through a worker must reach the host for its next worker script check. The browser controls that timing.

## Investigation at 98a3c07

- The workflow read the Windows CMake default of `2.0.0` for branch builds and had a separate `1.1.0` fallback. The PowerShell entry points also defaulted to `2.0.0`. See `.github/workflows/build-windows.yml:61–75`, `windows/CMakeLists.txt:2–7`, `windows/build.ps1:4` and `windows/release.ps1:4,54–60`. The changelog already described 2.1.0.
- `windows/host/Host.cpp:248,455,482` started host-side checks. `windows/host/updater/Updater.h:10` and `Updater.cpp:80–84,151–246` used `GET https://updates.tailremote.com/latest.json` with `Accept: application/json` and `Cache-Control: no-cache`. The selected Windows platform version, or top-level version, was compared against the executable. The parser accepted partial numeric cores and compared prerelease strings lexically. A valid upstream 2.1.0 outranked the fork's 2.0.0 even with correct numeric ordering. No distribution check distinguished them.
- `HostRoutes.cpp:280,335,645–653` provided status through `GET /api/status` or inline HTML. `Host.cpp:132–136` also pushed `host-update-state`. `web/session.js:413`, `overlay.js:169` and `panels.js:101–153` trusted the available version. The label prefixed it with `v`. The visible control opened the panel on click. No hard-coded 2.1 prompt or automatic mobile-only dialog was found.
- The panel sent `POST /api/update/install` (`HostRoutes.cpp:420`). `UpdaterApply.cpp:284–450` downloaded and verified the selected package, ran setup or copied the portable tree, and restarted the host. The viewer polled status and reloaded. `web/overlay.js:166–224` and `app.js:310–313` used the transient session key `tailremote-updated-version` and silently discarded a mismatch. No release state in localStorage or IndexedDB was found.
- `windows/CMakeLists.txt:187–190` copied web sources next to the executable. `release.ps1:76–105` staged and minified them. `Host.cpp:39` and `HostRoutes.cpp:661` used this same directory on LAN and Tailscale, with a test override. There was no embedded alternative. Linux also allowed a different root via working directory or `--web-dir`. Fixed names such as `app.js` and `style.css` did not bind a document to its assets.
- The [upstream Windows ZIP](https://github.com/LewisOrton/tailremote/releases/download/v2.1.0/TailRemote-2.1.0-windows-x64.zip) matched GitHub's SHA-256 `67fe36f4b7b845783349549b4cbf426e1db182439bc975a5def16dafd417dab6`. Its Web files contain the mouse dock and lack the fork's InputCapabilities and TextInput handling. The test environment's proxy refused the live manifest CONNECT with HTTP 403. No manifest response headers or phone network trace were available. The replacement path and its effect were reproduced using a simulated installer.
- No service worker registration, precache, fetch handler, worker scope or cache name appeared in the viewer history through this revision. The manifest's start URL and scope of `/` apply to launching the app. A standalone launch may focus an existing document. Neither this manifest nor the regular browser tab selects a host release.

### Observed HTTP behavior

Local GETs against the built Linux host on loopback port 7552 produced the following results. The corrected host ran from its default staged directory. Its status, endpoint and Chromium UI all reported `2.1.1` and `775ea09131d2d7d1` on the tested Linux checkout.

| Path | Before | After |
| --- | --- | --- |
| `/`, `/index.html`, `/api/status` | 200 no-store, current 2.0.0 | 200 no-store |
| `/app.js`, `/style.css`, `/viewer.webmanifest` | 200 no-cache | 200 no-cache |
| `/version.json` | 404 no-store | 200 no-cache, application/json |
| `/sw.js`, `/service-worker.js` | 404 no-store | 200 no-cache, JavaScript |

Windows defaults to `Cache-Control: no-store` in `windows/host/TailHTTP.cpp:246` at the original revision. Only the generated icon used a one-day public cache in `HostRoutes.cpp:635`. Windows contract tests now check no-store and the MIME types.

## Build and handshake

The build stamps a staged copy using [stamp-web.py](../scripts/stamp-web.py). Its SHA-256 prefix covers the version and viewer source filenames and contents before bundling. It identifies the source build, independently of executable signing. Raw `web/` remains a development viewer with updates disabled. Use the packaged Web tree or the CMake-staged directory for release testing.

The browser requests `/version.json` with fetch cache mode `no-store` and `X-TailRemote-Viewer: <version>+<build>`. The response identifies the actual staged viewer. Windows additionally returns the compiled `X-TailRemote-Host` identity and `X-TailRemote-Viewer-Match`. The native status provides a second check. Old hosts can still stream without this endpoint. Mismatches generate a notice. The viewer ignores native install offers and never calls the installer.

Only a strictly higher custom-ui semantic version can open the dialog. Acceptance checks the current offer, document marker and entry script again. It records the expected build in sessionStorage, navigates once, and validates the executing code against the HTML marker and pending build before connecting. An unexpected older build stops with an error, with no automatic reload loop. An already newer release can supersede an interrupted refresh. Session storage also records the highest running version for that tab. A host that serves entirely pre-fix code cannot enforce these checks.

## Worker recovery and tests

A live desktop needs network access, so clean viewers install no worker and have no offline launch screen. The two conventional worker paths are defensive compatibility endpoints for unknown deployments. The retirement script deliberately skips waiting because a cached pre-fix page cannot ask for consent. It deletes only TailRemote-prefixed caches, claims clients, unregisters and navigates affected windows once. It has no fetch handler. Other scopes, unrelated caches and arbitrary worker URLs are outside this migration.

Run `python3 tests/web_update.py` with Chromium, and repeat with `ESBUILD_PATH` pointing to esbuild for the bundled release path. The original viewer test recorded a native install POST and navigated from custom 2.0.0 to the simulated upstream mouse dock. The corrected viewer navigated once to custom 2.1.0 without a native install. The test also rejects rollback at acceptance, a stale entry script and a failed startup verification.

For each worker URL, the test installs a real cache-first worker on localhost and reloads into a cached document titled “Stale viewer”. It then serves the retirement script and invokes the browser's worker update check to avoid waiting for its schedule. It asserts one recovery navigation, zero registrations and controllers, removal of `tailremote-v1`, preservation of `unrelated`, and the expected running viewer. These are synthetic cache names. This test does not establish that a worker existed on the reported phone.

## Real-device checklist

Run each row on LAN Direct and Tailscale using the same origin throughout that pass. Start on a corrected build N. Leave the viewer open, deploy a higher custom-ui version N+1 and wait up to a minute in the foreground. Accept the prompt, confirm one navigation, compare **Stream** against `/version.json`, then close and reopen. Confirm the newest build remains and no duplicate prompt appears. Repeat with the app backgrounded during deployment. Verify normal remote input and the usual authentication flow.

| Surface | LAN | Tailscale |
| --- | --- | --- |
| iOS Safari tab | Pending | Pending |
| iOS Home Screen web app | Pending | Pending |
| Android Chrome tab | Pending | Pending |
| Android installed web app | Pending | Pending |

Test installed apps separately. iOS may isolate storage from Safari. Chrome can reuse a running standalone window. An insecure LAN origin can restrict installation and service workers. Record unavailable combinations and use an existing trusted HTTPS origin where required. Do not change authentication or transport security for these tests.
