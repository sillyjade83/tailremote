import test from 'node:test';
import assert from 'node:assert/strict';
import { installTouchInput, touchDeadZone, trackpadGain } from '../web/input-touch.js';
import { createZoom, createDesktopView } from '../web/zoom.js';

function createFakeClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;

  globalThis.setTimeout = (fn, delay = 0) => {
    const id = nextId++;
    timers.set(id, { fn, runAt: now + Math.max(0, Number(delay) || 0) });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    timers.delete(id);
  };

  function advance(ms) {
    const target = now + ms;
    while (true) {
      let earliestId = null;
      let earliestAt = Infinity;
      for (const [id, entry] of timers.entries()) {
        if (entry.runAt <= target && entry.runAt < earliestAt) {
          earliestAt = entry.runAt;
          earliestId = id;
        }
      }
      if (earliestId === null) break;
      const entry = timers.get(earliestId);
      timers.delete(earliestId);
      now = entry.runAt;
      entry.fn();
    }
    now = target;
  }

  function restore() {
    timers.clear();
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  }

  return { advance, restore };
}

function makeClassList() {
  const set = new Set();
  return {
    add: (...cs) => cs.forEach((c) => set.add(c)),
    remove: (...cs) => cs.forEach((c) => set.delete(c)),
    contains: (c) => set.has(c),
    toggle(c, force) {
      if (force === undefined) {
        if (set.has(c)) { set.delete(c); return false; }
        set.add(c);
        return true;
      }
      if (force) set.add(c);
      else set.delete(c);
      return Boolean(force);
    },
  };
}

