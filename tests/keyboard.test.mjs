import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { draftAction, keyboardLayout, quickKeyLayout, viewerLayout } from '../web/keyboard.js';

// One cell per half-key. Check the physical positions as well as the codes,
// including the empty areas and the lower halves of the tall keypad keys.
function verify(fn, rows) {
  const grid = Array.from({ length: 5 }, () => Array(28).fill('.'));
  const names = new Set();
  for (const { name, x, y, width, height } of keyboardLayout(fn)) {
    assert.ok(!names.has(name), name);
    names.add(name);
    for (let i = y; i < y + height; i++) {
      for (let j = 2 * x; j < 2 * (x + width); j++) {
        assert.equal(grid[i][j], '.', name);
        grid[i][j] = name;
      }
    }
  }
  for (const [i, row] of rows.entries()) {
    const expected = row.split(' ').flatMap(token => {
      const [name, cells = 2] = token.split(':');
      return Array(Number(cells)).fill(name);
    });
    assert.deepEqual(grid[i], expected);
  }
}

test('Main maps both backslash positions, leaves Caps Lock blank and has no Esc', () => {
  verify(false, [
    'Backquote Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal Backspace',
    'Tab KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight Backslash',
    '.:3 KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote Enter:3',
    'ShiftLeft IntlBackslash KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash ShiftRight:4',
    'Fn ControlLeft MetaLeft AltLeft Space:10 AltRight MetaRight ContextMenu ControlRight Compose',
  ]);
});

test('Fn keeps all three blocks separate and uses physical keypad codes', () => {
  verify(true, [
    'Escape F1 F2 F3 F4 .:3 NumpadDivide NumpadMultiply NumpadSubtract .:1 Insert Home PageUp Backspace',
    'Tab F5 F6 F7 F8 .:1 Numpad7 Numpad8 Numpad9 NumpadAdd .:1 Delete End PageDown .',
    '. F9 F10 F11 F12 .:1 Numpad4 Numpad5 Numpad6 NumpadAdd .:3 ArrowUp .:4',
    'ShiftLeft .:1 PrintScreen ScrollLock .:4 Numpad1 Numpad2 Numpad3 NumpadEnter .:1 ArrowLeft ArrowDown ArrowRight ShiftRight',
    'Fn ControlLeft MetaLeft AltLeft Space .:1 Numpad0:4 NumpadDecimal NumpadEnter .:1 AltRight MetaRight ControlRight Compose',
  ]);
});

test('visual viewport owns size and offset through focus scroll, rotation and dismissal', () => {
  const win = { innerHeight: 844, innerWidth: 390, scrollY: 0 };
  const full = { width: 390, height: 844, top: 0, left: 0, imeOpen: false };
  assert.deepEqual(viewerLayout(win), full);
  const vv = win.visualViewport = { width: 390, height: 844, offsetTop: 0, pageTop: 0 };
  assert.deepEqual(viewerLayout(win), full);
  win.scrollY = 71;
  Object.assign(vv, { height: 424.5, offsetTop: 104.25, pageTop: 175.25 });
  const open = viewerLayout(win);
  assert.deepEqual(open, { width: 390, height: 424.5, top: 104.25, left: 0, imeOpen: true });
  assert.equal(open.top + open.height, 528.75);
  Object.assign(win, { innerWidth: 844, innerHeight: 390 });
  Object.assign(vv, { width: 844, height: 162, offsetTop: 16, pageTop: 87 });
  assert.deepEqual(viewerLayout(win), { width: 844, height: 162, top: 16, left: 0, imeOpen: true });
  Object.assign(vv, { height: 390, offsetTop: 0, pageTop: 0 });
  assert.equal(viewerLayout(win).imeOpen, false);
  assert.equal(viewerLayout(win).top, 0);
});

test('resizes-content uses the smaller height once and removes the bottom safe area', () => {
  const win = { innerHeight: 376, innerWidth: 360, visualViewport: { height: 376, width: 360 } };
  assert.deepEqual(viewerLayout(win, 780), { width: 360, height: 376, top: 0, left: 0, imeOpen: true });
});

