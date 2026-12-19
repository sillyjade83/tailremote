#include "Input.h"
#include "media/DesktopSync.h"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstring>
#include <cstdio>
#include <cwchar>
#include "Json.h"

namespace tv {
namespace {
constexpr uint8_t kPauseSlot = 0x45u;
constexpr uint8_t kClearSlot = 0xFFu; // Virtual key only, distinct from physical Numpad5.

bool syncDesktop(bool force = false) {
    thread_local auto lastSync = std::chrono::steady_clock::time_point{};
    const auto now = std::chrono::steady_clock::now();
    if (!force && lastSync.time_since_epoch().count() != 0 &&
        now - lastSync < std::chrono::milliseconds(500)) {
        return false;
    }
    lastSync = now;
    return syncThreadInputDesktop();
}

// Encodes an IBM PC AT Set-1 physical scan code in 1 byte (0 = unmapped):
// bits 0..6 = scan code (0x01..0x7E), bit 7 (0x80) = extended E0 prefix.
// Reserved slots for Pause and Clear use virtual keys in sendKey().
uint8_t scanCode(std::string_view code) {
    if (code.size() == 4 && code.starts_with("Key") && code[3] >= 'A' && code[3] <= 'Z') {
        static constexpr uint8_t kLetterScans[26] = {
            0x1E, 0x30, 0x2E, 0x20, 0x12, 0x21, 0x22, 0x23, 0x17, 0x24, 0x25, 0x26, 0x32,
            0x31, 0x18, 0x19, 0x10, 0x13, 0x1F, 0x14, 0x16, 0x2F, 0x11, 0x2D, 0x15, 0x2C,
        };
        return kLetterScans[code[3] - 'A'];
    }
    if (code.size() == 6 && code.starts_with("Digit") && code[5] >= '0' && code[5] <= '9') {
        return code[5] == '0' ? uint8_t(0x0Bu) : static_cast<uint8_t>(0x02u + (code[5] - '1'));
    }
    if (code.size() == 7 && code.starts_with("Numpad") && code[6] >= '0' && code[6] <= '9') {
        static constexpr uint8_t kNumpadDigitScans[10] = {
            0x52, 0x4F, 0x50, 0x51, 0x4B, 0x4C, 0x4D, 0x47, 0x48, 0x49,
        };
        return kNumpadDigitScans[code[6] - '0'];
    }
    if (code.size() >= 2 && code.size() <= 3 && code[0] == 'F' && code[1] >= '1' && code[1] <= '9') {
        int n = code[1] - '0';
        if (code.size() == 3) {
            if (code[2] < '0' || code[2] > '9') return 0;
            n = n * 10 + (code[2] - '0');
        }
        if (n >= 1 && n <= 24) {
            static constexpr uint8_t kFuncScans[24] = {
                0x3B, 0x3C, 0x3D, 0x3E, 0x3F, 0x40, 0x41, 0x42, 0x43, 0x44, 0x57, 0x58,
                0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6A, 0x6B, 0x6C, 0x6D, 0x6E, 0x76,
            };
            return kFuncScans[n - 1];
        }
    }
    struct ScanEntry { std::string_view name; uint8_t encoded; };
    static constexpr ScanEntry keys[] = {
        {"Escape", 0x01}, {"Minus", 0x0C}, {"Equal", 0x0D}, {"Backspace", 0x0E}, {"Tab", 0x0F},
        {"BracketLeft", 0x1A}, {"BracketRight", 0x1B}, {"Enter", 0x1C}, {"ControlLeft", 0x1D},
        {"Semicolon", 0x27}, {"Quote", 0x28}, {"Backquote", 0x29}, {"ShiftLeft", 0x2A},
        {"Backslash", 0x2B}, {"IntlHash", 0x2B}, {"Comma", 0x33}, {"Period", 0x34},
        {"Slash", 0x35}, {"ShiftRight", 0x36}, {"NumpadMultiply", 0x37}, {"AltLeft", 0x38},
        {"Space", 0x39}, {"CapsLock", 0x3A}, {"Pause", kPauseSlot}, {"Clear", kClearSlot}, {"ScrollLock", 0x46},
        {"NumpadSubtract", 0x4A}, {"NumpadAdd", 0x4E}, {"NumpadDecimal", 0x53},
        {"IntlBackslash", 0x56}, {"NumpadEqual", 0x59}, {"IntlRo", 0x73}, {"IntlYen", 0x7D},
        {"NumpadComma", 0x7E},
        // Extended (E0-prefixed) keys: bit 7 set
        {"NumpadEnter", 0x9C}, {"ControlRight", 0x9D}, {"NumpadDivide", 0xB5},
        {"PrintScreen", 0xB7}, {"AltRight", 0xB8}, {"NumLock", 0xC5}, {"Home", 0xC7},
        {"ArrowUp", 0xC8}, {"PageUp", 0xC9}, {"ArrowLeft", 0xCB}, {"ArrowRight", 0xCD},
        {"End", 0xCF}, {"ArrowDown", 0xD0}, {"PageDown", 0xD1}, {"Insert", 0xD2},
        {"Delete", 0xD3}, {"MetaLeft", 0xDB}, {"MetaRight", 0xDC}, {"ContextMenu", 0xDD},
    };
    for (const auto& entry : keys) {
        if (entry.name == code) return entry.encoded;
    }
    return 0;
}
constexpr unsigned kMouseButtonCount = 5;
constexpr DWORD downFlags[kMouseButtonCount] = {
    MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_XDOWN, MOUSEEVENTF_XDOWN,
};
constexpr DWORD upFlags[kMouseButtonCount] = {
    MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_XUP, MOUSEEVENTF_XUP,
};
constexpr DWORD buttonData[kMouseButtonCount] = {0, 0, 0, XBUTTON1, XBUTTON2};
uint16_t readLE16(const uint8_t* p) {
    return static_cast<uint16_t>(p[0]) | static_cast<uint16_t>(static_cast<uint16_t>(p[1]) << 8);
}
uint32_t readLE32(const uint8_t* p) {
    return static_cast<uint32_t>(p[0])
        | (static_cast<uint32_t>(p[1]) << 8)
        | (static_cast<uint32_t>(p[2]) << 16)
        | (static_cast<uint32_t>(p[3]) << 24);
}
float readLEFloat(const uint8_t* p) {
    const uint32_t bits = readLE32(p);
    float value = 0.0f;
    std::memcpy(&value, &bits, sizeof(value));
    return value;
}
LONG normCoord(double norm, LONG lo, LONG hi, int origin, int extent) {
    const double pixel = lo + std::clamp(norm, 0., 1.) * (hi - lo - 1);
    return LONG(std::clamp((pixel - GetSystemMetrics(origin)) * 65535. / std::max(1, GetSystemMetrics(extent) - 1), 0., 65535.));
}
}
bool Input::sendInputs(UINT count, INPUT* events) {
    if (sink_) {
        sink_(sinkCtx_, count, events);
        return true;
    }
    UINT sent = SendInput(count, events, sizeof(INPUT));
    if (sent < count) {
        syncDesktop(true);
        sent += SendInput(count - sent, events + sent, sizeof(INPUT));
    }
    return sent == count;
}
bool Input::mouse(DWORD flags, LONG x, LONG y, DWORD data) {
    INPUT e{};
    e.type = INPUT_MOUSE;
    e.mi = {x, y, data, flags, 0, 0};
    return sendInputs(1, &e);
}
void Input::mouseButton(uint8_t button, bool down) {
    const uint8_t mask = static_cast<uint8_t>(1u << button);
    if (down && !(buttons_ & mask)) {
        if (!mouse(downFlags[button], 0, 0, buttonData[button])) return;
        if (!buttons_ && !sink_) buttonDesktop_ = desktopObjectName(GetThreadDesktop(GetCurrentThreadId()));
        lastButtonUpdate_ = GetTickCount64();
        buttons_ |= mask;
    } else if (!down && (buttons_ & mask)) {
        // Keep ownership on injection failure so maintenance can retry.
        if (mouse(upFlags[button], 0, 0, buttonData[button])) {
            buttons_ &= static_cast<uint8_t>(~mask);
            if (!buttons_) buttonDesktop_.clear();
        }
    }
}
void Input::sendKey(uint8_t encoded, bool up) {
    INPUT e{};
    e.type = INPUT_KEYBOARD;
    if (encoded == kPauseSlot || encoded == kClearSlot) {
        e.ki.wVk = encoded == kPauseSlot ? VK_PAUSE : VK_CLEAR;
        e.ki.dwFlags = up ? KEYEVENTF_KEYUP : 0u;
    } else {
        e.ki.wScan = static_cast<WORD>(encoded & 0x7Fu);
        e.ki.dwFlags = KEYEVENTF_SCANCODE
            | ((encoded & 0x80u) ? KEYEVENTF_EXTENDEDKEY : 0u)
            | (up ? KEYEVENTF_KEYUP : 0u);
    }
    sendInputs(1, &e);
}
void Input::handleKey(std::string_view code, bool down) {
    const uint8_t encoded = scanCode(code);
    if (!encoded) return;
    const uint64_t bit = 1ULL << (encoded & 63u);
    uint64_t& word = keys_[encoded >> 6u];
    if (down) {
        sendKey(encoded, false);
        word |= bit;
    } else if (word & bit) {
        word &= ~bit;
        sendKey(encoded, true);
    }
}
void Input::receiveBinary(const uint8_t* data, size_t len) {
    if (!data || len == 0) return;
    const uint8_t tag = data[0];
    std::lock_guard lock(mutex_);
    if (!sink_ && syncDesktop() && buttons_) releaseButtons();
    switch (tag) {
    case 0x01: { // mousemove: type(u8=1), mods(u8), x(u16), y(u16), seq(u32)
        if (len != 10) return;
        const uint16_t xRaw = readLE16(data + 2);
        const uint16_t yRaw = readLE16(data + 4);
        const uint32_t seq = readLE32(data + 6);
        if (seq != 0) {
            if (hasPointerSeq_ && static_cast<int32_t>(seq - lastPointerSeq_) <= 0) return;
            lastPointerSeq_ = seq;
            hasPointerSeq_ = true;
        }
        if (buttons_) lastButtonUpdate_ = GetTickCount64();
        mouse(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
            normCoord(static_cast<double>(xRaw) / 65535.0, bounds_.left, bounds_.right, SM_XVIRTUALSCREEN, SM_CXVIRTUALSCREEN),
            normCoord(static_cast<double>(yRaw) / 65535.0, bounds_.top, bounds_.bottom, SM_YVIRTUALSCREEN, SM_CYVIRTUALSCREEN));
        break;
    }
    case 0x02:   // mousedown: type(u8=2), mods(u8), button(u8), x(u16), y(u16), seq(u32)
    case 0x03: { // mouseup:   type(u8=3), mods(u8), button(u8), x(u16), y(u16), seq(u32)
        if (len != 11) return;
        const uint8_t button = data[2];
        if (button >= kMouseButtonCount) return;
        const uint16_t xRaw = readLE16(data + 3);
        const uint16_t yRaw = readLE16(data + 5);
        const uint32_t seq = readLE32(data + 7);
        if (seq != 0) {
            if (!hasPointerSeq_ || static_cast<int32_t>(seq - lastPointerSeq_) > 0) {
                lastPointerSeq_ = seq;
                hasPointerSeq_ = true;
            }
        }
        mouse(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
            normCoord(static_cast<double>(xRaw) / 65535.0, bounds_.left, bounds_.right, SM_XVIRTUALSCREEN, SM_CXVIRTUALSCREEN),
            normCoord(static_cast<double>(yRaw) / 65535.0, bounds_.top, bounds_.bottom, SM_YVIRTUALSCREEN, SM_CYVIRTUALSCREEN));
        mouseButton(button, tag == 0x02);
        break;
    }
    case 0x04: { // wheel: type(u8=4), mods(u8), flags(u8: bit0=pixel, bit1=hasCoords), x(u16), y(u16), dx(f32), dy(f32)
        if (len != 15) return;
        const uint8_t flags = data[2];
        const uint16_t xRaw = readLE16(data + 3);
        const uint16_t yRaw = readLE16(data + 5);
        const float dxRaw = readLEFloat(data + 7);
        const float dyRaw = readLEFloat(data + 11);
        if (!std::isfinite(dxRaw) || !std::isfinite(dyRaw)) return;
        if (flags & 0x02u) {
            mouse(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
                normCoord(static_cast<double>(xRaw) / 65535.0, bounds_.left, bounds_.right, SM_XVIRTUALSCREEN, SM_CXVIRTUALSCREEN),
                normCoord(static_cast<double>(yRaw) / 65535.0, bounds_.top, bounds_.bottom, SM_YVIRTUALSCREEN, SM_CYVIRTUALSCREEN));
        }
        const auto dy = LONG(std::clamp(-static_cast<double>(dyRaw), -2000., 2000.));
        const auto dx = LONG(std::clamp(static_cast<double>(dxRaw), -2000., 2000.));
        if (dy) mouse(MOUSEEVENTF_WHEEL, 0, 0, dy);
        if (dx) mouse(MOUSEEVENTF_HWHEEL, 0, 0, dx);
        break;
    }
    case 0x05:   // keydown: type(u8=5), mods(u8), repeat(u8), codeLen(u8), utf8(code)
    case 0x06: { // keyup:   type(u8=6), mods(u8), repeat(u8), codeLen(u8), utf8(code)
        if (len < 4) return;
        const uint8_t codeLen = data[3];
        if (codeLen == 0 || len != static_cast<size_t>(4u + codeLen)) return;
        std::string_view code(reinterpret_cast<const char*>(data + 4), codeLen);
        handleKey(code, tag == 0x05);
        break;
    }
    default:
        break;
    }
}
namespace {
// Windows requires each frame to include every active pointer in the process.
// One viewer at a time owns the single remote contact. Pairs stay local.
std::mutex injectionMutex;
Input* owner = nullptr;
struct TouchApi {
    decltype(&InjectTouchInput) inject = nullptr;
    DWORD session = 0;
    DWORD error = ERROR_NOT_SUPPORTED;
    TouchApi() {
        if (!ProcessIdToSessionId(GetCurrentProcessId(), &session)) {
            error = GetLastError();
            return;
        }
        if (!session) return;
        auto dll = GetModuleHandleW(L"user32.dll");
        auto init = reinterpret_cast<decltype(&InitializeTouchInjection)>(
            GetProcAddress(dll, "InitializeTouchInjection"));
        auto fn = reinterpret_cast<decltype(inject)>(GetProcAddress(dll, "InjectTouchInput"));
        if (!init || !fn) { error = ERROR_PROC_NOT_FOUND; return; }
        if (init(1, TOUCH_FEEDBACK_DEFAULT)) {
            inject = fn;
            error = ERROR_SUCCESS;
        } else {
            error = GetLastError();
        }
    }
};
TouchApi& touchApi() {
    static TouchApi api;
    return api;
}
// Never collect window titles or message payloads.
void traceRejection(const char* reason, int result, DWORD error, int64_t id,
                    int64_t clientEpoch, uint64_t hostEpoch, POINT point) {
    const HWND window = GetForegroundWindow();
    RECT rect{};
    MONITORINFO monitor{};
    monitor.cbSize = sizeof monitor;
    const bool full = window && GetWindowRect(window, &rect) &&
        GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST), &monitor) &&
        rect.left <= monitor.rcMonitor.left && rect.right >= monitor.rcMonitor.right &&
        rect.top <= monitor.rcMonitor.top && rect.bottom >= monitor.rcMonitor.bottom;
    const bool top = window && (GetWindowLongPtrW(window, GWL_EXSTYLE) & WS_EX_TOPMOST);
    HDESK input = OpenInputDesktop(0, FALSE, DESKTOP_READOBJECTS);
    const auto name = desktopObjectName(input);
    if (input) CloseDesktop(input);
    wchar_t line[512];
    std::swprintf(line, 512,
        L"TailRemote TouchReject reason=%hs result=%d error=%lu id=%lld slot=0 clientEpoch=%lld hostEpoch=%llu xy=%ld,%ld desktop=%.96ls fullscreen=%d topmost=%d\n",
        reason, result, error, id, clientEpoch, hostEpoch, point.x, point.y,
        name.empty() ? L"unknown" : name.c_str(), int(full), int(top));
    OutputDebugStringW(line);
}
LONG touchPixel(double n, LONG lo, LONG hi, int origin, int size, bool test) {
    const double pixel = lo + std::clamp(n, 0., 1.) * (double(hi) - lo - 1.);
    if (test) return LONG(std::round(pixel));
    const double first = GetSystemMetrics(origin);
    const double last = first + std::max(1, GetSystemMetrics(size)) - 1;
    return LONG(std::clamp(std::round(pixel), first, last));
}
}