function createTouchHarness({
  stageRect = { left: 0, top: 0, width: 400, height: 800 },
  videoWidth = 1600,
  videoHeight = 900,
  dpr = 2,
  initialMode = 'trackpad',
  platform = 'windows',
  prefs = {},
  touchViewer = true,
  initialPos = { x: 0.5, y: 0.5 },
} = {}) {
  const animationFrames = new Map();
  let frameId = 0;
  globalThis.requestAnimationFrame = cb => { animationFrames.set(++frameId, cb); return frameId; };
  globalThis.cancelAnimationFrame = id => animationFrames.delete(id);
  const stageListeners = new Map();
  const windowListeners = new Map();
  const videoListeners = new Map();
  let resizeCallback = null;

  const add = (map, type, fn) => {
    if (!map.has(type)) map.set(type, new Set());
    map.get(type).add(fn);
  };
  const emit = (map, type, ev) => {
    for (const fn of map.get(type) ?? []) fn(ev);
  };

  let currentRect = { ...stageRect, right: stageRect.left + stageRect.width, bottom: stageRect.top + stageRect.height };

  globalThis.window = {
    devicePixelRatio: dpr,
    visualViewport: { addEventListener() {} },
    addEventListener: (type, fn) => add(windowListeners, type, fn),
    removeEventListener() {},
  };
  globalThis.document = {
    activeElement: null,
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.ResizeObserver = class {
    constructor(cb) { resizeCallback = cb; }
    observe() {}
  };
  globalThis.MutationObserver = class {
    observe() {}
  };
  globalThis.matchMedia = query => ({
    matches: query === '(orientation: portrait)' && stageRect.height > stageRect.width,
    addEventListener() {},
  });

  const stage = {
    style: {},
    classList: makeClassList(),
    getBoundingClientRect: () => ({ ...currentRect }),
    addEventListener: (type, fn) => add(stageListeners, type, fn),
    focus() { globalThis.document.activeElement = stage; },
  };
  const video = {
    videoWidth,
    videoHeight,
    style: {},
    classList: makeClassList(),
    addEventListener: (type, fn) => add(videoListeners, type, fn),
  };
  const touchCursor = {
    hidden: true,
    style: {},
    classList: makeClassList(),
  };
  const zoom = createZoom(stage, video);
  const state = {
    pos: { ...initialPos },
    buttons: 0,
    latched: new Set(),
  };
  let curMode = initialMode;
  const pointerEvents = [];
  const sent = [];

  function pointAt(clientX, clientY, clampOut = false) {
    const f = zoom.frame;
    if (!f) return null;
    const rawX = (clientX - f.left) / f.width;
    const rawY = (clientY - f.top) / f.height;
    if (!clampOut && (rawX < 0 || rawX > 1 || rawY < 0 || rawY > 1)) return null;
    return {
      x: Math.max(0, Math.min(1, rawX)),
      y: Math.max(0, Math.min(1, rawY)),
    };
  }

  function pointer(action, button, mods) {
    if (action === 'down') state.buttons |= 1 << button;
    else if (action === 'up') state.buttons &= ~(1 << button);
    pointerEvents.push({ action, button, mods, buttons: state.buttons, pos: { ...state.pos } });
  }

  const touch = installTouchInput({
    stage,
    zoom,
    touchViewer,
    touchCursor,
    mode: () => curMode,
    getHost: () => ({ platform }),
    getPrefs: () => prefs,
    state,
    modifiers: () => 0,
    pointAt,
    pointer,
    contact: (msg) => sent.push(msg),
    send: (msg) => sent.push(msg),
    transmit: (msg) => sent.push(msg),
    emitKey() {},
    enqueue: (fn) => fn(),
    paste: (fn) => fn(),
    keyTap() {},
    clearLatched() {},
    consumeLatched: () => [],
    releaseLatchedCodes() {},
  });

  function dispatchTouch(type, coords, changed = []) {
    const sample = ([clientX, clientY, extra], idx) => ({ identifier: idx + 1, clientX, clientY, ...extra });
    const targetTouches = coords.map(sample);
    let prevented = false;
    emit(stageListeners, type, {
      type,
      targetTouches,
      changedTouches: changed.map(sample),
      preventDefault() { prevented = true; },
    });
    return { prevented };
  }

  function setStageRect(next) {
    currentRect = { ...next, right: next.left + next.width, bottom: next.top + next.height };
    resizeCallback?.();
    emit(windowListeners, 'resize');
  }

  return {
    zoom,
    state,
    touch,
    touchCursor,
    pointerEvents,
    sent,
    dispatchTouch,
    pointerCancel() { emit(stageListeners, 'pointercancel', { pointerType: 'touch' }); },
    frame() {
      for (const [id, fn] of [...animationFrames]) {
        animationFrames.delete(id);
        fn();
      }
    },
    setStageRect,
    setMode(next) { curMode = next; },
  };
}

test('two-finger deadzone ignores motion below 12px', () => {
  const h = createTouchHarness();
  h.dispatchTouch('touchstart', [[150, 400], [250, 400]]);
  // Spread +4px, travel +4px (< 12px threshold)
  h.dispatchTouch('touchmove', [[148, 404], [252, 404]]);
  assert.equal(h.zoom.scale, 1);
  assert.equal(h.sent.filter((m) => m.type === 'wheel').length, 0);
});

test('two-finger pinch locks on spread and maintains focal stability', () => {
  const h = createTouchHarness({ initialMode: 'trackpad', initialPos: { x: 0.98, y: 0.5 } });
  const p0 = [150, 400];
  const p1 = [250, 400];
  const midStart = { x: 200, y: 400 };
  const f0 = h.zoom.frame;
  const focalU = (midStart.x - f0.left) / f0.width;
  const focalV = (midStart.y - f0.top) / f0.height;

  h.dispatchTouch('touchstart', [p0, p1]);
  // Spread by 100px (span 100 -> 200) with zero midpoint travel
  h.dispatchTouch('touchmove', [[100, 400], [300, 400]]);
  assert.ok(h.zoom.scale > 1.9, `expected scale ~2, got ${h.zoom.scale}`);
  assert.equal(h.sent.filter((m) => m.type === 'wheel').length, 0);

  // Focal point under midpoint remains stable
  const f1 = h.zoom.frame;
  assert.ok(Math.abs((midStart.x - f1.left) / f1.width - focalU) < 1e-6);
  assert.ok(Math.abs((midStart.y - f1.top) / f1.height - focalV) < 1e-6);

  // Cursor at x=0.98 is clamped inside the zoomed viewport
  const leftBound = Math.max(0, (h.zoom.viewport.left - f1.left) / f1.width);
  const rightBound = Math.min(1, (h.zoom.viewport.right - f1.left) / f1.width);
  assert.ok(h.state.pos.x >= leftBound - 1e-9 && h.state.pos.x <= rightBound + 1e-9);

  // Subsequent parallel translation stays locked in pinch mode (no wheel emitted)
  h.dispatchTouch('touchmove', [[120, 420], [320, 420]]);
  assert.equal(h.sent.filter((m) => m.type === 'wheel').length, 0);

  // Ending pinch emits pointer move and no click
  const beforeEnd = h.pointerEvents.length;
  h.dispatchTouch('touchend', []);
  const endEvents = h.pointerEvents.slice(beforeEnd);
  assert.deepEqual(endEvents.map((e) => e.action), ['move']);
});

test('two-finger scroll locks on parallel travel with inverted wheel deltas', () => {
  const h = createTouchHarness({ initialMode: 'trackpad' });
  h.dispatchTouch('touchstart', [[150, 400], [250, 400]]);
  // Parallel move right +10, down +20 (totalSpread = 0, totalTravel > 12)
  h.dispatchTouch('touchmove', [[160, 420], [260, 420]]);
  assert.equal(h.zoom.scale, 1);
  const wheels = h.sent.filter((m) => m.type === 'wheel');
  assert.equal(wheels.length, 1);
  assert.equal(wheels[0].dx, -10);
  assert.equal(wheels[0].dy, -20);

  // Subsequent spread stays locked in scroll mode (does not switch to pinch)
  h.dispatchTouch('touchmove', [[120, 435], [300, 435]]);
  assert.equal(h.zoom.scale, 1);
  const wheels2 = h.sent.filter((m) => m.type === 'wheel');
  assert.equal(wheels2.length, 2);
  assert.equal(wheels2[1].dx === 0, true);
  assert.equal(wheels2[1].dy, -15);
});

test('three-finger pan moves zoomed frame and clamps cursor on touchend', () => {
  const h = createTouchHarness({ initialMode: 'trackpad', initialPos: { x: 0.5, y: 0.5 } });
  h.zoom.zoomAt(2.5, { x: 200, y: 400 });
  const beforeLeft = h.zoom.frame.left;

  h.dispatchTouch('touchstart', [[100, 350], [200, 350], [300, 350]]);
  h.dispatchTouch('touchmove', [[140, 370], [240, 370], [340, 370]]);
  assert.ok(h.zoom.frame.left > beforeLeft, 'expected 3-finger pan to shift frame right');

  const beforeEnd = h.pointerEvents.length;
  h.dispatchTouch('touchend', []);
  assert.deepEqual(h.pointerEvents.slice(beforeEnd).map((e) => e.action), ['move']);
});

test('zoomed trackpad edge movement auto-pans viewport', () => {
  const h = createTouchHarness({ initialMode: 'trackpad', initialPos: { x: 0.5, y: 0.5 } });
  h.zoom.zoomAt(3, { x: 200, y: 400 });
  const initialLeft = h.zoom.frame.left;

  h.dispatchTouch('touchstart', [[200, 400]]);
  // Push cursor toward the right edge of the viewport
  h.dispatchTouch('touchmove', [[380, 400]]);
  assert.ok(h.zoom.frame.left < initialLeft, 'expected zoomed edge auto-pan to shift frame left');
  h.dispatchTouch('touchend', []);
});

test('trackpad tap, relative movement, and double-tap hold drag', () => {
  const clock = createFakeClock();
  try {
    const h = createTouchHarness({ initialMode: 'trackpad', initialPos: { x: 0.5, y: 0.5 } });

    // The pending press is silent. A short tap clicks on lift.
    h.dispatchTouch('touchstart', [[200, 400]]);
    clock.advance(100);
    h.dispatchTouch('touchend', []);
    assert.deepEqual(
      h.pointerEvents.map((e) => [e.action, e.button]),
      [['down', 0], ['up', 0]],
    );
    assert.equal(h.touchCursor.classList.contains('pressed'), true);
    clock.advance(100);
    assert.equal(h.touchCursor.classList.contains('pressed'), false);

    // A fresh stroke moves without pressing a button.
    clock.advance(350)
    h.pointerEvents.length = 0;
    const posBefore = { ...h.state.pos };
    h.dispatchTouch('touchstart', [[200, 400]]);
    clock.advance(200);
    h.dispatchTouch('touchmove', [[220, 400]]);
    clock.advance(400);
    h.dispatchTouch('touchend', []);
    assert.ok(h.state.pos.x > posBefore.x);
    assert.equal(h.pointerEvents.some((e) => e.action === 'down'), false);
    assert.equal(h.state.buttons, 0);

    // Hold the second tap to drag, release on lift.
    h.dispatchTouch('touchstart', [[200, 400]]);
    h.dispatchTouch('touchend', []);
    clock.advance(80);
    h.pointerEvents.length = 0;
    h.dispatchTouch('touchstart', [[200, 400]]);
    clock.advance(149);
    assert.equal(h.pointerEvents.some((e) => e.action === 'down'), false);
    clock.advance(1);
    assert.equal(h.state.buttons, 1);
    h.dispatchTouch('touchmove', [[240, 410]]);
    h.dispatchTouch('touchend', []);
    assert.equal(h.state.buttons, 0);
    assert.deepEqual(
      h.pointerEvents.map((e) => [e.action, e.button]),
      [['down', 0], ['move', 0], ['up', 0]],
    );
  } finally {
    clock.restore();
  }
});

test('mouse emulation mode tap and drag emit expected pointer transitions', () => {
  const h = createTouchHarness({ initialMode: 'mouse' });
  const f = h.zoom.frame;
  const cx = f.left + f.width * 0.25;
  const cy = f.top + f.height * 0.5;

  // Direct tap
  h.dispatchTouch('touchstart', [[cx, cy]]);
  assert.equal(h.pointerEvents.length, 0);
  h.dispatchTouch('touchend', []);
  assert.deepEqual(h.pointerEvents.map((e) => [e.action, e.button]), [['down', 0], ['up', 0]]);
  assert.ok(Math.abs(h.state.pos.x - 0.25) < 1e-6);

  // Direct drag
  h.pointerEvents.length = 0;
  h.dispatchTouch('touchstart', [[cx, cy]]);
  h.dispatchTouch('touchmove', [[cx + 20, cy + 10]]);
  assert.equal(h.state.buttons, 1);
  h.dispatchTouch('touchend', []);
  assert.equal(h.state.buttons, 0);
  assert.deepEqual(
    h.pointerEvents.map((e) => [e.action, e.button]),
    [['down', 0], ['move', 0], ['up', 0]],
  );
});

test('mouse emulation double-tap and long press click at the contact, without a trailing left click', () => {
  const clock = createFakeClock();
  try {
    const h = createTouchHarness({ initialMode: 'mouse' });
    for (let i = 0; i < 2; i++) {
      h.dispatchTouch('touchstart', [[100, 400]]);
      h.dispatchTouch('touchend', []);
    }
    h.dispatchTouch('touchstart', [[100, 400]]);
    h.dispatchTouch('touchmove', [[102, 403]]);
    clock.advance(480);
    h.dispatchTouch('touchmove', [[120, 420]]);
    h.dispatchTouch('touchend', []);
    assert.deepEqual(h.pointerEvents.map(e => [e.action, e.button]), [
      ['down', 0], ['up', 0], ['down', 0], ['up', 0], ['down', 2], ['up', 2],
    ]);
    for (const e of h.pointerEvents) assert.deepEqual(e.pos, { x: 0.25, y: 0.5 });
    assert.equal(h.touchCursor.hidden, true);
  } finally {
    clock.restore();
  }
});

test('mouse emulation pair cancels a pending hold and pans and pinches locally through staggered lifts', () => {
  const clock = createFakeClock();
  try {
    const h = createTouchHarness({ initialMode: 'mouse' });
    h.dispatchTouch('touchstart', [[150, 400]]);
    clock.advance(300);
    h.dispatchTouch('touchstart', [[150, 400], [250, 400]]);
    clock.advance(500);
    h.dispatchTouch('touchmove', [[100, 400], [300, 400]]);
    assert.equal(h.zoom.scale, 2);
    const left = h.zoom.frame.left;
    h.dispatchTouch('touchmove', [[120, 400], [320, 400]]);
    assert.equal(h.zoom.frame.left, left + 20);
    h.dispatchTouch('touchend', [[120, 400]]);
    h.dispatchTouch('touchmove', [[150, 420]]);
    h.dispatchTouch('touchend', []);
    h.dispatchTouch('touchstart', [[150, 400], [250, 400]]);
    h.dispatchTouch('touchend', []);
    assert.deepEqual(h.pointerEvents, []);
    assert.deepEqual(h.sent, []);
  } finally {
    clock.restore();
  }
});

test('trackpad three-finger tap clicks middle once and ignores staggered lifts', () => {
  const h = createTouchHarness();
  h.dispatchTouch('touchstart', [[100, 400], [200, 400], [300, 400]]);
  h.dispatchTouch('touchend', [[100, 400], [200, 400]]);
  h.dispatchTouch('touchend', [[100, 400]]);
  h.dispatchTouch('touchend', []);
  assert.deepEqual(h.pointerEvents.map(e => [e.action, e.button]), [['down', 1], ['up', 1]]);
});

test('two-finger tap emits right click (button = 2)', () => {
  const h = createTouchHarness({ initialMode: 'trackpad' });
  h.dispatchTouch('touchstart', [[160, 400], [240, 400]]);
  h.dispatchTouch('touchend', []);
  assert.deepEqual(
    h.pointerEvents.map((e) => [e.action, e.button]),
    [['down', 2], ['up', 2]],
  );
  assert.equal(h.state.buttons, 0);
});

test('touchcancel mid-drag releases button with zero stuck buttons', () => {
  const clock = createFakeClock();
  try {
    // Direct drag interrupted by touchcancel
    const h = createTouchHarness({ initialMode: 'mouse' });
    const f = h.zoom.frame;
    h.dispatchTouch('touchstart', [[f.left + 40, f.top + 40]]);
    h.dispatchTouch('touchmove', [[f.left + 70, f.top + 40]]);
    assert.equal(h.state.buttons, 1);
    assert.equal(h.touch.isTouchGestureActive(), true);

    h.dispatchTouch('touchcancel', []);
    assert.equal(h.state.buttons, 0);
    assert.equal(h.touch.isTouchGestureActive(), false);
    assert.equal(h.pointerEvents.at(-1).action, 'up');

    // Trackpad double-tap drag interrupted by touchcancel
    h.setMode('trackpad');
    h.pointerEvents.length = 0;
    h.dispatchTouch('touchstart', [[200, 400]]);
    h.dispatchTouch('touchend', []);
    h.dispatchTouch('touchstart', [[200, 400]]);
    clock.advance(150);
    assert.equal(h.state.buttons, 1);
    h.dispatchTouch('touchcancel', []);
    assert.equal(h.state.buttons, 0);
    assert.equal(h.pointerEvents.at(-1).action, 'up');
  } finally {
    clock.restore();
  }
});

test('2->1 finger lift mid-pinch and mid-scroll causes no accidental click or drag', () => {
  // Mid-pinch
  const h = createTouchHarness({ initialMode: 'trackpad' });
  h.dispatchTouch('touchstart', [[150, 400], [250, 400]]);
  h.dispatchTouch('touchmove', [[110, 400], [290, 400]]);
  assert.ok(h.zoom.scale > 1.5);
  // Lift one finger -> still 1 touch remaining
  h.dispatchTouch('touchend', [[110, 400]]);
  assert.equal(h.touch.isTouchGestureActive(), true);
  // Remaining finger moves -> ignored (touches.length !== g.count)
  const scaleBefore = h.zoom.scale;
  h.dispatchTouch('touchmove', [[180, 450]]);
  assert.equal(h.zoom.scale, scaleBefore);
  // Lift last finger -> ends pinch cleanly without clicking
  h.dispatchTouch('touchend', []);
  assert.equal(h.touch.isTouchGestureActive(), false);
  assert.equal(h.pointerEvents.some((e) => e.action === 'down'), false);
  assert.equal(h.state.buttons, 0);

  // Mid-scroll
  h.pointerEvents.length = 0;
  h.sent.length = 0;
  h.dispatchTouch('touchstart', [[150, 400], [250, 400]]);
  h.dispatchTouch('touchmove', [[150, 430], [250, 430]]);
  assert.equal(h.sent.filter((m) => m.type === 'wheel').length, 1);
  h.dispatchTouch('touchend', [[150, 430]]);
  h.dispatchTouch('touchmove', [[150, 480]]);
  assert.equal(h.sent.filter((m) => m.type === 'wheel').length, 1);
  h.dispatchTouch('touchend', []);
  assert.equal(h.pointerEvents.some((e) => e.action === 'down'), false);
});

test('viewport resize mid-gesture keeps pinch and cursor clamping safe', () => {
  const h = createTouchHarness({ initialMode: 'trackpad', initialPos: { x: 0.9, y: 0.5 } });
  h.dispatchTouch('touchstart', [[150, 400], [250, 400]]);
  h.dispatchTouch('touchmove', [[100, 400], [300, 400]]);
  // Rotate viewport mid-pinch (400x800 -> 800x400)
  h.setStageRect({ left: 0, top: 0, width: 800, height: 400 });
  h.dispatchTouch('touchmove', [[80, 200], [320, 200]]);
  h.dispatchTouch('touchend', []);

  const { frame, viewport } = h.zoom;
  assert.ok(frame && viewport);
  assert.ok(h.state.pos.x >= 0 && h.state.pos.x <= 1);
  assert.ok(h.state.pos.y >= 0 && h.state.pos.y <= 1);
  assert.equal(h.state.buttons, 0);
});

test('trackpadGain scales monotonically with frame width and step size', () => {
  assert.equal(trackpadGain(NaN, 10), 1);
  assert.equal(trackpadGain(1000, 2), 1);
  assert.ok(trackpadGain(1200, 12) > trackpadGain(500, 12));
  assert.ok(trackpadGain(1200, 12) > trackpadGain(1200, 5));
});

test('createDesktopView handles fit vs actual pixel scaling and scroll offsets', () => {
  let resizeCb = null;
  globalThis.devicePixelRatio = 2;
  globalThis.window = {
    devicePixelRatio: 2,
    addEventListener() {},
  };
  globalThis.ResizeObserver = class {
    constructor(cb) { resizeCb = cb; }
    observe() {}
  };
  globalThis.matchMedia = () => ({ addEventListener() {} });

  const stageClasses = makeClassList();
  let scrolledTo = null;
  const stage = {
    clientWidth: 1000,
    clientHeight: 600,
    scrollLeft: 0,
    scrollTop: 0,
    classList: stageClasses,
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 1000, height: 600 }),
    scrollTo(x, y) {
      scrolledTo = [x, y];
      this.scrollLeft = x;
      this.scrollTop = y;
    },
  };
  const video = {
    videoWidth: 3840,
    videoHeight: 2160,
    style: {},
    addEventListener() {},
  };
  const extent = { hidden: true, style: {} };
  let hostScale = 2;

  const view = createDesktopView(stage, video, extent, () => hostScale);
  assert.equal(stageClasses.contains('desktopView'), true);
  assert.equal(extent.hidden, false);
  assert.equal(view.viewMode, 'fit');

  // Fit mode: min(1000/3840, 600/2160) = 1000/3840 -> 1000 x 562.5
  assert.ok(Math.abs(view.frame.width - 1000) < 1e-6);
  assert.ok(Math.abs(view.frame.height - 562.5) < 1e-6);
  assert.ok(Math.abs(view.frame.left - 10) < 1e-6);
  assert.ok(Math.abs(view.frame.top - (20 + (600 - 562.5) / 2)) < 1e-6);

  // Switch to actual mode with hostScale=2 -> 1920 x 1080
  view.setViewMode('actual');
  assert.equal(view.viewMode, 'actual');
  assert.equal(stageClasses.contains('actualPixels'), true);
  assert.deepEqual(scrolledTo, [0, 0]);
  assert.equal(view.frame.width, 1920);
  assert.equal(view.frame.height, 1080);
  assert.equal(extent.style.width, '1920px');
  assert.equal(extent.style.height, '1080px');

  // Scroll offsets shift frame.left and frame.top
  stage.scrollLeft = 120;
  stage.scrollTop = 80;
  assert.equal(view.frame.left, 10 - 120);
  assert.equal(view.frame.top, 20 - 80);

  // Fallback to devicePixelRatio when hostScale is 0
  hostScale = 0;
  globalThis.devicePixelRatio = 1.5;
  resizeCb?.();
  assert.equal(view.frame.width, 3840 / 1.5);
  assert.equal(view.frame.height, 2160 / 1.5);

  // Zero video dimensions produce null frame
  video.videoWidth = 0;
  video.videoHeight = 0;
  resizeCb?.();
  assert.equal(view.frame, null);

  // Switch back to fit mode clears actualPixels
  video.videoWidth = 1920;
  video.videoHeight = 1080;
  view.setViewMode('fit');
  assert.equal(stageClasses.contains('actualPixels'), false);
  assert.ok(Math.abs(view.frame.width - 1000) < 1e-6);
});

