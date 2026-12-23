# TailRemote Touch

Use **Touch** in a compatible browser or installed web app to interact directly with a Windows 10 or 11 x64 desktop. The host sends your finger position to Windows as a native touch contact. You can tap a button or scroll a document without moving a mouse pointer first.

[繁體中文](docs/i18n/README.zh-TW.md) · [简体中文](docs/i18n/README.zh-CN.md) · [日本語](docs/i18n/README.ja.md) · [한국어](docs/i18n/README.ko.md) · [Deutsch](docs/i18n/README.de.md) · [Français](docs/i18n/README.fr.md) · [Español](docs/i18n/README.es.md) · [Português](docs/i18n/README.pt.md)

**[Windows x64 Preview 1](https://github.com/sillyjade83/tailremote-touch/releases/tag/v3.1.0-preview.1)** · [Installer](https://github.com/sillyjade83/tailremote-touch/releases/download/v3.1.0-preview.1/TailRemoteTouch-3.1.0-preview.1-windows-x64-setup.exe) · [Portable ZIP](https://github.com/sillyjade83/tailremote-touch/releases/download/v3.1.0-preview.1/TailRemoteTouch-3.1.0-preview.1-windows-x64.zip) · [SHA-256](https://github.com/sillyjade83/tailremote-touch/releases/download/v3.1.0-preview.1/SHA256SUMS.txt)

These preview packages are unsigned. Windows may show a SmartScreen or unknown publisher warning. Verify the checksum before installing.

## Native Touch

| Gesture | What happens |
|---|---|
| Tap with one finger | Windows receives a touch at the point you tapped, even after zooming. |
| Slide one finger | The Windows app handles the movement. Try scrolling a page in Edge or dragging an item. |
| Press and hold | Windows can open a context menu if the app and press-and-hold settings allow it. |
| Move or pinch two fingers | The viewer cancels the remote contact and pans or zooms locally. Lift both fingers before starting another touch. |

If small movements interrupt a hold, adjust **Stream → Native touch dead zone**. The default is 4 CSS pixels. A larger radius steadies the contact but delays the start of a slow drag.

## Known limitations

- Windows receives one contact at a time. Remote multi-finger gestures and pressure input are unavailable. The first finger may already have reached Windows when the second lands.
- Some apps handle swipes as selection or dragging. Elevated apps may reject native touch.
- The lock screen and UAC secure desktop can require mouse emulation. Check the viewer’s mode label. If emulation is disabled or unavailable, that screen may require local input.

TailRemote Touch is an independently maintained fork of [TailRemote](https://github.com/LewisOrton/tailremote) by [Lewis Orton](https://lewiso.com/about) and contributors. The original authors retain their rights. The fork is independent and makes no claim of endorsement or affiliation.

TailRemote Touch is distributed under the [GNU Affero General Public License v3.0](LICENSE). See [third-party notices](THIRD_PARTY_LICENSES.md) and the [branding and source audit](docs/branding.md).

The Stream panel provides a source link. When distributing a modified build or offering network access to it, make its exact corresponding source and build instructions available to recipients and remote users. Preserve notices, identify changes and dates, and verify that the source link remains accessible.
