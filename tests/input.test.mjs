import test from 'node:test';
import assert from 'node:assert/strict';
import { inputSender, installInput } from '../web/input.js';
import { bindKeys } from '../web/keyboard.js';
import { inputProtocol } from '../web/input-protocol.js';
import { trackpadGain } from '../web/input-touch.js';

function createStageHarness(extraOpts = {}) {
  const listeners = new Map();
  const documentListeners = new Map();
  const windowListeners = new Map();
  const add = (map, type, fn) => {
    if (!map.has(type)) map.set(type, new Set());
    map.get(type).add(fn);
  };
  const emit = (map, type, event) => {
    for (const fn of map.get(type) ?? []) fn(event);
  };

  globalThis.window = {
    innerWidth: 1280,
    scrollX: 0, scrollY: 0,
    innerHeight: 720,
    addEventListener: (type, fn) => add(windowListeners, type, fn),
    removeEventListener() {},
  };
  globalThis.document = {
    hidden: false,
    activeElement: null,
    getElementById: () => null,
    addEventListener: (type, fn) => add(documentListeners, type, fn),
    removeEventListener() {},
  };
  globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

  const stage = {
    style: {},
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener: (type, fn) => add(listeners, type, fn),
    removeEventListener() {},
    setPointerCapture() {},
    releasePointerCapture() {},
    hasPointerCapture: () => false,
    focus() {},
    contains: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
  };

  const sent = [];
  const input = installInput({
    stage,
    zoom: {
      frame: { left: 0, top: 0, width: 1280, height: 720 },
      viewport: { left: 0, top: 0, right: 1280, bottom: 720, width: 1280, height: 720 },
      scale: 1,
      isZoomed: false,
      view: { scale: 1, frame: { left: 0, top: 0, width: 1280, height: 720 } },
      clientToRemote: () => ({ x: 0.5, y: 0.5 }),
      clientToFrame: () => ({ x: 0.5, y: 0.5 }),
    },
    touchViewer: false,
    touchCursor: null,
    send: (msg) => sent.push(msg),
    mode: () => 'direct',
    ...extraOpts,
  });

  function dispatchKey(type, props) {
    let prevented = false;
    const event = {
      type,
      code: '',
      key: '',
      keyCode: 0,
      isComposing: false,
      repeat: false,
      shiftKey: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      preventDefault() { prevented = true; },
      ...props,
    };
    emit(listeners, type, event);
    return { prevented };
  }

  function dispatchPaste() {
    globalThis.document.activeElement = stage;
    emit(windowListeners, 'paste', {
      preventDefault() {},
      clipboardData: { files: [], items: [], getData: () => '' },
    });
  }

  function dispatchStage(type, props = {}) {
    let prevented = false;
    const event = {
      type,
      target: stage,
      clientX: 640,
      clientY: 360,
      button: 0,
      detail: 1,
      shiftKey: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      preventDefault() { prevented = true; },
      ...props,
    };
    emit(listeners, type, event);
    return { prevented };
  }

  function dispatchWindow(type, props = {}) {
    let prevented = false;
    const event = {
      type,
      target: stage,
      clientX: 640,
      clientY: 360,
      button: 0,
      detail: 1,
      shiftKey: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      preventDefault() { prevented = true; },
      ...props,
    };
    emit(windowListeners, type, event);
    return { prevented };
  }

  const dispatchDocument = type => emit(documentListeners, type, { type });
  return { sent, input, stage, dispatchKey, dispatchPaste, dispatchStage, dispatchWindow, dispatchDocument };
}

test('hardwareKey forwards Chromium dead keys (keyCode 229, key === "Dead")', () => {
  const { sent, dispatchKey } = createStageHarness();

  const down = dispatchKey('keydown', { code: 'Quote', key: 'Dead', keyCode: 229, isComposing: false });
  const up = dispatchKey('keyup', { code: 'Quote', key: 'Dead', keyCode: 229, isComposing: false });

  assert.equal(down.prevented, true);
  assert.equal(up.prevented, true);
  assert.deepEqual(sent.map((e) => [e.type, e.action, e.code]), [
    ['key', 'down', 'Quote'],
    ['key', 'up', 'Quote'],
  ]);
});

