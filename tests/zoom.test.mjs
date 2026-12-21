import test from 'node:test';
import assert from 'node:assert/strict';
import { createZoom } from '../web/zoom.js';

function createHarness({ stageRect = { left: 0, top: 0, width: 412, height: 915 }, videoWidth = 1920, videoHeight = 1080, dpr = 2.625 } = {}) {
  const windowListeners = new Map();
  const videoListeners = new Map();
  let resizeCallback = null;

  const add = (map, type, fn) => {
    if (!map.has(type)) map.set(type, new Set());
    map.get(type).add(fn);
  };
  const emit = (map, type) => {
    for (const fn of map.get(type) ?? []) fn();
  };

  let currentRect = { ...stageRect };
  const stage = {
    getBoundingClientRect: () => ({ ...currentRect }),
  };
  const classes = new Set();
  const video = {
    videoWidth,
    videoHeight,
    style: {},
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
    },
    addEventListener: (type, fn) => add(videoListeners, type, fn),
  };

  globalThis.window = {
    devicePixelRatio: dpr,
    addEventListener: (type, fn) => add(windowListeners, type, fn),
  };
  globalThis.ResizeObserver = class {
    constructor(cb) {
      resizeCallback = cb;
    }
    observe() {}
  };
  globalThis.matchMedia = () => ({
    addEventListener() {},
  });

  const view = createZoom(stage, video);

  function focalPoint() {
    const { viewport, frame } = view;
    assert.ok(frame, 'expected non-null frame');
    const cx = viewport.left + viewport.width / 2;
    const cy = viewport.top + viewport.height / 2;
    return {
      u: (cx - frame.left) / frame.width,
      v: (cy - frame.top) / frame.height,
    };
  }

  return {
    view,
    stage,
    video,
    focalPoint,
    setStageRect(next) {
      currentRect = { ...next };
      resizeCallback?.();
    },
    setVideoSize(w, h, event = 'resize') {
      video.videoWidth = w;
      video.videoHeight = h;
      emit(videoListeners, event);
    },
    triggerWindowResize() {
      emit(windowListeners, 'resize');
    },
  };
}

test('preserves scale and off-center focal point across transient 0x0 and emptied events', () => {
  const h = createHarness();
  assert.equal(h.view.scale, 1);

  // Zoom to 2.5x anchored at an off-center point.
  const anchor = { x: 310, y: 490 };
  h.view.zoomAt(2.5, anchor, anchor);
  assert.ok(Math.abs(h.view.scale - 2.5) < 1e-9);
  const before = h.focalPoint();
  assert.notEqual(before.u, 0.5);

  // Simulate Android Chrome tab-switcher: stage shrinks to 0x0 and video empties.
  h.setStageRect({ left: 0, top: 0, width: 0, height: 0 });
  assert.equal(h.view.frame, null);
  assert.equal(h.view.scale, 1);

  h.setVideoSize(0, 0, 'emptied');
  assert.equal(h.view.frame, null);
  assert.equal(h.view.scale, 1);

  // Restore viewport and video stream with the same display resolution.
  h.setStageRect({ left: 0, top: 0, width: 412, height: 915 });
  assert.equal(h.view.frame, null); // still waiting on video frames

  h.setVideoSize(1920, 1080, 'resize');
  assert.ok(h.view.frame, 'expected frame to be restored');
  assert.ok(Math.abs(h.view.scale - 2.5) < 1e-9, `expected scale ~2.5, got ${h.view.scale}`);

  const after = h.focalPoint();
  assert.ok(Math.abs(after.u - before.u) < 1e-9, `expected u=${before.u}, got ${after.u}`);
  assert.ok(Math.abs(after.v - before.v) < 1e-9, `expected v=${before.v}, got ${after.v}`);
});

test('preserves pan position across transient emptied event', () => {
  const h = createHarness();
  h.view.zoomAt(2.5, { x: 206, y: 457.5 });
  h.view.panBy(-60, -25);
  const before = h.focalPoint();

  h.setVideoSize(0, 0, 'emptied');
  assert.equal(h.view.frame, null);

  h.setVideoSize(1920, 1080, 'resize');
  assert.ok(Math.abs(h.view.scale - 2.5) < 1e-9);
  const after = h.focalPoint();
  assert.ok(Math.abs(after.u - before.u) < 1e-9);
  assert.ok(Math.abs(after.v - before.v) < 1e-9);
});

test('explicit zoom-out to 1.0 clears savedZoom', () => {
  const h = createHarness();
  h.view.zoomAt(2.5, { x: 310, y: 490 });
  assert.ok(h.view.isZoomed);

  // Explicitly zoom back out to 1.0.
  h.view.zoomAt(1, { x: 206, y: 457.5 });
  assert.equal(h.view.scale, 1);
  assert.equal(h.view.isZoomed, false);

  // Transient 0x0 / emptied -> restore should stay at 1.0 centered.
  h.setStageRect({ left: 0, top: 0, width: 0, height: 0 });
  h.setVideoSize(0, 0, 'emptied');
  h.setStageRect({ left: 0, top: 0, width: 412, height: 915 });
  h.setVideoSize(1920, 1080, 'resize');

  assert.equal(h.view.scale, 1);
  const after = h.focalPoint();
  assert.ok(Math.abs(after.u - 0.5) < 1e-9);
  assert.ok(Math.abs(after.v - 0.5) < 1e-9);
});

test('switching to a different display resolution clears savedZoom', () => {
  const h = createHarness({ videoWidth: 1920, videoHeight: 1080 });
  h.view.zoomAt(2.5, { x: 310, y: 490 });
  assert.ok(h.view.isZoomed);

  h.setVideoSize(0, 0, 'emptied');
  assert.equal(h.view.frame, null);

  // New display with a different resolution arrives.
  h.setVideoSize(2560, 1440, 'resize');
  assert.equal(h.view.scale, 1);
  const after = h.focalPoint();
  assert.ok(Math.abs(after.u - 0.5) < 1e-9);
  assert.ok(Math.abs(after.v - 0.5) < 1e-9);
});

