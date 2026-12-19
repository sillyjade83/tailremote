#include "../host/rtc/Input.h"

#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <string_view>
#include <vector>

using namespace tv;

static int g_checks = 0;

#define CHECK(cond)                                                                      \
    do {                                                                                 \
        ++g_checks;                                                                      \
        if (!(cond)) {                                                                   \
            std::fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond);         \
            std::exit(1);                                                                \
        }                                                                                \
    } while (0)

namespace {

struct RecordedSink {
    std::vector<INPUT> events;
    std::vector<POINTER_INFO> contacts;
    bool failUp = false;
    UINT32 failFlag = 0;
    std::wstring desktop = L"Default";
    static std::wstring probe(void* ctx) { return static_cast<RecordedSink*>(ctx)->desktop; }
    unsigned resets = 0;
    static DWORD reset(void* ctx) {
        ++static_cast<RecordedSink*>(ctx)->resets;
        return ERROR_SUCCESS;
    }
    static bool touch(void* ctx, const POINTER_TOUCH_INFO& info) {
        auto* sink = static_cast<RecordedSink*>(ctx);
        sink->contacts.push_back(info.pointerInfo);
        if (info.pointerInfo.pointerFlags & sink->failFlag) {
            sink->failFlag = 0;
            return false;
        }
        return !(sink->failUp && info.pointerInfo.pointerFlags == POINTER_FLAG_UP);
    }
    static void callback(void* ctx, UINT count, const INPUT* ev) {
        auto* self = static_cast<RecordedSink*>(ctx);
        for (UINT i = 0; i < count; ++i) self->events.push_back(ev[i]);
    }
    void clear() { events.clear(); }
};

std::vector<uint8_t> makeBinaryKey(bool down, std::string_view code, uint8_t mods = 0, uint8_t repeat = 0) {
    std::vector<uint8_t> buf;
    buf.reserve(4 + code.size());
    buf.push_back(down ? 0x05u : 0x06u);
    buf.push_back(mods);
    buf.push_back(repeat);
    buf.push_back(static_cast<uint8_t>(code.size()));
    for (char c : code) buf.push_back(static_cast<uint8_t>(c));
    return buf;
}

std::string makeJsonKey(bool down, std::string_view code) {
    std::string s = R"({"type":"key","action":")";
    s += down ? "down" : "up";
    s += R"(","code":")";
    s += code;
    s += R"("})";
    return s;
}

void assertScanKey(Input& input, RecordedSink& sink, std::string_view code, WORD expectedScan, bool extended) {
    // Binary down/up
    sink.clear();
    auto binDown = makeBinaryKey(true, code);
    auto binUp = makeBinaryKey(false, code);
    input.receiveBinary(binDown.data(), binDown.size());
    input.receiveBinary(binUp.data(), binUp.size());
    CHECK(sink.events.size() == 2);
    const DWORD baseFlags = KEYEVENTF_SCANCODE | (extended ? KEYEVENTF_EXTENDEDKEY : 0u);
    CHECK(sink.events[0].type == INPUT_KEYBOARD);
    CHECK(sink.events[0].ki.wVk == 0);
    CHECK(sink.events[0].ki.wScan == expectedScan);
    CHECK(sink.events[0].ki.dwFlags == baseFlags);
    CHECK(sink.events[1].type == INPUT_KEYBOARD);
    CHECK(sink.events[1].ki.wVk == 0);
    CHECK(sink.events[1].ki.wScan == expectedScan);
    CHECK(sink.events[1].ki.dwFlags == (baseFlags | KEYEVENTF_KEYUP));

    // JSON down/up matches binary
    sink.clear();
    input.receive(makeJsonKey(true, code));
    input.receive(makeJsonKey(false, code));
    CHECK(sink.events.size() == 2);
    CHECK(sink.events[0].ki.wVk == 0);
    CHECK(sink.events[0].ki.wScan == expectedScan);
    CHECK(sink.events[0].ki.dwFlags == baseFlags);
    CHECK(sink.events[1].ki.wVk == 0);
    CHECK(sink.events[1].ki.wScan == expectedScan);
    CHECK(sink.events[1].ki.dwFlags == (baseFlags | KEYEVENTF_KEYUP));
}