test('hardwareKey forwards IME Process/229 and isComposing physical keys on #stage', async () => {
  const clipboardActions = [];
  let pasteSynced = 0;
  const { sent, dispatchKey, dispatchWindow } = createStageHarness({
    onBeforePaste: async () => { pasteSynced++; return true; },
    onRemoteClipboardAction: () => { clipboardActions.push('copy-or-cut'); },
  });

  // Process/229 down, repeat, and up emit matching frames and preventDefault
  const pDown = dispatchKey('keydown', { code: 'KeyA', key: 'Process', keyCode: 229, isComposing: false });
  const pRepeat = dispatchKey('keydown', { code: 'KeyA', key: 'Process', keyCode: 229, isComposing: false, repeat: true });
  const pUp = dispatchKey('keyup', { code: 'KeyA', key: 'Process', keyCode: 229, isComposing: false });
  assert.equal(pDown.prevented, true);
  assert.equal(pRepeat.prevented, true);
  assert.equal(pUp.prevented, true);

  // isComposing down/up and cross-IME-switch transitions
  const cDown = dispatchKey('keydown', { code: 'KeyB', key: 'b', keyCode: 66, isComposing: true });
  const cUp = dispatchKey('keyup', { code: 'KeyB', key: 'b', keyCode: 66, isComposing: false });
  const nDown = dispatchKey('keydown', { code: 'KeyC', key: 'c', keyCode: 67, isComposing: false });
  const nUp = dispatchKey('keyup', { code: 'KeyC', key: 'Process', keyCode: 229, isComposing: true });
  assert.equal(cDown.prevented, true);
  assert.equal(cUp.prevented, true);
  assert.equal(nDown.prevented, true);
  assert.equal(nUp.prevented, true);

  assert.deepEqual(sent.map((e) => [e.action, e.code, e.repeat]), [
    ['down', 'KeyA', false],
    ['down', 'KeyA', true],
    ['up', 'KeyA', false],
    ['down', 'KeyB', false],
    ['up', 'KeyB', false],
    ['down', 'KeyC', false],
    ['up', 'KeyC', false],
  ]);

  // Empty / Unidentified code is ignored and not prevented; stray IME keyup emits no up
  sent.length = 0;
  assert.equal(dispatchKey('keydown', { code: '', key: 'Process', keyCode: 229, isComposing: true }).prevented, false);
  assert.equal(dispatchKey('keydown', { code: 'Unidentified', key: 'Process', keyCode: 229, isComposing: false }).prevented, false);
  dispatchKey('keyup', { code: 'KeyZ', key: 'Process', keyCode: 229, isComposing: true });
  assert.equal(sent.length, 0);

  // blur / releaseAll releases IME-held keys; late keyup emits no duplicate up
  dispatchKey('keydown', { code: 'KeyD', key: 'Process', keyCode: 229, isComposing: false });
  dispatchWindow('blur');
  dispatchKey('keyup', { code: 'KeyD', key: 'Process', keyCode: 229, isComposing: false });
  assert.deepEqual(sent.map((e) => [e.action, e.code]), [
    ['down', 'KeyD'],
    ['up', 'KeyD'],
  ]);

  // Shortcuts marked Process/229 still invoke clipboard hooks
  sent.length = 0;
  dispatchKey('keydown', { code: 'KeyC', key: 'Process', keyCode: 229, ctrlKey: true });
  dispatchKey('keyup', { code: 'KeyC', key: 'Process', keyCode: 229, ctrlKey: true });
  dispatchKey('keydown', { code: 'KeyV', key: 'Process', keyCode: 229, ctrlKey: true });
  dispatchKey('keyup', { code: 'KeyV', key: 'Process', keyCode: 229, ctrlKey: true });
  await new Promise((r) => setTimeout(r, 110));
  assert.equal(clipboardActions.length, 1);
  assert.equal(pasteSynced, 1);
  assert.deepEqual(sent.map((e) => [e.action, e.code]), [
    ['down', 'KeyC'],
    ['up', 'KeyC'],
    ['down', 'KeyV'],
    ['up', 'KeyV'],
  ]);
});

test('trackpadGain scales smoothly by frame width while preserving micro-move precision', () => {
  // Portrait phone (<= 450px): always 1.0 regardless of swipe speed
  assert.equal(trackpadGain(390, 0), 1);
  assert.equal(trackpadGain(390, 2), 1);
  assert.equal(trackpadGain(390, 15), 1);
  assert.equal(trackpadGain(450, 20), 1);

  // Large screen / zoomed (1100px): micro-move stays 1.0, fast swipe reaches 1.45
  assert.equal(trackpadGain(1100, 2), 1);
  assert.equal(trackpadGain(1100, 3), 1);
  assert.equal(trackpadGain(1100, 15), 1.45);
  assert.equal(trackpadGain(1600, 20), 1.45);

  // Mid-size screen (775px): fast swipe hits midpoint 1.225
  assert.equal(trackpadGain(775, 15), 1.225);

  // Zero delta and non-finite inputs: 1.0 and never NaN
  assert.equal(trackpadGain(1100, 0), 1);
  assert.equal(trackpadGain(NaN, 0), 1);
  assert.equal(trackpadGain(390, NaN), 1);
});

test('mouse emulation double tap sends host click counts at normalized coordinates', () => {
  const { dispatchStage, sent } = createStageHarness({ touchViewer: true, mode: () => 'mouse' });
  for (let i = 0; i < 2; i++) {
    dispatchStage('touchstart', { targetTouches: [{ clientX: 320, clientY: 540 }] });
    dispatchStage('touchend', { targetTouches: [] });
  }
  assert.deepEqual(sent.map(e => [e.action, e.buttons, e.clickCount]), [
    ['down', 1, 1], ['up', 0, 1], ['down', 1, 2], ['up', 0, 2],
  ]);
  assert.ok(sent.every(e => e.x === 0.25 && e.y === 0.75));
});

test('hardwareKey triggers clipboard sync for Ctrl+Shift+C/V and ignores Meta+Shift+C/V', async () => {
  let pasteCount = 0;
  let copyCount = 0;
  const { dispatchKey } = createStageHarness({
    onBeforePaste: async () => { pasteCount++; },
    onRemoteClipboardAction: async () => { copyCount++; },
  });

  dispatchKey('keydown', { code: 'KeyV', ctrlKey: true, shiftKey: true });
  dispatchKey('keydown', { code: 'KeyC', ctrlKey: true, shiftKey: true });
  dispatchKey('keydown', { code: 'KeyX', ctrlKey: true, shiftKey: true });
  dispatchKey('keydown', { code: 'KeyV', metaKey: true, shiftKey: true });
  dispatchKey('keydown', { code: 'KeyC', metaKey: true, shiftKey: true });
  dispatchKey('keydown', { code: 'KeyV', ctrlKey: true, altKey: true });
  dispatchKey('keydown', { code: 'KeyC', ctrlKey: true, altKey: true });
  dispatchKey('keydown', { code: 'KeyV', metaKey: true });
  dispatchKey('keydown', { code: 'KeyC', metaKey: true });

  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(pasteCount, 2);
  assert.equal(copyCount, 3);
});

