#pragma once
#include <windows.h>
#include <cstdint>
#include <mutex>
#include <string>
#include <string_view>

namespace tv {
class Input {
public:
    using InputSink = void (*)(void* ctx, UINT count, const INPUT* events);

    using TouchSink = bool (*)(void*, const POINTER_TOUCH_INFO&);
    using TouchReset = DWORD (*)(void*);
    using DesktopProbe = std::wstring (*)(void*);
    explicit Input(RECT bounds, InputSink sink = nullptr, void* sinkCtx = nullptr, TouchSink touchSink = nullptr,
                   TouchReset reset = nullptr, DesktopProbe probe = nullptr)
        : bounds_(bounds), sink_(sink), sinkCtx_(sinkCtx), touchSink_(touchSink), reset_(reset), probe_(probe) {}
    ~Input() { release(); }
    std::string setBounds(RECT bounds, bool displayChanged = false);
    std::string receive(std::string_view message);
    std::string expireInput(uint64_t now);
    void receiveBinary(const uint8_t* data, size_t len);
    void release();
private:
    std::string geometryMessage() const;
    bool refreshDesktop();
    std::string capabilities(bool changed, bool recover = false);
    bool securePointer(std::string_view action, int button, double x, double y);
    bool touchAvailable(bool reset = false);
    bool recoverTouch();
    bool injectTouch(int64_t id, POINT point, UINT32 flags);
    bool cancelTouch();
    bool writeText(const std::string& text);
    bool sendInputs(UINT count, INPUT* events);
    bool mouse(DWORD flags, LONG x = 0, LONG y = 0, DWORD data = 0);
    void releaseButtons();
    void mouseButton(uint8_t button, bool down);
    void sendKey(uint8_t encoded, bool up);
    void handleKey(std::string_view code, bool down);

    RECT bounds_;
    InputSink sink_ = nullptr;
    void* sinkCtx_ = nullptr;
    TouchSink touchSink_;
    TouchReset reset_;
    DesktopProbe probe_;
    std::wstring desktop_;
    DWORD mouseError_ = 0;
    uint64_t resets_[3]{};
    unsigned resetIndex_ = 0;
    std::mutex mutex_;
    bool touchDebug_ = false;
    DWORD touchError_ = 0;
    uint64_t epoch_ = 1;
    uint64_t touchReceived_ = 0, touchAccepted_ = 0;
    int64_t contact_ = -1;
    POINT lastPoint_{}, attemptedPoint_{};
    uint64_t lastUpdate_ = 0;
    uint64_t nextText_ = 1;
    bool negotiated_ = false;
    uint64_t keys_[4]{};
    uint8_t buttons_ = 0;
    uint64_t lastButtonUpdate_ = 0;
    std::wstring buttonDesktop_;
    uint32_t lastPointerSeq_ = 0;
    bool hasPointerSeq_ = false;
};
}