void testNegotiatedInput() {
    RecordedSink sink;
    Input input(RECT{-1920, -100, 0, 980}, &RecordedSink::callback, &sink, &RecordedSink::touch);
    constexpr auto down = R"({"type":"TouchInput","v":2,"action":"down","id":17,"x":-1,"y":2})";
    CHECK(!input.receive(down).empty());
    CHECK(input.receive(R"({"type":"InputHello","v":3})").empty());
    CHECK(input.receive(R"({"type":"InputHello","v":2})").find("\"nativeTouch\":true") != std::string::npos);
    CHECK(input.receive(down).empty());
    CHECK(!input.receive(down).empty());
    CHECK(!input.receive(R"({"type":"TouchInput","v":2,"action":"up","id":18,"x":0,"y":0})").empty());
    CHECK(sink.contacts.size() == 1);
    CHECK(sink.contacts[0].pointerFlags & POINTER_FLAG_DOWN);
    CHECK(sink.contacts[0].ptPixelLocation.x == -1920 && sink.contacts[0].ptPixelLocation.y == 979);
    CHECK(input.receive(R"({"type":"TouchInput","v":2,"action":"update","id":17,"x":1,"y":0})").empty());
    CHECK(sink.contacts.back().ptPixelLocation.x == -1 && sink.contacts.back().ptPixelLocation.y == -100);
    CHECK(input.receive(R"({"type":"TouchInput","v":2,"action":"up","id":17,"x":1,"y":0})").empty());
    CHECK(sink.contacts.back().pointerFlags == POINTER_FLAG_UP);
    for (const auto& pi : sink.contacts) CHECK(pi.pointerId == 0 && pi.pointerType == PT_TOUCH);
    CHECK(input.receive(down).empty());
    input.expireInput(GetTickCount64() + 2100);
    CHECK(sink.contacts.back().pointerFlags == (POINTER_FLAG_CANCELED | POINTER_FLAG_UP));
    CHECK(input.receive(down).empty());
    input.release();
    CHECK(sink.contacts.back().pointerFlags & POINTER_FLAG_CANCELED);
    CHECK(input.receive(down).empty());
    CHECK(input.receive(R"({"type":"TouchInput","v":2,"action":"cancel","id":17})").empty());
    CHECK(sink.contacts.back().pointerFlags & POINTER_FLAG_CANCELED);
    CHECK(input.receive(down).empty());
    sink.failUp = true;
    CHECK(!input.receive(R"({"type":"TouchInput","v":2,"action":"up","id":17,"x":1,"y":0})").empty());
    CHECK(sink.contacts.back().pointerFlags & POINTER_FLAG_CANCELED);
    CHECK(input.receive(down).empty());
    input.setBounds(RECT{0, 0, 100, 200});
    CHECK(sink.contacts.back().pointerFlags & POINTER_FLAG_CANCELED);
    CHECK(input.receive(down).empty());
    CHECK(!input.receive(R"({"type":"TouchInput","v":2,"action":"update","id":17,"x":"oops","y":0})").empty());
    CHECK(sink.contacts.back().pointerFlags & POINTER_FLAG_CANCELED);
    CHECK(sink.events.empty());

    constexpr auto text = R"({"type":"TextInput","v":2,"seq":1,"text":"\u4e2d\ud83d\ude00\r\n\t"})";
    CHECK(input.receive(text).find("\"ok\":true") != std::string::npos);
    CHECK(input.receive(text).find("\"ok\":false") != std::string::npos);
    CHECK(input.receive(R"({"type":"TextInput","v":2,"seq":3,"text":"gap"})").find("\"ok\":false") != std::string::npos);
    CHECK(input.receive(std::string(R"({"type":"TextInput","v":2,"seq":2,"text":")") +
        std::string(769, 'a') + "\"}").find("\"ok\":false") != std::string::npos);
    CHECK(sink.events.size() == 10);
    const WORD expected[] = {0x4e2d, 0xd83d, 0xde00, 0x1c, 0x0f};
    for (unsigned i = 0; i < 10; ++i) {
        const auto& key = sink.events[i].ki;
        CHECK(key.wScan == expected[i / 2]);
        CHECK(key.dwFlags == ((i < 6 ? KEYEVENTF_UNICODE : KEYEVENTF_SCANCODE) | (i % 2 ? KEYEVENTF_KEYUP : 0)));
    }
}

void testTouchEpochAndTrace() {
    RecordedSink sink;
    Input input(RECT{-1920, -100, 0, 980}, &RecordedSink::callback, &sink, &RecordedSink::touch);
    auto caps = input.receive(R"({"type":"InputHello","v":2,"touchDebug":true})");
    CHECK(caps.find("\"epoch\":1") != std::string::npos);
    constexpr auto down = R"({"type":"TouchInput","v":2,"action":"down","id":0,"seq":1,"epoch":1,"x":0.5,"y":0.5})";
    auto ack = input.receive(down);
    CHECK(ack.find("\"type\":\"TouchResult\"") != std::string::npos);
    CHECK(ack.find("\"received\":1,\"accepted\":1,\"active\":0") != std::string::npos);
    CHECK(sink.contacts.back().ptPixelLocation.x == -961);
    CHECK(sink.contacts.back().ptPixelLocation.y == 440);
    CHECK(input.setBounds({-1920, -100, 0, 980}).empty());
    CHECK(input.setBounds({0, 0, 3840, 2160}).find("\"epoch\":2") != std::string::npos);
    CHECK(sink.contacts.back().pointerFlags & POINTER_FLAG_CANCELED);
    CHECK(input.receive(down).find("TouchGeometry") != std::string::npos);
    CHECK(sink.contacts.size() == 2);
    input.receive(R"({"type":"TouchInput","v":2,"action":"down","id":0,"epoch":2,"x":0.5,"y":0.5})");
    CHECK(sink.contacts.back().ptPixelLocation.x == 1920);
    CHECK(sink.contacts.back().ptPixelLocation.y == 1080);
    input.receive(R"({"type":"TouchInput","v":2,"action":"cancel","id":0,"epoch":1})");
    CHECK(sink.contacts.size() == 3);
    auto up = input.receive(R"({"type":"TouchInput","v":2,"action":"up","id":0,"epoch":2,"x":0.5,"y":0.5})");
    CHECK(up.find("\"active\":-1") != std::string::npos);
    CHECK(sink.contacts.size() == 5);
    auto late = input.receive(R"({"type":"TouchInput","v":2,"action":"update","id":0,"epoch":2,"x":0.5,"y":0.5})");
    CHECK(late.find("TouchError") != std::string::npos);
    CHECK(sink.contacts.size() == 5);
}