// Probe the active desktop, not the maintenance thread's desktop. An
// inaccessible desktop or a generic ERROR_ACCESS_DENIED is not proof of UAC.
bool Input::refreshDesktop() {
    std::wstring next;
    if (probe_) next = probe_(sinkCtx_);
    else if (sink_) next = L"Default";
    else if (HDESK active = OpenInputDesktop(0, FALSE, DESKTOP_READOBJECTS)) {
        next = desktopObjectName(active);
        CloseDesktop(active);
    }
    if (_wcsicmp(next.c_str(), L"Winlogon") == 0) next = L"Winlogon";
    if (_wcsicmp(next.c_str(), L"Default") == 0) next = L"Default";
    if (negotiated_ && next == desktop_) return false;
    desktop_ = next;
    mouseError_ = 0;
    if (!negotiated_) return false;
    cancelTouch();
    releaseButtons();
    ++epoch_;
    return true;
}

std::string Input::capabilities(bool changed, bool recover) {
    const bool normal = desktop_ == L"Default";
    const bool secure = desktop_ == L"Winlogon";
    bool available = false;
    const char* reason = "";
    if (!normal) {
        touchError_ = mouseError_ ? mouseError_ : ERROR_ACCESS_DENIED;
        reason = mouseError_ ? "mouse-unavailable" : secure ? "secure-desktop" : "desktop-unavailable";
    } else {
        available = recover && !changed ? recoverTouch() : touchAvailable(changed);
        if (!available && changed && touchError_ == ERROR_BUSY) available = touchAvailable();
        if (!available) reason = touchError_ == ERROR_ACCESS_DENIED ? "access-denied" : "unavailable";
    }
    if (touchDebug_) {
        char line[192];
        std::snprintf(line, sizeof line, "TailRemote %s result=%d error=%lu epoch=%llu active=%lld reason=%s\n",
                      recover ? "TouchRecover" : "TouchDesktop", int(available), touchError_, epoch_, contact_,
                      available ? "default" : reason);
        OutputDebugStringA(line);
    }
    return std::string(R"({"type":"InputCapabilities","v":2,"keys":true,"text":true,"maxBytes":768,"maxContacts":1,"nativeTouch":)")
        + (available ? "true" : "false") + ",\"touchError\":" + std::to_string(touchError_)
        + ",\"touchReason\":\"" + reason + "\",\"epoch\":" + std::to_string(epoch_)
        + ",\"desktopChanged\":" + (changed ? "true" : "false")
        + ",\"touchDebug\":" + (touchDebug_ ? "true}" : "false}");
}

