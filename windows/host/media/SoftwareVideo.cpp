#include "SoftwareVideo.h"
#include <algorithm>
#include <cstring>

namespace tv {
SoftwareVideo::~SoftwareVideo() {
    if (vp_.iface) vpx_codec_destroy(&vp_);
    if (av_.iface) aom_codec_destroy(&av_);
    if (vpImage_) vpx_img_free(vpImage_);
    if (avImage_) aom_img_free(avImage_);
}

bool SoftwareVideo::open(bool av1, int width, int height, int fps, int bitrate, VideoQuality quality) {
    if (width <= 0 || height <= 0 || (width | height) & 1) return false;
    auto configure = [&](auto& cfg) {
        cfg.g_w = width;
        cfg.g_h = height;
        cfg.g_profile = 0;
        cfg.g_timebase = {1, fps};
        cfg.g_threads = 4;
        cfg.g_lag_in_frames = 0;
        cfg.rc_target_bitrate = std::max(1, bitrate / 1000);
        cfg.kf_max_dist = fps * 4;
    };
    if (!av1) {
        auto* iface = vpx_codec_vp9_cx();
        if (vpx_codec_enc_config_default(iface, &vpConfig_, 0)) return false;
        configure(vpConfig_);
        vpConfig_.rc_end_usage = VPX_CBR;
        if (vpx_codec_enc_init(&vp_, iface, &vpConfig_, 0)) return false;
        vpx_codec_control(&vp_, VP8E_SET_CPUUSED, quality == VideoQuality::Sharp ? 6 : 8);
        vpx_codec_control(&vp_, VP9E_SET_TUNE_CONTENT, VP9E_CONTENT_SCREEN);
        vpx_codec_control(&vp_, VP9E_SET_ROW_MT, 1);
        vpx_codec_control(&vp_, VP9E_SET_COLOR_SPACE, VPX_CS_BT_709);
        vpImage_ = vpx_img_alloc(nullptr, VPX_IMG_FMT_I420, width, height, 32);
        return vpImage_ != nullptr;
    }
    auto* iface = aom_codec_av1_cx();
    if (aom_codec_enc_config_default(iface, &avConfig_, AOM_USAGE_REALTIME)) return false;
    configure(avConfig_);
    avConfig_.rc_end_usage = AOM_CBR;
    if (aom_codec_enc_init(&av_, iface, &avConfig_, 0)) return false;
    aom_codec_control(&av_, AOME_SET_CPUUSED, quality == VideoQuality::Sharp ? 8 : 10);
    aom_codec_control(&av_, AV1E_SET_TUNE_CONTENT, AOM_CONTENT_SCREEN);
    aom_codec_control(&av_, AV1E_SET_ROW_MT, 1);
    aom_codec_control(&av_, AV1E_SET_MATRIX_COEFFICIENTS, AOM_CICP_MC_BT_709);
    avImage_ = aom_img_alloc(nullptr, AOM_IMG_FMT_I420, width, height, 32);
    return avImage_ != nullptr;
}

bool SoftwareVideo::setRate(int bitrate) {
    if (vpImage_) {
        vpConfig_.rc_target_bitrate = std::max(1, bitrate / 1000);
        return vpx_codec_enc_config_set(&vp_, &vpConfig_) == VPX_CODEC_OK;
    }
    avConfig_.rc_target_bitrate = std::max(1, bitrate / 1000);
    return aom_codec_enc_config_set(&av_, &avConfig_) == AOM_CODEC_OK;
}

bool SoftwareVideo::encode(const uint8_t* nv12, int pitch, int64_t pts, bool key, const Encoder::Packet& callback) {
    auto fill = [&](auto* image) {
        const int w = static_cast<int>(image->d_w), h = static_cast<int>(image->d_h);
        for (int y = 0; y < h; ++y)
            std::memcpy(image->planes[0] + y * image->stride[0], nv12 + y * pitch, w);
        for (int y = 0; y < h / 2; ++y) {
            const auto* uv = nv12 + (y + h) * pitch;
            auto* u = image->planes[1] + y * image->stride[1];
            auto* v = image->planes[2] + y * image->stride[2];
            for (int x = 0; x < w / 2; ++x) {
                u[x] = uv[2*x];
                v[x] = uv[2*x+1];
            }
        }
    };
    if (vpImage_) {
        fill(vpImage_);
        if (vpx_codec_encode(&vp_, vpImage_, index_++, 1, key ? VPX_EFLAG_FORCE_KF : 0, VPX_DL_REALTIME))
            return false;
        vpx_codec_iter_t it = nullptr;
        while (const auto* p = vpx_codec_get_cx_data(&vp_, &it)) {
            if (p->kind != VPX_CODEC_CX_FRAME_PKT) continue;
            const auto& f = p->data.frame;
            callback({static_cast<const uint8_t*>(f.buf), f.sz, pts, (f.flags & VPX_FRAME_IS_KEY) != 0});
        }
    } else {
        fill(avImage_);
        if (aom_codec_encode(&av_, avImage_, index_++, 1, key ? AOM_EFLAG_FORCE_KF : 0)) return false;
        aom_codec_iter_t it = nullptr;
        while (const auto* p = aom_codec_get_cx_data(&av_, &it)) {
            if (p->kind != AOM_CODEC_CX_FRAME_PKT) continue;
            const auto& f = p->data.frame;
            callback({static_cast<const uint8_t*>(f.buf), f.sz, pts, (f.flags & AOM_FRAME_IS_KEY) != 0});
        }
    }
    return true;
}
}