void testTouchDesktopSwitch() {
    RecordedSink sink;
    Input input({0, 0, 640, 480}, RecordedSink::callback, &sink, RecordedSink::touch, RecordedSink::reset,
                RecordedSink::probe);
    constexpr auto hello = R"({"type":"InputHello","v":2})";
    constexpr auto down = R"({"type":"SecurePointer","v":2,"epoch":2,"action":"down","button":0,"x":0.2,"y":0.3})";
    constexpr auto up = R"({"type":"SecurePointer","v":2,"epoch":2,"action":"up","button":0,"x":0.2,"y":0.3})";
    CHECK(input.receive(hello).find("\"nativeTouch\":true") != std::string::npos);
    CHECK(input.receive(R"({"type":"TouchInput","v":2,"epoch":1,"action":"down","id":7,"x":0.5,"y":0.3})").empty());
    sink.desktop = L"WinLogon";
    auto changed = input.expireInput(GetTickCount64());
    CHECK(changed.find("\"touchReason\":\"secure-desktop\"") != std::string::npos);
    CHECK(changed.find("\"nativeTouch\":false") != std::string::npos);
    CHECK(changed.find("\"touchError\":5") != std::string::npos);
    CHECK(changed.find("\"epoch\":2") != std::string::npos);
    CHECK(sink.contacts.size() == 2 && (sink.contacts.back().pointerFlags & POINTER_FLAG_CANCELED));
    CHECK(input.expireInput(GetTickCount64()).empty());
    CHECK(input.receive(R"({"type":"InputHello","v":2,"recoverTouch":true})").find("secure-desktop") != std::string::npos);
    CHECK(sink.resets == 0 && sink.events.empty());
    CHECK(input.receive(down).empty());
    CHECK(input.receive(up).empty());
    CHECK(sink.events.size() == 2 && (sink.events.front().mi.dwFlags & MOUSEEVENTF_LEFTDOWN));
    CHECK(sink.events.back().mi.dwFlags & MOUSEEVENTF_LEFTUP);
    input.receive(down);
    sink.desktop = L"Default";
    // A delayed packet wins the race against the maintenance poll. Release,
    // reinitialize, and notify without applying that packet on Default.
    changed = input.receive(down);
    CHECK(changed.find("\"nativeTouch\":true") != std::string::npos);
    CHECK(changed.find("\"epoch\":3") != std::string::npos);
    CHECK(sink.events.size() == 4 && (sink.events.back().mi.dwFlags & MOUSEEVENTF_LEFTUP));
    CHECK(sink.resets == 1);
    CHECK(input.expireInput(GetTickCount64()).empty());
    input.receive(down);
    CHECK(sink.events.size() == 4);
    CHECK(input.receive(R"({"type":"TouchInput","v":2,"epoch":3,"action":"down","id":8,"x":0.4,"y":0.3})").empty());
    CHECK(sink.contacts.size() == 3);
    sink.desktop.clear();
    CHECK(input.expireInput(GetTickCount64()).find("desktop-unavailable") != std::string::npos);
    input.receive(R"({"type":"SecurePointer","v":2,"epoch":4,"action":"down","button":0,"x":0.2,"y":0.3})");
    CHECK(sink.events.size() == 4);
    sink.desktop = L"Winlogon";
    CHECK(input.expireInput(GetTickCount64()).find("secure-desktop") != std::string::npos);
    input.receive(down); // Same desktop name, stale generation.
    CHECK(sink.events.size() == 4);
    sink.desktop = L"Default";
    CHECK(input.expireInput(GetTickCount64()).find("\"nativeTouch\":true") != std::string::npos);
    CHECK(sink.resets == 2);
}

void testTouchRecovery() {
    constexpr auto hello = R"({"type":"InputHello","v":2})";
    constexpr auto reset = R"({"type":"InputHello","v":2,"recoverTouch":true})";
    auto frame = [](const char* action, unsigned epoch) {
        return std::string(R"({"type":"TouchInput","v":2,"id":7,"x":0.25,"y":0.4,"action":")")
            + action + R"(","epoch":)" + std::to_string(epoch) + "}";
    };
    for (UINT32 flag : {POINTER_FLAG_DOWN, POINTER_FLAG_UPDATE, POINTER_FLAG_UP}) {
        RecordedSink sink;
        Input input({0, 0, 640, 480}, RecordedSink::callback, &sink, RecordedSink::touch, RecordedSink::reset);
        input.receive(hello);
        sink.failFlag = flag;
        if (flag != POINTER_FLAG_DOWN) CHECK(input.receive(frame("down", 1)).empty());
        const auto error = input.receive(frame(flag == POINTER_FLAG_DOWN ? "down" :
            flag == POINTER_FLAG_UP ? "up" : "update", 1));
        CHECK(error.find("TouchError") != std::string::npos);
        CHECK(error.find("\"active\":-1") != std::string::npos);
        if (flag != POINTER_FLAG_DOWN) CHECK(sink.contacts.back().pointerFlags & POINTER_FLAG_CANCELED);
        CHECK(input.receive(frame("up", 1)).find("TouchGeometry") != std::string::npos);
        CHECK(input.receive(reset).find("\"epoch\":3") != std::string::npos);
        CHECK(sink.resets == 1);
        CHECK(input.receive(frame("down", 3)).empty());
        CHECK(input.receive(frame("cancel", 1)).find("TouchGeometry") != std::string::npos);
        CHECK(input.receive(frame("up", 3)).empty());
        CHECK(sink.contacts.back().pointerFlags == POINTER_FLAG_UP);
        input.receive(reset);
        input.receive(reset);
        CHECK(input.receive(reset).find("\"nativeTouch\":false") != std::string::npos);
        CHECK(sink.resets == 3);
    }
    {
        RecordedSink sink;
        Input input({0, 0, 640, 480}, RecordedSink::callback, &sink, RecordedSink::touch, RecordedSink::reset);
        Input peer({0, 0, 640, 480}, RecordedSink::callback, &sink, RecordedSink::touch, RecordedSink::reset);
        input.receive(hello);
        peer.receive(hello);
        CHECK(input.receive(frame("down", 1)).empty());
        CHECK(peer.receive(reset).find("\"nativeTouch\":false") != std::string::npos);
        CHECK(sink.resets == 0);
        CHECK(input.receive(frame("down", 1)).find("\"error\":\"contact\"") != std::string::npos);
        CHECK(sink.contacts.back().pointerFlags & POINTER_FLAG_CANCELED);
        CHECK(input.receive(reset).find("\"nativeTouch\":true") != std::string::npos);
        CHECK(input.receive(frame("down", 3)).empty());
        CHECK(input.receive(frame("up", 3)).empty());
    }
    for (bool swipe : {false, true}) {
        RecordedSink sink;
        Input input({0, 0, 640, 480}, RecordedSink::callback, &sink, RecordedSink::touch, RecordedSink::reset);
        input.receive(hello);
        CHECK(input.receive(frame("down", 1)).empty());
        if (swipe) CHECK(input.receive(frame("update", 1)).empty());
        sink.failFlag = POINTER_FLAG_CANCELED;
        CHECK(input.setBounds({-1920, 0, 0, 1080}, true).find("\"epoch\":2") != std::string::npos);
        CHECK(sink.contacts.back().pointerFlags & POINTER_FLAG_CANCELED);
        CHECK(sink.failFlag == 0);
        CHECK(input.receive(frame("up", 1)).find("TouchGeometry") != std::string::npos);
        CHECK(input.receive(frame("down", 2)).empty());
        CHECK(sink.contacts.back().ptPixelLocation.x == -1440);
        CHECK(input.receive(frame("up", 2)).empty());
        CHECK(sink.resets == 0); // A geometry notification alone needs no API reset.
    }
}