const both = { keys: true, text: true };
function editor(value = '') {
  const draft = { value };
  const calls = [];
  let resolve, reject;
  const input = {
    pressKey(code) { calls.push(['down', code]); },
    releaseKey(code) { calls.push(['up', code]); },
    releaseAll() {},
    sendText(text) {
      calls.push(['text', text]);
      return new Promise((ok, fail) => { resolve = ok; reject = fail; });
    },
  };
  const action = draftAction(draft, input, () => {});
  return { draft, calls, action, ack: () => resolve(), fail: () => reject(new Error('Rejected')) };
}

test('empty draft presses and releases remote Enter only when keys are available', async () => {
  const { action, calls } = editor();
  assert.equal(action.state(both).hasText, false);
  await action.activate({ text: true, keys: false });
  assert.equal(calls.length, 0);
  await action.activate(both);
  assert.deepEqual(calls, [['down', 'Enter'], ['up', 'Enter']]);
});

test('a draft is a single acknowledged text action including tabs and newlines', async () => {
  const value = '一\n\t🙂';
  const { action, calls, draft, ack } = editor(value);
  const textOnly = { text: true, keys: false };
  assert.equal(action.state(textOnly).hasText, true);
  const pending = action.activate(textOnly);
  assert.equal(action.state(both).disabled, true);
  await action.activate(both);
  assert.equal(draft.value, value);
  ack();
  await pending;
  assert.equal(draft.value, '');
  assert.equal(action.state(textOnly).disabled, true);
  assert.deepEqual(calls, [['text', value]]);
});

test('a rapid second tap after acknowledgment does not trigger a remote return', async t => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const { action, ack, calls } = editor('draft');
  const sending = action.activate(both);
  ack();
  await sending;
  now += 90;
  await action.activate(both);
  assert.equal(calls.length, 1);
  now += 350;
  await action.activate(both);
  assert.equal(calls.length, 3);
});

test('active IME and a tap started before compositionend never submit a candidate', async () => {
  const { action, calls, draft } = editor('saved');
  action.edit({ type: 'compositionstart' });
  draft.value += 'candidate';
  await action.activate(both);
  assert.ok(action.state(both).delivery);
  action.cancelComposition();
  assert.equal(draft.value, 'saved');
  action.edit({ type: 'compositionend' });
  await action.activate(both, true);
  assert.equal(calls.length, 0);
});

test('rejection preserves even a whitespace draft and permits explicit retry', async () => {
  const { action, draft, fail, calls, ack } = editor(' ');
  const pending = action.activate(both);
  fail();
  await pending;
  assert.equal(draft.value, ' ');
  assert.equal(action.state(both).delivery, 'Rejected');
  assert.equal(action.state(both).disabled, false);
  assert.deepEqual(calls, [['text', ' ']]);
  const retry = action.activate(both);
  ack();
  await retry;
  assert.equal(calls.length, 2);
  assert.equal(draft.value, '');
});

test('later edits and drafts awaiting an ack at disconnect survive late receipts', async () => {
  for (const disconnect of [false, true]) {
    const { action, draft, ack } = editor('original');
    const pending = action.activate(both);
    if (disconnect) action.disconnect();
    else {
      draft.value += ' added';
      action.edit({ type: 'input' });
    }
    ack();
    await pending;
    assert.equal(draft.value, disconnect ? 'original' : 'original added');
    assert.equal(action.state(both).disabled, false);
    if (disconnect) assert.ok(action.state(both).delivery);
  }
});

test('main faces follow US labels and preserve every physical code and position except the ISO gap', () => {
  const normal = keyboardLayout(false);
  const shifted = keyboardLayout(false, true);
  const bottom = 'Fn Ctrl MetaLeft Alt Space Alt MetaRight ContextMenu Ctrl Compose';
  assert.deepEqual(rows(normal), [
    '\x60 1 2 3 4 5 6 7 8 9 0 - = Backspace',
    'Tab q w e r t y u i o p [ ] \\',
    "a s d f g h j k l ; ' Enter",
    'ShiftLeft \\ z x c v b n m , . / ShiftRight',
    bottom,
  ]);
  assert.deepEqual(rows(shifted), [
    '~ ! @ # $ % ^ & * ( ) _ + Backspace',
    'Tab Q W E R T Y U I O P { } |',
    'A S D F G H J K L : " Enter',
    'ShiftLeft Z X C V B N M < > ? ShiftRight',
    bottom,
  ]);
  shifted.forEach(({ legend, ...face }, i) => {
    const { legend: original, ...slot } = normal[i];
    assert.equal(slot.name, slot.code);
    if (slot.name === 'ShiftLeft') slot.width = 2;
    if (slot.name === 'IntlBackslash') slot.width = 0;
    assert.deepEqual(face, slot);
  });
});

