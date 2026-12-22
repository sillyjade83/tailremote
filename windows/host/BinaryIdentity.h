#pragma once

#include "../Identity.h"
#include <windows.h>
#include <winver.h>
#include <string>
#include <vector>

namespace tv::identity {
// Metadata distinguishes products, not publishers. Keep the separate
// download digest and Authenticode checks in the updater.
inline bool matchesBinary(const std::wstring& path, const wchar_t* original) {
    DWORD unused = 0;
    const DWORD size = GetFileVersionInfoSizeW(path.c_str(), &unused);
    if (!size) return false;
    std::vector<BYTE> data(size);
    if (!GetFileVersionInfoW(path.c_str(), 0, size, data.data())) return false;
    auto matches = [&](const wchar_t* field, const wchar_t* expected) {
        void* value = nullptr;
        UINT chars = 0;
        return VerQueryValueW(data.data(), field, &value, &chars) && value &&
               chars == wcslen(expected) + 1 &&
               wmemcmp(static_cast<const wchar_t*>(value), expected, chars) == 0;
    };
    return matches(L"\\StringFileInfo\\040904b0\\ProductName", TRT_DISPLAY) &&
           matches(L"\\StringFileInfo\\040904b0\\OriginalFilename", original);
}
} // namespace tv::identity