// Use a single absolute SendInput event for each user action. Never retry a
// failed DOWN on a newly active desktop, or replay a rejected native contact.
bool Input::securePointer(std::string_view action, int button, double x, double y) {
    const auto mask = static_cast<uint8_t>(1u << button);
    if (action == "up" && !(buttons_ & mask)) return true;
    if (action == "down" && (buttons_ & mask)) return true;
    if (!sink_) {
        const auto state = syncThreadInputDesktopDetailed();
        if (!state.attachedToInput || !state.isSecure ||
            _wcsicmp(desktopObjectName(GetThreadDesktop(GetCurrentThreadId())).c_str(), desktop_.c_str()) != 0) {
            mouseError_ = state.lastError ? state.lastError : ERROR_ACCESS_DENIED;
            return false;
        }
    }
    INPUT event{};
    event.type = INPUT_MOUSE;
    auto& mi = event.mi;
    mi.dx = normCoord(x, bounds_.left, bounds_.right, SM_XVIRTUALSCREEN, SM_CXVIRTUALSCREEN);
    mi.dy = normCoord(y, bounds_.top, bounds_.bottom, SM_YVIRTUALSCREEN, SM_CYVIRTUALSCREEN);
    mi.dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK;
    if (action == "down") mi.dwFlags |= downFlags[button];
    if (action == "up") mi.dwFlags |= upFlags[button];
    if (sink_) sink_(sinkCtx_, 1, &event);
    else {
        SetLastError(ERROR_SUCCESS);
        if (SendInput(1, &event, sizeof event) != 1) {
            mouseError_ = GetLastError();
            if (!mouseError_) mouseError_ = ERROR_GEN_FAILURE;
            return false;
        }
    }
    if (action == "down") {
        buttons_ |= mask;
        buttonDesktop_ = desktop_;
    } else if (action == "up") {
        buttons_ &= static_cast<uint8_t>(~mask);
        if (!buttons_) buttonDesktop_.clear();
    }
    lastButtonUpdate_ = GetTickCount64();
    return true;
}