void testScanCodeMapping() {
    RecordedSink sink;
    Input input(RECT{0, 0, 1920, 1080}, &RecordedSink::callback, &sink);

    // Letters, digits, numpad digits, function keys
    assertScanKey(input, sink, "KeyA", 0x1E, false);
    assertScanKey(input, sink, "KeyQ", 0x10, false);
    assertScanKey(input, sink, "KeyZ", 0x2C, false);
    assertScanKey(input, sink, "KeyM", 0x32, false);
    assertScanKey(input, sink, "Digit1", 0x02, false);
    assertScanKey(input, sink, "Digit9", 0x0A, false);
    assertScanKey(input, sink, "Digit0", 0x0B, false);
    assertScanKey(input, sink, "Numpad0", 0x52, false);
    assertScanKey(input, sink, "Numpad7", 0x47, false);
    assertScanKey(input, sink, "F1", 0x3B, false);
    assertScanKey(input, sink, "F12", 0x58, false);
    assertScanKey(input, sink, "F13", 0x64, false);
    assertScanKey(input, sink, "F23", 0x6E, false);
    assertScanKey(input, sink, "F24", 0x76, false);

    // Punctuation & international keys
    assertScanKey(input, sink, "Semicolon", 0x27, false);
    assertScanKey(input, sink, "Quote", 0x28, false);
    assertScanKey(input, sink, "Backquote", 0x29, false);
    assertScanKey(input, sink, "Minus", 0x0C, false);
    assertScanKey(input, sink, "Equal", 0x0D, false);
    assertScanKey(input, sink, "BracketLeft", 0x1A, false);
    assertScanKey(input, sink, "BracketRight", 0x1B, false);
    assertScanKey(input, sink, "Backslash", 0x2B, false);
    assertScanKey(input, sink, "IntlHash", 0x2B, false);
    assertScanKey(input, sink, "Comma", 0x33, false);
    assertScanKey(input, sink, "Period", 0x34, false);
    assertScanKey(input, sink, "Slash", 0x35, false);
    assertScanKey(input, sink, "IntlBackslash", 0x56, false);
    assertScanKey(input, sink, "IntlRo", 0x73, false);
    assertScanKey(input, sink, "IntlYen", 0x7D, false);
    assertScanKey(input, sink, "NumpadEqual", 0x59, false);
    assertScanKey(input, sink, "NumpadComma", 0x7E, false);

    // ShiftRight is non-extended!
    assertScanKey(input, sink, "ShiftLeft", 0x2A, false);
    assertScanKey(input, sink, "ShiftRight", 0x36, false);

    // Extended (E0) keys
    assertScanKey(input, sink, "Enter", 0x1C, false);
    assertScanKey(input, sink, "NumpadEnter", 0x1C, true);
    assertScanKey(input, sink, "ControlLeft", 0x1D, false);
    assertScanKey(input, sink, "ControlRight", 0x1D, true);
    assertScanKey(input, sink, "AltLeft", 0x38, false);
    assertScanKey(input, sink, "AltRight", 0x38, true);
    assertScanKey(input, sink, "NumLock", 0x45, true);
    assertScanKey(input, sink, "NumpadDivide", 0x35, true);
    assertScanKey(input, sink, "PrintScreen", 0x37, true);
    assertScanKey(input, sink, "ArrowLeft", 0x4B, true);
    assertScanKey(input, sink, "ArrowRight", 0x4D, true);
    assertScanKey(input, sink, "ArrowUp", 0x48, true);
    assertScanKey(input, sink, "ArrowDown", 0x50, true);
    assertScanKey(input, sink, "Home", 0x47, true);
    assertScanKey(input, sink, "End", 0x4F, true);
    assertScanKey(input, sink, "PageUp", 0x49, true);
    assertScanKey(input, sink, "PageDown", 0x51, true);
    assertScanKey(input, sink, "Insert", 0x52, true);
    assertScanKey(input, sink, "Delete", 0x53, true);
    assertScanKey(input, sink, "MetaLeft", 0x5B, true);
    assertScanKey(input, sink, "MetaRight", 0x5C, true);
    assertScanKey(input, sink, "ContextMenu", 0x5D, true);

    // Clear must not share the physical keypad slot or depend on Num Lock.
    sink.clear();
    auto clear = makeBinaryKey(true, "Clear");
    input.receiveBinary(clear.data(), clear.size());
    input.receive(makeJsonKey(true, "Numpad5"));
    input.receive(makeJsonKey(false, "Numpad5"));
    input.release();
    CHECK(sink.events.size() == 4);
    CHECK(sink.events[0].ki.wVk == VK_CLEAR && sink.events[0].ki.dwFlags == 0);
    CHECK(sink.events[1].ki.wScan == 0x4C && sink.events[1].ki.dwFlags == KEYEVENTF_SCANCODE);
    CHECK(sink.events[3].ki.wVk == VK_CLEAR && sink.events[3].ki.dwFlags == KEYEVENTF_KEYUP);

    // Pause uses VK_PAUSE without KEYEVENTF_SCANCODE
    sink.clear();
    input.receive(makeJsonKey(true, "Pause"));
    input.receive(makeJsonKey(false, "Pause"));
    CHECK(sink.events.size() == 2);
    CHECK(sink.events[0].ki.wVk == VK_PAUSE && sink.events[0].ki.wScan == 0 && sink.events[0].ki.dwFlags == 0);
    CHECK(sink.events[1].ki.wVk == VK_PAUSE && sink.events[1].ki.wScan == 0 && sink.events[1].ki.dwFlags == KEYEVENTF_KEYUP);
}

