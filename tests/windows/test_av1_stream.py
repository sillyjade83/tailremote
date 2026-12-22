"""Exercise the packaged viewer, loopback Windows host, encoder and Chrome decoder."""
import argparse
import contextlib
import ctypes
import os
import struct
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
const originalFetch = window.fetch;
window.fetch = async (url, opts) => {
  const response = await originalFetch(url, opts);
  if (url === '/api/offer' && response.ok) {
    const offer = JSON.parse(opts.body);
    const answer = await response.clone().json();
    window.offerRate = offer.fps;
    const path = '/api/sessions/' + encodeURIComponent(answer.sessionID);
    window.hostStats = () => fetch(path + '/stats').then(r => r.json());
    window.updateRate = (fps, endpoint = 'stream') => fetch(path + '/' + endpoint, {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({fps, displayId: offer.displayID}),
    }).then(r => r.status);
  }
  return response;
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
    received: video?.framesReceived,
    dropped: video?.framesDropped,
  };
};
"""


@contextlib.contextmanager
def hosted_desktop():
    """Only switch modes on a disposable GitHub-hosted runner."""
    if os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted':
        yield
        return
    user = ctypes.windll.user32
    # DEVMODEW with only DM_PELSWIDTH and DM_PELSHEIGHT specified.
    mode = ctypes.create_string_buffer(220)
    struct.pack_into('<H', mode, 68, len(mode))
    struct.pack_into('<I', mode, 72, 0x00180000)
    struct.pack_into('<II', mode, 172, 1440, 900)
    # Request a real 60 Hz mode first. Virtual drivers can ignore frequency
    # or expose only 64 Hz. Use the host's reported refresh in all results.
    struct.pack_into('<I', mode, 72, 0x00580000)
    struct.pack_into('<I', mode, 184, 60)
    changed = user.ChangeDisplaySettingsW(mode, 0) == 0
    if not changed:
        struct.pack_into('<I', mode, 72, 0x00180000)
        changed = user.ChangeDisplaySettingsW(mode, 0) == 0
    try:
        yield
    finally:
        if changed:
            user.ChangeDisplaySettingsW(None, 0)


def animate():
    # Deterministic 6-second, 360-frame scrolling desktop clip. Present by
    # timestamp so a late paint skips a frame instead of slowing the source.
    from ctypes import wintypes as wt
    user, gdi = ctypes.windll.user32, ctypes.windll.gdi32
    user.SetProcessDPIAware()
    user.CreateWindowExW.restype = wt.HWND
    user.GetDC.restype = gdi.CreateCompatibleDC.restype = wt.HDC
    gdi.CreateCompatibleBitmap.restype = gdi.GetStockObject.restype = wt.HANDLE
    width, height = user.GetSystemMetrics(0), user.GetSystemMetrics(1)
    window = wt.HWND(user.CreateWindowExW(8, 'STATIC', '', 0x90000006, 0, 0, width, height,
                                         None, None, None, None))
    if not window:
        raise RuntimeError('Cannot animate the desktop')
    out = wt.HDC(user.GetDC(window))
    src = wt.HDC(gdi.CreateCompatibleDC(out))
    bitmap = wt.HANDLE(gdi.CreateCompatibleBitmap(out, width, height + 720))
    if not bitmap or not gdi.SelectObject(src, bitmap):
        raise RuntimeError('Cannot create clip')
    gdi.SelectObject(src, wt.HANDLE(gdi.GetStockObject(17)))  # DEFAULT_GUI_FONT
    gdi.SetBkMode(src, 1)
    gdi.PatBlt(src, 0, 0, width, height + 720, 0x00FF0062)
    for row in range((height + 720) // 20):
        gdi.SetTextColor(src, [0x242424, 0x803500, 0x003080][row % 3])
        for x in range(10, width, 235):
            text = f'{row % 36:02}   TailRemote  1440 x 900   [{x}]'
            gdi.TextOutW(src, x, row * 20, text, len(text))
        # Chart blocks mixed with small type.
        gdi.PatBlt(src, width // 2, row * 20, 40 + (row % 36) * 7, 17, 0x00000042)
    msg = wt.MSG()
    print('ready', flush=True)
    start, previous = time.perf_counter(), -1
    while True:
        while user.PeekMessageW(ctypes.byref(msg), None, 0, 0, 1):
            user.DispatchMessageW(ctypes.byref(msg))
        frame = int((time.perf_counter() - start) * 60)
        if frame > previous:
            if not gdi.BitBlt(out, 0, 0, width, height, src, 0, (frame % 360) * 2, 0x00CC0020):
                raise RuntimeError('Clip blit failed')
            gdi.GdiFlush()
            previous = frame
        time.sleep(0.001)


def process_seconds(server):
    times = [ctypes.c_ulonglong() for _ in range(4)]
    if not ctypes.windll.kernel32.GetProcessTimes(ctypes.c_void_p(int(server._handle)),
                                                 *(ctypes.byref(x) for x in times)):
        raise ctypes.WinError()
    return (times[2].value + times[3].value) / 1e7


def rate_checks(js, server, source):
    def wait_video(rate):
        for _ in range(80):
            time.sleep(0.2)
            if js("window.offerRate") != rate:
                continue
            stats = js('sampleVideo()')
            if stats.get('codec') == 'video/AV1' and stats['decoded'] >= 4:
                return
        raise RuntimeError(f'AV1 playback did not start at requested {rate}')

    if not js("av1Fps.value === '30' && [...av1Fps.options].map(o=>o.value).join() === '15,30,45,60,75,100'"):
        raise RuntimeError('Wrong AV1 defaults')
    if js("updateRate(90)") != 400:
        raise RuntimeError('AV1 incorrectly accepted H264-only rate')
    for rate in (15, 45, 75, 100, 60, 30):
        if js(f'updateRate({rate})') != 200:
            raise RuntimeError(f'Live stream rejected {rate}')
        time.sleep(0.3)
        record = js('hostStats()')
        if record.get('requestedFps') != rate or not (0 < record['captureFps'] <= rate):
            raise RuntimeError(f'Incorrect live rate for {rate}')
    # Exercise the display switch route, including validation against the negotiated codec.
    if js("updateRate(90, 'display')") != 400 or js("updateRate(45, 'display')") != 200:
        raise RuntimeError('Display switch rate validation failed')
    if js('hostStats()')['requestedFps'] != 45:
        raise RuntimeError('Lost AV1 rate during display switch')
    motion = subprocess.Popen([sys.executable, __file__, '--animate'], stdout=subprocess.PIPE, text=True)
    try:
        moving = motion.stdout.readline().strip() == 'ready'
        for rate in (60, 30, 75, 100):
            # Simulate only the negative capability result seen on iPhone.
            # Keep Chrome's native SDP, real Windows host and decoder intact.
            if rate == 60:
                js("""const caps = navigator.mediaCapabilities;
                    const original = caps.decodingInfo.bind(caps);
                    caps.decodingInfo = q => q.video?.contentType.startsWith('video/AV1')
                      ? Promise.resolve({supported:false}) : original(q)""")
            js(f"""if (!panel.open) qualityButton.click();
                window.offerRate = 0;
                av1Fps.value = '{rate}'; av1Fps.dispatchEvent(new Event('change'))""")
            wait_video(rate)
            if rate == 60:
                js('delete navigator.mediaCapabilities.decodingInfo')
            time.sleep(0.7)
            record = js('hostStats()')
            applied = record['captureFps']
            if record.get('requestedFps') != rate or not 0 < applied <= rate or record['av1LevelIdx'] != 12:
                raise RuntimeError(f'Unexpected applied AV1 rate {rate} -> {applied}')
            js("qualityButton.click(); av1RateReport.closest('details').open = true")
            before = js('sampleVideo()')
            start, cpu = time.monotonic(), process_seconds(server)
            time.sleep(15 if rate == 60 else 4)
            after = js('sampleVideo()')
            elapsed = time.monotonic() - start
            end = js('hostStats()')
            encoded = 1000 * (end['framesEncoded'] - record['framesEncoded']) / (end['sampleMs'] - record['sampleMs'])
            trace = js("av1RateReport.textContent")
            if rate == 60 and ('unsupported (advisory)' not in trace or
                               (record['av1DisplayHz'] >= 60 and record['av1PixelBudgetFps'] >= 60 and applied != 60)):
                raise RuntimeError(f'AV1 probe incorrectly affected playback {trace!r}')
            if (f'{rate} → {rate} → {applied} fps' not in trace or
                    not re.search(r'Encoded [0-9.]+ · decoded [0-9.]+ fps', trace)):
                raise RuntimeError(f'Incorrect AV1 diagnostic readout {trace!r}')
            load = 100 * (process_seconds(server) - cpu) / elapsed / (os.cpu_count() or 1)
            decoded = (after['decoded'] - before['decoded']) / elapsed
            received = (after['received'] - before['received']) / elapsed
            drops = after['dropped'] - before['dropped']
            if after.get('codec') != 'video/AV1' or decoded <= 0 or encoded <= 0:
                raise RuntimeError(f'AV1 stalled at requested {rate}')
            if rate in (30, 60):
                line = end.get('videoDebug', '')
                if 'ms p50/p95' not in line or 'libaom=' not in line or not moving or motion.poll() is not None:
                    raise RuntimeError(f'Missing AV1 timing sample or clip {line!r}')
                if source == (1440, 900) and 'threads=4 ' in line:
                    expected = 'rowMT=0' if applied > 30 else 'rowMT=1'
                    if expected not in line or 'tiles=2x2' not in line or 'speed=10' not in line:
                        raise RuntimeError(f'Unexpected AV1 tuning {line!r}')
                print(f'AV1 sample @{rate} {line}')
            print(f'AV1 sample {source[0]}x{source[1]} moving={moving and motion.poll() is None} '
                  f'requested={rate} sent={js("window.offerRate")} applied={applied} '
                  f'encoded/s={encoded:.1f} received/s={received:.1f} decoded/s={decoded:.1f} '
                  f'Hz={end["av1DisplayHz"]} budget={end["av1PixelBudgetFps"]} '
                  f'dropped={drops} hostCPU={load:.1f}% duration={elapsed:.2f}s')
    finally:
        if motion.poll() is None:
            motion.terminate()
        motion.wait(timeout=5)
    # Reload from saved per-display preferences. Check a fresh initial offer.
    # Selecting /display/<id> replaces the initial URL and drops its query.
    # Restore the diagnostic flag for the compatibility assertion after reload.
    js("""window.offerRate = 0;
          history.replaceState(null, '', location.pathname + '?debug=1');
          setTimeout(() => location.reload(), 0)""")
    time.sleep(1)
    wait_video(100)
    if not js("!!document.getElementById('videoDebug')"):
        raise RuntimeError('Video diagnostics missing after reload')
    if not js("qualityButton.click(); av1Fps.value === '100'"):
        raise RuntimeError('Lost AV1 preference after reload')
    js("document.querySelector('details .readings').closest('details').open = true")


def probe(cdp, origin, server):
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
            if js('updateRate(45)') != 400:
                raise RuntimeError('H264 accepted an AV1-only rate')
            js("document.getElementById('qualityButton').click()")
            if js("!!document.getElementById('av1RateReport')") or 'av1PixelBudgetFps' in js('hostStats()'):
                raise RuntimeError('H264 received AV1 diagnostics')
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
    rate_checks(js, server, source)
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
        return probe(client, f'http://127.0.0.1:{port}', server)


if __name__ == '__main__':
    if sys.argv[1:] == ['--animate']:
        animate()
    parser = argparse.ArgumentParser()
    parser.add_argument('--host', type=Path, required=True)
    with hosted_desktop():
        print(check(parser.parse_args().host.resolve()))
