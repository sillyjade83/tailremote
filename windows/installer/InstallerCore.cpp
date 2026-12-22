#include "../Identity.h"
#include "InstallerInternal.h"
#include "BinaryIdentity.h"
#include "Firewall.h"
#include "I18n.h"
#include "Json.h"
#include "SmallContainers.h"
#include "Service.h"
#include "updater/Updater.h"
#include <shellapi.h>
#include <winver.h>
#include <restartmanager.h>
#include <utility>
#include "WinFs.h"
#include <windows.h>
#include <aclapi.h>
#include <sddl.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <tlhelp32.h>
#include <wrl/client.h>
#include <algorithm>
#include <cstdint>
#include <vector>

namespace installer {
using Microsoft::WRL::ComPtr;
std::wstring gVersion;
std::wstring gSetupExe;
std::wstring gPayloadDir;
DWORD gSetupUiPid = 0;

bool isElevated() {
    HANDLE tok = nullptr;
    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &tok)) return false;
    TOKEN_ELEVATION elev{};
    DWORD sz = sizeof(elev);
    bool ok = GetTokenInformation(tok, TokenElevation, &elev, sizeof(elev), &sz) && elev.TokenIsElevated != 0;
    CloseHandle(tok);
    return ok;
}

bool isServiceInstalled() {
    SC_HANDLE scm = OpenSCManagerW(nullptr, nullptr, SC_MANAGER_CONNECT);
    if (!scm) return false;
    SC_HANDLE svc = OpenServiceW(scm, TRT_ID, SERVICE_QUERY_STATUS);
    bool exists = svc != nullptr;
    if (svc) CloseServiceHandle(svc);
    CloseServiceHandle(scm);
    return exists;
}

namespace fs = tv::fs;

std::wstring selfPath() {
    wchar_t buf[MAX_PATH]{};
    DWORD n = GetModuleFileNameW(nullptr, buf, MAX_PATH);
    return n ? std::wstring(buf, buf + n) : std::wstring();
}

static constexpr wchar_t kAppKey[] = TRT_KEY;
static constexpr wchar_t kUninstKey[] = TRT_UNINSTALL;
static constexpr wchar_t kManifest[] = L"install-manifest.txt";

static std::wstring machineValue(const wchar_t* key, const wchar_t* name) {
    wchar_t value[1024]{};
    DWORD size = sizeof(value);
    if (RegGetValueW(HKEY_LOCAL_MACHINE, key, name, RRF_RT_REG_SZ, nullptr, value, &size) != ERROR_SUCCESS)
        return {};
    return value;
}

// Only machine-owned keys may authorize replacing files as administrator.
std::wstring registeredInstallDir() {
    auto dir = machineValue(kAppKey, L"InstallLocation");
    return dir.empty() ? machineValue(kUninstKey, L"InstallLocation") : dir;
}

std::wstring defaultInstallDir() {
    if (auto dir = registeredInstallDir(); !dir.empty()) return dir;
    PWSTR pf = nullptr;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_ProgramFiles, 0, nullptr, &pf)) && pf) {
        auto p = fs::join(pf, TRT_DISPLAY);
        CoTaskMemFree(pf);
        return p;
    }
    return L"C:\\Program Files\\" TRT_DISPLAY;
}

static std::wstring normalizeDirPath(const std::wstring &p) {
    std::wstring s = fs::weaklyCanonical(p);
    while (s.size() > 3 && (s.back() == L'\\' || s.back() == L'/')) s.pop_back();
    return s;
}

static bool samePath(const std::wstring& a, const std::wstring& b) {
    return _wcsicmp(normalizeDirPath(a).c_str(), normalizeDirPath(b).c_str()) == 0;
}

static bool hasLink(const std::wstring& path) {
    for (auto p = path; !p.empty() && !fs::isRootPath(p); p = fs::parentPath(p))
        if (fs::isReparsePoint(p)) return true;
    return false;
}

