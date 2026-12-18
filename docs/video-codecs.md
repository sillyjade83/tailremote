# Windows video codecs

Use Advanced → Codec to select Auto, H.264, H.265, VP9 or AV1. A new Windows host switches the video worker on the existing WebRTC connection. Audio and codec offers run in sequence. The web client releases held inputs before renegotiation. ICE, DTLS, SCTP, the video SSRC and its sequence and timestamp clocks continue. Legacy hosts retain their existing reconnect behavior and cannot select VP9 or AV1.

The capability list combines receiver RTP profiles, WebRTC MediaCapabilities at the expected size and rate, and the host inventory. A question mark means the browser did not report a value. Power efficiency is a hint about decoding. It cannot prove that a specific GPU is in use. Auto prefers efficient, smooth decoding, then an enumerated hardware encoder, then smooth decoding and compression efficiency. Ties favor AV1, H.265, VP9, then H.264. A negative decoder result or missing host capability excludes a codec.

The Windows host enumerates registered NV12 Media Foundation transforms, including NVIDIA, Intel and AMD implementations when the driver exposes them. A listed transform is unverified until opened on the selected adapter. There is no direct vendor SDK path. HEVC still requires the existing hardware check. H.264 retains its Windows software fallback. VP9 and AV1 use libvpx and libaom respectively when the optional static libraries are enabled and hardware is unavailable. Software encoding consumes host CPU. Its budget is up to 1280 × 720 (rotated for portrait), 30 fps and 4 Mbps, or 6 Mbps with Sharp text. Data Saver and bandwidth estimates can reduce this further.

## Reading the diagnostics

After motion settles, the Windows host can send a frame every 250 ms. Compare fps and Mbps while continuously scrolling the same page. On H.265, Auto uses the fastest supported cadence that preserves the picture available at 30 fps under the effective HEVC level. Sharp text requests 30 fps. Smooth keeps the requested cadence and may scale down. The panel shows both the requested rate and encoder cap. For example, level-id 93 at 60 fps can reduce a 1080p desktop to 960 × 540. Level-id 120 can fit 1080p at 30 fps and 123 can fit it at 60 fps.

The general codec rows are predictions for the displayed test size and frame rate. With H.265 selected, the separate HEVC level-id rows show each level-specific query. Switching to Sharp text refreshes these predictions at 30 fps and renegotiates if the verified level changes. A “smooth no” prediction at 1920 × 1080 can coexist with zero dropped frames at 1312 × 738. For native 1080p30, look for level-id 120 with supported and smooth both yes, then confirm the actual encoder and receiver dimensions.

A receiver may retain cumulative counters across switches. Check the dropped-frame increment between samples and compare the RTP dimensions, video element and encoder input in `?debug=1`. Save decoded frame uses the video element dimensions. A mismatch alone cannot establish the amount of detail in the picture.

## Build

Windows CI provisions the libraries with vcpkg and runs a synthetic encode/decode test. To reproduce the full build with classic vcpkg on Windows x64, run these commands in PowerShell from the repository root.

```powershell
vcpkg install libvpx:x64-windows-static aom:x64-windows-static
$env:TAILREMOTE_CODEC_ROOT = Join-Path $env:VCPKG_ROOT 'installed\x64-windows-static'
.\windows\build.ps1 -Architecture x64 -UnitTests
$env:TAILREMOTE_ALLOW_OVER_500KB = '1'
.\windows\release.ps1 -Architecture x64 -SkipBuild
```

Set VCPKG_ROOT to your vcpkg checkout first. The static encoders exceed the original 500 KB setup budget. The build appends their vcpkg copyright files to THIRD_PARTY_LICENSES.md for distribution. Without TAILREMOTE_CODEC_ROOT the build uses Windows transforms only and advertises VP9 or AV1 only when a corresponding hardware MFT is enumerated.

## Wire format and verification

VP9 uses profile 0 and the RFC 9628 non-flexible payload descriptor with a 15-bit picture ID. AV1 uses Main profile and low-overhead OBUs per the AOMedia RTP payload specification. Each packet carries one OBU element, with the size field removed, fragment flags Z/Y, W=1, N on a new sequence header and the marker on the final fragment of a temporal unit. The sender uses one spatial and temporal layer, 8-bit 4:2:0. It does not negotiate a dependency descriptor or implement scalable forwarding. The existing TWCC and playout-delay extensions keep their negotiated IDs. Retransmission checks the original payload type before using the current RTX mapping.

On the iPhone open the viewer with `?debug=1`. Try each enabled codec at the same resolution and Video quality, first on LAN and then on Tailscale. Compare text at 1:1 and save a decoded frame. Record the actual codec, encoder kind, dimensions, fps, Mbps, QP, loss, RTT, decoder implementation and power efficiency. QP scales differ across codecs. Include the host `[video]` line with `processCPU%=` (capture process share of total logical CPU capacity) and Task Manager's GPU Video Encode utilization. Check keyboard, pointer and audio after repeated switches and report any fallback message. Real GPU encoding and iPhone decoding require device testing.