test('native touch maps zoomed coordinates, preserves IDs and never emits mouse events', () => {
  const h = createTouchHarness({ initialMode: 'direct' });
  h.zoom.zoomAt(2, { x: 200, y: 400 });
  h.zoom.panBy(50, 0);
  h.dispatchTouch('touchstart', [[50, 400]]);
  h.dispatchTouch('touchmove', [[250, 400]]);
  h.dispatchTouch('touchend', []);
  assert.deepEqual(h.sent, [
    { id: 1, action: 'down', x: 0.25, y: 0.5 },
    { id: 1, action: 'update', x: 0.5, y: 0.5 },
    { id: 1, action: 'up', x: 0.5, y: 0.5 },
  ]);
  assert.deepEqual(h.pointerEvents, []);
});

test('second contact cancels native touch before local pinch and suppresses remaining finger', () => {
  const h = createTouchHarness({ initialMode: 'direct' });
  h.dispatchTouch('touchstart', [[150, 400]]);
  h.dispatchTouch('touchstart', [[150, 400], [250, 400]]);
  assert.deepEqual(h.sent.map(e => e.action), ['down', 'cancel']);
  h.dispatchTouch('touchmove', [[100, 400], [300, 400]]);
  assert.equal(h.zoom.scale, 2);
  h.dispatchTouch('touchend', [[100, 400]]);
  h.dispatchTouch('touchmove', [[120, 410]]);
  h.dispatchTouch('touchend', []);
  assert.equal(h.sent.length, 2);
  h.dispatchTouch('touchstart', [[100, 400]]);
  h.touch.cancelGesture();
  h.touch.cancelGesture();
  assert.deepEqual(h.sent.map(e => e.action), ['down', 'cancel', 'down', 'cancel']);
  assert.deepEqual(h.pointerEvents, []);
});

