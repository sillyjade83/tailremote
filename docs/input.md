# Mobile input and Windows protocol v2

Use the mode button on the floating toolbar to switch between Trackpad and Touch. The viewer remembers the selection per display. Use the floating keyboard button to open or close the keyboard. Drag the button to reposition it. Visibility starts off and is saved in localStorage (`tailremote.keyboard.visible`). The button position is relative to available space and lasts for the tab session (`tailremote.keyboard.position` in sessionStorage). The previous toolbar had no saved keyboard setting to migrate. Drafts and held keys are never saved.

## On-screen keyboard

The [design reference](design/keyboard%20design.pdf) has two physical layouts and a local editor. The viewer uses five rows of dark keys in both system themes. A small phone fits all 14 key widths without horizontal scrolling. At 320 CSS pixels across, each single key is about 23 pixels wide. Landscape gives more space for touch targets.

- Main leaves the Caps Lock position blank. Esc appears only on Fn. With Shift off, Backslash in row two and IntlBackslash before Z are separate physical keys. Either Shift changes the legends to uppercase letters and shifted symbols. Left Shift expands over the extra key until both Shift keys are off. Letters and symbols still send the original physical keys. The legends show US positions. Windows applies the active host layout.
- Fn switches layers locally. The two symbols beside left Shift are interpreted as Print Screen and Scroll Lock. The right block is Insert, Home, Page Up and Backspace above Delete, End and Page Down, then an inverted T of arrows and right Shift. The tall keypad keys are Add and Numpad Enter. Zero spans two columns. The keypad contains no Num Lock key.
- The bottom row uses Ctrl and Alt text for the ambiguous modifier icons. The window symbol sends the corresponding Meta key (Win on Windows, Command on macOS, Super on Linux). Main's list icon sends Context Menu. Fn has a short Space and no Menu. The Stream panel retains the Windows secure attention control.
- The pencil opens Send Text. Use the keyboard icon to return to the previous physical layer. With an empty draft, the return arrow presses and releases Enter on the host. With any text, including spaces, the same control changes to a highlighted paper plane. Tap it to submit just the draft. Finish IME composition first. Tapping during composition shows a reminder and sends nothing.
- Native Return inserts a local newline. When submitted, newlines and tabs become remote Enter and Tab events. The separate Backspace control acts on the host immediately. The draft clears after successful acknowledgment unless you edited it meanwhile. On error, check what arrived before retrying.
- Tap left or right Ctrl, Alt or Shift to arm it for one action. A blue outline means the next key, remote click or native tap will use it. The modifier goes down when you lift your finger and releases after the action's UP. Keeping a finger on the key does nothing until lift. Sliding off or cancelling the touch does nothing.
- Double-tap the same side within 300 ms between lifts to latch it solid blue. Tap a latched key to release it. A slower second tap cancels a one-shot. Several modifiers can be armed or latched independently. Both states survive Fn switches. For Ctrl+click multi-select, double-tap Ctrl, click the items, then tap Ctrl once. Win and Menu keep their existing behavior.
- Either armed or latched Shift changes Main and Fn. A one-shot returns to normal after one key unless the other Shift is still active. Closing the keyboard, switching to Send Text, losing focus, hiding the page and disconnecting release all keys. If the input channel closes mid-chord, the client clears keys and stops repeats, then retires the session so Windows releases the keys even if the channel cannot carry UP.

## Modes and compatibility

- **Touch** sends a native contact immediately. A swipe in a Windows app can pan a document, draw, select, or do something else the app chooses. Windows may promote touch to mouse input for legacy apps.
- A second finger cancels the contact before local pan and pinch. No remote contact resumes until all fingers lift. Immediate down avoids a gesture delay, but cancellation cannot undo work an app already did on down.
- **Trackpad** uses relative cursor movement. Tap with one, two or three fingers for left, right or middle click. Hold one finger still until the green outline appears, drag, then lift to release. A quick second touch after a tap can also start a drag. Two fingers scroll or pinch. Three fingers pan locally.
- **Fallback — Mouse emulation** is a separate, explicitly confirmed option when native touch is unavailable. Selection is logged in the browser console and labeled in the toolbar. A swipe holds the left mouse button, a long press right-clicks, and a tap left-clicks. This cannot provide application-native touch scrolling. A saved Touch preference stays unavailable if the host lacks touch. Switch to Trackpad to move the cursor or choose the fallback. A rejected native contact disables touch for that connection.
- The viewer uses the last contact or pointer position to pan the video above the keyboard. It has no host caret coordinates. Pan manually if focus moved. The device keyboard edits only the local draft. Tap outside the bar or use the iOS accessory check mark to dismiss it.