bool isSafeInstallDir(const std::wstring &dir, std::wstring &errOut) {
    if (dir.empty() || !fs::isAbsolute(dir) || !fs::isDriveLetter(dir.front()) ||
        dir.find_first_of(L"\"<>|?*", 2) != std::wstring::npos || dir.find(L':', 2) != std::wstring::npos) {
        errOut = L"Please choose an absolute install folder on a local drive.";
        return false;
    }
    auto norm = fs::normalize(dir);
    if (fs::isRootPath(norm) || GetDriveTypeW(fs::rootPath(norm).c_str()) == DRIVE_REMOTE) {
        errOut = L"Cannot install into a drive root or network share.";
        return false;
    }
    if (hasLink(norm)) {
        errOut = L"Setup cannot replace files through a junction or symbolic link.";
        return false;
    }
    // Never let a custom target (including a nested subfolder) take
    // ownership of an original installation, even with stale registration.
    const auto legacy = machineValue(L"Software\\TailRemote", L"InstallLocation");
    const auto legacyArp = machineValue(L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\TailRemote", L"InstallLocation");
    for (auto parent = norm; !parent.empty() && !fs::isRootPath(parent); parent = fs::parentPath(parent)) {
        if ((!legacy.empty() && samePath(legacy, parent)) ||
            (!legacyArp.empty() && samePath(legacyArp, parent)) ||
            !_wcsicmp(fs::filename(parent).c_str(), L"TailRemote") ||
            fs::exists(fs::join(parent, L"TailRemote.exe")) ||
            fs::exists(fs::join(parent, L"tailremote.com"))) {
            errOut = L"Choose a folder outside the original TailRemote installation.";
            return false;
        }
    }
    const auto registered = registeredInstallDir();
    if (!registered.empty() && !samePath(registered, norm)) {
        errOut = L"Upgrade the existing installation at " + registered;
        return false;
    }
    if (!fs::exists(norm)) return true;
    if (!fs::isDirectory(norm)) {
        errOut = L"Selected path is not a folder.";
        return false;
    }
    if (fs::isEmptyDir(norm)) return true;
    if (!registered.empty()) {
        const auto exe = fs::join(norm, TRT_EXE);
        const auto cli = fs::join(norm, TRT_CLI);
        if ((!fs::exists(exe) || tv::identity::matchesBinary(exe, TRT_EXE)) &&
            (!fs::exists(cli) || tv::identity::matchesBinary(cli, TRT_CLI)) &&
            (fs::exists(exe) || fs::exists(cli) || fs::exists(fs::join(norm, kManifest)))) return true;
        errOut = L"Existing files do not match TailRemote Touch.";
        return false;
    }
    errOut = L"Selected folder is not empty. Choose an empty folder or the existing TailRemote Touch folder.";
    return false;
}

static bool runHidden(const std::wstring &exe, const std::wstring &cmdLine, DWORD timeoutMs = 45000, DWORD *exitOut = nullptr) {
    std::wstring cmd = cmdLine;
    STARTUPINFOW si{};
    si.cb = sizeof(si);
    PROCESS_INFORMATION pi{};
    if (!CreateProcessW(exe.empty() ? nullptr : exe.c_str(), cmd.data(), nullptr, nullptr, FALSE,
                        CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi))
        return false;
    DWORD wait = WaitForSingleObject(pi.hProcess, timeoutMs);
    DWORD code = 1;
    GetExitCodeProcess(pi.hProcess, &code);
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    if (exitOut) *exitOut = code;
    return wait == WAIT_OBJECT_0;
}

static void updateSystemPath(const std::wstring &dir, bool add) {
    HKEY key = nullptr;
    if (RegOpenKeyExW(HKEY_LOCAL_MACHINE, L"SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment", 0,
                      KEY_READ | KEY_WRITE, &key) != ERROR_SUCCESS)
        return;
    DWORD type = 0, size = 0;
    if (RegQueryValueExW(key, L"Path", nullptr, &type, nullptr, &size) == ERROR_SUCCESS && size > 0) {
        std::wstring cur(size / sizeof(wchar_t), L'\0');
        if (RegQueryValueExW(key, L"Path", nullptr, &type, reinterpret_cast<LPBYTE>(cur.data()), &size) ==
            ERROR_SUCCESS) {
            while (!cur.empty() && cur.back() == L'\0') cur.pop_back();
            std::vector<std::wstring> parts;
            size_t pos = 0;
            bool exists = false;
            while (pos <= cur.size()) {
                size_t semi = cur.find(L';', pos);
                std::wstring item = cur.substr(pos, semi == std::wstring::npos ? std::wstring::npos : semi - pos);
                if (!item.empty()) {
                    if (_wcsicmp(item.c_str(), dir.c_str()) == 0) {
                        exists = true;
                        if (!add) {
                            if (semi == std::wstring::npos) break;
                            pos = semi + 1;
                            continue;
                        }
                    }
                    parts.push_back(item);
                }
                if (semi == std::wstring::npos) break;
                pos = semi + 1;
            }
            if ((add && !exists) || (!add && exists)) {
                if (add) parts.push_back(dir);
                std::wstring joined;
                for (size_t i = 0; i < parts.size(); ++i) {
                    if (i) joined += L';';
                    joined += parts[i];
                }
                RegSetValueExW(key, L"Path", 0, type, reinterpret_cast<const BYTE *>(joined.c_str()),
                               DWORD((joined.size() + 1) * sizeof(wchar_t)));
                SendMessageTimeoutW(HWND_BROADCAST, WM_SETTINGCHANGE, 0, reinterpret_cast<LPARAM>(L"Environment"),
                                    SMTO_ABORTIFHUNG, 1000, nullptr);
            }
        }
    }
    RegCloseKey(key);
}

static void createShortcutAt(const KNOWNFOLDERID &folderId, const std::wstring &targetExe) {
    PWSTR folder = nullptr;
    if (FAILED(SHGetKnownFolderPath(folderId, 0, nullptr, &folder)) || !folder)
        return;
    auto linkPath = fs::join(folder, TRT_DISPLAY L".lnk");
    CoTaskMemFree(folder);

    ComPtr<IShellLinkW> link;
    if (FAILED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&link))))
        return;
    link->SetPath(targetExe.c_str());
    link->SetWorkingDirectory(fs::parentPath(targetExe).c_str());
    link->SetDescription(L"TailRemote Touch Remote Desktop");
    link->SetIconLocation(targetExe.c_str(), 0);
    ComPtr<IPersistFile> pf;
    if (SUCCEEDED(link.As(&pf))) {
        pf->Save(linkPath.c_str(), TRUE);
    }
}

static void removeShortcutAt(const KNOWNFOLDERID &folderId) {
    PWSTR folder = nullptr;
    if (SUCCEEDED(SHGetKnownFolderPath(folderId, 0, nullptr, &folder)) && folder) {
        fs::removePath(fs::join(folder, TRT_DISPLAY L".lnk"));
        CoTaskMemFree(folder);
    }
}

static void createStartMenuShortcut(const std::wstring &targetExe) {
    createShortcutAt(FOLDERID_CommonPrograms, targetExe);
}

