#include "RtcMedia.h"
#include "../media/CapturePolicy.h"
#include "../media/DesktopSync.h"
#include <roapi.h>
#include <algorithm>
#include <chrono>
#include <thread>
#include <vector>

namespace tv {
namespace {
// CPU time for the process hosting the encoder (all its sessions).
double processCpuSeconds() {
    FILETIME created{}, exited{}, kernel{}, user{};
    if (!GetProcessTimes(GetCurrentProcess(), &created, &exited, &kernel, &user)) return -1;
    auto ticks = [](FILETIME t) { return (uint64_t{t.dwHighDateTime} << 32) | t.dwLowDateTime; };
    return (ticks(kernel) + ticks(user)) / 1e7;
}
}

VideoPipeline::VideoPipeline(Display display,
                             std::shared_ptr<StreamStats> stats,
                             VideoCodec codec,
                             H264Profile h264Profile,
                             CaptureFitPolicy fitPolicy,
                             int initialBitrate,
                             PacketCallback onPacket,
                             std::function<void(RECT)> onBoundsChanged,
                             std::function<void()> onFatalStop,
                             std::function<void(bool)> onCursorEmbedded,
                             std::function<void(const char*)> onCursorShape)
    : targetBitrate_(std::max(300000, initialBitrate)) {
    worker_ = std::jthread([this, display, stats = std::move(stats), codec, h264Profile, fitPolicy,
                            onPacket = std::move(onPacket),
                            onBoundsChanged = std::move(onBoundsChanged),
                            onFatalStop = std::move(onFatalStop),
                            onCursorEmbedded = std::move(onCursorEmbedded),
                            onCursorShape = std::move(onCursorShape)](std::stop_token stop) {
        Display currentDisplay = display;
        int consecutiveErrors = 0;
        int consecutiveDesktopSwitches = 0;
        bool lastCursorEmbedded = false;
        const char* lastCursorShape = "default";
        constexpr int kMaxConsecutiveErrors = 15;
        const auto epoch = std::chrono::steady_clock::now();
        bool respawnedForDesktop = false;
        const bool profile = stats->videoDebug && codec == VideoCodec::AV1;
        double cpuStart = profile ? processCpuSeconds() : -1;
        auto sampleStart = epoch;
        uint64_t sampleBytes = 0;
        auto readPolicy = [&]() {
            EncoderPolicy policy{stats->quality.load(), stats->maxBitrate.load()};
            policy.av1Compatibility = codec == VideoCodec::AV1 && stats->av1Compatibility.load();
            if (policy.av1Compatibility) policy.ceiling = std::min(policy.ceiling, 5000000);
            return policy;
        };

        // A display can change refresh rate or resolution without a new offer.
        Av1RateLimits av1Limits;
        auto captureRate = [&](const Display& d) {
            if (codec != VideoCodec::AV1) return std::max(1, stats->captureFps.load(std::memory_order_relaxed));
            const int requested = stats->av1RequestedFps.load();
            av1Limits = av1RateLimits(d.bounds.right - d.bounds.left, d.bounds.bottom - d.bounds.top,
                                      d.refreshRate, fitPolicy);
            const int applied = av1Limits.apply(requested);
            stats->captureFps.store(applied, std::memory_order_relaxed);
            return applied;
        };
        auto targetSizeFor = [&](const Display& d, int fps) -> PixelSize {
            const int nativeW = std::max(2, static_cast<int>(std::max<LONG>(0, d.bounds.right - d.bounds.left)));
            const int nativeH = std::max(2, static_cast<int>(std::max<LONG>(0, d.bounds.bottom - d.bounds.top)));
            auto limits = fitPolicy.limits;
            if (codec == VideoCodec::AV1 && stats->av1Compatibility.load()) {
                // Respect smaller negotiated levels and portrait displays.
                limits.maxDimension = std::min(limits.maxDimension, 1280);
                limits.maxBlocksPerFrame = std::min<int64_t>(limits.maxBlocksPerFrame, 1280 * 720);
            }
            return fittedPixelSize(nativeW, nativeH, fps, limits, fitPolicy.maxWidth, fitPolicy.maxHeight);
        };

        auto refreshDisplay = [&]() -> bool {
            if (currentDisplay.window) return true;
            for (const auto& d : displays()) {
                if (d.id == currentDisplay.id) {
                    const bool boundsChanged =
                        d.bounds.left != currentDisplay.bounds.left || d.bounds.top != currentDisplay.bounds.top ||
                        d.bounds.right != currentDisplay.bounds.right || d.bounds.bottom != currentDisplay.bounds.bottom;
                    currentDisplay = d;
                    if (boundsChanged && onBoundsChanged) onBoundsChanged(d.bounds);
                    return true;
                }
            }
            return false;
        };

        struct ExitNotifier {
            VideoPipeline* self;
            ~ExitNotifier() {
                {
                    std::lock_guard lk(self->switchMutex_);
                    self->workerExited_ = true;
                }
                self->switchCv_.notify_all();
            }
        } exitNotifier{this};

        enum class ThreadExit { Stop, DesktopSwitch, AttachBusy, Fatal };

        auto waitForStop = [&](int ms) {
            std::unique_lock lk(switchMutex_);
            switchCv_.wait_for(lk, std::chrono::milliseconds(ms), [&] {
                return stop.stop_requested();
            });
        };

        auto runCaptureSession = [&](HDESK& assignedDesk, bool refreshOnStart) -> ThreadExit {
            DesktopSyncState sync = syncThreadInputDesktopDetailed(&assignedDesk);
            for (int attempt = 0;
                 attempt < 3 && !sync.attachedToInput &&
                 shouldRetryFreshThreadDesktopAttach(sync.lastError) && !stop.stop_requested();
                 ++attempt) {
                waitForStop(25);
                if (stop.stop_requested()) break;
                sync = syncThreadInputDesktopDetailed(&assignedDesk);
            }
            if (stop.stop_requested()) return ThreadExit::Stop;
            if (!sync.attachedToInput && sync.lastError == ERROR_BUSY) {
                std::lock_guard lock(stats->mutex);
                stats->error = formatHr(HRESULT_FROM_WIN32(ERROR_BUSY), "Switch to secure desktop");
                return ThreadExit::AttachBusy;
            }

            SetThreadExecutionState(ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED);
            SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_ABOVE_NORMAL);
            struct SessionCleanup {
                HRESULT roInit;
                ~SessionCleanup() {
                    if (SUCCEEDED(roInit)) RoUninitialize();
                    SetThreadExecutionState(ES_CONTINUOUS);
                }
            } sessionCleanup{RoInitialize(RO_INIT_MULTITHREADED)};

            if (refreshOnStart) {
                bool hasPending = false;
                {
                    std::lock_guard lk(switchMutex_);
                    hasPending = pendingDisplay_.has_value();
                }
                if (!hasPending) refreshDisplay();
            }

            while (!stop.stop_requested()) {
                bool recreateRequested = false;
                bool switchRequested = false;
            std::optional<Display> pendingSwitch;
            uint64_t pendingSeq = 0;
            {
                std::lock_guard lk(switchMutex_);
                if (pendingDisplay_) {
                    pendingSwitch = std::move(pendingDisplay_);
                    pendingDisplay_.reset();
                    pendingSeq = switchSeq_;
                }
            }

            std::string iterErr;
            bool iterFailed = false;
            {
                std::unique_ptr<Desktop> desktop;
                std::unique_ptr<Encoder> encoder;
                std::string implementation;
                std::vector<std::string> failed;
                int openedFps = 0;
                EncoderPolicy openedPolicy = readPolicy();
                int appliedBitrate = 0;
                bool encoderIsSoftware = false;

                if (pendingSwitch) {
                    const int initFps = captureRate(*pendingSwitch);
                    int initRate = std::max(300000, targetBitrate_.load(std::memory_order_relaxed));
                    if (openedPolicy.av1Compatibility) initRate = std::min(initRate, openedPolicy.ceiling);
                    const auto targetSize = targetSizeFor(*pendingSwitch, initFps);
                    std::string switchErr;
                    desktop = Desktop::create(*pendingSwitch, &switchErr, targetSize.width, targetSize.height);
                    if (desktop) {
                        encoder = desktop->texture()
                            ? selectEncoder(desktop->texture(), pendingSwitch->vendor, codec,
                                            initFps, initRate, implementation, failed, &switchErr, h264Profile, openedPolicy)
                            : selectSoftwareEncoder(desktop->width(), desktop->height(), codec,
                                                    initFps, initRate, implementation, failed, &switchErr, h264Profile, openedPolicy);
                    }
                    if (!desktop || !encoder) {
                        if (!desktop && checkThreadInputDesktop().mismatch) {
                            {
                                std::lock_guard lk(switchMutex_);
                                if (!pendingDisplay_ && switchSeq_ == pendingSeq && cancelledSeq_ < pendingSeq) {
                                    pendingDisplay_ = std::move(*pendingSwitch);
                                }
                            }
                            return ThreadExit::DesktopSwitch;
                        }
                        {
                            std::lock_guard lock(stats->mutex);
                            stats->error = switchErr.empty() ? "Failed to open target display" : switchErr;
                        }
                        {
                            std::lock_guard lk(switchMutex_);
                            completedSeq_ = pendingSeq;
                            switchOk_ = false;
                        }
                        switchCv_.notify_all();
                        continue;
                    }
                    openedFps = initFps;
                    appliedBitrate = initRate;
                    encoderIsSoftware = (desktop->texture() == nullptr);
                    {
                        std::lock_guard lk(switchMutex_);
                        if (cancelledSeq_ >= pendingSeq) {
                            encoder.reset();
                            desktop.reset();
                            continue;
                        }
                        currentDisplay = std::move(*pendingSwitch);
                        consecutiveErrors = 0;
                        stats->forceKeyFrame.store(true, std::memory_order_release);
                        completedSeq_ = pendingSeq;
                        switchOk_ = true;
                    }
                    {
                        std::lock_guard lock(stats->mutex);
                        stats->backend = implementation;
                        stats->width = desktop->width();
                        stats->height = desktop->height();
                        stats->targetBitrate = appliedBitrate;
                        stats->error.clear();
                    }
                    if (onBoundsChanged) onBoundsChanged(currentDisplay.bounds);
                    switchCv_.notify_all();
                } else {
                    const int initFps = captureRate(currentDisplay);
                    const auto targetSize = targetSizeFor(currentDisplay, initFps);
                    desktop = Desktop::create(currentDisplay, &iterErr, targetSize.width, targetSize.height);
                    if (!desktop) {
                        iterFailed = true;
                    }
                }

                if (!iterFailed) {
                    desktop->profileConversion = profile;
                    Av1Timings timings;
                    double captureMs = 0;
                    const char* lastCaptureMode = desktop->captureMode();
                    {
                        std::lock_guard lock(stats->mutex);
                        stats->capture = lastCaptureMode;
                        stats->colorConvert = desktop->colorConvertMode();
                    }

                    bool valid = false;
                    int settleRemaining = 0;
                    int lastPacedFps = 0;
                    double pacedTsUs = -1.0;
                    auto lastSent = std::chrono::steady_clock::time_point{};
                    auto next = std::chrono::steady_clock::now();
                    auto stillInterval = [&]() -> std::chrono::milliseconds {
                        static constexpr int kSettleIntervalsMs[6] = {35, 50, 70, 95, 120, 150};
                        if (settleRemaining > 0) {
                            const int idx = std::clamp(6 - settleRemaining, 0, 5);
                            return std::chrono::milliseconds(kSettleIntervalsMs[idx]);
                        }
                        return std::chrono::milliseconds(250);
                    };

                    while (!stop.stop_requested()) {
                        {
                            std::lock_guard lk(switchMutex_);
                            if (pendingDisplay_) {
                                switchRequested = true;
                                break;
                            }
                        }
                        const int fps = captureRate(currentDisplay);
                        const auto desiredSize = targetSizeFor(currentDisplay, fps);
                        if (desiredSize.width != desktop->width() || desiredSize.height != desktop->height()) {
                            recreateRequested = true;
                            break;
                        }
                        if (stats->videoDebug && encoder) {
                            const auto sampleEnd = std::chrono::steady_clock::now();
                            const double elapsed = std::chrono::duration<double>(sampleEnd - sampleStart).count();
                            if (elapsed >= 1.0) {
                                const auto output = static_cast<uint64_t>(8.0 * sampleBytes / elapsed);
                                sampleStart = sampleEnd;
                                sampleBytes = 0;
                                std::string line = std::string("[video] ") + (codec == VideoCodec::AV1 ? "AV1" : codec == VideoCodec::H265 ? "H265" : "H264") +
                                    " capture=" + std::to_string(desktop->captureWidth()) + "x" + std::to_string(desktop->captureHeight()) +
                                    " input=" + std::to_string(desktop->width()) + "x" + std::to_string(desktop->height()) +
                                    "@" + std::to_string(openedFps) + " " + desktop->colorConvertMode() +
                                    " encoder=" + implementation + "/" + encoder->friendlyName() +
                                    " bps target=" + std::to_string(appliedBitrate) +
                                    " min=300000 max=" + std::to_string(openedPolicy.ceiling) +
                                    " out=" + std::to_string(output) + " " + encoder->settings();
                                if (profile) {
                                    const double cpuEnd = processCpuSeconds();
                                    const unsigned processors = std::thread::hardware_concurrency();
                                    if (cpuStart >= 0 && cpuEnd >= cpuStart && processors) {
                                        const auto percent = 100 * (cpuEnd - cpuStart) / (processors * elapsed);
                                        line += " hostCPU=" + std::to_string(static_cast<int>(percent + 0.5)) + "%";
                                    }
                                    cpuStart = cpuEnd;
                                    line += " " + std::string(lastCaptureMode) + " " + timings.report();
                                }
                                OutputDebugStringA((line + "\n").c_str());
                                std::lock_guard lock(stats->mutex);
                                stats->videoLine = std::move(line);
                            }
                        }
                        const bool kfPending = stats->forceKeyFrame.load(std::memory_order_relaxed);
                        const auto beforeCapture = std::chrono::steady_clock::now();
                        const auto frameInterval = std::chrono::microseconds(
                            codec == VideoCodec::AV1 ? (1000000 + fps - 1) / fps : 1000000 / fps);
                        const int displayHz = currentDisplay.refreshRate > 0 ? currentDisplay.refreshRate : 60;
                        const bool nativeRate = (fps >= displayHz - 1);
                        unsigned waitMs = 100;
                        if (valid) {
                            const auto sinceLast = beforeCapture - lastSent;
                            const auto still = stillInterval();
                            if (kfPending || sinceLast >= still) {
                                waitMs = 0;
                            } else {
                                const auto stillRemMs = std::chrono::duration_cast<std::chrono::milliseconds>(still - sinceLast).count();
                                const auto capMs = std::clamp<long long>(frameInterval.count() / 1000, 1, 16);
                                waitMs = static_cast<unsigned>(std::clamp<long long>(stillRemMs, 1, capMs));
                            }
                        }
                        if (profile) desktop->conversionMs = 0;
                        auto res = desktop->captureFrame(waitMs, stats->showCursor.load(std::memory_order_relaxed), &iterErr);
                        const auto now = std::chrono::steady_clock::now();
                        if (profile) {
                            // Include unsuccessful capture polls, excluding the pacing sleep.
                            captureMs += std::chrono::duration<double, std::milli>(now - beforeCapture).count() - desktop->conversionMs;
                        }
                        const char* captureMode = desktop->captureMode();
                        if (captureMode != lastCaptureMode) {
                            lastCaptureMode = captureMode;
                            std::lock_guard lock(stats->mutex);
                            stats->capture = captureMode;
                            stats->colorConvert = desktop->colorConvertMode();
                        }
                        const bool embedded = desktop->cursorEmbedded();
                        if (embedded != lastCursorEmbedded) {
                            lastCursorEmbedded = embedded;
                            if (onCursorEmbedded) onCursorEmbedded(embedded);
                        }
                        const char* shape = desktop->cursorShape();
                        if (shape != lastCursorShape) {
                            lastCursorShape = shape;
                            if (onCursorShape) onCursorShape(shape);
                        }
                        if (res == CaptureResult::DesktopSwitch) {
                            return ThreadExit::DesktopSwitch;
                        }
                        if (res == CaptureResult::Error) {
                            iterFailed = true;
                            break;
                        }
                        if (res == CaptureResult::Recreate) {
                            recreateRequested = true;
                            break;
                        }
                        const bool changed = (res == CaptureResult::Frame);
                        if (changed) {
                            consecutiveErrors = 0;
                            consecutiveDesktopSwitches = 0;
                            settleRemaining = 6;
                        }
                        valid |= changed;

                        bool encoded = false;
                        // Resend a still frame on a fast post-motion settle burst, then every 250 ms.
                        if (valid && (changed || kfPending || now - lastSent >= stillInterval())) {
                            const EncoderPolicy policy = readPolicy();
                            const int rate = std::clamp(targetBitrate_.load(std::memory_order_relaxed), 300000, policy.ceiling);
                            bool key = stats->forceKeyFrame.exchange(false, std::memory_order_acq_rel);
                            if (encoder && (fps != openedFps || policy != openedPolicy || encoderIsSoftware != desktop->isSoftwareCapture())) {
                                encoder.reset();
                                failed.clear();
                            }
                            auto encStart = std::chrono::steady_clock::now();
                            std::string encErr;
                            bool encOk = true;
                            if (!encoder) {
                                if (profile) timings = {};
                                openedPolicy = policy;
                                encoder = desktop->texture()
                                    ? selectEncoder(desktop->texture(), currentDisplay.vendor, codec,
                                                    fps, rate, implementation, failed, &encErr, h264Profile, openedPolicy)
                                    : selectSoftwareEncoder(desktop->width(), desktop->height(), codec,
                                                            fps, rate, implementation, failed, &encErr, h264Profile, openedPolicy);
                                if (!encoder) {
                                    encOk = false;
                                } else {
                                    openedFps = fps;
                                    appliedBitrate = rate;
                                    encoderIsSoftware = (desktop->texture() == nullptr);
                                    key = true;
                                    std::lock_guard lock(stats->mutex);
                                    stats->backend = implementation;
                                    stats->width = desktop->width();
                                    stats->height = desktop->height();
                                    stats->targetBitrate = rate;
                                    stats->error.clear();
                                }
                            } else if (appliedBitrate != rate) {
                                encoder->setBitrate(rate);
                                appliedBitrate = rate;
                                std::lock_guard lock(stats->mutex);
                                stats->targetBitrate = rate;
                            }

                            if (encOk) {
                                const double rawUs = static_cast<double>(
                                    std::chrono::duration_cast<std::chrono::microseconds>(now - epoch).count());
                                const double stepUs = 1000000.0 / static_cast<double>(fps);
                                if (pacedTsUs < 0.0 || !changed || lastPacedFps != fps) {
                                    pacedTsUs = (pacedTsUs < 0.0) ? rawUs : std::max(rawUs, pacedTsUs + 1000.0);
                                } else {
                                    const double cand = pacedTsUs + stepUs;
                                    const double err = rawUs - cand;
                                    if (err >= -stepUs * 0.45 && err <= stepUs * 0.45) {
                                        pacedTsUs = cand + err * 0.05;
                                    } else {
                                        pacedTsUs = std::max(rawUs, pacedTsUs + 1000.0);
                                    }
                                }
                                const uint32_t rtpTs90k = static_cast<uint32_t>((static_cast<uint64_t>(pacedTsUs) * 90ULL) / 1000ULL);
                                const bool isStaticSettle = !changed && !key;
                                auto onEncoded = [&](const EncodedPacket& p) {
                                    if (stats->videoDebug) sampleBytes += p.size;
                                    if (onPacket) onPacket(p, static_cast<uint32_t>(p.pts));
                                    std::lock_guard lock(stats->mutex);
                                    stats->targetBitrate = appliedBitrate;
                                    if (codec == VideoCodec::AV1) {
                                        stats->captureWidth = static_cast<int>(desktop->captureWidth());
                                        stats->captureHeight = static_cast<int>(desktop->captureHeight());
                                        stats->av1Limits = av1Limits;
                                        stats->av1CompatActive = openedPolicy.av1Compatibility;
                                    }
                                    stats->frames++;
                                    stats->seconds += std::chrono::duration<double>(std::chrono::steady_clock::now() - encStart).count();
                                };
                                if (profile) {
                                    encoder->profileAv1 = true;
                                    encoder->av1Times = {std::max(0.0, captureMs), desktop->conversionMs};
                                    captureMs = 0;
                                }
                                encOk = desktop->texture()
                                    ? encoder->encode(desktop->texture(), rtpTs90k, key, onEncoded, &encErr, isStaticSettle)
                                    : encoder->encodeNv12(desktop->nv12Data(), rtpTs90k, key, onEncoded, &encErr, isStaticSettle);
                            }

                            if (encOk) {
                                if (profile) timings.record(encoder->av1Times);
                                lastSent = now;
                                if (!changed && settleRemaining > 0) --settleRemaining;
                                encoded = true;
                            } else {
                                {
                                    std::lock_guard lock(stats->mutex);
                                    stats->error = encErr;
                                    if (stats->videoDebug && codec == VideoCodec::AV1) {
                                        stats->videoLine = "[video] AV1 " + encErr;
                                        OutputDebugStringA((stats->videoLine + "\n").c_str());
                                    }
                                }
                                if (encoder) {
                                    failed.push_back(implementation);
                                    encoder.reset();
                                    stats->forceKeyFrame.store(true, std::memory_order_release);
                                } else {
                                    iterErr = encErr;
                                    iterFailed = true;
                                    break;
                                }
                            }
                        }

                        if (encoded) {
                            const auto afterEncode = std::chrono::steady_clock::now();
                            if (codec == VideoCodec::AV1) {
                                // Enforce a ceiling even on the native-refresh fast path.
                                next = std::max(now + frameInterval, afterEncode);
                            } else if (nativeRate && changed) {
                                const auto guardInterval = (frameInterval * 3) / 4;
                                next = std::max(now + guardInterval, afterEncode);
                            } else {
                                const bool resync = (lastPacedFps != fps) ||
                                    (afterEncode - next > frameInterval * 2) ||
                                    (next - afterEncode > frameInterval * 2);
                                const auto targetNext = resync
                                    ? (now + frameInterval)
                                    : (next + frameInterval);
                                next = std::max(targetNext, afterEncode);
                            }
                            lastPacedFps = fps;
                            if (next > afterEncode) {
                                std::unique_lock lk(switchMutex_);
                                switchCv_.wait_until(lk, next, [&] {
                                    return stop.stop_requested() || pendingDisplay_.has_value();
                                });
                                if (pendingDisplay_) {
                                    switchRequested = true;
                                    break;
                                }
                            }
                        } else if (std::chrono::steady_clock::now() - beforeCapture < std::chrono::milliseconds(1)) {
                            next = std::chrono::steady_clock::now() + std::min(frameInterval, std::chrono::microseconds(16000));
                            std::unique_lock lk(switchMutex_);
                            switchCv_.wait_until(lk, next, [&] {
                                return stop.stop_requested() || pendingDisplay_.has_value();
                            });
                            if (pendingDisplay_) {
                                switchRequested = true;
                                break;
                            }
                        }
                    }
                }
            }
                if (iterFailed) {
                    if (checkThreadInputDesktop().mismatch) return ThreadExit::DesktopSwitch;
                    ++consecutiveErrors;
                    std::lock_guard lock(stats->mutex);
                    stats->error = iterErr.empty() ? "Windows capture failed" : iterErr;
                }
                if (stop.stop_requested()) return ThreadExit::Stop;
                if (switchRequested) {
                    consecutiveErrors = 0;
                    continue;
                }
                if (recreateRequested) {
                    consecutiveErrors = 0;
                    refreshDisplay();
                    continue;
                }
                if (consecutiveErrors >= kMaxConsecutiveErrors) return ThreadExit::Fatal;
                bool hasPending = false;
                {
                    std::unique_lock lk(switchMutex_);
                    switchCv_.wait_for(lk, std::chrono::milliseconds(150), [&] {
                        return stop.stop_requested() || pendingDisplay_.has_value();
                    });
                    hasPending = pendingDisplay_.has_value();
                }
                if (!hasPending) refreshDisplay();
            }
            return ThreadExit::Stop;
        };

        while (!stop.stop_requested()) {
            HDESK assignedDesk = nullptr;
            ThreadExit exitReason = ThreadExit::Stop;
            std::thread captureThread([&] {
                exitReason = runCaptureSession(assignedDesk, respawnedForDesktop);
            });
            captureThread.join();
            if (assignedDesk) CloseDesktop(assignedDesk);
            respawnedForDesktop = false;

            if (stop.stop_requested()) break;
            int backoffMs = 0;
            if (exitReason == ThreadExit::DesktopSwitch) {
                respawnedForDesktop = true;
                stats->forceKeyFrame.store(true, std::memory_order_release);
                backoffMs = desktopRespawnBackoffMs(++consecutiveDesktopSwitches);
                if (consecutiveDesktopSwitches > 5) ++consecutiveErrors;
            } else if (exitReason == ThreadExit::AttachBusy) {
                ++consecutiveErrors;
                backoffMs = 150;
            }
            if (exitReason == ThreadExit::Fatal || consecutiveErrors >= kMaxConsecutiveErrors) {
                if (onFatalStop) onFatalStop();
                break;
            }
            if (backoffMs > 0) waitForStop(backoffMs);
        }
    });
}

VideoPipeline::~VideoPipeline() {
    if (worker_.joinable()) {
        worker_.request_stop();
        {
            std::lock_guard lk(switchMutex_);
        }
        switchCv_.notify_all();
        worker_.join();
    }
}

void VideoPipeline::setTargetBitrate(int bps) {
    targetBitrate_.store(std::max(300000, bps), std::memory_order_relaxed);
}

bool VideoPipeline::switchDisplay(Display nextDisplay) {
    std::unique_lock lk(switchMutex_);
    if (workerExited_) return false;
    const uint64_t mySeq = ++switchSeq_;
    pendingDisplay_ = std::move(nextDisplay);
    switchCv_.notify_all();
    const bool done = switchCv_.wait_for(lk, std::chrono::seconds(5), [&] {
        return workerExited_ || completedSeq_ >= mySeq;
    });
    if (!done) {
        cancelledSeq_ = std::max(cancelledSeq_, mySeq);
        if (switchSeq_ == mySeq) pendingDisplay_.reset();
        return false;
    }
    if (workerExited_) return false;
    return completedSeq_ == mySeq && switchOk_;
}

} // namespace tv