test('IME visibility repositions a fitted frame even with unchanged stage, composer and focus', () => {
  const stageRect = { left: 0, top: 112, width: 390, height: 362 };
  const h = createHarness({ stageRect });
  const anchor = () => ({ x: 0.5, y: 0.9 });
  const centered = h.view.frame;
  const transform = h.video.style.transform;
  for (const visible of [true, false, true]) {
    h.view.layoutKeyboard(true, true, anchor, true, visible);
    if (visible) {
      assert.equal(h.view.frame.top + h.view.frame.height, 474);
    } else {
      assert.deepEqual(h.view.frame, centered);
      assert.equal(h.video.style.transform, transform);
    }
  }
  h.view.layoutKeyboard(true, false, anchor, false, true);
  assert.deepEqual(h.view.frame, centered);
});

test('last touch remains visible after resize and scroll, with no cumulative keyboard inset', () => {
  const full = { left: 0, top: 0, width: 390, height: 844 };
  const h = createHarness({ stageRect: full });
  const anchor = () => ({ x: 0.5, y: 0.84 });
  h.view.zoomAt(5, { x: 195, y: 422 });
  const original = h.view.frame;
  h.view.layoutKeyboard(true, true, anchor);
  for (const top of [0, 102, 175, 102]) {
    h.setStageRect({ left: 0, top, width: 390, height: 340 });
    h.view.layoutKeyboard(true, true, anchor);
    const { frame } = h.view;
    assert.ok(Math.abs(frame.top + frame.height * anchor().y - (top + 340 - 36)) < 1e-6);
    assert.equal(frame.width, original.width);
  }
  h.view.layoutKeyboard(false, false, anchor);
  h.setStageRect(full);
  assert.ok(Math.abs(h.view.frame.top - original.top) < 1e-6);
});

test('manual pan while composing stays within the shortened stage and survives a repeated measurement', () => {
  const h = createHarness();
  h.view.zoomAt(4, { x: 206, y: 457.5 });
  h.view.layoutKeyboard(true, true, () => ({ x: 0.5, y: 0.25 }));
  h.setStageRect({ left: 0, top: 60, width: 412, height: 300 });
  h.view.panBy(0, -10000);
  h.triggerWindowResize();
  const { frame } = h.view;
  assert.ok(Math.abs(frame.top + frame.height - 360) < 1e-6);
  h.view.layoutKeyboard(false, false);
  h.setStageRect({ left: 0, top: 0, width: 412, height: 915 });
  assert.ok(h.view.frame.top + h.view.frame.height >= 915);
});

test('a short landscape viewport pans a previously fitted video to the last touch, then restores fit', () => {
  const full = { left: 0, top: 0, width: 844, height: 390 };
  const h = createHarness({ stageRect: full });
  const width = h.view.frame.width;
  const anchor = () => ({ x: 0.5, y: 0.8 });
  h.view.layoutKeyboard(true, true, anchor, true);
  h.setStageRect({ ...full, top: 38, height: 120 });
  const { frame } = h.view;
  assert.ok(Math.abs(frame.width - width) < 1e-6);
  assert.ok(Math.abs(frame.top + frame.height * 0.8 - (38 + 120 - 30)) < 1e-6);
  h.view.layoutKeyboard(false, false);
  h.setStageRect(full);
  assert.equal(h.view.scale, 1);
});

test('1:1 maps source to device pixels through rotation, pan, resize and return to fit', () => {
  const h = createHarness({ dpr: 3, stageRect: { left: 0, top: 0, width: 430, height: 932 } });
  h.view.setPixelPerfect(true);
  assert.equal(h.view.frame.width * 3, 1920);
  assert.equal(h.view.frame.height * 3, 1080);
  assert.equal(h.video.style.width, '640px');
  assert.match(h.video.style.transform, /scale\(1\)/);
  h.view.panBy(3.14, 0);
  assert.ok(Number.isInteger(h.view.frame.left * 3));
  h.setStageRect({ left: 0, top: 0, width: 932, height: 430 });
  assert.equal(h.view.frame.width * 3, 1920);
  assert.ok(h.view.scale < 1);
  h.setVideoSize(1280, 720);
  assert.equal(h.view.frame.width * 3, 1280);
  h.view.setPixelPerfect(false);
  assert.equal(h.view.scale, 1);
  assert.ok(h.view.frame.width > 1280 / 3);
  h.view.setPixelPerfect(true);
  h.view.zoomAt(2, { x: 466, y: 215 });
  assert.equal(h.view.pixelPerfect, false);
  assert.equal(h.view.scale, 2);
});

test('1:1 holds the cursor target above Send Text and restores the previous pan on close', () => {
  const full = { left: 0, top: 0, width: 430, height: 932 };
  const h = createHarness({ dpr: 3, stageRect: full });
  h.view.setPixelPerfect(true);
  h.view.panBy(20, 0);
  const original = h.view.frame;
  const target = { x: 0.95, y: 0.95 };
  h.view.layoutKeyboard(true, true, () => target, true);
  h.setStageRect({ left: 0, top: 110, width: 430, height: 280 });
  const f = h.view.frame;
  assert.deepEqual([f.width * 3, f.height * 3], [1920, 1080]);
  assert.ok(f.left + f.width * target.x <= 430);
  assert.ok(f.top + f.height * target.y <= 390);
  h.view.layoutKeyboard(false, false, () => target);
  h.setStageRect(full);
  assert.deepEqual(h.view.frame, original);
});