## Trackpad dragging

Position the cursor first. Keep one finger within 8 CSS pixels of its starting point for 350 ms to press the left button. In **Stream → Trackpad**, change **Hold to drag** from 200 to 600 ms. A shorter timer starts drags sooner but makes accidental drags more likely. Movement before the threshold cancels the hold once it reaches 8 pixels. Smaller drift never moves the cursor. After the hold, relative motion and acceleration work as usual. The green outline and cursor ring indicate a drag, with a brief vibration on supported devices.

**Tap then drag** is enabled by default. Tap, then touch within 32 pixels and 300 ms. Move 8 pixels or hold the second touch for 150 ms to press the button. Two quick taps still double-click. Turn this option off to keep only the single long press. Both preferences are saved locally per display. A second finger cancels a pending hold or releases an active drag before two-finger gestures. Add `?debug=1` to show gesture state, left-button state and the armed timer.

The client sends ordered button events and a `PointerHold` message every second while a button is down and the channel is writable. This refreshes the Windows watchdog without injecting motion. Older hosts ignore it. Windows releases the session's buttons on teardown, display or input-desktop change, or after five seconds without an update (checked about once a second). This allows brief stalls while bounding a lost release. A closed channel cannot carry an up event. The host then handles release. After a long outage, lift and start a new drag.

## Transport and ordering

LAN Direct and Tailscale keep the existing authenticated offer routes and WebRTC DTLS/SCTP transport. The viewer uses the ordered, reliable `input` channel. Only mouse hover can use the lossy `mouse` channel. Binary frames 01–04 (mouse and wheel), 05–06 (key down and up), legacy JSON key, pointer, wheel and text messages, and the existing SAS request are still accepted.

Each new JSON message carries `"v":2`. See [input-protocol.js](../web/input-protocol.js), [Session.cpp](../windows/host/rtc/Session.cpp) and [Input.cpp](../windows/host/rtc/Input.cpp).

| Direction | Message | Fields and behavior |
|---|---|---|
| Viewer → host | InputHello | Sent on channel open. Optional touchDebug requests per-event receipts |
| Host → viewer | InputCapabilities | Boolean nativeTouch, keys, text. maxContacts is 1 and maxBytes is 768. Newer hosts also advertise the current geometry epoch and touch diagnostics |
| Viewer → host | TouchInput | id, action (down, update, up, cancel), x and y normalized to the selected display, epoch when advertised and seq during diagnostics |
| Host → viewer | TouchGeometry | New bounds or display epoch. Frames tagged with another epoch cannot operate on this display |
| Host → viewer | TouchResult | Debug receipt with seq, received and accepted counts, active wire ID (-1 when idle), mapped pixel coordinates and Win32 result |
| Host → viewer | TouchError | Contact rejected. No automatic conversion to mouse |
| Viewer → host | TextInput | seq begins at 1 per session. text is UTF-8, at most 768 decoded bytes per chunk |
| Host → viewer | TextResult | seq and ok, plus error on failure |

After 1.5 seconds without a matching reply the viewer reports legacy capabilities. Late matching replies are accepted. Older hosts retain mouse, trackpad and physical keys. Native touch and acknowledged Send Text are unavailable. The viewer never silently sends legacy text or pastes via the clipboard.

The client sends one text chunk at a time, splits on Unicode scalar boundaries and waits for the matching acknowledgment. Gaps and duplicates are rejected. An accepted sequence number is consumed even on injection failure. An error stops the batch. A five-second timeout disables further sends until reconnect. Check the target before sending again because earlier chunks or part of a failed chunk may have arrived. A disconnect leaves the committed draft in memory in this viewer tab. No replay occurs across sessions. Closing or reloading the page discards it.

## Send Text viewport diagnostics

Add `?debug=1` to the viewer URL (or append `&debug=1` to an existing query). The read-only overlay shows layout measurements in CSS pixels. It never reads the draft or reports keys. The viewer follows the visual viewport. The keyboard bar occupies the bottom of the viewer, and the stage ends at the top of the bar. A fitted wide desktop aligns to the bottom in Send Text mode. When zoomed, the viewer uses the last touch or cursor position as a local focus estimate.

On iPhone Safari and Chrome, check portrait and landscape while opening the field, changing IMEs, dismissing with the check mark or an outside tap, refocusing, and switching back to physical keys. If a gap remains, capture the overlay before and after with a blank draft and a non-sensitive remote screen. Include the device, iOS version and browser. Compare `root.top` with `offsetTop`, `root.height` with `vv.height`, `bar.bottom` with `root.bottom`, and `stage.bottom` with `bar.top`. Also include `pageTop`, `scrollY`, `innerHeight` and the bar height. Keep credentials and connection URLs out of screenshots.

