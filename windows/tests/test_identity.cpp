#include "../Identity.h"
#include "BinaryIdentity.h"
#include "WinFs.h"
#include "updater/Updater.h"
#include "updater/UpdaterInternal.h"
#include <cstdio>

// Redirect the process's machine hive to a new, disposable user key. Never
// write the real installation keys, even on failure.
int main() {
    static_assert(!*tv::updater::kAppManifestUrl);
    const auto dir = tv::updater::detail::selfExecutableDir();
    const auto host = tv::fs::join(dir, TRT_EXE);
    if (!tv::identity::matchesBinary(host, TRT_EXE) ||
        tv::identity::matchesBinary(host, L"TailRemote.exe") ||
        tv::identity::matchesBinary(tv::fs::join(dir, TRT_CLI), TRT_EXE)) return 1;

    const auto path = L"Software\\TailRemoteTouch.IdentityTest." + std::to_wstring(GetCurrentProcessId());
    HKEY root = nullptr;
    DWORD created = 0;
    if (RegCreateKeyExW(HKEY_CURRENT_USER, path.c_str(), 0, nullptr, 0, KEY_ALL_ACCESS,
                        nullptr, &root, &created) != ERROR_SUCCESS) return 2;
    if (created != REG_CREATED_NEW_KEY) { RegCloseKey(root); return 3; }
    auto registerPath = [&](const wchar_t* key) {
        return RegSetKeyValueW(root, key, L"InstallLocation", REG_SZ, dir.c_str(),
                               DWORD((dir.size() + 1) * sizeof(wchar_t))) == ERROR_SUCCESS;
    };
    bool ok = false;
    if (RegOverridePredefKey(HKEY_LOCAL_MACHINE, root) == ERROR_SUCCESS) {
        ok = registerPath(L"Software\\TailRemote") &&
             registerPath(L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\TailRemote") &&
             !tv::updater::isInstalledBuild() &&
             registerPath(TRT_KEY) && tv::updater::isInstalledBuild();
        RegOverridePredefKey(HKEY_LOCAL_MACHINE, nullptr);
    }
    RegCloseKey(root);
    RegDeleteTreeW(HKEY_CURRENT_USER, path.c_str());
    if (!ok) return 4;
    std::puts("Touch PE and updater installation identity verified");
    return 0;
}
