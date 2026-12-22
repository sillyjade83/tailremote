"""CDP regression for cross-channel replacement, viewer refresh and worker retirement."""
import http.server
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

from e2e.smoke.cdp import CDPClient
from e2e.smoke.web_harness import MOCK_STATUS, SmokeHTTPHandler, find_chrome, launch_chrome

ROOT = Path(__file__).resolve().parents[1]


def main():
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        for version in ('2.0.0', '2.1.0', '2.2.0'):
            directory = root / version
            shutil.copytree(ROOT / 'web', directory)
            stamp = ROOT / 'scripts/stamp-web.py'
            subprocess.run([sys.executable, stamp, directory, version], check=True)
            subprocess.run([sys.executable, ROOT / 'scripts/minify-web.py', directory], check=True)
            with (directory / 'app.js').open('a') as f:
                f.write(f'\nwindow.loadedBuild = "{version}";\n')
        legacy = root / 'upstream'
        legacy.mkdir()
        (legacy / 'index.html').write_text('<script>window.loadedBuild="upstream mouse dock"</script>')
        serving = '2.0.0'
        stale_worker = False
        stale_entry = False
        installs = []
        reports = []
        loads = []

        class Handler(SmokeHTTPHandler):
            status_state = dict(
                MOCK_STATUS,
                displays=[dict(id='d', name='Desktop', width=1920, height=1080, primary=True)],
                codecs=['H264'],
                update=dict(state='available', current='2.0.0', available='2.1.0'),
            )

            def __init__(self, *args):
                super().__init__(*args, directory=str(root / serving))

            def end_headers(self):
                self.send_header('Cache-Control', 'no-store')
                super().end_headers()

            def do_GET(self):
                if stale_worker and self.path in ('/sw.js', '/service-worker.js'):
                    body = b"""
                    self.addEventListener('install', e => e.waitUntil((async () => {
                      const c = await caches.open('tailremote-v1');
                      await c.put('/', new Response('<title>Stale viewer</title>', {headers:{'Content-Type':'text/html'}}));
                      await self.skipWaiting();
                    })()));
                    self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
                    self.addEventListener('fetch', e => {
                      if (e.request.mode === 'navigate') e.respondWith(caches.match('/'));
                    });
                    """
                    self.send_response(200)
                    self.send_header('Content-Type', 'text/javascript')
                    self.end_headers()
                    self.wfile.write(body)
                    return
                if stale_entry and self.path.startswith('/app.js'):
                    self.directory = str(root / '2.0.0')
                if self.path.startswith('/version.json'):
                    reports.append(self.headers.get('X-TailRemote-Viewer'))
                if self.headers.get('Sec-Fetch-Mode') == 'navigate' and self.path.split('?')[0] in ('/', '/display/d'):
                    loads.append(serving)
                super().do_GET()

            def do_POST(self):
                nonlocal serving
                if self.path == '/api/update/install':
                    installs.append(serving)
                    serving = 'upstream'
                    self.status_state['update'] = dict(current='2.1.0', state='idle')
                    self._send_json(dict(update=dict(state='installing', available='2.1.0')))
                    return
                super().do_POST()

        server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        profile = root / 'chrome'
        profile.mkdir()
        proc, url = launch_chrome(find_chrome(), profile)
        try:
            cdp = CDPClient(url, timeout=15, handshake_timeout=15)
            target = cdp.call('Target.createTarget', {'url': 'about:blank'})['targetId']
            sid = cdp.call('Target.attachToTarget', {'targetId': target, 'flatten': True})['sessionId']

            cdp.call('Emulation.setDeviceMetricsOverride', {
                'width': 390, 'height': 844, 'deviceScaleFactor': 2, 'mobile': True,
            }, session_id=sid)
            cdp.call('Emulation.setTouchEmulationEnabled', {'enabled': True, 'maxTouchPoints': 5}, session_id=sid)

            def js(expr):
                return cdp.evaluate(expr, sid, user_gesture=True)

            def wait(expr):
                for _ in range(120):
                    if js(expr):
                        return
                    time.sleep(.05)
                raise AssertionError(f'{expr} timed out, loads {loads}, install POSTs {installs}')

            cdp.call('Page.navigate', {'url': f'http://127.0.0.1:{server.server_port}/'}, session_id=sid)
            wait('window.loadedBuild === "2.0.0"')
            wait("location.pathname === '/display/d'")
            serving = '2.1.0'
            Handler.status_state['update']['current'] = serving
            js("window.dispatchEvent(new Event('focus'))")
            wait("document.querySelector('#viewerUpdate')?.open")
            js("document.querySelector('.updatePrimary').click()")
            wait('window.loadedBuild && window.loadedBuild !== "2.0.0"')
            loaded = js('window.loadedBuild')
            assert loaded == serving == '2.1.0' and not installs, (loaded, loads, installs)
            wait("document.querySelector('#viewerVersion')?.textContent.includes('2.1.0')")
            assert any(r and '2.0.0' in r for r in reports), reports
            assert loads == ['2.0.0', '2.1.0'], loads
            assert js("!sessionStorage.getItem('tailremote.pendingViewer') && !location.search")
            wait("document.querySelector('#displayButton')?.textContent.includes('Desktop')")
            js("document.getElementById('qualityButton').click()")
            assert js("document.getElementById('viewerVersion').getClientRects().length > 0")
            js("document.getElementById('panel').close()")
            assert js("document.title.endsWith('TailRemote Touch')")
            assert js("document.querySelector('#viewerBuild').textContent.startsWith('TailRemote Touch ')")
            assert js("document.querySelector('#viewerVersion a').href.startsWith('https://github.com/')")
            print('PASS: upgraded once without replacing the host')

            serving = '2.2.0'
            js("window.dispatchEvent(new Event('focus'))")
            wait("document.querySelector('#viewerUpdate').open")
            serving = '2.0.0'
            js("document.querySelector('.updatePrimary').click()")
            wait("!document.querySelector('#viewerUpdate').open")
            assert js('window.loadedBuild') == '2.1.0'
            assert len(loads) == 2 and not installs
            serving = '2.2.0'
            stale_entry = True
            js("window.dispatchEvent(new Event('focus'))")
            wait("!document.getElementById('updateButton').hidden")
            js("document.getElementById('updateButton').click()")
            wait("document.querySelector('#viewerUpdate').open")
            js("document.querySelector('.updatePrimary').click()")
            wait("!document.querySelector('#viewerUpdate').open")
            assert len(loads) == 2 and not installs
            assert js("!sessionStorage.getItem('tailremote.pendingViewer')")
            stale_entry = False
            serving = '2.1.0'
            js('location.reload()')
            wait("window.loadedBuild === '2.1.0' && !document.querySelector('#viewerUpdate').open")
            print('PASS: refused rollback and stale entry script, reopened on the verified build')

            for path in ('/sw.js', '/service-worker.js'):
                stale_worker = True
                js("caches.open('unrelated')")
                js(f"navigator.serviceWorker.register('{path}').then(() => true)")
                wait('!!navigator.serviceWorker.controller')
                js('location.reload()')
                wait("document.title === 'Stale viewer'")
                assert 'tailremote-v1' in js('caches.keys()')
                navigations = len(loads)
                stale_worker = False
                # Force the browser's scheduled script check without running any new viewer JS.
                js("navigator.serviceWorker.getRegistration().then(r => r.update()); true")
                wait("window.loadedBuild === '2.1.0'")
                wait("navigator.serviceWorker.getRegistrations().then(rs => !rs.length)")
                assert js('caches.keys()') == ['unrelated']
                assert len(loads) == navigations + 1, loads
                assert js('!navigator.serviceWorker.controller')
                print('PASS: retired', path, 'and reloaded the cached client once')

            js("sessionStorage.setItem('tailremote.pendingViewer', '2.2.0+aaaaaaaaaaaaaaaa'); location.reload()")
            wait("document.body?.textContent.includes('Could not verify')")
            assert not js("document.getElementById('viewer')")
            print('PASS: rejected an unexpected build at startup')
        finally:
            proc.terminate()
            proc.wait(timeout=10)
            server.shutdown()
            server.server_close()


if __name__ == '__main__':
    main()