void testHeldKeysRepeatReleaseAndMalformed() {
    RecordedSink sink;
    Input input(RECT{0, 0, 1920, 1080}, &RecordedSink::callback, &sink);

    // Invalid / unmapped codes dropped cleanly
    for (std::string_view bad : {"", "Unidentified", "F0", "F01", "F25", "Key1", "DigitA", "NumpadA", "UnknownKey"}) {
        input.receive(makeJsonKey(true, bad));
        auto bin = makeBinaryKey(true, bad);
        input.receiveBinary(bin.data(), bin.size());
    }
    // Truncated / malformed binary frames
    const uint8_t shortKey[] = {0x05, 0, 0};
    const uint8_t badLenKey[] = {0x05, 0, 0, 5, 'K', 'e', 'y'};
    const uint8_t zeroLenKey[] = {0x05, 0, 0, 0};
    input.receiveBinary(shortKey, sizeof(shortKey));
    input.receiveBinary(badLenKey, sizeof(badLenKey));
    input.receiveBinary(zeroLenKey, sizeof(zeroLenKey));
    input.receiveBinary(nullptr, 0);
    input.receive("{invalid json");
    CHECK(sink.events.empty());

    // Enter and NumpadEnter are tracked independently; repeat keydown passes through;
    // duplicate keyup is suppressed.
    input.receive(makeJsonKey(true, "Enter"));
    input.receive(makeJsonKey(true, "Enter")); // repeat
    input.receive(makeJsonKey(true, "NumpadEnter"));
    input.receive(makeJsonKey(false, "Enter"));
    input.receive(makeJsonKey(false, "Enter")); // duplicate up -> suppressed
    CHECK(sink.events.size() == 4);

    // Hold AltRight (extended), IntlBackslash (non-extended), Pause (VK_PAUSE) and call release()
    sink.clear();
    auto altDown = makeBinaryKey(true, "AltRight");
    auto isoDown = makeBinaryKey(true, "IntlBackslash");
    input.receiveBinary(altDown.data(), altDown.size());
    input.receiveBinary(isoDown.data(), isoDown.size());
    input.receive(makeJsonKey(true, "Pause"));
    CHECK(sink.events.size() == 3);

    sink.clear();
    input.release();
    // Should release NumpadEnter (0x9C), AltRight (0xB8), IntlBackslash (0x56), Pause (0x45)
    CHECK(sink.events.size() == 4);
    bool sawNumpadEnter = false, sawAltRight = false, sawIso = false, sawPause = false;
    for (const auto& ev : sink.events) {
        CHECK(ev.type == INPUT_KEYBOARD);
        CHECK((ev.ki.dwFlags & KEYEVENTF_KEYUP) != 0);
        if (ev.ki.wVk == VK_PAUSE) {
            CHECK(ev.ki.wScan == 0 && ev.ki.dwFlags == KEYEVENTF_KEYUP);
            sawPause = true;
        } else if (ev.ki.wScan == 0x1C && (ev.ki.dwFlags & KEYEVENTF_EXTENDEDKEY)) {
            sawNumpadEnter = true;
        } else if (ev.ki.wScan == 0x38 && (ev.ki.dwFlags & KEYEVENTF_EXTENDEDKEY)) {
            sawAltRight = true;
        } else if (ev.ki.wScan == 0x56 && !(ev.ki.dwFlags & KEYEVENTF_EXTENDEDKEY)) {
            sawIso = true;
        }
    }
    CHECK(sawNumpadEnter && sawAltRight && sawIso && sawPause);

    // Second release is a no-op
    sink.clear();
    input.release();
    CHECK(sink.events.empty());
}

std::vector<uint8_t> makeBinaryMouseButton(bool down, uint8_t button, uint16_t x = 0x8000, uint16_t y = 0x8000, uint32_t seq = 0) {
    return {
        static_cast<uint8_t>(down ? 0x02u : 0x03u),
        0u,
        button,
        static_cast<uint8_t>(x & 0xFFu),
        static_cast<uint8_t>((x >> 8) & 0xFFu),
        static_cast<uint8_t>(y & 0xFFu),
        static_cast<uint8_t>((y >> 8) & 0xFFu),
        static_cast<uint8_t>(seq & 0xFFu),
        static_cast<uint8_t>((seq >> 8) & 0xFFu),
        static_cast<uint8_t>((seq >> 16) & 0xFFu),
        static_cast<uint8_t>((seq >> 24) & 0xFFu),
    };
}

std::string makeJsonMouseButton(bool down, int button) {
    return std::string(R"({"type":"pointer","action":")") + (down ? "down" : "up") +
           R"(","x":0.5,"y":0.5,"button":)" + std::to_string(button) + "}";
}

void testMouseButtonsAndXButtons() {
    RecordedSink sink;
    Input input(RECT{0, 0, 1920, 1080}, &RecordedSink::callback, &sink);

    struct ExpectedButton {
        int button;
        DWORD downFlag;
        DWORD upFlag;
        DWORD data;
    };
    const ExpectedButton cases[] = {
        {0, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, 0},
        {1, MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, 0},
        {2, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP, 0},
        {3, MOUSEEVENTF_XDOWN, MOUSEEVENTF_XUP, XBUTTON1},
        {4, MOUSEEVENTF_XDOWN, MOUSEEVENTF_XUP, XBUTTON2},
    };

    for (const auto& c : cases) {
        // Binary down/up + duplicate down/orphan up suppression
        sink.clear();
        auto bDown = makeBinaryMouseButton(true, static_cast<uint8_t>(c.button));
        auto bUp = makeBinaryMouseButton(false, static_cast<uint8_t>(c.button));
        input.receiveBinary(bDown.data(), bDown.size());
        input.receiveBinary(bDown.data(), bDown.size()); // duplicate down suppressed (move still emitted)
        input.receiveBinary(bUp.data(), bUp.size());
        input.receiveBinary(bUp.data(), bUp.size()); // orphan up suppressed (move still emitted)
        CHECK(sink.events.size() == 6);
        CHECK(sink.events[1].type == INPUT_MOUSE);
        CHECK(sink.events[1].mi.dwFlags == c.downFlag);
        CHECK(sink.events[1].mi.mouseData == c.data);
        CHECK(sink.events[4].type == INPUT_MOUSE);
        CHECK(sink.events[4].mi.dwFlags == c.upFlag);
        CHECK(sink.events[4].mi.mouseData == c.data);

        // JSON down/up
        sink.clear();
        input.receive(makeJsonMouseButton(true, c.button));
        input.receive(makeJsonMouseButton(false, c.button));
        CHECK(sink.events.size() == 4);
        CHECK(sink.events[1].mi.dwFlags == c.downFlag);
        CHECK(sink.events[1].mi.mouseData == c.data);
        CHECK(sink.events[3].mi.dwFlags == c.upFlag);
        CHECK(sink.events[3].mi.mouseData == c.data);
    }

    // Out-of-range buttons rejected
    sink.clear();
    for (uint8_t bad : {uint8_t(5), uint8_t(255)}) {
        auto frame = makeBinaryMouseButton(true, bad);
        input.receiveBinary(frame.data(), frame.size());
    }
    CHECK(sink.events.empty());

    sink.clear();
    input.receive(makeJsonMouseButton(true, -1));
    input.receive(makeJsonMouseButton(true, 5));
    CHECK(sink.events.empty());

    // release() emits MOUSEEVENTF_XUP with XBUTTON1 and XBUTTON2
    sink.clear();
    auto x1Down = makeBinaryMouseButton(true, 3);
    auto x2Down = makeBinaryMouseButton(true, 4);
    input.receiveBinary(x1Down.data(), x1Down.size());
    input.receiveBinary(x2Down.data(), x2Down.size());
    sink.clear();
    input.release();
    CHECK(sink.events.size() == 2);
    CHECK(sink.events[0].mi.dwFlags == MOUSEEVENTF_XUP && sink.events[0].mi.mouseData == XBUTTON1);
    CHECK(sink.events[1].mi.dwFlags == MOUSEEVENTF_XUP && sink.events[1].mi.mouseData == XBUTTON2);
}

