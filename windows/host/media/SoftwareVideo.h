#pragma once
#include "Encoder.h"
#include <vpx/vpx_encoder.h>
#include <vpx/vp8cx.h>
#include <aom/aom_encoder.h>
#include <aom/aomcx.h>

namespace tv {
// Both libraries own their compressed buffers until the next encode call.
// Deliver a complete, low-delay picture synchronously to TailRTC.
class SoftwareVideo {
public:
    ~SoftwareVideo();
    bool open(bool av1, int width, int height, int fps, int bitrate, VideoQuality quality);
    bool setRate(int bitrate);
    bool encode(const uint8_t* nv12, int pitch, int64_t pts, bool key, const Encoder::Packet& callback);
private:
    vpx_codec_ctx_t vp_{};
    vpx_codec_enc_cfg_t vpConfig_{};
    vpx_image_t* vpImage_ = nullptr;
    aom_codec_ctx_t av_{};
    aom_codec_enc_cfg_t avConfig_{};
    aom_image_t* avImage_ = nullptr;
    int64_t index_ = 0;
};
}