bool Input::touchAvailable(bool reset) {
    touchError_ = 0;
    if (!sink_) {
        auto desktop = checkThreadInputDesktop();
        if (desktop.mismatch && !desktop.isSecure) {
            if (syncThreadInputDesktopDetailed().changed) releaseButtons();
            desktop = checkThreadInputDesktop();
        }
        if (!desktop.attachedToInput || desktop.isSecure) {
            touchError_ = desktop.lastError ? desktop.lastError : ERROR_ACCESS_DENIED;
            return false;
        }
    }
    std::lock_guard lock(injectionMutex);
    if (reset && owner && owner != this) {
        touchError_ = ERROR_BUSY;
        return false;
    }
    if (sink_) {
        if (reset && reset_) touchError_ = reset_(sinkCtx_);
        return touchSink_ && !touchError_;
    }
    auto& api = touchApi();
    if (reset) api = TouchApi{};
    touchError_ = api.error;
    return api.inject != nullptr;
}

bool Input::recoverTouch() {
    cancelTouch();
    ++epoch_; // Fence every outstanding frame, even if initialization fails.
    const auto now = GetTickCount64();
    if (resets_[resetIndex_] && now - resets_[resetIndex_] < 5000) {
        touchError_ = ERROR_RETRY;
        return false;
    }
    resets_[resetIndex_] = now;
    resetIndex_ = (resetIndex_ + 1) % 3;
    return touchAvailable(true);
}