test('native movement keeps the last sample per frame, flushes before up and ignores late moves', () => {
  const h = createTouchHarness({ initialMode: 'direct' });
  h.dispatchTouch('touchstart', [[100, 400]]);
  for (const x of [110, 120, 150]) h.dispatchTouch('touchmove', [[x, 400]]);
  assert.equal(h.sent.length, 1);
  h.frame();
  h.dispatchTouch('touchmove', [[200, 400]]);
  h.frame();
  h.dispatchTouch('touchmove', [[300, 400]]);
  h.dispatchTouch('touchend', []);
  h.dispatchTouch('touchmove', [[310, 400]]);
  h.frame();
  assert.deepEqual(h.sent.map(m => [m.action, m.x]), [
    ['down', 0.25], ['update', 0.375], ['update', 0.5], ['update', 0.75], ['up', 0.75],
  ]);
  assert.equal(h.pointerEvents.length, 0);
});

test('native pointer cancellation, pinch and teardown discard unsent motion exactly once', () => {
  for (const cancel of [h => h.pointerCancel(), h => h.touch.cancelGesture(),
                        h => h.dispatchTouch('touchstart', [[100, 400], [160, 400]])]) {
    const h = createTouchHarness({ initialMode: 'direct' });
    h.dispatchTouch('touchstart', [[100, 400]]);
    h.dispatchTouch('touchmove', [[150, 400]]);
    cancel(h);
    h.frame();
    h.dispatchTouch('touchcancel', []);
    h.dispatchTouch('touchend', []);
    assert.deepEqual(h.sent.map(m => m.action), ['down', 'cancel']);
  }
});