static void createDesktopShortcut(const std::wstring &targetExe) {
    createShortcutAt(FOLDERID_PublicDesktop, targetExe);
}

static void removeShortcuts() {
    removeShortcutAt(FOLDERID_CommonPrograms);
    removeShortcutAt(FOLDERID_PublicDesktop);
    removeShortcutAt(FOLDERID_Desktop);
}

static void trace(const std::wstring& message) {
    OutputDebugStringW((L"TailRemoteTouch.Setup " + message + L"\n").c_str());
}

struct SetupLock {
    HANDLE handle = CreateMutexW(nullptr, FALSE, L"Global\\TailRemoteTouch.Setup.Transaction");
    bool acquired = false;
    bool enter(std::wstring& err) {
        const DWORD wait = handle ? WaitForSingleObject(handle, 0) : WAIT_FAILED;
        acquired = wait == WAIT_OBJECT_0 || wait == WAIT_ABANDONED;
        if (!acquired) err = L"Another setup is running or the setup lock is unavailable.";
        return acquired;
    }
    ~SetupLock() {
        if (acquired) ReleaseMutex(handle);
        if (handle) CloseHandle(handle);
    }
};

struct ServiceState {
    SC_HANDLE handle = nullptr;
    bool running = false;
    bool disabled = false;
    ~ServiceState() { if (handle) CloseServiceHandle(handle); }

    bool inspect(const std::wstring& exe, std::wstring& err) {
        SC_HANDLE scm = OpenSCManagerW(nullptr, nullptr, SC_MANAGER_CONNECT);
        if (!scm) { err = L"Cannot open Service Control Manager."; return false; }
        handle = OpenServiceW(scm, TRT_ID, SERVICE_STOP | SERVICE_QUERY_STATUS | SERVICE_QUERY_CONFIG);
        DWORD code = GetLastError();
        CloseServiceHandle(scm);
        if (!handle) {
            if (code == ERROR_SERVICE_DOES_NOT_EXIST) return true;
            err = L"Cannot open TailRemote Touch service. Win32 " + std::to_wstring(code);
            return false;
        }
        alignas(QUERY_SERVICE_CONFIGW) BYTE buffer[8192]{};
        DWORD needed = 0;
        auto cfg = reinterpret_cast<QUERY_SERVICE_CONFIGW*>(buffer);
        SERVICE_STATUS status{};
        if (!QueryServiceConfigW(handle, cfg, sizeof(buffer), &needed) || !QueryServiceStatus(handle, &status)) {
            err = L"Cannot inspect TailRemote Touch service.";
            return false;
        }
        int argc = 0;
        auto args = CommandLineToArgvW(cfg->lpBinaryPathName, &argc);
        bool match = args && argc >= 2 && samePath(exe, args[0]) && !wcscmp(args[1], L"--service");
        if (args) LocalFree(args);
        if (!match) { err = L"TailRemote Touch service points to another installation. Check its ImagePath."; return false; }
        running = status.dwCurrentState != SERVICE_STOPPED && status.dwCurrentState != SERVICE_STOP_PENDING;
        disabled = cfg->dwStartType == SERVICE_DISABLED;
        return true;
    }

    bool stop(std::wstring& err) const {
        if (!handle) return true;
        SERVICE_STATUS status{};
        bool requested = false;
        for (int i = 0; i < 150; ++i) {
            if (!QueryServiceStatus(handle, &status)) break;
            if (status.dwCurrentState == SERVICE_STOPPED) return true;
            if (!requested && status.dwCurrentState != SERVICE_STOP_PENDING &&
                status.dwCurrentState != SERVICE_START_PENDING) {
                requested = ControlService(handle, SERVICE_CONTROL_STOP, &status) != FALSE;
                if (!requested && GetLastError() != ERROR_SERVICE_NOT_ACTIVE) break;
            }
            Sleep(200);
        }
        err = L"TailRemote Touch service did not stop. No files were replaced.";
        return false;
    }
};

// The SCM stop handler signals Global\TailRemoteTouch.ServiceStop and joins the
// interactive helper. Close only leftover processes from this installation.
static bool closeInstalledProcesses(const std::wstring& dir, std::wstring& err) {
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) { err = L"Cannot enumerate installed processes."; return false; }
    PROCESSENTRY32W pe{};
    pe.dwSize = sizeof(pe);
    bool ok = true;
    if (Process32FirstW(snap, &pe)) {
        do {
            if (pe.th32ProcessID == GetCurrentProcessId() || pe.th32ProcessID == gSetupUiPid) continue;
            if (_wcsicmp(pe.szExeFile, TRT_EXE)) continue;
            HANDLE proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE | SYNCHRONIZE,
                                      FALSE, pe.th32ProcessID);
            if (!proc) continue;
            wchar_t path[32768];
            DWORD len = ARRAYSIZE(path);
            if (QueryFullProcessImageNameW(proc, 0, path, &len) && samePath(path, fs::join(dir, pe.szExeFile))) {
                EnumWindows([](HWND w, LPARAM pid) -> BOOL {
                    DWORD owner = 0;
                    GetWindowThreadProcessId(w, &owner);
                    if (owner == DWORD(pid)) PostMessageW(w, WM_CLOSE, 0, 0);
                    return TRUE;
                }, LPARAM(pe.th32ProcessID));
                if (WaitForSingleObject(proc, 2000) == WAIT_TIMEOUT) {
                    TerminateProcess(proc, 1);
                    if (WaitForSingleObject(proc, 3000) != WAIT_OBJECT_0) ok = false;
                }
            }
            CloseHandle(proc);
        } while (Process32NextW(snap, &pe));
    }
    CloseHandle(snap);
    if (!ok) err = L"Could not close the installed TailRemote Touch helper.";
    return ok;
}

