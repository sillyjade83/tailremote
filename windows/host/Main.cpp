#include "../Identity.h"
#include "media/WgcTrayBridge.h"
#include "cli/Cli.h"
#include "Host.h"
#include "Panel.h"
#include "I18n.h"
#include "Json.h"
#include "Service.h"
#include "Tailnet.h"
#include "updater/Updater.h"
#include "VirtualDisplay.h"
#include "WinFs.h"
#include <windows.h>
#include <winhttp.h>
#include <objbase.h>
#include <shellapi.h>
#include <roapi.h>
#include <memory>
#include <mutex>
#include <thread>
#include <vector>

namespace installer {
int runInstaller(HINSTANCE instance, int show);
}

namespace {
std::atomic_bool quitting = false;
HANDLE stopEvent = nullptr;
NOTIFYICONDATAW icon{sizeof(icon)};
constexpr UINT tray = WM_APP + 1;
constexpr UINT msgStartupWarning = WM_APP + 2;
constexpr UINT msgOpen = WM_APP + 3;
constexpr UINT msgSyncHost = WM_APP + 4;
constexpr UINT quitCommand = 2;
UINT taskbarCreatedMsg = 0;
bool serviceMode = false;
std::atomic_bool bridgeStop{false};
std::thread bridge;


std::mutex startupWarningMutex;
std::wstring startupWarningText;

struct TrayUpdateState {
    std::string state;
    std::string available;
    bool active = false;
};

std::mutex trayUpdateMutex;
TrayUpdateState trayUpdateState;

INTERNET_PORT trayApiPort() {
    static const INTERNET_PORT cached = []() -> INTERNET_PORT {
        wchar_t buf[16]{};
        DWORD n = GetEnvironmentVariableW(TRT_PANEL_PORT_ENV, buf, ARRAYSIZE(buf));
        if (n > 0 && n < ARRAYSIZE(buf)) {
            wchar_t* end = nullptr;
            unsigned long v = wcstoul(buf, &end, 10);
            if (end && *end == L'\0' && v >= 1024 && v <= 65535) {
                return static_cast<INTERNET_PORT>(v);
            }
        }
        return tv::identity::controlPort;
    }();
    return cached;
}

bool fetchTrayUpdateState(TrayUpdateState& out) {
    using HttpHandle = std::unique_ptr<void, decltype(&WinHttpCloseHandle)>;
    HttpHandle http(WinHttpOpen(TRT_ID, WINHTTP_ACCESS_TYPE_NO_PROXY, nullptr, nullptr, 0),
                    WinHttpCloseHandle);
    if (!http) return false;
    WinHttpSetTimeouts(http.get(), 500, 500, 500, 1000);
    const INTERNET_PORT port = trayApiPort();
    HttpHandle conn(WinHttpConnect(http.get(), L"127.0.0.1", port, 0), WinHttpCloseHandle);
    if (!conn) return false;
    HttpHandle req(WinHttpOpenRequest(conn.get(), L"GET", L"/api/status", nullptr,
                                      WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, 0),
                   WinHttpCloseHandle);
    if (!req) return false;
    DWORD redirects = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
    const std::wstring headers = L"Origin: http://127.0.0.1:" + std::to_wstring(port) + L"\r\n";
    if (!WinHttpSetOption(req.get(), WINHTTP_OPTION_REDIRECT_POLICY, &redirects, sizeof(redirects)) ||
        !WinHttpSendRequest(req.get(), headers.c_str(), DWORD(-1), nullptr, 0, 0, 0) ||
        !WinHttpReceiveResponse(req.get(), nullptr)) {
        return false;
    }
    DWORD status = 0, sz = sizeof(status);
    if (!WinHttpQueryHeaders(req.get(), WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                             nullptr, &status, &sz, nullptr) ||
        status != 200) {
        return false;
    }
    std::string body;
    char buf[4096];
    DWORD count = 0;
    do {
        if (quitting || !WinHttpReadData(req.get(), buf, sizeof(buf), &count) ||
            body.size() + count > 256 * 1024) {
            return false;
        }
        body.append(buf, count);
    } while (count);
    auto doc = tv::JsonDoc::parse(body);
    if (!doc) return false;
    out.active = doc.root().num("connections") > 0;
    auto u = doc.root()["update"];
    if (!u.isObject()) return doc.root()["connections"].isNum();
    out.state = u.str("state", "idle");
    out.available = u.str("available");
    return true;
}

void sleepInterruptible(DWORD ms) {
    if (stopEvent) {
        WaitForSingleObject(stopEvent, ms);
        return;
    }
    const ULONGLONG deadline = GetTickCount64() + ms;
    while (!quitting && GetTickCount64() < deadline) {
        Sleep(100);
    }
}

void pollUpdateStateLoop() {
    sleepInterruptible(2000);
    while (!quitting) {
        TrayUpdateState next;
        bool inFlight = false;
        if (fetchTrayUpdateState(next)) {
            inFlight = (next.state == "downloading" ||
                        next.state == "verifying" ||
                        next.state == "installing");
            std::lock_guard lock(trayUpdateMutex);
            trayUpdateState = std::move(next);
        }
        sleepInterruptible(inFlight ? 2000 : 15000);
    }
}

std::wstring trayUpdateLabel(std::string_view lang, const TrayUpdateState& u) {
    if (u.state == "downloading") return tv::i18n::tr(lang, tv::i18n::Key::UpdateDownloading);
    if (u.state == "verifying") return tv::i18n::tr(lang, tv::i18n::Key::UpdateVerifying);
    if (u.state == "installing") return tv::i18n::tr(lang, tv::i18n::Key::UpdateInstalling);
    if (!u.available.empty()) {
        return tv::i18n::format(
            tv::i18n::tr(lang, tv::i18n::Key::TrayUpdateAvailableFmt),
            L"{version}",
            tv::i18n::toWide(u.available));
    }
    return {};
}

bool isServiceHostRunning() {
    HANDLE m = OpenMutexW(SYNCHRONIZE, FALSE, TRT_HOST_MUTEX);
    if (m) {
        CloseHandle(m);
        return true;
    }
    return GetLastError() == ERROR_ACCESS_DENIED;
}

void waitForServiceHost(DWORD timeoutMs) {
    const ULONGLONG deadline = GetTickCount64() + timeoutMs;
    while (!quitting && !isServiceHostRunning() && GetTickCount64() < deadline) {
        Sleep(100);
    }
}

constexpr auto trayMutex = TRT_TRAY_MUTEX;
constexpr auto userHostMutex = TRT_USER_MUTEX;
constexpr auto userStopName = L"Local\\TailRemoteTouch.StopUserHost";
HANDLE userStop = nullptr;

bool mutexExists(const wchar_t* name) {
    HANDLE handle = OpenMutexW(SYNCHRONIZE, FALSE, name);
    if (!handle) return GetLastError() == ERROR_ACCESS_DENIED;
    CloseHandle(handle);
    return true;
}

// In portable mode there is no SCM helper. Keep the actual host (never
// a UI child or WebView) alive until the last viewer leaves after Quit.
int runUserHost() {
    if (!mutexExists(trayMutex)) return 1;
    HANDLE single = CreateMutexW(nullptr, FALSE, userHostMutex);
    if (!single) return 1;
    if (GetLastError() == ERROR_ALREADY_EXISTS) { CloseHandle(single); return 0; }
    userStop = CreateEventW(nullptr, TRUE, FALSE, userStopName);
    if (!userStop) { CloseHandle(single); return 1; }
    const auto hr = RoInitialize(RO_INIT_MULTITHREADED);
    std::string error;
    const bool ok = tv::serve(false, quitting, nullptr, nullptr, nullptr, &error, [](bool active) {
        if (WaitForSingleObject(userStop, 0) == WAIT_OBJECT_0) return true;
        if (active || mutexExists(trayMutex)) return false;
        SetEvent(userStop);
        return true;
    });
    if (!ok) {
        OutputDebugStringA(error.c_str());
        MessageBoxW(nullptr, tv::i18n::toWide(error).c_str(), TRT_DISPLAY, MB_ICONERROR);
    }
    if (SUCCEEDED(hr)) RoUninitialize();
    CloseHandle(single);
    CloseHandle(userStop);
    return ok ? 0 : 1;
}

void stopStandalone() {
    if (HANDLE stop = OpenEventW(EVENT_MODIFY_STATE, FALSE, userStopName)) {
        SetEvent(stop);
        CloseHandle(stop);
        for (int n = 0; n < 60 && mutexExists(userHostMutex); ++n) Sleep(50);
    }
}

void syncHostMode(bool managed) {
    if (trayApiPort() != tv::identity::controlPort) return; // isolated GUI fixture
    serviceMode = managed;
    if (managed) {
        if (!bridge.joinable()) {
            bridgeStop = false;
            bridge = std::thread(tv::runWgcTrayBridgeServer, std::cref(bridgeStop));
        }
    } else {
        bridgeStop = true;
        if (bridge.joinable()) bridge.join();
        // An immediate relaunch can overlap the previous host draining.
        if (HANDLE stop = OpenEventW(SYNCHRONIZE, FALSE, userStopName)) {
            const bool draining = WaitForSingleObject(stop, 0) == WAIT_OBJECT_0;
            CloseHandle(stop);
            if (draining) {
                for (int i = 0; i < 60 && mutexExists(userHostMutex); ++i) Sleep(50);
            }
        }
        if (mutexExists(userHostMutex)) return;
        auto app = tv::fs::join(tv::executableDirectory(), TRT_EXE);
        std::wstring cmd = L"\"" + app + L"\" --user-host";
        STARTUPINFOW si{sizeof(si)};
        PROCESS_INFORMATION pi{};
        if (CreateProcessW(app.c_str(), cmd.data(), nullptr, nullptr, FALSE, 0, nullptr, nullptr, &si, &pi)) {
            CloseHandle(pi.hThread);
            CloseHandle(pi.hProcess);
        } else {
            MessageBoxW(icon.hWnd, L"Could not start the TailRemote Touch host.", TRT_DISPLAY, MB_ICONERROR);
        }
    }
}

// Local kernel namespace and the current desktop scope both endpoints.
// Wait for the creator to publish its HWND on simultaneous cold starts.
HANDLE acquireUi(bool open, tv::PanelAction action, const std::wstring& suffix) {
    const auto name = std::wstring(trayMutex) + suffix;
    const auto title = TRT_DISPLAY + suffix;
    for (int i = 0; i < 100; ++i) {
        HANDLE single = CreateMutexW(nullptr, FALSE, name.c_str());
        if (!single) return nullptr;
        if (GetLastError() != ERROR_ALREADY_EXISTS) return single;
        CloseHandle(single);
        if (HWND existing = FindWindowW(TRT_TRAY_CLASS, title.c_str())) {
            DWORD pid = 0;
            GetWindowThreadProcessId(existing, &pid);
            if (open && pid) AllowSetForegroundWindow(pid);
            if (PostMessageW(existing, open ? msgOpen : msgSyncHost, WPARAM(action), 0)) return nullptr;
        }
        Sleep(50);
    }
    return nullptr;
}

bool confirmQuit(HWND window) {
    TrayUpdateState status;
    if (!fetchTrayUpdateState(status) && !status.active) {
        std::lock_guard lock(trayUpdateMutex);
        status = trayUpdateState;
    }
    if (!status.active) return true;
    const auto key = serviceMode ? tv::i18n::Key::TrayConfirmService : tv::i18n::Key::TrayConfirmPortable;
    const auto prompt = tv::i18n::tr(tv::resolvedLanguage(), key);
    return MessageBoxW(window, prompt.c_str(), TRT_DISPLAY,
                       MB_YESNO | MB_DEFBUTTON2 | MB_ICONQUESTION | MB_SETFOREGROUND) == IDYES;
}

LRESULT CALLBACK messages(HWND window, UINT msg, WPARAM w, LPARAM l) {
    if (msg == msgOpen) {
        if (w > WPARAM(tv::PanelAction::guide)) return 0;
        tv::showPanel(static_cast<tv::PanelAction>(w));
        return 0;
    }
    if (msg == msgSyncHost) {
        if (tv::ui.accepting()) syncHostMode(tv::serviceManaged() || isServiceHostRunning());
        return 0;
    }
    if (msg == WM_COMMAND && LOWORD(w) == quitCommand) {
        tv::ui.requestQuit([&] { return confirmQuit(window); }, [&] { DestroyWindow(window); });
        return 0;
    }
    if (msg == WM_CLOSE && !serviceMode && trayApiPort() == tv::identity::controlPort && tv::changingService()) {
        // The elevation helper asks the old standalone host to release its port.
        stopStandalone();
        return 0;
    }
    if (taskbarCreatedMsg && msg == taskbarCreatedMsg && !tv::ui.quitting()) {
        Shell_NotifyIconW(NIM_ADD, &icon);
        return 0;
    }
    if (msg == msgStartupWarning) {
        std::wstring text;
        {
            std::lock_guard lock(startupWarningMutex);
            text = std::move(startupWarningText);
            startupWarningText.clear();
        }
        if (!quitting && !text.empty()) {
            MessageBoxW(window, text.c_str(), TRT_DISPLAY, MB_ICONWARNING);
        }
        return 0;
    }
    if (msg == tray && (l == WM_LBUTTONUP || l == WM_LBUTTONDBLCLK)) {
        tv::showPanel(tv::PanelAction::open);
        return 0;
    }
    if (msg == tray && l == WM_RBUTTONUP) {
        auto lang = tv::resolvedLanguage();
        TrayUpdateState cachedUpdate;
        {
            std::lock_guard lock(trayUpdateMutex);
            cachedUpdate = trayUpdateState;
        }
        std::wstring updateLabel = trayUpdateLabel(lang, cachedUpdate);
        HMENU menu = CreatePopupMenu();
        AppendMenuW(menu, MF_STRING, 1, tv::i18n::tr(lang, tv::i18n::Key::TrayOpen).c_str());
        if (!updateLabel.empty()) {
            AppendMenuW(menu, MF_STRING, 3, updateLabel.c_str());
        }
        AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
        AppendMenuW(menu, MF_STRING, quitCommand, tv::i18n::tr(lang, tv::i18n::Key::TrayQuit).c_str());
        POINT pt{}; GetCursorPos(&pt); SetForegroundWindow(window);
        auto choice = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_RIGHTBUTTON, pt.x, pt.y, 0, window, nullptr);
        DestroyMenu(menu);
        if (!IsWindow(window)) return 0;
        if (choice == 1) tv::showPanel(tv::PanelAction::open);
        if (choice == 3) tv::showPanel(tv::PanelAction::manualUpdate);
        if (choice == quitCommand) SendMessageW(window, WM_COMMAND, quitCommand, 0);
        return 0;
    }
    if (msg == WM_DESTROY) {
        quitting = true;
        if (stopEvent) SetEvent(stopEvent);
        // External WM_CLOSE (installer, CLI stop) retains its previous stop semantics.
        if (!tv::ui.quitting() && !serviceMode && trayApiPort() == tv::identity::controlPort) stopStandalone();
        tv::ui.shutdown(tv::destroyPanel, [] { Shell_NotifyIconW(NIM_DELETE, &icon); },
                        [](int code) { PostQuitMessage(code); });
        return 0;
    }
    return DefWindowProcW(window,msg,w,l);
}
}
int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR args, int show) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    {
        int wargc = 0;
        if (LPWSTR* wargv = CommandLineToArgvW(GetCommandLineW(), &wargc)) {
            if (wargc >= 2 && std::wstring_view(wargv[1]) == L"--setup") {
                LocalFree(wargv);
                return installer::runInstaller(instance, show);
            }
            if (wargc >= 2 && std::wstring_view(wargv[1]) == L"--apply-update") {
                std::vector<std::wstring> uargs;
                for (int i = 1; i < wargc; ++i) uargs.emplace_back(wargv[i]);
                LocalFree(wargv);
                return tv::updater::runApplyUpdate(uargs);
            }
            if (wargc >= 2 && std::wstring_view(wargv[1]) == L"--install-vdd") {
                std::vector<std::wstring> vargs;
                for (int i = 1; i < wargc; ++i) vargs.emplace_back(wargv[i]);
                LocalFree(wargv);
                return tv::vdd::runInstallVdd(vargs);
            }
            LocalFree(wargv);
        }
    }
    auto cliArgs = tv::commandLineArgs();
    if (tv::isCliCommand(cliArgs)) return tv::runCli(cliArgs, true);
    std::wstring_view arg(args ? args : L"");
    if (arg == L"--service") return tv::runService();
    if (arg == L"--install-service") return tv::installService();
    if (arg == L"--uninstall-service") return tv::uninstallService();
    if (arg == L"--start-service") return tv::startService();
    if (arg == L"--request-start-service") return tv::requestStartService();
    if (arg == L"--host") {
        HANDLE single = CreateMutexW(nullptr, FALSE, TRT_HOST_MUTEX);
        if (!single) return 1;
        if (GetLastError() == ERROR_ALREADY_EXISTS) { CloseHandle(single); return 0; }
        HANDLE stopEvt = OpenEventW(SYNCHRONIZE, FALSE, TRT_STOP_EVENT);
        std::thread watcher([stopEvt] {
            if (!stopEvt) return;
            WaitForSingleObject(stopEvt, INFINITE);
            quitting = true;
            CloseHandle(stopEvt);
        });
        int result = 0;
        RoInitialize(RO_INIT_MULTITHREADED);
        std::string err;
        if (!tv::serve(false, quitting, nullptr, nullptr, nullptr, &err)) {
            OutputDebugStringA(err.c_str());
            result = 1;
        }
        RoUninitialize();
        quitting = true;
        if (watcher.joinable()) watcher.detach();
        CloseHandle(single);
        return result;
    }

    if (arg == L"--user-host") return runUserHost();
    const bool openPanel = arg != L"--tray";
    const auto action = arg.find(L"--check-updates-silent") != arg.npos ? tv::PanelAction::silentUpdate :
                        arg.find(L"--check-updates") != arg.npos ? tv::PanelAction::manualUpdate :
                        arg.find(L"--show-vdd-guide") != arg.npos ? tv::PanelAction::guide : tv::PanelAction::open;
    const bool isolated = trayApiPort() != tv::identity::controlPort;
    const auto suffix = isolated ? L"." + std::to_wstring(trayApiPort()) : std::wstring{};
    HANDLE traySingle = acquireUi(openPanel, action, suffix);
    if (!traySingle) return 0;
    const bool managedService = !isolated && tv::serviceManaged();

    const HRESULT apartment = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    taskbarCreatedMsg = RegisterWindowMessageW(L"TaskbarCreated");
    WNDCLASSW wc{};
    wc.lpfnWndProc = messages; wc.hInstance = instance; wc.lpszClassName = TRT_TRAY_CLASS;
    RegisterClassW(&wc);
    HWND window = CreateWindowW(wc.lpszClassName, (TRT_DISPLAY + suffix).c_str(), 0, 0,0,0,0,nullptr,nullptr,instance,nullptr);
    if (!window) {
        CloseHandle(traySingle);
        if (SUCCEEDED(apartment)) CoUninitialize();
        return 1;
    }
    icon.hWnd = window; icon.uID = 1; icon.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
    icon.uCallbackMessage = tray; icon.hIcon = LoadIconW(instance, MAKEINTRESOURCEW(101));
    wcscpy_s(icon.szTip,TRT_DISPLAY);
    Shell_NotifyIconW(NIM_ADD, &icon);
    if (!isolated) tv::ensureDefaultLaunchAtLogin();
    stopEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    std::thread updatePoller(pollUpdateStateLoop);
    syncHostMode(managedService || isServiceHostRunning());
    std::thread serviceStartup;
    if (serviceMode && (openPanel || managedService)) {
        serviceStartup = std::thread([openPanel, managedService, window, action] {
            const HRESULT hr = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
            bool waitHost = true;
            if (managedService && !quitting) {
                auto sr = tv::ensureServiceRunning(openPanel, &quitting);
                if (sr.status == tv::ServiceStartStatus::InProgress ||
                    sr.status == tv::ServiceStartStatus::Cancelled ||
                    sr.status == tv::ServiceStartStatus::Failed) {
                    waitHost = false;
                }
                if (sr.status == tv::ServiceStartStatus::Failed && openPanel && !quitting && !sr.error.empty()) {
                    std::wstring text = tv::i18n::toWide(sr.error);
                    OutputDebugStringW(text.c_str());
                    {
                        std::lock_guard lock(startupWarningMutex);
                        startupWarningText = std::move(text);
                    }
                    PostMessageW(window, msgStartupWarning, 0, 0);
                }
            }
            if (openPanel && !quitting) {
                if (waitHost) waitForServiceHost(5000);
                if (!quitting) PostMessageW(window, msgOpen, WPARAM(action), 0);
            }
            if (SUCCEEDED(hr)) CoUninitialize();
        });
    } else if (!serviceMode && openPanel) {
        tv::showPanel(action);
    }
    tv::runUiLoop();
    if (IsWindow(window)) DestroyWindow(window);
    quitting = true;
    if (stopEvent) SetEvent(stopEvent);
    if (serviceStartup.joinable()) serviceStartup.join();
    if (updatePoller.joinable()) updatePoller.join();
    bridgeStop = true;
    if (bridge.joinable()) bridge.join();
    if (stopEvent) {
        CloseHandle(stopEvent);
        stopEvent = nullptr;
    }
    CloseHandle(traySingle);
    if (SUCCEEDED(apartment)) CoUninitialize();
    return 0;
}