bool Input::injectTouch(int64_t id, POINT point, UINT32 flags) {
    std::lock_guard lock(injectionMutex);
    attemptedPoint_ = point;
    if (owner && owner != this) {
        touchError_ = ERROR_BUSY;
        return false;
    }
    POINTER_TOUCH_INFO info{};
    auto& pi = info.pointerInfo;
    pi.pointerType = PT_TOUCH;
    // InitializeTouchInjection(1, ...) reserves only zero-based slot 0.
    // The browser ID identifies the gesture on the wire, never the slot.
    pi.pointerId = 0;
    pi.ptPixelLocation = point;
    pi.pointerFlags = flags;
    bool ok = false;
    if (touchSink_) {
        ok = touchSink_(sinkCtx_, info);
        touchError_ = ok ? 0 : ERROR_GEN_FAILURE;
    } else if (!sink_ && touchApi().inject) {
        // Adjacent frames can fall in the same Windows timestamp tick.
        for (int attempt = 0; attempt < 3; ++attempt) {
            ok = touchApi().inject(1, &info) != FALSE;
            touchError_ = ok ? ERROR_SUCCESS : GetLastError();
            if (touchDebug_) {
                const char* action = flags & POINTER_FLAG_CANCELED ? "cancel" : flags & POINTER_FLAG_DOWN ? "down" :
                    flags & POINTER_FLAG_UP ? "up" : "update";
                char line[256];
                std::snprintf(line, sizeof line,
                    "TailRemote InjectTouchInput session=%lu thread=%lu id=%lld ptr=0 %s xy=%ld,%ld flags=%x result=%d error=%lu\n",
                    touchApi().session, GetCurrentThreadId(), id, action, point.x, point.y, flags, int(ok), touchError_);
                OutputDebugStringA(line);
            }
            if (ok || touchError_ != ERROR_NOT_READY) break;
            Sleep(1);
        }
    }
    if (ok && (flags & POINTER_FLAG_DOWN)) owner = this;
    if ((flags & POINTER_FLAG_UP) && ok) owner = nullptr;
    if (ok) lastPoint_ = point;
    return ok;
}

