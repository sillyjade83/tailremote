# Mobile input and Windows protocol v2

Use the mode button on the floating toolbar to switch between Trackpad and Touch. The viewer remembers the selection per display. The keyboard button opens Main. Fn changes the physical key layout. Send Text opens the device keyboard for local composition.

## Modes and compatibility

- **Touch** sends a native contact immediately. A swipe in a Windows app can pan a document, draw, select, or do something else the app chooses. Windows may promote touch to mouse input for legacy apps.
- A second finger cancels the contact before local pan and pinch. No remote contact resumes until all fingers lift. Immediate down avoids a gesture delay, but cancellation cannot undo work an app already did on down.
- **Trackpad** uses relative cursor movement. Tap with one, two or three fingers for left, right or middle click. Tap then hold or drag the second tap for a left drag. Two fingers scroll or pinch. Three fingers pan locally.
- **Fallback — Mouse emulation** is a separate, explicitly confirmed option when native touch is unavailable. Selection is logged in the browser console and labeled in the toolbar. A swipe holds the left mouse button, a long press right-clicks, and a tap left-clicks. This cannot provide application-native touch scrolling. A saved Touch preference stays unavailable if the host lacks touch. Switch to Trackpad to move the cursor or choose the fallback. A rejected native contact disables touch for that connection.
- The viewer uses the last contact or pointer position to pan the video above the keyboard. It has no host caret coordinates. Pan manually if focus moved. The draft stays on the device until Send. Remote Backspace and Enter act immediately. The device keyboard edits only the draft.

## Transport and ordering

LAN Direct and Tailscale keep the existing authenticated offer routes and WebRTC DTLS/SCTP transport. The viewer uses the ordered, reliable `input` channel. Only mouse hover can use the lossy `mouse` channel. Binary frames 01–04 (mouse and wheel), 05–06 (key down and up), legacy JSON key, pointer, wheel and text messages, and the existing SAS request are still accepted.

Each new JSON message carries `"v":2`. See [input-protocol.js](../web/input-protocol.js), [Session.cpp](../windows/host/rtc/Session.cpp) and [Input.cpp](../windows/host/rtc/Input.cpp).

| Direction | Message | Fields and behavior |
|---|---|---|
| Viewer → host | InputHello | Sent on channel open |
| Host → viewer | InputCapabilities | Boolean nativeTouch, keys, text. maxContacts is 1 and maxBytes is 768 |
| Viewer → host | TouchInput | id, action (down, update, up, cancel), x and y normalized to the selected display |
| Host → viewer | TouchError | Contact rejected. No automatic conversion to mouse |
| Viewer → host | TextInput | seq begins at 1 per session. text is UTF-8, at most 768 decoded bytes per chunk |
| Host → viewer | TextResult | seq and ok, plus error on failure |

After 1.5 seconds without a matching reply the viewer reports legacy capabilities. Late matching replies are accepted. Older hosts retain mouse, trackpad and physical keys. Native touch and acknowledged Send Text are unavailable. The viewer never silently sends legacy text or pastes via the clipboard.

The client sends one text chunk at a time, splits on Unicode scalar boundaries and waits for the matching acknowledgment. Gaps and duplicates are rejected. An accepted sequence number is consumed even on injection failure. An error stops the batch. A five-second timeout disables further sends until reconnect. Check the target before sending again because earlier chunks or part of a failed chunk may have arrived. Session teardown discards local draft state. No replay occurs across sessions.

## Windows touch and desktop limits

The client subtracts the translated video frame origin and divides by its displayed width and height, including local zoom. The host checks numeric coordinates and positive display extents, clamps fractions to [0,1], and rounds each axis to origin + fraction × (extent − 1). It clips to the physical virtual screen, including negative offsets. Main.cpp requests per-monitor DPI awareness v2. Display bounds already use pixels. No extra browser or Windows scale is applied.

The browser identifier's 32 bits map to Windows pointer ID 1 for the contact lifetime. The host serializes ownership across sessions. Only one remote contact is supported process-wide because additional fingers control the viewport. Pressure and contact size are omitted. UP follows an update at exactly the same point. Cancel sends UP with CANCELED. The viewer sends stationary updates every 500 ms. Host maintenance checks roughly once per second and cancels after two seconds without updates. Changed bounds, session teardown and disconnect also release the contact. The client cancels on backgrounding, connection loss and mode changes. A broken channel cannot guarantee delivery of a terminal event, so the watchdog is independent of client cleanup.