function rows(keys) {
  return Array.from({ length: 5 }, (_, y) => keys.filter(k => k.y === y && k.width)
    .sort((a, b) => a.x - b.x).map(k => k.legend.replace('\n', '')).join(' '));
}

test('Fn faces switch exactly eleven keypad codes to dedicated navigation', () => {
  const normal = keyboardLayout(true);
  const shifted = keyboardLayout(true, true);
  const top = 'Esc F1 F2 F3 F4 / * - Ins Home Pg↑ Backspace';
  assert.deepEqual(rows(normal), [
    top,
    'Tab F5 F6 F7 F8 7 8 9 + Del End Pg↓',
    'F9 F10 F11 F12 4 5 6 ArrowUp',
    'ShiftLeft PrtSc ScrLk 1 2 3 NumpadEnter ArrowLeft ArrowDown ArrowRight ShiftRight',
    'Fn Ctrl MetaLeft Alt Space 0 . Alt MetaRight Ctrl Compose',
  ]);
  assert.deepEqual(rows(shifted), [
    top,
    'Tab F5 F6 F7 F8 Home ArrowUp Pg↑ + Del End Pg↓',
    'F9 F10 F11 F12 ArrowLeft Clear ArrowRight ArrowUp',
    'ShiftLeft PrtSc ScrLk End ArrowDown Pg↓ NumpadEnter ArrowLeft ArrowDown ArrowRight ShiftRight',
    'Fn Ctrl MetaLeft Alt Space Ins Del Alt MetaRight Ctrl Compose',
  ]);
  const map = ['Insert','End','ArrowDown','PageDown','ArrowLeft','Clear','ArrowRight','Home','ArrowUp','PageUp'];
  shifted.forEach(({ legend, code, ...face }, i) => {
    const { legend: original, code: before, ...slot } = normal[i];
    assert.deepEqual(face, slot);
    assert.equal(before, slot.name);
    assert.equal(code, before === 'NumpadDecimal' ? 'Delete' : /^Numpad\d$/.test(before)
      ? map[Number(before.slice(6))] : before);
  });
});

test('original normal, shifted and function layouts match the previous release', () => {
  const layouts = [false, true].flatMap(fn => [false, true].map(shift => keyboardLayout(fn, shift)));
  assert.equal(createHash('sha256').update(JSON.stringify(layouts)).digest('hex'),
    'f1f4dd753a4af950fbd06661d10dd830ddd7230f897cbb8a1192fccb5e321c15');
});

test('Quick key bar shares one visual inset across rotation, layers, IME and dismissal', () => {
  for (const [height, offsetTop, deck, row, open] of [
    [812, 0, 0, 81, true], [812, 0, 282, 50, true], [812, 0, 300, 50, true],
    [356.5, 91.5, 52, 50, true], [320, 0, 168, 50, false], [150, 64, 52, 50, false],
    [500, 10, 250, 50, true], [499, 10, 250, 50, false], [812, 0, 52, 50, true],
  ]) {
    const vv = viewerLayout({ innerHeight: 812, visualViewport: { height, offsetTop, pageTop: 150 } });
    const state = quickKeyLayout(vv.height, deck, row, true);
    assert.equal(state.open, open);
    const stageBottom = vv.top + vv.height - state.inset;
    assert.equal(stageBottom + (open ? row : 0), offsetTop + height - deck);
    assert.equal(quickKeyLayout(height, deck, row, false).inset, deck);
  }
  assert.equal(quickKeyLayout(180, 52, 50, true, 100).open, false);
});