## Windows touch and desktop limits

The client subtracts the translated video frame origin and divides by its displayed width and height, including local zoom. The host checks numeric coordinates and positive display extents, clamps fractions to [0,1], and rounds each axis to origin + fraction × (extent − 1). It clips to the physical virtual screen, including negative offsets. Main.cpp requests per-monitor DPI awareness v2. Display bounds already use pixels. No extra browser or Windows scale is applied.

The client preserves the browser touch identifier on the wire. Windows injection uses slot 0 for the lifetime of the contact. The host serializes ownership across sessions. Only one remote contact is supported process-wide because additional fingers control the viewport. Pressure and contact size are omitted. UP follows an update at exactly the same point. Cancel sends UP with CANCELED. The viewer sends stationary updates every 500 ms. Host maintenance checks roughly once per second and cancels after two seconds without updates. Changed bounds, a display switch, a change away from the default input desktop, session teardown and disconnect also release the contact. The client cancels on backgrounding, connection loss and mode changes. A broken channel cannot guarantee delivery of a terminal event, so the watchdog is independent of client cleanup.

The portable host runs in the interactive session. With Remote Unlock, [Service.cpp](../windows/host/Service.cpp) launches a separate `--host` process on the active console session's default desktop using a session-specific duplicate of its service token. Touch requires a nonzero session, an attached default input desktop and successful initialization of the Windows 8+ injection APIs. TailRemote targets Windows 10/11. Session 0, UAC secure desktops and the lock screen are outside native touch support. Windows integrity restrictions can block injection into elevated apps. UIAccess requires an appropriately signed, trusted installation. This change grants no UIAccess or elevation. Secure or elevated targets have not been verified.

### Calibrating native press and hold

On Windows, **Stream → Native touch dead zone** saves a radius locally for this display. It starts at 4 CSS pixels and offers Off or 1–10 px. DOWN goes out immediately. Inside the radius, heartbeats and UP stay at the original point. Moving beyond it enables normal movement for the rest of that contact. Larger values hide more jitter but also hide the beginning of slow drags. Windows decides whether a hold opens a menu. The viewer adds no mouse click.

On an iPhone, open `?touchDebug=1` in Touch mode. Compare Off and 4 px on the same Explorer item with Windows press-and-hold enabled. **Peak** measures the largest distance from the starting point. Check for exactly one menu, no stray click, and an **anchored** result through release. If a stationary hold shows **moving**, try the smallest whole radius covering the observed drift. Check quick taps and slow and fast drags again. If a hold still fails, record Peak, state, duration and the host result.

### Tracing a swipe

Use **Stream** to check the version and build against `/version.json`. Install the complete matching Windows package. Add `?touchDebug=1` to the display URL (or `&touchDebug=1` after other parameters) and reconnect. Remove the flag and reload to disable diagnostics. The viewer does not save the debug flag or traces in browser storage.

- **Surface** counts touch pointers on the viewer. The DOM pointer ID, Touch.identifier on the wire and Windows injection slot are different identifiers. The stage uses non-passive Touch Events and prevents the browser default. Touch targets stay bound to their starting surface. A tap wholly in a letterbox margin has no remote coordinate. Start inside the displayed desktop.
- **Sent** counts accepted data-channel sends. Movement keeps the latest sample per animation frame and flushes pending motion before UP. DOWN and CANCEL are immediate. A second surface finger discards pending motion and cancels the contact before local pan/zoom. Lifting one finger cannot resume the swipe. The keyboard is a separate target. Opening or closing it releases active input.
- **Host** counts received and accepted messages. **Acked** counts successful receipts. The last result shows physical pixels and the Win32 error on failure. A receipt covers the entire message, including the final matching UPDATE and UP. No receipt is needed to send the next frame. A missing receipt on an older host does not prove failure.
- On Windows, capture `OutputDebugStringA` with a debugger or DebugView. Successful calls are logged only with diagnostics enabled. Failed calls include the return value and error code. Treat coordinates as sensitive. No key identities or draft text are part of this trace.
- If the host accepts every frame and the app stays still, compare a scrollable Settings list and [the touch logger](../windows/tests/touch-logger.html) in Edge. The page leaves native pan enabled. A **target-side** pointercancel followed by a rising scroll offset is normal when Edge takes over scrolling. Native input cannot force a particular control to pan.

