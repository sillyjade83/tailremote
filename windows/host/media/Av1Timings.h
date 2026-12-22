#pragma once
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <string>
#include <vector>

namespace tv {
// Wall-clock time on the capture worker. GPU conversion is asynchronous:
// charge its submission to color and the synchronization stall to readback.
struct Av1FrameTimes {
    double capture = 0, color = 0, readback = 0, encode = 0;
};

struct StageTimer {
    using Clock = std::chrono::steady_clock;
    double* elapsed;
    Clock::time_point start;
    explicit StageTimer(double* out) : elapsed(out) {
        if (elapsed) start = Clock::now();
    }
    ~StageTimer() {
        if (elapsed) *elapsed += std::chrono::duration<double, std::milli>(Clock::now() - start).count();
    }
};

class Av1Timings {
public:
    void record(Av1FrameTimes frame) {
        if (samples_.size() < 900) samples_.push_back(frame);
        else {
            samples_[next_] = frame;
            next_ = (next_ + 1) % samples_.size();
        }
    }

    std::string report() const {
        if (samples_.empty()) return {};
        std::vector<double> values;
        values.reserve(samples_.size());
        auto percentiles = [&](double Av1FrameTimes::*field) {
            values.clear();
            for (auto& s : samples_) values.push_back(s.*field);
            std::sort(values.begin(), values.end());
            char text[64];
            std::snprintf(text, sizeof(text), "%.2f/%.2f", values[(values.size()-1)/2],
                          values[(values.size()*95-1)/100]);
            return std::string(text);
        };
        return "ms p50/p95 capture=" + percentiles(&Av1FrameTimes::capture) +
            " color=" + percentiles(&Av1FrameTimes::color) +
            " readback=" + percentiles(&Av1FrameTimes::readback) +
            " libaom=" + percentiles(&Av1FrameTimes::encode) +
            " n=" + std::to_string(samples_.size());
    }
private:
    std::vector<Av1FrameTimes> samples_;
    size_t next_ = 0;
};
}