test('native taps use the drawn rectangle and ignore black areas in every portrait placement', () => {
  const h = createTouchHarness({ initialMode: 'direct', dpr: 3 });
  for (const [alignment, top, gap] of [['top', 0, 700], ['center', 287.5, 50], ['bottom', 575, 50]]) {
    h.zoom.setVerticalAlignment(alignment);
    h.dispatchTouch('touchstart', [[200, gap]]);
    h.dispatchTouch('touchend', []);
    assert.equal(h.sent.length, 0);
    h.dispatchTouch('touchstart', [[100, top + 112.5]]);
    h.dispatchTouch('touchend', []);
    assert.deepEqual(h.sent.map(m => [m.action, m.x, m.y]), [['down', 0.25, 0.5], ['up', 0.25, 0.5]]);
    h.sent.length = 0;
  }
});

test('both black areas pan locally after IME dismissal and the centered frame maps native taps', () => {
  const h = createTouchHarness({ initialMode: 'direct', dpr: 3 });
  const anchor = () => ({ x: 0.5, y: 0.5 });
  h.zoom.zoomAt(2, { x: 200, y: 400 });
  const original = h.zoom.frame;
  h.zoom.layoutKeyboard(true, true, anchor, true, true);
  h.setStageRect({ left: 0, top: 70, width: 400, height: 330 });
  h.setStageRect({ left: 0, top: 0, width: 400, height: 800 });
  h.zoom.layoutKeyboard(true, true, anchor, true, false);
  assert.deepEqual(h.zoom.frame, original);
  for (const [y, dx] of [[80, 40], [720, -40]]) {
    const before = h.zoom.frame;
    assert.ok(y < before.top || y > before.top + before.height);
    h.dispatchTouch('touchstart', [[100, y], [250, y]]);
    h.dispatchTouch('touchmove', [[100 + dx, y], [250 + dx, y]]);
    h.dispatchTouch('touchend', []);
    assert.equal(h.zoom.frame.left, before.left + dx);
    assert.equal(h.zoom.frame.top, original.top);
    assert.equal(h.zoom.scale, 2);
  }
  assert.equal(h.sent.length, 0);
  h.dispatchTouch('touchstart', [[200, 400]]);
  h.dispatchTouch('touchend', []);
  assert.deepEqual(h.sent.map(m => [m.action, m.x, m.y]), [['down', 0.5, 0.5], ['up', 0.5, 0.5]]);
});

