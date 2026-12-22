#pragma once
#include "Av1Timings.h"
#include <aom/aom_encoder.h>
#include <aom/aomcx.h>
#include <cstdint>
#include <span>
#include <string>

namespace tv {
struct Av1Tuning {
    int speed;
    unsigned threads, logCols, logRows;
    bool rowMt, smallBlocks;
    static Av1Tuning forFrame(int width, int height, int fps, int speed, bool compatibility);
};

// One realtime stream per capture size. The returned packet remains valid
// until the next encode call. No lookahead or delayed output.
class Av1Encoder {
public:
    Av1Encoder() = default;
    Av1Encoder(const Av1Encoder&) = delete;
    ~Av1Encoder();

    bool open(int width, int height, int fps, int bps, Av1Tuning tuning, std::string* error, bool compatibility = false);
    bool encode(const uint8_t* nv12, size_t pitch, uint32_t timestamp90k, bool forceKey,
                int bps, std::string* error, Av1FrameTimes* times = nullptr);
    std::string settings() const;
    std::span<const uint8_t> packet;
    bool key = false;
    int quantizer = -1;

private:
    bool fail(const char* operation, aom_codec_err_t code, std::string* error);
    aom_codec_ctx_t ctx_{};
    aom_codec_enc_cfg_t config_{};
    aom_image_t* image_ = nullptr;
    bool compatibility_ = false;
    Av1Tuning tuning_{};
    unsigned frame90k_ = 0;
    int64_t time90k_ = 0;
    uint32_t previous_ = 0;
};
}
