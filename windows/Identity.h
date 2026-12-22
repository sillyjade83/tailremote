#pragma once

// Shared by the CRT-free launchers and the Windows host. The desktop
// installation and service use different display and machine names.
#define TRT_ID L"TailRemoteTouch"
#define TRT_DISPLAY L"TailRemote Touch"
#define TRT_EXE TRT_ID L".exe"
#define TRT_CLI L"tailremote-touch.com"
#define TRT_KEY L"Software\\" TRT_ID
#define TRT_UNINSTALL L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\" TRT_ID
#define TRT_TRAY_CLASS TRT_ID L"Host"
#define TRT_PANEL_CLASS TRT_ID L".NativePanel"
#define TRT_HOST_MUTEX L"Global\\" TRT_ID L".Host"
#define TRT_USER_MUTEX L"Local\\" TRT_ID L".Host"
#define TRT_TRAY_MUTEX L"Local\\" TRT_ID L".Tray"
#define TRT_STOP_EVENT L"Global\\" TRT_ID L".ServiceStop"
#define TRT_PANEL_PORT_ENV L"TAILREMOTETOUCH_PANEL_PORT"

#ifdef __cplusplus
namespace tv::identity {
inline constexpr char product[] = "TailRemoteTouch";
inline constexpr int controlPort = 17583;
inline constexpr int directPort = 7454;
inline constexpr int defaultServePort = 7453;
// Never offer or take the original host's standard listeners.
constexpr bool availablePort(int port) {
    return port >= 1024 && port <= 65535 && port != controlPort &&
           port != 7443 && port != 7444 && port != 17581;
}
int servePort();
}
#endif