test('native touch ignores letterbox taps and maps CSS positions independently of device DPI', () => {
  for (const dpr of [1, 1.5, 3]) {
    const h = createTouchHarness({ initialMode: 'direct', dpr });
    h.dispatchTouch('touchstart', [[200, 50]]);
    h.dispatchTouch('touchend', []);
    assert.equal(h.sent.length, 0);
    h.dispatchTouch('touchstart', [[200, 400]]);
    h.dispatchTouch('touchmove', [[200, 700]]);
    h.frame();
    h.dispatchTouch('touchend', []);
    assert.deepEqual(h.sent.map(m => [m.x, m.y]), [[0.5, 0.5], [0.5, 1], [0.5, 1]]);
  }
});

test('native touch dead zone accepts whole CSS pixels including Off and rejects invalid preferences', () => {
  for (const value of [0, 1, 5, 10]) assert.equal(touchDeadZone(value), value);
  for (const value of [undefined, null, NaN, -1, 2.5, 11, '5']) assert.equal(touchDeadZone(value), 4);
});

test('Windows native tap sends down and up synchronously at the original position', () => {
  const h = createTouchHarness({ initialMode: 'direct' });
  h.dispatchTouch('touchstart', [[100, 400]]);
  assert.deepEqual(h.sent, [{ id: 1, action: 'down', x: 0.25, y: 0.5 }]);
  h.dispatchTouch('touchend', [], [[101, 398]]);
  assert.deepEqual(h.sent[1], { id: 1, action: 'up', x: 0.25, y: 0.5 });
  assert.deepEqual(h.pointerEvents, []);
});