bool Input::cancelTouch() {
    if (contact_ < 0) return true;
    // Never turn a failed cancellation into a click. Keep ownership through
    // the retry, then retire the slot even if Windows already discarded it.
    const auto flags = POINTER_FLAG_UP | POINTER_FLAG_CANCELED;
    const bool ok = injectTouch(contact_, lastPoint_, flags) || injectTouch(contact_, lastPoint_, flags);
    if (!ok) {
        std::lock_guard lock(injectionMutex);
        if (owner == this) owner = nullptr;
    }
    contact_ = -1;
    return ok;
}
std::string Input::expireInput(uint64_t now) {
    std::lock_guard lock(mutex_);
    if (negotiated_ && refreshDesktop()) return capabilities(true);
    if (buttons_) {
        // The maintenance thread can be on a different desktop from the
        // injector. Compare against the desktop recorded on the first DOWN.
        bool expired = now >= lastButtonUpdate_ && now - lastButtonUpdate_ >= 5000;
        if (!expired && !sink_) {
            HDESK active = OpenInputDesktop(0, FALSE, DESKTOP_READOBJECTS);
            expired = !active || buttonDesktop_.empty() || desktopObjectName(active) != buttonDesktop_;
            if (active) CloseDesktop(active);
        }
        if (expired) releaseButtons();
    }
    if (contact_ >= 0 && now >= lastUpdate_ && now - lastUpdate_ >= 2000) cancelTouch();
    return {};
}
std::string Input::geometryMessage() const {
    return R"({"type":"TouchGeometry","v":2,"epoch":)" + std::to_string(epoch_) + "}";
}
std::string Input::setBounds(RECT bounds, bool displayChanged) {
    std::lock_guard lock(mutex_);
    if (!displayChanged && EqualRect(&bounds, &bounds_)) return {};
    cancelTouch();
    releaseButtons();
    bounds_ = bounds;
    ++epoch_;
    return negotiated_ ? geometryMessage() : std::string{};
}

bool Input::writeText(const std::string& text) {
    if (text.empty()) return false;
    const int size = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), int(text.size()), nullptr, 0);
    if (size <= 0) return false;
    std::wstring chars(size, L'\0');
    if (MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), int(text.size()), chars.data(), size) != size)
        return false;
    for (int i = 0; i < size; ++i) {
        const auto c = chars[i];
        if (c == L'\n' && i && chars[i - 1] == L'\r') continue;
        INPUT pair[2]{};
        pair[0].type = INPUT_KEYBOARD;
        auto& key = pair[0].ki;
        if (c == L'\r' || c == L'\n' || c == L'\t') {
            key.wScan = scanCode(c == L'\t' ? "Tab" : "Enter");
            key.dwFlags = KEYEVENTF_SCANCODE;
        } else {
            key.wScan = c;
            key.dwFlags = KEYEVENTF_UNICODE;
        }
        pair[1] = pair[0];
        pair[1].ki.dwFlags |= KEYEVENTF_KEYUP;
        if (!sendInputs(2, pair)) return false;
    }
    return true;
}