static void enableProcessPrivilege(const wchar_t *privName) {
    HANDLE tok = nullptr;
    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, &tok)) return;
    LUID luid{};
    if (LookupPrivilegeValueW(nullptr, privName, &luid)) {
        TOKEN_PRIVILEGES tp{};
        tp.PrivilegeCount = 1;
        tp.Privileges[0].Luid = luid;
        tp.Privileges[0].Attributes = SE_PRIVILEGE_ENABLED;
        AdjustTokenPrivileges(tok, FALSE, &tp, sizeof(tp), nullptr, nullptr);
    }
    CloseHandle(tok);
}

bool hardenInstallDirAcl(const std::wstring &targetDir, std::wstring &errOut) {
    enableProcessPrivilege(SE_TAKE_OWNERSHIP_NAME);
    enableProcessPrivilege(SE_RESTORE_NAME);

    // Owner: BUILTIN\Administrators; Protected DACL (no inheritance, replaces all existing ACEs):
    //   SYSTEM: Full Control (OI)(CI)
    //   Administrators: Full Control (OI)(CI)
    //   Users: Read & Execute only (OI)(CI)
    PSECURITY_DESCRIPTOR sd = nullptr;
    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(
            L"O:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1200a9;;;BU)", SDDL_REVISION_1, &sd, nullptr)) {
        errOut = L"Could not build security descriptor for install directory (err " +
                 std::to_wstring(GetLastError()) + L").";
        return false;
    }

    PSID ownerSid = nullptr;
    BOOL ownerDefaulted = FALSE;
    PACL dacl = nullptr;
    BOOL daclPresent = FALSE, daclDefaulted = FALSE;
    bool ok = GetSecurityDescriptorOwner(sd, &ownerSid, &ownerDefaulted) && ownerSid != nullptr &&
              GetSecurityDescriptorDacl(sd, &daclPresent, &dacl, &daclDefaulted) && daclPresent && dacl != nullptr;
    DWORD secErr = ok ? ERROR_SUCCESS : GetLastError();
    if (ok) {
        std::wstring pathStr = targetDir;
        secErr = SetNamedSecurityInfoW(
            pathStr.data(), SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
            ownerSid, nullptr, dacl, nullptr);
        ok = (secErr == ERROR_SUCCESS);
    }
    LocalFree(sd);
    if (!ok) {
        errOut = L"Could not secure install directory permissions (err " + std::to_wstring(secErr) + L").";
        return false;
    }
    return true;
}

static std::string readSmallFile(const std::wstring& path) {
    HANDLE f = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING,
                           FILE_ATTRIBUTE_NORMAL, nullptr);
    if (f == INVALID_HANDLE_VALUE) return {};
    LARGE_INTEGER sz{};
    std::string raw;
    if (GetFileSizeEx(f, &sz) && sz.QuadPart > 0 && sz.QuadPart <= 4 * 1024 * 1024) {
        raw.resize(static_cast<size_t>(sz.QuadPart));
        size_t done = 0;
        while (done < raw.size()) {
            DWORD got = 0;
            DWORD want = static_cast<DWORD>(std::min<size_t>(raw.size() - done, 1024u * 1024u));
            if (!ReadFile(f, raw.data() + done, want, &got, nullptr) || got == 0) {
                raw.clear();
                break;
            }
            done += got;
        }
    }
    CloseHandle(f);
    return raw;
}

static std::vector<std::wstring> readManifestLines(const std::wstring& manifestPath) {
    const auto raw = readSmallFile(manifestPath);
    std::vector<std::wstring> out;
    size_t pos = 0;
    while (pos < raw.size()) {
        size_t nl = raw.find('\n', pos);
        if (nl == std::string::npos) nl = raw.size();
        size_t end = nl;
        while (end > pos && (raw[end - 1] == '\r' || raw[end - 1] == '\n')) --end;
        if (end > pos) out.emplace_back(tv::i18n::toWide(std::string_view(raw.data() + pos, end - pos)));
        pos = (nl < raw.size()) ? (nl + 1) : raw.size();
    }
    return out;
}

static std::wstring binaryVersion(const std::wstring& file) {
    DWORD unused = 0;
    DWORD size = GetFileVersionInfoSizeW(file.c_str(), &unused);
    if (!size) return {};
    std::vector<BYTE> data(size);
    void* value = nullptr;
    UINT bytes = 0;
    if (!GetFileVersionInfoW(file.c_str(), 0, size, data.data()) ||
        !VerQueryValueW(data.data(), L"\\", &value, &bytes) || bytes < sizeof(VS_FIXEDFILEINFO)) return {};
    const auto* info = static_cast<const VS_FIXEDFILEINFO*>(value);
    if (info->dwSignature != VS_FFI_SIGNATURE) return {};
    return std::to_wstring(HIWORD(info->dwFileVersionMS)) + L"." +
           std::to_wstring(LOWORD(info->dwFileVersionMS)) + L"." +
           std::to_wstring(HIWORD(info->dwFileVersionLS));
}