test('releaseAll cancels pending paced moves, wheels, and settle timers on inputSender', async () => {
  const relFrames = [];
  const unrelFrames = [];
  const channel = {
    readyState: 'open',
    bufferedAmount: 0,
    send(data) {
      relFrames.push(new Uint8Array(data.slice ? data.slice(0) : data));
    },
  };
  const mouseChannel = {
    readyState: 'open',
    bufferedAmount: 0,
    send(data) {
      unrelFrames.push(new Uint8Array(data.slice ? data.slice(0) : data));
    },
  };
  const sender = inputSender(channel, mouseChannel);
  const { input } = createStageHarness({ send: sender });

  sender({ type: 'pointer', action: 'move', button: 0, buttons: 0, x: 0.2, y: 0.2, modifiers: 0 });
  sender({ type: 'pointer', action: 'move', button: 0, buttons: 0, x: 0.205, y: 0.205, modifiers: 0 });
  channel.bufferedAmount = 64;
  sender({ type: 'wheel', x: 0.2, y: 0.2, dx: 0, dy: 20, modifiers: 0 });
  assert.equal(unrelFrames.length, 1);
  assert.equal(relFrames.length, 1);
  assert.equal(relFrames[0][0], 0x01);

  input.releaseAll({ cancelPaste: true });
  channel.bufferedAmount = 0;
  channel.onbufferedamountlow?.();
  mouseChannel.onbufferedamountlow?.();
  await new Promise((resolve) => setTimeout(resolve, 40));

  assert.equal(unrelFrames.length, 1);
  assert.equal(relFrames.length, 1);
});

test('releaseAll cancels pending sender timers through production wrapper callback', async () => {
  const relFrames = [];
  const unrelFrames = [];
  const channel = {
    readyState: 'open',
    bufferedAmount: 0,
    send(data) {
      relFrames.push(new Uint8Array(data.slice ? data.slice(0) : data));
    },
  };
  const mouseChannel = {
    readyState: 'open',
    bufferedAmount: 0,
    send(data) {
      unrelFrames.push(new Uint8Array(data.slice ? data.slice(0) : data));
    },
  };
  const current = { sendInput: inputSender(channel, mouseChannel) };
  const { input } = createStageHarness({
    send: (data) => current?.sendInput(data) ?? false,
    cancelPending: () => current?.sendInput.cancelPending?.(),
  });

  current.sendInput({ type: 'pointer', action: 'move', button: 0, buttons: 0, x: 0.2, y: 0.2, modifiers: 0 });
  current.sendInput({ type: 'pointer', action: 'move', button: 0, buttons: 0, x: 0.205, y: 0.205, modifiers: 0 });
  channel.bufferedAmount = 64;
  current.sendInput({ type: 'wheel', x: 0.2, y: 0.2, dx: 0, dy: 20, modifiers: 0 });
  assert.equal(unrelFrames.length, 1);
  assert.equal(relFrames.length, 1);
  assert.equal(relFrames[0][0], 0x01);

  input.releaseAll({ cancelPaste: true });
  channel.bufferedAmount = 0;
  channel.onbufferedamountlow?.();
  mouseChannel.onbufferedamountlow?.();
  await new Promise((resolve) => setTimeout(resolve, 40));

  assert.equal(unrelFrames.length, 1);
  assert.equal(relFrames.length, 1);
});

test('only the active reliable channel releases latched modifiers and repeats on close', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const previous = new EventTarget();
  const current = new EventTarget();
  current.readyState = 'open';
  current.send = () => {};
  inputSender(previous);
  const { input } = createStageHarness({ send: inputSender(current) });

  latch(input, 'ShiftLeft');
  tap(input, 'AltLeft', 250);
  input.pressKey('KeyZ');
  previous.dispatchEvent(new Event('close'));
  assert.equal(input.hasModifier('ShiftLeft'), true);

  current.readyState = 'closed';
  current.dispatchEvent(new Event('close'));
  assert.equal(input.hasModifier('ShiftLeft'), false);
  assert.equal(input.hasModifier('AltLeft'), false);
  current.readyState = 'open';
  current.send = () => assert.fail('repeat survived close');
  t.mock.timers.tick(1000);
  input.releaseKey('KeyZ');
});

test('mouse side buttons (3/4) cancel browser navigation and emit paired down/up events', () => {
  const { sent, dispatchStage, dispatchWindow } = createStageHarness();

  for (const [button, bit] of [[3, 8], [4, 16]]) {
    sent.length = 0;
    const down = dispatchStage('mousedown', { button, clientX: 640, clientY: 360 });
    const up = dispatchWindow('mouseup', { button, clientX: 640, clientY: 360 });
    const aux = dispatchStage('auxclick', { button });

    assert.equal(down.prevented, true);
    assert.equal(up.prevented, true);
    assert.equal(aux.prevented, true);
    assert.deepEqual(sent.map((e) => [e.type, e.action, e.button, e.buttons]), [
      ['pointer', 'down', button, bit],
      ['pointer', 'up', button, 0],
    ]);
  }
});