void testDragLifetime() {
    RecordedSink sink;
    const RECT bounds{0, 0, 1920, 1080};
    const auto down = makeBinaryMouseButton(true, 0);
    {
        Input input(bounds, &RecordedSink::callback, &sink);
        input.receiveBinary(down.data(), down.size());
        CHECK(sink.events.back().mi.dwFlags == MOUSEEVENTF_LEFTDOWN);
        sink.clear();
        input.receive(R"({"type":"PointerHold","v":2})");
        input.expireInput(GetTickCount64() + 3000);
        CHECK(sink.events.empty());
        input.expireInput(GetTickCount64() + 5100);
        CHECK(sink.events.size() == 1 && sink.events[0].mi.dwFlags == MOUSEEVENTF_LEFTUP);
        sink.clear();
        input.receive(R"({"type":"PointerHold","v":2})");
        input.expireInput(GetTickCount64() + 10000);
        input.release();
        CHECK(sink.events.empty());

        input.receive(makeJsonMouseButton(true, 0));
        sink.clear();
        input.setBounds(bounds, true);
        CHECK(sink.events.size() == 1 && sink.events[0].mi.dwFlags == MOUSEEVENTF_LEFTUP);
        input.receiveBinary(down.data(), down.size());
        sink.clear();
        input.release(); // Session::onDisconnectedCb and Session::stop
        input.release();
        CHECK(sink.events.size() == 1 && sink.events[0].mi.dwFlags == MOUSEEVENTF_LEFTUP);
        input.receiveBinary(down.data(), down.size());
        sink.clear();
    }
    CHECK(sink.events.size() == 1 && sink.events[0].mi.dwFlags == MOUSEEVENTF_LEFTUP);
}

struct ScopedKeyboardLayout {
    HKL hkl = nullptr;
    bool loadedByUs = false;

    explicit ScopedKeyboardLayout(const wchar_t* klid) {
        int count = GetKeyboardLayoutList(0, nullptr);
        std::vector<HKL> existing(count > 0 ? static_cast<size_t>(count) : 0u);
        if (count > 0) GetKeyboardLayoutList(count, existing.data());

        hkl = LoadKeyboardLayoutW(klid, KLF_NOTELLSHELL);
        if (hkl) {
            bool already = false;
            for (HKL cur : existing) {
                if (cur == hkl) { already = true; break; }
            }
            loadedByUs = !already;
        }
    }
    ~ScopedKeyboardLayout() {
        if (loadedByUs && hkl) UnloadKeyboardLayout(hkl);
    }
};

std::wstring translateEmittedKey(HKL hkl, const INPUT& ev, bool shift, bool altGr) {
    CHECK(ev.type == INPUT_KEYBOARD);
    CHECK((ev.ki.dwFlags & KEYEVENTF_SCANCODE) != 0);
    const UINT scan = ev.ki.wScan | ((ev.ki.dwFlags & KEYEVENTF_EXTENDEDKEY) ? 0xE000u : 0u);
    const UINT vk = MapVirtualKeyExW(scan, MAPVK_VSC_TO_VK_EX, hkl);
    CHECK(vk != 0);
    BYTE state[256]{};
    if (shift) {
        state[VK_SHIFT] = 0x80;
        state[VK_LSHIFT] = 0x80;
    }
    if (altGr) {
        state[VK_CONTROL] = 0x80;
        state[VK_LCONTROL] = 0x80;
        state[VK_MENU] = 0x80;
        state[VK_RMENU] = 0x80;
    }
    wchar_t out[8]{};
    const int rc = ToUnicodeEx(vk, ev.ki.wScan, state, out, 8, 0, hkl);
    if (rc > 0) return std::wstring(out, static_cast<size_t>(rc));
    return {};
}

std::wstring pressAndTranslate(Input& input, RecordedSink& sink, HKL hkl, std::string_view code, bool shift = false, bool altGr = false) {
    sink.clear();
    auto down = makeBinaryKey(true, code);
    auto up = makeBinaryKey(false, code);
    input.receiveBinary(down.data(), down.size());
    input.receiveBinary(up.data(), up.size());
    CHECK(sink.events.size() == 2);
    return translateEmittedKey(hkl, sink.events[0], shift, altGr);
}

