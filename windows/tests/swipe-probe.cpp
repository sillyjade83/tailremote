// Standalone parameter isolation for InjectTouchInput ERROR_INVALID_PARAMETER.
// Each invocation runs with a fresh process-wide injection context.
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <cstdio>
#include <cstdlib>

int main(int argc, char** argv) {
    if (argc != 4) return 1;
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    // WindowFromPoint deliberately skips static text controls.
    WNDCLASSW wc{};
    wc.lpfnWndProc = DefWindowProcW;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpszClassName = L"TailRemoteProbe";
    RegisterClassW(&wc);
    auto hwnd = CreateWindowExW(WS_EX_TOPMOST, wc.lpszClassName, L"Touch probe", WS_POPUP | WS_VISIBLE,
        40, 40, 300, 300, nullptr, nullptr, wc.hInstance, nullptr);
    if (!hwnd) return 1;
    SetForegroundWindow(hwnd);
    for (int i = 0; i < 30; i++) {
        MSG msg;
        while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) DispatchMessageW(&msg);
        Sleep(10);
    }
    if (WindowFromPoint({180, 180}) != hwnd || GetForegroundWindow() != hwnd) {
        std::puts("::warning::Touch probe window unavailable");
        return 0;
    }
    const int count = std::atoi(argv[1]), id = std::atoi(argv[2]), fields = std::atoi(argv[3]);
    if (!InitializeTouchInjection(count, TOUCH_FEEDBACK_DEFAULT)) {
        std::printf("::warning::InitializeTouchInjection failed %lu\n", GetLastError());
        return 1;
    }
    POINTER_TOUCH_INFO info{};
    auto& pi = info.pointerInfo;
    pi.pointerType = PT_TOUCH;
    pi.pointerId = id;
    pi.ptPixelLocation = {180, 180};
    if (fields & 1) {
        info.rcContact = {176,176,184,184};
        info.touchMask |= TOUCH_MASK_CONTACTAREA;
    }
    if (fields & 2) {
        info.pressure = 512;
        info.touchMask |= TOUCH_MASK_PRESSURE;
    }
    if (fields & 4) {
        info.orientation = 90;
        info.touchMask |= TOUCH_MASK_ORIENTATION;
    }
    pi.pointerFlags = POINTER_FLAG_DOWN | POINTER_FLAG_INRANGE | POINTER_FLAG_INCONTACT;
    BOOL ok = InjectTouchInput(1, &info);
    DWORD error = ok ? 0 : GetLastError();
    std::printf("::notice::max=%d id=%d area=%d pressure=%d orientation=%d down=%d error=%lu\n",
        count, id, fields & 1, (fields >> 1) & 1, (fields >> 2) & 1, ok, error);
    if (ok) {
        Sleep(20);
        pi.pointerFlags = POINTER_FLAG_UP | POINTER_FLAG_CANCELED;
        InjectTouchInput(1, &info);
    }
    DestroyWindow(hwnd);
}