test('mouse side buttons handle outside-viewport release, letterbox, blur/close, and out-of-range', () => {
  const { sent, input, dispatchStage, dispatchWindow } = createStageHarness({
    zoom: {
      frame: { left: 100, top: 0, width: 1080, height: 720 },
      viewport: { left: 0, top: 0, right: 1280, bottom: 720, width: 1280, height: 720 },
      scale: 1,
      isZoomed: false,
      view: { scale: 1, frame: { left: 100, top: 0, width: 1080, height: 720 } },
      clientToRemote: () => ({ x: 0.5, y: 0.5 }),
      clientToFrame: () => ({ x: 0.5, y: 0.5 }),
    },
  });

  // Letterbox press inside stage cancels navigation without emitting remote event
  const letterbox = dispatchStage('mousedown', { button: 3, clientX: 10, clientY: 360 });
  assert.equal(letterbox.prevented, true);
  assert.equal(sent.length, 0);

  // Outside-viewport release still cancels navigation and releases held side button
  const down = dispatchStage('mousedown', { button: 3, clientX: 640, clientY: 360 });
  const outsideUp = dispatchWindow('mouseup', { button: 3, clientX: 2000, clientY: 360, target: {} });
  assert.equal(down.prevented, true);
  assert.equal(outsideUp.prevented, true);
  assert.deepEqual(sent.map((e) => [e.action, e.button, e.buttons]), [
    ['down', 3, 8],
    ['up', 3, 0],
  ]);

  // Blur releases held button 4; stray mouseup on stage cancels navigation without duplicate up
  sent.length = 0;
  dispatchStage('mousedown', { button: 4, clientX: 640, clientY: 360 });
  dispatchWindow('blur');
  const strayUp = dispatchWindow('mouseup', { button: 4, clientX: 640, clientY: 360 });
  assert.equal(strayUp.prevented, true);
  assert.deepEqual(sent.map((e) => [e.action, e.button, e.buttons]), [
    ['down', 4, 16],
    ['up', 4, 0],
  ]);

  // Out-of-range buttons are ignored
  sent.length = 0;
  assert.equal(dispatchStage('mousedown', { button: -1 }).prevented, false);
  assert.equal(dispatchStage('mousedown', { button: 5 }).prevented, false);
  assert.equal(sent.length, 0);

  // Channel close clears held side-button state; stray mouseup cancels navigation cleanly
  const channel = new EventTarget();
  channel.readyState = 'open';
  const closeSent = [];
  channel.send = (d) => closeSent.push(d);
  const closedHarness = createStageHarness({ send: inputSender(channel) });
  closedHarness.dispatchStage('mousedown', { button: 3, clientX: 640, clientY: 360 });
  const countBeforeClose = closeSent.length;
  channel.readyState = 'closed';
  channel.dispatchEvent(new Event('close'));
  const postCloseUp = closedHarness.dispatchWindow('mouseup', { button: 3, clientX: 640, clientY: 360 });
  assert.equal(postCloseUp.prevented, true);
  assert.equal(closeSent.length, countBeforeClose);
});

test('Windows SAS hotkey Ctrl+Alt+End / Ctrl+Alt+Delete releases modifiers and sends sas', () => {
  const { sent, dispatchKey } = createStageHarness({
    getHost: () => ({ platform: 'windows' }),
  });

  dispatchKey('keydown', { code: 'ControlLeft', ctrlKey: true });
  dispatchKey('keydown', { code: 'AltLeft', ctrlKey: true, altKey: true });
  sent.length = 0;

  const endRes = dispatchKey('keydown', { code: 'End', ctrlKey: true, altKey: true });
  assert.equal(endRes.prevented, true);
  assert.deepEqual(sent.map((e) => (e.type === 'key' ? [e.type, e.action, e.code] : [e.type])), [
    ['key', 'up', 'ControlLeft'],
    ['key', 'up', 'AltLeft'],
    ['sas'],
  ]);

  // Repeat does not re-send SAS
  sent.length = 0;
  const repeatRes = dispatchKey('keydown', { code: 'End', ctrlKey: true, altKey: true, repeat: true });
  assert.equal(repeatRes.prevented, true);
  assert.equal(sent.length, 0);

  // Ctrl+Alt+Delete also triggers SAS
  const delRes = dispatchKey('keydown', { code: 'Delete', ctrlKey: true, altKey: true });
  assert.equal(delRes.prevented, true);
  assert.deepEqual(sent, [{ type: 'sas' }]);

  // Meta+Ctrl+Alt+End does not trigger SAS
  sent.length = 0;
  dispatchKey('keydown', { code: 'End', ctrlKey: true, altKey: true, metaKey: true });
  assert.equal(sent.some((e) => e.type === 'sas'), false);
});

test('Non-Windows host passes Ctrl+Alt+End and Ctrl+Alt+Delete through as normal keys', () => {
  for (const platform of ['macos', 'linux']) {
    const { sent, dispatchKey } = createStageHarness({
      getHost: () => ({ platform }),
    });
    dispatchKey('keydown', { code: 'End', ctrlKey: true, altKey: true });
    dispatchKey('keydown', { code: 'Delete', ctrlKey: true, altKey: true });
    assert.equal(sent.some((e) => e.type === 'sas'), false);
    assert.deepEqual(sent.map((e) => [e.type, e.action, e.code]), [
      ['key', 'down', 'End'],
      ['key', 'down', 'Delete'],
    ]);
  }
});

function tap(input, code, start, duration = 50) {
  input.pressKey(code, start);
  input.releaseKey(code, false, start + duration);
}
function latch(input, code, start = 0) {
  tap(input, code, start);
  tap(input, code, start + 100);
}