test('native hold anchors jitter through heartbeat and lift, ignoring force and contact size', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const h = createTouchHarness({ initialMode: 'direct', dpr: 3 });
  h.dispatchTouch('touchstart', [[100, 400, { force: 0.1, radiusX: 2 }]]);
  for (const [x, y] of [[100, 400], [102, 401], [97, 402], [104, 400]]) {
    h.dispatchTouch('touchmove', [[x, y, { force: 0.9, radiusX: 9, radiusY: 12 }]]);
    h.frame();
    t.mock.timers.tick(250);
  }
  h.dispatchTouch('touchend', [], [[98, 399, { force: 0 }]]);
  t.mock.timers.tick(2500);
  h.frame();
  assert.deepEqual(h.sent, ['down', 'update', 'update', 'up'].map(action =>
    ({ action, id: 1, x: 0.25, y: 0.5 })));
  assert.deepEqual(h.pointerEvents, []);
});

test('Windows slow drag crosses the initial CSS radius once, then tracks back inside it', () => {
  const prefs = { touchDeadZone: 5 };
  const h = createTouchHarness({ initialMode: 'direct', prefs, dpr: 3 });
  h.zoom.zoomAt(2, { x: 200, y: 400 });
  h.dispatchTouch('touchstart', [[200, 400]]);
  prefs.touchDeadZone = 0; // A preference change only affects the next contact.
  for (const [x, y] of [[201, 401], [202, 403], [203, 404], [204, 404], [201, 400]]) {
    h.dispatchTouch('touchmove', [[x, y]]);
    h.frame();
  }
  h.dispatchTouch('touchend', [], [[202, 400]]);
  assert.deepEqual(h.sent.map(m => [m.action, m.x]), [
    ['down', 0.5], ['update', 404 / 800], ['update', 401 / 800], ['up', 402 / 800],
  ]);
  h.sent.length = 0;
  h.dispatchTouch('touchstart', [[200, 400]]);
  h.dispatchTouch('touchmove', [[201, 400]]);
  h.dispatchTouch('touchend', [], [[202, 400]]);
  assert.deepEqual(h.sent.map(m => m.x), [0.5, 402 / 800, 402 / 800]);
});

test('Windows native flick flushes before lift and honors a crossing seen only on lift', () => {
  const h = createTouchHarness({ initialMode: 'direct' });
  h.dispatchTouch('touchstart', [[100, 400]]);
  h.dispatchTouch('touchmove', [[225, 400]]);
  h.dispatchTouch('touchend', [], [[240, 400]]);
  h.frame();
  h.dispatchTouch('touchstart', [[100, 400]]);
  h.dispatchTouch('touchend', [], [[150, 400]]);
  assert.deepEqual(h.sent.map(m => [m.action, m.x]), [
    ['down', 0.25], ['update', 0.6], ['up', 0.6], ['down', 0.25], ['up', 0.375],
  ]);
});

test('cancel or second finger during jitter sends one anchored cancel and stops heartbeat', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  for (const second of [false, true]) {
    const h = createTouchHarness({ initialMode: 'direct' });
    h.dispatchTouch('touchstart', [[100, 400]]);
    h.dispatchTouch('touchmove', [[103, 401]]);
    if (second) {
      h.dispatchTouch('touchstart', [[103, 401], [200, 400]]);
      h.dispatchTouch('touchend', [[103, 401]]);
      h.dispatchTouch('touchmove', [[150, 410]]);
    } else h.pointerCancel();
    h.dispatchTouch('touchend', [], [[150, 410]]);
    h.frame();
    t.mock.timers.tick(2500);
    assert.deepEqual(h.sent, ['down', 'cancel'].map(action => ({ id: 1, action, x: 0.25, y: 0.5 })));
    assert.deepEqual(h.pointerEvents, []);
  }
});

test('non-Windows native contact retains unfiltered motion', () => {
  const h = createTouchHarness({ initialMode: 'direct', platform: 'other', prefs: { touchDeadZone: 8 } });
  h.dispatchTouch('touchstart', [[100, 400]]);
  h.dispatchTouch('touchmove', [[101, 400]]);
  h.frame();
  h.dispatchTouch('touchend', [], [[102, 400]]);
  assert.deepEqual(h.sent.map(m => m.x), [0.25, 101 / 400, 102 / 400]);
});

test('stationary native contact is refreshed until release', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const h = createTouchHarness({ initialMode: 'direct' });
  h.dispatchTouch('touchstart', [[100, 400]]);
  t.mock.timers.tick(500);
  t.mock.timers.tick(500);
  h.dispatchTouch('touchend', []);
  t.mock.timers.tick(2500);
  assert.deepEqual(h.sent.map(m => m.action), ['down', 'update', 'update', 'up']);
});

test('stationary Trackpad hold ignores jitter, then uses normal gain from the last sample', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = createTouchHarness({ stageRect: { left: 0, top: 0, width: 1200, height: 800 } });
  const pulses = [];
  window.navigator = { vibrate: ms => pulses.push(ms) };
  h.dispatchTouch('touchstart', [[200, 400]]);
  h.dispatchTouch('touchmove', [[204, 400]]);
  h.dispatchTouch('touchmove', [[207, 400]]);
  t.mock.timers.tick(349);
  assert.deepEqual(h.pointerEvents, []);
  t.mock.timers.tick(1);
  t.mock.timers.tick(500);
  assert.deepEqual(h.pointerEvents.map(e => e.action), ['down']);
  assert.deepEqual(h.pointerEvents[0].pos, { x: 0.5, y: 0.5 });
  assert.deepEqual(pulses, [20]);
  const width = h.zoom.frame.width;
  h.dispatchTouch('touchmove', [[208, 400]]);
  assert.equal(h.state.pos.x, 0.5 + 1 / width);
  const x = h.state.pos.x;
  h.dispatchTouch('touchmove', [[222, 400]]);
  assert.equal(h.state.pos.x, x + 14 * trackpadGain(width, 14) / width);
  h.dispatchTouch('touchend', []);
  assert.deepEqual(h.pointerEvents.map(e => [e.action, e.buttons]),
    [['down', 1], ['move', 1], ['move', 1], ['up', 0]]);
  assert.deepEqual(h.pointerEvents.at(-1).pos, h.state.pos);
});

