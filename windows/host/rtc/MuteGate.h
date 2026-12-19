#pragma once
#include <cstddef>
#include <cstdint>

namespace tv {
// One gain step per stereo sample pair. Start at the actual endpoint state
// so a session opened while muted cannot leak its first 5 ms.
class MuteGate {
public:
    static constexpr int fadeFrames = 240; // 5 ms at 48 kHz

    template<class Source>
    void apply(int16_t* pcm, size_t frames, bool follow, Source& source) {
        const int target = follow && source.muted() ? 0 : fadeFrames;
        if (gain_ < 0) gain_ = target;
        for (size_t i = 0; i < frames; ++i) {
            if (gain_ == fadeFrames && target == fadeFrames) return;
            if (gain_ != target) gain_ += gain_ < target ? 1 : -1;
            for (int ch = 0; ch < 2; ++ch) {
                auto& sample = pcm[i * 2 + ch];
                sample = static_cast<int16_t>(sample * gain_ / fadeFrames);
            }
        }
    }
private:
    int gain_ = -1;
};
} // namespace tv