test('every modifier waits for a valid lift, including after two seconds', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  for (const code of ['ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight']) {
    const { input, sent } = createStageHarness();
    const deck = new EventTarget();
    deck.dataset = { code };
    deck.closest = () => deck;
    deck.classList = { contains: () => false, remove() {}, add() { assert.fail('unexpected press style'); } };
    deck.setPointerCapture = () => {};
    document.elementFromPoint = x => x < 20 ? deck : null;
    bindKeys(deck, input);
    const fire = (type, x = 10) => {
      const event = Object.assign(new Event(type), { button: 0, pointerId: 1, clientX: x, clientY: 2 });
      Object.defineProperty(event, 'timeStamp', { value: Date.now() });
      deck.dispatchEvent(event);
    };
    for (const type of ['pointercancel', 'lostpointercapture', 'pointerup']) {
      fire('pointerdown');
      fire(type, 40);
      fire('pointerup');
      assert.equal(input.modifierState(code), 'off');
    }
    fire('pointerdown');
    t.mock.timers.tick(2000);
    assert.equal(sent.length, 0);
    assert.equal(input.hasModifier(code), false);
    fire('pointerup');
    assert.equal(input.modifierState(code), 'one-shot');
    assert.deepEqual(sent.map(e => e.action), ['down']);
    fire('pointerdown');
    fire('pointercancel');
    assert.equal(input.modifierState(code), 'one-shot');
    t.mock.timers.tick(301);
    fire('pointerdown');
    fire('pointerup');
    assert.equal(input.modifierState(code), 'off');
    assert.deepEqual(sent.map(e => e.action), ['down', 'up']);
  }
});

test('one-shot paste preserves the entire chord on the wire', () => {
  const { input, sent } = createStageHarness();
  tap(input, 'ControlLeft', 0);
  tap(input, 'KeyV', 100);
  assert.deepEqual(sent.map(e => [e.code, e.action]), [
    ['ControlLeft', 'down'], ['KeyV', 'down'], ['KeyV', 'up'], ['ControlLeft', 'up'],
  ]);
});

test('double tap at the boundary upgrades the first down without another wire event', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { input, sent } = createStageHarness();
  tap(input, 'ControlRight', 0);
  assert.equal(sent.length, 1);
  tap(input, 'ControlRight', 300);
  assert.equal(sent.length, 1);
  t.mock.timers.tick(5000);
  for (const time of [6000, 6500, 7000]) tap(input, 'KeyC', time);
  assert.equal(input.modifierState('ControlRight'), 'latched');
  tap(input, 'ControlRight', 7500);
  assert.deepEqual(sent.map(e => e.modifiers), [2, 2, 2, 2, 2, 2, 2, 0]);
});

test('one-shots survive Fn and clear together after the first matching non-modifier up', () => {
  for (const code of ['Backspace', 'Enter', 'ArrowUp', 'F1', 'Space', 'KeyA', 'Numpad5', 'ContextMenu']) {
    const { input, sent } = createStageHarness();
    tap(input, 'ControlLeft', 0);
    tap(input, 'ShiftRight', 100);
    input.releaseLayerKeys();
    input.pressKey(code, 200);
    assert.ok(input.hasModifier('ControlLeft') && input.hasModifier('ShiftRight'));
    input.releaseKey(code, false, 250);
    assert.deepEqual(sent.map(e => e.modifiers), [2, 3, 3, 3, 1, 0]);
    assert.deepEqual(sent.map(e => e.action), ['down', 'down', 'down', 'up', 'up', 'up']);
  }
});

test('a later release cannot consume a modifier armed after the press began', () => {
  const { input, sent } = createStageHarness();
  tap(input, 'ControlLeft', 0);
  input.pressKey('Numpad7', 75);
  tap(input, 'ShiftLeft', 100);
  input.releaseKey('Numpad7', false, 160);
  assert.equal(sent.at(-2).code, 'Numpad7');
  assert.equal(input.modifierState('ShiftLeft'), 'one-shot');
  assert.equal(input.hasModifier('ControlLeft'), false);
  tap(input, 'Home', 250);
  assert.equal(input.hasModifier('ShiftLeft'), false);
});

test('remote mouse, trackpad and native taps consume one-shots after up and retain latches', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  for (const mode of ['mouse', 'trackpad', 'direct']) {
    const { input, sent, dispatchStage, dispatchWindow } = createStageHarness({
      touchViewer: true, mode: () => mode, getProtocol: () => ({ contact: e => sent.push(e) }),
    });
    latch(input, 'ControlLeft');
    tap(input, 'ShiftRight', 200);
    if (mode === 'mouse') {
      dispatchStage('mousedown');
      assert.equal(sent.at(-1).modifiers, 3);
      dispatchWindow('mouseup');
    } else {
      dispatchStage('touchstart', { targetTouches: [{ identifier: 4, clientX: 40, clientY: 40 }] });
      dispatchStage('touchend', { targetTouches: [] });
    }
    assert.deepEqual(sent.map(e => e.action), ['down', 'down', 'down', 'up', 'up']);
    assert.equal(sent.at(-1).code, 'ShiftRight');
    assert.equal(input.modifierState('ControlLeft'), 'latched');
    tap(input, 'AltRight', 400);
    tap(input, 'Tab', 500);
    assert.equal(sent.at(-1).modifiers, 2);
    input.releaseAll();
  }
});

test('cancelled or scrolling native touches leave the next tap armed', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { input, dispatchStage } = createStageHarness({
    touchViewer: true, getProtocol: () => ({ contact: () => true }),
  });
  const event = { targetTouches: [{ identifier: 1, clientX: 35, clientY: 45 }] };
  tap(input, 'AltLeft', 0);
  dispatchStage('touchstart', event);
  dispatchStage('touchcancel');
  dispatchStage('touchstart', event);
  dispatchStage('touchend', { targetTouches: [], changedTouches: [{ identifier: 1, clientX: 35, clientY: 105 }] });
  assert.equal(input.modifierState('AltLeft'), 'one-shot');
  dispatchStage('touchstart', event);
  dispatchStage('touchend', { targetTouches: [] });
  assert.equal(input.hasModifier('AltLeft'), false);
});

