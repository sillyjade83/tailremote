// Interactive test only. Exercise the host parser and actual injection API
// without WebRTC. Refuse to swipe outside the designated test window.
#include "rtc/Input.h"
#include <cstdio>
#include <cstring>

namespace {
unsigned downs, moves, ups, cancels;

LRESULT CALLBACK trace(HWND window, UINT message, WPARAM w, LPARAM l) {
    if (message == WM_POINTERDOWN || message == WM_POINTERUPDATE || message == WM_POINTERUP) {
        POINTER_INFO info{};
        if (GetPointerInfo(GET_POINTERID_WPARAM(w), &info) && info.pointerType == PT_TOUCH) {
            if (info.pointerFlags & POINTER_FLAG_CANCELED) ++cancels;
            else if (message == WM_POINTERDOWN) ++downs;
            else if (message == WM_POINTERUP) ++ups;
            else if (info.pointerFlags & POINTER_FLAG_INCONTACT) ++moves;
            return 0;
        }
    }
    return DefWindowProcW(window, message, w, l);
}

void pump(DWORD duration) {
    const auto end = GetTickCount64() + duration;
    do {
        MSG msg{};
        while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        Sleep(1);
    } while (GetTickCount64() < end);
}
}

int testSwipe(HWND target) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    const bool local = !target;
    if (local) {
        WNDCLASSW wc{};
        wc.lpfnWndProc = trace;
        wc.hInstance = GetModuleHandleW(nullptr);
        wc.lpszClassName = L"TailRemoteSwipe";
        RegisterClassW(&wc);
        target = CreateWindowExW(WS_EX_TOPMOST, wc.lpszClassName, L"TailRemote swipe",
            WS_POPUP | WS_VISIBLE, 40, 40, 480, 480, nullptr, nullptr, wc.hInstance, nullptr);
    }
    if (!IsWindow(target)) return 1;
    SetForegroundWindow(target);
    pump(300);
    RECT area{};
    GetClientRect(target, &area);
    MapWindowPoints(target, nullptr, reinterpret_cast<POINT*>(&area), 2);
    const int w = GetSystemMetrics(SM_CXSCREEN), h = GetSystemMetrics(SM_CYSCREEN);
    const int x = area.left + (area.right - area.left) * 2 / 3;
    const int distance = (area.bottom - area.top) * 2 / 5;
    const int start = area.top + (area.bottom - area.top) * 3 / 4;
    tv::Input input({0, 0, w, h});
    auto caps = input.receive(R"({"type":"InputHello","v":2,"touchDebug":true})");
    if (caps.find("\"nativeTouch\":true") == std::string::npos) {
        std::printf("UNAVAILABLE %s\n", caps.c_str());
        return 2;
    }
    for (int i = 0; i <= 25; ++i) {
        const int y = start - distance * (i == 25 ? 24 : i) / 24;
        if (GetForegroundWindow() != target || GetAncestor(WindowFromPoint({x, y}), GA_ROOT) != target ||
            x < 0 || x >= w || y < 0 || y >= h || distance < 80) {
            std::puts("SKIP swipe target not in foreground or covered");
            return 2;
        }
        const char* action = i == 0 ? "down" : i == 25 ? "up" : "update";
        char frame[256];
        std::snprintf(frame, sizeof frame,
            R"({"type":"TouchInput","v":2,"id":0,"action":"%s","x":%.9f,"y":%.9f,"seq":%d})",
            action, double(x) / (w - 1), double(y) / (h - 1), i + 1);
        auto result = input.receive(frame);
        if (result.find("TouchError") != std::string::npos) {
            std::printf("FAILED %s frame=%d %s\n", action, i, result.c_str());
            return 1;
        }
        pump(16);
    }
    pump(500);
    if (local) {
        std::printf("Windows PT_TOUCH down=%u move=%u up=%u canceled=%u\n", downs, moves, ups, cancels);
        DestroyWindow(target);
        if (downs != 1 || moves < 3 || ups != 1 || cancels) return 1;
    }
    std::puts("PASS host swipe with 24 movement samples");
    return 0;
}