bool checkInstallVersion(std::wstring& err) {
    const auto dir = registeredInstallDir();
    const auto exeVersion = dir.empty() ? std::wstring{} : binaryVersion(fs::join(dir, TRT_EXE));
    for (const auto& version : {machineValue(kAppKey, L"Version"),
                                machineValue(kUninstKey, L"DisplayVersion"), exeVersion}) {
        if (tv::updater::isNewerVersion(tv::i18n::toUtf8(version), tv::i18n::toUtf8(gVersion))) {
            err = L"Downgrade blocked. TailRemote Touch " + version + L" is installed. Use that version or newer.";
            return false;
        }
    }
    return true;
}

static std::wstring lockOwners(const std::wstring& path) {
    DWORD session = 0;
    wchar_t key[CCH_RM_SESSION_KEY + 1]{};
    if (RmStartSession(&session, 0, key) != ERROR_SUCCESS) return {};
    LPCWSTR resource = path.c_str();
    std::wstring owners;
    if (RmRegisterResources(session, 1, &resource, 0, nullptr, 0, nullptr) == ERROR_SUCCESS) {
        UINT needed = 0, count = 0;
        DWORD reason = 0;
        if (RmGetList(session, &needed, &count, nullptr, &reason) == ERROR_MORE_DATA) {
            std::vector<RM_PROCESS_INFO> items(needed);
            count = needed;
            if (RmGetList(session, &needed, &count, items.data(), &reason) == ERROR_SUCCESS) {
                for (UINT i = 0; i < count; ++i)
                    owners += L" PID " + std::to_wstring(items[i].Process.dwProcessId);
            }
        }
    }
    RmEndSession(session);
    return owners;
}

static bool moveFile(const std::wstring& from, const std::wstring& to, std::wstring& err) {
    if (!fs::createDirectories(fs::parentPath(to))) {
        err = L"Cannot create destination for " + to;
        return false;
    }
    DWORD code = 0;
    for (int i = 0; i < 16; ++i) {
        if (MoveFileExW(from.c_str(), to.c_str(), MOVEFILE_WRITE_THROUGH)) return true;
        code = GetLastError();
        if (code != ERROR_ACCESS_DENIED && code != ERROR_SHARING_VIOLATION && code != ERROR_LOCK_VIOLATION) break;
        Sleep(250);
    }
    err = L"Cannot move " + from + L". Win32 " + std::to_wstring(code) + lockOwners(from) +
          L". Close any application using this file and retry.";
    return false;
}

struct TemporaryTree {
    std::wstring path;
    ~TemporaryTree() {
        if (!path.empty() && !fs::removeAll(path)) trace(L"Cleanup pending " + path);
    }
};

static bool stagePackage(const std::wstring& source, const std::wstring& stage,
                         std::vector<std::wstring>& paths, std::wstring& err) {
    bool copied = true;
    std::string manifest;
    const bool enumerated = fs::forEachRecursive(source, [&](const fs::DirEntry& e) {
        if (e.isReparsePoint() || !fs::isSafeRelative(e.relPath)) return copied = false;
        if (e.isDirectory()) return true;
        const auto dst = fs::join(stage, e.relPath);
        if (!fs::createDirectories(fs::parentPath(dst)) || !CopyFileW(e.path.c_str(), dst.c_str(), TRUE)) {
            err = L"Cannot stage " + e.relPath + L". Win32 " + std::to_wstring(GetLastError());
            return copied = false;
        }
        paths.push_back(e.relPath);
        manifest += tv::i18n::toUtf8(e.relPath) + "\n";
        return true;
    });
    const auto viewer = tv::JsonDoc::parse(readSmallFile(fs::join(stage, L"Web\\version.json")));
    if (!enumerated || !copied || binaryVersion(fs::join(stage, TRT_EXE)) != gVersion ||
        binaryVersion(fs::join(stage, TRT_CLI)) != gVersion ||
        !tv::identity::matchesBinary(fs::join(stage, TRT_EXE), TRT_EXE) ||
        !tv::identity::matchesBinary(fs::join(stage, TRT_CLI), TRT_CLI) ||
        !fs::isRegularFile(fs::join(stage, L"Web\\index.html")) ||
        !viewer.isObject() || viewer.root().str("version") != TAILREMOTE_VERSION ||
        viewer.root().str("build") != TAILREMOTE_BUILD || viewer.root().str("channel") != "custom-ui") {
        if (err.empty()) err = L"Incomplete, unsafe or mismatched TailRemote Touch package.";
        return false;
    }
    manifest += "install-manifest.txt\n";
    HANDLE file = CreateFileW(fs::join(stage, kManifest).c_str(), GENERIC_WRITE, 0, nullptr,
                              CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr);
    DWORD written = 0;
    bool ok = file != INVALID_HANDLE_VALUE && manifest.size() <= 4 * 1024 * 1024 &&
              WriteFile(file, manifest.data(), DWORD(manifest.size()), &written, nullptr) &&
              written == manifest.size() && FlushFileBuffers(file);
    if (file != INVALID_HANDLE_VALUE) CloseHandle(file);
    if (!ok) err = L"Cannot write the staged installation manifest.";
    return ok;
}