test('multiple latches survive keys and Fn, releasing each leaves the others down', () => {
  const { input, sent } = createStageHarness();
  const codes = ['ControlLeft', 'AltRight', 'ShiftLeft', 'ShiftRight'];
  codes.forEach((code, i) => latch(input, code, i * 250));
  input.releaseLayerKeys();
  tap(input, 'Home', 1100);
  assert.equal(sent.at(-1).modifiers, 7);
  assert.ok(codes.every(code => input.modifierState(code) === 'latched'));
  for (const [i, code] of codes.entries()) {
    tap(input, code, 1200 + i * 100);
    assert.equal(sent.at(-1).action, 'up');
    assert.equal(sent.at(-1).modifiers, [5, 1, 1, 0][i]);
    assert.ok(codes.slice(i + 1).every(code => input.modifierState(code) === 'latched'));
  }
});

test('Win still clears after one chord', () => {
  const { input, sent } = createStageHarness();
  tap(input, 'MetaLeft', 600);
  tap(input, 'KeyR', 700);
  assert.equal(input.hasModifier('MetaLeft'), false);
  assert.equal(sent.at(-1).modifiers, 0);
});

test('virtual key repeat stops on cancellation and backgrounding', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { input, sent, dispatchWindow } = createStageHarness();
  for (const code of ['Backspace', 'ArrowLeft', 'IntlBackslash', 'NumpadMultiply', 'KeyA']) {
    input.pressKey(code);
    t.mock.timers.tick(450);
    assert.equal(sent.at(-1).repeat, true);
    if (code === 'KeyA') dispatchWindow('blur');
    else input.releaseKey(code, true);
    t.mock.timers.tick(500);
    assert.equal(sent.at(-1).action, 'up');
  }
});

test('virtual Ctrl+Alt+Delete uses the Windows secure attention request', () => {
  const { input, sent } = createStageHarness({ getHost: () => ({ platform: 'windows' }) });
  latch(input, 'ControlLeft');
  latch(input, 'AltRight', 250);
  tap(input, 'Delete', 500);
  assert.equal(sent.at(-1).type, 'sas');
  assert.equal(sent.some(e => e.code === 'Delete'), false);
  assert.equal(input.hasModifier('ControlLeft'), false);
});

test('window blur releases native touch and all held virtual keys once', () => {
  const contacts = [];
  const { input, sent, dispatchStage, dispatchWindow } = createStageHarness({
    touchViewer: true, getProtocol: () => ({ contact: event => contacts.push(event) }),
  });
  dispatchStage('touchstart', { targetTouches: [{ identifier: 4, clientX: 40, clientY: 40 }] });
  tap(input, 'ShiftLeft', 0);
  input.pressKey('KeyR');
  dispatchWindow('blur');
  input.releaseAll();
  assert.deepEqual(contacts.map(c => c.action), ['down', 'cancel']);
  assert.deepEqual(sent.filter(e => e.action === 'up').map(e => e.code).sort(), ['KeyR','ShiftLeft']);
});

for (const reason of ['disconnect', 'keys disabled', 'visibilitychange', 'pagehide', 'blur', 'keyboard hide']) {
  test(reason + ' releases all held and latched keys and stops repeats', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { input, sent, dispatchWindow, dispatchDocument } = createStageHarness();
    input.setCapabilities({ keys: true });
    latch(input, 'ControlRight');
    latch(input, 'AltLeft', 250);
    sent.length = 0;
    tap(input, 'ShiftLeft', 500);
    input.pressKey('Backspace');
    input.pressKey('AltRight');
    if (reason === 'disconnect') input.setCapabilities(null);
    else if (reason === 'keyboard hide') input.releaseAll();
    else if (reason === 'keys disabled') input.setCapabilities({ keys: false });
    else if (reason === 'visibilitychange') {
      dispatchDocument(reason);
      assert.equal(sent.length, 2);
      document.hidden = true;
      dispatchDocument(reason);
    } else dispatchWindow(reason);
    assert.equal(input.hasModifier('ControlRight'), false);
    assert.equal(input.hasModifier('ShiftLeft'), false);
    assert.deepEqual(sent.filter(e => e.action === 'up').map(e => e.code).sort(),
      ['AltLeft', 'Backspace', 'ControlRight', 'ShiftLeft']);
    input.releaseKey('Backspace');
    input.releaseKey('AltRight');
    assert.equal(input.hasModifier('AltRight'), false);
    input.releaseAll();
    t.mock.timers.tick(1000);
    assert.equal(sent.length, 6);
  });
}

test('Win keeps its original duration behavior', t => {
  const { input, sent } = createStageHarness();
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  input.pressKey('MetaLeft');
  now += 500;
  input.releaseKey('MetaLeft');
  assert.equal(input.hasModifier('MetaLeft'), false);
  assert.deepEqual(sent.map(e => e.action), ['down', 'up']);
});

test('disconnect and display changes terminate native contact and discard late updates', () => {
  for (const next of [null, { nativeTouch: true, keys: true, epoch: 2 }]) {
    const contacts = [];
    const { input, dispatchStage } = createStageHarness({
      touchViewer: true, getProtocol: () => ({ contact: event => contacts.push(event) }),
    });
    input.setCapabilities({ nativeTouch: true, keys: true, epoch: 1 });
    const event = { targetTouches: [{ identifier: 4, clientX: 40, clientY: 40 }] };
    dispatchStage('touchstart', event);
    dispatchStage('touchmove', event);
    input.setCapabilities(next);
    dispatchStage('touchmove', event);
    dispatchStage('touchend', { targetTouches: [] });
    assert.deepEqual(contacts.map(c => c.action), ['down', 'cancel']);
  }
});

