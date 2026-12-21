#pragma once
#include <cmath>
#include <thread>

// Optional fixed-input comparison. Never include source generation, packet
// storage or decoding in encoder throughput. Do not gate CI on VM speed.
static int benchmarkAv1() {
    constexpr int w = 1440, h = 900, bps = 12000000, frames = 120, warmup = 20;
    constexpr tv::Av1Tuning baseline{10, 4, 1, 1, true, false};
    const tv::Av1Tuning trials[] = {
        baseline, {11, 4, 1, 1, true, false}, {10, 6, 1, 1, true, false},
        {10, 8, 1, 1, true, false}, {10, 4, 1, 1, false, false},
        {10, 4, 2, 0, true, false}, {10, 4, 2, 1, true, false}, baseline
    };
    // Scroll a contrasting, finely spaced numeric grid and pan a textured
    // scene. Both repeat exactly across trials with 1500 RTP ticks/frame.
    for (bool text : {false, true}) {
        constexpr int stride = w + frames * 4;
        std::vector<uint8_t> scene(stride * (h + frames * 2));
        constexpr unsigned digits[] = {0x75557,0x26227,0x71747,0x71717,0x55711,
                                        0x74717,0x74757,0x71111,0x75757,0x75717};
        for (int y = 0; y < h + frames * 2; ++y) {
            for (int x = 0; x < stride; ++x) {
                const int dx = x % 9, dy = y % 17;
                const auto digit = digits[((x / 9 + 173 * (y / 17)) * 2654435761u >> 16) % 10];
                const bool ink = dx < 6 && dy < 10 && (digit & (1u << (18 - dy/2*4 - dx/2)));
                scene[y*stride+x] = text ? (ink ? 28 + 11 * (x/9 % 7) : 232)
                    : 32 + ((x/3 + y/2 + (x*y/509) + (x/70 ^ y/50)*23) % 190);
            }
        }
        std::vector<uint8_t> input(w*h*3/2, 128);
        auto fill = [&](int i) {
            const int offset = text ? i*2*stride : i*4;
            for (int y = 0; y < h; ++y)
                std::copy_n(scene.data() + offset + y*stride, w, input.data() + y*w);
        };
        for (auto tuning : trials) {
            tv::Av1Encoder encoder;
            std::string error;
            tv::Av1Timings timings;
            if (!encoder.open(w, h, 60, bps, tuning, &error)) {
                std::fprintf(stderr, "%s\n", error.c_str());
                return 1;
            }
            std::vector<std::vector<uint8_t>> packets;
            double ms = 0;
            for (int i = 0; i < frames; ++i) {
                fill(i);
                tv::Av1FrameTimes sample;
                if (!encoder.encode(input.data(), w, 1500*i, i == 0, bps, &error, &sample)) return 1;
                if (i >= warmup) {
                    timings.record(sample);
                    ms += sample.color + sample.encode;
                }
                packets.emplace_back(encoder.packet.begin(), encoder.packet.end());
            }
            aom_codec_ctx_t decoder{};
            if (aom_codec_dec_init(&decoder, aom_codec_av1_dx(), nullptr, 0)) return 1;
            double squared = 0;
            for (int i = 0; i < frames; ++i) {
                if (aom_codec_decode(&decoder, packets[i].data(), packets[i].size(), nullptr)) return 1;
                aom_codec_iter_t it = nullptr;
                auto img = aom_codec_get_frame(&decoder, &it);
                if (!img || img->d_w != w || img->d_h != h) return 1;
                if (i < warmup) continue;
                fill(i);
                for (int y = 0; y < h; ++y) {
                    int sum = 0;
                    for (int x = 0; x < w; ++x) {
                        int d = img->planes[0][y*img->stride[0]+x] - input[y*w+x];
                        sum += d*d;
                    }
                    squared += sum;
                }
            }
            aom_codec_destroy(&decoder);
            const double psnr = 10*std::log10(255.0*255*w*h*(frames-warmup)/std::max(squared, 1.0));
            std::printf("AV1 bench %s cpu=%u speed=%d threads=%u rowMT=%d tiles=%ux%u fps=%.1f Y-PSNR=%.2f %s\n",
                text ? "text" : "motion", std::thread::hardware_concurrency(), tuning.speed, tuning.threads,
                int(tuning.rowMt), 1u << tuning.logCols, 1u << tuning.logRows,
                1000.0*(frames-warmup)/ms, psnr, timings.report().c_str());
        }
    }
    return 0;
}