// Web is a dedicated package directory, including for pre-manifest installs.
// Other files are owned only if listed by the old or new package.
static bool packagePaths(const std::wstring& dir, const std::vector<std::wstring>& incoming,
                         std::vector<std::wstring>& paths, std::wstring& err) {
    const auto manifest = fs::join(dir, kManifest);
    if (hasLink(manifest)) { err = L"Unsafe install manifest path."; return false; }
    const auto old = readManifestLines(manifest);
    if (old.empty() && fs::exists(manifest)) {
        err = L"Cannot read the previous install manifest.";
        return false;
    }
    paths = {TRT_EXE, TRT_CLI, L"Web", L"LICENSE", L"THIRD_PARTY_LICENSES.md"};
    for (const auto* list : {&old, &incoming}) {
        for (const auto& rel : *list) {
            if (!fs::isSafeRelative(rel) || rel.find_first_of(L":\r\n") != std::wstring::npos ||
                rel.find(L'\0') != std::wstring::npos) {
                err = L"Unsafe installation manifest entry.";
                return false;
            }
            auto name = fs::normalize(rel);
            if (!_wcsicmp(name.c_str(), L"TailRemote.exe") || !_wcsicmp(name.c_str(), L"tailremote.com")) {
                err = L"Refusing a mixed-product installation manifest.";
                return false;
            }
            if (name.empty() || name.back() == L'.' || name.back() == L' ' ||
                name.find(L".\\") != std::wstring::npos || name.find(L" \\") != std::wstring::npos) {
                err = L"Ambiguous installation manifest path.";
                return false;
            }
            if (!_wcsnicmp(name.c_str(), L"Web\\", 4) || !_wcsicmp(name.c_str(), kManifest)) continue;
            if (std::none_of(paths.begin(), paths.end(), [&](const auto& p) {
                    return !_wcsicmp(p.c_str(), name.c_str());
                })) paths.push_back(name);
        }
    }
    paths.push_back(kManifest);
    for (const auto& rel : paths) {
        auto file = fs::join(dir, rel);
        if (hasLink(file) || (fs::isDirectory(file) && rel != L"Web")) {
            err = L"Unsafe installed file path " + file;
            return false;
        }
    }
    return true;
}

// Journal only the values owned by setup. Leave sibling settings and diagnostics alone.
struct Registration {
    struct Value {
        const wchar_t* key;
        const wchar_t* name;
        DWORD type = REG_NONE;
        std::vector<BYTE> bytes;
        bool present = false;
    };
    std::vector<Value> undo;
    bool createdEntry = false;
    bool set(const wchar_t* key, const wchar_t* name, DWORD type, const void* data, DWORD size) {
        Value old{key, name};
        DWORD length = 0;
        LONG status = RegGetValueW(HKEY_LOCAL_MACHINE, key, name, RRF_RT_ANY | RRF_NOEXPAND,
                                   &old.type, nullptr, &length);
        if (status == ERROR_SUCCESS) {
            old.present = true;
            old.bytes.resize(length);
            if (RegGetValueW(HKEY_LOCAL_MACHINE, key, name, RRF_RT_ANY | RRF_NOEXPAND,
                             &old.type, old.bytes.data(), &length) != ERROR_SUCCESS) return false;
        } else if (status != ERROR_FILE_NOT_FOUND && status != ERROR_PATH_NOT_FOUND) return false;
        if (RegSetKeyValueW(HKEY_LOCAL_MACHINE, key, name, type, data, size) != ERROR_SUCCESS) return false;
        undo.push_back(std::move(old));
        return true;
    }
    bool save(const std::wstring& dir) {
        const auto exe = fs::join(dir, TRT_EXE);
        const auto cmd = L"\"" + exe + L"\" --setup --uninstall";
        auto text = [&](const wchar_t* key, const wchar_t* name, const std::wstring& value) {
            return set(key, name, REG_SZ, value.c_str(), DWORD((value.size() + 1) * sizeof(wchar_t)));
        };
        HKEY entry = nullptr;
        DWORD disposition = 0;
        if (RegCreateKeyExW(HKEY_LOCAL_MACHINE, kUninstKey, 0, nullptr, 0, KEY_SET_VALUE,
                            nullptr, &entry, &disposition) != ERROR_SUCCESS) return false;
        RegCloseKey(entry);
        createdEntry = disposition == REG_CREATED_NEW_KEY;
        const DWORD one = 1;
        return text(kAppKey, L"InstallLocation", dir) && text(kAppKey, L"Version", gVersion) &&
               text(kUninstKey, L"DisplayName", TRT_DISPLAY) && text(kUninstKey, L"Publisher", TRT_DISPLAY) &&
               text(kUninstKey, L"DisplayVersion", gVersion) && text(kUninstKey, L"DisplayIcon", exe) &&
               text(kUninstKey, L"InstallLocation", dir) && text(kUninstKey, L"UninstallString", cmd) &&
               text(kUninstKey, L"QuietUninstallString", cmd + L" /VERYSILENT") &&
               set(kUninstKey, L"NoModify", REG_DWORD, &one, sizeof(one)) &&
               set(kUninstKey, L"NoRepair", REG_DWORD, &one, sizeof(one));
    }
    bool restore() {
        bool ok = true;
        for (const auto& v : undo) {
            LONG status = v.present ? RegSetKeyValueW(HKEY_LOCAL_MACHINE, v.key, v.name, v.type,
                                                       v.bytes.data(), DWORD(v.bytes.size()))
                                    : RegDeleteKeyValueW(HKEY_LOCAL_MACHINE, v.key, v.name);
            if (status != ERROR_SUCCESS) ok = false;
        }
        if (createdEntry && RegDeleteKeyW(HKEY_LOCAL_MACHINE, kUninstKey) != ERROR_SUCCESS) ok = false;
        return ok;
    }
};

// All moves stay on the installation volume. Never overwrite a backup or
// remove it on rollback failure. The manifest is published last.
struct FileChanges {
    TemporaryTree scratch;
    std::wstring incoming, backup;
    std::vector<std::pair<std::wstring, std::wstring>> moves;

