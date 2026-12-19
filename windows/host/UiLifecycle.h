#pragma once

namespace tv {
// The UI thread owns this state. MessageBox runs a nested message pump.
class UiLifecycle {
    enum class Phase { running, confirming, exiting };
    Phase phase_ = Phase::running;
public:
    bool quitting() const { return phase_ == Phase::exiting; }
    bool accepting() const { return phase_ == Phase::running; }

    template<class Confirm, class Destroy>
    void requestQuit(Confirm confirm, Destroy destroy) {
        if (!accepting()) return;
        phase_ = Phase::confirming;
        const bool yes = confirm();
        if (quitting()) return; // installer shutdown during confirmation
        phase_ = yes ? Phase::exiting : Phase::running;
        if (yes) destroy();
    }

    template<class ClosePanel, class RemoveIcon, class Exit>
    void shutdown(ClosePanel closePanel, RemoveIcon removeIcon, Exit exit) {
        phase_ = Phase::exiting;
        closePanel();
        removeIcon();
        exit(0);
    }
};
}