test('Trackpad cumulative motion cancels the timer, tap-drag can be disabled, hold limits apply', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const prefs = { tapDrag: false, dragHoldMs: 800 };
  const h = createTouchHarness({ prefs });
  const start = () => h.dispatchTouch('touchstart', [[200, 400]]);
  const lift = () => h.dispatchTouch('touchend', []);
  start();
  lift();
  start();
  h.dispatchTouch('touchmove', [[205, 400]]);
  h.dispatchTouch('touchmove', [[208, 400]]);
  t.mock.timers.tick(900);
  lift();
  assert.deepEqual(h.pointerEvents.map(e => e.action), ['down', 'up', 'move']);
  for (const [value, delay] of [[800, 600], [100, 200], [430, 430]]) {
    prefs.dragHoldMs = value;
    start();
    t.mock.timers.tick(delay - 1);
    assert.equal(h.state.buttons, 0);
    t.mock.timers.tick(1);
    assert.equal(h.state.buttons, 1);
    lift();
  }
});

test('Trackpad double tap clicks twice, but immediate movement on the second press starts a drag', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = createTouchHarness();
  const start = () => h.dispatchTouch('touchstart', [[200, 400]]);
  const lift = () => h.dispatchTouch('touchend', []);
  for (let n = 0; n < 2; ++n) {
    start();
    t.mock.timers.tick(70);
    lift();
    t.mock.timers.tick(60);
  }
  assert.deepEqual(h.pointerEvents.map(e => e.action), ['down', 'up', 'down', 'up']);
  t.mock.timers.tick(301);
  start();
  lift();
  t.mock.timers.tick(280);
  start();
  h.dispatchTouch('touchmove', [[214, 400]]);
  t.mock.timers.tick(500);
  h.pointerCancel();
  lift();
  assert.deepEqual(h.pointerEvents.slice(4).map(e => e.action), ['down', 'up', 'down', 'move', 'up']);
  assert.equal(h.state.buttons, 0);
});

test('second finger supersedes pending Trackpad hold and still allows scroll or right-click', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const scroll of [true, false]) {
    const h = createTouchHarness();
    h.dispatchTouch('touchstart', [[200, 400]]);
    t.mock.timers.tick(349);
    h.dispatchTouch('touchstart', [[200, 400], [260, 400]]);
    t.mock.timers.tick(500);
    assert.deepEqual(h.pointerEvents, []);
    if (scroll) h.dispatchTouch('touchmove', [[200, 420], [260, 420]]);
    h.dispatchTouch('touchend', [[200, 420]]);
    h.dispatchTouch('touchend', []);
    assert.deepEqual(h.pointerEvents.map(e => [e.action, e.button]),
      scroll ? [] : [['down', 2], ['up', 2]]);
    assert.deepEqual(h.sent.map(e => e.type), scroll ? ['wheel'] : []);
  }
});

test('tablet black bars pan locally and native taps follow the panned frame in each alignment', () => {
  const h = createTouchHarness({ initialMode: 'direct', dpr: 2,
    stageRect: { left: 0, top: 0, width: 800, height: 1200 } });
  h.zoom.zoomAt(2, { x: 400, y: 600 });
  for (const [choice, top, y, dx] of [
    ['top', 0, 1100, 40], ['center', 150, 80, -40], ['center', 150, 1100, 40], ['bottom', 300, 80, -40],
  ]) {
    h.zoom.setVerticalAlignment(choice);
    const before = h.zoom.frame;
    assert.equal(before.top, top);
    h.dispatchTouch('touchstart', [[200, y], [500, y]]);
    h.dispatchTouch('touchmove', [[200 + dx, y], [500 + dx, y]]);
    h.dispatchTouch('touchend', []);
    assert.equal(h.zoom.frame.left, before.left + dx);
    assert.equal(h.sent.length, 0);
    h.dispatchTouch('touchstart', [[h.zoom.frame.left + 800, top + 225]]);
    h.dispatchTouch('touchend', []);
    assert.deepEqual(h.sent.map(m => [m.action, m.x, m.y]), [['down', 0.5, 0.25], ['up', 0.5, 0.25]]);
    h.sent.length = 0;
  }
});

test('a touch-capable desktop layout with a primary mouse uses one vertical offset for drawing and input', () => {
  globalThis.window = { addEventListener() {} };
  globalThis.devicePixelRatio = 2;
  globalThis.matchMedia = q => ({ matches: q === '(orientation: portrait)', addEventListener() {} });
  globalThis.ResizeObserver = class { observe() {} };
  const stage = { clientWidth: 1100, clientHeight: 1500, classList: makeClassList(),
    getBoundingClientRect: () => ({ left: 5, top: 20 }), scrollTop: 0, scrollLeft: 0, scrollTo() {} };
  const video = { videoWidth: 2200, videoHeight: 1200, style: {}, addEventListener() {} };
  const view = createDesktopView(stage, video, { style: {} }, () => 0.75, true);
  view.setVerticalAlignment('bottom');
  assert.ok(stage.classList.contains('canAlignVertically'));
  assert.equal(view.frame.top, 920);
  assert.equal(video.style.transform, 'translate(0px,900px)');
  view.setViewMode('actual');
  assert.equal(stage.classList.contains('canAlignVertically'), false);
  assert.equal(view.frame.top, 20);
});
