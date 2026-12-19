#include "rtc/MuteGate.h"
#include <array>
#include <cstdio>
#include <cstdlib>
#ifdef _WIN32
#include "rtc/AudioEndpointWatch.h"
#endif

#define CHECK(condition) do { if (!(condition)) { \
    std::fprintf(stderr, "Audio mute check failed at line %d\n", __LINE__); std::abort(); \
} } while (false)

using tv::MuteGate;
struct Source {
    bool mute = false;
    bool muted() const { return mute; }
};

static void testGate() {
    constexpr int n = MuteGate::fadeFrames;
    static_assert(n == 240);
    MuteGate gate;
    Source source;
    std::array<int16_t, 960 * 2> samples;
    auto render = [&](bool follow = true, size_t frames = 960) {
        for (size_t i = 0; i < samples.size(); ++i) samples[i] = (i % 2) ? -24000 : 24000;
        gate.apply(samples.data(), frames, follow, source);
    };
    render();
    CHECK(samples[0] == 24000 && samples.back() == -24000);
    source.mute = true;
    render();
    for (int i = 0; i < 960; ++i) {
        const int expected = i < n ? (n - i - 1) * 100 : 0;
        CHECK(samples[i * 2] == expected && samples[i * 2 + 1] == -expected);
    }
    render();
    for (auto s : samples) CHECK(s == 0);
    source.mute = false;
    render(true, 100);
    CHECK(samples[0] == 100 && samples[198] == 10000);
    source.mute = true;
    render(true, 20);
    CHECK(samples[0] == 9900 && samples[38] == 8000);
    source.mute = false;
    render();
    CHECK(samples[0] == 8100 && samples[318] == 24000);
    source.mute = true;
    render(false);
    CHECK(samples[0] == 24000 && samples.back() == -24000);
    gate = {};
    render();
    for (auto s : samples) CHECK(s == 0);
    render(false);
    CHECK(samples[478] == 24000 && samples.back() == -24000);
}

#ifdef _WIN32
struct Devices {
    IMMNotificationClient* listener = nullptr;
    int registrations = 0;
    HRESULT RegisterEndpointNotificationCallback(IMMNotificationClient* cb) {
        CHECK(!listener);
        listener = cb;
        ++registrations;
        return S_OK;
    }
    HRESULT UnregisterEndpointNotificationCallback(IMMNotificationClient* cb) {
        CHECK(listener == cb);
        listener = nullptr;
        return S_OK;
    }
};

struct Volume {
    IAudioEndpointVolumeCallback* listener = nullptr;
    BOOL mute = FALSE;
    bool failRead = false, failSubscribe = false;
    HRESULT RegisterControlChangeNotify(IAudioEndpointVolumeCallback* cb) {
        if (failSubscribe) return E_FAIL;
        CHECK(!listener);
        listener = cb;
        return S_OK;
    }
    HRESULT UnregisterControlChangeNotify(IAudioEndpointVolumeCallback* cb) {
        CHECK(listener == cb);
        listener = nullptr;
        return S_OK;
    }
    HRESULT GetMute(BOOL* value) {
        *value = mute;
        return failRead ? E_FAIL : S_OK;
    }
};

static void testRebind() {
    Devices devices;
    Volume first, second;
    using Watch = tv::AudioEndpointWatch<Devices, Volume>;
    Microsoft::WRL::ComPtr<IMMNotificationClient> late;
    {
        Watch watch(&devices);
        CHECK(!watch.muted());
        first.mute = TRUE;
        watch.attach(&first);
        CHECK(watch.muted());
        first.failRead = true;
        first.listener->OnNotify(nullptr);
        CHECK(!watch.muted());
        int16_t pcm[] = {123, -123};
        MuteGate gate;
        gate.apply(pcm, 1, true, watch);
        CHECK(pcm[0] == 123 && pcm[1] == -123);
        first.failRead = false;
        first.listener->OnNotify(nullptr);
        CHECK(watch.muted());
        late = devices.listener;
        late->OnDefaultDeviceChanged(eCapture, eConsole, nullptr);
        late->OnDefaultDeviceChanged(eRender, eCommunications, nullptr);
        CHECK(!watch.changed());
        late->OnDefaultDeviceChanged(eRender, eConsole, nullptr);
        CHECK(watch.changed());
    }
    CHECK(!devices.listener && !first.listener);
    {
        Watch watch(&devices);
        watch.attach(&second);
        late->OnDefaultDeviceChanged(eRender, eConsole, nullptr);
        CHECK(devices.registrations == 2 && !watch.changed() && !watch.muted());
        second.mute = TRUE;
        second.listener->OnNotify(nullptr);
        CHECK(watch.muted());
    }
    CHECK(!devices.listener && !second.listener);
    second.failSubscribe = true;
    Watch polling(&devices);
    polling.attach(&second);
    CHECK(polling.muted());
    second.mute = FALSE;
    CHECK(!polling.muted());
}
#endif

int main() {
    testGate();
#ifdef _WIN32
    testRebind();
#endif
    std::puts("Audio mute tests passed");
}