The portable host runs in the interactive session. With Remote Unlock, [Service.cpp](../windows/host/Service.cpp) launches a separate `--host` process on the active console session's default desktop using a session-specific duplicate of its service token. Touch requires a nonzero session, an attached default input desktop and successful initialization of the Windows 8+ injection APIs. TailRemote targets Windows 10/11. Session 0, UAC secure desktops and the lock screen are outside native touch support. Windows integrity restrictions can block injection into elevated apps. UIAccess requires an appropriately signed, trusted installation. This change grants no UIAccess or elevation. Secure or elevated targets have not been verified.

## Physical key mapping

The wire code is DOM KeyboardEvent.code. Windows uses Set 1 hexadecimal scan codes with KEYEVENTF_SCANCODE and KEYEVENTF_KEYUP on release. E0 denotes KEYEVENTF_EXTENDEDKEY. Ranges below follow key order.

| DOM codes | Windows scan codes |
|---|---|
| Escape, Digit1…9, Digit0, Minus, Equal, Backspace, Tab | 01, 02–0A, 0B, 0C, 0D, 0E, 0F |
| KeyQ W E R T Y U I O P, BracketLeft, BracketRight, Enter, ControlLeft | 10–19, 1A, 1B, 1C, 1D |
| KeyA S D F G H J K L, Semicolon, Quote, Backquote, ShiftLeft, Backslash | 1E–26, 27, 28, 29, 2A, 2B |
| KeyZ X C V B N M, Comma, Period, Slash, ShiftRight | 2C–32, 33, 34, 35, 36 |
| NumpadMultiply, AltLeft, Space, CapsLock, F1–F10, ScrollLock, F11, F12 | 37, 38, 39, 3A, 3B–44, 46, 57, 58 |
| Numpad7 8 9, Subtract, 4 5 6, Add, 1 2 3 0, Decimal | 47–49, 4A, 4B–4D, 4E, 4F–52, 53 |
| NumpadEnter, ControlRight, NumpadDivide, PrintScreen, AltRight, NumLock | E0 1C, 1D, 35, 37, 38, 45 (all extended) |
| Home, ArrowUp, PageUp, ArrowLeft, ArrowRight, End, ArrowDown, PageDown, Insert, Delete | E0 47, 48, 49, 4B, 4D, 4F, 50, 51, 52, 53 (all extended) |
| MetaLeft, MetaRight, ContextMenu | E0 5B, 5C, 5D (all extended) |
| Pause | VK_PAUSE special case for the E1 sequence |

Tap a modifier to latch it. Tap again or release the next key to clear it. Hold through a chord for momentary use. Character, arrow and Backspace repeats start after 450 ms at 55 ms intervals. The host injects one down per received down and has no repeat timer. Hardware keyboards use browser repeats. The OS or browser may reserve shortcuts. Dismissal, focus loss, backgrounding and mode changes release held keys. The host also releases keys on session loss.

Lock states are host-owned and unsynchronized. Numpad codes always represent the physical keypad, independent of client Num Lock. Host Num Lock and Shift determine digit versus navigation behavior. Use Main's number row for Num Lock-independent key presses or Send Text for literal digits. Ctrl+Alt+Del uses the existing Windows Remote Unlock service and SAS policy.

## Text delivery and verification

The host decodes UTF-8 strictly. It injects KEYEVENTF_UNICODE down and up for each UTF-16 unit, including both halves of surrogate pairs. LF, CR and CRLF produce one Enter each. Tabs produce Tab. These can submit forms or change focus. Acknowledgment means Windows accepted the input, not that the application displayed it. Raw-input games, terminals and elevated applications may ignore Unicode packets. No clipboard fallback is implemented.

Run `node --test tests/*.test.mjs`, `python3 scripts/minify-web.py --check` and `python3 tests/web_smoke.py`. The mobile smoke test emulates touch and IME with a recording data channel. Windows CTest uses recording sinks for touch and text. For live validation use an interactive Windows 10/11 host on each network path. Check a scrollable app, a secondary monitor left of the primary at a different DPI, a stationary hold followed by a lost connection, and Chinese, emoji and multiline drafts in a plain editor. Compare a held hardware key with the on-screen repeat rate. A build or recorded event alone cannot verify these application behaviors.