for (const reason of ['disconnect', 'visibilitychange', 'pagehide', 'blur', 'stage blur',
  'mode switch', 'keyboard toggle', 'pointercancel', 'touchcancel', 'channel close']) {
  test('Trackpad releases once and cancels pending timers on ' + reason, t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    for (const held of [false, true]) {
      const frames = [];
      const channel = new EventTarget();
      channel.readyState = 'open';
      channel.send = frame => frames.push(typeof frame === 'string' ? JSON.parse(frame).type : new Uint8Array(frame)[0]);
      let mode = 'trackpad';
      const h = createStageHarness({ touchViewer: true, mode: () => mode, send: inputSender(channel) });
      const touch = { targetTouches: [{ clientX: 320, clientY: 310 }] };
      h.dispatchStage('touchstart', touch);
      t.mock.timers.tick(held ? 350 : 349);
      assert.deepEqual(frames, held ? [2] : []);
      if (held) {
        t.mock.timers.tick(1000);
        assert.deepEqual(frames, [2, 'PointerHold']);
      }
      switch (reason) {
        case 'disconnect': h.input.setCapabilities(null); break;
        case 'visibilitychange':
          document.hidden = true;
          h.dispatchDocument(reason);
          break;
        case 'mode switch': h.input.releaseAll(); mode = 'direct'; break;
        case 'keyboard toggle': h.input.releaseAll(); break;
        case 'stage blur': h.dispatchStage('blur'); break;
        case 'touchcancel':
        case 'pointercancel': h.dispatchStage(reason, { pointerType: 'touch' }); break;
        case 'channel close':
          channel.readyState = 'closed';
          channel.dispatchEvent(new Event('close'));
          channel.readyState = 'open';
          break;
        default: h.dispatchWindow(reason);
      }
      t.mock.timers.tick(7000);
      h.dispatchStage('touchend', { targetTouches: [] });
      h.input.releaseAll();
      // An already closed channel cannot deliver UP. The host releases that session.
      assert.deepEqual(frames, !held ? [] : reason === 'channel close' ? [2, 'PointerHold'] : [2, 'PointerHold', 3]);
    }
  });
}

test('a rejected swipe cancels motion and heartbeat, resets in order and accepts a fresh tap', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const sent = [], errors = [];
  const { input, dispatchStage } = createStageHarness({ touchViewer: true, getProtocol: () => protocol });
  const protocol = inputProtocol({ readyState: 'open', send: s => sent.push(JSON.parse(s)) },
    (next, error) => { input.setCapabilities(next); if (error) errors.push(error); });
  const hello = { type: 'InputCapabilities', v: 2, nativeTouch: true, maxContacts: 1, keys: true, epoch: 1 };
  protocol.open();
  protocol.receive(hello);
  const event = { targetTouches: [{ identifier: 4, clientX: 40, clientY: 40 }] };
  dispatchStage('touchstart', event);
  dispatchStage('touchmove', event);
  const rejection = { type: 'TouchError', v: 2, error: 'update', win32: 87, epoch: 1 };
  protocol.receive(rejection);
  protocol.receive(rejection);
  t.mock.timers.tick(1);
  assert.equal(sent.at(-1).recoverTouch, true);
  protocol.receive({ type: 'TouchGeometry', v: 2, epoch: 2 });
  protocol.receive({ ...hello, epoch: 3 });
  t.mock.timers.tick(3000);
  dispatchStage('touchend', { targetTouches: [] });
  dispatchStage('touchstart', event);
  protocol.receive(rejection);
  protocol.receive({ type: 'TouchGeometry', v: 2, epoch: 2 });
  dispatchStage('touchend', { targetTouches: [] });
  assert.deepEqual(sent.map(m => m.action || m.type), ['InputHello', 'down', 'cancel', 'InputHello', 'down', 'up']);
  assert.deepEqual(sent.filter(m => m.action).map(m => m.epoch), [1, 1, 3, 3]);
  assert.deepEqual(errors, []);
  protocol.close();
});

function quickHarness(options) {
  const h = createStageHarness(options);
  h.input.setCapabilities({ keys: true });
  const bar = new EventTarget();
  let target;
  bar.closest = () => target;
  const hide = bindKeys(new EventTarget(), h.input, bar);
  const pressed = new Set();
  function fire(type, id, code) {
    target = {
      dataset: { code },
      classList: {
        contains: () => pressed.has(id),
        add: () => pressed.add(id),
        remove: () => pressed.delete(id),
      },
      setPointerCapture: captured => assert.equal(captured, id),
    };
    const event = Object.assign(new Event(type, { cancelable: true }), { button: 0, pointerId: id });
    bar.dispatchEvent(event);
    if (type === 'pointerdown') assert.ok(event.defaultPrevented);
  }
  return { ...h, hide, pressed, fire };
}

test('Quick key bar captures each pointer, repeats, and releases its original code', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const code of ['ArrowLeft', 'ArrowRight', 'Space', 'PageUp', 'PageDown']) {
    const { fire, sent, pressed } = quickHarness();
    fire('pointerdown', 1, code);
    assert.ok(pressed.has(1));
    t.mock.timers.tick(449);
    assert.equal(sent.length, 1);
    t.mock.timers.tick(1);
    t.mock.timers.tick(55);
    fire('pointerup', 1, 'Other');
    t.mock.timers.tick(1000);
    assert.equal(pressed.size, 0);
    assert.ok(sent.every(m => m.type === 'key' && m.code === code));
    assert.deepEqual(sent.map(m => [m.action, m.repeat]),
      [['down', false], ['down', true], ['down', true], ['up', false]]);
  }
});