void testLayoutTranslationMatrix() {
    RecordedSink sink;
    Input input(RECT{0, 0, 1920, 1080}, &RecordedSink::callback, &sink);

    // Spanish (Spain) 0000040A
    {
        ScopedKeyboardLayout es(L"0000040A");
        CHECK(es.hkl != nullptr);
        CHECK(pressAndTranslate(input, sink, es.hkl, "Semicolon", false) == L"\u00F1"); // ñ
        CHECK(pressAndTranslate(input, sink, es.hkl, "Semicolon", true) == L"\u00D1");  // Ñ
        CHECK(pressAndTranslate(input, sink, es.hkl, "IntlBackslash", false) == L"<");
        CHECK(pressAndTranslate(input, sink, es.hkl, "IntlBackslash", true) == L">");
        CHECK(pressAndTranslate(input, sink, es.hkl, "Minus", false) == L"'");
        CHECK(pressAndTranslate(input, sink, es.hkl, "Minus", true) == L"?");
        CHECK(pressAndTranslate(input, sink, es.hkl, "Equal", false) == L"\u00A1");     // ¡
        CHECK(pressAndTranslate(input, sink, es.hkl, "Equal", true) == L"\u00BF");      // ¿
        CHECK(pressAndTranslate(input, sink, es.hkl, "Slash", false) == L"-");
        CHECK(pressAndTranslate(input, sink, es.hkl, "Slash", true) == L"_");
        CHECK(pressAndTranslate(input, sink, es.hkl, "Backslash", false) == L"\u00E7"); // ç
        CHECK(pressAndTranslate(input, sink, es.hkl, "Backslash", true) == L"\u00C7");  // Ç
        CHECK(pressAndTranslate(input, sink, es.hkl, "Backquote", false) == L"\u00BA"); // º
        CHECK(pressAndTranslate(input, sink, es.hkl, "Backquote", true) == L"\u00AA");  // ª
        CHECK(pressAndTranslate(input, sink, es.hkl, "BracketRight", false) == L"+");
        CHECK(pressAndTranslate(input, sink, es.hkl, "BracketRight", true) == L"*");

        // Dead key composition: ´ + a -> á, ¨ + u -> ü, ` + e -> è
        CHECK(pressAndTranslate(input, sink, es.hkl, "Quote", false).empty());
        CHECK(pressAndTranslate(input, sink, es.hkl, "KeyA", false) == L"\u00E1");      // á
        CHECK(pressAndTranslate(input, sink, es.hkl, "Quote", true).empty());
        CHECK(pressAndTranslate(input, sink, es.hkl, "KeyU", false) == L"\u00FC");      // ü
        CHECK(pressAndTranslate(input, sink, es.hkl, "BracketLeft", false).empty());
        CHECK(pressAndTranslate(input, sink, es.hkl, "KeyE", false) == L"\u00E8");      // è

        // AltGr combinations
        CHECK(pressAndTranslate(input, sink, es.hkl, "Digit2", false, true) == L"@");
        CHECK(pressAndTranslate(input, sink, es.hkl, "KeyE", false, true) == L"\u20AC"); // €
    }

    // US English 00000409
    {
        ScopedKeyboardLayout us(L"00000409");
        CHECK(us.hkl != nullptr);
        CHECK(pressAndTranslate(input, sink, us.hkl, "Semicolon", false) == L";");
        CHECK(pressAndTranslate(input, sink, us.hkl, "Semicolon", true) == L":");
        CHECK(pressAndTranslate(input, sink, us.hkl, "Slash", false) == L"/");
        CHECK(pressAndTranslate(input, sink, us.hkl, "Slash", true) == L"?");
        CHECK(pressAndTranslate(input, sink, us.hkl, "Minus", false) == L"-");
        CHECK(pressAndTranslate(input, sink, us.hkl, "Minus", true) == L"_");
        CHECK(pressAndTranslate(input, sink, us.hkl, "Equal", false) == L"=");
        CHECK(pressAndTranslate(input, sink, us.hkl, "Equal", true) == L"+");
        CHECK(pressAndTranslate(input, sink, us.hkl, "Quote", false) == L"'");
        CHECK(pressAndTranslate(input, sink, us.hkl, "Quote", true) == L"\"");
        CHECK(pressAndTranslate(input, sink, us.hkl, "Backquote", false) == L"`");
        CHECK(pressAndTranslate(input, sink, us.hkl, "Backquote", true) == L"~");
    }
}

struct LiveCapture {
    std::wstring chars;
    std::vector<WPARAM> keydowns;
    bool ctrlDownOnKeyC = false;
};

LRESULT CALLBACK liveWndProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    auto* cap = reinterpret_cast<LiveCapture*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
    if (cap) {
        if (msg == WM_CHAR) {
            cap->chars.push_back(static_cast<wchar_t>(wp));
            return 0;
        }
        if (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN) {
            cap->keydowns.push_back(wp);
            if (wp == 'C' && (GetKeyState(VK_CONTROL) & 0x8000)) {
                cap->ctrlDownOnKeyC = true;
            }
            return 0;
        }
    }
    return DefWindowProcW(hwnd, msg, wp, lp);
}

void pumpMessages(DWORD ms, bool ignorePackets = false) {
    const ULONGLONG deadline = GetTickCount64() + ms;
    MSG msg{};
    while (GetTickCount64() < deadline) {
        while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
            if (ignorePackets && (msg.message == WM_KEYDOWN || msg.message == WM_KEYUP)
                && msg.wParam == VK_PACKET) continue;
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        Sleep(5);
    }
}

void liveTap(Input& input, std::string_view code, bool useBinary = false) {
    if (useBinary) {
        auto d = makeBinaryKey(true, code);
        auto u = makeBinaryKey(false, code);
        input.receiveBinary(d.data(), d.size());
        pumpMessages(20);
        input.receiveBinary(u.data(), u.size());
    } else {
        input.receive(makeJsonKey(true, code));
        pumpMessages(20);
        input.receive(makeJsonKey(false, code));
    }
    pumpMessages(30);
}