    bool prepare(const std::wstring& dir, std::wstring& err) {
        auto root = fs::join(dir, L".setup-" + std::to_wstring(GetCurrentProcessId()) +
                                  L"-" + std::to_wstring(GetTickCount64()));
        if (!CreateDirectoryW(root.c_str(), nullptr)) {
            err = L"Cannot create installation staging folder.";
            return false;
        }
        scratch.path = root;
        incoming = fs::join(root, L"new");
        backup = fs::join(root, L"old");
        return true;
    }
    bool move(const std::wstring& from, const std::wstring& to, std::wstring& err) {
        if (!moveFile(from, to, err)) return false;
        moves.emplace_back(from, to);
        return true;
    }
    bool replace(const std::wstring& dir, const std::vector<std::wstring>& paths, std::wstring& err) {
        for (const auto& name : paths) {
            auto live = fs::join(dir, name);
            auto next = fs::join(incoming, name);
            if (fs::exists(live) && !move(live, fs::join(backup, name), err)) return false;
            if (fs::exists(next) && !move(next, live, err)) return false;
        }
        return true;
    }
    bool rollback(std::wstring& err) {
        bool ok = true;
        for (auto i = moves.rbegin(); i != moves.rend(); ++i) {
            std::wstring reason;
            if (!moveFile(i->second, i->first, reason)) { trace(reason); ok = false; }
        }
        if (!ok) {
            err += L" Restore incomplete. Backup retained at " + scratch.path;
            scratch.path.clear();
        }
        return ok;
    }
};

bool performInstall(const std::wstring& targetDirStr, bool installService, bool desktopShortcut, std::wstring& err) {
    SetupLock lock;
    if (!isElevated()) { err = L"Administrator approval required."; return false; }
    if (!lock.enter(err)) return false;
    const auto dir = fs::stripTrailingSeparators(fs::normalize(targetDirStr));
    if (!isSafeInstallDir(dir, err) || !checkInstallVersion(err)) return false;
    const auto exe = fs::join(dir, TRT_EXE);
    const bool upgrade = !registeredInstallDir().empty();
    ServiceState service;
    if (!service.inspect(exe, err)) return false;
    if (service.running && service.disabled) {
        err = L"The running TailRemote Touch service is disabled. Stop it before upgrading.";
        return false;
    }
    TemporaryTree extracted;
    std::wstring source = gPayloadDir.empty() ? fs::parentPath(selfPath()) : gPayloadDir;
    if (!gSetupExe.empty()) {
        if (!extractProtectedPayloadFromSetupExe(gSetupExe, extracted.path, err)) return false;
        source = extracted.path;
    }
    if (fs::exists(fs::join(source, TRT_ID L"\\" TRT_EXE))) source = fs::join(source, TRT_ID);
    if (fs::isReparsePoint(source) || samePath(source, dir) ||
        fs::isPathWithinRoot(normalizeDirPath(dir), normalizeDirPath(source))) {
        err = L"Run setup from a separate package outside the installation directory.";
        return false;
    }
    if (!fs::createDirectories(dir) || hasLink(dir)) { err = L"Cannot create installation folder."; return false; }
    if (!hardenInstallDirAcl(dir, err)) return false;
    FileChanges files;
    std::vector<std::wstring> incoming, paths;
    if (!files.prepare(dir, err) || !stagePackage(source, files.incoming, incoming, err) ||
        !packagePaths(dir, incoming, paths, err)) return false;

    trace((upgrade ? L"Upgrade/repair " : L"Install ") + gVersion + L" at " + dir);
    if (!service.stop(err)) return false;
    Registration registry;
    bool creatingService = false;
    bool startingService = false;
    bool firewallTouched = false;
    auto rollback = [&] {
        trace(L"Rolling back. " + err);
        bool restored = true;
        if (startingService) {
            std::wstring stopError;
            if (creatingService) restored = tv::uninstallService() == 0;
            else restored = service.stop(stopError);
            if (!closeInstalledProcesses(dir, stopError)) restored = false;
        }
        if (!registry.restore()) restored = false;
        bool filesOk = files.rollback(err);
        if (firewallTouched && !(upgrade ? tv::ensureFirewallRules(exe) : tv::removeFirewallRules())) restored = false;
        if (filesOk && service.running && tv::startService() != 0) restored = false;
        if (!restored) err += L" Check service, firewall and installation registration.";
        trace(filesOk && restored ? L"Rollback complete" : L"Rollback incomplete");
        return false;
    };

    if (!closeInstalledProcesses(dir, err) || !files.replace(dir, paths, err)) return rollback();
    if (!registry.save(dir)) { err = L"Cannot register TailRemote Touch in Installed apps."; return rollback(); }
    firewallTouched = true;
    if (!tv::ensureFirewallRules(exe)) { err = L"Cannot configure TailRemote Touch firewall rules."; return rollback(); }

    // Never call --install-service on an existing registration. That code
    // reconfigures the start type. Preserve disabled services as disabled.
    if (service.handle && !service.disabled) {
        startingService = true;
        const int code = tv::startService();
        if (code != 0) {
            err = L"Cannot restart TailRemote Touch service. Code " + std::to_wstring(code);
            return rollback();
        }
    } else if (!service.handle && installService) {
        creatingService = startingService = true;
        DWORD code = 1;
        if (!runHidden(exe, L"\"" + exe + L"\" --install-service", INFINITE, &code) || code != 0) {
            err = L"Cannot install TailRemote Touch service. Code " + std::to_wstring(code);
            return rollback();
        }
    }
    // Shell conveniences are best effort and only run after successful activation.
    createStartMenuShortcut(exe);
    if (desktopShortcut) createDesktopShortcut(exe);
    updateSystemPath(dir, true);
    trace(L"Committed " + gVersion);
    return true;
}