test('Quick key bar uses one-shot and latched chords from the deck', () => {
  const { input, sent, fire } = quickHarness();
  tap(input, 'ShiftLeft', 0);
  fire('pointerdown', 1, 'ArrowLeft');
  fire('pointerup', 1);
  const codes = ['ShiftLeft', 'ArrowLeft', 'ArrowLeft', 'ShiftLeft'];
  assert.ok(sent.every((m, i) => m.code === codes[i]));
  assert.deepEqual(sent.map(m => m.action), ['down', 'down', 'up', 'up']);
  assert.equal(input.hasModifier('ShiftLeft'), false);
  latch(input, 'ControlLeft');
  fire('pointerdown', 1, 'Space');
  fire('pointerdown', 2, 'PageDown');
  fire('pointerup', 2);
  fire('pointerup', 1);
  assert.ok(sent.at(-2).code === 'PageDown' && sent.at(-1).code === 'Space');
  assert.equal(input.modifierState('ControlLeft'), 'latched');
  input.releaseAll();
});

test('Quick key bar cancellation, hiding and lifecycle cleanup stop all repeats', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const trigger of ['pointercancel', 'hide', 'disconnect', 'blur', 'pagehide', 'hidden', 'close']) {
    const channel = new EventTarget();
    channel.readyState = 'open';
    channel.send = () => {};
    if (trigger === 'close') inputSender(channel);
    const h = quickHarness();
    h.fire('pointerdown', 11, 'ArrowRight');
    h.fire('pointerdown', 22, 'PageUp');
    t.mock.timers.tick(450);
    assert.equal(h.sent.length, 4);
    if (trigger === 'pointercancel') h.fire('pointercancel', 22);
    else if (trigger === 'hide') h.hide();
    else if (trigger === 'disconnect') h.input.setCapabilities(null);
    else if (trigger === 'hidden') {
      document.hidden = true;
      h.dispatchDocument('visibilitychange');
    } else if (trigger === 'close') {
      channel.readyState = 'closed';
      channel.dispatchEvent(new Event('close'));
    } else h.dispatchWindow(trigger);
    assert.equal(h.pressed.size, 0);
    // A closed transport cannot deliver UP. Session retirement releases the host.
    if (trigger !== 'close') {
      assert.deepEqual(h.sent.slice(4).map(m => m.action), ['up', 'up']);
      assert.ok(h.sent[4].code === h.sent[0].code && h.sent[5].code === h.sent[1].code);
    }
    h.fire('pointerup', 11);
    h.fire('pointerup', 22);
    t.mock.timers.tick(3000);
    assert.equal(h.sent.length, trigger === 'close' ? 4 : 6);
  }
});

test('desktop changes retire contacts and scope emulation to the secure epoch', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { installMobileUI } = await import('../web/mobile-ui.js');
  const prefs = { touch: 'direct', secureMouse: true };
  const wire = [];
  const { input, dispatchStage, dispatchWindow, sent } = createStageHarness({
    touchViewer: true, mode: () => prefs.touch, getPrefs: () => prefs, getProtocol: () => protocol,
  });
  const protocol = inputProtocol({ readyState: 'open', send: s => wire.push(JSON.parse(s)) },
    next => input.setCapabilities(next));
  const label = {};
  document.getElementById = id => id === 'mouseButton' ? { setAttribute() {}, querySelector: () => label } : null;
  const ui = installMobileUI({ touchViewer: true, input, getPrefs: () => prefs, save() {} });
  const normal = { type: 'InputCapabilities', v: 2, nativeTouch: true, maxContacts: 1, keys: true, epoch: 1 };
  const secure = { ...normal, epoch: 2, nativeTouch: false, touchReason: 'secure-desktop', touchError: 5, desktopChanged: true };
  const start = () => dispatchStage('touchstart', { targetTouches: [{ identifier: 4, clientX: 40, clientY: 40 }] });
  const move = () => dispatchStage('touchmove', { targetTouches: [{ identifier: 4, clientX: 80, clientY: 60 }] });
  const end = () => dispatchStage('touchend', { targetTouches: [] });
  protocol.open();
  protocol.receive(normal);
  const original = label.textContent;
  start();
  protocol.receive(secure);
  end();
  assert.deepEqual(wire.map(m => [m.action, m.epoch]), [[undefined, undefined], ['down', 1], ['cancel', 1]]);
  assert.equal(label.textContent, 'Mouse emulation');
  wire.length = 0;
  start(); end();
  assert.deepEqual(wire.map(m => [m.type, m.action, m.epoch, m.button]),
    [['SecurePointer', 'down', 2, 0], ['SecurePointer', 'up', 2, 0]]);
  start(); move(); dispatchWindow('blur'); end();
  assert.deepEqual(wire.slice(2).map(m => m.action), ['down', 'move', 'up']);
  wire.length = 0;
  prefs.secureMouse = false;
  ui.refreshTouchMode();
  assert.equal(label.textContent, 'Touch unavailable');
  start(); move(); end(); start(); end();
  t.mock.timers.tick(6000);
  assert.deepEqual(wire, []);
  prefs.secureMouse = true;
  ui.refreshTouchMode();
  start(); move();
  protocol.receive({ ...normal, epoch: 3, desktopChanged: true });
  end();
  assert.deepEqual(wire.map(m => [m.action, m.epoch]), [['down', 2], ['move', 2], ['up', 2]]);
  assert.equal(prefs.touch, 'direct');
  assert.equal(label.textContent, original);
  start(); end();
  t.mock.timers.tick(6000);
  assert.deepEqual(wire.slice(3).map(m => [m.type, m.action, m.epoch]), [['TouchInput', 'down', 3], ['TouchInput', 'up', 3]]);
  assert.deepEqual(sent, []);
  protocol.close();
});