void testLiveSendInput(bool textOnly = false) {
    WNDCLASSW wc{};
    wc.lpfnWndProc = liveWndProc;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpszClassName = L"TailRemoteInputLiveTest";
    RegisterClassW(&wc);

    LiveCapture cap;
    HWND hwnd = CreateWindowExW(
        WS_EX_TOPMOST, wc.lpszClassName, L"TailRemote Input Live Test",
        WS_POPUP | WS_VISIBLE, 40, 40, 240, 120,
        nullptr, nullptr, wc.hInstance, nullptr);
    CHECK(hwnd != nullptr);
    SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(&cap));
    ShowWindow(hwnd, SW_SHOW);
    SetForegroundWindow(hwnd);
    SetFocus(hwnd);
    pumpMessages(100);
    if (GetForegroundWindow() != hwnd) {
        if (textOnly) {
            std::puts("SKIP live text test: foreground focus unavailable");
            DestroyWindow(hwnd);
            return;
        }
        std::fprintf(stderr, "FAIL: live test window did not acquire foreground focus (interactive desktop required)\n");
        DestroyWindow(hwnd);
        std::exit(1);
    }

    const HKL origLayout = GetKeyboardLayout(0);
    Input input(RECT{0, 0, 1920, 1080});
    struct Guard {
        Input* in;
        HKL orig;
        HWND hwnd;
        ~Guard() {
            in->release();
            ActivateKeyboardLayout(orig, 0);
            DestroyWindow(hwnd);
        }
    } guard{&input, origLayout, hwnd};

    // The target controls whether injected Unicode packets become text.
    CHECK(input.receive(R"({"type":"InputHello","v":2})").find("InputCapabilities") != std::string::npos);
    CHECK(GetForegroundWindow() == hwnd);
    auto result = input.receive(R"({"type":"TextInput","v":2,"seq":1,"text":"\u4e2d\ud83d\ude00"})");
    CHECK(result.find("\"ok\":true") != std::string::npos);
    pumpMessages(150);
    CHECK(cap.chars == L"\u4e2d\U0001F600");
    cap.chars.clear();
    CHECK(GetForegroundWindow() == hwnd);
    result = input.receive(R"({"type":"TextInput","v":2,"seq":2,"text":"\u4e2d"})");
    CHECK(result.find("\"ok\":true") != std::string::npos);
    pumpMessages(150, true);
    CHECK(cap.chars.empty());

    // Wait beyond the longest Windows keyboard repeat delay.
    CHECK(GetForegroundWindow() == hwnd);
    cap.keydowns.clear();
    input.receive(makeJsonKey(true, "Backspace"));
    pumpMessages(1200);
    input.receive(makeJsonKey(false, "Backspace"));
    pumpMessages(50);
    CHECK(cap.keydowns.size() == 1 && cap.keydowns.front() == VK_BACK);
    std::puts("PASS live Unicode, packet filtering and injected repeat checks");
    if (textOnly) return;

    // Spanish layout live test
    {
        ScopedKeyboardLayout es(L"0000040A");
        CHECK(es.hkl != nullptr);
        CHECK(ActivateKeyboardLayout(es.hkl, 0) != nullptr);
        pumpMessages(50);

        cap.chars.clear();
        liveTap(input, "Semicolon", false);     // ñ
        input.receive(makeJsonKey(true, "ShiftLeft"));
        pumpMessages(20);
        liveTap(input, "Semicolon", true);      // Ñ
        input.release();                        // verify release clears ShiftLeft
        pumpMessages(30);
        liveTap(input, "IntlBackslash", true);  // <
        input.receive(makeJsonKey(true, "ShiftLeft"));
        pumpMessages(20);
        liveTap(input, "IntlBackslash", false); // >
        input.receive(makeJsonKey(false, "ShiftLeft"));
        pumpMessages(20);
        liveTap(input, "Slash", true);          // -
        liveTap(input, "Quote", true);          // dead ´
        liveTap(input, "KeyA", false);          // á
        liveTap(input, "BracketLeft", false);   // dead `
        liveTap(input, "KeyA", true);           // à

        CHECK(cap.chars == L"\u00F1\u00D1<>-\u00E1\u00E0");

        // Standalone AltRight (E0 38) + Digit2 -> @, AltRight + KeyE -> €
        cap.chars.clear();
        auto altDown = makeBinaryKey(true, "AltRight");
        auto altUp = makeBinaryKey(false, "AltRight");
        input.receiveBinary(altDown.data(), altDown.size());
        pumpMessages(20);
        liveTap(input, "Digit2", true);
        liveTap(input, "KeyE", false);
        input.receiveBinary(altUp.data(), altUp.size());
        pumpMessages(30);
        CHECK(cap.chars == L"@\u20AC");

        // Navigation keys + Ctrl+C shortcut
        cap.keydowns.clear();
        cap.ctrlDownOnKeyC = false;
        liveTap(input, "ArrowLeft", true);
        liveTap(input, "Home", false);
        liveTap(input, "Delete", true);
        liveTap(input, "NumpadEnter", false);
        input.receive(makeJsonKey(true, "ControlLeft"));
        pumpMessages(20);
        liveTap(input, "KeyC", true);
        input.receive(makeJsonKey(false, "ControlLeft"));
        pumpMessages(20);
        auto hasVk = [&](WPARAM vk) {
            for (WPARAM w : cap.keydowns) if (w == vk) return true;
            return false;
        };
        CHECK(hasVk(VK_LEFT));
        CHECK(hasVk(VK_HOME));
        CHECK(hasVk(VK_DELETE));
        CHECK(hasVk(VK_RETURN));
        CHECK(cap.ctrlDownOnKeyC);
    }

    // US layout live test
    {
        ScopedKeyboardLayout us(L"00000409");
        CHECK(us.hkl != nullptr);
        CHECK(ActivateKeyboardLayout(us.hkl, 0) != nullptr);
        pumpMessages(50);

        cap.chars.clear();
        liveTap(input, "Semicolon", false); // ;
        liveTap(input, "Slash", true);      // /
        liveTap(input, "Quote", false);     // '
        CHECK(cap.chars == L";/'");
    }
}

} // namespace

int testSwipe(HWND target);

int main(int argc, char** argv) {
    if (argc > 1 && std::strcmp(argv[1], "--swipe") == 0)
        return testSwipe(argc > 2 ? reinterpret_cast<HWND>(std::strtoull(argv[2], nullptr, 10)) : nullptr);
    if (argc > 1 && std::strcmp(argv[1], "--live-text") == 0) {
        testLiveSendInput(true);
        return 0;
    }
    testNegotiatedInput();
    testTouchEpochAndTrace();
    testTouchDesktopSwitch();
    testTouchRecovery();
    testScanCodeMapping();
    testHeldKeysRepeatReleaseAndMalformed();
    testMouseButtonsAndXButtons();
    testDragLifetime();
    testLayoutTranslationMatrix();
    if (argc > 1 && std::strcmp(argv[1], "--live") == 0) {
        testLiveSendInput();
        std::printf("PASS test_input + --live (%d checks)\n", g_checks);
    } else {
        std::printf("PASS test_input (%d checks)\n", g_checks);
    }
    return 0;
}
