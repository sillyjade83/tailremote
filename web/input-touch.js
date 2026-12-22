const clamp = (n) => Math.max(0, Math.min(1, n));

// CSS pixels from the initial contact, independent of screen DPI and zoom.
export const maxTouchDeadZone = 10;
export function touchDeadZone(value) {
  return Number.isInteger(value) && value >= 0 && value <= maxTouchDeadZone ? value : 4;
}

export function trackpadGain(frameWidth, stepPx) {
  if (!Number.isFinite(frameWidth) || !Number.isFinite(stepPx)) return 1;
  const maxGain = 1 + 0.45 * clamp((frameWidth - 450) / 650);
  return 1 + (maxGain - 1) * clamp((stepPx - 3) / 9);
}

export function installTouchInput({
  stage,
  zoom,
  touchViewer,
  touchCursor,
  mode,
  getPrefs,
  getHost,
  touchDebug,
  state,
  modifiers,
  pointAt,
  pointer,
  send,
  contact,
}) {
  const statsHud = document.getElementById('statsHud');
  let hudRect = null;
  const invalidateHudRect = () => { hudRect = null; };
  if (statsHud) {
    window.addEventListener('resize', invalidateHudRect, { passive: true });
    window.visualViewport?.addEventListener('resize', invalidateHudRect, { passive: true });
    new MutationObserver(invalidateHudRect).observe(statsHud, {
      attributes: true,
      attributeFilter: ['hidden'],
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  function updateHudAvoidance(cx, cy) {
    if (!statsHud || statsHud.hidden) return;
    if (!hudRect) hudRect = statsHud.getBoundingClientRect();
    const pad = 12;
    const near =
      cx >= hudRect.left - pad &&
      cx <= hudRect.right + pad &&
      cy >= hudRect.top - pad &&
      cy <= hudRect.bottom + pad;
    statsHud.classList.toggle('cursor-near', near);
  }

  let clickPulseTimer = null;
  let hardwarePointer = false;
  function onHardwarePointer(event) {
    if (event.pointerType === 'mouse' && !hardwarePointer) {
      hardwarePointer = true;
      renderCursor();
    }
  }
  if (touchViewer) {
    window.addEventListener('pointermove', onHardwarePointer, { passive: true });
    window.addEventListener('pointerdown', onHardwarePointer, { passive: true });
  }
  function renderCursor() {
    if (!touchCursor) return;
    const { frame, viewport } = zoom;
    const visible = Boolean(touchViewer && !hardwarePointer && mode() === 'trackpad' && frame && viewport);
    touchCursor.hidden = !visible;
    if (!visible) {
      if (touchViewer) statsHud?.classList.remove('cursor-near');
      return;
    }
    const x = frame.left - viewport.left + state.pos.x * frame.width;
    const y = frame.top - viewport.top + state.pos.y * frame.height;
    const z = zoom.scale || 1;
    const cursorScale = 0.42 + 0.58 * Math.min(1, Math.max(0, (z - 1) / 2));
    touchCursor.style.transform =
      'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0) scale(' + cursorScale.toFixed(3) + ')';
    updateHudAvoidance(viewport.left + x, viewport.top + y);
    if (state.buttons !== 0) {
      clearTimeout(clickPulseTimer);
      clickPulseTimer = null;
      touchCursor.classList.add('pressed');
    } else if (!clickPulseTimer) {
      touchCursor.classList.remove('pressed');
    }
  }

  function pulseCursorClick() {
    if (!touchCursor || touchCursor.hidden) return;
    clearTimeout(clickPulseTimer);
    touchCursor.classList.add('pressed');
    clickPulseTimer = setTimeout(() => {
      clickPulseTimer = null;
      if (state.buttons === 0) touchCursor.classList.remove('pressed');
    }, 95);
  }
  if (touchViewer && 'onChange' in zoom) zoom.onChange = renderCursor;

  let gesture;
  let holdTimer;
  let lastTap;
  let tapTimer;
  const ring = document.getElementById('touchRing');

  // Diagnostics only describe this gesture, never other input traffic.
  const debug = touchViewer && new URLSearchParams(window.location?.search).get('debug') === '1'
    ? document.createElement('pre') : null;
  if (debug) {
    debug.id = 'trackpadDebug';
    stage.parentElement.append(debug);
  }
  function feedback() {
    const g = gesture?.direct ? null : gesture;
    const dragging = Boolean(g?.drag);
    stage.classList.toggle('trackpad-dragging', dragging);
    if (!debug) return;
    const phase = dragging ? 'dragging' : g?.delay ? (g.secondTap ? 'tap-drag-pending' : 'hold-pending')
      : g ? (g.kind || 'moving') : 'idle';
    debug.textContent = 'Trackpad ' + phase + ' · left ' + (state.buttons & 1 ? 'down' : 'up')
      + ' · hold ' + (g?.delay ? g.delay + ' ms armed' : 'off');
  }
  feedback();

  function forgetTap() {
    clearTimeout(tapTimer);
    lastTap = null;
  }

  function click(button) {
    pointer('down', button, modifiers());
    pointer('up', button, modifiers());
    pulseCursorClick();
  }

  function clampCursorToViewport() {
    const { frame, viewport } = zoom;
    if (!frame || !viewport) return;
    const left = Math.max(0, (viewport.left - frame.left) / frame.width);
    const right = Math.min(1, (viewport.right - frame.left) / frame.width);
    const top = Math.max(0, (viewport.top - frame.top) / frame.height);
    const bottom = Math.min(1, (viewport.bottom - frame.top) / frame.height);
    state.pos = {
      x: Math.max(left, Math.min(right, state.pos.x)),
      y: Math.max(top, Math.min(bottom, state.pos.y)),
    };
    renderCursor();
  }

  function moveTrackpad(dx, dy) {
    const { frame, viewport } = zoom;
    if (!frame || !viewport) return;
    if (!dx && !dy) {
      clampCursorToViewport();
      return;
    }
    const g = trackpadGain(frame.width, Math.hypot(dx, dy));
    state.pos = {
      x: clamp(state.pos.x + (dx * g) / frame.width),
      y: clamp(state.pos.y + (dy * g) / frame.height),
    };
    if (zoom.isZoomed) {
      const sx = frame.left + frame.width * state.pos.x;
      const sy = frame.top + frame.height * state.pos.y;
      const margin = Math.min(32, viewport.width * 0.12, viewport.height * 0.12);
      let panX = 0,
        panY = 0;
      if (sx < viewport.left + margin) panX = viewport.left + margin - sx;
      else if (sx > viewport.right - margin) panX = viewport.right - margin - sx;
      if (sy < viewport.top + margin) panY = viewport.top + margin - sy;
      else if (sy > viewport.bottom - margin) panY = viewport.bottom - margin - sy;
      if (panX || panY) zoom.panBy(panX, panY);
    }
    renderCursor();
  }

  function center(touches) {
    let x = 0,
      y = 0;
    for (const t of touches) {
      x += t.clientX;
      y += t.clientY;
    }
    return { x: x / touches.length, y: y / touches.length };
  }

  function span(touches) {
    return Math.hypot(
      touches[1].clientX - touches[0].clientX,
      touches[1].clientY - touches[0].clientY,
    );
  }

  function startDrag() {
    if (!gesture || gesture.drag || !zoom.frame) return;
    gesture.drag = true;
    gesture.delay = 0;
    pointer('down', 0, modifiers());
    if (!gesture.direct) {
      feedback();
      window.navigator?.vibrate?.(20);
    }
  }

  let remote = null;
  let heartbeat, movementFrame = null;
  // Use the original normalized DOWN while stationary, even if the video
  // moves. Once outside the radius, returning to it must not stop a drag.
  function sampleNative(g, touch) {
    if (!remote || !touch || (touch.identifier >>> 0) !== remote.id) return false;
    const drift = Math.hypot(touch.clientX - g.start.x, touch.clientY - g.start.y);
    if (drift >= 8) g.moved = true; // Existing one-shot modifier tap rule.
    if (g.deadZone != null) {
      g.peakDrift = Math.max(g.peakDrift, drift);
      touchDebug?.motion(g.peakDrift, g.deadZone);
      if (g.deadZone > 0 && g.peakDrift <= g.deadZone) return false;
    }
    state.pos = pointAt(touch.clientX, touch.clientY, true);
    remote = { id: remote.id, ...state.pos };
    return true;
  }

  function flushMovement(send = true) {
    if (movementFrame === null) return;
    cancelAnimationFrame(movementFrame);
    movementFrame = null;
    if (send && remote) contact({ ...remote, action: 'update' });
  }
  function endContact(action = 'cancel', tap = false) {
    clearInterval(heartbeat);
    // UP follows the final motion. A second finger cancels immediately,
    // before any queued movement can be injected as part of a pinch.
    flushMovement(action === 'up');
    if (!remote) return;
    const point = remote;
    remote = null;
    contact({ ...point, action }, tap);
  }

  function endDrag() {
    if (gesture?.drag && (state.buttons & 1)) pointer('up', 0, modifiers());
    clearTimeout(holdTimer);
  }

  stage.addEventListener(
    'touchstart',
    (event) => {
      if (!touchViewer) return;
      if (!zoom.frame) {
        cancelTouches();
        return;
      }
      if (hardwarePointer) {
        hardwarePointer = false;
        renderCursor();
      }
      if (event.cancelable) event.preventDefault();
      const touches = event.targetTouches;
      const count = touches.length;
      if (!count) return;
      // Changing the finger count ends a drag, never turns it into a tap.
      const moved = Boolean(gesture?.moved || gesture?.drag || gesture?.held);
      endContact();
      endDrag();
      const p = center(touches);
      const selected = mode();
      if (count === 1 && selected === 'blocked') {
        cancelTouches();
        return;
      }
      const native = selected === 'direct';
      const direct = native || selected === 'mouse' || selected === 'secure' || selected === 'blocked';
      const prefs = !direct && getPrefs?.();
      const secondTap = !direct && count === 1 && prefs?.tapDrag !== false && lastTap &&
        Math.hypot(p.x - lastTap.x, p.y - lastTap.y) <= 32;
      forgetTap();
      if (document.activeElement?.tagName !== 'TEXTAREA') stage.focus({ preventScroll: true });
      gesture = { count, last: p, start: p, direct, native, moved, drag: false };
      if (count >= 3) {
        gesture.kind = 'pan';
      } else if (count === 2) {
        gesture.kind = direct ? 'viewport' : 'pair';
        gesture.span = span(touches);
        gesture.startSpan = gesture.span;
      } else if (direct) {
        const target = pointAt(p.x, p.y);
        if (!target) {
          gesture = null;
          return;
        }
        state.pos = target;
        if (native) {
          const point = { id: touches[0].identifier >>> 0, ...target };
          if (contact({ ...point, action: 'down' })) {
            remote = point;
            if (getHost?.()?.platform === 'windows') {
              gesture.deadZone = touchDeadZone(getPrefs?.()?.touchDeadZone);
              gesture.peakDrift = 0;
              touchDebug?.motion(0, gesture.deadZone);
            }
            heartbeat = setInterval(() => {
              if (remote && movementFrame === null) contact({ ...remote, action: 'update' });
            }, 500);
          }
          return;
        }
        holdTimer = setTimeout(() => {
          if (!zoom.frame) return;
          gesture.held = true;
          click(2);
          if (ring) {
            ring.style.left = p.x + 'px';
            ring.style.top = p.y + 'px';
            ring.animate([{ opacity: 0.9, scale: 0.7 }, { opacity: 0, scale: 1.4 }], 380);
          }
        }, 480);
      } else if (!state.buttons) {
        renderCursor();
        const g = gesture;
        g.secondTap = Boolean(secondTap);
        const ms = prefs?.dragHoldMs;
        g.delay = secondTap ? 150 : Number.isFinite(ms) ? Math.max(200, Math.min(600, ms)) : 350;
        holdTimer = setTimeout(() => {
          if (gesture === g && g.delay && mode() === 'trackpad' && !state.buttons) startDrag();
        }, g.delay);
      }
      feedback();
    },
    { passive: false },
  );

  stage.addEventListener(
    'touchmove',
    (event) => {
      if (!gesture || !zoom.frame) return;
      if (event.cancelable) event.preventDefault();
      const g = gesture;
      const touches = event.targetTouches;
      if (touches.length !== g.count || g.held) return;
      if (g.native && g.count === 1) {
        if (sampleNative(g, touches[0]) && movementFrame === null)
          movementFrame = requestAnimationFrame(() => flushMovement());
        return;
      }
      const p = center(touches);
      const dx = p.x - g.last.x,
        dy = p.y - g.last.y;
      const travel = Math.hypot(dx, dy);
      if (g.count === 2) {
        const distance = span(touches);
        if (g.kind === 'pair') {
          const totalSpread = Math.abs(distance - g.startSpan);
          const totalTravel = Math.hypot(p.x - g.start.x, p.y - g.start.y);
          if (Math.max(totalSpread, totalTravel) < 12) return;
          // Lock once using cumulative motion: spread zooms, parallel motion scrolls.
          g.kind = totalSpread >= totalTravel * 0.7 && totalSpread >= 10 ? 'pinch' : 'scroll';
        }
        if (g.kind === 'pinch' || g.kind === 'viewport') {
          if (g.span > 0) zoom.zoomAt((zoom.scale * distance) / g.span, g.last, p);
          if (!g.direct) {
            clampCursorToViewport();
          }
        } else {
          send({ type: 'wheel', ...state.pos, dx: -dx, dy: -dy, modifiers: modifiers() });
        }
        g.span = distance;
      } else {
        if (g.delay) {
          // Measure cumulative drift, but anchor a timed drag at the latest
          // finger sample so none of the stationary jitter moves the cursor.
          if (Math.hypot(p.x - g.start.x, p.y - g.start.y) < 8) {
            g.last = p;
            return;
          }
          g.delay = 0;
        } else if (!g.drag && !g.moved && travel < (g.direct ? 8 : 3)) return;
        clearTimeout(holdTimer);
        if (g.kind === 'pan') {
          zoom.panBy(dx, dy);
        } else {
          if (g.direct || g.secondTap) startDrag();
          if (g.direct) {
            state.pos = pointAt(p.x, p.y, true);
          } else {
            moveTrackpad(dx, dy);
          }
          pointer('move', 0, modifiers());
        }
      }
      if (!g.moved && !g.direct) feedback();
      g.moved = true;
      g.last = p;
    },
    { passive: false },
  );

  stage.addEventListener(
    'touchend',
    (event) => {
      if (!gesture) return;
      if (event.cancelable) event.preventDefault();
      clearTimeout(holdTimer);
      if (event.targetTouches.length) return;
      const g = gesture;
      if (g.native && g.count === 1) {
        // Safari can report a new coordinate only in changedTouches on lift.
        if (zoom.frame) sampleNative(g, event.changedTouches?.[0]);
        endContact(zoom.frame ? 'up' : 'cancel', !g.moved);
      } else if (g.drag) endDrag();
      else if (!g.moved && !g.held && zoom.frame) {
        if (g.count === 1) {
          click(0);
          if (!g.direct) {
            lastTap = g.start;
            tapTimer = setTimeout(forgetTap, 300);
          }
        } else if (!g.direct && g.count <= 3) {
          click(g.count === 2 ? 2 : 1);
        }
      } else if (!g.direct && (g.kind === 'pinch' || g.kind === 'pan')) {
        clampCursorToViewport();
        pointer('move', 0, modifiers());
      }
      gesture = null;
      feedback();
    },
    { passive: false },
  );

  function cancelTouches() {
    endContact();
    endDrag();
    forgetTap();
    clearTimeout(clickPulseTimer);
    clickPulseTimer = null;
    gesture = null;
    renderCursor();
    feedback();
  }
  stage.addEventListener('touchcancel', cancelTouches);
  stage.addEventListener('pointercancel', event => {
    if (event.pointerType === 'touch') cancelTouches();
  });

  return {
    renderCursor,
    updateHudAvoidance,
    clearHudAvoidance: () => statsHud?.classList.remove('cursor-near'),
    moveTrackpad,
    cancelGesture: cancelTouches,
    isTouchGestureActive: () => Boolean(gesture),
  };
}
