#!/usr/bin/env python3
"""Headless Chromium runtime smoke test for TailRemote Touch's minified web UI.

Zero third-party Python dependencies. Stages and minifies web/ into a temp
directory using scripts/minify-web.py, serves it on 127.0.0.1:0 with mock
/api/status and /api/config endpoints, launches an isolated headless Chrome
instance via CDP, exercises page boot + UI/keyboard/pointer interactions, and
fails on any app console error, uncaught exception, or HTTP >= 400 response.
"""

from __future__ import annotations

import functools
import http.server
import json
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any

if __package__:
    from .e2e.smoke.cdp import CDPClient
    from .e2e.smoke.web_harness import (
        MOCK_STATUS,
        Diagnostics,
        SmokeHTTPHandler,
        find_chrome,
        launch_chrome,
    )
else:
    from e2e.smoke.cdp import CDPClient
    from e2e.smoke.web_harness import (
        MOCK_STATUS,
        Diagnostics,
        SmokeHTTPHandler,
        find_chrome,
        launch_chrome,
    )


REPO_ROOT = Path(__file__).resolve().parent.parent
WEB_SRC_DIR = REPO_ROOT / "web"
MINIFY_SCRIPT = REPO_ROOT / "scripts" / "minify-web.py"


def main() -> int:
    start = time.monotonic()
    chrome_path = find_chrome()

    with tempfile.TemporaryDirectory(prefix="tailremote-web-smoke-") as td:
        tmp = Path(td)
        web_dir = tmp / "web"
        profile_dir = tmp / "chrome-profile"
        profile_dir.mkdir()

        shutil.copytree(WEB_SRC_DIR, web_dir)
        version = (REPO_ROOT / "VERSION").read_text().strip()
        subprocess.run([sys.executable, REPO_ROOT / "scripts/stamp-web.py", web_dir, version], check=True)
        identity = json.loads((web_dir / "version.json").read_text())
        if identity["version"] != version:
            raise RuntimeError("Viewer endpoint and VERSION disagree")
        subprocess.run([sys.executable, str(MINIFY_SCRIPT), str(web_dir)], check=True)

        if json.loads((web_dir / "version.json").read_text()) != identity:
            raise RuntimeError("Minification changed the stamped version")

        status_state = dict(MOCK_STATUS)
        mode_requests: list[tuple[str, dict[str, Any]]] = []
        offer_requests: list[dict[str, Any]] = []
        win_modes: list[dict[str, int]] = []
        race_hooks: dict[str, Any] = {"lock": threading.Lock(), "stale_held": 0, "stale_sent": 0}
        handler_cls = type(
            "BoundSmokeHTTPHandler",
            (SmokeHTTPHandler,),
            {
                "status_state": status_state,
                "mode_requests": mode_requests,
                "offer_requests": offer_requests,
                "win_modes": win_modes,
                "race_hooks": race_hooks,
            },
        )
        handler = functools.partial(handler_cls, directory=str(web_dir))
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        port = server.server_address[1]
        server_thread = threading.Thread(target=server.serve_forever, daemon=True)
        server_thread.start()

        proc: subprocess.Popen[bytes] | None = None
        cdp: CDPClient | None = None
        try:
            proc, ws_url = launch_chrome(chrome_path, profile_dir)
            cdp = CDPClient(ws_url, timeout=15.0, handshake_timeout=15.0)
            diag = Diagnostics()
            cdp.on_event(diag.handle_event)

            target_id = cdp.call("Target.createTarget", {"url": "about:blank"})["targetId"]
            session_id = cdp.call("Target.attachToTarget", {"targetId": target_id, "flatten": True})["sessionId"]

            cdp.call("Page.enable", session_id=session_id)
            cdp.call("Runtime.enable", session_id=session_id)
            cdp.call("Network.enable", session_id=session_id)

            cdp.call("Page.navigate", {"url": f"http://127.0.0.1:{port}/"}, session_id=session_id)

            # Wait for app.js to boot, fetch /api/status, and render the no-display state
            deadline = time.monotonic() + 10.0
            booted = False
            while time.monotonic() < deadline:
                state = cdp.evaluate(
                    """(() => {
                      const viewer = document.getElementById('viewer');
                      const addBtn = document.getElementById('addVirtualButton');
                      const title = document.getElementById('connectionTitle');
                      return {
                        ready: document.readyState === 'complete',
                        viewerVisible: Boolean(viewer && !viewer.hidden),
                        addBtnVisible: Boolean(addBtn && !addBtn.hidden),
                        titleText: title ? title.textContent.trim() : '',
                      };
                    })()""",
                    session_id,
                )
                if state and state["ready"] and state["viewerVisible"] and state["addBtnVisible"] and state["titleText"]:
                    booted = True
                    break
                time.sleep(0.05)

            if not booted:
                raise RuntimeError("Timed out waiting for minified web app to boot and process /api/status")

            # Exercise toolbar pin toggle and reveal button, plus stage key/pointer/wheel events
            ui_ok = cdp.evaluate(
                """(() => {
                  const pin = document.getElementById('pinBarButton');
                  const beforePin = pin.getAttribute('aria-pressed');
                  pin.click();
                  const afterPin = pin.getAttribute('aria-pressed');
                  pin.click();

                  const reveal = document.getElementById('revealBar');
                  reveal.click();
                  const toolbarVisible = !document.getElementById('toolbar').classList.contains('collapsed');

                  return {
                    pinToggled: beforePin !== afterPin,
                    toolbarVisible,
                  };
                })()""",
                session_id,
            )
            if not ui_ok or not ui_ok.get("pinToggled") or not ui_ok.get("toolbarVisible"):
                raise RuntimeError(f"UI interaction check failed: {ui_ok!r}")

            # Focus stage and exercise keyboard + IME Process/229 key + pointer + wheel handlers
            cdp.evaluate("document.getElementById('stage').focus()", session_id)
            cdp.call("Input.dispatchKeyEvent", {"type": "keyDown", "key": "a", "code": "KeyA", "windowsVirtualKeyCode": 65}, session_id=session_id)
            cdp.call("Input.dispatchKeyEvent", {"type": "keyUp", "key": "a", "code": "KeyA", "windowsVirtualKeyCode": 65}, session_id=session_id)
            ime_prevented = cdp.evaluate(
                """(() => {
                  const stage = document.getElementById('stage');
                  const ev = new KeyboardEvent('keydown', { key: 'Process', code: 'KeyA', keyCode: 229, bubbles: true, cancelable: true });
                  stage.dispatchEvent(ev);
                  const up = new KeyboardEvent('keyup', { key: 'Process', code: 'KeyA', keyCode: 229, bubbles: true, cancelable: true });
                  stage.dispatchEvent(up);
                  return { downPrevented: ev.defaultPrevented, upPrevented: up.defaultPrevented };
                })()""",
                session_id,
            )
            if ime_prevented != {"downPrevented": True, "upPrevented": True}:
                raise RuntimeError(f"Stage IME Process/229 key forwarding check failed: {ime_prevented!r}")
            cdp.call("Input.dispatchKeyEvent", {"type": "keyDown", "key": "Escape", "code": "Escape", "windowsVirtualKeyCode": 27}, session_id=session_id)
            cdp.call("Input.dispatchKeyEvent", {"type": "keyUp", "key": "Escape", "code": "Escape", "windowsVirtualKeyCode": 27}, session_id=session_id)
            cdp.call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": 400, "y": 300}, session_id=session_id)
            cdp.call("Input.dispatchMouseEvent", {"type": "mouseWheel", "x": 400, "y": 300, "deltaX": 0, "deltaY": -60}, session_id=session_id)

            # Regression: corrupted localStorage prefs, update-panel null refresh, and display-gone stale prefs
            cdp.evaluate("localStorage.setItem('tailremote.display.disp-1', '{bad-json')", session_id)
            status_state["displays"] = [
                {
                    "id": "disp-1",
                    "name": "Built-in Display",
                    "width": 1440,
                    "height": 900,
                    "pixelWidth": 2880,
                    "pixelHeight": 1800,
                    "refreshRate": 60,
                    "primary": True,
                    "isVirtual": False,
                    "canRestore": False,
                },
                {
                    "id": "disp-2",
                    "name": "External Display",
                    "width": 1920,
                    "height": 1080,
                    "pixelWidth": 1920,
                    "pixelHeight": 1080,
                    "refreshRate": 60,
                    "primary": False,
                    "isVirtual": False,
                    "canRestore": False,
                },
            ]
            status_state["codecs"] = ["H264"]
            status_state["update"] = {"current": "1.0.0", "available": "1.1.0", "state": "available"}
            cdp.evaluate("document.getElementById('reconnect').click()", session_id)
            deadline = time.monotonic() + 5.0
            while time.monotonic() < deadline:
                if cdp.evaluate("location.pathname === '/display/disp-1'", session_id):
                    break
                time.sleep(0.05)
            else:
                raise RuntimeError("Failed to recover from corrupted localStorage prefs and select display")

            # Regression (#25): switching displays pushes history, but mouse Back/Forward on #stage must NOT navigate
            cdp.evaluate(
                """(() => {
                  window.__popstateCount = 0;
                  window.addEventListener('popstate', () => { window.__popstateCount++; });
                  document.getElementById('displayButton').click();
                  const btn = [...document.querySelectorAll('#panel button')].find((b) => b.textContent.includes('External Display'));
                  if (!btn) throw new Error('External Display button not found');
                  btn.click();
                })()""",
                session_id,
            )
            deadline = time.monotonic() + 5.0
            while time.monotonic() < deadline:
                if cdp.evaluate("location.pathname === '/display/disp-2'", session_id):
                    break
                time.sleep(0.05)
            else:
                raise RuntimeError("Failed to switch to disp-2 via Display panel")

            # Bypass the mock connecting overlay so #stage receives pointer events as in an active session
            cdp.evaluate("document.getElementById('connection').style.display = 'none'", session_id)
            cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": 400, "y": 300, "button": "back", "clickCount": 1}, session_id=session_id)
            cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": 400, "y": 300, "button": "back", "clickCount": 1}, session_id=session_id)
            time.sleep(0.1)
            back_check = cdp.evaluate("(() => { const e = document.elementFromPoint(400, 300); return { path: location.pathname, pops: window.__popstateCount, el: e ? e.id : null }; })()", session_id)
            if back_check["path"] != "/display/disp-2" or back_check["pops"] != 0 or back_check["el"] not in ("stage", "screen"):
                raise RuntimeError(f"Mouse Back button triggered unexpected browser navigation: {back_check!r}")

            # Step back programmatically so a real forward history entry exists, then test Forward button
            cdp.evaluate("history.back()", session_id)
            deadline = time.monotonic() + 5.0
            while time.monotonic() < deadline:
                if cdp.evaluate("location.pathname === '/display/disp-1'", session_id):
                    break
                time.sleep(0.05)
            else:
                raise RuntimeError("Failed to navigate back to /display/disp-1 before testing Forward button")
            cdp.evaluate("window.__popstateCount = 0", session_id)
            cdp.call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": 400, "y": 300, "button": "forward", "clickCount": 1}, session_id=session_id)
            cdp.call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": 400, "y": 300, "button": "forward", "clickCount": 1}, session_id=session_id)
            time.sleep(0.1)
            fwd_check = cdp.evaluate("(() => { const e = document.elementFromPoint(400, 300); const ok = { path: location.pathname, pops: window.__popstateCount, el: e ? e.id : null }; document.getElementById('connection').style.display = ''; return ok; })()", session_id)
            if fwd_check["path"] != "/display/disp-1" or fwd_check["pops"] != 0 or fwd_check["el"] not in ("stage", "screen"):
                raise RuntimeError(f"Mouse Forward button triggered unexpected browser navigation: {fwd_check!r}")

            panel_ok = cdp.evaluate(
                """(() => {
                  const panel = document.getElementById('panel');
                  document.getElementById('qualityButton').click();
                  const qualOpen = panel.open;
                  document.getElementById('updateButton').click();
                  const hostOfferIgnored = document.getElementById('updateButton').hidden &&
                    !document.getElementById('viewerUpdate').open;
                  // Leave Display panel open before display removal to verify reconnect closes it
                  document.getElementById('displayButton').click();
                  const dispOpen = panel.open;
                  return { dispOpen, qualOpen, hostOfferIgnored };
                })()""",
                session_id,
            )
            if not panel_ok or not all(panel_ok.values()):
                raise RuntimeError(f"Panel open regression check failed: {panel_ok!r}")

            # Host drops update and displays while Display panel is open -> reload state via reconnect
            status_state["displays"] = []
            status_state["update"] = None
            cdp.evaluate("document.getElementById('reconnect').click()", session_id)
            deadline = time.monotonic() + 5.0
            while time.monotonic() < deadline:
                if cdp.evaluate(
                    "document.getElementById('connection').classList.contains('failed') && !document.getElementById('reconnect').hidden",
                    session_id,
                ):
                    break
                time.sleep(0.05)
            else:
                raise RuntimeError("Timed out waiting for display-gone state after display removal")

            # Existing Display panel must close on reload, and toolbar buttons must stay blocked with display === null
            stale_ok = cdp.evaluate(
                """(() => {
                  const panel = document.getElementById('panel');
                  const closedOnReload = !panel.open;
                  document.getElementById('displayButton').click();
                  const dispBlocked = !panel.open;
                  document.getElementById('qualityButton').click();
                  const qualBlocked = !panel.open;
                  document.getElementById('sound').click();
                  return { closedOnReload, dispBlocked, qualBlocked };
                })()""",
                session_id,
            )
            if not stale_ok or not all(stale_ok.values()):
                raise RuntimeError(f"Stale display/update regression check failed: {stale_ok!r}")

            # Notch-aware fullscreen Match Screen check (macOS host, Windows host, external 1080p)
            def wait_until(pred, err_msg: Any, timeout: float = 10.0) -> None:
                dl = time.monotonic() + timeout
                while time.monotonic() < dl:
                    if pred():
                        return
                    time.sleep(0.05)
                msg = err_msg() if callable(err_msg) else err_msg
                raise RuntimeError(msg)

            def read_match_state() -> dict[str, Any]:
                return cdp.evaluate(
                    """(() => {
                      const btn = document.querySelector('#panel [data-match]');
                      const dot = document.getElementById('displayMismatchDot');
                      return { label: btn?.textContent?.trim(), disabled: btn?.disabled, dotHidden: dot?.hidden };
                    })()""",
                    session_id,
                )

            def match_diag() -> dict[str, Any]:
                return {
                    "modeRequests": len(mode_requests),
                    "lastRequest": mode_requests[-1] if mode_requests else None,
                    "ui": cdp.evaluate(
                        """(() => {
                          const panel = document.getElementById('panel');
                          const btn = document.querySelector('#panel [data-match]');
                          const fieldset = document.querySelector('#panel fieldset');
                          const dot = document.getElementById('displayMismatchDot');
                          return {
                            path: location.pathname,
                            panelOpen: Boolean(panel?.open),
                            label: btn?.textContent?.trim() ?? null,
                            disabled: btn?.disabled ?? null,
                            hidden: btn?.hidden ?? null,
                            fieldsetDisabled: fieldset?.disabled ?? null,
                            dotHidden: dot?.hidden ?? null,
                          };
                        })()""",
                        session_id,
                    ),
                }

            def load_display_and_open_panel(disp_id: str) -> None:
                expected_name = next(
                    (d["name"] for d in status_state.get("displays") or [] if d.get("id") == disp_id),
                    "",
                )
                cdp.evaluate("document.getElementById('reconnect').click()", session_id)
                wait_until(
                    lambda: cdp.evaluate(
                        f"location.pathname === '/display/{disp_id}' && document.getElementById('displayButton')?.textContent?.trim() === {json.dumps(expected_name)}",
                        session_id,
                    ),
                    lambda: f"Timed out loading {disp_id} for notched fullscreen test: {match_diag()!r}",
                )
                cdp.evaluate("document.getElementById('displayButton').click()", session_id)
                wait_until(
                    lambda: cdp.evaluate(
                        "document.getElementById('panel')?.open === true && Boolean(document.querySelector('#panel [data-match]'))",
                        session_id,
                    ),
                    lambda: f"Timed out opening Display panel for {disp_id}: {match_diag()!r}",
                )

            cdp.evaluate(
                """(() => {
                  window.__trMock = { sw: 1280, sh: 832, dpr: 2, stageW: 1280, stageH: 800, fs: true };
                  Object.defineProperty(window, 'screen', {
                    configurable: true,
                    get: () => ({ width: window.__trMock.sw, height: window.__trMock.sh, availWidth: window.__trMock.sw, availHeight: window.__trMock.sh }),
                  });
                  Object.defineProperty(window, 'devicePixelRatio', {
                    configurable: true,
                    get: () => window.__trMock.dpr,
                  });
                  const viewer = document.getElementById('viewer');
                  const stage = document.getElementById('stage');
                  Object.defineProperty(document, 'fullscreenElement', {
                    configurable: true,
                    get: () => (window.__trMock.fs ? viewer : null),
                  });
                  stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: window.__trMock.stageW, height: window.__trMock.stageH });
                })()""",
                session_id,
            )

            # 1) Notched MacBook fullscreen against macOS host
            status_state["platform"] = "macos"
            status_state["displays"] = [
                {
                    "id": "mac-1",
                    "name": "Mac Display",
                    "width": 1280,
                    "height": 832,
                    "pixelWidth": 2560,
                    "pixelHeight": 1664,
                    "primary": True,
                    "isVirtual": False,
                    "modes": [[1280, 832, 2], [1280, 800, 2], [1920, 1080, 1]],
                }
            ]
            mode_requests.clear()
            load_display_and_open_panel("mac-1")
            mac_before = read_match_state()
            if mac_before != {"label": "Match my screen (1280 × 800)", "disabled": False, "dotHidden": False}:
                raise RuntimeError(f"Notched macOS fullscreen pre-match mismatch: {mac_before!r}")

            cdp.evaluate("document.querySelector('#panel [data-match]').click()", session_id)
            wait_until(
                lambda: len(mode_requests) >= 1 and cdp.evaluate("document.querySelector('#panel [data-match]')?.disabled === true", session_id),
                lambda: f"Timed out waiting for notched macOS Match Screen POST: {match_diag()!r}",
            )
            if mode_requests[-1] != ("/api/displays/mac-1/mode", {"width": 1280, "height": 800, "hiDPI": True}):
                raise RuntimeError(f"Unexpected macOS mode POST payload: {mode_requests[-1]!r}")
            mac_after = read_match_state()
            if mac_after != {"label": "Matched (1280 × 800)", "disabled": True, "dotHidden": True}:
                raise RuntimeError(f"Notched macOS fullscreen post-match mismatch: {mac_after!r}")

            # 2) Notched MacBook fullscreen against Windows host
            status_state["platform"] = "windows"
            win_modes[:] = [{"width": 2560, "height": 1664}, {"width": 2560, "height": 1600}]
            status_state["displays"] = [
                {
                    "id": "win-1",
                    "name": "Win Display",
                    "width": 2560,
                    "height": 1664,
                    "pixelWidth": 2560,
                    "pixelHeight": 1664,
                    "primary": True,
                    "isVirtual": False,
                    "modes": list(win_modes),
                }
            ]
            mode_requests.clear()
            load_display_and_open_panel("win-1")
            win_before = read_match_state()
            if win_before != {"label": "Match my screen (2560 × 1600)", "disabled": False, "dotHidden": False}:
                raise RuntimeError(f"Notched Windows fullscreen pre-match mismatch: {win_before!r}")

            cdp.evaluate("document.querySelector('#panel [data-match]').click()", session_id)
            wait_until(
                lambda: len(mode_requests) >= 1 and cdp.evaluate("document.querySelector('#panel [data-match]')?.disabled === true", session_id),
                lambda: f"Timed out waiting for notched Windows Match Screen POST: {match_diag()!r}",
            )
            win_path, win_body = mode_requests[-1]
            if win_path != "/api/displays/win-1/mode" or win_body.get("width") != 2560 or win_body.get("height") != 1600:
                raise RuntimeError(f"Unexpected Windows mode POST payload: {mode_requests[-1]!r}")
            if not cdp.evaluate("document.getElementById('displayMismatchDot').hidden === true", session_id):
                raise RuntimeError("Windows #displayMismatchDot stayed visible after matching 2560x1600")

            # 3) External 1920x1080 display fullscreen (already matched)
            cdp.evaluate(
                """(() => {
                  window.__trMock = { sw: 1920, sh: 1080, dpr: 1, stageW: 1920, stageH: 1080, fs: true };
                  window.dispatchEvent(new Event('resize'));
                  document.dispatchEvent(new Event('fullscreenchange'));
                })()""",
                session_id,
            )
            status_state["platform"] = "macos"
            status_state["displays"] = [
                {
                    "id": "ext-1",
                    "name": "External 1080p",
                    "width": 1920,
                    "height": 1080,
                    "pixelWidth": 1920,
                    "pixelHeight": 1080,
                    "primary": True,
                    "isVirtual": False,
                    "modes": [[1920, 1080, 1]],
                }
            ]
            load_display_and_open_panel("ext-1")
            ext_state = read_match_state()
            if ext_state != {"label": "Matched (1920 × 1080)", "disabled": True, "dotHidden": True}:
                raise RuntimeError(f"External 1080p fullscreen match check failed: {ext_state!r}")

            # 4) Delayed stale /api/status across panel close + reopen while mode POST is in flight
            cdp.evaluate(
                """(() => {
                  window.__trMock = { sw: 1280, sh: 832, dpr: 2, stageW: 1280, stageH: 800, fs: true };
                  window.dispatchEvent(new Event('resize'));
                  document.dispatchEvent(new Event('fullscreenchange'));
                })()""",
                session_id,
            )
            status_state["platform"] = "macos"
            status_state["displays"] = [
                {
                    "id": "mac-race",
                    "name": "Mac Race Display",
                    "width": 1280,
                    "height": 832,
                    "pixelWidth": 2560,
                    "pixelHeight": 1664,
                    "primary": True,
                    "isVirtual": False,
                    "modes": [[1280, 832, 2], [1280, 800, 2]],
                }
            ]
            mode_requests.clear()
            load_display_and_open_panel("mac-race")
            post_gate = threading.Event()
            post_seen = threading.Event()
            stale_gate = threading.Event()
            race_hooks["mode_post_gate"] = post_gate
            race_hooks["mode_post_seen"] = post_seen
            cdp.evaluate("document.querySelector('#panel [data-match]').click()", session_id)
            if not post_seen.wait(timeout=5.0):
                raise RuntimeError("Timed out waiting for in-flight mode POST in panel-reopen race test")
            with race_hooks["lock"]:
                race_hooks["stale_held"] = 0
                race_hooks["stale_sent"] = 0
            race_hooks["stale_status_gate"] = stale_gate
            cdp.evaluate("document.getElementById('displayButton').click()", session_id)
            cdp.evaluate("document.getElementById('displayButton').click()", session_id)
            wait_until(
                lambda: race_hooks["stale_held"] >= 2,
                lambda: f"Timed out holding reopened panel stale /api/status responses: {race_hooks['stale_held']}",
            )
            post_gate.set()
            wait_until(
                lambda: len(mode_requests) >= 1 and cdp.evaluate("document.querySelector('#panel [data-match]')?.disabled === true && document.getElementById('displayMismatchDot')?.hidden === true", session_id),
                lambda: f"Reopened panel failed to reflect completed mode POST: {match_diag()!r}",
            )
            stale_gate.set()
            wait_until(
                lambda: race_hooks["stale_sent"] >= 2,
                "Timed out releasing held stale /api/status responses",
            )
            cdp.evaluate("fetch('/api/config', { cache: 'no-store' }).then(() => true)", session_id)
            race_hooks.pop("mode_post_gate", None)
            race_hooks.pop("mode_post_seen", None)
            race_hooks.pop("stale_status_gate", None)
            race_after = read_match_state()
            if race_after != {"label": "Matched (1280 × 800)", "disabled": True, "dotHidden": True}:
                raise RuntimeError(f"Stale /api/status overwrote applied mode after panel reopen: {race_after!r}")

            # 5) Regression (#42): connected Windows mode change stays on existing WebRTC session unless reconnectRequired
            cdp.evaluate(
                """(() => {
                  RTCPeerConnection.prototype.setRemoteDescription = () => Promise.resolve();
                  Object.defineProperty(RTCPeerConnection.prototype, 'connectionState', {
                    configurable: true,
                    get() { return 'connected'; },
                  });
                })()""",
                session_id,
            )
            status_state["platform"] = "windows"
            win_modes[:] = [{"width": 2560, "height": 1664}, {"width": 2560, "height": 1600}]
            status_state["displays"] = [
                {
                    "id": "win-seam",
                    "name": "Win Seamless",
                    "width": 2560,
                    "height": 1600,
                    "pixelWidth": 2560,
                    "pixelHeight": 1600,
                    "primary": True,
                    "isVirtual": True,
                    "modes": list(win_modes),
                }
            ]
            offers_before_load = len(offer_requests)
            load_display_and_open_panel("win-seam")
            wait_until(
                lambda: len(offer_requests) > offers_before_load,
                "Timed out waiting for initial connected Windows offer",
            )
            time.sleep(0.1)
            mode_requests.clear()
            offers_connected = len(offer_requests)
            cdp.evaluate(
                """(() => {
                  const sel = document.querySelector('#panel select');
                  if (!sel) throw new Error('Windows resolution <select> not found');
                  sel.value = '2560 × 1664';
                  sel.dispatchEvent(new Event('change'));
                })()""",
                session_id,
            )
            wait_until(
                lambda: len(mode_requests) >= 1,
                "Timed out waiting for seamless Windows mode POST",
            )
            seam_path, seam_body = mode_requests[-1]
            if seam_path != "/api/displays/win-seam/mode" or seam_body.get("sessionID") != "smoke-1" or seam_body.get("height") != 1664:
                raise RuntimeError(f"Unexpected seamless Windows mode POST: {mode_requests[-1]!r}")
            time.sleep(0.15)
            if len(offer_requests) != offers_connected:
                raise RuntimeError(f"Seamless Windows mode change unexpectedly reconnected: {offers_connected} -> {len(offer_requests)}")

            race_hooks["mode_reconnect_required"] = True
            cdp.evaluate(
                """(() => {
                  const sel = document.querySelector('#panel select');
                  if (!sel) throw new Error('Windows resolution <select> not found');
                  sel.value = '2560 × 1600';
                  sel.dispatchEvent(new Event('change'));
                })()""",
                session_id,
            )
            wait_until(
                lambda: len(offer_requests) == offers_connected + 1,
                lambda: f"Expected fallback reconnect when reconnectRequired=true: offers={len(offer_requests)} expected={offers_connected + 1}",
            )
            race_hooks.pop("mode_reconnect_required", None)

            time.sleep(0.15)

            if any("followHostMute" in offer for offer in offer_requests):
                raise RuntimeError("Unexpected audio setting on an older host")
            status_state["supportsFollowHostMute"] = True
            # Boot the same minified client on a phone with a recording input channel.
            cdp.call("Emulation.setDeviceMetricsOverride", {
                "width": 360, "height": 780, "deviceScaleFactor": 1, "mobile": True,
            }, session_id=session_id)
            cdp.call("Emulation.setTouchEmulationEnabled", {"enabled": True, "maxTouchPoints": 5}, session_id=session_id)
            cdp.call("Page.addScriptToEvaluateOnNewDocument", {"source": """
              Object.defineProperty(navigator, 'platform', {value: sessionStorage.getItem('testPlatform') || 'iPhone'});
              // Deny the first preference read. The next reload uses actual storage.
              if (!sessionStorage.getItem('deniedQuickRead')) {
                const read = Storage.prototype.getItem;
                Storage.prototype.getItem = function(key) {
                  if (key === 'tailremote.quickKeyBar') {
                    sessionStorage.setItem('deniedQuickRead', '1');
                    Storage.prototype.getItem = read;
                    throw new Error('storage unavailable');
                  }
                  return read.call(this, key);
                };
              }
              window.framesSent = [];
              const create = RTCPeerConnection.prototype.createDataChannel;
              RTCPeerConnection.prototype.createDataChannel = function(label, options) {
                const dc = create.call(this, label, options);
                if (label !== 'input') return dc;
                Object.defineProperty(dc, 'readyState', {value: 'open'});
                window.dropInput = () => {
                  dc.dispatchEvent(new Event('close'));
                  return this.signalingState === 'closed';
                };
                window.reply = msg => dc.onmessage({ data: JSON.stringify({v: 2, ...msg}) });
                dc.send = data => {
                  if (typeof data !== 'string') {
                    const bytes = new Uint8Array(data);
                    framesSent.push({op: bytes[0], code: new TextDecoder().decode(bytes.slice(4))});
                  } else if (data.startsWith('{')) framesSent.push(JSON.parse(data));
                };
                queueMicrotask(() => dc.onopen());
                return dc;
              };
              RTCPeerConnection.prototype.setRemoteDescription = () => Promise.resolve();
            """}, session_id=session_id)
            if cdp.evaluate("!!document.querySelector('#touchDebug,#viewportDebug,#trackpadDebug,#videoDebug')", session_id):
                raise RuntimeError("Viewer diagnostics enabled by default")
            cdp.evaluate("history.replaceState(null, '', location.pathname + '?touchDebug=1&debug=1')", session_id)
            cdp.call("Page.reload", session_id=session_id)

            def mobile(expr: str) -> Any:
                return cdp.evaluate(expr, session_id)

            def touch(kind: str, *points: tuple[int, int]) -> None:
                cdp.call("Input.dispatchTouchEvent", {
                    "type": "touch" + kind,
                    "touchPoints": [dict(x=x, y=y, id=i) for i, (x, y) in enumerate(points)],
                }, session_id=session_id)

            def center(selector: str):
                return mobile(f"""(() => {{
                  const r = document.querySelector({json.dumps(selector)}).getBoundingClientRect();
                  return [r.x + r.width / 2, r.y + r.height / 2];
                }})()""")

            def tap(selector: str) -> None:
                touch("Start", center(selector))
                touch("End")

            wait_until(lambda: mobile("window.framesSent?.some(m => m.type === 'InputHello')"), "Missing input hello")
            if not mobile("quickHandle.disabled && quickKeys.hidden && quickHandle.getAttribute('aria-label')"):
                raise RuntimeError("Quick keys enabled before capability negotiation")
            mobile("""connection.style.display = 'none';
              const video = document.querySelector('#screen');
              Object.defineProperties(video, {videoWidth:{value:1440}, videoHeight:{value:900}});
              video.dispatchEvent(new Event('resize'));
              reply({type:'InputCapabilities', keys:true, nativeTouch:true, maxContacts:1, text:true, maxBytes:768, epoch:3, touchDebug:true});
            """)
            wait_until(lambda: offer_requests[-1].get("videoDebug") is True, "Missing Windows debug flag")
            if not mobile("!!document.querySelector('#videoDebug button')"):
                raise RuntimeError("Missing decoded frame control")

            def open_alignment():
                return mobile("""displayButton.click();
                    document.querySelector('#panel .verticalAlignment select')?.value""")

            def align(value):
                mobile(f"""{{ const field = document.querySelector('#panel .verticalAlignment select');
                    field.value = '{value}'; field.dispatchEvent(new Event('change')) }}""")

            if open_alignment() != 'center':
                raise RuntimeError("Missing iPhone Display alignment or wrong default")
            stage_bounds = mobile("stage.getBoundingClientRect().toJSON()")
            for choice, ratio in [('top', 0), ('bottom', 1), ('center', 0.5)]:
                align(choice)
                rect = mobile("document.getElementById('screen').getBoundingClientRect().toJSON()")
                gap = stage_bounds['height'] - rect['height']
                if (gap <= 0 or abs(rect['top'] - stage_bounds['top'] - ratio * gap) >= 1 or
                        mobile("stage.getBoundingClientRect().toJSON()") != stage_bounds):
                    raise RuntimeError(f"Incorrect portrait placement or stage moved for {choice}")
            for width, height in [(780, 360), (360, 780)]:
                cdp.call("Emulation.setDeviceMetricsOverride", {
                    "width": width, "height": height, "deviceScaleFactor": 1, "mobile": True,
                }, session_id=session_id)
                wait_until(lambda: mobile("!!document.querySelector('.verticalAlignment select').getClientRects().length")
                           == (height > width), "Display alignment visibility did not follow rotation")
            about = mobile("qualityButton.click(); viewerVersion.hidden ? '' : viewerVersion.textContent")
            if not mobile("videoCodec.value === 'H264' && videoCodec.options[1].disabled"):
                raise RuntimeError("AV1 enabled for an H264-only host")
            if not mobile("touchDeadZone.value === '4'"):
                raise RuntimeError("Unexpected default native touch dead zone")
            mobile("touchDeadZone.value = '5'; touchDeadZone.dispatchEvent(new Event('change'))")
            initial_offers = len(offer_requests)
            if offer_requests[-1].get("followHostMute") is not True or not mobile(
                    "followHostMute.value === 'on' && !followHostMute.disabled"):
                raise RuntimeError("Follow host mute did not default to on")
            mobile("followHostMute.value = 'off'; followHostMute.dispatchEvent(new Event('change'))")
            wait_until(lambda: race_hooks.get("audio_mute") == {"followHostMute": False} and
                       mobile("!followHostMute.disabled && localStorage.getItem('tailremote.followHostMute') === '0'"),
                       "Live audio preference was not acknowledged")
            mobile("""const selector = document.querySelector('option[value="sharp"]').parentElement;
              selector.value = 'sharp'; selector.dispatchEvent(new Event('change'))""")
            wait_until(lambda: race_hooks.get("stream_update", {}).get("videoQuality") == "sharp", "No live quality update")
            if (len(offer_requests) != initial_offers or race_hooks["stream_update"]["fps"] != 30 or
                    race_hooks["stream_update"]["maxBitrateMbps"] != 50):
                raise RuntimeError("Wrong live Sharp text settings")
            mobile("panel.close()")
            if version not in about or identity['build'] not in about:
                raise RuntimeError(f"Viewer build mismatch {about!r}")
            if not mobile("sessionStorage.getItem('deniedQuickRead') && quickKeys.hidden"):
                raise RuntimeError("Storage read failure did not default to collapsed")

            def check_quick_bounds(opened=True):
                wait_until(lambda: mobile("""(() => {
                  const row = quickKeyBar.getBoundingClientRect();
                  const handle = quickHandle.getBoundingClientRect();
                  const toggle = keyboardSwitch.getBoundingClientRect();
                  const bottom = (keyboardDeck.hidden ? viewer.getBoundingClientRect().bottom
                    : keyboardDeck.getBoundingClientRect().top);
                  const clear = toggle.bottom <= handle.top || toggle.right <= handle.left ||
                    toggle.left >= handle.right || toggle.top >= handle.bottom;
                  return quickKeys.hidden === """ + ('false' if opened else 'true') + """ &&
                    Math.abs(row.bottom - bottom) < 1 &&
                    Math.abs(stage.getBoundingClientRect().bottom - (quickKeys.hidden ? bottom : row.top)) < 1 &&
                    handle.width >= 44 && handle.height >= 44 && clear &&
                    (quickKeys.hidden || (toggle.bottom <= row.top && [...quickKeys.children].every(key => {
                      const r = key.getBoundingClientRect();
                      return r.height >= 44 && r.right <= handle.left && r.left >= 0 &&
                        key.getAttribute('aria-label') && key.scrollWidth <= key.clientWidth;
                    })));
                })()"""), "Quick key bar stacking or hit area incorrect")

            check_quick_bounds(False)
            if not mobile("""quickKeys.children.length === 5 && quickKeys.querySelectorAll('svg').length === 3 &&
                [...quickKeys.children].map(k => k.dataset.code).join() === 'ArrowLeft,ArrowRight,Space,PageUp,PageDown' &&
                document.elementFromPoint(100, innerHeight - 25) === stage"""):
                raise RuntimeError("Quick key row or collapsed touch target incorrect")
            tap("#quickHandle")
            check_quick_bounds()
            if not mobile("""quickKeys.children[2].offsetWidth >= 1.9 * quickKeys.children[0].offsetWidth &&
                localStorage.getItem('tailremote.quickKeyBar') === '1'"""):
                raise RuntimeError("Quick key widths or preference incorrect")
            touch("Start", center("#quickKeys button:last-child"))
            if not mobile("quickKeys.lastChild.classList.contains('pressed') && framesSent.at(-1).op === 5"):
                raise RuntimeError("Quick key did not activate on contact")
            mobile("quickHandle.click()")
            touch("End")
            check_quick_bounds(False)
            if not mobile("!quickKeys.querySelector('.pressed') && framesSent.at(-1).op === 6"):
                raise RuntimeError("Quick key survived collapse")
            mobile("""const save = Storage.prototype.setItem;
              Storage.prototype.setItem = () => { throw new Error('storage unavailable') };
              quickHandle.click(); Storage.prototype.setItem = save""")
            check_quick_bounds()
            tap("#quickHandle")
            # Keep the real keyboard and mode controls in the cleanup path.
            if not mobile("""getComputedStyle(trackpadDebug).pointerEvents === 'none' &&
                getComputedStyle(stage).userSelect === 'none' &&
                !stage.dispatchEvent(new MouseEvent('contextmenu', {cancelable:true}))"""):
                raise RuntimeError("Trackpad surface allows selection or context menu")
            for control in ["keyboardSwitch", "mouseButton"]:
                touch("Start", (170, 390))
                wait_until(lambda: mobile("trackpadDebug.textContent.includes('dragging') && stage.classList.contains('trackpad-dragging')"),
                           "Trackpad hold failed")
                touch("Move", (206, 390))
                mobile(control + ".click()")
                touch("End")
                if not mobile("""trackpadDebug.textContent.includes('idle') && !stage.classList.contains('trackpad-dragging') &&
                    framesSent.filter(m => m.op === 2 || m.op === 3).map(m => m.op).join() === '2,3'"""):
                    raise RuntimeError("Trackpad drag survived control change")
                mobile("framesSent.splice(0,framesSent.length,...framesSent.filter(m => !m.op));true")
                if control == "keyboardSwitch":
                    mobile("keyboardSwitch.click()")
            wait_until(lambda: mobile("JSON.parse(localStorage.getItem('tailremote.display.win-seam'))?.touch === 'direct'"),
                       "Touch mode was not saved")
            wait_until(lambda: mobile(f"touchDebug.textContent.includes('{identity['build']}')"), "Missing debug build")
            if not mobile("""framesSent.some(m => m.type === 'InputHello' && m.touchDebug) &&
                [stage,viewer,document.body].every(e => getComputedStyle(e).touchAction === 'none') &&
                getComputedStyle(touchDebug).pointerEvents === 'none' &&
                document.elementFromPoint(170,390) === stage"""):
                raise RuntimeError("Remote surface is intercepted or debug negotiation failed")

            # Hold every response until after lift to simulate a slow return link.
            touch("Start", (170,455))
            for y in range(445, 324, -10):
                touch("Move", (170,y))
            touch("End")
            swipe = mobile("framesSent.filter(m => m.type === 'TouchInput')")
            if (len(swipe) < 6 or swipe[0]['action'] != 'down' or swipe[-1]['action'] != 'up'
                    or any(m['action'] != 'update' for m in swipe[1:-1])
                    or any(m['id'] != swipe[0]['id'] or m['seq'] != i or m['epoch'] != 3 for i,m in enumerate(swipe, 1))
                    or any(a['y'] < b['y'] for a,b in zip(swipe, swipe[1:]))):
                raise RuntimeError("Missing or unordered native swipe")
            mobile("""for (const m of framesSent.filter(m => m.type === 'TouchInput')) {
                reply({type:'TouchResult', id:m.id, seq:m.seq, received:m.seq, accepted:m.seq,
                    active:m.action==='up' ? -1 : m.id, x:680, y:190, win32:0});
              }""")
            wait_until(lambda: mobile(f"touchDebug.textContent.includes('Sent {len(swipe)} · acked {len(swipe)}')"),
                       "Touch acknowledgments were not counted")
            # Exercise TouchEvent through the real protocol on a recording channel.
            # Chromium can filter tiny CDP moves, so supply exact CSS positions.
            mobile("""window.nativeSample = (type, offset, force) => {
              const point = new Touch({identifier: 37, target: stage, clientX: 170 + offset,
                clientY: 390, force, radiusX: 1 + force * 8, radiusY: 3});
              const live = type === 'touchend' ? [] : [point];
              stage.dispatchEvent(new TouchEvent(type, {cancelable:true, touches:live,
                targetTouches:live, changedTouches:[point]}));
            }; nativeSample('touchstart', 0, 0.2); nativeSample('touchmove', 5, 0.95)""")
            wait_until(lambda: mobile("framesSent.some(m => m.type === 'TouchInput' && m.id === 37 && m.action === 'update')"),
                       "Missing native touch heartbeat")
            mobile("nativeSample('touchend', -2, 0)")
            wait_until(lambda: mobile("touchDebug.textContent.includes('Peak 5.0 / 5 CSS px · anchored')"),
                       "Missing native dead zone diagnostic")
            if not mobile("""(() => {
              const stream = framesSent.filter(m => m.type === 'TouchInput' && m.id === 37);
              return stream[0].action === 'down' && stream.at(-1).action === 'up' &&
                stream.every(m => m.x === stream[0].x && m.y === stream[0].y &&
                  !('force' in m || 'pressure' in m || 'radiusX' in m || 'radiusY' in m));
            })()"""):
                raise RuntimeError("A jittering hold moved the wire contact or sent pressure data")
            mobile("framesSent.splice(0,framesSent.length,...framesSent.filter(m => m.type !== 'TouchInput'));true")
            touch("Start", (120, 390))
            touch("Start", (120, 390), (240, 390))
            touch("Move", (60, 390), (300, 390))
            touch("End")
            contacts = mobile("framesSent.filter(m => m.type === 'TouchInput').map(m => m.action)")
            if contacts != ["down", "cancel"] or mobile("framesSent.some(m => [2,3,4].includes(m.op))"):
                raise RuntimeError(f"Native pinch arbitration failed: {contacts!r}")

            if not mobile("keyboardDeck.hidden"):
                raise RuntimeError("The on-screen keyboard must start off")
            tap("#keyboardSwitch")
            wait_until(lambda: mobile("!keyboardDeck.hidden && !physicalKeys.hidden"), "Keyboard did not open")
            touch("Start", (160,375))
            touch("Move", (160,345))
            mobile("keyboardSwitch.click()")
            touch("End")
            if not mobile("keyboardDeck.hidden && framesSent.at(-1).action === 'cancel'"):
                raise RuntimeError("Hiding keyboard did not cancel active touch")
            touch("Start", (160,375))
            mobile("keyboardSwitch.click()")
            touch("End")
            if not mobile("!keyboardDeck.hidden && framesSent.at(-1).action === 'cancel'"):
                raise RuntimeError("Opening keyboard did not cancel active touch")
            tap("#quickHandle")
            check_quick_bounds()
            tap("#physicalKeys [data-code=ShiftLeft]")
            tap("#quickKeys button")
            if not mobile("""framesSent.slice(-4).every((m,i) =>
                m.op === (i < 2 ? 5 : 6) && m.code === (i === 0 || i === 3 ? 'ShiftLeft' : 'ArrowLeft')) &&
                !physicalKeys.querySelector('[data-modifier=one-shot]')"""):
                raise RuntimeError("Shared quick key chord incorrect")
            tap("#quickHandle")
            before_chord = mobile("framesSent.filter(m => m.type === 'TouchInput').length")
            ctrl = '#physicalKeys [data-code="ControlLeft"]'
            mod = '[data-code="ShiftLeft"]'
            shift = center(mod)
            letter = center('[data-code="KeyA"]')
            count = mobile("framesSent.length")
            touch("Start", shift)
            touch("Move", letter)
            touch("End")
            touch("Start", shift)
            touch("Cancel")
            if mobile("framesSent.length") != count or mobile("physicalKeys.querySelector('.pressed, [aria-pressed=true]') !== null"):
                raise RuntimeError("Cancelled or off-key modifier activated")
            tap(ctrl)
            tap('#physicalKeys [data-code="KeyV"]')
            if not mobile("""JSON.stringify(framesSent.slice(-4).map(m => [m.op,m.code]))
                  === JSON.stringify([[5,"ControlLeft"],[5,"KeyV"],[6,"KeyV"],[6,"ControlLeft"]])"""):
                raise RuntimeError("Unexpected one-shot chord order")
            tap(ctrl)
            tap(ctrl)
            tap('#physicalKeys [data-code="KeyC"]')
            if not mobile("physicalKeys.querySelector('[data-code=ControlLeft]').dataset.modifier === 'latched'"):
                raise RuntimeError("Double-tap latch did not survive chord")
            tap(ctrl)
            if not mobile("""JSON.stringify(framesSent.slice(-4).map(m => [m.op,m.code]))
                  === JSON.stringify([[5,"ControlLeft"],[5,"KeyC"],[6,"KeyC"],[6,"ControlLeft"]])"""):
                raise RuntimeError("Unexpected latch or chord order")
            if before_chord != mobile("framesSent.filter(m => m.type === 'TouchInput').length"):
                raise RuntimeError("Keyboard touches leaked to desktop")
            touch("Start", shift)
            if not mobile("physicalKeys.querySelector('[data-code=KeyA]').textContent === 'a'"):
                raise RuntimeError("Modifier activated before lift")
            touch("End")
            if not mobile("""physicalKeys.querySelector('[data-code=KeyA]').textContent === 'A' &&
                physicalKeys.querySelector('[data-code=Digit1]').textContent === '!' &&
                physicalKeys.querySelector('[data-code=IntlBackslash]').hidden &&
                physicalKeys.querySelector('[data-code=ShiftLeft]').matches('[data-modifier=one-shot][aria-pressed=true]')"""):
                raise RuntimeError("One-shot layout or state incorrect")
            once = mobile("physicalKeys.querySelector('[data-code=ShiftLeft]').getAttribute('aria-label')")
            tap('[data-code="KeyA"]')
            if not mobile("""physicalKeys.querySelector('[data-code=KeyA]').textContent === 'a' &&
                !physicalKeys.querySelector('[data-code=IntlBackslash]').hidden &&
                physicalKeys.querySelector('[data-code=ShiftLeft]').matches('[data-modifier=off][aria-pressed=false]')"""):
                raise RuntimeError("Main layout did not revert after release")

            # Switching layers during a press must release before discarding the DOM.
            touch("Start", letter)
            mobile("physicalKeys.querySelector('[data-action=fn]').click()")
            touch("End")
            if not mobile("framesSent.at(-1).op === 6 && framesSent.at(-1).code === 'KeyA'"):
                raise RuntimeError("Layer switch left a key held")
            wait_until(lambda: mobile("!!physicalKeys.querySelector('[data-code=NumpadEnter]')"), "Missing Fn")
            # Relabel while a physical keypad key has capture. The new
            # one-shot must remain armed for a key that starts afterwards.
            number = center('[data-code="Numpad7"]')
            touch("Start", number)
            mobile("physicalKeys.querySelector('[data-code=ShiftRight]').click()")
            if not mobile("physicalKeys.querySelectorAll('[data-code=Home]').length === 2"):
                raise RuntimeError("Right modifier did not activate navigation")
            touch("End")
            if not mobile("""framesSent.at(-1).op === 6 && framesSent.at(-1).code === 'Numpad7' &&
                physicalKeys.querySelector('[data-code=ShiftRight]').dataset.modifier === 'one-shot'"""):
                raise RuntimeError("Relabeling changed the release code")
            tap('[data-action="fn"]')
            if not mobile("physicalKeys.querySelector('[data-code=KeyA]').textContent === 'A'"):
                raise RuntimeError("Fn lost armed layout")
            tap('[data-action="fn"]')
            tap('[data-code="Home"]')
            if not mobile("""physicalKeys.querySelector('[data-code=Numpad7]') &&
                framesSent.at(-2).op === 6 && framesSent.at(-2).code === 'Home' &&
                framesSent.at(-1).op === 6 && framesSent.at(-1).code === 'ShiftRight'"""):
                raise RuntimeError("Keypad did not revert after navigation")
            tap(mod)
            tap(mod)
            tap('[data-action="fn"]')
            if not mobile("""physicalKeys.querySelector('[data-code=ShiftLeft]').matches('[data-modifier=latched][aria-pressed=true]') &&
                physicalKeys.querySelector('[data-code=KeyA]').textContent === 'A'"""):
                raise RuntimeError("Latch lost when returning to main")
            if mobile("physicalKeys.querySelector('[data-code=ShiftLeft]').getAttribute('aria-label')") == once:
                raise RuntimeError("Modifier states have identical accessible names")
            # Either side keeps the shifted legends visible until both are off.
            right = '[data-code="ShiftRight"]'
            tap(right)
            tap(right)
            tap(mod)
            if not mobile("""physicalKeys.querySelector('[data-code=ShiftRight]').dataset.modifier === 'latched' &&
                physicalKeys.querySelector('[data-code=KeyA]').textContent === 'A'"""):
                raise RuntimeError("Releasing one side reset the other")
            tap('[data-action="fn"]')
            if not mobile("""physicalKeys.querySelector('[data-code=Clear] svg') &&
                [...physicalKeys.children].every(key => key.getAttribute('aria-label'))"""):
                raise RuntimeError("Missing shifted keypad icon or accessible name")
            tap('[data-code="Clear"]')
            tap('[data-code="Home"]')
            if not mobile("""framesSent.slice(-4).every((m,i) =>
                m.op === 5 + (i % 2) && m.code === (i < 2 ? 'Clear' : 'Home'))"""):
                raise RuntimeError("Navigation used a physical keypad code")
            tap(right)
            if not mobile("!!physicalKeys.querySelector('[data-code=Numpad5]')"):
                raise RuntimeError("Unshifted keypad did not return")
            tap("#quickHandle")
            for width, height in [(320, 568), (568, 320), (360, 780)]:
                cdp.call("Emulation.setDeviceMetricsOverride", {
                    "width": width, "height": height, "deviceScaleFactor": 1, "mobile": True,
                }, session_id=session_id)
                wait_until(lambda: mobile("""(() => {
                  const deck = keyboardDeck.getBoundingClientRect();
                  const toggle = keyboardSwitch.getBoundingClientRect();
                  return deck.top > 80 && deck.bottom <= innerHeight && toggle.bottom <= deck.top &&
                    toggle.left >= 0 && toggle.right <= innerWidth &&
                    [...physicalKeys.children].every(key => {
                      const r = key.getBoundingClientRect();
                      return r.width >= 22 && r.height >= 32 && r.left >= 0 && r.right <= innerWidth &&
                        r.bottom <= innerHeight && key.title && key.getAttribute('aria-label');
                    });
                })()"""), "Keyboard or toggle out of bounds after rotation")
                check_quick_bounds(height > 320)
                if not mobile("localStorage.getItem('tailremote.quickKeyBar') === '1'"):
                    raise RuntimeError("Rotation overwrote quick key preference")
            # Reduce the usable viewport while a repeatable key is captured.
            touch("Start", center("#quickKeys button:last-child"))
            mobile("""Object.defineProperty(visualViewport, 'height', {configurable:true,value:470});
              visualViewport.dispatchEvent(new Event('resize'))""")
            check_quick_bounds(False)
            if not mobile("quickHandle.disabled && framesSent.at(-1).op === 6 && !quickKeys.querySelector('.pressed')"):
                raise RuntimeError("Automatic collapse left a key down")
            touch("End")
            mobile("delete visualViewport.height; visualViewport.dispatchEvent(new Event('resize'))")
            check_quick_bounds()
            tap('[data-code="NumpadEnter"]')
            if not mobile("framesSent.at(-1).op === 6 && framesSent.at(-1).code === 'NumpadEnter'"):
                raise RuntimeError("Numpad Enter was not a physical key")
            tap('[data-action="compose"]')
            wait_until(lambda: mobile("document.activeElement === localDraft"), "Missing local draft focus")
            # Model keyboard resize and focus scroll separately, as WebKit can
            # deliver the offset change after the size change. No real OS IME here.
            def check_text_bounds(ime_open=False):
                wait_until(lambda: mobile("""(() => {
                  const ime = """ + json.dumps(ime_open) + """;
                  const root = viewer.getBoundingClientRect();
                  const bar = keyboardDeck.getBoundingClientRect();
                  const surface = stage.getBoundingClientRect();
                  const quick = quickKeyBar.getBoundingClientRect();
                  const video = document.getElementById('screen').getBoundingClientRect();
                  const above = video.top - surface.top, below = surface.bottom - video.bottom;
                  return !composer.hidden && viewer.classList.contains('ime-open') === ime &&
                    (ime ? below <= 1 : above > 0 && below > 0 && Math.abs(above - below) < 1) &&
                    viewportDebug.textContent.includes('offsetTop') &&
                    getComputedStyle(viewportDebug).pointerEvents === 'none' &&
                    Math.abs(root.top - visualViewport.offsetTop) < 1 &&
                    Math.abs(root.height - visualViewport.height) < 1 &&
                    Math.abs(bar.bottom - root.bottom) < 1 &&
                    Math.abs(surface.bottom - quick.top) < 1 && Math.abs(quick.bottom - bar.top) < 1;
                })()"""), "Viewport, video, stage and text bar do not meet")

            check_text_bounds()
            mobile("""Object.defineProperties(visualViewport, {
                height:{configurable:true,value:356.5}, offsetTop:{configurable:true,value:0}
              });
              visualViewport.dispatchEvent(new Event('resize'))""")
            check_text_bounds(ime_open=True)
            mobile("""Object.defineProperties(visualViewport, {
                offsetTop:{configurable:true,value:91.5}, pageTop:{configurable:true,value:123}
              });
              visualViewport.dispatchEvent(new Event('scroll'))""")
            check_text_bounds(ime_open=True)
            if not mobile("getComputedStyle(keyboardDeck).paddingBottom === '0px'"):
                raise RuntimeError("Extra bottom padding above the native keyboard")
            # iOS can dismiss the keyboard without blurring the textarea.
            cdp.call("Input.insertText", {"text": "draft"}, session_id=session_id)
            mobile("""delete visualViewport.height; delete visualViewport.offsetTop; delete visualViewport.pageTop;
              visualViewport.dispatchEvent(new Event('resize'))""")
            check_text_bounds()
            if not mobile("document.activeElement === localDraft && localDraft.value === 'draft'"):
                raise RuntimeError("Keyboard dismissal lost focus or changed the draft")
            mobile("""Object.defineProperty(visualViewport, 'height', {configurable:true,value:620});
              visualViewport.dispatchEvent(new Event('resize'))""")
            check_text_bounds(ime_open=True)
            # Let the resize settle. WebKit can then move the viewport after
            # the event's first frame without reporting another resize or focus.
            time.sleep(0.6)
            for event, top in [
                ("localDraft.dispatchEvent(new PointerEvent('pointerup'))", 12.5),
                ("visualViewport.dispatchEvent(new Event('scroll'))", 24),
                ("window.dispatchEvent(new Event('scrollend'))", 39.5),
            ]:
                mobile(f"""{event};
                  new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {{
                    Object.defineProperty(visualViewport, 'offsetTop', {{configurable:true,value:{top}}});
                    resolve();
                  }})))""")
                check_text_bounds(ime_open=True)
            if not mobile("document.activeElement === localDraft && localDraft.value === 'draft'"):
                raise RuntimeError("Keyboard reopening lost focus or changed the draft")
            mobile("localDraft.value = ''; localDraft.dispatchEvent(new Event('input'))")
            mobile("""viewer.dispatchEvent(new PointerEvent('pointerdown'));
              delete visualViewport.height; delete visualViewport.offsetTop; delete visualViewport.pageTop;
              visualViewport.dispatchEvent(new Event('resize'))""")
            check_text_bounds()
            if mobile("document.activeElement === localDraft"):
                raise RuntimeError("Outside press kept draft focus")
            # The previous pinch left horizontal room for panning. Start a
            # two-finger drag in each black area, without touching the video.
            margins = mobile("""(() => {
              const image = document.getElementById('screen').getBoundingClientRect();
              // Stay clear of the floating toolbar at the top of the stage.
              return [Math.round(image.top - 32), Math.round(image.bottom + 32)];
            })()""")
            count_contacts = "framesSent.filter(m => m.type === 'TouchInput').length"
            before = mobile(count_contacts)
            for y, dx in zip(margins, [32, -32]):
                if not mobile(f"[100, 220].every(x => document.elementFromPoint(x, {y}) === stage)"):
                    raise RuntimeError("Black area did not reach the stage")
                left = "document.getElementById('screen').getBoundingClientRect().left"
                start_left = mobile(left)
                touch("Start", (100, y), (220, y))
                touch("Move", (100 + dx, y), (220 + dx, y))
                touch("End")
                if abs(mobile(left) - start_left - dx) >= 1 or mobile(count_contacts) != before:
                    raise RuntimeError("Black area pan failed or sent a native contact")
                check_text_bounds()
            tap("#localDraft")
            wait_until(lambda: mobile("document.activeElement === localDraft"), "Draft did not refocus")
            tap("#draftEnter")
            if not mobile("""framesSent.length >= 2 && framesSent.slice(-2).every((m,i) => m.op === 5+i && m.code === 'Enter')
                && document.activeElement === localDraft"""):
                raise RuntimeError("Empty draft must send one complete remote return")
            cdp.call("Input.imeSetComposition", {"text": "中文", "selectionStart": 2, "selectionEnd": 2}, session_id=session_id)
            mobile("""window.quickTest = { draft: localDraft.value, count: framesSent.length, ends: 0 };
              localDraft.addEventListener('compositionend', () => quickTest.ends++, {once:true})""")
            tap("#quickHandle")
            tap("#quickHandle")
            tap("#quickKeys button")
            if not mobile("""document.activeElement === localDraft && localDraft.value === quickTest.draft &&
                !quickTest.ends && framesSent.length === quickTest.count + 2 &&
                framesSent.slice(-2).every((m,i) => m.op === 5+i)"""):
                raise RuntimeError("Quick key disturbed composition or leaked a pointer event")
            tap("#quickHandle")
            mobile("draftEnter.click()")
            if not mobile("!keyboardStatus.hidden && !framesSent.some(m => m.type === 'TextInput')"):
                raise RuntimeError("IME composition must stay local")
            cdp.call("Input.insertText", {"text": "中文😀"}, session_id=session_id)
            if not mobile("""draftEnter.classList.contains('has-draft') &&
                !draftEnter.disabled && !framesSent.some(m => m.type === 'TextInput')"""):
                raise RuntimeError("IME commit must wait for explicit submission")
            tap('#composer [data-code="Backspace"]')
            if not mobile("""framesSent.at(-1).op === 6 && framesSent.at(-1).code === 'Backspace'
                && localDraft.value === '中文😀'"""):
                raise RuntimeError("Remote deletion changed the draft or missed a release")
            tap("#draftEnter")
            wait_until(lambda: mobile("framesSent.some(m => m.type === 'TextInput')"), "Missing TextInput")
            tap("#draftEnter")
            if not mobile("""framesSent.at(-1).text === '中文😀' && draftEnter.disabled && localDraft.value &&
                framesSent.filter(m => m.type === 'TextInput').length === 1 &&
                framesSent.filter(m => m.code === 'Enter').length === 2"""):
                raise RuntimeError("Expected one pending delivery without a remote return")
            mobile("reply({type:'TextResult',seq:1,ok:true})")
            wait_until(lambda: mobile("!localDraft.value && !draftEnter.classList.contains('has-draft')"),
                       "Draft did not clear after acknowledgment")
            if not mobile("document.activeElement === localDraft"):
                raise RuntimeError("Pending submission or second tap removed draft focus")
            cdp.call("Input.dispatchKeyEvent", {"type": "keyDown", "key": "Enter", "code": "Enter",
                     "text": "\r", "windowsVirtualKeyCode": 13}, session_id=session_id)
            cdp.call("Input.dispatchKeyEvent", {"type": "keyUp", "key": "Enter", "code": "Enter",
                     "windowsVirtualKeyCode": 13}, session_id=session_id)
            if not mobile(r"""localDraft.value === '\n' && framesSent.filter(m => m.type === 'TextInput').length === 1 &&
                              framesSent.filter(m => m.code === 'Enter').length === 2"""):
                raise RuntimeError("Native return must only edit the local draft")
            mobile("localDraft.select()")
            # Some keyboards cancel composition without a final compositionend.
            cdp.call("Input.insertText", {"text": "saved"}, session_id=session_id)
            mobile("""localDraft.dispatchEvent(new CompositionEvent('compositionstart'));
              localDraft.value += 'pending';
              localDraft.dispatchEvent(new InputEvent('beforeinput', {isComposing:true}));
              localDraft.blur()""")
            if not mobile("localDraft.value === 'saved' && framesSent.filter(m => m.type === 'TextInput').length === 1"):
                raise RuntimeError("IME cancellation lost committed text or transmitted a draft")
            tap("#returnToKeys")
            wait_until(lambda: mobile("composer.hidden && !physicalKeys.hidden"), "Return to keys failed")
            tap(mod)
            tap(mod)
            touch("Start", center('[data-code="ArrowUp"]'))
            mobile("keyboardSwitch.click()")
            touch("End")
            if not mobile("keyboardDeck.hidden && framesSent.slice(-2).every(m => m.op === 6) && !physicalKeys.querySelector('[data-modifier][aria-pressed=true]')"):
                raise RuntimeError("Keyboard dismissal left a key held")

            wait_until(lambda: center("#keyboardSwitch")[1] > 600, "Floating switch did not return")
            touch("Start", center("#keyboardSwitch"))
            touch("Move", (60, 230))
            touch("End")
            wait_until(lambda: center("#keyboardSwitch")[0] < 80, "Switch did not move")
            if not mobile("keyboardDeck.hidden"):
                raise RuntimeError("Dragging the switch toggled the keyboard")
            tap("#keyboardSwitch")
            wait_until(lambda: mobile("!keyboardDeck.hidden"), "Keyboard did not reopen")
            tap("#quickHandle")
            check_quick_bounds()
            open_alignment()
            align('top')
            mobile("framesSent.length = 0")
            cdp.call("Page.reload", session_id=session_id)
            wait_until(lambda: mobile("window.framesSent?.some(m => m.type === 'InputHello')"), "No hello after reload")
            if not mobile("qualityButton.click(); touchDeadZone.value === '5'"):
                raise RuntimeError("Native touch dead zone was not restored on reload")
            if open_alignment() != 'top':
                raise RuntimeError("Display alignment was not restored on reload")
            mobile("""const video = document.querySelector('#screen');
                Object.defineProperties(video, {videoWidth:{value:1440}, videoHeight:{value:900}});
                video.dispatchEvent(new Event('resize'))""")
            wait_until(lambda: mobile("!!document.querySelector('.verticalAlignment select').offsetWidth"),
                       "Display alignment stayed hidden after video returned")
            align('center')
            mobile("panel.close()")
            wait_until(lambda: offer_requests[-1].get("followHostMute") is False,
                       "Saved audio preference missing after reload")
            wait_until(lambda: mobile("!keyboardDeck.hidden") and center("#keyboardSwitch")[0] < 80,
                       "Lost keyboard visibility or session position on reload")
            check_quick_bounds()
            mobile("connection.style.display='none'; reply({type:'InputCapabilities',keys:true,text:false})")
            if not mobile("""!keyboardStatus.hidden && physicalKeys.querySelector('[data-action=compose]').disabled &&
                !physicalKeys.querySelector('[data-code=KeyA]').disabled"""):
                raise RuntimeError("Key-only host controls incorrectly enabled")
            # A dead channel cannot send UP. Check that the old peer is retired
            # between the next key's DOWN and UP, and reconnect starts clean.
            tap(ctrl)
            touch("Start", center('[data-code="KeyV"]'))
            if not mobile("physicalKeys.querySelector('[data-modifier=one-shot]') !== null"):
                raise RuntimeError("One-shot ended before the key release")
            if not mobile("framesSent.length = 0; dropInput()"):
                raise RuntimeError("Reliable input loss left a live session")
            touch("End")
            wait_until(lambda: mobile("framesSent.some(m => m.type === 'InputHello')"), "No new session after input loss")
            if mobile("physicalKeys.querySelector('[data-modifier][aria-pressed=true]') !== null"):
                raise RuntimeError("Modifier survived input channel loss")
            mobile("connection.style.display='none'; reply({type:'InputCapabilities',keys:false,text:true,maxBytes:768})")
            if not mobile("""quickHandle.disabled && [...quickKeys.children].every(k => k.disabled) &&
                !keyboardStatus.hidden && !physicalKeys.querySelector('[data-action=compose]').disabled &&
                physicalKeys.querySelector('[data-code=KeyA]').disabled"""):
                raise RuntimeError("Text-only host controls incorrectly enabled")
            tap('[data-action="compose"]')
            wait_until(lambda: mobile("!composer.hidden && !localDraft.disabled && draftEnter.disabled"),
                       "Text-only host offered remote physical actions")
            tap("#keyboardSwitch")
            wait_until(lambda: mobile("keyboardDeck.hidden"), "Keyboard did not dismiss")

            # Real Chromium offer, mock signaling. Simulate an incompatible
            # answer and verify that the next offer is H264 with no loop.
            status_state["codecs"] = ["H264", "AV1"]
            previous = len(offer_requests)
            cdp.call("Page.reload", session_id=session_id)
            wait_until(lambda: len(offer_requests) > previous, "Missing codec probe offer")
            mobile("connection.style.display='none'; qualityButton.click()")
            if mobile("!videoCodec.options[1].disabled"):
                previous = len(offer_requests)
                mobile("""const caps = navigator.mediaCapabilities;
                  const originalDecode = caps.decodingInfo.bind(caps);
                  caps.decodingInfo = query => query.video?.contentType.startsWith('video/AV1')
                    ? Promise.resolve({supported:false, smooth:false, powerEfficient:false}) : originalDecode(query);
                  const originalPrefs = RTCRtpTransceiver.prototype.setCodecPreferences;
                  RTCRtpTransceiver.prototype.setCodecPreferences = function(list) {
                    if (list.some(c => c.mimeType === 'video/AV1')) throw new DOMException('', 'InvalidModificationError');
                    return originalPrefs.call(this, list);
                  };
                  RTCPeerConnection.prototype.setRemoteDescription = function() {
                    if (this.localDescription.sdp.includes('AV1/90000')) return Promise.reject(Error('mock AV1 refusal'));
                    return Promise.resolve();
                  };
                  videoCodec.value='AV1'; videoCodec.dispatchEvent(new Event('change'))""")
                wait_until(lambda: len(offer_requests) >= previous + 2, "No AV1 fallback")
                first, second = offer_requests[previous:previous+2]
                if (first["codec"] != "AV1" or "AV1/90000" not in first["sdp"] or "H264/90000" not in first["sdp"]
                        or "level-idx=12" not in first["sdp"] or (first["maxWidth"], first["maxHeight"]) != (3840, 3840)
                        or first["fps"] != 30 or second["codec"] != "H264" or "AV1/90000" in second["sdp"]):
                    raise RuntimeError("Wrong AV1 offer or H264 recovery")
                if not mobile("document.body.textContent.includes('AV1 → H.264 · remote-answer')"):
                    raise RuntimeError("Missing AV1 negotiation diagnostic")
                print("PASS: Chromium native AV1 offer after preference refusal and labelled H264 fallback")
                # A refused high-rate start retries AV1 at 30 before H264.
                previous = len(offer_requests)
                mobile("""qualityButton.click();
                  if (document.getElementById('av1Fps') || document.getElementById('av1RateReport'))
                    throw Error('AV1 rate shown for H264');
                  navigator.mediaCapabilities.decodingInfo = async () => ({supported:true});
                  window.refuseRate = false;
                  RTCPeerConnection.prototype.setRemoteDescription = async function() {
                    window.lastPeer = this;
                    if (window.refuseRate) { window.refuseRate = false; throw Error('mock high-rate refusal'); }
                  };
                  videoQuality.value='auto'; videoQuality.dispatchEvent(new Event('change'));
                  videoCodec.value='AV1'; videoCodec.dispatchEvent(new Event('change'))""")
                wait_until(lambda: len(offer_requests) > previous, "No default AV1 offer")
                if not mobile("""qualityButton.click();
                    av1Fps.value === '30' && av1Fps.offsetWidth > 0 &&
                    [...av1Fps.options].map(o=>o.value).join() === '15,30,45,60,75,100'"""):
                    raise RuntimeError("Missing AV1 FPS choices")
                if not mobile("""videoQuality.value='sharp'; videoQuality.dispatchEvent(new Event('change'));
                    av1Fps.offsetWidth === 0"""):
                    raise RuntimeError("Sharp text exposed custom AV1 rate")
                mobile("""videoQuality.value='auto'; videoQuality.dispatchEvent(new Event('change'));
                    panel.querySelector('.segmented button:nth-child(2)').click()""")
                if not mobile("av1Fps.offsetWidth === 0"):
                    raise RuntimeError("Saver exposed custom AV1 rate")
                previous = len(offer_requests)
                mobile("""panel.querySelector('.segmented button').click();
                    window.refuseRate = true;
                    av1Fps.value='75'; av1Fps.dispatchEvent(new Event('change'))""")
                wait_until(lambda: len(offer_requests) >= previous + 2, "AV1 30 fps retry missing")
                rates = [(o['codec'], o['fps']) for o in offer_requests[previous:]]
                if rates != [('AV1', 75), ('AV1', 30)]:
                    raise RuntimeError(f'Wrong rate recovery sequence {rates}')
                wait_until(lambda: mobile("!window.refuseRate"), "AV1 retry did not finish")
                if not mobile("""qualityButton.click();
                    av1Fps.value === '75' && av1Fps.parentElement.textContent.includes('75 → 30') &&
                    JSON.parse(localStorage.getItem('tailremote.display.' + localStorage.getItem('tailremote.lastDisplay'))).av1Fps === 75"""):
                    raise RuntimeError("Requested and applied rates missing after recovery")
                mobile("av1RateReport.closest('details').open = true")
                wait_until(lambda: mobile("av1RateReport.textContent.includes('startup retry (75 fps, remote-answer')"),
                           "Startup retry origin lost")
                # An unsupported probe is advisory. Check the actual offer separately
                # from the mocked stats and the simulated answer failure below.
                previous = len(offer_requests)
                mobile("""const realFetch = window.fetch.bind(window);
                  window.fetch = (url, options) => String(url).endsWith('/stats')
                    ? Promise.resolve(Response.json({requestedFps:window.mockRate, captureFps:window.mockRate, av1DisplayHz:60,
                        av1PixelBudgetFps:192, av1LevelIdx:12})) : realFetch(url, options);
                  window.mockRate = 60;
                  navigator.mediaCapabilities.decodingInfo = async () => ({supported:false});
                  av1Fps.value='60'; av1Fps.dispatchEvent(new Event('change'))""")
                wait_until(lambda: len(offer_requests) > previous, "Missing selected AV1 offer")
                mobile("qualityButton.click(); av1RateReport.closest('details').open = true")
                wait_until(lambda: mobile("""av1RateReport.textContent.includes('60 → 60 → 60 fps') &&
                    av1RateReport.textContent.includes('unsupported (advisory)') &&
                    av1RateReport.textContent.includes('Reason · none')"""),
                    "Negative capability probe incorrectly reported as playback failure")
                rates = [(o['codec'], o['fps']) for o in offer_requests[previous:]]
                if rates != [('AV1', 60)]:
                    raise RuntimeError(f'Probe changed the AV1 ceiling {rates}')

                # Signal connected but never deliver a frame. Run the real watchdog.
                mobile("""window.mockRate = 30;
                    Object.defineProperty(lastPeer, 'connectionState', {value:'connected'});
                    lastPeer.onconnectionstatechange()""")
                wait_until(lambda: len(offer_requests) >= previous + 2, "First-frame watchdog failed")
                if [(o['codec'], o['fps']) for o in offer_requests[previous:]] != [('AV1', 60), ('AV1', 30)]:
                    raise RuntimeError("Wrong first-frame retry")
                mobile("""if (!panel.open) qualityButton.click();
                    av1RateReport.closest('details').open = true""")
                wait_until(lambda: mobile("""av1RateReport.textContent.includes('60 → 30 → 30 fps') &&
                    av1RateReport.textContent.includes('startup retry (60 fps, first-frame')"""),
                    "Watchdog retry misreported as capability failure")

                # Refuse both AV1 answers. Even with a negative probe the exact
                # sequence must be 60, 30, then the standard H264 recovery.
                mobile("av1Fps.value='30'; av1Fps.dispatchEvent(new Event('change'))")
                wait_until(lambda: len(offer_requests) == previous + 3, "Missing reset to 30")
                previous = len(offer_requests)
                mobile("""qualityButton.click();
                  RTCPeerConnection.prototype.setRemoteDescription = async function() {
                    if (this.localDescription.sdp.includes('AV1/90000')) throw Error('mock refusal');
                  };
                  av1Fps.value='60'; av1Fps.dispatchEvent(new Event('change'))""")
                wait_until(lambda: len(offer_requests) >= previous + 3, "Missing H264 recovery")
                rates = [(o['codec'], o['fps']) for o in offer_requests[previous:]]
                if rates[:2] != [('AV1', 60), ('AV1', 30)] or len(rates) != 3 or rates[2][0] != 'H264':
                    raise RuntimeError(f'Wrong AV1 retry sequence {rates}')
                # Receiver capabilities alone are insufficient. Remove Main from
                # the native offer, without touching the answer or signaling.
                previous = len(offer_requests)
                mobile("""qualityButton.click();
                  const createOffer = RTCPeerConnection.prototype.createOffer;
                  window.createdOffers = 0;
                  RTCPeerConnection.prototype.createOffer = async function(...args) {
                    window.createdOffers++;
                    const video = this.getTransceivers().find(t => t.receiver.track.kind === 'video');
                    const codecs = RTCRtpReceiver.getCapabilities('video').codecs;
                    video.setCodecPreferences(codecs.filter(c => c.mimeType === 'video/H264'));
                    return createOffer.apply(this, args);
                  };
                  videoCodec.value='AV1'; videoCodec.dispatchEvent(new Event('change'))""")
                wait_until(lambda: len(offer_requests) > previous, "Missing fallback for absent AV1 Main")
                if (len(offer_requests) != previous + 1 or offer_requests[-1]['codec'] != 'H264' or
                        not mobile("createdOffers === 2 && document.body.textContent.includes('AV1 → H.264 · no-AV1-Main')")):
                    raise RuntimeError("Retried or signaled AV1 without native Main")
                print("PASS: AV1 preference, advisory probe, native Main gate and bounded rate recovery")
            elif mobile("RTCRtpReceiver.getCapabilities('video').codecs.some(c=>c.mimeType==='video/AV1' && !c.sdpFmtpLine?.includes('profile=1'))"):
                raise RuntimeError("AV1 unexpectedly disabled")

            # Test real panel visibility on fresh boots. iPad desktop browsing
            # can expose a Mac platform and Split View keeps a wide screen.
            def tablet_size(width, height):
                cdp.call("Emulation.setDeviceMetricsOverride", {
                    "width": width, "height": height, "screenWidth": 1024, "screenHeight": 1366,
                    "deviceScaleFactor": 2, "mobile": True,
                }, session_id=session_id)

            def video_size(width, height):
                mobile(f"""{{ const v = document.querySelector('#screen');
                    Object.defineProperties(v, {{
                      videoWidth: {{value: {width}, configurable: true}},
                      videoHeight: {{value: {height}, configurable: true}}
                    }});
                    v.dispatchEvent(new Event('resize')); }}""")

            def check_alignment(visible, fraction):
                wait_until(lambda: mobile(f"""(() => {{
                    const s = stage.getBoundingClientRect();
                    const v = document.getElementById('screen').getBoundingClientRect();
                    const shown = !!document.querySelector('.verticalAlignment select')?.offsetWidth;
                    const gap = s.height - v.height;
                    return panel.open && shown === {json.dumps(visible)} &&
                      (!shown || gap > 0) && Math.abs(v.top - s.top - gap * {fraction}) < 1;
                }})()"""), "Alignment visibility or rendered offset did not follow the viewport")

            for platform, touch_enabled in [('MacIntel', True), ('Linux armv8l', True), ('Win32', False)]:
                tablet_size(820, 1180)
                cdp.call("Emulation.setTouchEmulationEnabled", {"enabled": touch_enabled}, session_id=session_id)
                mobile(f"sessionStorage.setItem('testPlatform', '{platform}'); window.framesSent.length = 0")
                cdp.call("Page.reload", session_id=session_id)
                wait_until(lambda: mobile("window.framesSent?.some(m => m.type === 'InputHello')"),
                           "Missing input hello on tablet layout")
                mobile("connection.style.display = 'none'")
                video_size(1440, 900)
                open_alignment()
                check_alignment(touch_enabled, 0.5)
                if not touch_enabled:
                    continue
                for value, ratio in [('top', 0), ('center', 0.5), ('bottom', 1)]:
                    align(value)
                    check_alignment(True, ratio)
                video_size(900, 1600)
                check_alignment(False, 0)
                tablet_size(480, 1180)
                check_alignment(True, 1)
                video_size(2400, 900)
                tablet_size(1180, 820)
                check_alignment(False, 0.5)
                tablet_size(820, 1180)
                check_alignment(True, 1)
                align('center')
            print("PASS: portrait tablet, Split View, resolution, landscape and non-touch alignment")

            with diag.lock:
                errors = (
                    [f"console.error: {e}" for e in diag.console_errors]
                    + [f"pageerror: {e}" for e in diag.page_errors]
                    + [f"http: {e}" for e in diag.http_errors]
                )
            if errors:
                print("web_smoke.py: FAIL", file=sys.stderr)
                for err in errors:
                    print(f"  - {err}", file=sys.stderr)
                return 1

            elapsed = time.monotonic() - start
            print(f"web_smoke.py: PASS ({elapsed:.2f}s, 0 console/page/HTTP errors)")
            return 0
        finally:
            if cdp is not None:
                try:
                    cdp.call("Browser.close")
                except Exception:
                    pass
                cdp.close()
            if proc is not None and proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=3.0)
                except subprocess.TimeoutExpired:
                    proc.kill()
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    sys.exit(main())
