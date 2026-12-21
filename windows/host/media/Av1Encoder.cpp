#include "Av1Encoder.h"
#include <algorithm>
#include <bit>
#include <cstring>
#include <thread>

namespace tv {
Av1Encoder::~Av1Encoder() {
    if (ctx_.iface) aom_codec_destroy(&ctx_);
    if (image_) aom_img_free(image_);
}

bool Av1Encoder::fail(const char* operation, aom_codec_err_t code, std::string* error) {
    if (error) {
        *error = std::string("libaom ") + operation + ": " + aom_codec_err_to_string(code);
        if (ctx_.iface) {
            *error += std::string(" / ") + aom_codec_error(&ctx_);
            if (auto detail = aom_codec_error_detail(&ctx_)) *error += std::string(" / ") + detail;
        }
    }
    return false;
}

Av1Tuning Av1Tuning::forFrame(int w, int h, int fps, int speed, bool compatibility) {
    const int side = std::max(w, h);
    const unsigned desired = side >= 3840 ? 16 : side >= 1920 ? 8 : side >= 960 ? 4 : 2;
    const auto threads = std::clamp(std::thread::hardware_concurrency(), 1u, desired);
    const unsigned logThreads = std::bit_width(threads) - 1;
    unsigned cols = (logThreads + 1) / 2, rows = logThreads / 2;
    if (h > w) std::swap(cols, rows);
    // At high rates the 2x2 layout already gives each worker its own
    // tile. Avoid row synchronization on this measured four-thread path.
    const bool tileWorkers = !compatibility && fps > 30 && speed == 10 &&
        threads == 4 && side >= 960 && side < 1920;
    return {speed, threads, cols, rows, threads > 1 && !tileWorkers, threads > 4};
}

bool Av1Encoder::open(int w, int h, int fps, int bps, Av1Tuning tuning, std::string* error, bool compatibility) {
    if (ctx_.iface || w <= 0 || h <= 0 || ((w | h) & 1) || fps <= 0 || bps <= 0)
        return fail("configuration", AOM_CODEC_INVALID_PARAM, error);
    auto* codec = aom_codec_av1_cx();
    auto& c = config_;
    auto rc = aom_codec_enc_config_default(codec, &c, AOM_USAGE_REALTIME);
    if (rc != AOM_CODEC_OK) return fail("defaults", rc, error);
    c.g_threads = tuning.threads;
    c.g_w = w;
    c.g_h = h;
    c.g_profile = 0;
    c.g_input_bit_depth = 8;
    c.g_bit_depth = AOM_BITS_8;
    // Keep the RTP clock through libaom to avoid truncating fractional milliseconds.
    c.g_timebase = {1, 90000};
    c.g_pass = AOM_RC_ONE_PASS;
    c.g_lag_in_frames = 0;
    c.g_error_resilient = 0;
    c.kf_mode = AOM_KF_DISABLED;
    c.rc_end_usage = AOM_CBR;
    c.rc_min_quantizer = 10;
    c.rc_max_quantizer = 50;
    c.rc_dropframe_thresh = 0;
    c.rc_undershoot_pct = c.rc_overshoot_pct = 50;
    c.rc_buf_initial_sz = c.rc_buf_optimal_sz = 600;
    c.rc_buf_sz = 1000;
    // Prime the reservoir at the network target, before initializing libaom.
    c.rc_target_bitrate = std::max(1, bps / 1000);
    frame90k_ = std::max(1, (90000 + fps / 2) / fps);
    rc = aom_codec_enc_init(&ctx_, codec, &c, 0);
    if (rc != AOM_CODEC_OK) return fail("init", rc, error);

    compatibility_ = compatibility;
    tuning_ = tuning;
    tuning_.speed = compatibility ? 10 : std::clamp(tuning.speed, 7, 11);
#define SET_AV1(id, value) do { \
    rc = AOM_CODEC_CONTROL_TYPECHECKED(&ctx_, id, value); \
    if (rc != AOM_CODEC_OK) return fail(#id, rc, error); \
} while (false)
    SET_AV1(AOME_SET_CPUUSED, tuning_.speed);
    SET_AV1(AV1E_SET_ROW_MT, tuning.rowMt);
    SET_AV1(AV1E_SET_MATRIX_COEFFICIENTS, AOM_CICP_MC_BT_709);
    SET_AV1(AV1E_SET_COLOR_RANGE, AOM_CR_STUDIO_RANGE);
    SET_AV1(AV1E_SET_TUNE_CONTENT, AOM_CONTENT_SCREEN);
    // Recovery keeps libaom's default coding tools and a single tile.
    if (!compatibility) {
        SET_AV1(AV1E_SET_TILE_COLUMNS, tuning.logCols);
        SET_AV1(AV1E_SET_TILE_ROWS, tuning.logRows);
        if (tuning.smallBlocks) SET_AV1(AV1E_SET_SUPERBLOCK_SIZE, AOM_SUPERBLOCK_SIZE_64X64);
        SET_AV1(AV1E_SET_AQ_MODE, 3);
        SET_AV1(AV1E_SET_ENABLE_PALETTE, 1);
        SET_AV1(AV1E_SET_ENABLE_INTRABC, 0);
        SET_AV1(AV1E_SET_ENABLE_TPL_MODEL, 0);
        SET_AV1(AV1E_SET_DELTAQ_MODE, 0);
        SET_AV1(AV1E_SET_ENABLE_ORDER_HINT, 0);
        SET_AV1(AV1E_SET_ENABLE_OBMC, 0);
        SET_AV1(AV1E_SET_ENABLE_WARPED_MOTION, 0);
        SET_AV1(AV1E_SET_ENABLE_GLOBAL_MOTION, 0);
        SET_AV1(AV1E_SET_ENABLE_REF_FRAME_MVS, 0);
        SET_AV1(AV1E_SET_ENABLE_CFL_INTRA, 0);
        SET_AV1(AV1E_SET_ENABLE_SMOOTH_INTRA, 0);
        SET_AV1(AV1E_SET_ENABLE_ANGLE_DELTA, 0);
        SET_AV1(AV1E_SET_ENABLE_FILTER_INTRA, 0);
        SET_AV1(AV1E_SET_INTRA_DEFAULT_TX_ONLY, 1);
        SET_AV1(AV1E_SET_ENABLE_CDEF, 1);
        SET_AV1(AV1E_SET_NOISE_SENSITIVITY, 0);
        SET_AV1(AV1E_SET_ENABLE_PAETH_INTRA, 0);
        SET_AV1(AV1E_SET_ENABLE_QM, 0);
        SET_AV1(AV1E_SET_ENABLE_RECT_PARTITIONS, 0);
        SET_AV1(AV1E_SET_ENABLE_RESTORATION, 0);
        SET_AV1(AV1E_SET_ENABLE_SMOOTH_INTERINTRA, 0);
        SET_AV1(AV1E_SET_ENABLE_TX64, 0);
        SET_AV1(AV1E_SET_MAX_REFERENCE_FRAMES, 3);
        SET_AV1(AV1E_SET_CDF_UPDATE_MODE, 2);
    }
#undef SET_AV1
    image_ = aom_img_alloc(nullptr, AOM_IMG_FMT_I420, w, h, 32);
    return image_ || fail("image", AOM_CODEC_MEM_ERROR, error);
}

bool Av1Encoder::encode(const uint8_t* nv12, size_t pitch, uint32_t timestamp90k, bool forceKey,
                        int bps, std::string* error, Av1FrameTimes* times) {
    packet = {};
    if (!image_ || !nv12 || pitch < config_.g_w || bps <= 0)
        return fail("frame", AOM_CODEC_INVALID_PARAM, error);
    const unsigned kbps = std::max(1, bps / 1000);
    if (kbps != config_.rc_target_bitrate) {
        auto next = config_;
        next.rc_target_bitrate = kbps;
        auto rc = aom_codec_enc_config_set(&ctx_, &next);
        if (rc != AOM_CODEC_OK) return fail("bitrate", rc, error);
        config_ = next;
    }
    // Capture supplies complete NV12 surfaces, with padded rows on the GPU.
    const auto copyStart = times ? StageTimer::Clock::now() : StageTimer::Clock::time_point{};
    const size_t w = config_.g_w, h = config_.g_h;
    for (size_t y = 0; y < h; ++y)
        std::memcpy(image_->planes[0] + y * image_->stride[0], nv12 + y * pitch, w);
    for (size_t y = 0; y < h / 2; ++y) {
        const auto* uv = nv12 + (h + y) * pitch;
        auto* u = image_->planes[1] + y * image_->stride[1];
        auto* v = image_->planes[2] + y * image_->stride[2];
        for (size_t x = 0; x < w / 2; ++x) {
            u[x] = uv[2*x];
            v[x] = uv[2*x+1];
        }
    }
    const unsigned duration = time90k_ ? std::clamp(timestamp90k - previous_, 1u, 90000u) : frame90k_;
    const auto encodeStart = times ? StageTimer::Clock::now() : StageTimer::Clock::time_point{};
    if (times) times->color += std::chrono::duration<double, std::milli>(encodeStart - copyStart).count();
    const auto rc = aom_codec_encode(&ctx_, image_, time90k_, duration,
                                     forceKey || !time90k_ ? AOM_EFLAG_FORCE_KF : 0);
    if (times) times->encode = std::chrono::duration<double, std::milli>(StageTimer::Clock::now() - encodeStart).count();
    if (rc != AOM_CODEC_OK) return fail("encode", rc, error);
    previous_ = timestamp90k;
    time90k_ += duration;
    aom_codec_iter_t it = nullptr;
    while (const auto* p = aom_codec_get_cx_data(&ctx_, &it)) {
        if (p->kind != AOM_CODEC_CX_FRAME_PKT) continue;
        const auto& frame = p->data.frame;
        packet = {static_cast<const uint8_t*>(frame.buf), frame.sz};
        key = (frame.flags & AOM_FRAME_IS_KEY) != 0;
        break;
    }
    if (packet.empty()) return fail("missing realtime frame", AOM_CODEC_ERROR, error);
    if (aom_codec_control(&ctx_, AOME_GET_LAST_QUANTIZER_64, &quantizer) != AOM_CODEC_OK) quantizer = -1;
    return true;
}

std::string Av1Encoder::settings() const {
    return "rc=CBR kbps=" + std::to_string(config_.rc_target_bitrate) + " speed=" + std::to_string(tuning_.speed) +
        " threads=" + std::to_string(config_.g_threads) + " rowMT=" + (tuning_.rowMt ? "1" : "0") +
        " tiles=" + (compatibility_ ? std::string("default") :
            std::to_string(1u << tuning_.logCols) + "x" + std::to_string(1u << tuning_.logRows)) +
        " q64=" + std::to_string(quantizer) + " range=10-50" +
        (compatibility_ ? " mode=compat" : " mode=normal");
}
}