### Host-only reproduction

Build with `./windows/build.ps1 -Architecture x64 -UnitTests`. On an isolated interactive desktop, run `test_input.exe --swipe` from the output directory for a foreground Win32 pointer receiver, or run `./windows/tests/swipe.ps1 -TestInput <path-to-test_input.exe>` for that receiver, the local Edge page and Settings. The tool feeds DOWN, 24 updates about 16 ms apart, and UP through the real host parser without a viewer. It checks the target window before each frame. The script opens the installed apps list and measures a scrollable control through UI Automation, without logging its contents.

The [original test](https://github.com/sillyjade83/tailremote/actions/runs/49812518721) rejected DOWN in all three targets. The [instrumented run](https://github.com/sillyjade83/tailremote/actions/runs/49813228539) reported received 1, accepted 0 and error 87 (ERROR_INVALID_PARAMETER) at InjectTouchInput. The [parameter comparison](https://github.com/sillyjade83/tailremote/actions/runs/49814882257/job/153481402314) reproduced that failure with maxCount 1 and pointerId 1 regardless of contact area, orientation or pressure. Changing only pointerId to 0 succeeded. Raising maxCount to 2 also accepted ID 1. The host keeps its single-contact limit. Use the optional **Compare touch parameters** workflow input to repeat this isolated check.

The [fixed Windows run](https://github.com/sillyjade83/tailremote/actions/runs/49815097648/job/153482216653) used the original swipe tool with slot 0. The native receiver counted 1 DOWN, 25 in-contact updates (24 movements and the final position before UP), 1 UP and 0 cancellations. Edge saw 1 pointerdown, 3 pointermoves, then native scroll takeover and a 309 CSS pixel scroll. Windows Settings moved from 0% to 6.61%. The API comparison and application tests ran on hosted Windows desktops. They do not exercise a physical phone, the Remote Unlock helper or a secure desktop.

### Touch acceptance on a phone

Use iOS Safari and Android Chrome with **Touch** selected. Repeat over LAN Direct, Tailscale and a test link with about 150 ms delay each way. Compare the viewer and host counters once the link drains.

- [ ] Tap a button, then swipe up and down in a long Windows Settings list and a long Edge page. Confirm taps work and the scroll offset changes in both directions.
- [ ] Swipe a map or touch-aware drawing surface. Verify native app behavior, including a stationary hold. Repeat while zoomed, with the keyboard open, and on another monitor with different DPI.
- [ ] Add a second finger during motion. Verify immediate cancellation, local pan and zoom, no resume on the remaining finger and no mouse drag or wheel substitution.
- [ ] During a swipe change mode, show or hide the keyboard, background Safari, disconnect and switch displays. Verify a fresh tap works after each and no old contact remains. Check keyboard taps never produce desktop contacts.

## Physical key mapping

The wire code is DOM KeyboardEvent.code. Windows uses Set 1 hexadecimal scan codes with KEYEVENTF_SCANCODE and KEYEVENTF_KEYUP on release. E0 denotes KEYEVENTF_EXTENDEDKEY. Ranges below follow key order.

| DOM codes | Windows scan codes |
|---|---|
| Escape, Digit1…9, Digit0, Minus, Equal, Backspace, Tab | 01, 02–0A, 0B, 0C, 0D, 0E, 0F |
| KeyQ W E R T Y U I O P, BracketLeft, BracketRight, Enter, ControlLeft | 10–19, 1A, 1B, 1C, 1D |
| KeyA S D F G H J K L, Semicolon, Quote, Backquote, ShiftLeft, Backslash | 1E–26, 27, 28, 29, 2A, 2B |
| KeyZ X C V B N M, Comma, Period, Slash, ShiftRight | 2C–32, 33, 34, 35, 36 |
| IntlBackslash | 56 |
| NumpadMultiply, AltLeft, Space, CapsLock, F1–F10, ScrollLock, F11, F12 | 37, 38, 39, 3A, 3B–44, 46, 57, 58 |
| Numpad7 8 9, Subtract, 4 5 6, Add, 1 2 3 0, Decimal | 47–49, 4A, 4B–4D, 4E, 4F–52, 53 |
| NumpadEnter, ControlRight, NumpadDivide, PrintScreen, AltRight, NumLock | E0 1C, 1D, 35, 37, 38, 45 (all extended) |
| Home, ArrowUp, PageUp, ArrowLeft, ArrowRight, End, ArrowDown, PageDown, Insert, Delete | E0 47, 48, 49, 4B, 4D, 4F, 50, 51, 52, 53 (all extended) |
| MetaLeft, MetaRight, ContextMenu | E0 5B, 5C, 5D (all extended) |
| Pause | VK_PAUSE special case for the E1 sequence |
| Clear | VK_CLEAR, separate from physical Numpad5 |

A lone Alt tap can highlight the Windows menu bar. Five rapid Shift taps may open the host Sticky Keys prompt.

Character, arrow and Backspace repeats start after 450 ms at 55 ms intervals. The host injects one down per received down and has no repeat timer. Hardware keyboards use browser repeats. The OS or browser may reserve shortcuts. Dismissal, focus loss, backgrounding and mode changes release held keys. The host also releases keys on session loss.

Unshifted Fn sends physical keypad codes, so the host's Num Lock state matters. With Shift armed or latched, the keypad sends dedicated navigation keys regardless of Num Lock. The center key sends Clear. Shift+Home, End and arrows select text. Release Shift and use the right navigation block for plain movement. Ctrl+Alt+Del uses the existing Windows Remote Unlock service and SAS policy.

## Text delivery and verification

The host decodes UTF-8 strictly. It injects KEYEVENTF_UNICODE down and up for each UTF-16 unit, including both halves of surrogate pairs. LF, CR and CRLF produce one Enter each. Tabs produce Tab. These can submit forms or change focus. Acknowledgment means Windows accepted the input, not that the application displayed it. Raw-input games, terminals and elevated applications may ignore Unicode packets. No clipboard fallback is implemented.

Run `node --test tests/*.test.mjs`, `python3 scripts/minify-web.py --check` and `python3 tests/web_smoke.py`. The mobile smoke test emulates touch and IME with a recording data channel. Windows CTest uses recording sinks for touch and text. For live validation use an interactive Windows 10/11 host on each network path. Check a scrollable app, a secondary monitor left of the primary at a different DPI, a stationary hold followed by a lost connection, and Chinese, emoji and multiline drafts in a plain editor. Compare a held hardware key with the on-screen repeat rate. A build or recorded event alone cannot verify these application behaviors.

### Windows delivery checks

On an interactive test desktop, `test_input.exe --live-text` sends a Chinese character and a supplementary emoji to its own foreground window and checks the resulting UTF-16 characters. It then discards VK_PACKET in the message loop and checks that no character arrives even though the sender reports success. It holds one injected Backspace down for 1.2 seconds and counts key-down messages. A manual Windows workflow dispatch runs this check. A runner without foreground focus reports a skip.

The text path tries to synchronize the input desktop and retries a short SendInput once. It returns a failed TextResult for incomplete injection. The capability describes the host implementation. It does not establish access to the lock screen, a secure desktop or a specific field. A field may silently discard Unicode. Verify on a dedicated test account with nonsecret input and check the target before retrying. Never use real credentials as a test draft. The desktop test does not lock the runner or exercise a credential provider.

### Phone acceptance checklist

Repeat on iOS Safari and Android Chrome, in portrait and landscape, on both LAN Direct and Tailscale. Check the Stream build against the host's `/version.json` before each run.

- [ ] Move the switch, open the keyboard, rotate and reload. Confirm visibility and position. Close and reload again. Check both system themes and screen edges.
- [ ] In Windows Notepad, type letters, digits and both backslash positions. Test one-shot and latched modifiers with Ctrl+C, Ctrl+V and Alt+Tab. Check Win+R still clears Win. Latch Ctrl, Alt and Shift together. Release each separately and verify plain typing resumes.
- [ ] Use Fn to test Esc, function keys, arrows, navigation, keypad Enter, and digits with host Num Lock on and off. Hold Backspace and confirm repeat stops immediately on release.
- [ ] Focus a line near the bottom. Open both layers and the device keyboard. Check local two-finger pan in Touch or three-finger pan in Trackpad and check that the remote target stays visible.
- [ ] Compose Cantonese, Pinyin, Japanese and emoji. Cancel candidates and verify nothing arrives during composition. Check remote Backspace preserves the draft. Submit tabs and multiple lines, check for one copy with no trailing Enter, then try an empty draft.
- [ ] Change layers while Shift is latched. Test Shift+Home selection and the keypad with both Num Lock states. Hide the keyboard, background the browser, lock the phone and disconnect during a chord. Reopen or reconnect and type a plain letter. Check for stuck modifiers and delayed repeats.
- [ ] On a test machine compare Notepad with an app that ignores Unicode packets and a locked desktop. Record injection failure or acceptance separately from what appears in the field. Check no substitute paste or automatic replay occurs.