std::string Input::receive(std::string_view message) {
    if (message.size() > 8192) return {};
    auto doc = JsonDoc::parse(message);
    auto e = doc.root();
    if (!e.isObject()) return {};
    std::lock_guard lock(mutex_);
    auto type = e.str("type");
    auto action = e.str("action");
    const bool v2 = e["v"].isInt() && e.i64("v") == 2;
    if (type == "PointerHold" && v2) {
        if (buttons_) lastButtonUpdate_ = GetTickCount64();
        return {};
    }
    if (type == "InputHello" && v2) {
        const bool changed = refreshDesktop();
        negotiated_ = true;
        touchDebug_ = e.boolean("touchDebug");
        return capabilities(changed, e.boolean("recoverTouch"));
    }
    if (negotiated_ && (type == "TouchInput" || type == "SecurePointer") && refreshDesktop())
        return capabilities(true);
    if (type == "SecurePointer") {
        if (!v2 || !negotiated_ || desktop_ != L"Winlogon" || mouseError_ ||
            !e["epoch"].isInt() || uint64_t(e.i64("epoch")) != epoch_) return {};
        const auto button = e.i64("button", -1);
        if (!e["button"].isInt() || (button != 0 && button != 2) ||
            (action != "down" && action != "up" && action != "move") ||
            !e["x"].isNum() || !e["y"].isNum() || !std::isfinite(e.num("x")) || !std::isfinite(e.num("y"))) return {};
        if (!securePointer(action, int(button), e.num("x"), e.num("y"))) {
            releaseButtons();
            ++epoch_;
            return capabilities(true);
        }
        return {};
    }
    if (type == "TouchInput") {
        if (negotiated_ && desktop_ != L"Default") return capabilities(false);
        ++touchReceived_;
        const auto id = e.i64("id", -1);
        const auto clientEpoch = e.i64("epoch", -1);
        auto x = e["x"], y = e["y"];
        const bool validPoint = x.isNum() && y.isNum() && std::isfinite(x.num()) && std::isfinite(y.num()) &&
            bounds_.right > bounds_.left && bounds_.bottom > bounds_.top;
        const POINT point = validPoint ? POINT{
            touchPixel(x.num(), bounds_.left, bounds_.right, SM_XVIRTUALSCREEN, SM_CXVIRTUALSCREEN, sink_ != nullptr),
            touchPixel(y.num(), bounds_.top, bounds_.bottom, SM_YVIRTUALSCREEN, SM_CYVIRTUALSCREEN, sink_ != nullptr)
        } : (contact_ == id && id >= 0 ? lastPoint_ : POINT{-1, -1});
        attemptedPoint_ = point;
        int result = -1; // No injection attempted for validation failures.
        auto reply = [&](const char* reason = nullptr, DWORD error = 0) -> std::string {
            if (!reason) {
                ++touchAccepted_;
                if (!touchDebug_) return {};
            }
            if (reason && touchDebug_)
                traceRejection(reason, error == ERROR_BUSY ? -1 : result, error, id, clientEpoch, epoch_, attemptedPoint_);
            // Echo only numeric fields and local reason codes, never arbitrary payloads.
            char data[384];
            std::snprintf(data, sizeof data,
                R"({"v":2,"type":"%s","id":%lld,"seq":%lld,"received":%llu,"accepted":%llu,"active":%lld,"x":%ld,"y":%ld,"error":"%s","win32":%lu,"epoch":%llu})",
                reason ? "TouchError" : "TouchResult", id, e.i64("seq", 0), touchReceived_, touchAccepted_,
                contact_, attemptedPoint_.x, attemptedPoint_.y, reason ? reason : "", error, epoch_);
            return data;
        };
        if (!v2 || !negotiated_ || !e["id"].isInt() || id < 0 || id > UINT32_MAX) return reply("protocol");
        // Pre-epoch v2 viewers omit this field. A delayed old frame must
        // never move or cancel a contact on a newly selected desktop.
        if (e.contains("epoch") && (!e["epoch"].isInt() || uint64_t(clientEpoch) != epoch_)) {
            if (touchDebug_) traceRejection("stale", -1, 0, id, clientEpoch, epoch_, attemptedPoint_);
            return geometryMessage();
        }
        auto reject = [&](const char* reason, DWORD error) {
            cancelTouch();
            attemptedPoint_ = point;
            auto message = reply(error == ERROR_ACCESS_DENIED ? "access-denied" : reason, error);
            // In-flight updates and the client's cleanup CANCEL are obsolete.
            if (e.contains("epoch")) ++epoch_;
            return message;
        };
        if (action == "cancel" && contact_ == id) {
            if (cancelTouch()) return reply();
            result = 0;
            return reject("cancel", touchError_);
        }
        const bool down = action == "down";
        if (down ? contact_ >= 0 : contact_ != id)
            return e.contains("epoch") ? reject("contact", 0) : reply("contact");
        if ((!down && action != "update" && action != "up") || !validPoint)
            return reject("coordinates", 0);
        if (!touchAvailable()) return reject("unavailable", touchError_);
        result = 0;
        const auto flags = POINTER_FLAG_INRANGE | POINTER_FLAG_INCONTACT |
            (down ? POINTER_FLAG_DOWN : POINTER_FLAG_UPDATE);
        // UP must use exactly the preceding update location.
        if (!injectTouch(id, point, flags)) return reject(down ? "down" : "update", touchError_);
        contact_ = id;
        lastUpdate_ = GetTickCount64();
        if (action == "up") {
            if (!injectTouch(id, point, POINTER_FLAG_UP)) return reject("up", touchError_);
            contact_ = -1;
        }
        return reply();
    }
    if (type == "TextInput") {
        const auto seq = e["seq"].isInt() ? e.i64("seq") : 0;
        const auto text = e.str("text");
        const bool expected = negotiated_ && v2 && seq > 0 && uint64_t(seq) == nextText_;
        if (expected && !sink_) syncDesktop();
        const bool ok = expected && text.size() <= 768 && writeText(text);
        if (expected) ++nextText_;
        return std::string(R"({"type":"TextResult","v":2,"seq":)") + std::to_string(seq)
            + (ok ? R"(,"ok":true})" : R"(,"ok":false,"error":"invalid sequence, text or injection failure"})");
    }
    if (!sink_ && syncDesktop() && buttons_) releaseButtons();
    if (type == "key") {
        if (action == "down" || action == "up") {
            handleKey(e.str("code"), action == "down");
        }
    } else if (type == "text") {
        writeText(e.str("text"));
    } else if (type == "pointer" || type == "wheel") {
        auto xv = e["x"], yv = e["y"];
        if (!xv.isNum() || !yv.isNum() || !std::isfinite(xv.num()) || !std::isfinite(yv.num())) return {};
        int64_t button = 0;
        if (type == "pointer") {
            if (action == "down" || action == "up") {
                if (e.contains("button") && !e["button"].isInt()) return {};
                button = e.i64("button", 0);
                if (button < 0 || button >= static_cast<int64_t>(kMouseButtonCount)) return {};
            }
            const int64_t rawSeq = e["seq"].isInt() ? e.i64("seq") : 0;
            const uint32_t seq = rawSeq > 0 ? static_cast<uint32_t>(rawSeq) : 0;
            if (seq != 0) {
                if (action == "move" && hasPointerSeq_ && static_cast<int32_t>(seq - lastPointerSeq_) <= 0) return {};
                if (!hasPointerSeq_ || static_cast<int32_t>(seq - lastPointerSeq_) > 0) {
                    lastPointerSeq_ = seq;
                    hasPointerSeq_ = true;
                }
            }
        }
        if (buttons_ && type == "pointer" && action == "move") lastButtonUpdate_ = GetTickCount64();
        auto coord = [&](JsonVal v, LONG lo, LONG hi, int origin, int extent) {
            const double pixel = lo + std::clamp(v.num(), 0., 1.) * (hi - lo - 1);
            return LONG(std::clamp((pixel - GetSystemMetrics(origin)) * 65535. / std::max(1, GetSystemMetrics(extent)-1), 0., 65535.));
        };
        mouse(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
            coord(xv, bounds_.left, bounds_.right, SM_XVIRTUALSCREEN, SM_CXVIRTUALSCREEN),
            coord(yv, bounds_.top, bounds_.bottom, SM_YVIRTUALSCREEN, SM_CYVIRTUALSCREEN));
        if (type == "wheel") {
            if (!std::isfinite(e.num("dy")) || !std::isfinite(e.num("dx"))) return {};
            auto dy = LONG(std::clamp(-e.num("dy", 0.), -2000., 2000.));
            auto dx = LONG(std::clamp(e.num("dx", 0.), -2000., 2000.));
            if (dy) mouse(MOUSEEVENTF_WHEEL, 0, 0, dy);
            if (dx) mouse(MOUSEEVENTF_HWHEEL, 0, 0, dx);
        } else if (action == "down" || action == "up") {
            mouseButton(static_cast<uint8_t>(button), action == "down");
        }
    }
    return {};
}
void Input::release() {
    std::lock_guard lock(mutex_);
    cancelTouch();
    for (unsigned w = 0; w < 4; ++w) {
        uint64_t bits = keys_[w];
        keys_[w] = 0;
        for (unsigned b = 0; bits; ++b, bits >>= 1u) {
            if (bits & 1ULL) sendKey(static_cast<uint8_t>(w * 64u + b), true);
        }
    }
    releaseButtons();
}
// Called with mutex_ held. Only release buttons owned by this session.
void Input::releaseButtons() {
    for (uint8_t btn = 0; buttons_ && btn < kMouseButtonCount; ++btn) mouseButton(btn, false);
}
}
