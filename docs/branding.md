# TailRemote Touch branding and distribution audit

Reviewed 2026-12-22 against the Windows isolation merge `7a1b3442529a489826e64a9d9610fd445e1f068a`. The accepted Phase 4 build used 3.0.3. See [Phase 5](release.md) for current release policy.

## Identity and attribution

TailRemote Touch is an independent fork of [TailRemote](https://github.com/LewisOrton/tailremote) by [Lewis Orton](https://lewiso.com/about) and contributors. The GitHub fork parent, upstream commit history and [TailRTC attribution](../tailrtc/README.md) agree. The [GNU AGPL-3.0 license](../LICENSE), inherited source notices and Windows copyright remain intact. PE CompanyName describes project contributors and makes no assertion of incorporation or ownership. Comments identify the fork. The installer links to the license instead of presenting an unrelated website policy.

On 2026-12-22 this fork isolated Windows resources and revised Windows, viewer, help and installation names. These changes do not confer rights to inherited trademarks or artwork. See [third-party notices](../THIRD_PARTY_LICENSES.md). Windows packages include the license and notices, the pinned Mbed TLS terms, Opus acknowledgments and the libaom notices supplied by vcpkg. The optional virtual display driver remains a separate download. Review the actual dependency versions, trademarks and any redistributed driver materials before public distribution.

The Stream panel offers source. GitHub Actions stamps the checked-out repository and build SHA into the link. Test packages reference the exact source checkout. Local builds default to the destination repository’s main branch. A branch link alone is insufficient for unmerged, private or modified deployments. Before providing access, archive the matching source, modifications, dependencies, build and installation instructions, preserve notices, and make the complete corresponding source available to recipients and remote users at no charge. Verify that the link works without developer credentials and keep an immutable copy available. Do not treat a temporary Actions artifact as a permanent source offer.

## Artwork inventory

No approved replacement artwork was supplied. All nine tracked image files match the original assets in the synchronization branch. No new artwork was generated. Keep the following replacements together once rights and artwork are approved.

| Resource | Current format and consumer | Replacement procedure |
|---|---|---|
| `windows/Packaging/TailRemote.ico` | Single 256×256 PNG image in an ICO. Resource 101 in Icon.rc is compiled into host, bootstrapper and HTTP fixture. Windows scales it for Explorer, panel, tray, shortcuts and setup. | Render the approved master into a Windows ICO with a PNG 256×256 entry. Include crisp 16, 20, 24, 32, 40, 48, 64 and 128 px variants as needed. Keep resource 101. Verify alpha, light/dark backgrounds and 100–200% DPI. |
| `web/icon.svg` | 256×256 viewBox. Browser favicon, connection card and manifest any/maskable icon. | Export self-contained SVG, keep essential detail within the centered 80% diameter safe circle, check round and square crops. |
| `web/icon-180.png` | Static 180×180 Apple Touch and manifest PNG. HostRoutes.cpp uses the static file first. If absent, WIC generates a cached PNG from Windows resource 101. | Render a full-bleed 180×180 PNG from the master. Test static and fallback paths, verify dimensions and inspect iOS masking. |
| `docs/assets/logo.png`, `social-preview.jpg` | 256×256 PNG and 1200×630 JPEG. Inherited, unused in the new README. | Export a transparent PNG and a flattened JPEG from approved artwork. Check link previews separately in GitHub settings. |
| `docs/assets/bench-tailhttp-{light,dark}.svg`, `bench-tailrtc-{light,dark}.svg` | Two 900×520 and two 900×492 historical charts. | Keep historical labels and measurements. Generate separate charts for new measurements. |
| `docs/design/keyboard design.pdf` | Three 612×792 pt design reference pages. No separate screenshot files on this branch. | Retain as reference only. Obtain clearance and capture fresh, redacted screenshots before using them publicly. |

Existing iPhone and iPad installations retain the same manifest ID, start URL, scope, launch handler and storage keys. A same-version repair requires an ordinary reload. Safari and installed PWAs can cache names and icons separately. Reopen Safari, verify the Stream build and add a new shortcut only if needed. Preserve the original shortcut, settings and access details until the new launch works. Removing an installed app can remove its data. A different hostname or port is a different origin.

## Remaining name references

Repeat the inventory with `git grep -inI tailremote` and `git ls-files`. Review by use, including the following exemptions.

| Class | References and rationale |
|---|---|
| Product text | Windows I18n and dialogs, CLI, viewer titles, nine translations, manifest, issue templates and guides use TailRemote Touch. Temporary artwork is tracked above. |
| Technical identity | TailRemoteTouch, tailremote-touch.com, application paths, PE names, installer, firewall, service, panel automation, cookies, package prefixes and CI artifacts follow the [Phase 3 mapping](windows-identity.md). Original EXE names, registry paths and ports are used for exclusions, side-by-side tests and legacy guidance. |
| Upstream provenance | README translations, license metadata, TailRTC credits, historical charts, CHANGELOG, viewer incident records, original archive URLs and original contributor links describe upstream. The inherited funding file identifies Lewis Orton, not the fork maintainer. Review its destination before changing the default branch. |
| Internal | CMake target names and TAILREMOTE options, guards, temporary test paths, TailRemoteResEmbed, updater helpers, debug message prefixes, input probes, sample text, fixture windows and URLs are implementation or test identifiers. Keep fixture title matching in sync. |
| Compatibility | X-TailRemote headers, tailremote-build, service discriminator, custom-ui channel, local/session storage, broadcast channel, old cache cleanup patterns and existing user agents remain stable. The pinned dl.tailremote.com driver mirror is covered by the existing hash and signature checks. |
| Infrastructure | [Release policy and rollback](release.md) cover main, upstream-sync, hosting, the retained driver mirror and independent signing. |
