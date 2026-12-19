#pragma once
#include <windows.h>
#include <mmdeviceapi.h>
#include <endpointvolume.h>
#include <wrl/implements.h>
#include <atomic>

namespace tv {
// Callbacks can outlive unregistration. They only touch their own flags.
// All WASAPI calls, including unregister, stay on the capture thread.
class AudioEvents final : public Microsoft::WRL::RuntimeClass<
    Microsoft::WRL::RuntimeClassFlags<Microsoft::WRL::ClassicCom>,
    IMMNotificationClient, IAudioEndpointVolumeCallback> {
public:
    std::atomic_bool changed{false};
    std::atomic_bool dirty{true};

    HRESULT STDMETHODCALLTYPE OnDefaultDeviceChanged(EDataFlow flow, ERole role, LPCWSTR) override {
        if (flow == eRender && role == eConsole) changed.store(true);
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE OnNotify(PAUDIO_VOLUME_NOTIFICATION_DATA) override {
        dirty.store(true);
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE OnDeviceAdded(LPCWSTR) override { return S_OK; }
    HRESULT STDMETHODCALLTYPE OnDeviceRemoved(LPCWSTR) override { return S_OK; }
    HRESULT STDMETHODCALLTYPE OnDeviceStateChanged(LPCWSTR, DWORD) override { return S_OK; }
    HRESULT STDMETHODCALLTYPE OnPropertyValueChanged(LPCWSTR, const PROPERTYKEY) override { return S_OK; }
};

// Each capture attempt has a fresh subscription, even after invalidation.
// Both borrowed interfaces must outlive the watch.
template<class Enumerator, class Volume = IAudioEndpointVolume>
class AudioEndpointWatch {
public:
    explicit AudioEndpointWatch(Enumerator* devices) : devices_(devices) {
        listening_ = events_ && SUCCEEDED(devices_->RegisterEndpointNotificationCallback(events_.Get()));
    }
    AudioEndpointWatch(const AudioEndpointWatch&) = delete;
    AudioEndpointWatch& operator=(const AudioEndpointWatch&) = delete;
    ~AudioEndpointWatch() {
        if (subscribed_) volume_->UnregisterControlChangeNotify(events_.Get());
        if (listening_) devices_->UnregisterEndpointNotificationCallback(events_.Get());
    }
    void attach(Volume* volume) {
        volume_ = volume;
        subscribed_ = events_ && SUCCEEDED(volume_->RegisterControlChangeNotify(events_.Get()));
    }
    bool listening() const { return listening_; }
    bool changed() const { return events_ && events_->changed.load(); }

    bool muted() {
        if (!volume_) return false;
        const auto now = GetTickCount64();
        if (!subscribed_ || events_->dirty.exchange(false) || now >= refresh_) {
            BOOL value = FALSE;
            // Fail open and retry, including when the previous read was muted.
            const bool ok = SUCCEEDED(volume_->GetMute(&value));
            muted_ = ok && value;
            refresh_ = now + (ok ? 1000 : 100);
        }
        return muted_;
    }

private:
    Microsoft::WRL::ComPtr<AudioEvents> events_ = Microsoft::WRL::Make<AudioEvents>();
    Enumerator* devices_;
    Volume* volume_ = nullptr;
    bool listening_ = false, subscribed_ = false, muted_ = false;
    ULONGLONG refresh_ = 0;
};
} // namespace tv
