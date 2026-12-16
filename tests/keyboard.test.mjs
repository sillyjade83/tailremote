import test from 'node:test';
import assert from 'node:assert/strict';
import { keyboardLayout } from '../web/keyboard.js';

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