// The installed host is also the uninstall UI and elevated worker. Rename
// its image first so deferred cleanup can never delete a subsequent install.
static bool deferImageRemoval(const std::wstring& image, DWORD waitPid) {
    wchar_t system[MAX_PATH]{};
    if (!GetSystemDirectoryW(system, ARRAYSIZE(system))) return false;
    auto ps = fs::join(system, L"WindowsPowerShell\\v1.0\\powershell.exe");
    std::wstring literal;
    for (wchar_t c : image) {
        literal += c;
        if (c == L'\'') literal += c;
    }
    auto command = L"\"" + ps + L"\" -NoProfile -NonInteractive -WindowStyle Hidden -Command \""
        L"Wait-Process -Id " + std::to_wstring(waitPid) + L" -ErrorAction SilentlyContinue; "
        L"$p='" + literal + L"'; for($i=0;$i -lt 30;$i++){try{[IO.File]::Delete($p);break}catch{Start-Sleep -Milliseconds 200}}; "
        L"try{[IO.Directory]::Delete([IO.Path]::GetDirectoryName($p),$false)}catch{}\"";
    STARTUPINFOW si{};
    si.cb = sizeof(si);
    PROCESS_INFORMATION pi{};
    if (!CreateProcessW(ps.c_str(), command.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW,
                        nullptr, system, &si, &pi)) return false;
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return true;
}

static bool removeSettingsFile(REFKNOWNFOLDERID folder) {
    PWSTR base = nullptr;
    if (FAILED(SHGetKnownFolderPath(folder, 0, nullptr, &base))) return false;
    auto dir = fs::join(base, TRT_ID);
    CoTaskMemFree(base);
    auto path = fs::join(dir, L"settings.json");
    if (hasLink(path)) return false;
    if (!DeleteFileW(path.c_str()) && GetLastError() != ERROR_FILE_NOT_FOUND && GetLastError() != ERROR_PATH_NOT_FOUND)
        return false;
    RemoveDirectoryW(dir.c_str()); // Empty directories only. Retain unrelated data.
    return true;
}

bool performUninstall(std::wstring& err, bool removeSettings) {
    SetupLock lock;
    if (!isElevated()) { err = L"Administrator approval required."; return false; }
    if (!lock.enter(err)) return false;
    auto dir = fs::stripTrailingSeparators(fs::normalize(registeredInstallDir()));
    if (!isSafeInstallDir(dir, err)) return false;
    const auto exe = fs::join(dir, TRT_EXE);
    ServiceState service;
    std::vector<std::wstring> paths;
    if (!packagePaths(dir, {}, paths, err) || !service.inspect(exe, err) || !service.stop(err) ||
        !closeInstalledProcesses(dir, err)) return false;
    if (service.handle && tv::uninstallService() != 0) {
        err = L"Could not remove TailRemote Touch service.";
        return false;
    }
    if (!tv::removeFirewallRules()) { err = L"Could not remove firewall rules."; return false; }
    std::vector<std::wstring> dirs;
    for (const auto& rel : paths) {
        auto file = fs::join(dir, rel);
        if (!fs::exists(file) || !_wcsicmp(rel.c_str(), TRT_EXE)) continue;
        if (!fs::removeAll(file)) {
            err = L"Could not remove " + file + lockOwners(file);
            return false;
        }
        for (auto parent = fs::parentPath(file); parent.size() > dir.size(); parent = fs::parentPath(parent))
            tv::insertUnique(dirs, parent);
    }
    tv::insertionSort(dirs.begin(), dirs.end(), [](const auto& a, const auto& b) { return a.size() > b.size(); });
    for (const auto& d : dirs) RemoveDirectoryW(d.c_str());
    if (fs::exists(exe)) {
        if (samePath(selfPath(), exe)) {
            auto retired = fs::join(dir, L".uninstall-" + std::to_wstring(GetCurrentProcessId()) +
                                         L"-" + std::to_wstring(GetTickCount64()) + L".exe");
            if (!moveFile(exe, retired, err)) return false;
            if (!deferImageRemoval(retired, gSetupUiPid ? gSetupUiPid : GetCurrentProcessId())) {
                MoveFileW(retired.c_str(), exe.c_str());
                err = L"Could not schedule removal of the running uninstaller.";
                return false;
            }
        } else if (!fs::removePath(exe)) {
            err = L"Could not remove " + exe + lockOwners(exe);
            return false;
        }
    }
    removeShortcuts();
    updateSystemPath(dir, false);
    RegDeleteKeyValueW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Run", TRT_ID);
    RegDeleteKeyValueW(HKEY_LOCAL_MACHINE, kAppKey, L"InstallLocation");
    RegDeleteKeyValueW(HKEY_LOCAL_MACHINE, kAppKey, L"Version");
    const auto status = RegDeleteTreeW(HKEY_LOCAL_MACHINE, kUninstKey);
    if (status != ERROR_SUCCESS && status != ERROR_FILE_NOT_FOUND) {
        err = L"Could not remove the Installed apps entry.";
        return false;
    }
    RemoveDirectoryW(dir.c_str());
    if (removeSettings && (!removeSettingsFile(FOLDERID_ProgramData) || !removeSettingsFile(FOLDERID_LocalAppData))) {
        err = L"Uninstalled. Some settings could not be removed.";
        return false;
    }
    return true;
}

} // namespace installer
