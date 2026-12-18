#include "media/Encoder.h"
#include <vpx/vpx_decoder.h>
#include <vpx/vp8dx.h>
#include <aom/aom_decoder.h>
#include <aom/aomdx.h>
#include <vector>

// Exercise the actual libraries, including keyframe signaling, NV12 to I420
// conversion, rate changes and decoding. No adapter or desktop is required.
int main() {
    for (auto codec : {tv::VideoCodec::VP9, tv::VideoCodec::AV1}) {
        const bool vp9 = codec == tv::VideoCodec::VP9;
        std::string name;
        auto encoder = tv::selectSoftwareEncoder(320, 180, codec, 30, 1000000, name, {});
        if (!encoder || !tv::isSoftwareBackend(name)) return 1;
        vpx_codec_ctx_t vp{};
        aom_codec_ctx_t av{};
        if (vp9) {
            if (vpx_codec_dec_init(&vp, vpx_codec_vp9_dx(), nullptr, 0)) return 2;
        } else if (aom_codec_dec_init(&av, aom_codec_av1_dx(), nullptr, 0)) return 3;
        std::vector<uint8_t> pixels(320 * 180 * 3 / 2, 128);
        for (int i = 0; i < 3; ++i) {
            bool decoded = false;
            pixels[0] = static_cast<uint8_t>(20 * i);
            if (i == 1) encoder->setBitrate(600000);
            if (!encoder->encodeNv12(pixels.data(), i * 3000, i == 0, [&](const tv::EncodedPacket& p) {
                if (!p.size || p.pts != i * 3000 || (!i && !p.key)) return;
                if (vp9) {
                    if (vpx_codec_decode(&vp, p.data, static_cast<unsigned>(p.size), nullptr, 0)) return;
                    vpx_codec_iter_t it = nullptr;
                    auto* img = vpx_codec_get_frame(&vp, &it);
                    decoded = img && img->d_w == 320 && img->d_h == 180 && img->bit_depth == 8;
                } else {
                    if (aom_codec_decode(&av, p.data, p.size, nullptr)) return;
                    aom_codec_iter_t it = nullptr;
                    auto* img = aom_codec_get_frame(&av, &it);
                    decoded = img && img->d_w == 320 && img->d_h == 180 && img->bit_depth == 8;
                }
            }) || !decoded) return 4;
        }
        if (vp9) vpx_codec_destroy(&vp);
        else aom_codec_destroy(&av);
    }
    return 0;
}
