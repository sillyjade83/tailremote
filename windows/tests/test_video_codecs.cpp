#include "media/Encoder.h"
#include <vector>

int main() {
    for (auto codec : {tv::VideoCodec::VP9, tv::VideoCodec::AV1}) {
        std::string name;
        auto encoder = tv::selectSoftwareEncoder(320, 180, codec, 30, 1000000, name, {});
        if (!encoder || !tv::isSoftwareBackend(name)) return 1;
        std::vector<uint8_t> pixels(320 * 180 * 3 / 2, 128);
        for (int i = 0; i < 3; ++i) {
            bool sent = false;
            if (i == 1) encoder->setBitrate(600000);
            if (!encoder->encodeNv12(pixels.data(), i * 3000, i == 0, [&](const tv::EncodedPacket& p) {
                sent = p.size > 0 && p.pts == i * 3000 && (i || p.key);
            }) || !sent) return 2;
        }
    }
    return 0;
}
