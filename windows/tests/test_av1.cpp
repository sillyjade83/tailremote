#include "media/Av1Encoder.h"
#include <aom/aom_decoder.h>
#include <aom/aomdx.h>
#include <algorithm>
#include <cstdio>
#include <vector>

#include "av1_benchmark.h"

int main(int argc, char** argv) {
    if (argc == 2 && std::string(argv[1]) == "--benchmark") return benchmarkAv1();
    std::string error;
#define CHECK(x) do { if (!(x)) { std::fprintf(stderr, "AV1 line %d: %s\n", __LINE__, error.c_str()); return 1; } } while (false)
    tv::Av1Timings timings;
    CHECK(timings.report().empty());
    for (int i = 1; i <= 1000; ++i) timings.record({1, 2, 3, double(i)});
    CHECK(timings.report() == "ms p50/p95 capture=1.00/1.00 color=2.00/2.00 "
          "readback=3.00/3.00 libaom=550.00/955.00 n=900");
    struct Case { int w, h, speed; bool compatibility; int fps = 30; };
    const Case cases[] = {{1440, 900, 10, false, 15}, {1440, 900, 10, false, 30},
                          {1440, 900, 10, false, 45}, {1440, 900, 10, false, 60},
                          {1440, 900, 10, false, 75}, {1440, 900, 10, false, 100},
                          {1440, 900, 10, true, 60}, {1440, 900, 11, false, 60},
                          {1920, 1080, 10, false},
                          {3840, 2160, 10, false}, {360, 640, 11, false}, {1280, 720, 10, true}};
    for (const auto& [w, h, speed, compatibility, fps] : cases) {
        tv::Av1Encoder encoder;
        const auto tuning = tv::Av1Tuning::forFrame(w, h, fps, speed, compatibility);
        if (tuning.threads == 4 && w == 1440) {
            CHECK(tuning.logCols == 1 && tuning.logRows == 1);
            CHECK(tuning.rowMt == (fps <= 30 || compatibility || speed == 11));
        }
        CHECK(encoder.open(w, h, fps, 4000000, tuning, &error, compatibility));
        CHECK(encoder.settings().find(compatibility ? "mode=compat" : "mode=normal") != std::string::npos);
        aom_codec_ctx_t decoder{};
        CHECK(aom_codec_dec_init(&decoder, aom_codec_av1_dx(), nullptr, 0) == AOM_CODEC_OK);
        const int pitch = w + 32;
        std::vector<uint8_t> surface(pitch * h * 3 / 2, 128);
        for (int i = 0; i < 6; ++i) {
            for (int y = 0; y < h; ++y)
                std::fill_n(surface.data() + y * pitch, w, y < h / 2 ? 32 + i : 210);
            tv::Av1FrameTimes times{};
            CHECK(encoder.encode(surface.data(), pitch, 0xfffff000u + i * 90000u / fps, i == 4,
                                 i < 2 ? 4000000 : 1500000, &error, &times));
            CHECK(times.color >= 0 && times.encode > 0);
            CHECK(encoder.quantizer >= 0 && encoder.quantizer <= 63);
            if (i == 0 || i == 4) CHECK(encoder.key);
            CHECK(aom_codec_decode(&decoder, encoder.packet.data(), encoder.packet.size(), nullptr) == AOM_CODEC_OK);
            aom_codec_iter_t it = nullptr;
            auto* img = aom_codec_get_frame(&decoder, &it);
            CHECK(img && img->d_w == unsigned(w) && img->d_h == unsigned(h) && img->bit_depth == 8);
            CHECK(img->x_chroma_shift == 1 && img->y_chroma_shift == 1);
            CHECK(img->planes[0][0] < 60 && img->planes[0][(h-1)*img->stride[0]] > 180);
        }
        CHECK(encoder.settings().find("kbps=1500 ") != std::string::npos);
        CHECK(aom_codec_destroy(&decoder) == AOM_CODEC_OK);
        std::printf("PASS libaom %dx%d@%d %s\n", w, h, fps, encoder.settings().c_str());
    }
}
