# Diagnosing soft video on iPhone

Open the viewer with `?debug=1` (use `&debug=1` if there is already a query). Use a static 1920×1080 test desktop with non-sensitive text. Save a host screenshot. Keep screen contents and orientation constant across runs.

1. In **Stream**, leave Data Saver off. In **Advanced**, select H.265. Under **Video quality**, select Auto. Wait for the connection to settle, scroll briefly, then stop.
2. Capture the overlay during motion and after 10 seconds at rest. Tap **Save decoded frame** to download a PNG of the video without controls. It stays on the device. The PNG can contain sensitive information.
3. Tap **Stream → 1:1 pixel** and pan to the same text. Compare the PNG and host screenshot at native size. Try **Request keyframe** and record any improvement. Return to fit from Stream. Pinching exits 1:1.
4. Repeat with Sharp text, then H.264 with Auto and Sharp text. Changing the codec reconnects. Quality changes use the live stream endpoint. For each run include device, iOS version, LAN or Tailscale, codec and level, inbound dimensions, FPS, Mbps, average QP, keyframes, freezes, loss, jitter, RTT, decoder and power flag, CSS size, DPR, zoom, device pixels per source pixel and the complete `[video]` line. Do not share connection URLs.

## Interpreting the numbers

- A smaller encoder input than capture indicates host scaling. Windows uses per-monitor DPI awareness, physical desktop bounds, negotiated level and FPS limits. For example, HEVC level 120 can carry 1080p30 but cannot carry 1080p60. The GPU shader uses linear sampling. The existing conversion and MF metadata use limited-range BT.709, NV12, 4:2:0.
- If the full-size PNG looks sharp but portrait fit looks soft, compare device pixels per source pixel with 1. A 430 CSS-pixel viewer at DPR 3 displays a 1920-pixel image at about 0.67 device pixels per source pixel.
- QP is cumulative qpSum / framesDecoded. Compare it within the same codec and scene. Missing browser fields appear as a dash. Receiver Mbps and loss use interval deltas. Keyframes, freezes and decoded frame counts are cumulative.
- Windows emits a `[video]` line to OutputDebugString about once a second while encoding in debug mode. The viewer mirrors it via session stats. All host rates are bits/s. Out counts encoded payload bytes before transport overhead. Target is the session target. Mean and peak are MF requests and can differ during static refinement. A question mark means the encoder did not confirm that request. Driver acceptance does not guarantee exact output. GOP is in encoded frames, so a static desktop can take longer than four seconds between periodic keyframes.

## Quality policies

Auto keeps the normal display FPS and balanced MF request. Sharp text uses 30 FPS to allow more pixels and bits per frame, requests a quality bias and removes the NVIDIA QP 20 floor. Smooth keeps the highest supported display FPS and requests a speed bias. These are native sender policies. TailRTC accepts encoded packets and has no browser sender track or setParameters API. A driver may ignore optional controls. No universal maximum QP is imposed without measurements.

The session ceiling is 50 Mbps, or 3 Mbps with Data Saver. Selecting a quality preset exits Data Saver. Sharp text retains a 60 FPS startup bit budget on direct links. TailRTC continues to adjust the target based on feedback, including delay, loss and RTT, down to 300 kbps. It already starts up to 18 Mbps with low initial RTT. No fixed LAN floor is forced on VPN connections.
