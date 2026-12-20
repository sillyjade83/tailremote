"""Exercise the packaged viewer, loopback Windows host, encoder and Chrome decoder."""
import argparse
import contextlib
import queue
import re
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from e2e.smoke.cdp import CDPClient
from e2e.smoke.web_harness import find_chrome, launch_chrome


# Observe the actual viewer. Do not intercept signaling or fake decoder reports.
WATCH = """
window.RTCPeerConnection = class extends RTCPeerConnection {
  constructor(...args) { super(...args); window.peer = this; }
  createDataChannel(label, options) {
    const channel = super.createDataChannel(label, options);
    if (label === 'input') this.control = channel;
    return channel;
  }
};
window.sampleVideo = async () => {
  const pc = window.peer;
  if (!pc) return {};
  const report = await pc.getStats();
  const video = [...report.values()].find(r => r.type === 'inbound-rtp' && r.kind === 'video');
  return {
    state: pc.connectionState,
    answer: !!pc.remoteDescription,
    codec: report.get(video?.codecId)?.mimeType,
    packets: video?.packetsReceived || 0,
    decoded: video?.framesDecoded || 0,
  };
};
"""


def probe(cdp, origin):
    target = cdp.call('Target.createTarget', {'url': 'about:blank'})['targetId']
    sid = cdp.call('Target.attachToTarget', {'targetId': target, 'flatten': True})['sessionId']
    cdp.call('Page.enable', session_id=sid)
    cdp.call('Page.addScriptToEvaluateOnNewDocument', {'source': WATCH}, session_id=sid)
    cdp.call('Page.navigate', {'url': origin + '/?debug=1'}, session_id=sid)

    def js(expr):
        return cdp.evaluate(expr, sid, user_gesture=True)

    for _ in range(100):
        time.sleep(0.1)
        if js('!!window.sampleVideo && document.readyState === "complete"'):
            break
    if not js('fetch("/api/status").then(r => r.json()).then(s => s.displays.length)'):
        return 'NOT VERIFIED - Windows runner has no display'

    for codec in ('H264', 'AV1'):
        if codec == 'AV1':
            js("document.getElementById('qualityButton').click()")
            if js("document.getElementById('videoCodec').options[1].disabled"):
                raise RuntimeError('AV1 disabled on Windows Chrome')
            js("""const select = document.getElementById('videoCodec');
                select.value = 'AV1'; select.dispatchEvent(new Event('change'))""")
        for _ in range(80):
            time.sleep(0.25)
            stats = js('window.sampleVideo()')
            if stats.get('codec') == 'video/' + codec and stats.get('decoded', 0) >= 3:
                break
        else:
            raise RuntimeError(f'{codec} playback failed {stats}')
    if not js("peer.remoteDescription.sdp.includes('level-idx=12')"):
        raise RuntimeError('Windows Chrome did not negotiate AV1 Level 5.0')
    initial_size = js("[document.getElementById('screen').videoWidth, document.getElementById('screen').videoHeight]")
    # Compare the actual captured source with the encoded and decoded sizes.
    # The hosted desktop is normally 800×600. Larger displays can hit 4K limits.
    js("document.getElementById('qualityButton').click()")
    js("document.querySelector('details .readings').closest('details').open = true")
    for _ in range(40):
        time.sleep(0.15)
        line = js("document.querySelector('details .readings dd')?.textContent || ''")
        if 'L5.0 normal' in line and 'source ' in line:
            break
    else:
        raise RuntimeError(f'Missing host AV1 capture diagnostics {line}')
    source, encoded = [tuple(map(int, pair)) for pair in re.findall(r'(\d+) × (\d+)', line)]
    if list(encoded) != initial_size:
        raise RuntimeError(f'AV1 encoder and decoder sizes differ {encoded} vs {initial_size}')
    if max(source) <= 3840 and source[0] * source[1] <= 3840 * 2160:
        if encoded != tuple(side & ~1 for side in source):
            raise RuntimeError(f'AV1 scaled host display {source} to {encoded}')
    # Exercise the same in-place recovery request a stalled receiver sends.
    decoded = js('window.sampleVideo()')['decoded']
    for _ in range(40):
        if js("peer.control?.readyState === 'open'"):
            break
        time.sleep(0.1)
    js("window.initialPeer = peer; peer.control.send('av1-compatibility')")
    for _ in range(60):
        time.sleep(0.25)
        stats = js('window.sampleVideo()')
        if (stats.get('decoded', 0) >= decoded + 3 and stats.get('codec') == 'video/AV1'
                and js("peer === initialPeer && peer.control.readyState === 'open' && "
                       "document.querySelector('#videoDebug')?.textContent.includes('mode=compat')")):
            return f'PASS - H264 to AV1 Level 5.0 source={source} decoded={initial_size} and in-place compatibility stream {stats}'
    raise RuntimeError(f'AV1 compatibility stream failed {stats}')


def check(host):
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp, contextlib.ExitStack() as stack:
        root = Path(tmp)
        profile = root / 'chrome'
        profile.mkdir()
        files = root / 'files'
        files.mkdir()
        server = stack.enter_context(subprocess.Popen(
            [str(host), str(host.parent / 'Web'), str(files)], stdin=subprocess.PIPE,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True))

        def stop():
            try:
                server.communicate('stop\n', timeout=10)
            except (OSError, subprocess.TimeoutExpired):
                server.kill()

        stack.callback(stop)
        ready = queue.Queue()
        threading.Thread(target=lambda: ready.put(server.stdout.readline()), daemon=True).start()
        port = int(ready.get(timeout=20).strip())
        chrome, url = launch_chrome(find_chrome(), profile)
        stack.enter_context(chrome)
        stack.callback(chrome.terminate)
        client = CDPClient(url, timeout=15, handshake_timeout=15)
        stack.callback(client.close)
        return probe(client, f'http://127.0.0.1:{port}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--host', type=Path, required=True)
    print(check(parser.parse_args().host.resolve()))
